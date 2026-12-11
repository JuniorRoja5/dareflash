/**
 * LA COPIA Y LA RESTAURACIÓN DE PUNTA A PUNTA (PBK), con las piezas de verdad salvo dos:
 *  - gpg es el de verdad (el de la máquina; en CI, el del runner);
 *  - Bunny Storage es el servidor HTTP falso (`helpers/bunny-almacen-falso`), por HTTP y con el mismo
 *    cliente que producción: la CI no toca Bunny;
 *  - la BASE es la de tests de este worker (crear, cargar, contar y borrar bases de verdad);
 *  - `mariadb-dump` y `mariadb` NO (no hay cliente de MariaDB en el runner): un volcado sintético con la
 *    forma del de verdad, y un cargador que ejecuta sus sentencias con Prisma en la base nueva. El volcado
 *    real lo cubren `copias-recuento` (con dos volcados de verdad) y la prueba semanal en el servidor.
 *
 * Los casos son los del encargo: el volcado que falla a medias, Bunny caído, el checksum distinto, la
 * contraseña equivocada, el disco lleno, la primera vez con la zona vacía, y que la base de la prueba se
 * borre también cuando la prueba falla.
 */
import { randomBytes } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { text } from "node:stream/consumers";

import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { PrismaClient } from "../src/generated/prisma/client";
import { almacenBunny } from "../src/server/copias/almacen";
import { sqlDePrisma, type Cargador, type Volcado, type Volcador } from "../src/server/copias/bd";
import { hacerCopia, podar, type EntornoCopias } from "../src/server/copias/copia";
import { ErrorCopia, type TipoFalloCopia } from "../src/server/copias/errores";
import { probarRestauracion } from "../src/server/copias/prueba";
import { restaurarCopia, TABLAS_CLAVE } from "../src/server/copias/restaurar";
import { nombreCopia } from "../src/lib/copias";
import { arrancarBunnyFalso, type BunnyFalso } from "./helpers/bunny-almacen-falso";
import { createTestPrisma, nombreBdWorker, urlBdTest } from "./helpers/db";
import { falso } from "./helpers/valores-falsos";

const AHORA = new Date("2026-12-11T03:15:00Z");
const BD_APP = nombreBdWorker();
const BD_DESTINO = `${BD_APP}_restaurada`;
const BD_PRUEBA = `${BD_APP}_prueba_copia`;

/** Un volcado con la forma del de `mariadb-dump`: las tablas clave, con filas, y su última línea. */
function volcadoSintetico(o: { completo?: boolean; migraciones?: number } = {}): string {
  const lineas = ["-- MariaDB dump 10.19", "/*!40101 SET NAMES utf8mb4 */;"];
  for (const t of TABLAS_CLAVE) {
    if (t === "_prisma_migrations") continue;
    lineas.push(
      `CREATE TABLE \`${t}\` (\`id\` int NOT NULL, \`txt\` varchar(50), PRIMARY KEY (\`id\`));`,
    );
  }
  lineas.push("INSERT INTO `User` VALUES (1,'a;b'),(2,'c),(d'),(3,'e\\'f');");
  lineas.push("INSERT INTO `PointsLedger` VALUES (1,NULL);");
  lineas.push("INSERT INTO `Job` VALUES (1,'x'),(2,'y');");
  lineas.push(
    "CREATE TABLE `_prisma_migrations` (`id` varchar(36) NOT NULL, `migration_name` varchar(255), " +
      "`finished_at` datetime NULL, `rolled_back_at` datetime NULL, PRIMARY KEY (`id`));",
  );
  const n = o.migraciones ?? 3;
  if (n > 0) {
    const filas = Array.from(
      { length: n },
      (_, i) => `('m${i}','2026${String(i).padStart(4, "0")}_m','2026-12-01 00:00:00',NULL)`,
    );
    lineas.push(`INSERT INTO \`_prisma_migrations\` VALUES ${filas.join(",")};`);
  }
  if (o.completo !== false) lineas.push("-- Dump completed on 2026-12-11  3:15:00");
  return `${lineas.join("\n")}\n`;
}

/** Un volcador falso: da `sql` (en trozos pequeños) y termina como se le diga. */
function volcadorDe(sql: string, fallo?: ErrorCopia): Volcador & { cancelado: boolean } {
  const v = {
    cancelado: false,
  } as Volcador & { cancelado: boolean };
  const fn: Volcador = async (usar) => {
    const trozos =
      Buffer.from(sql)
        .toString("utf8")
        .match(/[\s\S]{1,37}/g) ?? [];
    const terminado = fallo ? Promise.reject(fallo) : Promise.resolve();
    terminado.catch(() => {});
    const volcado: Volcado = {
      salida: Readable.from(trozos.map((t) => Buffer.from(t))),
      terminado,
      cancelar: () => {
        v.cancelado = true;
      },
    };
    return usar(volcado);
  };
  return Object.assign(fn, v);
}

/** Carga el SQL sintético en `bd` con Prisma: una sentencia por línea, sin comentarios. */
const cargarConPrisma: Cargador = async (bd, sql) => {
  const texto = await text(sql);
  const url = new URL(urlBdTest(bd));
  const db = new PrismaClient({
    adapter: new PrismaMariaDb({
      host: url.hostname,
      port: url.port ? Number(url.port) : 3306,
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: bd,
      connectionLimit: 1,
      timezone: "Z",
    }),
  });
  try {
    for (const linea of texto.split("\n")) {
      if (!linea.trim() || linea.startsWith("--") || linea.startsWith("/*!")) continue;
      await db.$executeRawUnsafe(linea.replace(/;$/, ""));
    }
  } finally {
    await db.$disconnect();
  }
};

let bunny: BunnyFalso;
let prisma: PrismaClient;
let dirTrabajo: string;
const logs: string[] = [];

function entorno(o: { clave?: string; libre?: number } = {}): EntornoCopias {
  return {
    almacen: almacenBunny({ base: bunny.base, zona: bunny.zona, clave: bunny.clave }),
    clave: o.clave ?? CLAVE,
    procesos: { prioridad: [], gpg: "gpg", mariadbDump: "no-se-usa", mariadb: "no-se-usa" },
    dirTrabajo,
    espacioLibre: async () => o.libre ?? 1e12,
    esperar: async () => {},
    esperasReintento: [1, 1],
    log: (m) => logs.push(m),
  };
}

/** Sin literal con forma de credencial: 40 hex aleatorios, como `COPIAS_CLAVE`. */
const CLAVE = randomBytes(20).toString("hex");

/**
 * Dos copias del mismo día anterior: la retención se queda la más nueva de cada día, así que la de la
 * 01:00 SOBRA en cuanto se pode. Devuelve la que sobra.
 */
function sembrarSobrante(): string {
  const sobra = nombreCopia(new Date("2026-12-10T01:00:00Z"));
  bunny.ficheros.set(sobra, Buffer.from("sobra"));
  bunny.ficheros.set(nombreCopia(new Date("2026-12-10T03:15:00Z")), Buffer.from("buena"));
  return sobra;
}

async function existeBd(bd: string): Promise<boolean> {
  const f = await prisma.$queryRawUnsafe<{ n: unknown }[]>(
    `SELECT COUNT(*) AS n FROM information_schema.schemata WHERE schema_name = '${bd}'`,
  );
  return Number(f[0]?.n) > 0;
}

async function falla(p: Promise<unknown>): Promise<TipoFalloCopia> {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e, "tenía que fallar").toBeInstanceOf(ErrorCopia);
  return (e as ErrorCopia).tipo;
}

beforeAll(async () => {
  prisma = createTestPrisma(4);
});
afterAll(async () => {
  for (const bd of [BD_DESTINO, BD_PRUEBA])
    await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS \`${bd}\``);
  await prisma.$disconnect();
});
beforeEach(async () => {
  bunny = await arrancarBunnyFalso(falso("bunny-zona-copias"));
  dirTrabajo = await mkdtemp(path.join(tmpdir(), "copias-test-"));
  logs.length = 0;
});
afterEach(async () => {
  await bunny.cerrar();
  // Ningún camino deja temporales: ni el volcado cifrado, ni el directorio de gpg, ni las opciones.
  expect(await readdir(dirTrabajo)).toEqual([]);
  await rm(dirTrabajo, { recursive: true, force: true });
  for (const bd of [BD_DESTINO, BD_PRUEBA])
    await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS \`${bd}\``);
});

const copiaE = (o: { volcar?: Volcador; clave?: string; libre?: number } = {}) => ({
  ...entorno(o),
  volcar: o.volcar ?? volcadorDe(volcadoSintetico()),
  tamanoBd: async () => 1024,
});

describe("la copia diaria", () => {
  it("primera vez, con la zona VACÍA: sube, verifica y no poda nada", async () => {
    const r = await hacerCopia(copiaE(), AHORA);
    expect(r.nombre).toBe(nombreCopia(AHORA));
    expect([...bunny.ficheros.keys()]).toEqual([r.nombre]);
    expect(r.recuento.tablas).toMatchObject({
      User: 3,
      PointsLedger: 1,
      Job: 2,
      Withdrawal: 0,
      _prisma_migrations: 3,
    });
    expect(r.podadas).toEqual([]);
    // El destino guarda lo CIFRADO: ni una palabra del volcado en claro (gzip + gpg).
    const guardado = bunny.ficheros.get(r.nombre)!;
    expect(guardado.includes("INSERT INTO")).toBe(false);
    expect(guardado.includes("Dump completed")).toBe(false);
    // Y todas las peticiones llevaban la clave de la zona.
    expect(bunny.peticiones.every((p) => p.conClave)).toBe(true);
  });

  it("el volcado que falla a medias: NO se sube nada", async () => {
    const volcar = volcadorDe(
      volcadoSintetico().slice(0, 300),
      new ErrorCopia("VOLCADO", "mariadb-dump terminó con el código 2"),
    );
    expect(await falla(hacerCopia(copiaE({ volcar }), AHORA))).toBe("VOLCADO");
    expect(bunny.ficheros.size).toBe(0);
    expect(bunny.peticiones.filter((p) => p.metodo === "PUT")).toEqual([]);
  });

  it("el volcado que acaba con 0 pero sin su última línea: tampoco se sube", async () => {
    const volcar = volcadorDe(volcadoSintetico({ completo: false }));
    expect(await falla(hacerCopia(copiaE({ volcar }), AHORA))).toBe("VOLCADO");
    expect(bunny.ficheros.size).toBe(0);
  });

  it("Bunny caído un rato: reintenta y la copia sale", async () => {
    bunny.caidas = 2;
    const r = await hacerCopia(copiaE(), AHORA);
    expect(bunny.ficheros.has(r.nombre)).toBe(true);
    expect(logs.some((l) => l.includes("reintento"))).toBe(true);
  });

  it("Bunny caído del todo: tras los reintentos, SUBIDA, y no queda nada que cuente como copia", async () => {
    bunny.sinSubidas = true;
    expect(await falla(hacerCopia(copiaE(), AHORA))).toBe("SUBIDA");
    expect(bunny.peticiones.filter((p) => p.metodo === "PUT")).toHaveLength(3);
    expect(bunny.ficheros.size).toBe(0);
  });

  it("el checksum al volver a bajarla no casa: se BORRA del destino, falla y NO poda", async () => {
    // Una copia que la retención borraría: si la poda corriera, desaparecería.
    const vieja = sembrarSobrante();
    bunny.corromperAlBajar = true;
    expect(await falla(hacerCopia(copiaE(), AHORA))).toBe("VERIFICACION");
    expect(bunny.ficheros.has(nombreCopia(AHORA))).toBe(false);
    expect(bunny.ficheros.has(vieja)).toBe(true);
  });

  it("con la copia de hoy confirmada, SÍ poda lo que sobra (y solo lo que casa con el patrón)", async () => {
    const vieja = sembrarSobrante();
    bunny.ficheros.set("bd/2026/01/otra-cosa.txt", Buffer.from("no es mía"));
    const r = await hacerCopia(copiaE(), AHORA);
    expect(r.podadas).toEqual([vieja]);
    expect(bunny.ficheros.has("bd/2026/01/otra-cosa.txt")).toBe(true);
  });

  it("podar sin la copia de hoy confirmada no borra NADA", async () => {
    const vieja = sembrarSobrante();
    expect(await podar(entorno(), null)).toEqual([]);
    expect(bunny.ficheros.has(vieja)).toBe(true);
  });

  it("el disco lleno: DISCO, sin volcar ni subir nada", async () => {
    const volcar = volcadorDe(volcadoSintetico());
    let volcado = false;
    const espia: Volcador = (fn) => {
      volcado = true;
      return volcar(fn);
    };
    expect(await falla(hacerCopia(copiaE({ volcar: espia, libre: 1000 }), AHORA))).toBe("DISCO");
    expect(volcado).toBe(false);
    expect(bunny.peticiones).toEqual([]);
  });

  it("los errores no llevan la clave de la zona ni la contraseña de cifrado", async () => {
    bunny.sinSubidas = true;
    const err = await hacerCopia(copiaE(), AHORA).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ErrorCopia);
    const todo = `${(err as ErrorCopia).message}\n${logs.join("\n")}`;
    expect(todo).not.toContain(bunny.clave);
    expect(todo).not.toContain(CLAVE);
  });
});

describe("restaurar", () => {
  const restaurarE = (clave?: string) => ({
    ...entorno({ clave }),
    sql: sqlDePrisma(prisma),
    cargar: cargarConPrisma,
  });

  it("la última copia, en una base NUEVA, con las filas de cada tabla como al volcar", async () => {
    await hacerCopia(copiaE(), AHORA);
    const r = await restaurarCopia(restaurarE(), {
      copia: "ultima",
      bd: BD_DESTINO,
      bdApp: BD_APP,
      tamanoEstimado: 0,
    });
    expect(r).toMatchObject({
      bd: BD_DESTINO,
      tablas: TABLAS_CLAVE.length,
      filas: 9,
      migraciones: 3,
    });
    const [u] = await prisma.$queryRawUnsafe<{ n: unknown }[]>(
      `SELECT COUNT(*) AS n FROM \`${BD_DESTINO}\`.\`User\``,
    );
    expect(Number(u?.n)).toBe(3);
  });

  it("la contraseña EQUIVOCADA: error claro y ninguna base creada (nunca una carga parcial)", async () => {
    await hacerCopia(copiaE(), AHORA);
    const otra = randomBytes(20).toString("hex");
    expect(
      await falla(
        restaurarCopia(restaurarE(otra), {
          copia: "ultima",
          bd: BD_DESTINO,
          bdApp: BD_APP,
          tamanoEstimado: 0,
        }),
      ),
    ).toBe("DESCIFRADO_CLAVE");
    expect(await existeBd(BD_DESTINO)).toBe(false);
  });

  it("el fichero ALTERADO en el destino: DESCIFRADO_ALTERADO y ninguna base creada", async () => {
    const { nombre } = await hacerCopia(copiaE(), AHORA);
    const b = Buffer.from(bunny.ficheros.get(nombre)!);
    b[b.length - 30]! ^= 0x01;
    bunny.ficheros.set(nombre, b);
    const tipo = await falla(
      restaurarCopia(restaurarE(), {
        copia: "ultima",
        bd: BD_DESTINO,
        bdApp: BD_APP,
        tamanoEstimado: 0,
      }),
    );
    expect(["DESCIFRADO_ALTERADO", "DESCIFRADO"]).toContain(tipo);
    expect(await existeBd(BD_DESTINO)).toBe(false);
  });

  it("no pisa una base que existe, ni la de la app", async () => {
    await hacerCopia(copiaE(), AHORA);
    await prisma.$executeRawUnsafe(`CREATE DATABASE \`${BD_DESTINO}\``);
    expect(
      await falla(
        restaurarCopia(restaurarE(), {
          copia: "ultima",
          bd: BD_DESTINO,
          bdApp: BD_APP,
          tamanoEstimado: 0,
        }),
      ),
    ).toBe("BD_EXISTE");
    expect(await existeBd(BD_DESTINO)).toBe(true);
    expect(
      await falla(
        restaurarCopia(restaurarE(), {
          copia: "ultima",
          bd: BD_APP,
          bdApp: BD_APP,
          tamanoEstimado: 0,
        }),
      ),
    ).toBe("BD_EXISTE");
  });

  it("una carga que falla a medias BORRA la base a medio cargar", async () => {
    await hacerCopia(copiaE(), AHORA);
    const cargar: Cargador = async (bd, sql) => {
      await cargarConPrisma(
        bd,
        Readable.from([(await text(sql)).split("\n").slice(0, 5).join("\n")]),
      );
      throw new ErrorCopia("CARGA", "mariadb (cargar) terminó con el código 1");
    };
    expect(
      await falla(
        restaurarCopia(
          { ...restaurarE(), cargar },
          { copia: "ultima", bd: BD_DESTINO, bdApp: BD_APP, tamanoEstimado: 0 },
        ),
      ),
    ).toBe("CARGA");
    expect(await existeBd(BD_DESTINO)).toBe(false);
  });

  it("zona vacía: NO_HAY_COPIA", async () => {
    expect(
      await falla(
        restaurarCopia(restaurarE(), {
          copia: "ultima",
          bd: BD_DESTINO,
          bdApp: BD_APP,
          tamanoEstimado: 0,
        }),
      ),
    ).toBe("NO_HAY_COPIA");
  });
});

describe("la prueba semanal", () => {
  const pruebaE = (migracionesEsperadas: number) => ({
    ...entorno(),
    sql: sqlDePrisma(prisma),
    cargar: cargarConPrisma,
    bdApp: BD_APP,
    tamanoBd: async () => 0,
    migracionesEsperadas,
  });

  it("restaura la copia de esa noche, deja el resultado «ok» en el destino y BORRA su base", async () => {
    await hacerCopia(copiaE(), AHORA);
    const r = await restaurarCopia(pruebaE(3), {
      copia: "2026-12-11",
      bd: BD_PRUEBA,
      bdApp: BD_APP,
      tamanoEstimado: 0,
      prueba: { migracionesEsperadas: 3 },
    });
    expect(r.migraciones).toBe(3);
    expect(await existeBd(BD_PRUEBA)).toBe(false);
  });

  it("si la prueba FALLA (migraciones que no casan), su base se borra IGUAL", async () => {
    await hacerCopia(copiaE(), AHORA);
    expect(
      await falla(
        restaurarCopia(pruebaE(4), {
          copia: "2026-12-11",
          bd: BD_PRUEBA,
          bdApp: BD_APP,
          tamanoEstimado: 0,
          prueba: { migracionesEsperadas: 4 },
        }),
      ),
    ).toBe("MIGRACIONES");
    expect(await existeBd(BD_PRUEBA)).toBe(false);
  });

  it("probarRestauracion deja «prueba-…-ok.json» o «-fallo.json» en el destino", async () => {
    await hacerCopia(copiaE(), AHORA);
    const domingo = new Date("2026-12-11T04:15:00Z");
    await probarRestauracion(pruebaE(3), domingo);
    expect([...bunny.ficheros.keys()].filter((k) => k.startsWith("pruebas/"))).toEqual([
      "pruebas/prueba-20261211T041500Z-ok.json",
    ]);
    expect(await falla(probarRestauracion(pruebaE(9), new Date("2026-12-11T05:00:00Z")))).toBe(
      "MIGRACIONES",
    );
    expect([...bunny.ficheros.keys()].filter((k) => k.endsWith("-fallo.json"))).toHaveLength(1);
  });
});

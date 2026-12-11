/**
 * EL PROCESO DE COPIAS DE LA BASE DE DATOS (PBK). Corre en el servicio `copias` del compose de
 * producción, con la imagen del worker (que lleva `mariadb-dump`, `mariadb` y `gpg`).
 *
 *   (sin orden)            el PROGRAMADOR: copia diaria a las 03:15 UTC y prueba de restauración los
 *                          domingos a las 04:15 UTC. Si el contenedor estaba parado a esa hora, la hace
 *                          al volver (mirando antes en el destino si ya estaba hecha).
 *   copiar                 una copia AHORA (con el mismo candado: si hay otra en marcha, no empieza).
 *   probar                 la prueba de restauración AHORA, con la copia de hoy.
 *   restaurar <copia> [bd] restaura `ultima`, `AAAA-MM-DD` o un nombre exacto en una base NUEVA (por
 *                          defecto `dareflash_restaurada_<fecha>`). Ver scripts/restaurar-copia.sh.
 *   listar                 las copias que hay en el destino.
 *   comprobar              configuración, herramientas, base de datos, destino y cifrado; lo usa deploy.sh.
 *
 * Se ejecuta con `--conditions=react-server` (como el worker) para poder importar los módulos
 * `server-only`:
 *   node --conditions=react-server --import tsx scripts/copias.ts <orden>
 */
import "dotenv/config";

import { readdir, rm, statfs, stat } from "node:fs/promises";
import { setPriority, tmpdir } from "node:os";
import path from "node:path";

import { env } from "@/config/env";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  copiaDelDia,
  copiasOrdenadas,
  diaUtc,
  DIR_COPIAS,
  DIR_PRUEBAS,
  leerNombrePrueba,
  tocaCopia,
  tocaPrueba,
} from "@/lib/copias";
import { listarArbol } from "@/server/copias/almacen";
import { avisarFalloCopia } from "@/server/copias/avisos";
import {
  cargadorMariadb,
  clienteRoot,
  conexionesCopias,
  sqlDePrisma,
  tamanoBd,
  volcadorMariadb,
} from "@/server/copias/bd";
import { conCandado } from "@/server/copias/candado";
import { cifrarFlujo, descifrarFichero } from "@/server/copias/cifrado";
import { almacenDeConfig, configCopias, configLecturaCopias } from "@/server/copias/config";
import {
  conReintentos,
  hacerCopia,
  tamanoLegible,
  type EntornoCopias,
} from "@/server/copias/copia";
import { ErrorCopia } from "@/server/copias/errores";
import { PRIORIDAD_BAJA, type OpcionesProcesos } from "@/server/copias/procesos";
import { probarRestauracion } from "@/server/copias/prueba";
import { restaurarCopia } from "@/server/copias/restaurar";
import { COPIAS_ESPERAS_REINTENTO_MS } from "@/config/constants";

const log = (m: string) => console.log(m);
const DIR_TRABAJO = tmpdir();
const PREFIJOS_TEMPORALES = ["copia-", "restaurar-", "prueba-", "gpg-", "opciones-", "comprobar-"];

function procesos(): OpcionesProcesos {
  return {
    // Prioridad baja en el servidor; fuera de él (desarrollo) puede no haber `ionice`.
    prioridad: env.NODE_ENV === "production" ? PRIORIDAD_BAJA : [],
    gpg: "gpg",
    mariadbDump: "mariadb-dump",
    mariadb: "mariadb",
  };
}

/** Las migraciones que trae ESTA imagen: los directorios de prisma/migrations con su migration.sql. */
async function migracionesDeLaImagen(): Promise<number> {
  const dir = path.resolve("prisma", "migrations");
  let n = 0;
  for (const d of await readdir(dir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    try {
      await stat(path.join(dir, d.name, "migration.sql"));
      n++;
    } catch {
      // un directorio sin migration.sql no es una migración
    }
  }
  return n;
}

async function espacioLibre(dir: string): Promise<number> {
  const s = await statfs(dir);
  return s.bavail * s.bsize;
}

/** Todo lo que hace falta para trabajar, a partir de `env`. Falla con un mensaje claro si falta algo. */
function montar(): {
  e: EntornoCopias;
  db: PrismaClient;
  bdApp: string;
  usuarioApp: string;
  volcar: ReturnType<typeof volcadorMariadb>;
  cargar: ReturnType<typeof cargadorMariadb>;
  /** La clave de la ZONA (para comprobar que la de lectura del worker no es ella). */
  claveZona: string;
} {
  const cfg = configCopias(env);
  if (!cfg) {
    throw new ErrorCopia(
      "CONFIG",
      "Faltan las variables de las copias (COPIAS_BUNNY_ZONA, COPIAS_BUNNY_HOST, COPIAS_BUNNY_CLAVE y " +
        "COPIAS_CLAVE) en ~/dareflash-config/secretos-bd.env.",
    );
  }
  if (!env.MARIADB_ROOT_PASSWORD) {
    throw new ErrorCopia(
      "CONFIG",
      "Falta MARIADB_ROOT_PASSWORD en ~/dareflash-config/secretos-bd.env (la usa también MariaDB).",
    );
  }
  const { bd, usuarioApp, root } = conexionesCopias({
    databaseUrl: env.DATABASE_URL,
    rootPassword: env.MARIADB_ROOT_PASSWORD,
  });
  const op = procesos();
  const e: EntornoCopias = {
    almacen: almacenDeConfig(cfg),
    clave: cfg.clave,
    procesos: op,
    dirTrabajo: DIR_TRABAJO,
    espacioLibre,
    esperar: (ms) => new Promise((r) => setTimeout(r, ms)),
    esperasReintento: COPIAS_ESPERAS_REINTENTO_MS,
    log,
  };
  return {
    e,
    db: clienteRoot(root, bd),
    bdApp: bd,
    usuarioApp,
    volcar: volcadorMariadb(op, root, bd, DIR_TRABAJO),
    cargar: cargadorMariadb(op, root, DIR_TRABAJO),
    claveZona: cfg.claveZona,
  };
}

type Montado = ReturnType<typeof montar>;

async function copiar(m: Montado, ahora: Date): Promise<void> {
  const r = await conCandado(m.db, () =>
    hacerCopia(
      { ...m.e, volcar: m.volcar, tamanoBd: () => tamanoBd(sqlDePrisma(m.db), m.bdApp) },
      ahora,
    ),
  );
  const filas = Object.values(r.recuento.tablas).reduce((a, b) => a + b, 0);
  log(
    `[copias] COPIA HECHA ${r.nombre}: ${tamanoLegible(r.bytes)} cifrados, ` +
      `${Object.keys(r.recuento.tablas).length} tablas, ${filas} filas, verificada (sha256).` +
      (r.podadas.length ? ` Podadas: ${r.podadas.length}.` : ""),
  );
}

async function probar(m: Montado, ahora: Date): Promise<void> {
  const r = await conCandado(m.db, async () =>
    probarRestauracion(
      {
        ...m.e,
        sql: sqlDePrisma(m.db),
        cargar: m.cargar,
        bdApp: m.bdApp,
        tamanoBd: () => tamanoBd(sqlDePrisma(m.db), m.bdApp),
        migracionesEsperadas: await migracionesDeLaImagen(),
      },
      ahora,
    ),
  );
  log(
    `[copias] PRUEBA BIEN ${r.copia}: restaurada entera (${r.tablas} tablas, ${r.filas} filas, ` +
      `${r.migraciones} migraciones) y la base de prueba borrada.`,
  );
}

/** Ejecuta una copia o una prueba y, si falla, avisa. `OCUPADO` no es un fallo: es que ya hay otra. */
async function ejecutarConAviso(
  m: Montado,
  que: "copia" | "prueba",
  ahora: Date,
): Promise<"ok" | "ocupado" | "fallo"> {
  try {
    if (que === "copia") await copiar(m, ahora);
    else await probar(m, ahora);
    return "ok";
  } catch (err) {
    if (err instanceof ErrorCopia && err.tipo === "OCUPADO") {
      log(`[copias] ${err.message}`);
      return "ocupado";
    }
    const texto = err instanceof Error ? err.message : "?";
    console.error(
      `[copias] FALLÓ la ${que} (${err instanceof ErrorCopia ? err.tipo : "?"}): ${texto}`,
    );
    await avisarFalloCopia(m.db, {
      adminEmail: env.ADMIN_EMAIL,
      que,
      error: err,
      ahora,
      log,
    }).catch((e2: unknown) =>
      console.error(
        `[copias] y no se pudo encolar el aviso: ${e2 instanceof Error ? e2.name : "?"}`,
      ),
    );
    return "fallo";
  }
}

/** ¿Hay ya en el destino una copia (o una prueba buena) de este día? Si no se puede mirar, se hace. */
async function yaHecha(m: Montado, que: "copia" | "prueba", dia: string): Promise<boolean> {
  try {
    if (que === "copia") {
      const objetos = await conReintentos(m.e, "mirar las copias", () =>
        listarArbol(m.e.almacen, DIR_COPIAS),
      );
      return (
        copiaDelDia(
          objetos.map((o) => o.nombre),
          dia,
        ) !== null
      );
    }
    const pruebas = await conReintentos(m.e, "mirar las pruebas", () =>
      m.e.almacen.listar(DIR_PRUEBAS),
    );
    return pruebas.some((o) => {
      const p = leerNombrePrueba(o.nombre);
      return p?.ok === true && diaUtc(p.fecha) === dia;
    });
  } catch {
    return false;
  }
}

async function programador(m: Montado): Promise<void> {
  let parando = false;
  let despertar: (() => void) | null = null;
  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    process.on(sig, () => {
      log(`[copias] ${sig}: paro.`);
      parando = true;
      despertar?.();
      // Si hay una copia en marcha, se corta: el contenedor se va a recrear de todas formas. El candado
      // caduca solo (ver `copias/candado`) y la siguiente ejecución recupera el día.
      setTimeout(() => process.exit(0), 2_000).unref();
    });
  }
  // Restos de una ejecución que murió de golpe (el `finally` no llegó a correr).
  for (const f of await readdir(DIR_TRABAJO).catch(() => [] as string[])) {
    if (PREFIJOS_TEMPORALES.some((p) => f.startsWith(p))) {
      await rm(path.join(DIR_TRABAJO, f), { recursive: true, force: true });
    }
  }
  log(
    `[copias] programador en marcha (commit ${env.GIT_SHA ?? "local"}): copia diaria a las 03:15 UTC, ` +
      `prueba los domingos a las 04:15 UTC, aviso a ${env.ADMIN_EMAIL ?? "SIN ADMIN_EMAIL"}.`,
  );
  let diaCopia: string | null = null;
  let diaPrueba: string | null = null;
  while (!parando) {
    const ahora = new Date();
    if (tocaCopia(ahora, diaCopia)) {
      const dia = diaUtc(ahora);
      diaCopia = dia;
      if (await yaHecha(m, "copia", dia)) {
        log(`[copias] la copia de ${dia} ya está en el destino.`);
      } else if ((await ejecutarConAviso(m, "copia", ahora)) === "ocupado") {
        diaCopia = null; // otra en marcha: se vuelve a mirar en un minuto
      }
    }
    if (!parando && tocaPrueba(new Date(), diaPrueba)) {
      const ahoraPrueba = new Date();
      const dia = diaUtc(ahoraPrueba);
      diaPrueba = dia;
      if (await yaHecha(m, "prueba", dia)) {
        log(`[copias] la prueba de ${dia} ya está hecha.`);
      } else if ((await ejecutarConAviso(m, "prueba", ahoraPrueba)) === "ocupado") {
        diaPrueba = null;
      }
    }
    await new Promise<void>((r) => {
      const t = setTimeout(r, 60_000);
      despertar = () => {
        clearTimeout(t);
        r();
      };
    });
  }
}

async function listar(m: Montado): Promise<void> {
  const objetos = await listarArbol(m.e.almacen, DIR_COPIAS);
  const bytes = new Map(objetos.map((o) => [o.nombre, o.bytes]));
  const copias = copiasOrdenadas(objetos.map((o) => o.nombre));
  if (copias.length === 0) log("No hay ninguna copia en el destino.");
  for (const c of copias)
    log(
      `${c.fecha.toISOString()}  ${tamanoLegible(bytes.get(c.nombre) ?? 0).padStart(9)}  ${c.nombre}`,
    );
}

async function restaurar(
  m: Montado,
  copia: string | undefined,
  bd: string | undefined,
): Promise<void> {
  if (!copia)
    throw new ErrorCopia("CONFIG", "Uso: restaurar <ultima|AAAA-MM-DD|nombre> [base_nueva]");
  const destino =
    bd ?? `${m.bdApp}_restaurada_${new Date().toISOString().slice(0, 10).replaceAll("-", "")}`;
  const r = await conCandado(m.db, async () =>
    restaurarCopia(
      { ...m.e, sql: sqlDePrisma(m.db), cargar: m.cargar },
      {
        copia,
        bd: destino,
        bdApp: m.bdApp,
        tamanoEstimado: await tamanoBd(sqlDePrisma(m.db), m.bdApp).catch(() => 0),
        concederA: m.usuarioApp,
      },
    ),
  );
  log("");
  log(
    `RESTAURADA ${r.copia} en la base «${r.bd}»: ${r.tablas} tablas, ${r.filas} filas, ${r.migraciones} migraciones.`,
  );
  log("Comprobado: cada tabla tiene las filas que tenía al hacer la copia.");
  log(`El usuario de la app («${m.usuarioApp}») ya tiene permiso sobre ella.`);
  log("Para que la app la use: en el .env, cambia el final de DATABASE_URL a /" + r.bd);
  log(
    "y después despliega el mismo SHA:  ./scripts/deploy.sh <sha>   (ver «Copias de seguridad» en el README)",
  );
}

async function comprobar(m: Montado): Promise<void> {
  const fallos: string[] = [];
  const paso = async (que: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      log(`  ok  ${que}`);
    } catch (err) {
      fallos.push(que);
      log(`  MAL ${que}: ${err instanceof Error ? err.message : "?"}`);
    }
  };
  const { spawn } = await import("node:child_process");
  const version = (programa: string) =>
    new Promise<void>((resolve, reject) => {
      const p = spawn(programa, ["--version"], { stdio: "ignore" });
      p.on("error", () => reject(new Error(`no está ${programa}`)));
      p.on("close", (c) =>
        c === 0 ? resolve() : reject(new Error(`${programa} --version dio ${c}`)),
      );
    });
  for (const programa of [
    "gpg",
    "gpgconf",
    "mariadb-dump",
    "mariadb",
    ...(env.NODE_ENV === "production" ? ["nice", "ionice"] : []),
  ]) {
    await paso(`ejecutable ${programa}`, () => version(programa));
  }
  await paso("base de datos como root", () => m.db.$queryRawUnsafe("SELECT 1"));
  await paso("destino (Bunny Storage) accesible", () => m.e.almacen.listar(DIR_COPIAS));
  // La clave de SOLO LECTURA del aviso del worker (`COPIAS_LECTURA_*`, del .env general, que este
  // contenedor también carga): si no lista, el worker no ve las copias y nadie vigila que existan.
  await paso("clave de solo lectura del aviso (COPIAS_LECTURA_*)", async () => {
    const lectura = configLecturaCopias(env);
    if (!lectura) throw new Error("faltan COPIAS_LECTURA_ZONA, _HOST y _CLAVE en el .env general");
    // La de la ZONA en su lugar le daría al worker la llave de BORRAR las copias.
    if (lectura.claveZona === m.claveZona) {
      throw new Error("COPIAS_LECTURA_CLAVE es la contraseña de la zona, no la de SOLO LECTURA");
    }
    await almacenDeConfig(lectura).listar(DIR_COPIAS);
  });
  await paso("cifrar y descifrar con COPIAS_CLAVE", async () => {
    const { mkdtemp, readFile } = await import("node:fs/promises");
    const { Readable } = await import("node:stream");
    const dir = await mkdtemp(path.join(DIR_TRABAJO, "comprobar-"));
    try {
      const muestra = `comprobación ${new Date().toISOString()}`;
      await cifrarFlujo(
        m.e.procesos,
        dir,
        m.e.clave,
        Readable.from([Buffer.from(muestra)]),
        path.join(dir, "a.gpg"),
      );
      await descifrarFichero(
        m.e.procesos,
        dir,
        m.e.clave,
        path.join(dir, "a.gpg"),
        path.join(dir, "a"),
      );
      if ((await readFile(path.join(dir, "a"), "utf8")) !== muestra)
        throw new Error("no sale lo que entró");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  await paso("disco libre", async () =>
    log(`      ${tamanoLegible(await espacioLibre(DIR_TRABAJO))} libres en ${DIR_TRABAJO}`),
  );
  if (fallos.length > 0)
    throw new ErrorCopia("CONFIG", `Las copias NO están listas: ${fallos.join(", ")}.`);
  log(`copias comprobadas ${env.GIT_SHA ?? "local"}`);
}

async function main(): Promise<void> {
  process.umask(0o077); // todo lo que se escriba, solo para el dueño
  const [orden = "programador", ...args] = process.argv.slice(2);
  if (orden !== "restaurar") {
    try {
      setPriority(19); // la copia es lo último en la cola de la CPU (en una emergencia, restaurar no)
    } catch {
      // sin permiso para bajarse la prioridad: se sigue igual
    }
  }
  const m = montar();
  try {
    switch (orden) {
      case "programador":
        await programador(m);
        break;
      case "copiar":
        if ((await ejecutarConAviso(m, "copia", new Date())) !== "ok") process.exitCode = 1;
        break;
      case "probar":
        if ((await ejecutarConAviso(m, "prueba", new Date())) !== "ok") process.exitCode = 1;
        break;
      case "restaurar":
        await restaurar(m, args[0], args[1]);
        break;
      case "listar":
        await listar(m);
        break;
      case "comprobar":
        await comprobar(m);
        break;
      default:
        throw new ErrorCopia("CONFIG", `Orden desconocida: ${orden}`);
    }
  } finally {
    await m.db.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(
    `[copias] ${e instanceof ErrorCopia ? `${e.tipo}: ${e.message}` : e instanceof Error ? `error: ${e.name}` : "error"}`,
  );
  process.exit(1);
});

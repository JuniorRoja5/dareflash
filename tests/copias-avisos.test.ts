/**
 * LO QUE RODEA A LA COPIA (PBK), contra la BD de tests y el Bunny falso:
 *  - `env`: las cuatro variables de copias, todas o ninguna, y `COPIAS_CLAVE` 40 hex en minúsculas;
 *  - el CANDADO: dos ejecuciones nunca a la vez (dos que compiten: acierta una), caduca solo si el
 *    proceso muere, y se suelta también si el trabajo falla;
 *  - el HOMBRE MUERTO del worker: mira el DESTINO; con la última copia de hace 27 h avisa, UNA vez por
 *    incidente (encola un `SEND_EMAIL`), calla mientras siga igual y se re-arma al arreglarse; con
 *    Bunny caído espera 6 h antes de que eso sea el incidente; y el aviso del fallo en el acto.
 */
import { randomBytes } from "node:crypto";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { CLAVE_ESTADO_COPIAS } from "../src/config/constants";
import { leerEnv, VARIABLES_COPIAS, VARIABLES_COPIAS_LECTURA } from "../src/config/env";
import type { PrismaClient } from "../src/generated/prisma/client";
import { nombreCopia, nombrePrueba } from "../src/lib/copias";
import { almacenBunny } from "../src/server/copias/almacen";
import { avisarFalloCopia, leerEstadoCopias, revisarCopias } from "../src/server/copias/avisos";
import {
  CANDADO_DURACION_MS,
  conCandado,
  soltarCandado,
  tomarCandado,
} from "../src/server/copias/candado";
import { ErrorCopia } from "../src/server/copias/errores";
import { bucleWorker } from "../src/server/jobs/worker";
import { arrancarBunnyFalso, type BunnyFalso } from "./helpers/bunny-almacen-falso";
import { createTestPrisma, resetDb } from "./helpers/db";
import { falso } from "./helpers/valores-falsos";

const HORA = 60 * 60 * 1000;
const AHORA = new Date("2026-12-11T06:00:00Z");
const ADMIN = "admin@ejemplo.test";

describe("env: las variables de las copias", () => {
  const BASE = {
    APP_URL: "https://ejemplo.test",
    SOPORTE_EMAIL: "soporte@ejemplo.test",
    DATABASE_URL: falso("database-url-copias"),
    AUTH_SECRET: falso("auth-secret-copias"),
    BUNNY_STREAM_LIBRARY_ID: "1",
    BUNNY_STREAM_API_KEY: falso("bunny-api-copias"),
    BUNNY_CDN_HOSTNAME: "cdn.ejemplo.test",
    BUNNY_TOKEN_AUTH_KEY: falso("bunny-token-copias"),
  };
  const COPIAS = {
    COPIAS_BUNNY_ZONA: "revolflash-copias",
    COPIAS_BUNNY_HOST: "storage.bunnycdn.com",
    COPIAS_BUNNY_CLAVE: falso("copias-zona-env"),
    COPIAS_CLAVE: randomBytes(20).toString("hex"),
  };
  const fallos = (f: Record<string, string>) => {
    const r = leerEnv({ ...BASE, ...f });
    return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  };

  it("las cuatro, o ninguna, arrancan", () => {
    expect(fallos({})).toEqual([]);
    expect(fallos(COPIAS)).toEqual([]);
    expect(VARIABLES_COPIAS).toEqual(Object.keys(COPIAS));
  });

  it("a medias NO arranca, y el mensaje nombra lo que falta sin enseñar ningún valor", () => {
    for (const falta of VARIABLES_COPIAS) {
      const sin: Record<string, string> = { ...COPIAS };
      delete sin[falta];
      const f = fallos(sin);
      expect(f.join("\n"), falta).toContain(falta);
      for (const v of Object.values(COPIAS)) expect(f.join("\n")).not.toContain(v);
    }
  });

  it("COPIAS_CLAVE: exactamente 40 hex en minúsculas (la de `openssl rand -hex 20`)", () => {
    expect(fallos({ ...COPIAS, COPIAS_CLAVE: COPIAS.COPIAS_CLAVE.slice(0, 39) })).not.toEqual([]);
    expect(fallos({ ...COPIAS, COPIAS_CLAVE: `${COPIAS.COPIAS_CLAVE}0` })).not.toEqual([]);
    expect(fallos({ ...COPIAS, COPIAS_CLAVE: `${COPIAS.COPIAS_CLAVE.slice(0, 39)}g` })).not.toEqual(
      [],
    );
    expect(fallos({ ...COPIAS, COPIAS_CLAVE: `F${COPIAS.COPIAS_CLAVE.slice(1)}` })).not.toEqual([]);
  });

  it("el host va sin esquema y la zona con su forma", () => {
    expect(fallos({ ...COPIAS, COPIAS_BUNNY_HOST: "https://storage.bunnycdn.com" })).not.toEqual(
      [],
    );
    expect(fallos({ ...COPIAS, COPIAS_BUNNY_ZONA: "zona/../otra" })).not.toEqual([]);
  });

  // El aviso del WORKER, con la clave de SOLO LECTURA (en el .env general, sin las cuatro de arriba).
  const LECTURA = {
    COPIAS_LECTURA_ZONA: "revolflash-copias",
    COPIAS_LECTURA_HOST: "storage.bunnycdn.com",
    COPIAS_LECTURA_CLAVE: falso("copias-lectura-env"),
  };

  it("las tres de lectura arrancan SOLAS (el worker no tiene las cuatro), o con las cuatro", () => {
    expect(fallos(LECTURA)).toEqual([]);
    expect(fallos({ ...LECTURA, ...COPIAS })).toEqual([]);
    expect(VARIABLES_COPIAS_LECTURA).toEqual(Object.keys(LECTURA));
  });

  it("las de lectura a medias NO arrancan, y el mensaje nombra la que falta sin ningún valor", () => {
    for (const falta of VARIABLES_COPIAS_LECTURA) {
      const sin: Record<string, string> = { ...LECTURA };
      delete sin[falta];
      const f = fallos(sin).join("\n");
      expect(f, falta).toContain(falta);
      expect(f).not.toContain(LECTURA.COPIAS_LECTURA_CLAVE);
    }
    expect(fallos({ ...LECTURA, COPIAS_LECTURA_HOST: "https://x.test" })).not.toEqual([]);
  });
});

let prisma: PrismaClient;
beforeAll(() => {
  prisma = createTestPrisma(6);
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
});

describe("el candado", () => {
  it("dos que compiten a la vez: acierta UNA", async () => {
    const t0 = Date.now();
    const r = await Promise.all(
      Array.from({ length: 6 }, (_, i) => tomarCandado(prisma, `token-${i}`, t0)),
    );
    expect(r.filter(Boolean)).toHaveLength(1);
  });

  it("con el candado tomado, la segunda NO ejecuta nada (OCUPADO); suelto, sí", async () => {
    let dentro = 0;
    let fuera: unknown = null;
    await conCandado(prisma, async () => {
      fuera = await conCandado(prisma, async () => {
        dentro++;
      }).catch((e: unknown) => e);
    });
    expect(fuera).toBeInstanceOf(ErrorCopia);
    expect((fuera as ErrorCopia).tipo).toBe("OCUPADO");
    expect(dentro).toBe(0);
    await conCandado(prisma, async () => {
      dentro++;
    });
    expect(dentro).toBe(1);
  });

  it("se suelta también si el trabajo FALLA", async () => {
    await expect(
      conCandado(prisma, async () => {
        throw new Error("falla");
      }),
    ).rejects.toThrow("falla");
    expect(await tomarCandado(prisma, "otro", Date.now())).toBe(true);
  });

  it("uno que murió sin soltarlo caduca solo; antes de caducar, no se pisa", async () => {
    const t0 = Date.now();
    expect(await tomarCandado(prisma, "muerto", t0)).toBe(true);
    expect(await tomarCandado(prisma, "vivo", t0 + CANDADO_DURACION_MS - 1)).toBe(false);
    expect(await tomarCandado(prisma, "vivo", t0 + CANDADO_DURACION_MS + 1)).toBe(true);
    // Y el muerto, si resucita, no suelta el de otro.
    await soltarCandado(prisma, "muerto");
    expect(await tomarCandado(prisma, "tercero", t0 + CANDADO_DURACION_MS + 2)).toBe(false);
  });
});

describe("el hombre muerto (revisión diaria del worker)", () => {
  let bunny: BunnyFalso;
  const logs: string[] = [];
  beforeEach(async () => {
    bunny = await arrancarBunnyFalso(falso("bunny-zona-avisos"));
    logs.length = 0;
  });
  afterEach(async () => {
    await bunny.cerrar();
  });
  const revisar = (ahora: Date, adminEmail: string | undefined = ADMIN) =>
    revisarCopias(prisma, {
      almacen: almacenBunny({ base: bunny.base, zona: bunny.zona, clave: bunny.clave }),
      ahora,
      adminEmail,
      log: (m) => logs.push(m),
    });
  const correos = () => prisma.job.count({ where: { type: "SEND_EMAIL" } });
  const copiaHace = (h: number, ahora = AHORA) =>
    bunny.ficheros.set(nombreCopia(new Date(ahora.getTime() - h * HORA)), Buffer.from("x"));
  const pruebaHace = (dias: number, ok = true, ahora = AHORA) =>
    bunny.ficheros.set(
      nombrePrueba(new Date(ahora.getTime() - dias * 24 * HORA), ok),
      Buffer.from("{}"),
    );

  it("todo en plazo: no avisa, y el health lo ve", async () => {
    copiaHace(3);
    pruebaHace(2);
    const r = await revisar(AHORA);
    expect(r.avisado).toBe(false);
    expect(await correos()).toBe(0);
    expect(await leerEstadoCopias(prisma, AHORA)).toEqual({ ultimaHaceH: 3, pruebaOk: true });
  });

  it("la última copia de hace 27 h: AVISA, una vez por incidente, y se re-arma al arreglarse", async () => {
    copiaHace(27);
    pruebaHace(2);
    expect((await revisar(AHORA)).avisado).toBe(true);
    expect(await correos()).toBe(1);
    const job = await prisma.job.findFirstOrThrow({ where: { type: "SEND_EMAIL" } });
    expect(JSON.stringify(job.payload)).toContain(ADMIN);
    expect(JSON.stringify(job.payload)).toContain("27");

    // Una hora después, sigue igual: silencio.
    const luego = new Date(AHORA.getTime() + HORA);
    expect((await revisar(luego)).avisado).toBe(false);
    expect(await correos()).toBe(1);

    // Llega una copia: se re-arma (sin correo).
    copiaHace(0, luego);
    expect((await revisar(luego)).avisado).toBe(false);
    expect(await correos()).toBe(1);

    // Y si vuelve a pasar, vuelve a avisar.
    const masTarde = new Date(luego.getTime() + 30 * HORA);
    expect((await revisar(masTarde)).avisado).toBe(true);
    expect(await correos()).toBe(2);
  });

  it("la última prueba BUENA de hace 9 días avisa, aunque haya una fallida más nueva", async () => {
    copiaHace(3);
    pruebaHace(9);
    pruebaHace(2, false);
    const r = await revisar(AHORA);
    expect(r.avisado).toBe(true);
    expect(r.estado.pruebaOk).toBe(false);
  });

  it("la zona VACÍA (nunca hubo copia) también es un incidente", async () => {
    expect((await revisar(AHORA)).avisado).toBe(true);
  });

  it("Bunny caído: lanza (el worker reintenta en 1 h) hasta llevar 6 h sin poder mirarlo; entonces avisa", async () => {
    copiaHace(3);
    pruebaHace(2);
    await revisar(AHORA); // se pudo mirar a las 06:00
    bunny.caidas = 1000;
    await expect(revisar(new Date(AHORA.getTime() + 2 * HORA))).rejects.toThrow();
    expect(await correos()).toBe(0);
    const r = await revisar(new Date(AHORA.getTime() + 7 * HORA));
    expect(r.avisado).toBe(true);
    expect(await correos()).toBe(1);
  });

  it("el estado del health no cambia mientras no se pueda mirar (no inventa uno)", async () => {
    expect(await leerEstadoCopias(prisma, AHORA)).toBeNull();
    await prisma.systemState.create({
      data: { key: CLAVE_ESTADO_COPIAS, value: JSON.stringify({ ultimaCopia: null }) },
    });
    expect(await leerEstadoCopias(prisma, AHORA)).toBeNull();
  });

  it("el fallo en el acto encola su correo, una vez por ejecución", async () => {
    const error = new ErrorCopia("SUBIDA", "no se pudo subir");
    for (let i = 0; i < 2; i++) {
      await avisarFalloCopia(prisma, {
        adminEmail: ADMIN,
        que: "copia",
        error,
        ahora: AHORA,
        log: () => {},
      });
    }
    expect(await correos()).toBe(1);
    const job = await prisma.job.findFirstOrThrow({ where: { type: "SEND_EMAIL" } });
    expect(JSON.stringify(job.payload)).toContain("SUBIDA");
  });

  it("ni el aviso ni el log llevan la clave de la zona", async () => {
    bunny.caidas = 1000;
    await revisar(AHORA);
    const job = await prisma.job.findFirstOrThrow({ where: { type: "SEND_EMAIL" } });
    expect(`${JSON.stringify(job.payload)}\n${logs.join("\n")}`).not.toContain(bunny.clave);
  });
});

describe("está CABLEADO al worker, a hora fija", () => {
  it("el bucle real la llama al arrancar, la repite en 1 h si falla y luego a las 06:00 UTC", async () => {
    const T0 = new Date("2026-12-11T00:30:00Z");
    const relojes = [
      T0, // arranca: revisa (y falla)
      new Date(T0.getTime() + 30 * 60 * 1000), // 01:00: aún no
      new Date(T0.getTime() + HORA), // 01:30: reintento, sale bien
      new Date("2026-12-11T05:59:00Z"), // aún no
      new Date("2026-12-11T06:00:00Z"), // la de cada día
    ];
    const llamadas: string[] = [];
    let vuelta = 0;
    await bucleWorker(
      prisma,
      {},
      {
        workerToken: falso("w-copias"),
        limit: 1,
        intervaloMs: 1,
        ahora: () => relojes[Math.min(vuelta, relojes.length - 1)]!,
        parar: () => vuelta >= relojes.length,
        dormir: async () => {
          vuelta++;
        },
        revisarCopias: async (t) => {
          llamadas.push(t.toISOString());
          if (llamadas.length === 1) throw new Error("bunny no responde");
        },
      },
    );
    expect(llamadas).toEqual([
      "2026-12-11T00:30:00.000Z",
      "2026-12-11T01:30:00.000Z",
      "2026-12-11T06:00:00.000Z",
    ]);
  });
});

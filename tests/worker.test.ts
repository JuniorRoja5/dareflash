import { falso } from "./helpers/valores-falsos";
import { createServer, type AddressInfo, type Server } from "node:net";

import { createTransport } from "nodemailer";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { CONFIRM_WAKE_KEY } from "../src/config/constants";
import type { PrismaClient } from "../src/generated/prisma/client";
import { generarCodigoReferido } from "../src/server/auth/codigo-referido";
import { generarHandle } from "../src/server/auth/handle";
import type { EmailAdapter, EmailMessage } from "../src/server/email/adapter";
import { construirRegistro, type Registro } from "../src/server/jobs/registry";
import { escribirEstado, leerEstado } from "../src/server/services/system-state";
import {
  backoffMs,
  bucleWorker,
  esAmbiguo,
  JOB_TIMEOUT_MS,
  podarDone,
  procesarLote,
  REAPER_UMBRAL_MS,
  repasarColgados,
  sanearError,
  validarInvarianteReaper,
} from "../src/server/jobs/worker";

import { createTestPrisma, resetDb } from "./helpers/db";
import { diditSinUso } from "./helpers/didit-falso";

let prisma: PrismaClient;

beforeAll(() => {
  prisma = createTestPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
});

function fakeAdapter(opts: { fail?: boolean } = {}): EmailAdapter & { sent: EmailMessage[] } {
  const sent: EmailMessage[] = [];
  return {
    name: "fake",
    sent,
    async send(m) {
      if (opts.fail) throw new Error("boom");
      sent.push(m);
    },
  };
}

/** Registro con SEND_EMAIL (FAIL) + un tipo sintetico idempotente (REQUEUE) para el reaper. */
function registroFake(adapter: EmailAdapter): Registro {
  return {
    ...construirRegistro({
      db: prisma,
      emailAdapter: adapter,
      // Bunny no se ejercita en estas pruebas (solo SEND_EMAIL/reaper): stub inerte que cumple el tipo.
      didit: diditSinUso,
      bunny: {
        cliente: {
          crearVideo: async () => ({ guid: "x" }),
          getVideo: async () => ({ status: 4, length: 0, thumbnailFileName: null }),
          listVideos: async () => ({ items: [], totalItems: 0 }),
          deleteVideo: async () => {},
          setThumbnail: async () => {},
        },
        config: { libraryId: "lib", apiKey: falso("key") },
      },
    }),
    LEDGER_TEST: { reaper: "REQUEUE", async handler() {} },
  };
}

async function encolarEmail(to: string): Promise<void> {
  await prisma.job.create({
    data: {
      type: "SEND_EMAIL",
      payload: { to, subject: "s", text: "cuerpo/token" },
      runAt: new Date(),
    },
  });
}

/** Adaptador que SIEMPRE lanza `err` (para probar la clasificacion limpio/ambiguo). */
function adapterQueLanza(err: unknown): EmailAdapter {
  return {
    name: "err",
    async send() {
      throw err;
    },
  };
}

/** Error estilo nodemailer con su `command` (fase) y campos extra. */
function errorSmtp(command: string | undefined, extra: Record<string, unknown> = {}): Error {
  const e = new Error("fallo simulado");
  if (command !== undefined) (e as { command?: string }).command = command;
  return Object.assign(e, extra);
}

describe("worker: dispatch y reintentos", () => {
  it("procesa SEND_EMAIL, marca DONE y BORRA el payload (no retiene el token)", async () => {
    await encolarEmail("a@test.com");
    const adapter = fakeAdapter();
    const r = await procesarLote(prisma, registroFake(adapter), { workerToken: "w1", limit: 10 });

    expect(r).toEqual({ hechos: 1, fallidos: 0, liberados: 0 });
    expect(adapter.sent.map((m) => m.to)).toEqual(["a@test.com"]);
    const job = await prisma.job.findFirstOrThrow({ where: { type: "SEND_EMAIL" } });
    expect(job.status).toBe("DONE");
    expect(job.payload).toBeNull();
  });

  it("respeta el lote (limit)", async () => {
    for (let i = 0; i < 5; i++) await encolarEmail(`u${i}@test.com`);
    const r = await procesarLote(prisma, registroFake(fakeAdapter()), {
      workerToken: "w1",
      limit: 2,
    });
    expect(r.hechos).toBe(2);
    expect(await prisma.job.count({ where: { status: "PENDING" } })).toBe(3);
  });

  it("fallo LIMPIO (fase CONN): reintenta con backoff y agota a FAILED conservando el destinatario", async () => {
    await encolarEmail("a@test.com");
    // ETIMEDOUT en CONEXION: no se establecio sesion, el correo NO salio -> reintentar es seguro.
    const adapter = adapterQueLanza(errorSmtp("CONN", { code: "ETIMEDOUT" }));
    let now = new Date();
    for (let i = 0; i < 8; i++) {
      const pend = await prisma.job.findFirst({ where: { status: "PENDING" } });
      if (!pend) break;
      now = new Date(now.getTime() + 7 * 60 * 60 * 1000); // saltar el backoff
      await procesarLote(prisma, registroFake(adapter), { workerToken: `w${i}`, limit: 10, now });
    }
    const job = await prisma.job.findFirstOrThrow({ where: { type: "SEND_EMAIL" } });
    expect(job.status).toBe("FAILED"); // tras agotar los reintentos
    expect(job.attempts).toBe(job.maxAttempts);
    expect(job.payload).toEqual({ to: "a@test.com" });
  });

  it("fase CONN (corte transitorio): el PRIMER fallo deja PENDING para reintentar, no FAILED", async () => {
    await encolarEmail("a@test.com");
    await procesarLote(prisma, registroFake(adapterQueLanza(errorSmtp("CONN"))), {
      workerToken: "w1",
      limit: 10,
    });
    const job = await prisma.job.findFirstOrThrow({ where: { type: "SEND_EMAIL" } });
    expect(job.status).toBe("PENDING"); // el reintento existe para esto
    expect(job.attempts).toBe(1);
  });

  it("fase DATA (ambigua): FAILED directo, NO reintenta (pudo entregarse)", async () => {
    await encolarEmail("a@test.com");
    await procesarLote(prisma, registroFake(adapterQueLanza(errorSmtp("DATA"))), {
      workerToken: "w1",
      limit: 10,
    });
    const job = await prisma.job.findFirstOrThrow({ where: { type: "SEND_EMAIL" } });
    expect(job.status).toBe("FAILED");
    expect(job.attempts).toBe(1);
  });

  it("SIN command (sin senal de que no salio): ambiguo -> FAILED directo", async () => {
    await encolarEmail("a@test.com");
    await procesarLote(prisma, registroFake(adapterQueLanza(errorSmtp(undefined))), {
      workerToken: "w1",
      limit: 10,
    });
    const job = await prisma.job.findFirstOrThrow({ where: { type: "SEND_EMAIL" } });
    expect(job.status).toBe("FAILED");
    expect(job.attempts).toBe(1);
  });

  it("fallo AMBIGUO (JOB_TIMEOUT) sobre SEND_EMAIL -> FAILED directo, NO reencola (evita duplicado)", async () => {
    await encolarEmail("a@test.com");
    const colgado: EmailAdapter = {
      name: "colgado",
      async send() {
        await new Promise(() => {});
      },
    };
    // jobTimeoutMs pequeño: el handler cuelga -> conTimeout lanza JOB_TIMEOUT (ambiguo).
    const r = await procesarLote(prisma, registroFake(colgado), {
      workerToken: "w1",
      limit: 10,
      jobTimeoutMs: 50,
    });
    expect(r.fallidos).toBe(1);
    const job = await prisma.job.findFirstOrThrow({ where: { type: "SEND_EMAIL" } });
    expect(job.status).toBe("FAILED"); // NO PENDING: efecto pudo ocurrir, politica FAIL
    expect(job.attempts).toBe(1); // fue directo a FAILED, no agoto reintentos
    expect(job.payload).toEqual({ to: "a@test.com" });
    expect(job.lastError).toMatch(/ambiguo/i);
  });

  it("lastError SANEADO: guarda el code, nunca el mensaje crudo (posibles secretos)", async () => {
    await encolarEmail("a@test.com");
    const authFail = adapterQueLanza(
      errorSmtp("AUTH", { code: "EAUTH", responseCode: 535, message: "clave=SUPERSECRETO" }),
    );
    await procesarLote(prisma, registroFake(authFail), { workerToken: "w1", limit: 10 });
    const job = await prisma.job.findFirstOrThrow({ where: { type: "SEND_EMAIL" } });
    expect(job.status).toBe("PENDING"); // AUTH es fase limpia (no salio) -> reintenta
    expect(job.lastError).toBe("EAUTH (535)");
    expect(job.lastError ?? "").not.toMatch(/SUPERSECRETO/);
  });

  it("un tipo desconocido va a FAILED (no se queda colgado)", async () => {
    await prisma.job.create({ data: { type: "NO_EXISTE", runAt: new Date() } });
    const r = await procesarLote(prisma, registroFake(fakeAdapter()), {
      workerToken: "w1",
      limit: 10,
    });
    expect(r.fallidos).toBe(1);
    const job = await prisma.job.findFirstOrThrow({ where: { type: "NO_EXISTE" } });
    expect(job.status).toBe("FAILED");
  });
});

describe("worker: reaper con politica POR TIPO", () => {
  it("SEND_EMAIL colgado -> FAILED (no reenviar); tipo REQUEUE -> PENDING (idempotente)", async () => {
    const viejo = new Date(Date.now() - 20 * 60 * 1000);
    await prisma.job.create({
      data: {
        type: "SEND_EMAIL",
        status: "RUNNING",
        lockedAt: viejo,
        lockedBy: "muerto",
        runAt: viejo,
        payload: { to: "x@test.com", subject: "s", text: "cuerpo/token" },
      },
    });
    await prisma.job.create({
      data: {
        type: "LEDGER_TEST",
        status: "RUNNING",
        lockedAt: viejo,
        lockedBy: "muerto",
        runAt: viejo,
      },
    });
    await prisma.job.create({
      data: {
        type: "SEND_EMAIL",
        status: "RUNNING",
        lockedAt: new Date(),
        lockedBy: "vivo",
        runAt: new Date(),
      },
    });

    const r = await repasarColgados(prisma, registroFake(fakeAdapter()), { now: new Date() });
    expect(r).toEqual({ reencolados: 1, fallados: 1 });

    const email = await prisma.job.findFirstOrThrow({
      where: { type: "SEND_EMAIL", status: "FAILED" },
    });
    expect(email.payload).toEqual({ to: "x@test.com" });
    const ledger = await prisma.job.findFirstOrThrow({ where: { type: "LEDGER_TEST" } });
    expect(ledger.status).toBe("PENDING");
    const reciente = await prisma.job.findFirstOrThrow({ where: { lockedBy: "vivo" } });
    expect(reciente.status).toBe("RUNNING"); // no vencido: intacto
  });
});

describe("worker: backoff, jitter, invariante y clasificacion", () => {
  it("backoff 1m->5m->25m con jitter +-20% y TOPE por tipo", () => {
    const seisH = 6 * 60 * 60_000;
    expect(backoffMs(1, seisH, () => 0.5)).toBe(60_000);
    expect(backoffMs(2, seisH, () => 0.5)).toBe(300_000);
    expect(backoffMs(3, seisH, () => 0.5)).toBe(1_500_000);
    expect(backoffMs(10, seisH, () => 0.5)).toBe(seisH); // tope global
    // Tope de SEND_EMAIL (20 min): el 3er intento (25m base) se corta a 20m.
    expect(backoffMs(3, 20 * 60_000, () => 0.5)).toBe(20 * 60_000);
    expect(backoffMs(1, seisH, () => 0)).toBe(48_000); // -20%
    expect(backoffMs(1, seisH, () => 1)).toBe(72_000); // +20%
  });

  it("INVARIANTE: el timeout de un job debe ser < umbral del reaper (o hay doble ejecucion)", () => {
    expect(() => validarInvarianteReaper(60_000, 600_000)).not.toThrow();
    expect(() => validarInvarianteReaper(600_000, 600_000)).toThrow(/Invariante/);
    expect(JOB_TIMEOUT_MS).toBeLessThan(REAPER_UMBRAL_MS);
  });

  it("esAmbiguo: LIMPIO solo con senal positiva (fase antes de DATA); ante la duda, ambiguo", () => {
    // Fases ANTERIORES a los datos: no salio -> limpio.
    expect(esAmbiguo(errorSmtp("CONN"))).toBe(false);
    expect(esAmbiguo(errorSmtp("AUTH"))).toBe(false);
    expect(esAmbiguo(errorSmtp("RCPT TO"))).toBe(false);
    // La clave es la FASE, no el code: ETIMEDOUT en CONEXION es limpio.
    expect(esAmbiguo(errorSmtp("CONN", { code: "ETIMEDOUT" }))).toBe(false);
    // DATA, sin command, JOB_TIMEOUT o algo que no es Error -> ambiguo.
    expect(esAmbiguo(errorSmtp("DATA"))).toBe(true);
    expect(esAmbiguo(errorSmtp(undefined))).toBe(true);
    expect(esAmbiguo(Object.assign(new Error(""), { code: "JOB_TIMEOUT" }))).toBe(true);
    expect(esAmbiguo("no soy un Error")).toBe(true);
  });

  it("sanearError: code (+responseCode), etiqueta de certificado, nunca el mensaje crudo", () => {
    expect(
      sanearError(Object.assign(new Error("clave=SECRETO"), { code: "EAUTH", responseCode: 535 })),
    ).toBe("EAUTH (535)");
    expect(sanearError(Object.assign(new Error("x"), { code: "EDNS" }))).toBe("EDNS");
    expect(sanearError(new Error("certificate has expired"))).toBe("error de certificado TLS");
  });
});

describe("worker: exclusividad de reclamo", () => {
  it("dos workers a la vez NO procesan el mismo job (cada correo sale una sola vez)", async () => {
    const N = 8;
    for (let i = 0; i < N; i++) await encolarEmail(`u${i}@test.com`);
    const a1 = fakeAdapter();
    const a2 = fakeAdapter();

    const [r1, r2] = await Promise.all([
      procesarLote(prisma, registroFake(a1), { workerToken: "wA", limit: N }),
      procesarLote(prisma, registroFake(a2), { workerToken: "wB", limit: N }),
    ]);

    expect(r1.hechos + r2.hechos).toBe(N);
    const todos = [...a1.sent, ...a2.sent].map((m) => m.to);
    expect(todos).toHaveLength(N);
    expect(new Set(todos).size).toBe(N); // sin duplicados
    expect(await prisma.job.count({ where: { type: "SEND_EMAIL", status: "DONE" } })).toBe(N);
  });
});

describe("worker: apagado limpio con SIGTERM", () => {
  it("a mitad de un lote: los NO procesados quedan en PENDING (no en RUNNING)", async () => {
    for (let i = 0; i < 5; i++) await encolarEmail(`u${i}@test.com`);
    let procesados = 0;
    const sent: EmailMessage[] = [];
    const adapter: EmailAdapter = {
      name: "cuenta",
      async send(m) {
        procesados += 1;
        sent.push(m);
      },
    };
    const parar = (): boolean => procesados >= 1; // parar tras procesar el primero

    const r = await procesarLote(prisma, registroFake(adapter), {
      workerToken: "w1",
      limit: 5,
      parar,
    });

    expect(r.hechos).toBe(1);
    expect(r.liberados).toBe(4);
    expect(await prisma.job.count({ where: { status: "DONE" } })).toBe(1);
    expect(await prisma.job.count({ where: { status: "PENDING" } })).toBe(4);
    expect(await prisma.job.count({ where: { status: "RUNNING" } })).toBe(0); // ninguno colgado
  });

  it("bucleWorker: termina el lote en curso y sale; y si ya para, no reclama nada", async () => {
    for (let i = 0; i < 3; i++) await encolarEmail(`u${i}@test.com`);
    const adapter = fakeAdapter();
    // parar cuando el lote ya se envio: procesa los 3 y en la siguiente comprobacion sale.
    await bucleWorker(prisma, registroFake(adapter), {
      workerToken: "w1",
      limit: 10,
      intervaloMs: 1,
      parar: () => adapter.sent.length >= 3,
      dormir: async () => {},
    });
    expect(adapter.sent).toHaveLength(3);

    // Ya parando al arrancar: no reclama nada.
    await resetDb(prisma);
    for (let i = 0; i < 2; i++) await encolarEmail(`v${i}@test.com`);
    const a2 = fakeAdapter();
    await bucleWorker(prisma, registroFake(a2), {
      workerToken: "w2",
      limit: 10,
      intervaloMs: 1,
      parar: () => true,
      dormir: async () => {},
    });
    expect(a2.sent).toHaveLength(0);
    expect(await prisma.job.count({ where: { status: "PENDING" } })).toBe(2);
  });
});

describe("worker: poda de DONE", () => {
  it("borra los DONE con mas de N dias y conserva los recientes", async () => {
    const viejo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    await prisma.job.create({
      data: { type: "SEND_EMAIL", status: "DONE", runAt: viejo, createdAt: viejo },
    });
    await prisma.job.create({
      data: { type: "SEND_EMAIL", status: "DONE", runAt: new Date(), createdAt: new Date() },
    });
    const { total: borrados } = await podarDone(prisma, { dias: 7 });
    expect(borrados).toBe(1);
    expect(await prisma.job.count({ where: { status: "DONE" } })).toBe(1);
  });
});

describe("worker: event-kick del confirm (marca de wake en SystemState)", () => {
  it("una marca NUEVA fuerza el barrido antes de tiempo; la MISMA no re-dispara; otra nueva si", async () => {
    // Marca inicial (simula una subida previa que dejo fila PENDING + marca).
    await prisma.systemState.create({ data: { key: CONFIRM_WAKE_KEY, value: "M1" } });

    let corridas = 0;
    const confirmar = async () => {
      corridas++;
      return { revisados: 0, publicados: 0, fallidos: 0, pendientes: 0 };
    };

    let paso = 0;
    const snaps: number[] = []; // corridas acumuladas al FINAL de cada iteracion
    // Reloj pequeño (reaper/purga no saltan) y CONGELADO: tras la 1a corrida, proximoConfirm queda
    // en el futuro, asi que solo un kick puede volver a disparar el barrido.
    const reloj = new Date(1000);

    await bucleWorker(prisma, registroFake(fakeAdapter()), {
      workerToken: "wk",
      limit: 10,
      intervaloMs: 0,
      ahora: () => reloj,
      parar: () => paso >= 3,
      dormir: async () => {
        snaps.push(corridas);
        paso++;
        // Antes de la 3a iteracion, una marca NUEVA (M2): debe kickear pese a proximoConfirm futuro.
        if (paso === 2) {
          await prisma.systemState.update({
            where: { key: CONFIRM_WAKE_KEY },
            data: { value: "M2" },
          });
        }
      },
      confirmar,
      confirmActivoMs: 100_000,
      confirmReposoMs: 100_000,
    });

    // Iter 0: proximoConfirm=0 -> corre por TIEMPO, honra M1.               -> 1
    // Iter 1: proximoConfirm futuro, marca sigue M1 (honrada) -> NO corre.  -> 1
    // Iter 2: marca M2 NUEVA -> kick, corre pese a proximoConfirm futuro.   -> 2
    // Dientes: si NO se actualizara ultimoWakeHonrado, la iter 1 dispararia -> [1, 2, 3] (rojo).
    expect(snaps).toEqual([1, 1, 2]);
  });
});

describe("upload-credential: la marca de wake es ATOMICA con la fila Video", () => {
  it("crea la fila Video Y escribe la marca (valor fresco) en la MISMA transaccion", async () => {
    const user = await prisma.user.create({
      data: {
        email: "kick-ok@test.com",
        username: generarHandle(),
        referralCode: generarCodigoReferido(),
        passwordHash: "x",
      },
      select: { id: true },
    });
    const t0 = Date.now();
    await prisma.$transaction(async (tx) => {
      await tx.video.create({
        data: { userId: user.id, bunnyVideoId: "guid-kick-ok", title: "t" },
      });
      await escribirEstado(tx, CONFIRM_WAKE_KEY, String(Date.now()));
    });

    expect(
      await prisma.video.findUnique({ where: { bunnyVideoId: "guid-kick-ok" } }),
    ).not.toBeNull();
    const marca = await leerEstado(prisma, CONFIRM_WAKE_KEY);
    expect(marca).not.toBeNull();
    expect(Number(marca)).toBeGreaterThanOrEqual(t0); // valor FRESCO (timestamp de la subida)
  });

  it("si la creacion de la fila falla, la marca NO se persiste (rollback de la transaccion)", async () => {
    expect(await leerEstado(prisma, CONFIRM_WAKE_KEY)).toBeNull(); // sin marca previa

    await expect(
      prisma.$transaction(async (tx) => {
        // La marca se ESCRIBE dentro de la tx...
        await escribirEstado(tx, CONFIRM_WAKE_KEY, "DEBERIA_REVERTIR");
        // ...pero el create falla (userId inexistente viola la FK) -> toda la tx revierte.
        await tx.video.create({
          data: { userId: "usuario-que-no-existe", bunnyVideoId: "guid-kick-fail", title: "t" },
        });
      }),
    ).rejects.toThrow();

    // Pese a haberse escrito dentro de la tx, la marca revirtio con el fallo del create.
    expect(await leerEstado(prisma, CONFIRM_WAKE_KEY)).toBeNull();
  });
});

/**
 * EL NODEMAILER DE VERDAD, CONTRA UN SMTP FALSO (PNX, nodemailer 9 → 10).
 *
 * Los tests de arriba fabrican el error a mano (`errorSmtp("CONN")`): fijan la REGLA del worker, pero
 * no que la librería siga dando la forma que la regla lee. El salto de major de nodemailer (reescrita
 * en TypeScript, ESM + CJS) es justo lo que podría cambiarla en silencio: si `error.command` dejara de
 * llegar, todo fallo pasaría a AMBIGUO y un corte transitorio dejaría de reintentarse. Aquí el error lo
 * produce nodemailer, hablando SMTP con un servidor que contesta lo que le pedimos.
 */
describe("worker: SEND_EMAIL con el nodemailer real", () => {
  /**
   * Lo que contesta el servidor falso. `auth` y `starttls`, si vienen, hacen que el EHLO ANUNCIE esa
   * capacidad (AUTH PLAIN, STARTTLS) y que la orden se conteste con lo pedido.
   */
  type Respuestas = { rcpt?: string; datos?: string; auth?: string; starttls?: string };
  let servidor: Server | undefined;

  /** Un SMTP mínimo en 127.0.0.1: RCPT, el final de DATA, AUTH y STARTTLS contestan lo pedido. */
  async function smtpFalso(r: Respuestas): Promise<number> {
    servidor = createServer((s) => {
      let buffer = "";
      let enDatos = false;
      s.write("220 falso ESMTP\r\n");
      s.on("data", (trozo) => {
        buffer += trozo.toString("latin1");
        let fin: number;
        while ((fin = buffer.indexOf("\r\n")) >= 0) {
          const linea = buffer.slice(0, fin);
          buffer = buffer.slice(fin + 2);
          if (enDatos) {
            if (linea === ".") {
              enDatos = false;
              s.write(`${r.datos ?? "250 aceptado"}\r\n`);
            }
            continue;
          }
          const orden = linea.toUpperCase();
          if (orden.startsWith("EHLO")) {
            s.write("250-falso\r\n");
            if (r.auth) s.write("250-AUTH PLAIN\r\n");
            if (r.starttls) s.write("250-STARTTLS\r\n");
            s.write("250 OK\r\n");
          } else if (orden.startsWith("AUTH")) s.write(`${r.auth ?? "235 dentro"}\r\n`);
          else if (orden === "STARTTLS") s.write(`${r.starttls ?? "220 adelante"}\r\n`);
          else if (orden.startsWith("MAIL FROM")) s.write("250 OK\r\n");
          else if (orden.startsWith("RCPT TO")) s.write(`${r.rcpt ?? "250 OK"}\r\n`);
          else if (orden === "DATA") {
            enDatos = true;
            s.write("354 adelante\r\n");
          } else if (orden === "QUIT") s.end("221 adios\r\n");
          else s.write("250 OK\r\n");
        }
      });
    });
    await new Promise<void>((ok) => servidor!.listen(0, "127.0.0.1", ok));
    return (servidor!.address() as AddressInfo).port;
  }

  afterEach(async () => {
    await new Promise<void>((ok) => (servidor ? servidor.close(() => ok()) : ok()));
    servidor = undefined;
  });

  /**
   * El adaptador, con el transporte REAL apuntando al puerto dado:
   *  - "plano": sin TLS ni AUTH (es local);
   *  - "auth": con credenciales y sin TLS, para que el fallo caiga JUSTO en el AUTH (con `requireTLS`
   *    caería antes, en el STARTTLS, y el test pasaría por la razón equivocada);
   *  - "starttls": como el de producción en el 587, `requireTLS` (STARTTLS obligatorio).
   */
  function adaptadorReal(
    puerto: number,
    modo: "plano" | "auth" | "starttls" = "plano",
  ): EmailAdapter {
    const auth = { user: "origen@test.com", pass: falso("smtp-falso") };
    const transporte = createTransport({
      host: "127.0.0.1",
      port: puerto,
      secure: false,
      ...(modo === "plano" ? { ignoreTLS: true } : {}),
      ...(modo === "auth" ? { ignoreTLS: true, auth } : {}),
      ...(modo === "starttls" ? { requireTLS: true, auth } : {}),
      connectionTimeout: 3_000,
      greetingTimeout: 3_000,
      socketTimeout: 3_000,
    });
    return {
      name: "smtp-real",
      async send(m) {
        await transporte.sendMail({
          from: "origen@test.com",
          to: m.to,
          subject: m.subject,
          text: m.text,
        });
      },
    };
  }

  async function procesarUno(adapter: EmailAdapter) {
    await encolarEmail("a@test.com");
    await procesarLote(prisma, registroFake(adapter), { workerToken: "w1", limit: 10 });
    return prisma.job.findFirstOrThrow({ where: { type: "SEND_EMAIL" } });
  }

  it("aceptado: DONE", async () => {
    const job = await procesarUno(adaptadorReal(await smtpFalso({})));
    expect(job.status).toBe("DONE");
  });

  it("RCPT TO rechazado (antes de los datos): PENDING para reintentar, igual que hoy", async () => {
    const job = await procesarUno(adaptadorReal(await smtpFalso({ rcpt: "451 pruebe luego" })));
    expect(job.status, "un fallo limpio de nodemailer ya no se reintenta").toBe("PENDING");
    expect(job.attempts).toBe(1);
  });

  it("sin servidor (conexión rechazada, fase CONN): PENDING para reintentar", async () => {
    const puerto = await smtpFalso({});
    await new Promise<void>((ok) => servidor!.close(() => ok()));
    servidor = undefined;
    const job = await procesarUno(adaptadorReal(puerto));
    expect(job.status).toBe("PENDING");
    expect(job.attempts).toBe(1);
  });

  it("rechazo al final de DATA (pudo salir): FAILED sin reintento", async () => {
    const job = await procesarUno(adaptadorReal(await smtpFalso({ datos: "451 fallo local" })));
    expect(job.status).toBe("FAILED");
    expect(job.attempts).toBe(1);
  });

  it("454 al AUTH (fallo temporal del proveedor): PENDING con backoff, no FAILED", async () => {
    const job = await procesarUno(
      adaptadorReal(await smtpFalso({ auth: "454 4.7.0 pruebe luego" }), "auth"),
    );
    expect(job.status, "un fallo de inicio de sesión ya no se reintenta").toBe("PENDING");
    expect(job.attempts).toBe(1);
    expect(job.runAt.getTime(), "sin backoff: se reintentaría en el acto").toBeGreaterThan(
      Date.now(),
    );
  });

  it("535 al AUTH: PENDING, y al llegar al tope de intentos, FAILED", async () => {
    const adapter = adaptadorReal(await smtpFalso({ auth: "535 5.7.8 credenciales" }), "auth");
    await encolarEmail("a@test.com");
    let now = new Date();
    await procesarLote(prisma, registroFake(adapter), { workerToken: "w0", limit: 10, now });
    const primero = await prisma.job.findFirstOrThrow({ where: { type: "SEND_EMAIL" } });
    expect(primero.status).toBe("PENDING");
    for (let i = 1; i < 10; i++) {
      if (!(await prisma.job.findFirst({ where: { status: "PENDING" } }))) break;
      now = new Date(now.getTime() + 7 * 60 * 60 * 1000); // saltar el backoff
      await procesarLote(prisma, registroFake(adapter), { workerToken: `w${i}`, limit: 10, now });
    }
    const job = await prisma.job.findFirstOrThrow({ where: { type: "SEND_EMAIL" } });
    expect(job.status).toBe("FAILED");
    expect(job.attempts).toBe(job.maxAttempts);
  });

  it("454 al STARTTLS (el 587 lo exige): PENDING para reintentar", async () => {
    const job = await procesarUno(
      adaptadorReal(
        await smtpFalso({ auth: "235 dentro", starttls: "454 TLS no disponible" }),
        "starttls",
      ),
    );
    expect(job.status, "un fallo al subir a TLS ya no se reintenta").toBe("PENDING");
    expect(job.attempts).toBe(1);
  });
});

/**
 * CUÁNDO CUENTA UN INTENTO Y CUÁNDO CAMBIA EL ESTADO (PQA-2, hallazgo 27).
 *
 * El fallo: una sesión empezada seguía «En curso» en el panel y la pantalla de la persona decía «Te
 * quedan 3 intentos» con el botón de «Empezar», como si no hubiera ninguna. Lo que se mide aquí, por
 * las rutas reales y paso a paso:
 *
 *  1. LA SECUENCIA: abrir una sesión NO gasta un intento (aún no hay resultado) y volver a abrirla con
 *     Didit devolviendo la misma tampoco; la pantalla lo dice («enCurso», contando esta). En cuanto
 *     Didit decide (rechazada), cuenta; una abandonada no. El estado cambia al sincronizar.
 *  2. AL MIRAR: el GET de estado (lo que sondea la vuelta) encola EN EL ACTO la sincronización de la
 *     última sesión sin resultado, como mucho una por minuto, y solo de esa.
 *  3. EL PANEL dice fila a fila si cuenta como intento, con la misma regla: cuántas «cuentan» es
 *     exactamente lo que la pantalla descuenta.
 *
 * Para romperlo: volver a «previa» con una sesión a medias (rojo 1); no llamar a `sincronizarAlMirar`
 * en la ruta, o quitar el tope de `sincronizadaEn` (rojo 2); calcular `cuentaComoIntento` con otra
 * regla, p. ej. «todo lo que no es CADUCADA/ABANDONADA» (rojo 3).
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";
import type { DecisionDidit } from "../src/server/services/didit";
import { intentosDeVerificacion } from "../src/lib/verificacion-intentos";
import { type EstadoVerificacionPersona, vistaDeVerificacion } from "../src/lib/verificacion-vista";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import type { DiditFalso } from "./helpers/didit-falso";

const H = vi.hoisted(() => ({
  prisma: null as unknown as PrismaClient,
  user: {
    userId: "",
    sessionId: "s1",
    role: "USER" as const,
    esCuentaEmpresa: false,
    emailVerified: new Date() as Date | null,
  },
  env: {} as Record<string, unknown>,
  cliente: null as unknown as DiditFalso,
  ip: 0,
}));
vi.mock("@/server/db/client", () => ({
  get prisma() {
    return H.prisma;
  },
}));
vi.mock("@/config/env", () => ({
  get env() {
    return H.env;
  },
}));
vi.mock("@/server/auth/mutating-route", () => ({
  mutatingRoute:
    (handler: (req: Request, ctx: unknown, rc: unknown) => Promise<Response>) =>
    (req: Request, rc: unknown) =>
      handler(req, { user: H.user, env: H.env, prisma: H.prisma }, rc),
}));
vi.mock("@/server/auth/current-user", () => ({
  getCurrentUser: async () => (H.user.userId ? H.user : null),
}));
vi.mock("@/server/services/didit", async (original) => ({
  ...(await original<typeof import("../src/server/services/didit")>()),
  get clienteDiditReal() {
    return H.cliente;
  },
}));

const { POST: abrir } = await import("../src/app/api/verificacion/sesion/route");
const { GET: estadoGet } = await import("../src/app/api/verificacion/estado/route");
const { sincronizarVerificacion } = await import("../src/server/services/verificacion-sincronizar");
const { sincronizarAlMirar } = await import("../src/server/services/verificacion-al-mirar");
const { listarVerificaciones } = await import("../src/server/services/verificaciones-panel");
const { clienteDiditFalso } = await import("./helpers/didit-falso");
const { falso } = await import("./helpers/valores-falsos");

const CONFIGURADO = () => ({
  AUTH_SECRET: falso("auth-secret-verificacion-al-momento"),
  APP_URL: "https://x.test",
  PAGOS_SECRET: falso("pagos-verificacion-al-momento-de-cuarenta-c"),
  DIDIT_API_KEY: falso("didit-api-al-momento"),
  DIDIT_WORKFLOW_ID: "wf-1",
  DIDIT_WEBHOOK_SECRET: falso("didit-webhook-al-momento"),
  DIDIT_ENTORNO: "live",
  DIDIT_APP_ID: "app-1",
});
const CONFIG = {
  apiKey: falso("didit-api-al-momento"),
  workflowId: "wf-1",
  entorno: "live" as const,
};

let prisma: PrismaClient;
beforeAll(() => {
  prisma = createTestPrisma();
  H.prisma = prisma;
});
afterAll(async () => {
  await prisma.$disconnect();
});

/** Didit con una sesión «sin terminar» que devuelve igual mientras no se cambie `H_SESION`. */
let sesionActual = randomUUID();
beforeEach(async () => {
  await resetDb(prisma);
  H.user.userId = await crearUsuario(prisma);
  H.user.emailVerified = new Date();
  H.env = CONFIGURADO();
  sesionActual = randomUUID();
  H.cliente = clienteDiditFalso({
    crear: async () => ({
      sessionId: sesionActual,
      url: "https://verify.didit.me/s",
      estado: "CREADA",
    }),
  });
});

const pedirSesion = async () => {
  const r = await abrir(
    new Request("https://x.test/api/verificacion/sesion", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": `10.8.0.${(H.ip += 1)}` },
      body: "{}",
    }),
    undefined,
  );
  expect(r.status).toBe(200);
};
const mirar = async (): Promise<EstadoVerificacionPersona> => {
  const r = await estadoGet(new Request("https://x.test/api/verificacion/estado"));
  expect(r.status).toBe(200);
  return (await r.json()) as EstadoVerificacionPersona;
};
const jobsDeSincronizar = () =>
  prisma.job.findMany({
    where: { type: "VERIFICACION_SINCRONIZAR" },
    orderBy: { createdAt: "asc" },
  });

/** Lo que diga Didit al GET de la sesión, aplicado por el MISMO job que encoló el mirar. */
async function didit(estado: DecisionDidit["estado"], verificacionId: string) {
  const cliente = clienteDiditFalso({
    decision: async () => ({
      estado,
      entorno: "live",
      vendorData: H.user.userId,
      nombre: null,
      mayorDeEdad: null,
      documento: null,
    }),
  });
  await sincronizarVerificacion(
    prisma,
    { cliente, config: CONFIG, appUrl: "https://x.test" },
    verificacionId,
    new Date(),
  );
}

describe("1. la secuencia: cuándo cuenta un intento y qué dice la pantalla", () => {
  it("abrir no gasta; reabrir la misma tampoco; rechazada cuenta; abandonada no", async () => {
    // Nunca ha empezado: 3 y «previa».
    let e = await mirar();
    expect([e.estado, e.intentosRestantes, vistaDeVerificacion(e)]).toEqual([null, 3, "previa"]);

    // Abre la sesión: aún sin resultado → NO cuenta, y la pantalla dice que hay una a medias.
    await pedirSesion();
    e = await mirar();
    expect([e.estado, e.intentosRestantes, vistaDeVerificacion(e)]).toEqual([
      "CREADA",
      3,
      "enCurso",
    ]);

    // La vuelve a abrir (Didit devuelve la MISMA): una fila, y sigue sin contar.
    await pedirSesion();
    expect(await prisma.verificacionIdentidad.count()).toBe(1);
    expect((await mirar()).intentosRestantes).toBe(3);

    // Didit dice «In Progress»: el estado lo refleja en cuanto se sincroniza; sigue sin contar.
    const primera = (await prisma.verificacionIdentidad.findFirstOrThrow()).id;
    await didit("EN_CURSO", primera);
    e = await mirar();
    expect([e.estado, e.intentosRestantes, vistaDeVerificacion(e)]).toEqual([
      "EN_CURSO",
      3,
      "enCurso",
    ]);

    // Didit decide: rechazada. AHORA cuenta.
    await didit("RECHAZADA", primera);
    e = await mirar();
    expect([e.estado, e.intentosRestantes, vistaDeVerificacion(e)]).toEqual([
      "RECHAZADA",
      2,
      "rechazada",
    ]);

    // Otra sesión, que abandona: mientras está a medias, 2 contando esta; abandonada, sigue en 2.
    sesionActual = randomUUID();
    await pedirSesion();
    e = await mirar();
    expect([e.intentosRestantes, vistaDeVerificacion(e)]).toEqual([2, "enCurso"]);
    const segunda = (
      await prisma.verificacionIdentidad.findFirstOrThrow({
        where: { diditSessionId: sesionActual },
      })
    ).id;
    await didit("ABANDONADA", segunda);
    e = await mirar();
    expect([e.estado, e.intentosRestantes, vistaDeVerificacion(e)]).toEqual([
      "ABANDONADA",
      2,
      "noTerminaste",
    ]);
  });
});

describe("2. al mirar se encola ya la sincronización de la sesión sin resultado", () => {
  it("el GET de estado la encola en el acto, una por minuto, apuntando a ESA fila", async () => {
    await pedirSesion();
    const fila = await prisma.verificacionIdentidad.findFirstOrThrow();
    await mirar();
    await mirar(); // la vuelta sondea cada 3 s: no encola otra
    const jobs = await jobsDeSincronizar();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.payload).toEqual({ verificacionId: fila.id });
  });

  it("no encola si se sincronizó hace menos de un minuto; sí pasado el minuto", async () => {
    await pedirSesion();
    const fila = await prisma.verificacionIdentidad.findFirstOrThrow();
    const ahora = new Date();
    await prisma.verificacionIdentidad.update({
      where: { id: fila.id },
      data: { sincronizadaEn: new Date(ahora.getTime() - 30_000) },
    });
    expect(
      await sincronizarAlMirar(prisma, { userId: H.user.userId, entorno: "live", ahora }),
    ).toBe(false);
    await prisma.verificacionIdentidad.update({
      where: { id: fila.id },
      data: { sincronizadaEn: new Date(ahora.getTime() - 61_000) },
    });
    expect(
      await sincronizarAlMirar(prisma, { userId: H.user.userId, entorno: "live", ahora }),
    ).toBe(true);
  });

  it("solo la ÚLTIMA, solo sin resultado, sin purgar y de este entorno", async () => {
    const crear = (estado: string, haceMs: number, extra: Record<string, unknown> = {}) =>
      prisma.verificacionIdentidad.create({
        data: {
          userId: H.user.userId,
          diditSessionId: randomUUID(),
          entorno: "live",
          estado,
          creadaEn: new Date(Date.now() - haceMs),
          ...extra,
        },
      });
    const ahora = new Date();
    const mira = () =>
      sincronizarAlMirar(prisma, { userId: H.user.userId, entorno: "live", ahora });

    // Una EN_CURSO vieja debajo de una rechazada más nueva: la última está decidida → nada.
    await crear("EN_CURSO", 60 * 60_000);
    const rechazada = await crear("RECHAZADA", 10 * 60_000);
    expect(await mira()).toBe(false);

    // La última, sin resultado pero de OTRO entorno → nada (con estas claves no se lee).
    const sandbox = await crear("EN_CURSO", 5 * 60_000, { entorno: "sandbox" });
    expect(await mira()).toBe(false);

    // Purgada → nada.
    await prisma.verificacionIdentidad.update({
      where: { id: sandbox.id },
      data: { entorno: "live", purgadaEn: ahora },
    });
    expect(await mira()).toBe(false);

    // Sin purgar y de este entorno → sí.
    await prisma.verificacionIdentidad.update({
      where: { id: sandbox.id },
      data: { purgadaEn: null },
    });
    expect(await mira()).toBe(true);
    expect(rechazada.id).not.toBe(sandbox.id);
  });
});

describe("3. el panel dice fila a fila si cuenta, con la misma regla que la pantalla", () => {
  it("cuentan la rechazada y la a medias vieja; no la caducada ni la a medias que Didit reutiliza", async () => {
    const crear = (estado: string, haceMin: number) =>
      prisma.verificacionIdentidad.create({
        data: {
          userId: H.user.userId,
          diditSessionId: randomUUID(),
          entorno: "live",
          estado,
          creadaEn: new Date(Date.now() - haceMin * 60_000),
        },
        select: { id: true, estado: true, creadaEn: true },
      });
    const filas = [
      await crear("RECHAZADA", 400),
      await crear("CADUCADA", 300),
      await crear("EN_CURSO", 200),
      await crear("CREADA", 10),
    ];
    const { items } = await listarVerificaciones(prisma, { filtro: "TODAS" });
    const cuenta = new Map(items.map((v) => [v.id, v.cuentaComoIntento]));
    expect(filas.map((f) => [f.estado, cuenta.get(f.id)])).toEqual([
      ["RECHAZADA", true],
      ["CADUCADA", false],
      ["EN_CURSO", true],
      ["CREADA", false],
    ]);
    // Las que el panel marca son EXACTAMENTE las que descuenta la pantalla.
    const i = intentosDeVerificacion(filas, new Date());
    expect(items.filter((v) => v.cuentaComoIntento)).toHaveLength(i.total);
    expect((await mirar()).intentosRestantes).toBe(3 - i.total);
  });
});

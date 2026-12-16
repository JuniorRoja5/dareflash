/**
 * ABRIR UNA VERIFICACIÓN Y DECIR EN QUÉ VA (PV2): `POST /api/verificacion/sesion` y
 * `GET /api/verificacion/estado`, por las rutas de verdad (solo la sesión y Didit van doblados).
 *
 *  1. Sin configuración → 503 y Didit ni se toca. Sin correo confirmado → 403.
 *  2. Abre: llama a Didit con su `vendor_data`, idioma y vuelta (con el prefijo del idioma), apunta la
 *     fila (entorno, estado, `siguiente` solo si es local) y responde SOLO `{ url }`. Una sesión que
 *     Didit reutiliza no crea otra fila.
 *  3. Ya verificado en este entorno → 409 (una aprobación de sandbox no cuenta en live). Menor → 403.
 *  4. Intentos, en la BD: el 4.º en 30 días → 409 aunque se salte el rate-limit; caducadas y abandonadas
 *     no cuentan; la que Didit va a reutilizar, tampoco; 5 de por vida.
 *  5. Didit caído → 502 y no se apunta nada (no consume intento). El 6.º en una hora → 429.
 *  6. El estado: sin PII y sin el id de Didit.
 *
 * Para romperlo: no contar las pendientes (rojo 4); apuntar la fila antes de que Didit responda (rojo 5);
 * devolver el `session_id` en la respuesta (rojo 2 y 6).
 */
import { randomUUID } from "node:crypto";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// ESTE TEST NO ES DE LA PUERTA DE IDENTIDAD (PV3b): prueba la sesión de verificación y el GET de estado con la puerta APAGADA a propósito,
// como era cuando se escribió. La puerta encendida la fijan `identidad-encendida` y los `identidad-*`.
vi.mock("@/config/constants", async (original) => ({
  ...(await original<typeof import("@/config/constants")>()),
  VERIFICACION_IDENTIDAD_EXIGIDA: false,
}));

import type { PrismaClient } from "../src/generated/prisma/client";
import { intentosDeVerificacion } from "../src/lib/verificacion-intentos";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { congelarReloj, soltarReloj } from "./helpers/reloj";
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
const { GET: estado } = await import("../src/app/api/verificacion/estado/route");
const { prepararSesion } = await import("../src/server/services/verificacion");
const { clienteDiditFalso } = await import("./helpers/didit-falso");
const { falso } = await import("./helpers/valores-falsos");

const CONFIGURADO = () => ({
  AUTH_SECRET: falso("auth-secret-verificacion-sesion"),
  APP_URL: "https://x.test",
  PAGOS_SECRET: falso("pagos-verificacion-sesion-de-cuarenta-car"),
  DIDIT_API_KEY: falso("didit-api-sesion"),
  DIDIT_WORKFLOW_ID: "wf-1",
  DIDIT_WEBHOOK_SECRET: falso("didit-webhook-sesion"),
  DIDIT_ENTORNO: "live",
  DIDIT_APP_ID: "app-1",
});

let prisma: PrismaClient;
beforeAll(() => {
  prisma = createTestPrisma();
  H.prisma = prisma;
});
afterAll(async () => {
  await prisma.$disconnect();
});
afterEach(() => {
  soltarReloj();
});

/** Didit devuelve una sesión nueva en cada llamada (salvo que el caso diga otra cosa). */
const sesionNueva = () =>
  clienteDiditFalso({
    crear: async () => ({
      sessionId: randomUUID(),
      url: "https://verify.didit.me/s",
      estado: "CREADA",
    }),
  });

beforeEach(async () => {
  await resetDb(prisma);
  H.user.userId = await crearUsuario(prisma);
  H.user.emailVerified = new Date();
  H.env = CONFIGURADO();
  H.cliente = sesionNueva();
});

const pedir = (cuerpo: unknown = {}, cabeceras: Record<string, string> = {}) =>
  abrir(
    new Request("https://x.test/api/verificacion/sesion", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-real-ip": `10.9.0.${(H.ip += 1)}`,
        ...cabeceras,
      },
      body: JSON.stringify(cuerpo),
    }),
    undefined,
  );
const codigo = async (r: Response) => ({
  status: r.status,
  code: ((await r.json()) as { error?: { code: string } }).error?.code ?? "OK",
});
const filas = () => prisma.verificacionIdentidad.findMany({ where: { userId: H.user.userId } });

async function filaPrevia(estado: string, creadaEn = new Date()) {
  return prisma.verificacionIdentidad.create({
    data: {
      userId: H.user.userId,
      diditSessionId: randomUUID(),
      entorno: "live",
      estado,
      creadaEn,
    },
  });
}
async function aprobado(entorno: "live" | "sandbox", menor = false) {
  const f = await filaPrevia("APROBADA");
  await prisma.verificacionIdentidad.update({ where: { id: f.id }, data: { entorno } });
  await prisma.user.update({
    where: { id: H.user.userId },
    data: {
      identidadAprobadaId: f.id,
      identidadAprobadaEntorno: entorno,
      ...(menor ? { identidadMenorEn: new Date() } : {}),
    },
  });
}

describe("las puertas de la ruta", () => {
  it("sin configuración → 503 y Didit ni se toca", async () => {
    H.env = { AUTH_SECRET: falso("auth-secret-verificacion-sesion"), APP_URL: "https://x.test" };
    expect(await codigo(await pedir())).toEqual({
      status: 503,
      code: "VERIFICACION_NO_DISPONIBLE",
    });
    expect(H.cliente.llamadas).toEqual([]);
  });

  it("sin correo confirmado → 403", async () => {
    H.user.emailVerified = null;
    expect(await codigo(await pedir())).toEqual({ status: 403, code: "EMAIL_SIN_VERIFICAR" });
    expect(H.cliente.llamadas).toEqual([]);
  });
});

describe("abre la sesión", () => {
  it("responde SOLO { url } y apunta la fila con su entorno, su estado y un `siguiente` local", async () => {
    const r = await pedir({ siguiente: "/r/abc123/participar" });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ url: "https://verify.didit.me/s" });
    const [f] = await filas();
    expect(f).toMatchObject({
      entorno: "live",
      estado: "CREADA",
      siguiente: "/r/abc123/participar",
    });
  });

  it("un `siguiente` que no es local no se guarda", async () => {
    await pedir({ siguiente: "https://evil.example/x" });
    expect((await filas())[0]!.siguiente).toBe(null);
  });

  it("el idioma de la cuenta decide el de Didit y el prefijo de la vuelta; sin él, castellano sin prefijo", async () => {
    const vistos: unknown[] = [];
    H.cliente = clienteDiditFalso({
      crear: async () => ({ sessionId: randomUUID(), url: "https://u", estado: "CREADA" }),
    });
    const original = H.cliente.crearSesion.bind(H.cliente);
    H.cliente.crearSesion = async (c, e) => {
      vistos.push(e);
      return original(c, e);
    };
    await prisma.user.update({ where: { id: H.user.userId }, data: { idioma: "de" } });
    await pedir();
    await prisma.user.update({ where: { id: H.user.userId }, data: { idioma: null } });
    await pedir();
    expect(vistos).toEqual([
      expect.objectContaining({
        vendorData: H.user.userId,
        language: "de",
        callback: "https://x.test/de/verificacion/vuelta",
        expiracionS: 7200,
      }),
      expect.objectContaining({ language: "es", callback: "https://x.test/verificacion/vuelta" }),
    ]);
  });

  it("si Didit reutiliza la sesión sin terminar, no hay fila nueva", async () => {
    H.cliente = clienteDiditFalso({
      crear: async () => ({ sessionId: "la-misma", url: "https://u", estado: "CREADA" }),
    });
    await pedir();
    await pedir();
    expect(await filas()).toHaveLength(1);
  });
});

describe("ya verificado, menor", () => {
  it("aprobada en este entorno → 409 YA_VERIFICADO", async () => {
    await aprobado("live");
    expect(await codigo(await pedir())).toEqual({ status: 409, code: "YA_VERIFICADO" });
  });

  it("aprobada en sandbox, con DIDIT_ENTORNO=live → puede verificarse", async () => {
    await aprobado("sandbox");
    expect((await codigo(await pedir())).status).toBe(200);
  });

  it("menor → 403 IDENTIDAD_NO_HABILITADA", async () => {
    await aprobado("live", true);
    expect(await codigo(await pedir())).toEqual({ status: 403, code: "IDENTIDAD_NO_HABILITADA" });
  });
});

describe("los intentos, en la base de datos", () => {
  it("el 4.º en 30 días → 409 aunque se salte el rate-limit (también pendientes de resultado)", async () => {
    await filaPrevia("RECHAZADA");
    await filaPrevia("EN_REVISION");
    await filaPrevia("APROBADA");
    const r = await prepararSesion(prisma, {
      userId: H.user.userId,
      entorno: "live",
      ahora: new Date(),
    });
    expect(r).toEqual({ ok: false, rechazo: "LIMITE" });
    expect(await codigo(await pedir())).toEqual({ status: 409, code: "LIMITE_VERIFICACIONES" });
    expect(H.cliente.llamadas).toEqual([]);
  });

  it("caducadas y abandonadas no cuentan", async () => {
    await filaPrevia("RECHAZADA");
    await filaPrevia("RECHAZADA");
    await filaPrevia("CADUCADA");
    await filaPrevia("ABANDONADA");
    expect((await codigo(await pedir())).status).toBe(200);
  });

  it("la que Didit va a reutilizar no cuenta", async () => {
    await filaPrevia("RECHAZADA");
    await filaPrevia("RECHAZADA");
    await filaPrevia("EN_CURSO");
    expect((await codigo(await pedir())).status).toBe(200);
  });

  it("5 de por vida, aunque sean viejas", async () => {
    const viejo = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000);
    for (let i = 0; i < 5; i += 1) await filaPrevia("RECHAZADA", viejo);
    expect(await codigo(await pedir())).toEqual({ status: 409, code: "LIMITE_VERIFICACIONES" });
  });

  it("la regla pura: restantes, ventana y total", () => {
    const ahora = new Date("2026-12-04T00:00:00Z");
    const f = (estado: string, dias = 0) => ({
      estado,
      creadaEn: new Date(ahora.getTime() - dias * 86_400_000),
    });
    expect(intentosDeVerificacion([], ahora)).toMatchObject({ restantes: 3, puede: true });
    expect(intentosDeVerificacion([f("RECHAZADA"), f("EN_CURSO")], ahora)).toMatchObject({
      ventana: 1,
      restantes: 2,
    });
    expect(intentosDeVerificacion([f("RECHAZADA", 40), f("RECHAZADA", 40)], ahora)).toMatchObject({
      ventana: 0,
      total: 2,
      restantes: 3,
    });
    expect(
      intentosDeVerificacion(
        [1, 2, 3, 4].map(() => f("RECHAZADA", 100)),
        ahora,
      ),
    ).toMatchObject({ restantes: 1 });
  });
});

describe("cuando Didit falla, y el martilleo", () => {
  it("Didit caído → 502 y no se apunta nada (no consume intento)", async () => {
    H.cliente = clienteDiditFalso({
      crear: async () => {
        throw new Error("caído");
      },
    });
    expect(await codigo(await pedir())).toEqual({ status: 502, code: "VERIFICACION_NO_ABRE" });
    expect(await filas()).toHaveLength(0);
  });

  it("el 6.º en una hora → 429, antes de llamar a Didit", async () => {
    // Reloj CONGELADO lejos de un borde de ventana: si no, la 6.ª podía caer en una ventana nueva.
    congelarReloj();
    H.cliente = clienteDiditFalso({
      crear: async () => ({ sessionId: "la-misma", url: "https://u", estado: "CREADA" }),
    });
    for (let i = 0; i < 5; i += 1) expect((await codigo(await pedir())).status).toBe(200);
    expect(await codigo(await pedir())).toEqual({ status: 429, code: "RATE_LIMITED" });
    expect(H.cliente.llamadas).toHaveLength(5);
    soltarReloj();
  });
});

describe("GET /api/verificacion/estado", () => {
  it("sin PII y sin el id de Didit", async () => {
    await filaPrevia("EN_REVISION");
    const r = await estado(new Request("https://x.test/api/verificacion/estado"));
    const cuerpo = (await r.json()) as Record<string, unknown>;
    // Lista CERRADA de claves (PV3 sumó menor, disponible, puerta y siguiente): una clave nueva se
    // decide aquí, no se cuela.
    expect(Object.keys(cuerpo).sort()).toEqual([
      "disponible",
      "duplicada",
      "estado",
      "habilitado",
      "intentosRestantes",
      "menor",
      "puerta",
      "siguiente",
    ]);
    expect(cuerpo).toEqual({
      estado: "EN_REVISION",
      habilitado: false,
      intentosRestantes: 2,
      menor: false,
      duplicada: false,
      disponible: true,
      // Con la puerta apagada no hay motivo: nadie tiene que verificarse.
      puerta: null,
      siguiente: null,
    });
    expect(JSON.stringify(cuerpo)).not.toContain(H.user.userId);
  });

  it("`siguiente` es el de la ÚLTIMA fila, y solo si es local", async () => {
    const f = await filaPrevia("EN_CURSO");
    const pedirEstado = async () =>
      (await (await estado(new Request("https://x.test/api/verificacion/estado"))).json()) as {
        siguiente: string | null;
      };
    await prisma.verificacionIdentidad.update({
      where: { id: f.id },
      data: { siguiente: "/r/abc123/participar" },
    });
    expect((await pedirEstado()).siguiente).toBe("/r/abc123/participar");
    // Una fila vieja (de antes de validarlo al guardar) con un destino ajeno no se devuelve.
    for (const malo of ["//evil.example", "/\t/evil", "https://evil.example/x"]) {
      await prisma.verificacionIdentidad.update({ where: { id: f.id }, data: { siguiente: malo } });
      expect((await pedirEstado()).siguiente).toBe(null);
    }
    // Y una fila más nueva sin destino manda sobre la anterior que lo tenía.
    await prisma.verificacionIdentidad.update({
      where: { id: f.id },
      data: { siguiente: "/wallet", creadaEn: new Date(Date.now() - 60_000) },
    });
    await filaPrevia("EN_CURSO");
    expect((await pedirEstado()).siguiente).toBe(null);
  });

  it("`siguiente=//evil.example` o `/\\t/evil` al abrir → no se guarda", async () => {
    await pedir({ siguiente: "//evil.example" });
    await pedir({ siguiente: "/\t/evil" });
    expect((await filas()).map((f) => f.siguiente)).toEqual([null, null]);
  });

  it("aprobada en este entorno → habilitado", async () => {
    await aprobado("live");
    const cuerpo = await (
      await estado(new Request("https://x.test/api/verificacion/estado"))
    ).json();
    expect(cuerpo).toMatchObject({ estado: "APROBADA", habilitado: true });
  });
});

describe("la sesión de otra cuenta no se entrega (corrección del 5 dic)", () => {
  it("Didit devuelve una sesión que ya es de otra cuenta → 502 y sin url", async () => {
    const otra = await crearUsuario(prisma);
    await prisma.verificacionIdentidad.create({
      data: { userId: otra, diditSessionId: "sesion-ajena", entorno: "live", estado: "EN_CURSO" },
    });
    H.cliente = clienteDiditFalso({
      crear: async () => ({
        sessionId: "sesion-ajena",
        url: "https://verify.didit.me/ajena",
        estado: "EN_CURSO",
      }),
    });
    const r = await pedir();
    const cuerpo = (await r.json()) as Record<string, unknown>;
    expect(r.status).toBe(502);
    expect(cuerpo).not.toHaveProperty("url");
    expect(JSON.stringify(cuerpo)).not.toContain("verify.didit.me");
    // Y la fila ajena sigue siendo de su dueña.
    expect(
      (
        await prisma.verificacionIdentidad.findUniqueOrThrow({
          where: { diditSessionId: "sesion-ajena" },
        })
      ).userId,
    ).toBe(otra);
  });
});

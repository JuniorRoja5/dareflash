/**
 * «TIENES QUE VERIFICARTE» AL REGISTRARSE Y EN EL ESTADO, CON LA PUERTA APAGADA Y ENCENDIDA (PV3 · C3).
 * La constante se enciende SOLO aquí, con un mock de `@/config/constants` (en el código sigue apagada).
 *
 *  1. Apagada: el registro no deja ningún aviso, y `GET /api/verificacion/estado` responde
 *     `puerta: null` (nadie tiene que verificarse).
 *  2. Encendida: un aviso VERIFICACION_REGISTRO por cuenta nueva (con su clave: la propia cuenta); un
 *     segundo registro con el mismo correo no añade otro; el alta de EMPRESA nunca lo lleva. Y el
 *     estado dice `puerta: "SIN_VERIFICAR"`.
 *
 * Para romperlo: quitar el `if (VERIFICACION_IDENTIDAD_EXIGIDA)` del registro (rojo 1); emitir el aviso
 * en el camino del correo existente (rojo 2); pasar `exigida: true` fijo al estado (rojo 1).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";

import { contrasenaFalsa } from "./helpers/valores-falsos";

const H = vi.hoisted(() => ({
  prisma: null as unknown as PrismaClient,
  exigida: false,
  userId: "",
}));
vi.mock("@/config/constants", async (original) => {
  const real = await original<typeof import("../src/config/constants")>();
  return {
    ...real,
    get VERIFICACION_IDENTIDAD_EXIGIDA() {
      return H.exigida;
    },
  };
});
vi.mock("@/server/db/client", () => ({
  get prisma() {
    return H.prisma;
  },
}));
vi.mock("@/config/env", async () => {
  const { falso: f } = await import("./helpers/valores-falsos");
  return {
    env: {
      AUTH_SECRET: f("auth-secret-verificacion-registro"),
      APP_URL: "https://x.test",
      ADMIN_EMAIL: null,
      PAGOS_SECRET: f("pagos-verificacion-registro-de-cuarenta-c"),
      DIDIT_API_KEY: f("didit-api-registro"),
      DIDIT_WORKFLOW_ID: "wf-1",
      DIDIT_WEBHOOK_SECRET: f("didit-webhook-registro"),
      DIDIT_ENTORNO: "live",
      DIDIT_APP_ID: "app-1",
    },
  };
});
vi.mock("@/server/auth/current-user", () => ({
  getCurrentUser: async () =>
    H.userId ? { userId: H.userId, sessionId: "s1", role: "USER", esCuentaEmpresa: false } : null,
}));

const { createTestPrisma, resetDb } = await import("./helpers/db");
const { registerUser } = await import("../src/server/auth/registration");
const { altaEmpresaDesdeCero } = await import("../src/server/services/empresas");
const { GET: estado } = await import("../src/app/api/verificacion/estado/route");

const APP = "https://x.test";
const PASS = contrasenaFalsa("verificacion-registro-larga");
const HOY = new Date("2026-12-01T00:00:00.000Z");

let prisma: PrismaClient;
beforeAll(() => {
  prisma = createTestPrisma();
  H.prisma = prisma;
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  H.exigida = false;
  H.userId = "";
});

const registrar = (email: string) =>
  registerUser(prisma, {
    email,
    password: PASS,
    birthDate: new Date("1990-05-05T00:00:00.000Z"),
    terminosAceptadosEn: HOY,
    appUrl: APP,
    idiomaElegido: null,
    idiomaDeLaPagina: "es",
  });
const avisosDeRegistro = () =>
  prisma.notification.findMany({
    where: { tipo: "VERIFICACION_REGISTRO" },
    select: { userId: true, refType: true, refId: true },
  });
const idDe = async (email: string) =>
  (await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } })).id;
const puertaDelEstado = async () =>
  (
    (await (await estado(new Request(`${APP}/api/verificacion/estado`))).json()) as {
      puerta: string | null;
    }
  ).puerta;

describe("puerta apagada: nadie tiene que verificarse", () => {
  it("el registro no deja aviso, y el estado dice puerta: null", async () => {
    await registrar("ana@ejemplo.test");
    expect(await avisosDeRegistro()).toEqual([]);
    H.userId = await idDe("ana@ejemplo.test");
    expect(await puertaDelEstado()).toBe(null);
  });
});

describe("puerta encendida", () => {
  beforeEach(() => {
    H.exigida = true;
  });

  it("un aviso por cuenta nueva, con la cuenta como clave; repetir el correo no añade otro", async () => {
    await registrar("ana@ejemplo.test");
    await registrar("ana@ejemplo.test");
    const id = await idDe("ana@ejemplo.test");
    expect(await avisosDeRegistro()).toEqual([{ userId: id, refType: "USER", refId: id }]);
    H.userId = id;
    expect(await puertaDelEstado()).toBe("SIN_VERIFICAR");
  });

  it("el alta de una EMPRESA nunca lo lleva", async () => {
    await altaEmpresaDesdeCero(
      prisma,
      {
        email: "duena@empresa.test",
        password: PASS,
        terminosAceptadosEn: HOY,
        nombre: "Panadería La Espiga",
        tipoCuenta: "EMPRESA",
        tipoNegocio: "FISICO",
        paisIso: "ES",
        personaContacto: "Lucía",
        webUrl: "https://laespiga.test",
      },
      {
        adminEmail: null,
        urlPanel: `${APP}/panel/empresas`,
        appUrl: APP,
        idiomaElegido: null,
        idiomaDeLaPagina: "es",
      },
    );
    expect(await prisma.user.count()).toBe(1);
    expect(await avisosDeRegistro()).toEqual([]);
  });
});

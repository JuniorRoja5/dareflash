/**
 * LA PUERTA DE IDENTIDAD, ENCENDIDA POR DEFECTO (PV3b · D).
 *
 * Con la constante REAL (`VERIFICACION_IDENTIDAD_EXIGIDA`, sin doblar) y Didit configurado, por las
 * cuatro rutas de VERDAD (solo `mutatingRoute`, la sesión y Bunny van doblados, como en
 * `rutas-identidad-congeladas`, que sigue documentando el comportamiento APAGADO):
 *  - participar en un reto sin verificar → 403 VERIFICACION_REQUERIDA, sin vídeo ni participación;
 *  - guardar o cambiar un método de cobro, o pedir el cobro, sin verificar → 403
 *    COBRO_REQUIERE_VERIFICACION, sin método ni retirada y con el saldo intacto;
 *  - la subida libre (sin reto) → permitida;
 *  - y con la identidad aprobada en el entorno de Didit configurado, todo pasa.
 * Y, también con la constante real: el registro deja el aviso «verifica tu identidad», el GET de estado
 * dice SIN_VERIFICAR, y la página del reto manda las frases (lee esta misma constante).
 *
 * Para romperlo: volver a poner la constante en `false` (rojo todo menos la subida libre).
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cuerpoDeIban } from "./helpers/cuentas";
import { levantarWiseFalso, type WiseFalso } from "./helpers/wise-falso";

import { VERIFICACION_IDENTIDAD_EXIGIDA } from "../src/config/constants";
import type { PrismaClient } from "../src/generated/prisma/client";
import { generarPublicCode } from "../src/server/services/reto-codigo";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { contrasenaFalsa, falso } from "./helpers/valores-falsos";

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
  guid: 0,
}));

vi.mock("@/server/db/client", () => ({
  get prisma() {
    return H.prisma;
  },
}));
// Didit CONFIGURADO (en sandbox): sin él la puerta encendida responde «no disponible», que es otro caso.
vi.mock("@/config/env", async () => {
  const { falso: f } = await import("./helpers/valores-falsos");
  return {
    env: {
      AUTH_SECRET: f("auth-identidad-encendida"),
      APP_URL: "https://x.test",
      PAGOS_SECRET: f("pagos-identidad-encendida-de-cuarenta-caracteres-o-mas"),
      DIDIT_API_KEY: f("didit-api-identidad-encendida"),
      DIDIT_WORKFLOW_ID: "workflow-identidad-encendida",
      DIDIT_WEBHOOK_SECRET: f("didit-webhook-identidad-encendida"),
      DIDIT_ENTORNO: "sandbox",
      DIDIT_APP_ID: "app-identidad-encendida",
    },
  };
});
vi.mock("@/server/auth/mutating-route", () => ({
  mutatingRoute:
    (handler: (req: Request, ctx: unknown, rc: unknown) => Promise<Response>) =>
    (req: Request, rc: unknown) =>
      handler(req, { user: H.user, env: H.env, prisma: H.prisma }, rc),
}));
vi.mock("@/server/auth/current-user", () => ({
  getCurrentUser: async () => (H.user.userId ? H.user : null),
}));
vi.mock("@/server/services/bunny", async (original) => ({
  ...(await original<typeof import("../src/server/services/bunny")>()),
  crearObjetoVideo: async () => `guid-${(H.guid += 1)}`,
  credencialSubidaTus: () => ({
    libraryId: "1",
    videoId: "v",
    signature: "s",
    expirationTime: 1,
    endpointTus: "https://tus.test",
  }),
}));

// PCI: la ruta valida la cuenta contra Wise antes de guardarla. Aquí, contra el Wise falso (respuestas
// REALES guardadas en `tests/fixtures/wise`): la CI no llama a Wise.
const WISE = vi.hoisted(() => ({
  cliente: null as import("../src/server/services/wise").ClienteWise | null,
}));
vi.mock("@/server/services/wise", async (original) => ({
  ...(await original<typeof import("../src/server/services/wise")>()),
  clienteWise: () => WISE.cliente!,
}));

const { POST: subir } = await import("../src/app/api/videos/upload-credential/route");
const { POST: crearMetodo } = await import("../src/app/api/metodos-pago/route");
const { PUT: reemplazarMetodo } = await import("../src/app/api/metodos-pago/[id]/route");
const { POST: pedirRetirada } = await import("../src/app/api/retiradas/route");
const { registerUser } = await import("../src/server/auth/registration");
const { GET: estado } = await import("../src/app/api/verificacion/estado/route");
const { cifrarNombreVerificado } = await import("../src/server/security/cifrado-pagos");
const { serializarNombreVerificado } = await import("../src/lib/titular-coincide");

const IBAN_OK = "ES9121000418450200051332";
const IBAN_OTRO = "DE89370400440532013000";

let prisma: PrismaClient;
let wiseFalso: WiseFalso;
beforeAll(async () => {
  wiseFalso = await levantarWiseFalso();
  const { crearClienteWise } = await vi.importActual<typeof import("../src/server/services/wise")>(
    "../src/server/services/wise",
  );
  WISE.cliente = crearClienteWise({ base: wiseFalso.base });
});
afterAll(() => wiseFalso.cerrar());

beforeAll(() => {
  prisma = createTestPrisma();
  H.prisma = prisma;
  H.env = { AUTH_SECRET: falso("auth-identidad-encendida") };
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  H.user.userId = await crearUsuario(prisma, { walletBalanceCents: 20_000 });
  H.user.emailVerified = new Date();
  H.guid = 0;
});

const json = (url: string, metodo: string, cuerpo: unknown) =>
  new Request(`http://test${url}`, {
    method: metodo,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(cuerpo),
  });

async function reto() {
  const admin = await crearUsuario(prisma);
  const r = await prisma.challenge.create({
    data: {
      title: "Reto",
      slug: `reto-${randomUUID().slice(0, 8)}`,
      publicCode: generarPublicCode(),
      category: "fitness",
      status: "PUBLISHED",
      prizeCurrency: "USD",
      startsAt: new Date(Date.now() - 3_600_000),
      deadline: new Date(Date.now() + 86_400_000),
      nivelMinimo: "rookie",
      createdById: admin,
    },
    select: { id: true },
  });
  return r.id;
}

const subida = (cuerpo: unknown) =>
  subir(json("/api/videos/upload-credential", "POST", cuerpo), undefined);
const banco = (iban = IBAN_OK) => cuerpoDeIban({ iban, titular: "Marta Ruiz" });
const metodo = (cuerpo: unknown) =>
  crearMetodo(json("/api/metodos-pago", "POST", cuerpo), undefined);
const reemplazo = (id: string, cuerpo: unknown) =>
  reemplazarMetodo(json(`/api/metodos-pago/${id}`, "PUT", cuerpo), {
    params: Promise.resolve({ id }),
  });
const retirada = (metodoPagoId: string, importeCents: number) =>
  pedirRetirada(
    json("/api/retiradas", "POST", { clave: randomUUID(), importeCents, metodoPagoId }),
    undefined,
  );
const codigo = async (res: Response) => ({
  status: res.status,
  code: ((await res.json()) as { error?: { code?: string } }).error?.code,
});

/** La identidad aprobada en el entorno configurado: lo único que habilita con la puerta encendida. */
async function aprobar(userId: string, entorno = "sandbox") {
  const v = await prisma.verificacionIdentidad.create({
    data: { userId, diditSessionId: randomUUID(), entorno, estado: "APROBADA" },
  });
  await prisma.user.update({
    where: { id: userId },
    data: {
      identidadAprobadaId: v.id,
      identidadAprobadaEntorno: entorno,
      // El nombre del documento, el del titular de `banco` (PV4): el alta comprueba el titular.
      nombreVerificadoCifrado: cifrarNombreVerificado(
        serializarNombreVerificado({ nombre: "Marta", apellidos: "Ruiz" }),
      ),
    },
  });
}

/** Un método guardado mientras estaba aprobada, y luego la aprobación retirada. */
async function metodoDirecto(): Promise<string> {
  await aprobar(H.user.userId);
  const r = await metodo(banco());
  const id = ((await r.json()) as { id: string }).id;
  // Y se le quita la aprobación: lo que se prueba es la puerta al PEDIR, con un método ya guardado.
  await prisma.user.update({
    where: { id: H.user.userId },
    data: { identidadAprobadaId: null, identidadAprobadaEntorno: null },
  });
  return id;
}

describe("la puerta sale ENCENDIDA", () => {
  it("la constante es true", () => {
    expect(VERIFICACION_IDENTIDAD_EXIGIDA).toBe(true);
  });

  it("participar en un reto sin verificar → VERIFICACION_REQUERIDA, sin vídeo", async () => {
    expect(await codigo(await subida({ title: "V", challengeId: await reto() }))).toEqual({
      status: 403,
      code: "VERIFICACION_REQUERIDA",
    });
    expect(await prisma.video.count()).toBe(0);
    expect(await prisma.submission.count()).toBe(0);
  });

  it("la subida libre sigue permitida", async () => {
    const res = await subida({ title: "V", category: "fitness" });
    expect(res.status).toBe(200);
    expect(await prisma.video.count()).toBe(1);
  });

  it("guardar un método sin verificar → COBRO_REQUIERE_VERIFICACION, sin método", async () => {
    expect(await codigo(await metodo(banco()))).toEqual({
      status: 403,
      code: "COBRO_REQUIERE_VERIFICACION",
    });
    expect(await prisma.paymentMethod.count()).toBe(0);
  });

  it("cambiar un método sin verificar → COBRO_REQUIERE_VERIFICACION", async () => {
    const id = await metodoDirecto();
    expect(await codigo(await reemplazo(id, banco(IBAN_OTRO)))).toEqual({
      status: 403,
      code: "COBRO_REQUIERE_VERIFICACION",
    });
  });

  it("pedir el cobro sin verificar → COBRO_REQUIERE_VERIFICACION, con el saldo intacto", async () => {
    const id = await metodoDirecto();
    expect(await codigo(await retirada(id, 6_000))).toEqual({
      status: 403,
      code: "COBRO_REQUIERE_VERIFICACION",
    });
    expect(await prisma.withdrawal.count()).toBe(0);
    const u = await prisma.user.findUniqueOrThrow({
      where: { id: H.user.userId },
      select: { walletBalanceCents: true },
    });
    expect(u.walletBalanceCents).toBe(20_000);
  });

  it("aprobada en el entorno configurado: participa, guarda el método y cobra", async () => {
    await aprobar(H.user.userId);
    expect((await subida({ title: "V", challengeId: await reto() })).status).toBe(200);
    const r = await metodo(banco());
    expect(r.status).toBe(200);
    const id = ((await r.json()) as { id: string }).id;
    expect((await retirada(id, 6_000)).ok).toBe(true);
    expect(await prisma.withdrawal.count()).toBe(1);
  });

  describe("PDC: con el documento en otra cuenta viva (`identidadDuplicadaEn`), nada", () => {
    const duplicar = () =>
      prisma.user.update({
        where: { id: H.user.userId },
        data: { identidadDuplicadaEn: new Date() },
      });

    it("participar → 403 DOCUMENTO_EN_OTRA_CUENTA, sin vídeo", async () => {
      await duplicar();
      expect(await codigo(await subida({ title: "V", challengeId: await reto() }))).toEqual({
        status: 403,
        code: "DOCUMENTO_EN_OTRA_CUENTA",
      });
      expect(await prisma.submission.count()).toBe(0);
    });

    it("guardar un método → 403 DOCUMENTO_EN_OTRA_CUENTA, sin método", async () => {
      await duplicar();
      expect(await codigo(await metodo(banco()))).toEqual({
        status: 403,
        code: "DOCUMENTO_EN_OTRA_CUENTA",
      });
      expect(await prisma.paymentMethod.count()).toBe(0);
    });

    it("pedir el cobro (con un método de antes) → 403 DOCUMENTO_EN_OTRA_CUENTA, saldo intacto", async () => {
      await aprobar(H.user.userId);
      const id = ((await (await metodo(banco())).json()) as { id: string }).id;
      await duplicar();
      const res = await retirada(id, 6_000);
      expect(res.status).toBe(403);
      const cuerpo = (await res.json()) as { error: { code: string; message: string } };
      expect(cuerpo.error.code).toBe("DOCUMENTO_EN_OTRA_CUENTA");
      expect(cuerpo.error.message).toContain("Este documento ya está verificado en otra cuenta");
      expect(cuerpo.error.message).not.toContain("{soporte}");
      expect(await prisma.withdrawal.count()).toBe(0);
      const u = await prisma.user.findUniqueOrThrow({
        where: { id: H.user.userId },
        select: { walletBalanceCents: true },
      });
      expect(u.walletBalanceCents).toBe(20_000);
    });
  });

  it("aprobada en OTRO entorno (live, con Didit en sandbox) no habilita", async () => {
    await aprobar(H.user.userId, "live");
    expect((await codigo(await metodo(banco()))).code).toBe("COBRO_REQUIERE_VERIFICACION");
  });

  it("el registro deja el aviso, y el estado dice SIN_VERIFICAR", async () => {
    await registerUser(prisma, {
      email: "nueva@ejemplo.test",
      password: contrasenaFalsa("identidad-encendida-larga"),
      birthDate: new Date("1990-05-05T00:00:00.000Z"),
      terminosAceptadosEn: new Date(),
      appUrl: "https://x.test",
      idiomaElegido: null,
      idiomaDeLaPagina: "es",
    });
    const nueva = await prisma.user.findUniqueOrThrow({
      where: { email: "nueva@ejemplo.test" },
      select: { id: true },
    });
    expect(
      await prisma.notification.count({
        where: { userId: nueva.id, tipo: "VERIFICACION_REGISTRO" },
      }),
    ).toBe(1);
    H.user.userId = nueva.id;
    const r = await estado(new Request("https://x.test/api/verificacion/estado"));
    expect(((await r.json()) as { puerta: string | null }).puerta).toBe("SIN_VERIFICAR");
  });

  it("la página del reto manda las frases: las calcula con ESTA constante, que es true", () => {
    const fuente = readFileSync(
      path.join(process.cwd(), "src/app/(app)/(shell)/retos/[codigo]/page.tsx"),
      "utf8",
    );
    expect(fuente).toMatch(
      /const frasesIdentidad =\s*VERIFICACION_IDENTIDAD_EXIGIDA && usuario !== null\s*\?[^:]+frasesIdentidadApi\(\)/,
    );
    expect(VERIFICACION_IDENTIDAD_EXIGIDA).toBe(true);
  });
});

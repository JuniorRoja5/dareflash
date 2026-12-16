/**
 * LA PUERTA DE IDENTIDAD, ENCENDIDA, EN LAS CUATRO RUTAS REALES (PV1, 4 dic).
 *
 * `VERIFICACION_IDENTIDAD_EXIGIDA` sale en `false` (y con ella apagada las rutas no cambian: lo fija
 * `rutas-identidad-congeladas`). Aquí se enciende en el test y se prueba lo que hará la PV3:
 *
 *  1. Sin la configuración de Didit → la puerta CIERRA (503 VERIFICACION_NO_DISPONIBLE) en las cuatro
 *     rutas, y no se escribe nada: ni vídeo, ni método, ni retirada, ni se toca el saldo ni Bunny.
 *  2. Configurada y sin aprobación → VERIFICACION_REQUERIDA al participar y COBRO_REQUIERE_VERIFICACION
 *     en las tres del dinero.
 *  3. Una aprobación del mismo entorno habilita (control: el rechazo es de la puerta, no de otra cosa).
 *  4. Una aprobación de sandbox con DIDIT_ENTORNO=live no habilita.
 *  5. `identidadMenorEn` con aprobación → IDENTIDAD_NO_HABILITADA (MENOR gana).
 *  6. Nivel insuficiente y sin verificar → NIVEL (la identidad va la última).
 *  7. La subida LIBRE no pasa por la puerta; el REEMPLAZO en un reto, sí.
 *
 * Para romperlo: quitar la puerta de `motivoDeBloqueoDelReto` o de un servicio del dinero (rojos 1, 2,
 * 4 y 5); ponerla antes que el nivel (rojo 6); aplicarla a la subida libre (rojo 7).
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cuentaDeIban, cuerpoDeIban } from "./helpers/cuentas";
import { levantarWiseFalso, type WiseFalso } from "./helpers/wise-falso";

import type { PrismaClient } from "../src/generated/prisma/client";
import { generarPublicCode } from "../src/server/services/reto-codigo";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { falso } from "./helpers/valores-falsos";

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
  exigida: true,
  llamadasBunny: 0,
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
vi.mock("@/server/services/bunny", async (original) => ({
  ...(await original<typeof import("../src/server/services/bunny")>()),
  crearObjetoVideo: async () => `guid-${(H.llamadasBunny += 1)}`,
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
const { cifrarDatoDePago, cifrarNombreVerificado, huellasIban } =
  await import("../src/server/security/cifrado-pagos");
/** La huella con la clave actual: la que se guarda (PRS). */
const huellaIban = (iban: string) => huellasIban(iban)[0];
const { serializarNombreVerificado } = await import("../src/lib/titular-coincide");

const IBAN_OK = "ES9121000418450200051332";
const BASE = () => ({
  AUTH_SECRET: falso("auth-secret-identidad-rutas"),
  APP_URL: "https://x.test",
  PAGOS_SECRET: falso("pagos-identidad-rutas-de-cuarenta-caracteres"),
});
const DIDIT = (entorno: "live" | "sandbox") => ({
  DIDIT_API_KEY: falso("didit-api-rutas"),
  DIDIT_WORKFLOW_ID: "workflow-de-prueba",
  DIDIT_WEBHOOK_SECRET: falso("didit-webhook-rutas"),
  DIDIT_ENTORNO: entorno,
  DIDIT_APP_ID: "app-de-prueba",
});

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
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  H.user.userId = await crearUsuario(prisma, { walletBalanceCents: 20_000 });
  H.user.emailVerified = new Date();
  H.exigida = true;
  H.env = { ...BASE(), ...DIDIT("live") };
  H.llamadasBunny = 0;
});

const json = (url: string, metodo: string, cuerpo: unknown) =>
  new Request(`http://test${url}`, {
    method: metodo,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(cuerpo),
  });
const codigo = async (r: Response) => ({
  status: r.status,
  code: ((await r.json()) as { error?: { code: string } }).error?.code ?? "OK",
});

async function reto(nivelMinimo = "rookie"): Promise<string> {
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
      nivelMinimo,
      createdById: admin,
    },
    select: { id: true },
  });
  return r.id;
}

/** Una aprobación de Didit para la cuenta de la sesión, en `entorno`. Opcionalmente, menor. */
async function aprobar(entorno: "live" | "sandbox", menor = false): Promise<void> {
  const v = await prisma.verificacionIdentidad.create({
    data: {
      userId: H.user.userId,
      diditSessionId: randomUUID(),
      entorno,
      estado: "APROBADA",
      decididaEn: new Date(),
    },
    select: { id: true },
  });
  await prisma.user.update({
    where: { id: H.user.userId },
    data: {
      identidadAprobadaId: v.id,
      identidadAprobadaEntorno: entorno,
      // El nombre del documento, el mismo que el titular de `banco` (PV4): el alta comprueba el titular.
      nombreVerificadoCifrado: cifrarNombreVerificado(
        serializarNombreVerificado({ nombre: "Marta", apellidos: "Ruiz" }),
      ),
      ...(menor ? { identidadMenorEn: new Date() } : {}),
    },
  });
}

/**
 * Un método ya guardado (escrito directamente: la ruta de alta también pasa por la puerta), con el
 * titular comprobado contra la aprobación que tenga la cuenta (PV4), si tiene una.
 */
async function metodoGuardado(): Promise<string> {
  const { identidadAprobadaId } = await prisma.user.findUniqueOrThrow({
    where: { id: H.user.userId },
    select: { identidadAprobadaId: true },
  });
  const m = await prisma.paymentMethod.create({
    data: {
      userId: H.user.userId,
      metodo: "BANK",
      // Ya con los datos de Wise (PCI): uno de antes, sin moneda, no cobra (METODO_INCOMPLETO).
      datosPago: cifrarDatoDePago(
        JSON.stringify(cuentaDeIban({ iban: IBAN_OK, titular: "Marta Ruiz" })),
      ),
      pista: IBAN_OK.slice(-4),
      ibanHuella: huellaIban(IBAN_OK),
      verificacionId: identidadAprobadaId,
      pais: "ES",
      moneda: "EUR",
      tipoCuenta: "iban",
    },
    select: { id: true },
  });
  return m.id;
}

const banco = cuerpoDeIban({ iban: IBAN_OK, titular: "Marta Ruiz" });
const subidaReto = async (challengeId: string) =>
  codigo(
    await subir(
      json("/api/videos/upload-credential", "POST", { title: "V", challengeId }),
      undefined,
    ),
  );
const altaMetodo = async () =>
  codigo(await crearMetodo(json("/api/metodos-pago", "POST", banco), undefined));
const cambioMetodo = async (id: string) =>
  codigo(
    await reemplazarMetodo(json(`/api/metodos-pago/${id}`, "PUT", banco), {
      params: Promise.resolve({ id }),
    }),
  );
const retirada = async (metodoPagoId: string) =>
  codigo(
    await pedirRetirada(
      json("/api/retiradas", "POST", { clave: randomUUID(), importeCents: 6_000, metodoPagoId }),
      undefined,
    ),
  );
const saldo = async () =>
  (await prisma.user.findUniqueOrThrow({ where: { id: H.user.userId } })).walletBalanceCents;

describe("encendida y SIN la configuración de Didit: la puerta cierra", () => {
  beforeEach(() => {
    H.env = BASE();
  });

  it("las cuatro rutas responden 503 VERIFICACION_NO_DISPONIBLE y no escriben nada", async () => {
    const challengeId = await reto();
    const id = await metodoGuardado();
    const cerrada = { status: 503, code: "VERIFICACION_NO_DISPONIBLE" };
    expect(await subidaReto(challengeId)).toEqual(cerrada);
    expect(await altaMetodo()).toEqual(cerrada);
    expect(await cambioMetodo(id)).toEqual(cerrada);
    expect(await retirada(id)).toEqual(cerrada);

    expect(H.llamadasBunny, "se creó un objeto en Bunny").toBe(0);
    expect(await prisma.video.count()).toBe(0);
    expect(await prisma.submission.count()).toBe(0);
    expect(await prisma.paymentMethod.count()).toBe(1);
    expect(await prisma.withdrawal.count()).toBe(0);
    expect(await saldo()).toBe(20_000);
  });

  it("y con aprobación, también: sin configuración no se habilita a nadie", async () => {
    await aprobar("live");
    expect((await subidaReto(await reto())).code).toBe("VERIFICACION_NO_DISPONIBLE");
  });
});

describe("encendida, configurada y sin aprobación", () => {
  it("participar pide verificarse, y el dinero también", async () => {
    const id = await metodoGuardado();
    expect(await subidaReto(await reto())).toEqual({ status: 403, code: "VERIFICACION_REQUERIDA" });
    const cobro = { status: 403, code: "COBRO_REQUIERE_VERIFICACION" };
    expect(await altaMetodo()).toEqual(cobro);
    expect(await cambioMetodo(id)).toEqual(cobro);
    expect(await retirada(id)).toEqual(cobro);
    expect(H.llamadasBunny).toBe(0);
    expect(await prisma.withdrawal.count()).toBe(0);
    expect(await saldo()).toBe(20_000);
  });
});

describe("con aprobación", () => {
  it("del mismo entorno: habilita las cuatro (control)", async () => {
    await aprobar("live");
    expect(await subidaReto(await reto())).toEqual({ status: 200, code: "OK" });
    expect(await altaMetodo()).toEqual({ status: 200, code: "OK" });
    const id = await metodoGuardado();
    expect(await cambioMetodo(id)).toEqual({ status: 200, code: "OK" });
    expect(await retirada(await metodoGuardado())).toEqual({ status: 200, code: "OK" });
  });

  it("de sandbox con DIDIT_ENTORNO=live: no habilita", async () => {
    await aprobar("sandbox");
    expect((await subidaReto(await reto())).code).toBe("VERIFICACION_REQUERIDA");
    expect((await retirada(await metodoGuardado())).code).toBe("COBRO_REQUIERE_VERIFICACION");
  });

  it("con identidadMenorEn: MENOR gana", async () => {
    await aprobar("live", true);
    expect(await subidaReto(await reto())).toEqual({
      status: 403,
      code: "IDENTIDAD_NO_HABILITADA",
    });
    expect(await retirada(await metodoGuardado())).toEqual({
      status: 403,
      code: "IDENTIDAD_NO_HABILITADA",
    });
  });
});

describe("el orden y el alcance de la puerta", () => {
  it("nivel insuficiente y sin verificar → NIVEL (la identidad va la última)", async () => {
    expect((await subidaReto(await reto("legend"))).code).toBe("NIVEL_INSUFICIENTE");
  });

  it("la subida LIBRE no pasa por la puerta", async () => {
    const r = await codigo(
      await subir(
        json("/api/videos/upload-credential", "POST", { title: "V", category: "fitness" }),
        undefined,
      ),
    );
    expect(r).toEqual({ status: 200, code: "OK" });
  });

  it("el REEMPLAZO en un reto donde ya participa, sí", async () => {
    const challengeId = await reto();
    const v = await prisma.video.create({
      data: { userId: H.user.userId, bunnyVideoId: "g-viejo", status: "PUBLISHED" },
      select: { id: true },
    });
    await prisma.submission.create({
      data: { challengeId, userId: H.user.userId, videoId: v.id, status: "PUBLISHED" },
    });
    expect(await subidaReto(challengeId)).toEqual({ status: 403, code: "VERIFICACION_REQUERIDA" });
    expect(await prisma.video.count()).toBe(1);
    expect(H.llamadasBunny).toBe(0);
  });
});

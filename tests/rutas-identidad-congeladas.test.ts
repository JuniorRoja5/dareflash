/**
 * LAS CUATRO RUTAS DE LA PUERTA DE IDENTIDAD, CONGELADAS ANTES DE TOCARLAS (PV1, 4 dic).
 *
 * `upload-credential`, `POST /api/metodos-pago`, `PUT /api/metodos-pago/[id]` y `POST /api/retiradas`,
 * por las rutas de VERDAD (solo `mutatingRoute`, la sesión y Bunny van doblados), en cada caso que
 * importa: lo que responden (estado y cuerpo, con los ids normalizados) y lo que dejan en la base de
 * datos. `tests/fixtures/rutas-identidad-antes.json` se generó con el código de ANTES de la PV1 (tras
 * el commit del correo confirmado). Con `VERIFICACION_IDENTIDAD_EXIGIDA = false`, que es como sale la
 * PV1, todo tiene que seguir EXACTAMENTE igual.
 *
 * Para romperlo: cambiar cualquier respuesta o efecto de esas rutas (rojo con su caso).
 *
 * Regenerar el ANTES (solo se hizo una vez, antes de tocar nada):
 * `ACTUALIZAR_ANTES=1 npx vitest run tests/rutas-identidad-congeladas.test.ts`.
 */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cuerpoDeIban } from "./helpers/cuentas";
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
  guid: 0,
}));

// EL COMPORTAMIENTO APAGADO (PV3b): desde que la puerta sale encendida, este fichero la apaga A
// PROPÓSITO para seguir documentando lo de antes. El encendido lo fija `identidad-encendida`.
vi.mock("@/config/constants", async (original) => ({
  ...(await original<typeof import("../src/config/constants")>()),
  VERIFICACION_IDENTIDAD_EXIGIDA: false,
}));
vi.mock("@/server/db/client", () => ({
  get prisma() {
    return H.prisma;
  },
}));
vi.mock("@/config/env", async () => {
  const { falso: f } = await import("./helpers/valores-falsos");
  return {
    env: {
      AUTH_SECRET: f("auth-secret-rutas-identidad"),
      APP_URL: "https://x.test",
      PAGOS_SECRET: f("pagos-secreto-rutas-identidad-de-cuarenta-caracteres"),
    },
  };
});
vi.mock("@/server/auth/mutating-route", () => ({
  mutatingRoute:
    (handler: (req: Request, ctx: unknown, rc: unknown) => Promise<Response>) =>
    (req: Request, rc: unknown) =>
      handler(req, { user: H.user, env: H.env, prisma: H.prisma }, rc),
}));
// La sesión que lee `requireVerifiedUser` (las rutas de dinero) sale del mismo doble.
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

const ANTES = path.join(process.cwd(), "tests/fixtures/rutas-identidad-antes.json");
/** Los IBAN de ejemplo de siempre (los mismos que `tests/metodos-pago`). */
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
  H.env = { AUTH_SECRET: falso("auth-secret-rutas-identidad") };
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

/** Ids (cuid/uuid) y `guid-N` fuera: lo que se congela es la FORMA de la respuesta. */
function normalizar(v: unknown): unknown {
  if (typeof v === "string") {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-|^c[a-z0-9]{20,}$|^guid-\d+$/i.test(v) ? "<id>" : v;
  }
  if (Array.isArray(v)) return v.map(normalizar);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normalizar(x)]));
  }
  return v;
}

/** La respuesta y lo que dejó en la base de datos. */
async function observar(res: Response) {
  const u = await prisma.user.findUniqueOrThrow({
    where: { id: H.user.userId },
    select: { walletBalanceCents: true },
  });
  return {
    status: res.status,
    cuerpo: normalizar(await res.json()),
    bd: {
      videos: await prisma.video.count(),
      participaciones: await prisma.submission.count(),
      metodos: await prisma.paymentMethod.count(),
      retiradas: await prisma.withdrawal.count(),
      saldoCents: u.walletBalanceCents,
    },
  };
}

async function reto(opciones: { nivelMinimo?: string; cerrado?: boolean } = {}) {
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
      deadline: new Date(Date.now() + (opciones.cerrado ? -60_000 : 86_400_000)),
      nivelMinimo: opciones.nivelMinimo ?? "rookie",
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
async function idDelMetodo(): Promise<string> {
  const r = await metodo(banco());
  return ((await r.json()) as { id: string }).id;
}

/** Cada caso, de cero (la base de datos se vacía antes de cada uno). */
const CASOS: Record<string, () => Promise<unknown>> = {
  "subida libre": async () => observar(await subida({ title: "V", category: "fitness" })),
  "subida libre sin correo confirmado": async () => {
    H.user.emailVerified = null;
    return observar(await subida({ title: "V", category: "fitness" }));
  },
  "reto: primera participación": async () =>
    observar(await subida({ title: "V", challengeId: await reto() })),
  "reto: reemplazo": async () => {
    const challengeId = await reto();
    await subida({ title: "V1", challengeId });
    await prisma.video.updateMany({ data: { status: "PUBLISHED" } });
    return observar(await subida({ title: "V2", challengeId }));
  },
  "reto: nivel insuficiente": async () =>
    observar(await subida({ title: "V", challengeId: await reto({ nivelMinimo: "legend" }) })),
  "reto: cerrado": async () =>
    observar(await subida({ title: "V", challengeId: await reto({ cerrado: true }) })),
  "método: válido": async () => observar(await metodo(banco())),
  "método: IBAN que no vale": async () => observar(await metodo(banco("NO-ES-UN-IBAN"))),
  "método: sin correo confirmado": async () => {
    H.user.emailVerified = null;
    return observar(await metodo(banco()));
  },
  "reemplazar método: válido": async () =>
    observar(await reemplazo(await idDelMetodo(), banco(IBAN_OTRO))),
  "reemplazar método: de otra persona": async () => {
    const id = await idDelMetodo();
    H.user.userId = await crearUsuario(prisma, { walletBalanceCents: 20_000 });
    return observar(await reemplazo(id, banco(IBAN_OTRO)));
  },
  "retirada: válida": async () => observar(await retirada(await idDelMetodo(), 6_000)),
  "retirada: sin saldo": async () => observar(await retirada(await idDelMetodo(), 90_000)),
  "retirada: método de otra persona": async () => {
    const id = await idDelMetodo();
    H.user.userId = await crearUsuario(prisma, { walletBalanceCents: 20_000 });
    return observar(await retirada(id, 6_000));
  },
};

/**
 * LO QUE CAMBIÓ A PROPÓSITO después de congelar, caso a caso y con su porqué (el ANTES no se toca: se
 * generó una vez). Solo cambia la RESPUESTA; el efecto en la base de datos (ninguno) es el de antes.
 */
const CAMBIADOS: Record<string, (antes: Record<string, unknown>) => unknown> = {
  // PCI (16 dic): la cuenta se valida contra los requisitos de Wise, y un rechazo dice QUÉ campo
  // revisar (400, con la etiqueta de Wise), en vez del 409 genérico del IBAN.
  "método: IBAN que no vale": (antes) => ({
    ...antes,
    status: 400,
    cuerpo: { error: { code: "CUENTA_CAMPOS", message: "Revisa estos datos de tu cuenta: IBAN." } },
  }),
};

const ACTUALIZAR = process.env.ACTUALIZAR_ANTES === "1";
const antes: Record<string, unknown> =
  !ACTUALIZAR && existsSync(ANTES) ? JSON.parse(readFileSync(ANTES, "utf8")) : {};
const hoy: Record<string, unknown> = {};

afterAll(() => {
  if (ACTUALIZAR) writeFileSync(ANTES, JSON.stringify(hoy, null, 1) + "\n");
});

describe("las cuatro rutas responden y escriben lo mismo que antes de la PV1", () => {
  it("el ANTES tiene todos los casos", () => {
    if (ACTUALIZAR) return;
    expect(Object.keys(antes).sort()).toEqual(Object.keys(CASOS).sort());
  });

  it.each(Object.keys(CASOS))("%s", async (caso) => {
    hoy[caso] = await CASOS[caso]!();
    if (ACTUALIZAR) return;
    const cambio = CAMBIADOS[caso];
    expect(hoy[caso]).toEqual(
      cambio ? cambio(antes[caso] as Record<string, unknown>) : antes[caso],
    );
  });
});

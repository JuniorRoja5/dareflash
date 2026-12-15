/**
 * LO COMÚN DE LOS TRES CHECKOUT (PQA-1, punto 5): VIP, Boost y créditos.
 *
 * Cada uno abre la página de Stripe en el IDIOMA DE LA APP (`locale`, el de la cookie de la API) y con
 * el CORREO DE LA CUENTA ya escrito (`customer_email`), por el mismo helper
 * (`parametrosComunesCheckout`). Antes solo créditos llevaba el correo y ninguno el idioma.
 *
 * Para romperlo: quitar `...comunes` de una de las tres rutas (rojo esa ruta), o cambiar la tabla de
 * `LOCALE_STRIPE` (rojo el idioma).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";
import { parametrosComunes } from "../src/server/pagos/checkout-comun";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";

const H = await vi.hoisted(async () => {
  const { falso } = await import("./helpers/valores-falsos");
  return {
    prisma: null as unknown as PrismaClient,
    user: { userId: "", sessionId: "s1", emailVerified: new Date() as Date | null },
    crearSesion: vi.fn(),
    clave: falso("clave-stripe-comun"),
    secreto: falso("auth-secret-checkout-comun"),
  };
});

vi.mock("@/server/db/client", () => ({
  get prisma() {
    return H.prisma;
  },
}));
vi.mock("@/config/env", () => ({
  env: { AUTH_SECRET: H.secreto, APP_URL: "https://x.test", STRIPE_SECRET_KEY: H.clave },
}));
// `mutatingRoute` tiene sus propios tests: aquí inyecta lo mismo, para probar lo que decide la ruta.
vi.mock("@/server/auth/mutating-route", () => ({
  mutatingRoute:
    (handler: (req: Request, ctx: unknown, rc: unknown) => Promise<Response>) =>
    (req: Request, rc: unknown) =>
      handler(
        req,
        {
          user: H.user,
          env: { AUTH_SECRET: H.secreto, APP_URL: "https://x.test", STRIPE_SECRET_KEY: H.clave },
          prisma: H.prisma,
        },
        rc,
      ),
}));
// La empresa de la cuenta, ya verificada: lo que se prueba aquí es el Checkout, no el candado.
vi.mock("@/server/auth/empresa-actual", async (original) => ({
  ...(await original<typeof import("@/server/auth/empresa-actual")>()),
  requireEmpresa: async () => ({ user: H.user, empresaId: "empresa-1", estado: "VERIFICADA" }),
}));
vi.mock("@/server/pagos/stripe", async () => {
  const real =
    await vi.importActual<typeof import("@/server/pagos/stripe")>("@/server/pagos/stripe");
  return { ...real, clienteStripe: () => ({ checkout: { sessions: { create: H.crearSesion } } }) };
});

import { POST as boost } from "../src/app/api/boost/checkout/route";
import { POST as creditos } from "../src/app/api/empresa/creditos/checkout/route";
import { POST as vip } from "../src/app/api/vip/checkout/route";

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
  H.user.userId = await crearUsuario(prisma, { username: "quien_paga" });
  await prisma.user.update({
    where: { id: H.user.userId },
    data: { email: "paga@correo.test", emailVerified: new Date() },
  });
  H.crearSesion.mockReset().mockResolvedValue({ id: "cs_1", url: "https://stripe.test/pagar" });
});

const RUTAS = {
  vip: { post: vip, url: "/api/vip/checkout", cuerpo: {} },
  boost: { post: boost, url: "/api/boost/checkout", cuerpo: { packageId: "boost_1" } },
  creditos: {
    post: creditos,
    url: "/api/empresa/creditos/checkout",
    cuerpo: { packageId: "creditos_10" },
  },
} as const;

async function abrir(ruta: keyof typeof RUTAS, idioma?: string) {
  const r = RUTAS[ruta];
  const res = await r.post(
    new Request(`http://test${r.url}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://test",
        ...(idioma ? { cookie: `df-idioma=${idioma}` } : {}),
      },
      body: JSON.stringify(r.cuerpo),
    }),
    undefined,
  );
  expect(res.status, ruta).toBe(200);
  return H.crearSesion.mock.calls.at(-1)?.[0] as { locale?: string; customer_email?: string };
}

describe("los tres Checkout llevan idioma y correo", () => {
  it.each(Object.keys(RUTAS) as (keyof typeof RUTAS)[])(
    "%s: en el idioma de la app, con el correo de la cuenta",
    async (ruta) => {
      expect(await abrir(ruta, "en")).toMatchObject({
        locale: "en",
        customer_email: "paga@correo.test",
      });
      expect((await abrir(ruta, "de")).locale).toBe("de");
      // Sin cookie, el idioma raíz.
      expect((await abrir(ruta)).locale).toBe("es");
    },
  );

  it.each(Object.keys(RUTAS) as (keyof typeof RUTAS)[])(
    "%s: una cuenta sin correo abre el pago igual, sin `customer_email`",
    async (ruta) => {
      await prisma.user.update({ where: { id: H.user.userId }, data: { email: null } });
      const args = await abrir(ruta, "es");
      expect(args.locale).toBe("es");
      expect(args).not.toHaveProperty("customer_email");
    },
  );
});

describe("la parte pura", () => {
  it("cada idioma de la app tiene su locale de Stripe", () => {
    expect(parametrosComunes("es", "a@b.test")).toEqual({
      locale: "es",
      customer_email: "a@b.test",
    });
    expect(parametrosComunes("en", null)).toEqual({ locale: "en" });
    expect(parametrosComunes("de", null)).toEqual({ locale: "de" });
  });
});

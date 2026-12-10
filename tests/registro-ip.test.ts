/**
 * EL TOPE DEL REGISTRO POR IP SE CUENTA CON LA IP QUE FIJA CADDY, NO CON LA QUE DICE EL CLIENTE.
 *
 * La ruta de registro limita por IP con `clientIpKey` (el mismo helper que el resto: lee SOLO
 * `X-Real-IP`, que Caddy reemplaza). `ip-solo-de-caddy` fija el helper por dentro; este fija la
 * COMPOSICIÓN: que la ruta use ese helper y no otra lectura propia. Una ruta que contara por
 * `X-Forwarded-For` dejaría registrar sin tope cambiando una cabecera que el cliente escribe a mano.
 *
 * El cuerpo es inválido a propósito: el tope por IP va ANTES de leer el cuerpo, así que el caso no
 * paga argon2 ni toca `User`. Reloj congelado: la ventana es fija y alineada al reloj
 * (`reloj-rate-limit`).
 *
 * Para romperlo: en la ruta, cambiar `clientIpKey(req, …)` por la cabecera `x-forwarded-for` → rojo.
 */
import { falso } from "./helpers/valores-falsos";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";

import { createTestPrisma, resetDb } from "./helpers/db";
import { congelarReloj, soltarReloj } from "./helpers/reloj";

const H = vi.hoisted(() => ({ prisma: null as unknown as PrismaClient }));
vi.mock("@/server/db/client", () => ({
  get prisma() {
    return H.prisma;
  },
}));
vi.mock("@/config/env", () => ({
  env: { AUTH_SECRET: falso("auth-secret-registro-ip"), APP_URL: "https://x.test" },
}));

const { POST: registrar } = await import("../src/app/api/auth/register/route");
const { RATE_LIMITS } = await import("../src/config/constants");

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
  congelarReloj();
});
afterEach(() => {
  soltarReloj();
});

const pedir = (cabeceras: Record<string, string>) =>
  registrar(
    new Request("https://x.test/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json", ...cabeceras },
      body: "{}",
    }),
  );

describe("registro: tope por IP", () => {
  it("un X-Forwarded-For distinto en cada intento NO evita el límite", async () => {
    const limite = RATE_LIMITS.REGISTER_PER_IP.limit;
    for (let i = 0; i < limite; i += 1) {
      const r = await pedir({ "x-real-ip": "203.0.113.7", "x-forwarded-for": `198.51.100.${i}` });
      expect(r.status).toBe(400);
    }
    const r = await pedir({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.250" });
    expect(r.status).toBe(429);
  });

  it("control: otra X-Real-IP sí tiene su propio cubo", async () => {
    const limite = RATE_LIMITS.REGISTER_PER_IP.limit;
    for (let i = 0; i < limite; i += 1) {
      await pedir({ "x-real-ip": "203.0.113.7" });
    }
    expect((await pedir({ "x-real-ip": "203.0.113.7" })).status).toBe(429);
    expect((await pedir({ "x-real-ip": "203.0.113.8" })).status).toBe(400);
  });
});

/**
 * SUBIR EXIGE EL CORREO CONFIRMADO (PV1, hallazgo del análisis de la PV, 4 dic).
 *
 * `POST /api/videos/upload-credential` era la única acción con efectos que no lo pedía: métodos de
 * pago, retiradas, Boost y VIP sí. Subir crea un objeto en Bunny y, en un reto, una participación con
 * premio. Ahora rechaza con el MISMO código que los métodos de pago (y su texto propio, «para poder
 * subir vídeos»), y ANTES de tocar nada:
 * ni el reto, ni el rate-limit, ni Bunny.
 *
 * Para romperlo: quitar la comprobación de la ruta (rojo: sube, y Bunny recibe la llamada).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { es } from "@/textos/es";

import type { PrismaClient } from "../src/generated/prisma/client";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { falso } from "./helpers/valores-falsos";

const H = vi.hoisted(() => ({
  prisma: null as unknown as PrismaClient,
  user: {
    userId: "",
    sessionId: "s1",
    role: "USER",
    esCuentaEmpresa: false,
    emailVerified: null as Date | null,
  },
  llamadasBunny: 0,
  env: {} as Record<string, unknown>,
}));

vi.mock("@/server/db/client", () => ({
  get prisma() {
    return H.prisma;
  },
}));
vi.mock("@/config/env", () => ({
  env: { AUTH_SECRET: falso("auth-secret-subida"), APP_URL: "https://x.test" },
}));
// `mutatingRoute` tiene sus propios tests (Origin/sesión/CSRF): aquí inyecta el usuario del doble.
vi.mock("@/server/auth/mutating-route", () => ({
  mutatingRoute:
    (handler: (req: Request, ctx: unknown, rc: unknown) => Promise<Response>) =>
    (req: Request, rc: unknown) =>
      handler(req, { user: H.user, env: H.env, prisma: H.prisma }, rc),
}));
// Bunny, doblado: lo que importa es si la ruta llega a llamarlo.
vi.mock("@/server/services/bunny", async (original) => ({
  ...(await original<typeof import("../src/server/services/bunny")>()),
  crearObjetoVideo: async () => {
    H.llamadasBunny += 1;
    return `guid-${H.llamadasBunny}`;
  },
  credencialSubidaTus: () => ({
    libraryId: "1",
    videoId: "v",
    signature: "s",
    expirationTime: 1,
    endpointTus: "https://tus.test",
  }),
}));

const { POST: subir } = await import("../src/app/api/videos/upload-credential/route");

let prisma: PrismaClient;
beforeAll(() => {
  prisma = createTestPrisma();
  H.prisma = prisma;
  H.env = { AUTH_SECRET: falso("auth-secret-subida") };
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  H.user.userId = await crearUsuario(prisma);
  H.llamadasBunny = 0;
});

const pedirSubidaLibre = () =>
  subir(
    new Request("http://test/api/videos/upload-credential", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Mi vídeo", category: "fitness" }),
    }),
    undefined,
  );

describe("subir exige el correo confirmado", () => {
  it("sin confirmar: 403 EMAIL_SIN_VERIFICAR con su texto, y Bunny ni se toca", async () => {
    H.user.emailVerified = null;
    const res = await pedirSubidaLibre();
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: { code: "EMAIL_SIN_VERIFICAR", message: es.api.verificaTuCorreoParaSubir },
    });
    expect(H.llamadasBunny).toBe(0);
    expect(await prisma.video.count()).toBe(0);
  });

  it("confirmado: sube como siempre (control: el rechazo no es de otra cosa)", async () => {
    H.user.emailVerified = new Date();
    const res = await pedirSubidaLibre();
    expect(res.status).toBe(200);
    expect(H.llamadasBunny).toBe(1);
    expect(await prisma.video.count()).toBe(1);
  });
});

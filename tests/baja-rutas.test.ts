/**
 * LAS RUTAS DE BORRAR LA CUENTA (PBC), contra la base real.
 *
 *  - `/api/cuenta/borrar`: sin la contraseña buena no borra nada; con ella borra, quita la cookie y el
 *    fichero del avatar.
 *  - `/api/auth/baja-enlace`: la respuesta es IGUAL exista o no la cuenta (sin enumeración), y solo la
 *    que existe acaba con su enlace y su correo. Una cuenta suspendida también lo recibe.
 *  - `/api/auth/baja-confirmar`: el enlace borra una vez; la segunda, «no es válido».
 *  - La palabra de cada idioma es una de las que acepta el servidor (y están todas).
 */
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";

const H = vi.hoisted(() => ({
  prisma: null as unknown as PrismaClient,
  avatares: "",
  user: { userId: "", sessionId: "s1", role: "USER" as const, emailVerified: new Date() },
  cookieBorrada: 0,
}));

vi.mock("@/server/db/client", () => ({
  get prisma() {
    return H.prisma;
  },
}));
vi.mock("@/config/env", async () => {
  const { falso } = await import("./helpers/valores-falsos");
  return {
    env: {
      AUTH_SECRET: falso("auth-baja-rutas"),
      APP_URL: "https://x.test",
      get AVATARS_DIR() {
        return H.avatares;
      },
    },
  };
});
vi.mock("@/server/auth/mutating-route", async () => {
  const { env } = await import("@/config/env");
  return {
    mutatingRoute:
      (handler: (req: Request, ctx: unknown, rc: unknown) => Promise<Response>) =>
      (req: Request, rc: unknown) =>
        handler(req, { user: H.user, env, prisma: H.prisma }, rc),
  };
});
vi.mock("@/server/auth/current-user", () => ({
  getCurrentUser: async () => (H.user.userId ? H.user : null),
  clearSessionCookie: async () => {
    H.cookieBorrada += 1;
  },
}));

import { PALABRAS_BORRAR_CUENTA } from "@/config/constants";
import { POST as confirmar } from "../src/app/api/auth/baja-confirmar/route";
import { POST as pedirEnlace } from "../src/app/api/auth/baja-enlace/route";
import { POST as borrarConClave } from "../src/app/api/cuenta/borrar/route";
import { createEmailToken } from "../src/server/auth/email-token";
import { hashPassword } from "../src/server/auth/password";
import { de } from "../src/textos/de";
import { en } from "../src/textos/en";
import { es } from "../src/textos/es";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { contrasenaFalsa } from "./helpers/valores-falsos";

const CLAVE = contrasenaFalsa("baja-rutas");

let prisma: PrismaClient;
beforeAll(async () => {
  prisma = createTestPrisma();
  H.prisma = prisma;
  H.avatares = await mkdtemp(join(tmpdir(), "avatares-baja-"));
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  H.cookieBorrada = 0;
  H.user.userId = "";
});

async function persona(username: string) {
  const id = await crearUsuario(prisma, { username });
  await prisma.user.update({
    where: { id },
    data: {
      email: `${username}@rutas.test`,
      emailVerified: new Date(),
      passwordHash: await hashPassword(CLAVE),
      image: `/avatares/${id}.webp`,
    },
  });
  return id;
}

const post = (url: string, body: unknown) =>
  new Request(`http://test${url}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("con la contraseña", () => {
  it("sin la buena no borra; con ella borra, quita la cookie y el fichero del avatar", async () => {
    const ana = await persona("ana_rutas");
    H.user.userId = ana;
    await writeFile(join(H.avatares, `${ana}.webp`), "x");

    const mal = await borrarConClave(
      post("/api/cuenta/borrar", {
        palabra: "BORRAR",
        password: contrasenaFalsa("baja-rutas-otra"),
        renuncia: null,
      }),
      undefined,
    );
    expect(mal.status).toBe(403);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ana } })).deletedAt).toBeNull();

    const bien = await borrarConClave(
      post("/api/cuenta/borrar", { palabra: "borrar", password: CLAVE, renuncia: null }),
      undefined,
    );
    expect(bien.status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ana } })).deletedAt).not.toBeNull();
    expect(H.cookieBorrada).toBe(1);
    expect(await readdir(H.avatares)).not.toContain(`${ana}.webp`);
  });

  it("un rechazo del servicio llega con su código y su frase", async () => {
    const ana = await persona("ana_palabra_ruta");
    H.user.userId = ana;
    const r = await borrarConClave(
      post("/api/cuenta/borrar", { palabra: "BORAR", password: CLAVE, renuncia: null }),
      undefined,
    );
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({
      error: { code: "PALABRA_NO_VALIDA", message: es.api.bajaRechazo_PALABRA_NO_VALIDA },
    });
  });
});

describe("el enlace", () => {
  async function esperarCorreo(n: number) {
    await vi.waitFor(async () => {
      expect(await prisma.job.count({ where: { type: "SEND_EMAIL" } })).toBe(n);
    });
  }

  it("la respuesta es igual exista o no la cuenta; solo la que existe (aunque suspendida) lo recibe", async () => {
    const ana = await persona("ana_enlace_ruta");
    await prisma.user.update({ where: { id: ana }, data: { bannedAt: new Date() } });

    const existe = await pedirEnlace(
      post("/api/auth/baja-enlace", { email: "ana_enlace_ruta@rutas.test" }),
    );
    const noExiste = await pedirEnlace(
      post("/api/auth/baja-enlace", { email: "nadie@rutas.test" }),
    );
    expect(noExiste.status).toBe(existe.status);
    expect(await noExiste.json()).toEqual(await existe.json());

    await esperarCorreo(1);
    const tokens = await prisma.verificationToken.findMany();
    expect(tokens.map((t) => [t.identifier, t.purpose])).toEqual([
      ["ana_enlace_ruta@rutas.test", "ACCOUNT_DELETE"],
    ]);
    const job = await prisma.job.findFirstOrThrow({ where: { type: "SEND_EMAIL" } });
    expect(JSON.stringify(job.payload)).toContain("/borrar-cuenta/confirmar?token=");
  });

  it("confirmar con el enlace borra una vez; la segunda, no es válido", async () => {
    const ana = await persona("ana_confirma_ruta");
    const { rawToken } = await createEmailToken(prisma, {
      identifier: "ana_confirma_ruta@rutas.test",
      purpose: "ACCOUNT_DELETE",
      ttlMs: 30 * 60_000,
    });
    const cuerpo = { token: rawToken, palabra: "DELETE", renuncia: null };

    const una = await confirmar(post("/api/auth/baja-confirmar", cuerpo));
    expect(una.status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ana } })).deletedAt).not.toBeNull();
    // Sin sesión de esa cuenta en el navegador: no se toca ninguna cookie.
    expect(H.cookieBorrada).toBe(0);

    const otra = await confirmar(post("/api/auth/baja-confirmar", cuerpo));
    expect(otra.status).toBe(400);
    expect(((await otra.json()) as { error: { code: string } }).error.code).toBe(
      "ENLACE_NO_VALIDO",
    );
  });
});

describe("la palabra", () => {
  it("la de cada idioma es una de las que acepta el servidor, y están todas", () => {
    const deLosDiccionarios = [es, en, de].map((d) => d.borrarCuenta.palabra);
    expect([...deLosDiccionarios].sort()).toEqual([...PALABRAS_BORRAR_CUENTA].sort());
  });
});

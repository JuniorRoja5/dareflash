/**
 * EL IDIOMA ELEGIDO DE LA CUENTA (Fase 11 · P5c1), con la BD de verdad.
 *
 *  1. `validateSession` lo devuelve (validado) en su MISMA consulta: con sesión, ni una consulta más.
 *  2. Fuera del catálogo no entra: ni por la ruta (400, la BD no cambia) ni por un UPDATE a mano (CHECK).
 *  3. La ruta guarda un idioma SERVIDO y deja la cookie de preferencia igual; uno no servido, 400.
 *  4. Al entrar: sin preferencia en la cuenta y con cookie válida, se guarda la de la cookie; con
 *     preferencia, manda la de la cuenta y la cookie se pone como ella.
 *  5. `idiomaDeUsuario` (para la P7) da la elegida o castellano.
 *
 * Para romperlo: leer el idioma con una consulta aparte (rojo 1); quitar la validación de la ruta o el
 * CHECK de la migración (rojo 2); aceptar un idioma no servido (rojo 3); pisar la de la cuenta al entrar
 * (rojo 4).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";

import { falso } from "./helpers/valores-falsos";

const APP_URL = "http://test.local";
const SECRET = falso("secreto-largo-para-hmac-de-test");

const H = vi.hoisted(() => ({
  prisma: null as unknown,
  getCurrentUser: null as unknown as (() => Promise<unknown>) | null,
  entorno: "development",
  jarra: new Map<string, string>(),
  publicados: null as string[] | null,
}));
vi.mock("@/config/constants", async (original) => {
  const real = await original<typeof import("../src/config/constants")>();
  return {
    ...real,
    // Los publicados de VERDAD (desde la P5c2, los tres), salvo donde un caso simula uno que no lo
    // está (`H.publicados = ["es"]`): la regla de «no servido» tiene que seguir mordiendo para el día
    // que llegue un cuarto idioma.
    get IDIOMAS_PUBLICADOS() {
      return H.publicados ?? real.IDIOMAS_PUBLICADOS;
    },
  };
});

vi.mock("@/config/env", () => ({
  env: {
    APP_URL,
    AUTH_SECRET: SECRET,
    get NODE_ENV() {
      return H.entorno;
    },
  },
}));
vi.mock("@/server/db/client", () => ({
  get prisma() {
    return H.prisma;
  },
}));
vi.mock("@/server/auth/current-user", () => ({
  getCurrentUser: () => H.getCurrentUser?.() ?? null,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (H.jarra.has(n) ? { name: n, value: H.jarra.get(n)! } : undefined),
    set: (n: string, v: string) => {
      H.jarra.set(n, v);
    },
  }),
}));

import { POST } from "../src/app/api/perfil/idioma/route";
import { issueCsrfToken } from "../src/server/auth/csrf";
import { createSession, validateSession } from "../src/server/auth/session";
import type { Db } from "../src/server/db/types";
import { preferenciaTrasEntrar } from "../src/server/preferencia-idioma";
import { idiomaDeUsuario, idiomaTrasEntrar } from "../src/server/services/idioma-usuario";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";

let prisma: PrismaClient;
let userId: string;

beforeAll(() => {
  prisma = createTestPrisma();
  H.prisma = prisma;
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  userId = await crearUsuario(prisma);
  H.entorno = "development";
  H.publicados = null;
  H.jarra.clear();
  H.getCurrentUser = async () => ({
    userId,
    sessionId: "s1",
    role: "USER",
    emailVerified: new Date(),
    esCuentaEmpresa: false,
  });
});

const guardado = async (): Promise<string | null> =>
  (await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { idioma: true } })).idioma;

function clienteQueCuenta(): { db: Db; ops: string[] } {
  const ops: string[] = [];
  const db = prisma.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          ops.push(`${model}.${operation}`);
          return query(args);
        },
      },
    },
  }) as unknown as Db;
  return { db, ops };
}

function elegir(idioma: unknown) {
  return POST(
    new Request(`${APP_URL}/api/perfil/idioma`, {
      method: "POST",
      headers: {
        origin: APP_URL,
        "content-type": "application/json",
        "x-csrf-token": issueCsrfToken(SECRET, "s1"),
      },
      body: JSON.stringify({ idioma }),
    }),
    { params: Promise.resolve({}) },
  );
}

describe("1 · la sesión trae el idioma en su misma consulta", () => {
  it("con `en` guardado: UNA consulta, y `idioma: en`", async () => {
    await prisma.user.update({ where: { id: userId }, data: { idioma: "en" } });
    const s = await createSession(prisma, userId);
    const { db, ops } = clienteQueCuenta();
    const u = await validateSession(db, s.rawToken);
    expect(u?.idioma).toBe("en");
    expect(ops).toEqual(["Session.findUnique"]);
  });

  it("sin elegir: `idioma: null`, igual de barato", async () => {
    const s = await createSession(prisma, userId);
    const { db, ops } = clienteQueCuenta();
    expect((await validateSession(db, s.rawToken))?.idioma).toBeNull();
    expect(ops).toEqual(["Session.findUnique"]);
  });
});

describe("1b · la preferencia del aviso no consulta nada", () => {
  it("con sesión: sale del SessionUser memoizado; sin sesión: de la cookie. CERO accesos a la BD", async () => {
    const { preferenciaDeLaPeticion } = await import("../src/server/preferencia-idioma");
    const accesos: string[] = [];
    const real = H.prisma;
    H.prisma = new Proxy(
      {},
      {
        get: (_o, p) => {
          accesos.push(String(p));
          return undefined;
        },
      },
    );
    try {
      H.getCurrentUser = async () => ({ userId, idioma: "de" });
      expect(await preferenciaDeLaPeticion()).toBe("de");
      H.getCurrentUser = async () => null;
      H.jarra.set("df-idioma-pref", "en");
      expect(await preferenciaDeLaPeticion()).toBe("en");
      H.jarra.set("df-idioma-pref", "fr");
      expect(await preferenciaDeLaPeticion()).toBeNull();
    } finally {
      H.prisma = real;
    }
    expect(accesos).toEqual([]);
  });
});

describe("2 · fuera del catálogo no entra", () => {
  it.each(["fr", "EN", "xx", "", "es-ES", 3, null])("la ruta rechaza %j con 400", async (v) => {
    const r = await elegir(v);
    expect(r.status).toBe(400);
    expect(await guardado()).toBeNull();
    expect(H.jarra.has("df-idioma-pref")).toBe(false);
  });

  it("y la BD también: un UPDATE a mano con `fr` lo para el CHECK", async () => {
    await expect(
      prisma.$executeRawUnsafe(`UPDATE \`User\` SET \`idioma\` = 'fr' WHERE \`id\` = ?`, userId),
    ).rejects.toThrow(/User_idioma_catalogo|CONSTRAINT/);
    expect(await guardado()).toBeNull();
  });
});

describe("3 · la ruta guarda un idioma SERVIDO y deja la cookie igual", () => {
  it("`de` en desarrollo: 200, guardado y cookie", async () => {
    const r = await elegir("de");
    expect(r.status).toBe(200);
    expect(await guardado()).toBe("de");
    expect(H.jarra.get("df-idioma-pref")).toBe("de");
  });

  it("en producción, `de` publicado (P5c2): 200 y guardado", async () => {
    H.entorno = "production";
    expect((await elegir("de")).status).toBe(200);
    expect(await guardado()).toBe("de");
  });

  it("un idioma del catálogo NO publicado en producción (simulado): 400 y nada cambia", async () => {
    H.entorno = "production";
    H.publicados = ["es"];
    expect((await elegir("en")).status).toBe(400);
    expect(await guardado()).toBeNull();
    expect((await elegir("es")).status).toBe(200);
    expect(await guardado()).toBe("es");
  });

  it("sin CSRF no hace nada (pasa por `mutatingRoute`)", async () => {
    const r = await POST(
      new Request(`${APP_URL}/api/perfil/idioma`, {
        method: "POST",
        headers: { origin: APP_URL, "content-type": "application/json" },
        body: JSON.stringify({ idioma: "en" }),
      }),
      { params: Promise.resolve({}) },
    );
    expect(r.status).toBe(403);
    expect(await guardado()).toBeNull();
  });
});

describe("4 · al entrar", () => {
  it("sin preferencia en la cuenta y con cookie válida: se guarda la de la cookie", async () => {
    H.jarra.set("df-idioma-pref", "en");
    await preferenciaTrasEntrar(prisma, userId, null);
    expect(await guardado()).toBe("en");
    expect(H.jarra.get("df-idioma-pref")).toBe("en");
  });

  it("con preferencia en la cuenta: manda la de la cuenta, y la cookie se pone como ella", async () => {
    await prisma.user.update({ where: { id: userId }, data: { idioma: "de" } });
    H.jarra.set("df-idioma-pref", "en");
    await preferenciaTrasEntrar(prisma, userId, "de");
    expect(await guardado()).toBe("de");
    expect(H.jarra.get("df-idioma-pref")).toBe("de");
  });

  it("con cookie inválida o no servida: nada se guarda", async () => {
    H.jarra.set("df-idioma-pref", "fr");
    await preferenciaTrasEntrar(prisma, userId, null);
    H.entorno = "production";
    H.publicados = ["es"];
    H.jarra.set("df-idioma-pref", "en");
    await preferenciaTrasEntrar(prisma, userId, null);
    expect(await guardado()).toBeNull();
  });

  it("atómico: si otro la puso entre tanto, manda la que quedó", async () => {
    await prisma.user.update({ where: { id: userId }, data: { idioma: "de" } });
    // El login leyó `null` antes de que otra pestaña eligiera `de`.
    expect(await idiomaTrasEntrar(prisma, userId, null, "en")).toBe("de");
    expect(await guardado()).toBe("de");
  });
});

describe("5 · `idiomaDeUsuario` (para la P7)", () => {
  it("la elegida, o castellano", async () => {
    expect(await idiomaDeUsuario(prisma, userId)).toBe("es");
    await prisma.user.update({ where: { id: userId }, data: { idioma: "en" } });
    expect(await idiomaDeUsuario(prisma, userId)).toBe("en");
    expect(await idiomaDeUsuario(prisma, "no-existe")).toBe("es");
  });
});

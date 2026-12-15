/**
 * LA PUERTA DEL ARMAZÓN Y LA CUENTA SUSPENDIDA (PQA, punto 3), contra la base.
 *
 * `/u/<handle>` de una cuenta suspendida tiene que dar 404 como la de una borrada, y sus vídeos no
 * pueden salir en ninguna parte; al levantar la suspensión, vuelve todo. El 404 lo pone la PUERTA del
 * layout del armazón (por encima del `loading.tsx`, que si no manda el 200 antes de que la página
 * decida: ver `puerta-recurso`). Aquí se prueba la puerta con la ruta que pone el proxy (`x-df-ruta`);
 * que el layout la llame, y antes de nada, lo fija `puerta-recurso-layout`.
 *
 * Para romperlo: quitar `bannedAt: null` de `USUARIO_VISIBLE` (rojo: la suspendida pasa la puerta y su
 * vídeo sale en el feed), o que la puerta no mire `/u/` (rojo: la inexistente pasa).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const H = vi.hoisted(() => ({
  ruta: null as string | null,
  prisma: null as unknown as import("../src/generated/prisma/client").PrismaClient,
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(H.ruta === null ? {} : { "x-df-ruta": H.ruta }),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/server/db/client", () => ({
  get prisma() {
    return H.prisma;
  },
}));

import { buscarUsuarios } from "../src/server/services/buscar";
import { feedPublicado, videoParaFeed } from "../src/server/services/feed";
import { levantarSuspension, suspenderCuenta } from "../src/server/services/gobierno-cuentas";
import { perfilPublicoPorUsername } from "../src/server/services/perfil";
import { puertaDelRecurso } from "../src/server/puerta-recurso";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";

const firmar = () => ({ src: "s", poster: "p" });

beforeAll(() => {
  H.prisma = createTestPrisma();
});
afterAll(async () => {
  await H.prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(H.prisma);
  H.ruta = null;
});

/** Pasa la puerta con esta ruta: `"pasa"` o `"404"`. */
async function puerta(ruta: string | null): Promise<"pasa" | "404"> {
  H.ruta = ruta;
  try {
    await puertaDelRecurso();
    return "pasa";
  } catch (e) {
    if (e instanceof Error && e.message === "NOT_FOUND") return "404";
    throw e;
  }
}

describe("la puerta del armazón", () => {
  it("suspender: el perfil da 404 y sus vídeos no salen en ninguna parte; levantar: vuelve todo", async () => {
    const prisma = H.prisma;
    const admin = await crearUsuario(prisma, { username: "la_admin" });
    await prisma.user.update({ where: { id: admin }, data: { role: "ADMIN" } });
    const ana = await crearUsuario(prisma, { username: "ana_sus", displayName: "Ana" });
    const video = await prisma.video.create({
      data: {
        userId: ana,
        bunnyVideoId: "guid-ana",
        status: "PUBLISHED",
        title: "Mi vídeo",
        category: "fitness",
      },
      select: { id: true },
    });

    const visible = async () => ({
      puerta: await puerta("/u/ana_sus"),
      perfil: (await perfilPublicoPorUsername(prisma, "ana_sus"))?.videos.map((v) => v.id) ?? null,
      feed: (await feedPublicado(prisma, { firmar })).items.map((i) => i.id),
      deepLink: (await videoParaFeed(prisma, video.id, { firmar }))?.id ?? null,
      buscar: (await buscarUsuarios(prisma, "ana_", null)).items.length,
    });

    expect(await visible()).toEqual({
      puerta: "pasa",
      perfil: [video.id],
      feed: [video.id],
      deepLink: video.id,
      buscar: 1,
    });

    expect(
      await suspenderCuenta(prisma, { actorId: admin, rolActor: "ADMIN", userId: ana }),
    ).toEqual({ estado: "hecho" });
    expect(await visible()).toEqual({
      puerta: "404",
      perfil: null,
      feed: [],
      deepLink: null,
      buscar: 0,
    });

    expect(
      await levantarSuspension(prisma, { actorId: admin, rolActor: "ADMIN", userId: ana }),
    ).toEqual({ estado: "hecho" });
    expect(await visible()).toEqual({
      puerta: "pasa",
      perfil: [video.id],
      feed: [video.id],
      deepLink: video.id,
      buscar: 1,
    });
  });

  it("borrada, inexistente o handle imposible: 404; con la ruta en otro idioma, igual", async () => {
    const prisma = H.prisma;
    const borrada = await crearUsuario(prisma, { username: "borrada_x" });
    await prisma.user.update({ where: { id: borrada }, data: { deletedAt: new Date() } });
    await crearUsuario(prisma, { username: "existe_y" });

    expect(await puerta("/u/borrada_x")).toBe("404");
    expect(await puerta("/u/nadie_se_llama_asi")).toBe("404");
    expect(await puerta(`/u/${"a".repeat(65)}`)).toBe("404");
    expect(await puerta("/u/%E0%A4%A")).toBe("404");
    // `x-df-ruta` llega SIN el prefijo de idioma (lo quita el proxy): `/en/u/existe_y` es esto.
    expect(await puerta("/u/existe_y")).toBe("pasa");
    expect(await puerta("/u/existe_y/")).toBe("pasa");
  });

  it("fuera de /u/<x>, o sin ruta, no decide nada (ni consulta)", async () => {
    const espia = vi.spyOn(H.prisma.user, "findFirst");
    const espiaUnico = vi.spyOn(H.prisma.user, "findUnique");
    for (const ruta of [null, "/", "/u", "/u/", "/ranking", "/perfil", "/u/x/otra", "/retos"]) {
      expect(await puerta(ruta)).toBe("pasa");
    }
    expect(espia).not.toHaveBeenCalled();
    expect(espiaUnico).not.toHaveBeenCalled();
  });
});

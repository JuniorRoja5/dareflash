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
  permanentRedirect: (a: string) => {
    throw new Error(`308 ${a}`);
  },
  redirect: (a: string) => {
    throw new Error(`307 ${a}`);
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

/** Pasa la puerta con esta ruta: `"pasa"`, `"404"` o `"308 <destino>"`. */
async function puerta(ruta: string | null): Promise<string> {
  H.ruta = ruta;
  try {
    await puertaDelRecurso();
    return "pasa";
  } catch (e) {
    if (e instanceof Error && e.message === "NOT_FOUND") return "404";
    if (e instanceof Error && e.message.startsWith("308 ")) return e.message;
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

  it("fuera de /u/<x> y /retos/<x>, o sin ruta, no decide nada (ni consulta)", async () => {
    const espia = vi.spyOn(H.prisma.user, "findFirst");
    const espiaUnico = vi.spyOn(H.prisma.user, "findUnique");
    const espiaReto = vi.spyOn(H.prisma.challenge, "findFirst");
    const rutas = [null, "/", "/u", "/u/", "/ranking", "/perfil", "/u/x/otra", "/retos", "/retos/"];
    for (const ruta of [...rutas, "/retos/x/otra"]) {
      expect(await puerta(ruta)).toBe("pasa");
    }
    expect(espia).not.toHaveBeenCalled();
    expect(espiaUnico).not.toHaveBeenCalled();
    expect(espiaReto).not.toHaveBeenCalled();
  });
});

/** Un reto con su código; `estado` decide si se sirve. */
async function reto(
  autor: string,
  slug: string,
  estado: "publicado" | "borrador" | "borrado" | "programado" = "publicado",
) {
  const { generarPublicCode } = await import("../src/server/services/reto-codigo");
  const ahora = Date.now();
  return H.prisma.challenge.create({
    data: {
      title: `Reto ${slug}`,
      slug,
      publicCode: generarPublicCode(),
      category: "fitness",
      status: estado === "borrador" ? "DRAFT" : "PUBLISHED",
      prizeCurrency: "USD",
      startsAt: new Date(ahora - 86_400_000),
      deadline: new Date(ahora + 86_400_000),
      createdById: autor,
      ...(estado === "borrado" ? { deletedAt: new Date() } : {}),
      ...(estado === "programado" ? { eliminacionProgramadaEn: new Date() } : {}),
    },
    select: { publicCode: true, slug: true },
  });
}

describe("la puerta y los retos (punto 6)", () => {
  it("con slug, pasa; sin slug o con otro, 308 a la URL con slug; oculto o inexistente, 404", async () => {
    const admin = await crearUsuario(H.prisma, { username: "la_admin" });
    const r = await reto(admin, "salto-largo");
    const canonica = `/retos/${r.publicCode}-${r.slug}`;

    expect(await puerta(canonica)).toBe("pasa");
    expect(await puerta(`/retos/${r.publicCode}`)).toBe(`308 ${canonica}`);
    expect(await puerta(`/retos/${r.publicCode}-otro-slug`)).toBe(`308 ${canonica}`);
    expect(await puerta("/retos/zzzzzzzz")).toBe("404");
    expect(await puerta("/retos/%E0%A4%A")).toBe("404");

    for (const estado of ["borrador", "borrado", "programado"] as const) {
      const oculto = await reto(admin, `oculto-${estado}`, estado);
      expect(await puerta(`/retos/${oculto.publicCode}-${oculto.slug}`), estado).toBe("404");
      // Y sin slug tampoco redirige: no se revela que existe.
      expect(await puerta(`/retos/${oculto.publicCode}`), estado).toBe("404");
    }
  });
});

describe("los títulos de la pestaña (punto 6)", () => {
  it("el reto lleva su título; el que no se sirve, ninguno", async () => {
    const { generateMetadata } = await import("../src/app/(app)/(shell)/retos/[codigo]/page");
    const admin = await crearUsuario(H.prisma, { username: "la_admin" });
    const r = await reto(admin, "salto-largo");
    const meta = (codigo: string) => generateMetadata({ params: Promise.resolve({ codigo }) });

    expect(await meta(`${r.publicCode}-${r.slug}`)).toEqual({ title: "Reto salto-largo" });
    expect(await meta(r.publicCode)).toEqual({});
    expect(await meta("zzzzzzzz")).toEqual({});
  });

  it("el perfil, «nombre (@handle)» o «@handle»; el que no se sirve, ninguno", async () => {
    const { generateMetadata } = await import("../src/app/(app)/(shell)/u/[username]/page");
    await crearUsuario(H.prisma, { username: "con_nombre", displayName: "Ana Pérez" });
    await crearUsuario(H.prisma, { username: "sin_nombre" });
    const sus = await crearUsuario(H.prisma, { username: "suspendida_z" });
    await H.prisma.user.update({ where: { id: sus }, data: { bannedAt: new Date() } });
    const meta = (username: string) => generateMetadata({ params: Promise.resolve({ username }) });

    expect(await meta("con_nombre")).toEqual({ title: "Ana Pérez (@con_nombre)" });
    expect(await meta("sin_nombre")).toEqual({ title: "@sin_nombre" });
    expect(await meta("suspendida_z")).toEqual({});
    expect(await meta("nadie_aqui")).toEqual({});
    expect(await meta("a".repeat(65))).toEqual({});
  });
});

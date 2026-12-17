/**
 * EL SELLO `del_…` DE UNA CUENTA BORRADA NO SE PINTA NUNCA (PQA-2).
 *
 * Una cuenta borrada (PBC) sigue existiendo como fila con el handle `del_<aleatorio>`. Ese sello no es
 * nadie, y el informe de QA lo vio en el panel. La regla: siempre «Cuenta eliminada»
 * (`lib/cuenta-eliminada`), y el sello ni siquiera sale del servidor —si viaja como prop de una isla de
 * cliente, está en el HTML aunque no se enseñe—.
 *
 * Se siembra una cuenta borrada con actividad real en cada pantalla principal (ganadora de un reto
 * cerrado, con su participación retirada en uno abierto y denunciada, con un ajuste de saldo y una
 * línea de auditoría) y se pinta cada pantalla EN SERVIDOR (`renderToString`, la BD real del worker),
 * buscando «del_» en el HTML entero: texto, atributos y `href`.
 *
 * LOS CORREOS no nombran a nadie por su @ (ninguna plantilla de `src/server/email` lee `username`), y
 * a una cuenta borrada no se le escribe: no hay correo que pintar aquí.
 *
 * Para romperlo: devolver `f.user.username` tal cual en `listarParticipacionesAdmin`, en
 * `interaccionPorParticipacion`, en la cola de moderación o en `topDelReto`; o quitar `aliasParaPanel`
 * de `listarAjustesMonedero` (rojo con el nombre de la pantalla).
 */
import { createElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { resolverServidor } from "./helpers/render-servidor";

vi.mock("@/server/db/client", async () => {
  const { createTestPrisma } = await import("./helpers/db");
  return { prisma: createTestPrisma() };
});
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-df-idioma": "es", "x-df-ruta": "/" }),
  cookies: async () => ({ get: () => undefined, getAll: () => [] }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("notFound");
  },
  redirect: () => {
    throw new Error("redirect");
  },
  permanentRedirect: () => {
    throw new Error("redirect");
  },
}));
vi.mock("next/link", async () => {
  const { createElement: ce } = await import("react");
  return { default: (props: Record<string, unknown>) => ce("a", props) };
});
vi.mock("@/app/panel/panel-guard", () => ({
  requireSeccion: async () => ({ userId: "admin", role: "ADMIN" }),
}));
vi.mock("@/server/auth/current-user", () => ({ getCurrentUser: async () => null }));
vi.mock("@/server/services/reproduccion-servidor", () => ({
  firmarReproduccion: () => ({ poster: "", hls: "", mp4: "" }),
}));

import { prisma } from "@/server/db/client";
import { generarPublicCode } from "@/server/services/reto-codigo";

import { crearUsuario, resetDb } from "./helpers/db";

const DIA = 86_400_000;
let ids: { cerrado: string; abierto: string; codigoCerrado: string };

async function crearReto(abierto: boolean) {
  const admin = await crearUsuario(prisma);
  const ahora = Date.now();
  return prisma.challenge.create({
    data: {
      title: abierto ? "Reto abierto" : "Reto cerrado",
      slug: abierto ? "reto-abierto" : "reto-cerrado",
      publicCode: generarPublicCode(),
      category: "fitness",
      status: abierto ? "PUBLISHED" : "CLOSED",
      prizeCurrency: "USD",
      prizeAmountCents: 5000,
      winnersCount: 1,
      startsAt: new Date(ahora - 10 * DIA),
      deadline: new Date(abierto ? ahora + 5 * DIA : ahora - DIA),
      ...(abierto ? {} : { closedAt: new Date(ahora - DIA), motivoCierre: "CON_GANADORES" }),
      createdById: admin,
    },
    select: { id: true, publicCode: true, slug: true },
  });
}

async function participar(
  challengeId: string,
  userId: string,
  o: { sub: "PUBLISHED" | "REMOVED"; video: "PUBLISHED" | "REMOVED"; votos: number },
) {
  const video = await prisma.video.create({
    data: { userId, bunnyVideoId: `guid-${challengeId}-${userId}`, status: o.video },
    select: { id: true },
  });
  const sub = await prisma.submission.create({
    data: {
      challengeId,
      userId,
      videoId: video.id,
      status: o.sub,
      voteCount: o.votos,
      ...(o.sub === "REMOVED" ? { retiradaMotivo: "DUENO", retiradaEn: new Date() } : {}),
    },
    select: { id: true },
  });
  return { videoId: video.id, submissionId: sub.id };
}

beforeAll(async () => {
  await resetDb(prisma);
  const admin = await crearUsuario(prisma, { username: "la_admin" });
  const viva = await crearUsuario(prisma, { username: "viva_1", displayName: "Viva" });
  const borrada = await crearUsuario(prisma, { username: "antes_borrada" });

  const cerrado = await crearReto(false);
  const ganadora = await participar(cerrado.id, borrada, {
    sub: "PUBLISHED",
    video: "REMOVED",
    votos: 5,
  });
  await participar(cerrado.id, viva, { sub: "PUBLISHED", video: "PUBLISHED", votos: 3 });
  await prisma.challengeResult.create({
    data: {
      challengeId: cerrado.id,
      userId: borrada,
      submissionId: ganadora.submissionId,
      rank: 1,
      prizeAmountCents: 5000,
      currency: "USD",
    },
  });

  // En el abierto, una participación suya VISIBLE y denunciada (la cola de moderación la lista).
  const abierto = await crearReto(true);
  const denunciada = await participar(abierto.id, borrada, {
    sub: "PUBLISHED",
    video: "PUBLISHED",
    votos: 2,
  });
  await prisma.report.create({
    data: {
      reporterId: viva,
      targetType: "VIDEO",
      targetId: denunciada.videoId,
      reason: "SPAM",
      status: "OPEN",
    },
  });

  await prisma.auditLog.create({
    data: {
      actorId: admin,
      action: "WALLET_ADJUST",
      targetType: "USER",
      targetId: borrada,
      metadata: { deltaCents: 100, antes: 0, despues: 100, nota: "ajuste de prueba" },
    },
  });
  await prisma.auditLog.create({
    data: { actorId: borrada, action: "WALLET_ADJUST", targetType: "USER", targetId: viva },
  });

  // EL BORRADO, como lo deja la PBC: el sello en el handle, sin nombre, con fecha.
  await prisma.user.update({
    where: { id: borrada },
    data: { username: "del_0123456789abcdef", displayName: null, deletedAt: new Date() },
  });
  ids = {
    cerrado: cerrado.id,
    abierto: abierto.id,
    codigoCerrado: `${cerrado.publicCode}-${cerrado.slug}`,
  };
});

afterAll(async () => {
  await prisma.$disconnect();
});

/**
 * Pintada como en la app: dentro del `FormatoProvider` del layout raíz y con los textos que bajan los
 * armazones (aquí, el diccionario entero: lo que se busca es un sello, no qué espacio llega a quién).
 */
async function html(nodo: ReactNode): Promise<string> {
  const { FormatoProvider } = await import("@/components/formato-provider");
  const { TextosProvider } = await import("@/components/textos-provider");
  const { es } = await import("@/textos/es");
  // Los hijos van como argumento (la regla del lint); las props se tipan con las del componente, que
  // declaran `children` obligatorio aunque llegue por ahí.
  const formato = { idioma: "es", zona: null } as Parameters<typeof FormatoProvider>[0];
  const textos = { textos: es } as Parameters<typeof TextosProvider>[0];
  return renderToString(
    createElement(
      FormatoProvider,
      formato,
      createElement(TextosProvider, textos, await resolverServidor(nodo)),
    ),
  );
}

const sinParams = { searchParams: Promise.resolve({}) };

const PANTALLAS: Array<[string, () => Promise<ReactNode>]> = [
  [
    "panel · reto cerrado",
    async () =>
      createElement((await import("@/app/panel/retos/[id]/page")).default, {
        params: Promise.resolve({ id: ids.cerrado }),
      }),
  ],
  [
    "panel · reto abierto",
    async () =>
      createElement((await import("@/app/panel/retos/[id]/page")).default, {
        params: Promise.resolve({ id: ids.abierto }),
      }),
  ],
  [
    "panel · moderación",
    async () => createElement((await import("@/app/panel/moderacion/page")).default),
  ],
  [
    "panel · ajustes de saldo",
    async () =>
      createElement((await import("@/app/panel/monedero/ajustes/page")).default, sinParams),
  ],
  [
    "panel · auditoría",
    async () => createElement((await import("@/app/panel/auditoria/page")).default, sinParams),
  ],
  [
    "app · reto cerrado",
    async () =>
      createElement((await import("@/app/(app)/(shell)/retos/[codigo]/page")).default, {
        params: Promise.resolve({ codigo: ids.codigoCerrado }),
      }),
  ],
  [
    "app · ranking",
    async () => createElement((await import("@/app/(app)/(shell)/ranking/page")).default),
  ],
];

describe("una cuenta borrada en las pantallas principales", () => {
  it.each(PANTALLAS)("%s: ni rastro de «del_»", async (_nombre, pantalla) => {
    const h = await html(await pantalla());
    expect(h.length, "la pantalla salió vacía").toBeGreaterThan(500);
    expect(h).not.toContain("del_");
  });

  it("y donde estaba, se lee «Cuenta eliminada»", async () => {
    for (const [nombre, pantalla] of PANTALLAS.filter(([n]) =>
      ["panel · reto cerrado", "panel · moderación", "panel · ajustes de saldo"].includes(n),
    )) {
      expect(await html(await pantalla()), nombre).toContain("Cuenta eliminada");
    }
  });
});

/**
 * LA FICHA DEL RETO Y MI PARTICIPACIÓN (PQA-2).
 *
 *  - Si moderación retiró mi participación, la ficha lo dice ARRIBA del todo (antes que la ficha) y NO
 *    ofrece «Participar»: antes el botón seguía ahí, se elegía un vídeo y el servidor lo rechazaba al
 *    final.
 *  - Con una participación viva —publicada o AÚN PROCESÁNDOSE—, el botón dice «Reemplazar mi vídeo» y
 *    avisa de que sustituye a la anterior (y sus votos vuelven a cero). Antes, procesándose, decía
 *    «Participar», y subir otro reemplazaba sin avisar.
 *  - Una fallida no se reemplaza (su hueco se libera): «Participar», y la frase nombra ese botón.
 *
 * Para romperlo: volver a `yaParticipa={mi?.estado === "publicada"}`, quitar el `vetoModeracion` de la
 * página, o dejar de leer `retiradaMotivo` en `miParticipacion` (rojo con su caso; el último, en
 * `participaciones-lista`).
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolverServidor } from "../helpers/render-servidor";
import { EMAIL_SOPORTE_PRUEBA } from "../helpers/soporte-prueba";

const H = vi.hoisted(() => ({ reto: null as unknown, mi: null as unknown }));

vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return { default: (props: Record<string, unknown>) => createElement("a", props) };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/retos/abc12345-reto",
  notFound: () => {
    throw new Error("notFound");
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("@/server/db/client", () => ({
  prisma: { user: { findUnique: async () => ({ pointsBalance: 1_000_000 }) } },
}));
vi.mock("@/server/auth/current-user", () => ({
  getCurrentUser: async () => ({
    userId: "u1",
    sessionId: "s1",
    role: "USER",
    emailVerified: new Date(),
  }),
}));
vi.mock("@/server/services/retos-publico", async (original) => ({
  ...(await original<typeof import("@/server/services/retos-publico")>()),
  resolverRetoDetalle: async () => ({ tipo: "ok", reto: H.reto }),
}));
vi.mock("@/server/services/participaciones-lista", () => ({
  listarParticipacionesVisibles: async () => ({ items: [], nextCursor: null }),
  miParticipacion: async () => H.mi,
}));
vi.mock("@/app/(app)/(shell)/retos/[codigo]/participaciones-reto", () => ({
  ParticipacionesReto: () => null,
}));

import RetoDetallePage from "@/app/(app)/(shell)/retos/[codigo]/page";
import type { MiParticipacion } from "@/server/services/participaciones-lista";
import type { RetoPublicoDetalle } from "@/server/services/retos-publico";

afterEach(cleanup);

const DIA = 86_400_000;
const AHORA = Date.now();

const abierto: RetoPublicoDetalle = {
  publicCode: "abc12345",
  slug: "reto",
  titulo: "Reto abierto",
  categoria: "fitness",
  premioCents: 5_000,
  prizeCurrency: "USD",
  startsAtMs: AHORA - DIA,
  deadlineMs: AHORA + 7 * DIA,
  coverImage: null,
  soloVip: false,
  sponsor: null,
  id: "reto-abierto",
  descripcion: null,
  reglas: null,
  winnersCount: 1,
  status: "PUBLISHED",
  nivelMinimo: "rookie",
  motivoCierre: null,
};

const pintar = async (mi: MiParticipacion | null) => {
  H.reto = abierto;
  H.mi = mi;
  const arbol = await resolverServidor(
    await RetoDetallePage({ params: Promise.resolve({ codigo: "x" }) }),
  );
  return render(arbol).container;
};

const boton = (c: HTMLElement) =>
  [...c.querySelectorAll("button")].map((b) => b.textContent?.trim() ?? "");
const mia = (estado: MiParticipacion["estado"]): MiParticipacion => ({
  submissionId: "s1",
  videoId: "v1",
  estado,
});

describe("la ficha del reto según mi participación", () => {
  it("retirada por moderación: el aviso va arriba del todo y no hay «Participar»", async () => {
    const c = await pintar(mia("retirada-moderacion"));
    const aviso = c.querySelector("[data-retirada-moderacion]");
    expect(aviso?.textContent).toBe(
      `Moderación retiró tu participación en este reto y no puedes volver a participar. Si crees que es un error, escríbenos a ${EMAIL_SOPORTE_PRUEBA}.`,
    );
    // ARRIBA: antes que la ficha (el título del reto).
    const h1 = c.querySelector("h1")!;
    expect(aviso!.compareDocumentPosition(h1) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(boton(c)).not.toContain("Participar");
    expect(boton(c)).not.toContain("Reemplazar mi vídeo");
  });

  it.each(["publicada", "procesando"] as const)(
    "con una participación %s: «Reemplazar mi vídeo» y el aviso de que sustituye a la anterior",
    async (estado) => {
      const c = await pintar(mia(estado));
      expect(boton(c)).toContain("Reemplazar mi vídeo");
      expect(c.querySelector("[data-aviso-reemplazo]")?.textContent).toBe(
        "Ya tienes un vídeo en este reto. Si subes otro, sustituye al anterior y sus votos vuelven a cero.",
      );
      expect(c.querySelector("[data-retirada-moderacion]")).toBeNull();
    },
  );

  it("con una fallida: «Participar» (es una nueva) y la frase nombra ese botón", async () => {
    const c = await pintar(mia("fallida"));
    expect(boton(c)).toContain("Participar");
    expect(c.querySelector("[data-aviso-reemplazo]")).toBeNull();
    expect(c.textContent).toContain("Pulsa Participar para volver a intentarlo.");
  });

  it("sin participación: «Participar», sin avisos", async () => {
    const c = await pintar(null);
    expect(boton(c)).toContain("Participar");
    expect(c.querySelector("[data-aviso-reemplazo]")).toBeNull();
    expect(c.querySelector("[data-retirada-moderacion]")).toBeNull();
  });
});

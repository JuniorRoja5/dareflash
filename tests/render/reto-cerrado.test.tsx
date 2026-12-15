/**
 * UN RETO CERRADO NO SE QUEDA EN «··:··:··» (PQA).
 *
 * El informe de QA abrió un reto cerrado y vio el marcador de posición de la cuenta atrás, para siempre,
 * sin decir cuándo cerró ni quién ganó. Se fija:
 *  - la ficha de un reto cerrado dice «Cerrado el <fecha>» en el sitio del plazo y lista a los ganadores
 *    por puesto, con «Cuenta eliminada» para quien ya no es visible (sin enlace);
 *  - EN TODA LA APP, una cuenta atrás sin fecha no pinta nada: ni la ficha, ni la tarjeta del listado, ni
 *    el `Marcador` suelto enseñan el marcador de posición cuando no hay plazo.
 *
 * Para romperlo: devolver el `PLACEHOLDER` con `deadlineMs === null` en `CuentaAtras` (rojo en los tres),
 * o quitar el `cerradoEl` de la ficha (rojo: no dice cuándo cerró).
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolverServidor } from "../helpers/render-servidor";
import { TEXTOS_TARJETA } from "../helpers/textos-prueba";

const H = vi.hoisted(() => ({ reto: null as unknown }));
const PLACEHOLDER = "··:··:··";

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
vi.mock("@/server/db/client", () => ({ prisma: {} }));
vi.mock("@/server/auth/current-user", () => ({ getCurrentUser: async () => null }));
vi.mock("@/server/services/retos-publico", async (original) => ({
  ...(await original<typeof import("@/server/services/retos-publico")>()),
  resolverRetoDetalle: async () => ({ tipo: "ok", reto: H.reto }),
  ganadoresDeReto: async () => [
    { puesto: 1, tipo: "persona", username: "la_campeona", displayName: "La Campeona" },
    { puesto: 2, tipo: "eliminada" },
  ],
}));
vi.mock("@/server/services/participaciones-lista", () => ({
  listarParticipacionesVisibles: async () => ({ items: [], nextCursor: null }),
  miParticipacion: async () => null,
}));
vi.mock("@/app/(app)/(shell)/retos/[codigo]/participaciones-reto", () => ({
  ParticipacionesReto: () => null,
}));

import RetoDetallePage from "@/app/(app)/(shell)/retos/[codigo]/page";
import { TarjetaReto } from "@/app/(app)/(shell)/retos/tarjeta-reto";
import { Marcador } from "@/components/ui/marcador";
import type { RetoPublicoDetalle, RetoPublicoVista } from "@/server/services/retos-publico";

afterEach(cleanup);

const DIA = 86_400_000;
const CIERRE = Date.UTC(2026, 11, 10, 18, 0, 0);

const vista: RetoPublicoVista = {
  publicCode: "abc12345",
  slug: "reto",
  titulo: "Reto ya cerrado",
  categoria: "fitness",
  premioCents: 5_000,
  prizeCurrency: "USD",
  startsAtMs: CIERRE - 7 * DIA,
  deadlineMs: CIERRE,
  coverImage: null,
  soloVip: false,
  sponsor: null,
};
const detalle: RetoPublicoDetalle = {
  ...vista,
  id: "reto-cerrado",
  descripcion: null,
  reglas: null,
  winnersCount: 2,
  status: "CLOSED",
  nivelMinimo: "rookie",
};

describe("un reto cerrado", () => {
  it("la ficha dice cuándo cerró y quién ganó, sin el marcador de posición", async () => {
    H.reto = detalle;
    const { container } = render(
      await resolverServidor(await RetoDetallePage({ params: Promise.resolve({ codigo: "x" }) })),
    );
    const texto = container.textContent ?? "";
    expect(texto).not.toContain(PLACEHOLDER);
    expect(container.querySelector("[data-cerrado-el]")?.textContent).toBe(
      "Cerrado el 10 dic 2026",
    );
    const ganadores = container.querySelector("[data-ganadores]");
    expect(ganadores?.textContent).toBe("1.La Campeona2.Cuenta eliminada");
    // La cuenta eliminada no enlaza a ningún perfil.
    expect([...ganadores!.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual([
      "/u/la_campeona",
    ]);
  });

  it("la tarjeta del listado no deja un plazo vacío", () => {
    const { container } = render(<TarjetaReto idioma="es" reto={vista} textos={TEXTOS_TARJETA} />);
    expect(container.textContent).not.toContain(PLACEHOLDER);
    expect(container.querySelector('[role="timer"]')).toBeNull();
  });

  it("un Marcador sin fecha enseña el premio y nada en el sitio del plazo", () => {
    const { container } = render(
      <Marcador cents={1000} idioma="es" currency="USD" deadlineMs={null} textoAbreEn="Abre en" />,
    );
    expect(container.textContent).not.toContain(PLACEHOLDER);
    expect(container.querySelector('[role="timer"]')).toBeNull();
    expect(container.querySelector(".text-money")).not.toBeNull();
  });
});

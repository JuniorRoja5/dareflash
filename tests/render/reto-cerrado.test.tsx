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
 * Y (PQA-2) cada ganador con los votos con los que ganó; y, cerrado sin lista, lo que de verdad pasa:
 * «Calculando ganadores…» mientras el cierre no ha corrido (`motivoCierre` nulo), «Sin ganador» o
 * «Empate» si cerró sin repartir. Nunca «1 ganador» sin nombre.
 *
 * Para romperlo: devolver el `PLACEHOLDER` con `deadlineMs === null` en `CuentaAtras` (rojo en los tres),
 * quitar el `cerradoEl` de la ficha (rojo: no dice cuándo cerró), no pintar `votosGanador` o dejar
 * `estadoCierre` siempre en `null` (rojo: vuelve «1 ganador»).
 *
 * Y (PQA-2, revisión) «Cerrado el …» cabe en es/en/de a 390 y a 1440: la frase salta de línea, pero la
 * fecha solo tras una coma (`saltarSoloTrasComa`), así que nunca queda «01:54» en una línea y «PM» en
 * otra. Para romperlo: volver a poner `whitespace-nowrap` en `[data-cerrado-el]`, o quitar
 * `saltarSoloTrasComa` de la ficha (rojo).
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolverServidor } from "../helpers/render-servidor";
import { TEXTOS_TARJETA } from "../helpers/textos-prueba";

const H = vi.hoisted(() => ({ reto: null as unknown, ganadores: [] as unknown[] }));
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
  ganadoresDeReto: async () => H.ganadores,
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
  motivoCierre: "CON_GANADORES",
};

const pintar = async (reto: RetoPublicoDetalle, ganadores: unknown[]) => {
  H.reto = reto;
  H.ganadores = ganadores;
  return render(
    await resolverServidor(await RetoDetallePage({ params: Promise.resolve({ codigo: "x" }) })),
  ).container;
};

describe("un reto cerrado", () => {
  it("la ficha dice cuándo cerró y quién ganó, sin el marcador de posición", async () => {
    const container = await pintar(detalle, [
      {
        puesto: 1,
        tipo: "persona",
        username: "la_campeona",
        displayName: "La Campeona",
        votos: 12,
      },
      { puesto: 2, tipo: "eliminada", votos: 1 },
    ]);
    const texto = container.textContent ?? "";
    expect(texto).not.toContain(PLACEHOLDER);
    const cerradoEl = container.querySelector("[data-cerrado-el]");
    // La fecha va con espacios de no separación: solo puede saltar tras una coma (PQA-2).
    expect(cerradoEl?.textContent).toBe("Cerrado el 10\u00A0dic\u00A02026");
    // Y la frase SÍ puede saltar: con `whitespace-nowrap` se salía de su columna a 1440 en inglés.
    expect(cerradoEl?.className).not.toMatch(/nowrap|truncate/);
    const ganadores = container.querySelector("[data-ganadores]");
    expect(ganadores?.textContent).toBe("1.La Campeona12 votos2.Cuenta eliminada1 voto");
    // La cuenta eliminada no enlaza a ningún perfil.
    expect([...ganadores!.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual([
      "/u/la_campeona",
    ]);
  });

  it("un ganador con 0 votos los dice; sin fila de participación, no se inventa un número", async () => {
    const container = await pintar(detalle, [
      { puesto: 1, tipo: "persona", username: "sola", displayName: null, votos: 0 },
      { puesto: 2, tipo: "persona", username: "sin_fila", displayName: null, votos: null },
    ]);
    expect(
      [...container.querySelectorAll("[data-votos-ganador]")].map((e) => e.textContent),
    ).toEqual(["0 votos"]);
  });

  it.each([
    [null, "Cerrado. Calculando ganadores…"],
    ["SIN_MINIMO", "Sin ganador: no llegó al mínimo de participaciones."],
    ["EMPATE_PENDIENTE", "Empate en el puesto del premio: el ganador se anunciará al resolverlo."],
  ])("cerrado sin lista (motivo %s): lo dice, y no «1 ganador»", async (motivo, frase) => {
    const container = await pintar({ ...detalle, status: "PUBLISHED", motivoCierre: motivo }, []);
    expect(container.querySelector("[data-estado-cierre]")?.textContent).toBe(frase);
    expect(container.textContent).not.toMatch(/\d+ ganador/);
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

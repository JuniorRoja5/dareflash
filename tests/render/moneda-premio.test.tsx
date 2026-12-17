/**
 * LA MONEDA VIAJA CON EL PREMIO HASTA LA PANTALLA (PMO).
 *
 * El reto lleva su `prizeCurrency` en la vista pública, y la tarjeta del listado, la de la portada, el
 * destacado y el detalle se la pasan al `Marcador`. Aquí, a nivel de componente, se pinta cada uno con
 * un reto en EUR y otro en USD: el símbolo tiene que ser el de su moneda. Hoy todo es USD (el catálogo
 * y el CHECK lo garantizan), así que el EUR solo existe en este test: es la prueba de que nadie supone
 * la moneda por el camino.
 *
 * Para romperlo: quitar `currency={reto.prizeCurrency}` de cualquiera de los cuatro y poner
 * `DEFAULT_CURRENCY` (compila, y el caso EUR de ese sitio sale con «$»: rojo).
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolverServidor } from "../helpers/render-servidor";
import { TEXTOS_TARJETA } from "../helpers/textos-prueba";

const H = vi.hoisted(() => ({ reto: null as unknown }));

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
// El detalle, con sus servicios sustituidos: lo que se mira es el marcador, no la base de datos.
vi.mock("@/server/db/client", () => ({ prisma: {} }));
vi.mock("@/server/auth/current-user", () => ({ getCurrentUser: async () => null }));
vi.mock("@/server/services/retos-publico", async (original) => ({
  ...(await original<typeof import("@/server/services/retos-publico")>()),
  resolverRetoDetalle: async () => ({ tipo: "ok", reto: H.reto }),
}));
vi.mock("@/server/services/participaciones-lista", () => ({
  listarParticipacionesVisibles: async () => ({ items: [], nextCursor: null }),
  miParticipacion: async () => null,
}));
vi.mock("@/app/(app)/(shell)/retos/[codigo]/participaciones-reto", () => ({
  ParticipacionesReto: () => null,
}));

import RetoDetallePage from "@/app/(app)/(shell)/retos/[codigo]/page";
import { HeroDestacado } from "@/app/(app)/(shell)/inicio/hero-destacado";
import { TarjetaReto } from "@/app/(app)/(shell)/retos/tarjeta-reto";
import { TarjetaVertical } from "@/app/(app)/(shell)/retos/tarjeta-vertical";
import type { RetoPortada } from "@/server/services/portada";
import type { RetoPublicoDetalle, RetoPublicoVista } from "@/server/services/retos-publico";

afterEach(cleanup);

const DIA = 86_400_000;

// Con su forma ENTERA (un `as` taparía un campo que falta): ABIERTO, sin sponsor.
const vista = (prizeCurrency: string): RetoPublicoVista => ({
  publicCode: "abc12345",
  slug: "reto",
  titulo: "Reto de la moneda",
  categoria: "fitness",
  premioCents: 125_000,
  prizeCurrency,
  startsAtMs: Date.now() - DIA,
  deadlineMs: Date.now() + 5 * DIA,
  coverImage: null,
  soloVip: false,
  sponsor: null,
});

const portada = (prizeCurrency: string): RetoPortada => ({
  ...vista(prizeCurrency),
  participantes: 2,
  votos: 5,
});

const detalle = (prizeCurrency: string): RetoPublicoDetalle => ({
  ...vista(prizeCurrency),
  id: "reto-moneda",
  descripcion: null,
  reglas: null,
  winnersCount: 1,
  status: "PUBLISHED",
  nivelMinimo: "rookie",
  motivoCierre: null,
});

/** El símbolo que pinta el marcador: la parte `currency` de `ImportePremio` (el primer `.text-money`). */
function simbolo(c: HTMLElement): string {
  const importe = c.querySelector(".text-money");
  expect(importe, "no se ha pintado ningún importe").not.toBeNull();
  return importe!.textContent!.replace(/[\d.,\s]/g, "");
}

const SITIOS: [string, (moneda: string) => Promise<HTMLElement>][] = [
  [
    "la tarjeta del listado",
    async (m) =>
      render(<TarjetaReto idioma="es" reto={vista(m)} textos={TEXTOS_TARJETA} />).container,
  ],
  [
    "la tarjeta de la portada",
    async (m) =>
      render(await resolverServidor(<TarjetaVertical idioma="es" reto={vista(m)} />)).container,
  ],
  [
    "el destacado",
    async (m) =>
      render(
        await resolverServidor(
          <HeroDestacado idioma="es" destacado={{ reto: portada(m), elegido: false }} />,
        ),
      ).container,
  ],
  [
    "el detalle",
    async (m) => {
      H.reto = detalle(m);
      const pagina = await RetoDetallePage({
        params: Promise.resolve({ codigo: "abc12345-reto" }),
      });
      return render(await resolverServidor(pagina)).container;
    },
  ],
];

describe.each(SITIOS)("%s pinta la moneda del reto", (_nombre, pintar) => {
  it("EUR → «€»", async () => {
    expect(simbolo(await pintar("EUR"))).toBe("€");
  });

  it("USD → «$»", async () => {
    expect(simbolo(await pintar("USD"))).toBe("$");
  });
});

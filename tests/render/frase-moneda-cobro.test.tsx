/**
 * EN QUÉ SE COBRA (revisión de la PQA-2): el monedero dice en qué moneda se pagan los premios y qué pasa
 * si la persona elige otra, en «Cómo funciona el cobro» y junto a la moneda del formulario, en los TRES
 * idiomas. Al quitar el proveedor y las comisiones (a438ab4) se fue también esta frase, y no es
 * funcionamiento interno: es lo que va a cobrar, y lo necesita para elegir moneda con conocimiento.
 *
 * Se pinta de verdad cada pantalla en cada idioma (los textos de servidor y de cliente salen del
 * diccionario de ese idioma), y la frase es UNA clave (`cobros.monedaUsd`) que leen las dos. El
 * castellano se clava literal: es la frase que se acordó, y una «mejora» de redacción no debe colarse.
 * Que no nombre proveedor ni comisiones lo vigila `sin-comisiones-al-usuario` (pasa con ella).
 *
 * Para romperlo: quitar el párrafo de cualquiera de las dos pantallas, o cambiar una letra de la frase
 * en `es.ts` (rojo).
 */
import { act, fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { de } from "@/textos/de";
import type { Espacio } from "@/textos/plantilla";
import { en } from "@/textos/en";
import { es } from "@/textos/es";

type Idioma = "es" | "en" | "de";
const DICCIONARIOS = { es, en, de } as const;
const IDIOMAS: Idioma[] = ["es", "en", "de"];
const H = vi.hoisted(() => ({ idioma: "es" as "es" | "en" | "de" }));

// El idioma de la prueba, en los dos lados: el `textos()` de servidor y el `useTextos` de cliente.
vi.mock("@/textos/servidor", async () => {
  const dic = {
    es: (await import("@/textos/es")).es,
    en: (await import("@/textos/en")).en,
    de: (await import("@/textos/de")).de,
  };
  const { crearT } = await import("@/textos/plantilla");
  return {
    textos: async (n: Exclude<keyof typeof es, "__idioma">) =>
      crearT(dic[H.idioma][n] as Espacio, H.idioma),
  };
});
vi.mock("@/components/textos-provider", async (original) => {
  const real = await original<typeof import("@/components/textos-provider")>();
  const dic = {
    es: (await import("@/textos/es")).es,
    en: (await import("@/textos/en")).en,
    de: (await import("@/textos/de")).de,
  };
  const { crearT } = await import("@/textos/plantilla");
  return {
    ...real,
    useTextos: (n: Exclude<keyof typeof es, "__idioma">) =>
      crearT(dic[H.idioma][n] as Espacio, H.idioma),
  };
});

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/cliente-http", async (orig) => ({
  ...(await orig<typeof import("@/lib/cliente-http")>()),
  getJson: mocks.get,
  postJsonCsrf: vi.fn(async () => ({ ok: true, status: 200, code: "", data: { tipo: null } })),
  putJsonCsrf: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { FormularioCuenta } from "@/app/(app)/(shell)/wallet/formulario-cuenta";
import { InformacionCobro } from "@/app/(app)/(shell)/wallet/informacion-cobro";

const ok = <T,>(data: T) => ({ ok: true, status: 200, code: "", data });
const PAISES = [
  { codigo: "MX", nombre: "México", monedas: [{ codigo: "MXN", nombre: "peso mexicano" }] },
  {
    codigo: "US",
    nombre: "Estados Unidos",
    monedas: [
      { codigo: "USD", nombre: "dólar estadounidense" },
      { codigo: "EUR", nombre: "euro" },
    ],
  },
];

beforeEach(() => {
  mocks.get
    .mockReset()
    .mockImplementation(async (url: string) =>
      url === "/api/metodos-pago/destinos" ? ok({ paises: PAISES }) : ok({ tipos: [] }),
    );
});

const frase = (c: HTMLElement) => c.querySelector("[data-moneda-usd]")?.textContent ?? null;

describe("la frase de la moneda", () => {
  it("el castellano es la frase acordada, y en/de la traducen (no la copian)", () => {
    expect(es.cobros.monedaUsd).toBe(
      "Los premios se pagan en dólares (USD). Si eliges otra moneda, recibes el equivalente al cambio del día.",
    );
    expect(en.cobros.monedaUsd).not.toBe(es.cobros.monedaUsd);
    expect(de.cobros.monedaUsd).not.toBe(es.cobros.monedaUsd);
    for (const i of IDIOMAS) expect(DICCIONARIOS[i].cobros.monedaUsd).toContain("USD");
  });

  it.each(IDIOMAS)(
    "%s: en «Cómo funciona el cobro», junto al texto de cómo funciona",
    async (idioma) => {
      H.idioma = idioma;
      const { container } = render(await InformacionCobro());
      const p = container.querySelector("[data-moneda-usd]");
      expect(p?.textContent).toBe(DICCIONARIOS[idioma].cobros.monedaUsd);
      // Dentro del desplegable de cómo funciona, no suelta por la página.
      expect(p?.closest("details")?.querySelector("summary")?.textContent).toContain(
        DICCIONARIOS[idioma].monedero.infoResumen,
      );
    },
  );

  it.each(IDIOMAS)("%s: en el formulario, junto a la moneda (única o elegida)", async (idioma) => {
    H.idioma = idioma;
    let c!: HTMLElement;
    await act(async () => {
      c = render(<FormularioCuenta metodoId={null} alGuardar={vi.fn()} />).container;
    });
    // Sin país todavía no hay moneda de la que hablar.
    expect(frase(c)).toBeNull();
    for (const pais of ["MX", "US"]) {
      await act(async () => {
        fireEvent.change(c.querySelector("#cuenta-pais")!, { target: { value: pais } });
      });
      expect(frase(c)).toBe(DICCIONARIOS[idioma].cobros.monedaUsd);
    }
  });
});

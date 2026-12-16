/**
 * «VER DATOS PARA PAGAR» EN EL PANEL (PCI · paso 5).
 *
 *  - Los datos salen en el ORDEN DE WISE: moneda de destino, tipo de cuenta, sus campos, titular,
 *    dirección e importe en dólares; cada uno con su «Copiar», que copia el VALOR (en un `select`, el
 *    código que espera Wise, no el nombre que se enseña).
 *  - Una cuenta de antes de Wise no tiene moneda ni dirección: no se pintan huecos, se DICE qué falta.
 *  - Nada se pinta antes de pedirlo: el HTML inicial no lleva ningún dato.
 *
 * Para romperlo: reordenar las filas (rojo el orden), copiar el nombre en vez del valor (rojo el
 * portapapeles), o quitar la frase de lo que falta (rojo la antigua).
 */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DatosParaPagar } from "@/lib/datos-cobro";

const H = vi.hoisted(() => ({
  respuesta: {} as Record<string, unknown>,
  urls: [] as string[],
}));
vi.mock("@/lib/cliente-http", async (original) => ({
  ...(await original<typeof import("@/lib/cliente-http")>()),
  postJsonCsrf: async (url: string) => {
    H.urls.push(url);
    return { ok: true, status: 200, data: H.respuesta };
  },
}));

import { VerDatosRetirada } from "@/app/panel/monedero/ver-datos-retirada";

const copiados: string[] = [];
beforeEach(() => {
  H.urls = [];
  copiados.length = 0;
  vi.stubGlobal("navigator", {
    clipboard: {
      writeText: async (t: string) => {
        copiados.push(t);
      },
    },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const US: DatosParaPagar = {
  moneda: "USD",
  tipo: "ACH",
  campos: [
    { etiqueta: "Número de ruta ACH", valor: "026009593" },
    { etiqueta: "Número de cuenta", valor: "8310008577" },
    { etiqueta: "Tipo de cuenta", valor: "CHECKING", nombre: "Corriente" },
  ],
  titular: "Marta Ruiz",
  direccion: [
    { etiqueta: "País", valor: "US" },
    { etiqueta: "Estado", valor: "TX", nombre: "Texas" },
    { etiqueta: "Ciudad", valor: "Austin" },
  ],
  falta: [],
};

async function abrir(datos: DatosParaPagar, importeCents = 7500) {
  H.respuesta = { ok: true, datos, importeCents, currency: "USD" };
  const { container } = render(<VerDatosRetirada retiradaId="r 1" />);
  expect(container.querySelector("[data-datos-completos]")).toBeNull();
  expect(container.textContent).not.toContain("8310008577");
  const boton = [...container.querySelectorAll("button")].find(
    (b) => b.textContent === "Ver datos para pagar",
  );
  await act(async () => {
    fireEvent.click(boton!);
  });
  return container;
}

const etiquetas = (c: HTMLElement) => [...c.querySelectorAll("dt")].map((d) => d.textContent);

describe("ver los datos para pagar", () => {
  it("pide la ruta de ESA retirada, y pinta en el orden de Wise", async () => {
    const c = await abrir(US);
    expect(H.urls).toEqual(["/api/panel/monedero/retiradas/r%201/datos"]);
    expect(etiquetas(c)).toEqual([
      "Moneda de destino",
      "Tipo de cuenta",
      "Número de ruta ACH",
      "Número de cuenta",
      "Tipo de cuenta",
      "Titular",
      "País",
      "Estado",
      "Ciudad",
      "Importe (USD)",
    ]);
    expect(c.textContent).toContain("Corriente (CHECKING)");
    expect(c.textContent).toContain("Texas (TX)");
    expect(c.textContent).toContain("75.00");
  });

  it("un «Copiar» por dato, y copia el VALOR (el código del `select`, el importe sin símbolo)", async () => {
    const c = await abrir(US);
    const botones = [...c.querySelectorAll("button")].filter((b) => b.textContent === "Copiar");
    expect(botones).toHaveLength(10);
    for (const b of botones) {
      await act(async () => {
        fireEvent.click(b);
      });
    }
    expect(copiados).toEqual([
      "USD",
      "ACH",
      "026009593",
      "8310008577",
      "CHECKING",
      "Marta Ruiz",
      "US",
      "TX",
      "Austin",
      "75.00",
    ]);
    expect(c.querySelector("[data-datos-falta]")).toBeNull();
  });

  it("una cuenta de antes de Wise: sin moneda ni dirección, y dice qué falta", async () => {
    const c = await abrir({
      moneda: null,
      tipo: "IBAN",
      campos: [{ etiqueta: "IBAN", valor: "ES9121000418450200051332" }],
      titular: "Marta Ruiz",
      direccion: [],
      falta: ["MONEDA", "DIRECCION"],
    });
    expect(etiquetas(c)).toEqual(["Tipo de cuenta", "IBAN", "Titular", "Importe (USD)"]);
    expect(c.querySelector("[data-datos-falta]")?.textContent).toContain(
      "Faltan la moneda en que la recibe y su dirección",
    );
  });
});

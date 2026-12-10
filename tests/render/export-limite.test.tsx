/**
 * EL TOPE DE ANTIGÜEDAD DE LOS EXPORT SE VE (PDT, corrección 2).
 *
 * El servidor recorta cualquier «Desde» anterior a `EXPORT_ANTIGUEDAD_MAX_DIAS`. Si solo lo hiciera
 * él, el recorte sería mudo: un «desde 2024» bajaría un fichero que parece completo. Aquí se fija la
 * mitad visible, en COMPOSICIÓN (página → componente del export → selector):
 *  - el campo «Desde» lleva `min` y una línea dice hasta dónde llegan;
 *  - los dos salen de la CONSTANTE: con la constante cambiada en este test (30 días), cambian los
 *    dos. Una cifra escrita a mano en el selector o en el diccionario se queda en 400 y pone esto
 *    en rojo;
 *  - las dos páginas del panel pasan `limitesDeExport(…)`; sin ello no compilaría, pero un valor
 *    fijo sí compilaría.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/config/constants", async (original) => ({
  ...(await original<typeof import("@/config/constants")>()),
  EXPORT_ANTIGUEDAD_MAX_DIAS: 30,
}));

import { ExportarCsv } from "@/app/panel/monedero/exportar-csv";
import { ExportarContabilidad } from "@/app/panel/patrocinios/exportar-contabilidad";
import { limitesDeExport } from "@/lib/rango-export";

// Hoy a media tarde: 30 días atrás cae a las 15:00 del 10 de noviembre, que no entra ENTERO; el
// primer día que se puede elegir es el 11.
const AHORA = new Date("2026-12-10T15:00:00Z");

describe.each([
  ["monedero", ExportarCsv],
  ["patrocinios", ExportarContabilidad],
] as const)("el selector del export de %s", (_nombre, Componente) => {
  it("el `min` del «Desde» y la línea de ayuda salen de la constante", () => {
    const limites = limitesDeExport(AHORA);
    expect(limites).toEqual({ minDesde: "2026-11-11", dias: 30 });

    render(<Componente {...limites} />);
    fireEvent.click(screen.getByRole("button", { name: "Personalizado" }));

    const [desde, hasta] = screen.getAllByDisplayValue("") as HTMLInputElement[];
    expect(desde?.type).toBe("date");
    expect(desde?.min, "el «Desde» deja elegir antes del tope").toBe("2026-11-11");
    // El «Hasta» tampoco: un rango entero antes del tope no exporta nada.
    expect(hasta?.min).toBe("2026-11-11");

    const ayuda = document.querySelector("[data-limite-export]");
    expect(ayuda?.textContent).toBe(
      "Los exports llegan hasta 30 días atrás: un «Desde» anterior se recorta.",
    );
  });
});

it("con un límite a medianoche justa, ese día SÍ entra entero", () => {
  expect(limitesDeExport(new Date("2026-12-10T00:00:00Z")).minDesde).toBe("2026-11-10");
});

it("las dos páginas del panel pasan los límites calculados, no un valor fijo", () => {
  for (const [pagina, componente] of [
    ["src/app/panel/monedero/page.tsx", "ExportarCsv"],
    ["src/app/panel/patrocinios/page.tsx", "ExportarContabilidad"],
  ] as const) {
    const fuente = readFileSync(path.join(process.cwd(), pagina), "utf8");
    expect(fuente, pagina).toContain(`<${componente} {...limitesDeExport(new Date())} />`);
  }
});

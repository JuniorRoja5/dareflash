/**
 * «CERRADO EL …» SOLO SALTA TRAS UNA COMA (PQA-2, revisión): la fecha de cierre, en los tres idiomas y
 * con la hora, no tiene un espacio partible que no vaya detrás de una coma. Se mide con la salida REAL
 * de `Intl` (la que pinta la ficha), no con un texto escrito: si un idioma separase sus grupos de otra
 * forma, este test lo vería.
 *
 * Para romperlo: que `saltarSoloTrasComa` devuelva la fecha tal cual (rojo en los tres).
 */
import { describe, expect, it } from "vitest";

import { saltarSoloTrasComa } from "@/components/ui/logic";
import { formatearFechaParaQuienMira } from "@/lib/formato";
import { zonaParaGuardar } from "@/lib/zona-espectador";

const CIERRE = Date.UTC(2026, 11, 17, 12, 54);
const ZONA = zonaParaGuardar("Europe/Madrid");

describe("saltarSoloTrasComa", () => {
  it.each(["es", "en", "de"] as const)("%s: solo se puede partir tras una coma", (idioma) => {
    const fecha = saltarSoloTrasComa(
      formatearFechaParaQuienMira(CIERRE, idioma, ZONA, "diaMesAnoHora"),
    );
    // Cada espacio partible va detrás de una coma…
    expect(fecha.match(/(?<!,) /g)).toBeNull();
    // …y lo que queda entre comas no lleva ninguno (la hora y la fecha van enteras).
    for (const grupo of fecha.split(", ")) expect(grupo).not.toContain(" ");
    // Sigue siendo la misma fecha: solo cambian los espacios.
    expect(fecha.replace(/\u00A0/g, " ")).toBe(
      formatearFechaParaQuienMira(CIERRE, idioma, ZONA, "diaMesAnoHora"),
    );
  });

  it("en inglés, «01:54 PM» y «Dec 17» quedan juntos", () => {
    const fecha = saltarSoloTrasComa(
      formatearFechaParaQuienMira(CIERRE, "en", ZONA, "diaMesAnoHora"),
    );
    expect(fecha).toMatch(/Dec\u00A017,/);
    expect(fecha).toMatch(/01:54[\u00A0\u202F]PM/);
  });
});

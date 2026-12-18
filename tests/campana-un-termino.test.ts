/**
 * UNA CAMPAÑA ACABADA SE DICE CON UN SOLO TÉRMINO (PQA-2, punto 7, hallazgo 31).
 *
 * El portal decía «Finalizada» de la que agotó sus días y «Terminada» de la que la empresa cortó, con un
 * botón «Terminar ya»: dos palabras para lo mismo, y la empresa preguntaba si eran cosas distintas. Ahora
 * el término es UNO por idioma (es «Finalizada», en «Finished», de «Beendet»); la cortada antes es ese
 * término «antes de tiempo», y el botón y su confirmación usan el mismo verbo.
 *
 * Para romperlo: devolver «Terminada» / «Terminar ya» a un texto de campaña (rojo).
 */
import { describe, expect, it } from "vitest";

import { de } from "@/textos/de";
import { en } from "@/textos/en";
import { es } from "@/textos/es";

const DICCIONARIOS = { es, en, de } as const;
/** El verbo que NO debe volver a nombrar el fin de una campaña, por idioma. */
const PROHIBIDO: Record<keyof typeof DICCIONARIOS, RegExp> = {
  es: /\btermin/i,
  en: /\bend(ed|s)?\b/i,
  de: /abgelaufen/i,
};

describe("una campaña acabada, un término", () => {
  it.each(Object.keys(DICCIONARIOS) as (keyof typeof DICCIONARIOS)[])(
    "%s: «antes de tiempo» es el mismo término que el estado acabado",
    (idioma) => {
      const p = DICCIONARIOS[idioma].publicidad;
      expect(p.estado_TERMINADA.toLowerCase()).toContain(p.estado_FINALIZADA.toLowerCase());
    },
  );

  it.each(Object.keys(DICCIONARIOS) as (keyof typeof DICCIONARIOS)[])(
    "%s: ni el estado, ni su relato, ni el botón, ni su confirmación usan otro verbo",
    (idioma) => {
      const d = DICCIONARIOS[idioma];
      const textos = [
        d.publicidad.estado_FINALIZADA,
        d.publicidad.estado_TERMINADA,
        d.publicidad.relato_FINALIZADA,
        d.publicidad.relato_TERMINADA,
        d.accionesCampana.accion_TERMINAR,
        d.accionesCampana.confirmar_TERMINAR,
        d.api.publicidadNoSePuedeTerminar,
      ];
      expect(textos.filter((t) => PROHIBIDO[idioma].test(t))).toEqual([]);
    },
  );
});

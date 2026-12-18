/**
 * EL PRECIO DE UN DÍA DE CAMPAÑA ES UNA SOLA FRASE (PQA-2, punto 7, hallazgo 30).
 *
 * La portada (el anuncio de la casa), el alta de empresa y el portal decían el precio cada uno a su
 * manera: «Desde 1 crédito de publicidad al día» frente a «Un día de campaña cuesta 1 crédito en una
 * ciudad y 15 en todo el mundo…». Ahora los tres dicen la frase de `creditoDia`, con las cifras de
 * `CREDITOS_POR_DIA`. Se compara la frase YA PINTADA, idioma por idioma: si el anuncio se escribiera
 * con otra cifra, otra plantilla u otro formato de número, sale rojo.
 *
 * (El portal de una empresa con el tipo de negocio conocido dice la tarifa de SU negocio,
 * `queEsUnCredito`: decisión del analista que se mantiene; eso no es «otro precio», es el mismo
 * catálogo con menos alcances.)
 *
 * Para romperlo: volver a pasar solo `{ n }` al anuncio o devolverle su texto antiguo (rojo aquí).
 */
import { describe, expect, it } from "vitest";

import { CREDITOS_POR_DIA, IDIOMAS_PUBLICADOS } from "@/config/constants";
import { piezaDeLaCasa } from "@/server/services/publicidad-entrega";
import { creditoDia } from "@/textos/empresa";
import { textosEnIdioma } from "@/textos/servidor";

describe("el precio de un día de campaña", () => {
  it.each([...IDIOMAS_PUBLICADOS])(
    "%s: el anuncio de la casa dice exactamente la frase del alta y el portal",
    (idioma) => {
      const pieza = piezaDeLaCasa("LOCAL", false, textosEnIdioma("anuncio", idioma));
      const frase = creditoDia(textosEnIdioma("negocio", idioma), idioma);
      expect(pieza.texto).toBe(frase);
      expect(frase).toContain(String(CREDITOS_POR_DIA.GLOBAL));
    },
  );
});

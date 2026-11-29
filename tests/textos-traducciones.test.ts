/**
 * LAS TRADUCCIONES DICEN LO MISMO QUE EL CASTELLANO, CON SUS PIEZAS (Fase 11 · P5c2).
 *
 * `satisfies Diccionario<typeof es>` ya hace que una clave que falta o sobra en `en`/`de` no compile. Lo
 * que el tipo NO ve, y se fija aquí, clave a clave:
 *  1. LOS PARÁMETROS: el mismo conjunto de `{x}` que en castellano (en un plural, el de sus dos formas
 *     juntas). Uno que falta deja la frase sin el dato; uno que sobra se pinta tal cual, con sus llaves.
 *  2. LAS MARCAS de `tRico` (`resaltado`, `enlace`, `oculto`, `salto`, `pendiente`, `externo`): las
 *     mismas y el mismo número de cada una. Una que falta pierde el enlace o lo que oye un lector.
 *  3. NADA SE QUEDA EN CASTELLANO POR DESCUIDO: una frase de 3 palabras o más idéntica al castellano es
 *     rojo, salvo la lista cerrada de abajo, cada una con su porqué.
 *  4. LA NOTA LEGAL: la política de privacidad traducida lleva su «traducción de cortesía; prevalece la
 *     versión en español», en su idioma (que la página la pinte lo fija `render/marcado-p5b2b-privacidad`).
 *
 * (1 admite que una traducción AÑADA un parámetro global —`{marca}`, `{edad}`— que la plantilla pone sola.)
 *
 * Para romperlo: quitar un `{reto}` de una frase en `de.ts`, o añadir uno que nadie pasa (rojo 1), quitar un `{enlace:…}` en `en.ts`
 * (rojo 2), dejar una frase del castellano en `en.ts` (rojo 3), vaciar `notaTraduccion` o quitarla de la
 * página (rojo 4).
 */
import { describe, expect, it } from "vitest";

import { EDAD_MIN_USO } from "../src/config/constants";
import { de } from "../src/textos/de";
import { en } from "../src/textos/en";
import { es } from "../src/textos/es";
import { crearT } from "../src/textos/plantilla";

type Texto = string | { one: string; other: string };
type Dic = Record<string, unknown>;

/** Cada clave de cada espacio: `espacio.clave` → texto. */
function claves(d: Dic): Map<string, Texto> {
  const out = new Map<string, Texto>();
  for (const [e, v] of Object.entries(d)) {
    if (e === "__idioma" || typeof v !== "object" || v === null) continue;
    for (const [k, t] of Object.entries(v as Record<string, Texto>)) out.set(`${e}.${k}`, t);
  }
  return out;
}

const formas = (t: Texto): string[] => (typeof t === "string" ? [t] : [t.one, t.other]);

/** Los `{parámetros}` (sin las marcas `{nombre:…}`), como conjunto ordenado. */
function parametros(t: Texto): string[] {
  const s = new Set<string>();
  for (const f of formas(t)) for (const m of f.matchAll(/\{(\w+)\}/g)) s.add(m[1]!);
  return [...s].sort();
}

/** Las marcas de `tRico` y cuántas de cada una (de la forma `other`, la de referencia). */
function marcas(t: Texto): Record<string, number> {
  const f = typeof t === "string" ? t : t.other;
  const c: Record<string, number> = {};
  for (const m of f.matchAll(/\{(\w+):/g)) c[m[1]!] = (c[m[1]!] ?? 0) + 1;
  return c;
}

const ES = claves(es as unknown as Dic);

/**
 * Los parámetros que rellena la PLANTILLA sin que nadie los pase (`valoresDe`): la marca y la edad mínima
 * (P5c2: el inglés dice «{edad} or older» donde el castellano dice «mayor de edad», sin parámetro).
 */
const GLOBALES = ["marca", "edad"];
const TRADUCCIONES = [
  ["en", claves(en as unknown as Dic), en.__idioma],
  ["de", claves(de as unknown as Dic), de.__idioma],
] as const;

/**
 * LO QUE PUEDE QUEDARSE IGUAL QUE EN CASTELLANO, con su porqué. Lista CERRADA: una frase nueva idéntica
 * no entra sola. Por idioma (`*` = los dos).
 */
const IGUALES_PERMITIDAS: Record<string, { idiomas: readonly string[]; porque: string }> = {};

/** ¿Es prosa? 3 palabras o más con letras, quitando parámetros y marcas. */
function esFraseDeTresPalabras(t: string): boolean {
  const limpio = t
    .replace(/\{\w+\}/g, " ")
    .replace(/\{\w+:/g, " ")
    .replace(/\}/g, " ");
  return (limpio.match(/[A-Za-zÁÉÍÓÚáéíóúÑñÜüÄäÖöß]{2,}/g) ?? []).length >= 3;
}

describe("cada traducción tiene las mismas piezas que el castellano", () => {
  it("hay claves que comparar (si no, no probaría nada)", () => {
    expect(ES.size).toBeGreaterThan(1000);
  });

  for (const [idioma, dic, marca] of TRADUCCIONES) {
    describe(idioma, () => {
      it("la marca del diccionario es la suya", () => {
        expect(marca).toBe(idioma);
      });

      it("las mismas claves (además de lo que ya exige `satisfies`)", () => {
        expect([...dic.keys()].sort()).toEqual([...ES.keys()].sort());
      });

      it("1 · los mismos parámetros, clave a clave", () => {
        // Todo parámetro del castellano está en la traducción; y la traducción solo puede AÑADIR los
        // que pone la plantilla sola (`GLOBALES`: nadie los pasa, así que no se quedan con sus llaves).
        const distintos: string[] = [];
        for (const [k, t] of ES) {
          const a = parametros(t);
          const b = parametros(dic.get(k) ?? "");
          const faltan = a.filter((p) => !b.includes(p));
          const sobran = b.filter((p) => !a.includes(p) && !GLOBALES.includes(p));
          if (faltan.length || sobran.length)
            distintos.push(`${k}: es {${a.join(",")}} ≠ ${idioma} {${b.join(",")}}`);
        }
        expect(distintos).toEqual([]);
      });

      it("2 · las mismas marcas, y el mismo número de cada una", () => {
        const distintos: string[] = [];
        for (const [k, t] of ES) {
          const a = JSON.stringify(Object.entries(marcas(t)).sort());
          const b = JSON.stringify(Object.entries(marcas(dic.get(k) ?? "")).sort());
          if (a !== b) distintos.push(`${k}: es ${a} ≠ ${idioma} ${b}`);
        }
        expect(distintos).toEqual([]);
      });

      it("un plural sigue siendo un plural, con sus dos formas escritas", () => {
        const mal: string[] = [];
        for (const [k, t] of ES) {
          const u = dic.get(k);
          if (typeof t === "string") continue;
          if (typeof u !== "object" || !u.one || !u.other) mal.push(k);
        }
        expect(mal).toEqual([]);
      });

      it("3 · ninguna frase se queda en castellano por descuido", () => {
        const iguales: string[] = [];
        for (const [k, t] of ES) {
          const u = dic.get(k);
          if (u === undefined) continue;
          for (const [i, f] of formas(t).entries()) {
            const g = formas(u)[i];
            if (g !== f || !esFraseDeTresPalabras(f)) continue;
            const permitida = IGUALES_PERMITIDAS[k];
            if (
              permitida &&
              (permitida.idiomas.includes("*") || permitida.idiomas.includes(idioma))
            )
              continue;
            iguales.push(`${k}: «${f}»`);
          }
        }
        expect(iguales).toEqual([]);
      });

      it("ningún texto vacío (una clave sin traducir no puede ser «»)", () => {
        const vacios = [...dic].filter(([, t]) => formas(t).some((f) => f.trim() === ""));
        // El castellano tampoco tiene ninguno: si algún día lo tuviera, esto hay que revisarlo.
        expect([...ES].filter(([, t]) => formas(t).some((f) => f.trim() === ""))).toEqual([]);
        expect(vacios.map(([k]) => k)).toEqual([]);
      });
    });
  }

  it("la lista de excepciones no guarda claves que ya no existen", () => {
    expect(Object.keys(IGUALES_PERMITIDAS).filter((k) => !ES.has(k))).toEqual([]);
  });
});

describe("4 · la política de privacidad traducida lleva su nota", () => {
  it("cada idioma dice la nota en SU idioma (no la del castellano)", () => {
    expect(en.privacidad.notaTraduccion).toMatch(/courtesy/i);
    expect(en.privacidad.notaTraduccion).toMatch(/Spanish/);
    expect(de.privacidad.notaTraduccion).toMatch(/spanisch/i);
    expect(en.privacidad.notaTraduccion).not.toBe(es.privacidad.notaTraduccion);
    expect(de.privacidad.notaTraduccion).not.toBe(es.privacidad.notaTraduccion);
  });

  // Que la PÁGINA la pinte fuera del castellano (y no en castellano) lo fija el render real:
  // `tests/render/marcado-p5b2b-privacidad`.
});

describe("correcciones de Junior (29 nov) que dependen de la plantilla", () => {
  it("«{edad} or older»: la edad sale de la config, sin llaves y sin cifra escrita", () => {
    // Tipada como en la app: con la forma del CASTELLANO (`Textos`), donde esa frase no lleva parámetros.
    const t = crearT(en.registro as unknown as typeof es.registro, "en");
    expect(t("edadMinima")).toBe(`You must be ${EDAD_MIN_USO} or older to sign up.`);
    expect(en.registro.edadMinima).not.toMatch(/\d/);
    const ta = crearT(en.api as unknown as typeof es.api, "en");
    expect(ta("tienesQueSer")).toBe(`You must be ${EDAD_MIN_USO} or older to sign up.`);
  });

  it("la cuenta atrás en alemán, con el plural de verdad", () => {
    const t = crearT(de.cuentaAtras, "de");
    expect(t("diasHoras", { n: 1, horas: "04" })).toBe("1 Tag 04 Std.");
    expect(t("diasHoras", { n: 4, horas: "23" })).toBe("4 Tage 23 Std.");
    // Y el castellano, letra a letra lo de antes.
    expect(crearT(es.cuentaAtras, "es")("diasHoras", { n: 1, horas: "04" })).toBe("1 d 04 h");
  });
});

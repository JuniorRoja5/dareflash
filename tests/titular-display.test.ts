/**
 * EL TITULAR DE DISPLAY NUNCA PARTE UNA PALABRA (Fase 11 · PU2).
 *
 * En la P5c2 se añadió, para en/de, `hyphens: auto` y `overflow-wrap: anywhere` a los `h1` (por los
 * titulares de página de palabra larga a 320 px), y eso alcanzó al titular grande de la portada: a 1440
 * se leía «Chal- / lenge the world.» y «Gewin- / ne echte Preise.». Se fija aquí:
 *
 *  1. CSS: toda regla que PARTE palabras (`hyphens: auto` u `overflow-wrap: anywhere`) excluye el
 *     display (`:not(.df-titular-display)`), y `.df-titular-display` prohíbe partir (`hyphens: none`).
 *  2. Ningún elemento con `df-titular-display` lleva una utilidad que parta (`hyphens-auto`,
 *     `break-words`, `break-all`, `wrap-anywhere`…), y el `h1` del hero de la portada es display y fluido.
 *  3. Ninguna clave que pinta un titular de display lleva guion blando (`­`), en ningún idioma.
 *  4. Lo que mide la palabra más ancha se suma letra a letra con la tabla medida (`lib/titular`), y la
 *     tabla está ATADA a lo que se midió: la huella de cada fichero de Archivo y el peso y la anchura
 *     del titular. Si cambian, rojo: «vuelve a medir ANCHO_LETRA_EM».
 *
 * El diente que mira de verdad la pantalla es el RASTREO en el navegador (PU2): es/en/de a 320, 390,
 * 768, 1024, 1280 y 1440, ninguna palabra del titular partida ni fuera de su caja. Este test fija las
 * decisiones que lo hacen posible, para que nadie las deshaga sin enterarse.
 *
 * Para romperlo: quitar el `:not(.df-titular-display)` de la regla general (rojo 1); poner
 * `hyphens-auto` en el `h1` del hero (rojo 2); volver a escribir «Chal­lenge» (rojo 3); cambiar un
 * byte de una huella de `MEDIDA_DE_LA_TABLA`, o el peso del titular (rojo 4).
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { emDeLaPalabraMasAncha, emDePalabra, MEDIDA_DE_LA_TABLA } from "../src/lib/titular";
import { de } from "../src/textos/de";
import { en } from "../src/textos/en";
import { es } from "../src/textos/es";

const RAIZ = process.cwd();
const leer = (f: string) => readFileSync(path.join(RAIZ, f), "utf8");
const sinComentariosCss = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");

/** Las reglas de un CSS como pares selector → cuerpo (las de dentro de `@layer`/`@media` incluidas). */
function reglas(css: string): Array<{ selector: string; cuerpo: string }> {
  const out: Array<{ selector: string; cuerpo: string }> = [];
  for (const m of sinComentariosCss(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    out.push({ selector: m[1]!.trim(), cuerpo: m[2]! });
  }
  return out;
}

const PARTE = /hyphens:\s*auto|overflow-wrap:\s*anywhere|word-break:\s*break-all/;

describe("1 · en el CSS, lo que parte palabras no alcanza al display", () => {
  const todas = reglas(leer("src/app/globals.css"));

  it("hay reglas que parten palabras (si no, esto no mira nada)", () => {
    expect(todas.filter((r) => PARTE.test(r.cuerpo)).length).toBeGreaterThan(0);
  });

  it("toda regla que parte palabras excluye `.df-titular-display`", () => {
    const sinExcluir = todas
      .filter((r) => PARTE.test(r.cuerpo))
      .filter((r) => !r.selector.includes(":not(.df-titular-display)"))
      .map((r) => r.selector);
    expect(sinExcluir).toEqual([]);
  });

  it("y `.df-titular-display` prohíbe partir: sin guiones (tampoco blandos) ni corte en cualquier punto", () => {
    const display = todas.filter((r) => r.selector === ".df-titular-display");
    expect(display).toHaveLength(1);
    expect(display[0]!.cuerpo).toMatch(/hyphens:\s*none/);
    expect(display[0]!.cuerpo).toMatch(/overflow-wrap:\s*normal/);
    expect(display[0]!.cuerpo).not.toMatch(PARTE);
  });
});

/** Todos los .tsx de `src`. */
function tsx(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? tsx(p) : n.endsWith(".tsx") ? [p] : [];
  });
}

describe("2 · los titulares de display, en el código", () => {
  const conDisplay = tsx(path.join(RAIZ, "src")).flatMap((f) =>
    [...readFileSync(f, "utf8").matchAll(/className="([^"]*\bdf-titular-display\b[^"]*)"/g)].map(
      (m) => ({ f: path.relative(RAIZ, f).replaceAll("\\", "/"), clases: m[1]! }),
    ),
  );

  it("hay titulares de display (los del hero, Boost, VIP, puntos, referidos, destacados y el cierre)", () => {
    expect(conDisplay.length).toBeGreaterThanOrEqual(7);
  });

  it("ninguno lleva una utilidad que parta palabras", () => {
    const UTIL =
      /\b(hyphens-auto|hyphens-manual|break-words|break-all|wrap-anywhere|wrap-break-word)\b|\[(hyphens|overflow-wrap|word-break):/;
    expect(conDisplay.filter((d) => UTIL.test(d.clases))).toEqual([]);
  });

  it("el `h1` del hero de la portada es display y fluido, y su letra sale de su palabra más ancha", () => {
    const portada = leer("src/app/(app)/(shell)/inicio/page.tsx");
    const h1 = portada.slice(portada.indexOf("<h1"), portada.indexOf("</h1>"));
    expect(h1).toMatch(/className="df-titular-display df-hero-titular /);
    expect(h1).toMatch(/"--df-palabra-em": emDeLaPalabraMasAncha\(t\("h1"\)\)/);
    // Y el tamaño fijo de antes (`text-hero`, `text-6xl`…) ya no manda sobre el fluido.
    expect(h1).not.toMatch(/\btext-(hero|6xl|\[2\.6rem\])\b/);
  });
});

/** Las claves que pinta un titular de display (ver cada fichero marcado con `df-titular-display`). */
const CLAVES_DISPLAY = [
  ["inicio", "h1"],
  ["inicio", "cierreTitulo"],
  ["inicio", "cierrePortalTitulo"],
  ["destacados", "titular"],
  ["referidos", "titulo"],
  ["vip", "titulo"],
  ["boosts", "tusBoostsOculto"],
  ["puntos", "tusPuntosOculto"],
] as const;

describe("3 · ninguna clave de un titular de display lleva guion blando", () => {
  for (const [idioma, dic] of [
    ["es", es],
    ["en", en],
    ["de", de],
  ] as const) {
    it(idioma, () => {
      const con: string[] = [];
      for (const [espacio, clave] of CLAVES_DISPLAY) {
        const v = (dic as unknown as Record<string, Record<string, unknown>>)[espacio]?.[clave];
        expect(v, `${espacio}.${clave} no existe`).toBeDefined();
        if (JSON.stringify(v).includes("\\u00ad") || JSON.stringify(v).includes("­"))
          con.push(`${espacio}.${clave}`);
      }
      expect(con).toEqual([]);
    });
  }
});

describe("4 · lo que mide la palabra más ancha", () => {
  it("se suma letra a letra con la tabla medida (y da lo que mide el navegador)", () => {
    // Medido en Chrome con la fuente de display: «Gewinne» 5,62 em, «Challenge» 6,33, «verdad.» 4,73.
    expect(emDePalabra("Gewinne")).toBeCloseTo(5.62, 1);
    expect(emDePalabra("Challenge")).toBeCloseTo(6.33, 1);
    expect(emDePalabra("verdad.")).toBeCloseTo(4.73, 1);
  });

  it("del titular entero, la más ancha, con su margen; un guion blando no ocupa", () => {
    expect(emDeLaPalabraMasAncha("Challenge the world. Win for real.")).toBeGreaterThan(6.33);
    expect(emDeLaPalabraMasAncha("Chal­lenge")).toBe(emDeLaPalabraMasAncha("Challenge"));
    expect(emDeLaPalabraMasAncha("Fordere die Welt heraus. Gewinne echte Preise.")).toBeCloseTo(
      5.62 * 1.04,
      1,
    );
  });
});

describe("4 · la tabla de anchos está atada a la fuente y a los ajustes con que se midió", () => {
  const VUELVE =
    "vuelve a medir ANCHO_LETRA_EM (src/lib/titular.ts) y actualiza MEDIDA_DE_LA_TABLA";
  const FUENTES = path.join(RAIZ, "src/app/fuentes");

  it("los ficheros de Archivo son los que se midieron, byte a byte", () => {
    const reales = Object.fromEntries(
      readdirSync(FUENTES)
        .filter((n) => /^archivo-.*\.woff2$/.test(n))
        .map((n) => [
          n,
          createHash("sha256")
            .update(readFileSync(path.join(FUENTES, n)))
            .digest("hex"),
        ]),
    );
    expect(reales, VUELVE).toEqual(MEDIDA_DE_LA_TABLA.ficheros);
  });

  it("y el titular del hero se pinta con el peso y la anchura con que se midió", () => {
    const portada = leer("src/app/(app)/(shell)/inicio/page.tsx");
    const h1 = portada.slice(portada.indexOf("<h1"), portada.indexOf("</h1>"));
    const ajustes = /fontVariationSettings:\s*'"wght" (\d+), "wdth" (\d+)'/.exec(h1);
    expect(
      ajustes,
      "el h1 del hero ya no declara su peso y anchura así: revisa este test",
    ).not.toBeNull();
    expect({ wght: Number(ajustes![1]), wdth: Number(ajustes![2]) }, VUELVE).toEqual({
      wght: MEDIDA_DE_LA_TABLA.wght,
      wdth: MEDIDA_DE_LA_TABLA.wdth,
    });
    // Y sigue siendo la fuente de display (Archivo): con otra, la tabla no vale.
    expect(h1, VUELVE).toMatch(/fontFamily: "var\(--font-display\)"/);
    expect(leer("src/app/globals.css"), VUELVE).toMatch(/--font-display:\s*var\(--font-archivo\)/);
  });
});

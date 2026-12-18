/**
 * LOS VELOS DEL FEED (PQA-2, punto 9, hallazgo 34): lo blanco de encima del vídeo se lee, y el vídeo
 * del medio no se tapa.
 *
 * En móvil, el nombre, el reto y la columna de acciones van en BLANCO sobre el vídeo, en los dos temas.
 * El velo de abajo medía 224 px (`h-56`) y la columna arranca a 96 px (`bottom-24`) y sube más de 400:
 * Votar, Compartir y el sonido quedaban sobre el vídeo desnudo y en un vídeo claro no se veían. Se fija:
 *  - hay un velo DETRÁS DE LA COLUMNA (lateral, a toda la altura) y el de abajo cubre el texto;
 *  - son del token `--df-video-velo` (negro en los dos temas: el vídeo no sigue al tema) y solo de móvil;
 *  - NO TAPAN EL VÍDEO: el lateral es estrecho (≤ 8rem), ninguno pasa de 0.75 de opacidad, y todos
 *    se desvanecen a transparente hacia el centro;
 *  - no se comen los toques (`pointer-events-none`): la pausa del reproductor está debajo.
 *
 * Por texto y no por render porque lo que se fija son clases de Tailwind que jsdom no pinta: la
 * comprobación visual son las capturas de la PQA-2 (390, claro y oscuro).
 *
 * LA CAUSA DE FONDO (y el último caso): `@theme` limpia la paleta de Tailwind (`--color-*: initial`),
 * así que `text-white` y `from-black/75` NO EXISTEN: no generan CSS y nada avisa. Los velos del feed
 * nunca se pintaron y el «blanco» heredaba el color del tema. Ahora lo de encima del vídeo usa
 * `--df-video-texto` / `--df-video-velo`, y en `src/` no puede aparecer una utilidad con `white` o
 * `black`, que sería otra clase muerta.
 *
 * Para romperlo: quitar el velo `acciones`, volver el de abajo a `h-56`, o escribir `from-black/75`
 * (rojo).
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const SRC = readFileSync(
  path.resolve(__dirname, "../src/components/feed/feed-vertical.tsx"),
  "utf8",
);

function claseDelVelo(nombre: string): string {
  const m = SRC.match(new RegExp(`data-velo="${nombre}"\\s+className="([^"]+)"`));
  expect(m, `falta el velo «${nombre}»`).not.toBeNull();
  return m![1]!;
}

/** Tamaño de Tailwind (h-80, w-28…) en rem: cada unidad son 0.25 rem. */
const rem = (clase: string, prefijo: "h" | "w") => {
  const m = clase.match(new RegExp(`(?:^|\\s)${prefijo}-(\\d+)(?:\\s|$)`));
  expect(m, `sin ${prefijo}-N en «${clase}»`).not.toBeNull();
  return Number(m![1]) * 0.25;
};

const opacidades = (clase: string) =>
  [...clase.matchAll(/(?:from|via)-video-velo\/(\d+)/g)].map((m) => Number(m[1]) / 100);

describe("los velos del feed", () => {
  it.each(["arriba", "abajo", "acciones"])(
    "«%s»: negro, solo móvil, no come toques, se desvanece y no pasa de 0.75",
    (nombre) => {
      const c = claseDelVelo(nombre);
      expect(c).toContain("pointer-events-none");
      expect(c).toContain("lg:hidden");
      expect(c).toMatch(/from-video-velo\/\d+/);
      expect(c).toContain("to-transparent");
      expect(Math.max(...opacidades(c))).toBeLessThanOrEqual(0.75);
    },
  );

  it("el lateral va detrás de la columna, a toda la altura, y es estrecho", () => {
    const c = claseDelVelo("acciones");
    expect(c).toContain("inset-y-0");
    expect(c).toContain("right-0");
    expect(c).toContain("bg-gradient-to-l");
    expect(rem(c, "w")).toBeLessThanOrEqual(8);
    // La columna sigue a la derecha: si se moviera, el velo estaría en el lado equivocado.
    expect(SRC).toMatch(/className="absolute right-2 bottom-24 z-10 flex flex-col/);
  });

  it("el de abajo cubre el texto (que arranca a 6rem del borde) con margen", () => {
    expect(rem(claseDelVelo("abajo"), "h")).toBeGreaterThanOrEqual(18);
  });
});

function ficheros(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? ficheros(p) : /\.(tsx?|css)$/.test(n) ? [p] : [];
  });
}
/** Quita los comentarios (los de bloque, los de JSX y los de línea) para no contar una explicación. */
const sinComentarios = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

describe("lo de encima del vídeo, con tokens que existen", () => {
  it("ninguna utilidad de color usa `white` ni `black` (no existen: serían clases muertas)", () => {
    const muertas: string[] = [];
    const UTIL =
      /\b(?:text|bg|from|via|to|border|fill|stroke|ring|outline|decoration|accent|caret|divide|placeholder|shadow)-(?:white|black)\b/g;
    for (const p of ficheros(path.resolve(__dirname, "../src"))) {
      for (const m of sinComentarios(readFileSync(p, "utf8")).matchAll(UTIL)) {
        muertas.push(`${path.relative(process.cwd(), p)}: ${m[0]}`);
      }
    }
    expect(muertas).toEqual([]);
  });

  it("el texto y la columna del feed en móvil van en `video-texto`", () => {
    expect(SRC).toContain('claseNombre="text-base font-semibold text-video-texto"');
    expect(SRC).toMatch(/text-video-texto lg:text-text/);
  });
});

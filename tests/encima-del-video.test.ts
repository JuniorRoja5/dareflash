/**
 * LO DE ENCIMA DEL VÍDEO NO SIGUE AL TEMA, también fuera del feed (PQA-2, revisión del punto 9).
 *
 * El punto 9 arregló el feed: lo que va sobre el vídeo usa `--df-video-texto` / `--df-video-velo`,
 * blanco sobre negro en los dos temas. Pero la rejilla del perfil y la lista de un reto pintaban sus
 * chapas con `bg-void` y `text-text`, que SÍ cambian con el tema: en claro, texto oscuro sobre un velo
 * claro encima del vídeo. Se fija, en esas dos superficies:
 *  - toda capa posicionada sobre el póster (`absolute`) que lleva color, lo lleva de los tokens del
 *    vídeo, y ninguna usa un token del tema (`void`, `text`, `text-dim`, `line`, `raised`, `surface`);
 *  - y hay chapas de verdad con los dos tokens (si se borran todas, el primer punto pasaría vacío).
 *
 * El panel queda fuera a propósito: es oscuro siempre (`tema-ssr`).
 *
 * Para romperlo: devolver una chapa a `bg-void/70` o a `text-text` (rojo con fichero y clase).
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const SUPERFICIES = [
  "src/app/(app)/(shell)/perfil/celda-video.tsx",
  "src/app/(app)/(shell)/retos/[codigo]/participaciones-reto.tsx",
] as const;

const leer = (rel: string) =>
  readFileSync(path.resolve(__dirname, "..", rel), "utf8").replace(/\{?\/\*[\s\S]*?\*\/\}?/g, "");

/** Las clases de cada `className="…"` posicionado en absoluto (las capas sobre el póster). */
const capas = (codigo: string) =>
  [...codigo.matchAll(/className="([^"]+)"/g)]
    .map((m) => m[1]!)
    .filter((c) => /(?:^|\s)absolute(?:\s|$)/.test(c));

const TOKEN_DEL_TEMA =
  /(?:^|\s)(?:hover:)?(?:bg|text|border|from|via|to)-(?:void|text|text-dim|line|raised|surface)(?:\/\d+)?(?=\s|$)/;

describe("lo de encima del vídeo, en la rejilla del perfil y en la lista del reto", () => {
  it.each(SUPERFICIES)("%s: ninguna capa sobre el póster usa un token del tema", (rel) => {
    const malas = capas(leer(rel)).filter((c) => TOKEN_DEL_TEMA.test(c));
    expect(malas).toEqual([]);
  });

  it.each(SUPERFICIES)("%s: hay chapas con el velo y el texto del vídeo", (rel) => {
    const conLosDos = capas(leer(rel)).filter(
      (c) => /\bbg-video-velo\/\d+/.test(c) && /\btext-video-texto\b/.test(c),
    );
    expect(conLosDos.length).toBeGreaterThan(0);
  });
});

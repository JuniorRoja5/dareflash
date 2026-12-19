/**
 * NI COMISIONES NI PROVEEDOR DE PAGOS EN LO QUE LEE EL USUARIO (decisión del analista, 19 dic 2026).
 *
 * El monedero decía «Pagamos los premios en dólares por Wise… La comisión la pagamos nosotros» y una
 * sección «Comisiones» con un ejemplo de lo que llegaría. Es información que no le sirve a quien cobra,
 * y no sale en ninguna pantalla suya.
 *
 * Lo que se fija: ningún texto de los diccionarios (es, en, de: todo lo que ve una persona fuera del
 * panel, que no se traduce) nombra una comisión, una tarifa del banco ni a Wise. Los códigos de error
 * internos (`WISE_NO_DISPONIBLE`) no son texto y no cuentan; los comentarios tampoco.
 *
 * Para romperlo: volver a poner la frase de Wise, o «comisiones» en el título del desplegable (rojo con
 * su idioma y su clave).
 */
import { describe, expect, it } from "vitest";

import { de } from "../src/textos/de";
import { en } from "../src/textos/en";
import { es } from "../src/textos/es";

const PROHIBIDO =
  /\bwise\b|comisi[oó]n|comisiones|\bcommissions?\b|\bfees?\b|geb[üu]hr|\bprovisions?\b/i;

/** Todas las cadenas de un diccionario, con su ruta de claves. */
function cadenas(nodo: unknown, ruta: string[] = []): [string, string][] {
  if (typeof nodo === "string") return [[ruta.join("."), nodo]];
  if (nodo && typeof nodo === "object") {
    return Object.entries(nodo).flatMap(([k, v]) => cadenas(v, [...ruta, k]));
  }
  return [];
}

describe("ni comisiones ni Wise en los textos del usuario", () => {
  it.each([
    ["es", es],
    ["en", en],
    ["de", de],
  ] as const)("%s: ningún texto los nombra", (_, dic) => {
    const todas = cadenas(dic);
    expect(todas.length, "el censo no encontró textos").toBeGreaterThan(500);
    const fallos = todas.filter(([, v]) => PROHIBIDO.test(v)).map(([k, v]) => `${k}: ${v}`);
    expect(fallos).toEqual([]);
  });
});

/**
 * CADA ACCIÓN DE LA AUDITORÍA TIENE SU FRASE (PQA), en los tres idiomas.
 *
 * `/panel/auditoria` pinta cada fila de `AuditLog` en lenguaje humano con `auditoria.accion_<ACCION>`.
 * Una acción nueva en `VALORES_AUDIT_ACCION` (que es donde tiene que entrar cualquier escritor nuevo:
 * lo exige `catalogos-sin-check`) sin su frase saldría como «Acción sin descripción» — o no compilaría
 * (`etiquetas.ts` pide la clave tipada). Este test lo dice con el NOMBRE de la que falta, y también la
 * frase que sobra (una acción que se fue del catálogo y dejó su texto).
 *
 * Para romperlo: añadir un valor a `VALORES_AUDIT_ACCION` sin tocar el diccionario → rojo con su nombre.
 */
import { describe, expect, it } from "vitest";

import { VALORES_AUDIT_ACCION } from "@/config/constants";
import { de } from "@/textos/de";
import { en } from "@/textos/en";
import { es } from "@/textos/es";

const PREFIJO = "accion_";

function accionesConFrase(espacio: Record<string, unknown>): string[] {
  return Object.keys(espacio)
    .filter((k) => k.startsWith(PREFIJO))
    .map((k) => k.slice(PREFIJO.length))
    .sort();
}

describe("auditoría: una frase por acción del catálogo", () => {
  for (const [idioma, dicc] of [
    ["es", es],
    ["en", en],
    ["de", de],
  ] as const) {
    it(`${idioma}: ninguna acción sin frase y ninguna frase sin acción`, () => {
      const espacio = dicc.auditoria as Record<string, unknown>;
      const conFrase = accionesConFrase(espacio);
      const faltan = VALORES_AUDIT_ACCION.filter((a) => !conFrase.includes(a));
      const sobran = conFrase.filter(
        (a) => !(VALORES_AUDIT_ACCION as readonly string[]).includes(a),
      );
      expect(faltan, `acciones sin frase en ${idioma}`).toEqual([]);
      expect(sobran, `frases de acciones que ya no existen en ${idioma}`).toEqual([]);
      for (const a of VALORES_AUDIT_ACCION) {
        const frase = espacio[`${PREFIJO}${a}`];
        expect(typeof frase === "string" && frase.trim().length > 0, `${idioma}:${a}`).toBe(true);
      }
    });
  }

  it("la frase no es el código: nadie ha copiado el valor del catálogo como texto", () => {
    for (const a of VALORES_AUDIT_ACCION) {
      expect(String((es.auditoria as Record<string, unknown>)[`${PREFIJO}${a}`])).not.toContain(a);
    }
  });
});

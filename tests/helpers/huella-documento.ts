/**
 * UNA HUELLA DE DOCUMENTO PARA LOS TESTS (PDC): determinista por etiqueta (la misma etiqueta, la misma
 * huella: dos cuentas con «el mismo documento» comparten etiqueta) y con la forma de la de verdad (64
 * hexadecimales). Se calcula, no se escribe: ningún literal con forma de secreto en el repositorio.
 */
import { createHash } from "node:crypto";

export function huellasDe(etiqueta: string): readonly [string] {
  return [createHash("sha256").update(`documento-de-test:${etiqueta}`).digest("hex")];
}

/** Un documento que `canonicaDeDocumento` acepta, distinto por etiqueta. */
export function documentoDe(etiqueta: string) {
  return {
    pais: "ESP",
    tipo: "Identity Card",
    numero: `D${createHash("sha256").update(etiqueta).digest("hex").slice(0, 12).toUpperCase()}`,
  };
}

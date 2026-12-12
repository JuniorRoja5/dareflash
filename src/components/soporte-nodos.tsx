import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";

import { HUECO_SOPORTE, type CasoSoporte } from "@/lib/soporte";

import { TextoConSoporte } from "./soporte";

/**
 * EL HUECO `{soporte}` DENTRO DE UNA FRASE YA PINTADA (PBC): para cuando la frase que pide escribir llega
 * como PARÁMETRO de otra con formato —«{resaltado:{motivo}} El importe volvió…», donde `{motivo}` es la
 * frase del rechazo—. `tRico` pone los parámetros como texto, así que el hueco sale dentro de un nodo;
 * esto recorre lo pintado y cambia cada texto que lo lleva por `TextoConSoporte`. Lo demás, intacto.
 *
 * Sin directiva a propósito: es una función, no un componente, y la llaman servidor y cliente.
 */
export function enlazarSoporte(nodo: ReactNode, caso: CasoSoporte): ReactNode {
  if (typeof nodo === "string") {
    return nodo.includes(HUECO_SOPORTE) ? <TextoConSoporte texto={nodo} caso={caso} /> : nodo;
  }
  if (Array.isArray(nodo)) {
    return Children.map(nodo, (hijo) => enlazarSoporte(hijo, caso));
  }
  if (isValidElement<{ children?: ReactNode }>(nodo) && nodo.props.children !== undefined) {
    return cloneElement(
      nodo as ReactElement<{ children?: ReactNode }>,
      undefined,
      enlazarSoporte(nodo.props.children, caso),
    );
  }
  return nodo;
}

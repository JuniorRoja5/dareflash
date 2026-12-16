/**
 * LO QUE LE FALTA A UNA CUENTA DE ANTES DE WISE (PCI · paso 4), en la frase que lee el admin. Puro y sin
 * marca de cliente ni de servidor: lo pintan la lista (servidor) y «Ver datos para pagar» (cliente).
 * El panel no se traduce (va en castellano, como el resto de sus frases escritas aquí).
 */
import type { FaltaCobro } from "@/lib/datos-cobro";

/** Lo que le falta a una cuenta de antes de Wise, en la frase que lee el admin. */
const FALTA: Record<FaltaCobro, string> = {
  MONEDA: "la moneda en que la recibe",
  DIRECCION: "su dirección",
};

/** La frase de lo que falta, para la lista y para esta vista: «Faltan la moneda … y su dirección». */
export function fraseFalta(falta: readonly FaltaCobro[]): string {
  const partes = falta.map((f) => FALTA[f]);
  const unidas =
    partes.length > 1
      ? `${partes.slice(0, -1).join(", ")} y ${partes[partes.length - 1]}`
      : partes[0];
  return `${partes.length > 1 ? "Faltan" : "Falta"} ${unidas}: pídeselo a la persona antes de pagar. Su retirada conserva los datos con los que la pidió.`;
}

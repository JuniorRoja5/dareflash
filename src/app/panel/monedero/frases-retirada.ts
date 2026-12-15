import "server-only";

import { IDIOMA_PANEL } from "@/app/panel/formato-panel";
import { textosEnIdioma } from "@/textos/servidor";

import type { FrasesAccionesRetirada } from "./acciones-retirada";

/**
 * LAS FRASES DE LOS BOTONES DE UN COBRO (PQA-1), ya rellenas con su importe, para pasárselas al
 * componente de cliente (que no puede importar un diccionario). Salen de `panelRetiradas`, en el
 * idioma del panel. Su forma la declara el componente que las pinta.
 */
export function frasesAccionesRetirada(importe: string): FrasesAccionesRetirada {
  const t = textosEnIdioma("panelRetiradas", IDIOMA_PANEL);
  return {
    aceptar: t("aceptar"),
    marcarEnProceso: t("marcarEnProceso"),
    marcarPagada: t("marcarPagada"),
    rechazar: t("rechazar"),
    devolver: t("devolver"),
    confirmarPagada: t("confirmarPagada"),
    confirmarRechazo: t("confirmarRechazo"),
    confirmarDevolucion: t("confirmarDevolucion"),
    cancelar: t("cancelar"),
    preguntaPagada: t("preguntaPagada", { importe }),
    referenciaEtiqueta: t("referenciaEtiqueta"),
    referenciaAyuda: t("referenciaAyuda"),
    preguntaRechazo: t("preguntaRechazo", { importe }),
    preguntaDevolucion: t("preguntaDevolucion", { importe }),
  };
}

/** La etiqueta de la referencia de la transferencia en el detalle de un cobro pagado. */
export function etiquetaReferenciaPago(): string {
  return textosEnIdioma("panelRetiradas", IDIOMA_PANEL)("referenciaDetalle");
}

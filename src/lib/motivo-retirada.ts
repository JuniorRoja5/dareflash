/**
 * EL MOTIVO DE UNA RETIRADA POR MODERACIÓN (PQA-2) — puro, sin BD.
 *
 * Antes el motivo que se le decía a la persona se DEDUCÍA de las denuncias abiertas (el más repetido)
 * en el momento de retirar, y la retirada desde la lista del panel no llevaba ninguno. Ahora lo ELIGE
 * quien modera, en la confirmación: el más repetido solo RELLENA de inicio el desplegable. Este módulo
 * es la regla de esa sugerencia y la forma de la elección, una vez para las dos puertas (la cola de
 * moderación y la lista de participaciones del reto).
 */
import { NOTA_RETIRADA_MAX, type ReportReason, VALORES_REPORT_REASON } from "@/config/constants";

/**
 * EL MÁS REPETIDO entre unas denuncias, contadas por motivo. En un empate gana el primero del catálogo
 * (`VALORES_REPORT_REASON`): una regla fija, no el orden en que respondió la base de datos. `null` si
 * no hay ninguna.
 */
export function motivoMasRepetido(
  conteos: ReadonlyArray<{ motivo: string; n: number }>,
): ReportReason | null {
  let mejor: { motivo: ReportReason; n: number } | null = null;
  for (const m of VALORES_REPORT_REASON) {
    const n = conteos.filter((c) => c.motivo === m).reduce((t, c) => t + c.n, 0);
    if (n > 0 && (!mejor || n > mejor.n)) mejor = { motivo: m, n };
  }
  return mejor?.motivo ?? null;
}

/** Lo que eligió quien modera: un motivo del catálogo y, solo con «Otro», un texto opcional. */
export interface EleccionRetirada {
  motivo: ReportReason;
  nota: string | null;
}

/**
 * LA ELECCIÓN NORMALIZADA: el texto se recorta y se acota, y solo viaja con «Otro» (con un motivo del
 * catálogo ya hay frase traducida; un texto encima diría dos cosas). Vacío = sin texto.
 */
export function normalizarEleccion(motivo: ReportReason, nota: string | null | undefined) {
  const limpia = motivo === "OTRO" ? (nota ?? "").trim().slice(0, NOTA_RETIRADA_MAX) : "";
  return { motivo, nota: limpia === "" ? null : limpia } satisfies EleccionRetirada;
}

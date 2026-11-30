/**
 * UN CORREO, CON SU IDIOMA (Fase 11 · P7) — server-only.
 *
 * `enqueueEmail` solo acepta un `CorreoListo`, y un `CorreoListo` solo se hace de dos maneras:
 *  - `correoEn(idioma, mensaje)`: el correo a una PERSONA o a una EMPRESA, en el idioma GUARDADO del
 *    destinatario. El idioma es obligatorio: encolar uno sin él NO COMPILA. Quien no tiene idioma
 *    guardado recibe `IDIOMA_CORREO_SIN_ELEGIR`, que es una decisión con nombre, no un `"es"` suelto.
 *  - `correoAlEquipo(mensaje)`: el correo al EQUIPO (resumen diario, avisos al admin, trabajos
 *    fallidos…), SIEMPRE en castellano, porque el panel y el equipo trabajan en castellano. Un censo
 *    (`tests/correos-idioma`) limita dónde se usa.
 *
 * El texto se compone AL ENCOLAR, en el idioma que tenga el destinatario en ese momento (como hasta
 * ahora): el trabajo `SEND_EMAIL` lleva el mensaje ya escrito y no sabe nada de idiomas.
 */
import "server-only";

import { IDIOMA_DEL_EQUIPO, type Idioma } from "@/lib/formato";
import { idiomaParaGuardar } from "@/lib/idioma-preferencia";

import type { EmailMessage } from "./adapter";

/**
 * EL IDIOMA DE QUIEN NO HA ELEGIDO NINGUNO: castellano, como siempre. Por decisión (P7): sin idioma
 * guardado no se deduce nada del navegador ni de la IP.
 */
export const IDIOMA_CORREO_SIN_ELEGIR: Idioma = "es";

/**
 * EL IDIOMA DEL DESTINATARIO, desde lo que tiene GUARDADO (`User.idioma`, leído en la consulta que ya
 * cargaba su fila): validado contra el catálogo y, si no tiene, `IDIOMA_CORREO_SIN_ELEGIR`.
 */
export function idiomaDelDestinatario(guardado: string | null | undefined): Idioma {
  return idiomaParaGuardar(guardado) ?? IDIOMA_CORREO_SIN_ELEGIR;
}

const MARCA_CORREO = Symbol("correo-listo");

/** Un correo con su idioma decidido. Solo lo fabrican `correoEn` y `correoAlEquipo`. */
export interface CorreoListo {
  readonly [MARCA_CORREO]: true;
  readonly idioma: Idioma;
  readonly mensaje: EmailMessage;
}

/** Un correo a una persona o a una empresa, en SU idioma (el guardado, o `IDIOMA_CORREO_SIN_ELEGIR`). */
export function correoEn(idioma: Idioma, mensaje: EmailMessage): CorreoListo {
  return { [MARCA_CORREO]: true, idioma, mensaje };
}

/** Un correo al EQUIPO: siempre en el idioma del equipo (castellano). Ver el censo. */
export function correoAlEquipo(mensaje: EmailMessage): CorreoListo {
  return { [MARCA_CORREO]: true, idioma: IDIOMA_DEL_EQUIPO, mensaje };
}

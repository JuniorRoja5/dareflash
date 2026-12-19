import type { EstadoVerificacion } from "@/config/constants";
import type { FiltroVerificacionesPanel } from "@/server/services/verificaciones-panel";

/**
 * LO QUE SE LEE EN LA LISTA DE VERIFICACIONES (PV3b). El panel no se traduce: castellano.
 *
 * El estado en TEXTO HUMANO, nunca el valor crudo: `EN_REVISION` es un nombre de la base de datos, no
 * una palabra que tenga que leer nadie. El `Record` sobre el catálogo cerrado hace que un estado nuevo
 * sin su texto no compile.
 */
export const ETIQUETA_ESTADO_VERIFICACION: Record<EstadoVerificacion, string> = {
  CREADA: "Sin empezar",
  EN_CURSO: "En curso",
  EN_REVISION: "En revisión",
  REENVIADA: "Reenviada, en revisión",
  APROBADA: "Aprobada",
  RECHAZADA: "Rechazada",
  CADUCADA: "Caducada",
  ABANDONADA: "Abandonada",
  DOCUMENTO_CADUCADO: "Documento caducado",
};

/**
 * PQA-2 (hallazgo 27): si la sesión le gasta un intento a la persona, con la misma regla que su
 * pantalla. Una «En curso» que Didit reutilizará no cuenta todavía: si se dijera solo «En curso», el
 * panel y el «Te quedan 3 intentos» de la persona parecerían contradecirse.
 */
export function etiquetaIntento(cuenta: boolean): string {
  return cuenta ? "Cuenta como intento" : "No gasta intento";
}

export const ETIQUETA_ENTORNO_DIDIT: Record<string, string> = {
  live: "Real",
  sandbox: "Pruebas",
};

export const ETIQUETA_FILTRO_VERIFICACIONES: Record<FiltroVerificacionesPanel, string> = {
  REVISION: "En revisión",
  INCIDENCIAS: "Incidencias",
  TODAS: "Todas",
};

/** Un estado que no esté en el catálogo (no debería: la BD tiene un CHECK) se dice tal cual. */
export function etiquetaEstado(estado: string): string {
  return ETIQUETA_ESTADO_VERIFICACION[estado as EstadoVerificacion] ?? estado;
}

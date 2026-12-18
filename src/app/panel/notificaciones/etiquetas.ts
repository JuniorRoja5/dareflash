import type { TipoNotificacion } from "@/config/constants";

/**
 * Nombre HUMANO de cada tipo de notificación en el panel (filtro y tabla del inspector). `Record` sobre
 * la unión: un tipo nuevo sin su etiqueta no compila, en vez de salir en el panel como un código.
 */
export const ETIQUETA_TIPO: Record<TipoNotificacion, string> = {
  VIDEO_LISTO: "Vídeo publicado",
  VIDEO_FALLIDO: "Vídeo no publicado",
  VOTO_RECIBIDO: "Voto recibido",
  GANASTE_RETO: "Ganó un reto",
  TOP20: "Top 20 de un reto",
  SUBISTE_NIVEL: "Subió de nivel",
  ANUNCIO: "Anuncio",
  COMENTARIO: "Comentario recibido",
  CONTENIDO_AUTO_OCULTO: "Contenido ocultado por denuncias",
  TOQUE: "Toque de un VIP",
  VERIFICACION_REGISTRO: "Aviso de verificación al registrarse",
  IDENTIDAD_VERIFICADA: "Identidad verificada",
  IDENTIDAD_RECHAZADA: "Identidad no verificada",
  IDENTIDAD_NO_HABILITADA: "Identidad no habilitada (menor)",
  IDENTIDAD_DUPLICADA: "Identidad no habilitada (documento en otra cuenta)",
  DOCUMENTO_DUPLICADO: "Documento ya verificado en otra cuenta (al equipo)",
  TITULAR_APROBADO: "Titular bancario aprobado",
  TITULAR_RECHAZADO: "Titular bancario rechazado",
  IBAN_DESLIGADO: "Cuenta bancaria desligada",
  COBRO_RECHAZADO: "Cobro rechazado",
  COBRO_DEVUELTO: "Cobro devuelto",
  COBRO_PAGADO: "Cobro pagado",
  PARTICIPACION_RETIRADA: "Participación retirada por moderación",
  PARTICIPACION_RESTAURADA: "Participación restaurada por moderación",
};

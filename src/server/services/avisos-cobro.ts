import "server-only";

import type { Idioma } from "@/lib/formato";
import { importeConMoneda } from "@/lib/dinero";
import type { AvisoCobro } from "@/lib/notificaciones";
import { componerAviso } from "@/server/avisos-texto";
import { correoEn, type CorreoListo } from "@/server/email/correo";
import { enlaceCorreo, renderCorreoHtml, textosCorreo } from "@/server/email/plantilla";

const ASUNTO = {
  COBRO_RECHAZADO: "cobro_rechazadoAsunto",
  COBRO_DEVUELTO: "cobro_devueltoAsunto",
  COBRO_PAGADO: "cobro_pagadoAsunto",
} as const;

/**
 * EL CORREO DE UN COBRO RESUELTO (PQA-1), en el idioma de la persona. Puro.
 *
 * EL CUERPO ES LA FRASE DEL AVISO, compuesta por `componerAviso` en ese idioma: la campana y el correo
 * dicen exactamente lo mismo —importe, que volvió al monedero y el porqué—, sin una segunda redacción
 * que pueda separarse. Un `{soporte}` del motivo lo rellena el adaptador al enviar. Nada del destino:
 * ni el IBAN ni su pista.
 */
export function correoCobroResuelto(
  idioma: Idioma,
  destino: { email: string; appUrl: string },
  aviso: AvisoCobro,
): CorreoListo {
  const tCorreos = textosCorreo(idioma, "correos");
  const importe = importeConMoneda(aviso.datos.importeCents, idioma, aviso.datos.moneda);
  const asunto = tCorreos(ASUNTO[aviso.tipo], { importe });
  const cuerpo = componerAviso(aviso, idioma)?.texto ?? asunto;
  const cta = {
    texto: tCorreos("titular_cta"),
    href: enlaceCorreo(destino.appUrl, idioma, "/wallet"),
  };
  return correoEn(idioma, {
    to: destino.email,
    subject: asunto,
    text: [asunto, "", cuerpo, "", cta.href].join("\n"),
    html: renderCorreoHtml(
      { preheader: cuerpo, titulo: asunto, intro: cuerpo, cta, notas: [] },
      idioma,
    ),
  });
}

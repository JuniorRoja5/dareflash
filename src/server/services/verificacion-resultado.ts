/**
 * AVISAR DEL RESULTADO DE UNA VERIFICACIÓN DE IDENTIDAD (PV3) — server-only.
 *
 * Lo llama el job (`verificacion-sincronizar`) DENTRO de la transacción de la transición, así que el
 * aviso existe si y solo si la transición se confirmó:
 *  - APROBADA (y aplicada en `User`): aviso en la campana + correo.
 *  - RECHAZADA: aviso + correo (con intentos, «puedes intentarlo de nuevo»; sin ellos, la frase de la
 *    API de «sin intentos»).
 *  - MENOR: solo la campana, con la frase de `identidadNoHabilitada`.
 *  - DUPLICADA (PDC: el documento ya es de otra cuenta viva): solo la campana, con la frase de
 *    `documentoEnOtraCuenta` (y su `{soporte}`). Un correo diría lo mismo y no añade nada.
 *  - En revisión: nada; lo dice la pantalla.
 *
 * UNA VEZ POR FILA Y ESTADO: el aviso tiene su clave (`avisoResultadoIdentidad`: fila + tipo) en el
 * UNIQUE de `Notification`, y el correo su `idempotencyKey` (`verif-resultado:{fila}:{estado}`). Dos
 * sincronizaciones de la misma fila dejan un aviso y un correo.
 *
 * SIN DATOS PERSONALES: ni el nombre, ni el documento, ni el motivo, ni en el aviso ni en el asunto. Una
 * cuenta borrada no recibe nada. El correo, en el idioma GUARDADO de la persona (P7).
 */
import "server-only";

import type { Idioma } from "@/lib/formato";
import { avisoResultadoIdentidad } from "@/lib/notificaciones";
import type { Db } from "@/server/db/types";
import { correoEn, idiomaDelDestinatario, type CorreoListo } from "@/server/email/correo";
import { enlaceCorreo, renderCorreoHtml, textosCorreo } from "@/server/email/plantilla";
import { enqueueEmail } from "@/server/email/send";

import { emitirAviso } from "./notificaciones";

export type ResultadoIdentidad =
  | { tipo: "APROBADA" }
  | { tipo: "RECHAZADA"; conIntentos: boolean }
  | { tipo: "MENOR" }
  | { tipo: "DUPLICADA" };

/** La clave del correo del resultado: una vez por fila y estado. */
export const claveCorreoResultado = (verificacionId: string, estado: "APROBADA" | "RECHAZADA") =>
  `verif-resultado:${verificacionId}:${estado}`;

/**
 * Avisa a la dueña de la fila. Recibe el cliente de la TRANSACCIÓN de la transición. No hace nada si la
 * cuenta no existe o está borrada.
 */
export async function avisarResultadoIdentidad(
  tx: Db,
  entrada: {
    verificacionId: string;
    userId: string;
    resultado: ResultadoIdentidad;
    appUrl: string;
    ahora: Date;
  },
): Promise<void> {
  const u = await tx.user.findUnique({
    where: { id: entrada.userId },
    select: { email: true, idioma: true, deletedAt: true },
  });
  if (!u || u.deletedAt) return;

  const r = entrada.resultado;
  const tipoAviso =
    r.tipo === "APROBADA"
      ? "VERIFICADA"
      : r.tipo === "RECHAZADA"
        ? "RECHAZADA"
        : r.tipo === "DUPLICADA"
          ? "DUPLICADA"
          : "NO_HABILITADA";
  await emitirAviso(tx, entrada.userId, avisoResultadoIdentidad(entrada.verificacionId, tipoAviso));
  // Sin correo (una cuenta sin dirección), menor o documento en otra cuenta: solo la campana.
  if (r.tipo === "MENOR" || r.tipo === "DUPLICADA" || !u.email) return;

  const idioma = idiomaDelDestinatario(u.idioma);
  await enqueueEmail(
    tx,
    correoResultadoIdentidad(idioma, { email: u.email, appUrl: entrada.appUrl }, r),
    { idempotencyKey: claveCorreoResultado(entrada.verificacionId, r.tipo), runAt: entrada.ahora },
  );
}

/** EL CORREO DEL RESULTADO, en el idioma de la persona. Puro: sin BD. */
export function correoResultadoIdentidad(
  idioma: Idioma,
  destino: { email: string; appUrl: string },
  r: Exclude<ResultadoIdentidad, { tipo: "MENOR" } | { tipo: "DUPLICADA" }>,
): CorreoListo {
  const tAvisos = textosCorreo(idioma, "avisos");
  const tCorreos = textosCorreo(idioma, "correos");
  const titulo =
    r.tipo === "APROBADA" ? tAvisos("identidadVerificada") : tAvisos("identidadRechazada");
  const cuerpo =
    r.tipo === "APROBADA"
      ? tCorreos("identidad_aprobadaCuerpo")
      : r.conIntentos
        ? tCorreos("identidad_rechazadaCuerpo")
        : textosCorreo(idioma, "api")("limiteVerificaciones");
  // La acción: con la aprobada, a los retos; rechazada con intentos, a volver a intentarlo. Sin
  // intentos no hay nada que ofrecer: sin botón.
  const cta =
    r.tipo === "APROBADA"
      ? {
          texto: textosCorreo(idioma, "inicio")("explorarRetos"),
          href: enlaceCorreo(destino.appUrl, idioma, "/retos"),
        }
      : r.conIntentos
        ? {
            texto: textosCorreo(idioma, "verificacion")("verificarMiIdentidad"),
            href: enlaceCorreo(destino.appUrl, idioma, "/verificacion"),
          }
        : undefined;

  return correoEn(idioma, {
    to: destino.email,
    subject: titulo,
    text: [titulo, "", cuerpo, ...(cta ? ["", cta.href] : [])].join("\n"),
    html: renderCorreoHtml(
      { preheader: cuerpo, titulo, intro: cuerpo, ...(cta ? { cta } : {}), notas: [] },
      idioma,
    ),
  });
}

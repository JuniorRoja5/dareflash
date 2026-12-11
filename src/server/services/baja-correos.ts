/**
 * LOS DOS CORREOS DE BORRAR LA CUENTA (PBC), en el idioma de la persona.
 *
 *  - EL ENLACE: para quien no tiene contraseña (entró solo con Google) o no puede entrar (suspendida).
 *    Lleva a una página que enseña lo que se borra y NO consume nada al abrirse (los escáneres de
 *    correo abren los enlaces solos): se borra en el POST, con la palabra escrita.
 *  - LA CONFIRMACIÓN: a la dirección de ANTES, que es la única forma de avisar de un borrado que la
 *    persona no ha hecho. Se encola en la MISMA transacción que el borrado.
 */
import "server-only";

import { BAJA_CUENTA_TTL_MS } from "@/config/constants";
import type { PrismaClient } from "@/generated/prisma/client";
import type { Idioma } from "@/lib/formato";
import { createEmailToken, hashToken } from "@/server/auth/email-token";
import type { Db } from "@/server/db/types";
import { correoEn, type CorreoListo } from "@/server/email/correo";
import { enlaceCorreo, renderCorreoHtml, textosCorreo } from "@/server/email/plantilla";
import { enqueueEmail } from "@/server/email/send";

/** La página donde se confirma con el enlace (pública: una cuenta suspendida no tiene sesión). */
export const RUTA_CONFIRMAR_BAJA = "/borrar-cuenta/confirmar";

export function correoEnlaceBaja(
  appUrl: string,
  email: string,
  rawToken: string,
  idioma: Idioma,
): CorreoListo {
  const t = textosCorreo(idioma, "correos");
  const link = enlaceCorreo(appUrl, idioma, RUTA_CONFIRMAR_BAJA, { token: rawToken });
  return correoEn(idioma, {
    to: email,
    subject: t("bajaEnlace_asunto"),
    text: [
      t("bajaEnlace_hasPedido"),
      "",
      t("bajaEnlace_instruccion"),
      link,
      "",
      t("bajaEnlace_caduca"),
      "",
      t("bajaEnlace_noLoHasPedido"),
    ].join("\n"),
    html: renderCorreoHtml(
      {
        preheader: `${t("bajaEnlace_asunto")}. ${t("bajaEnlace_caduca")}`,
        titulo: t("bajaEnlace_titulo"),
        intro: `${t("bajaEnlace_hasPedido")} ${t("bajaEnlace_pulsa")}`,
        cta: { texto: t("bajaEnlace_cta"), href: link },
        notas: [t("bajaEnlace_caduca"), t("bajaEnlace_noLoHasPedido")],
      },
      idioma,
    ),
  });
}

/**
 * Crea (renovando: un enlace activo por dirección) el token ACCOUNT_DELETE y encola su correo. NO
 * decide si la cuenta existe ni si se puede borrar: eso es de la ruta, fuera del tiempo de respuesta.
 */
export async function enviarEnlaceBaja(
  db: PrismaClient,
  input: { email: string; appUrl: string; idioma: Idioma; ahora?: Date },
): Promise<void> {
  const { rawToken } = await createEmailToken(db, {
    identifier: input.email,
    purpose: "ACCOUNT_DELETE",
    ttlMs: BAJA_CUENTA_TTL_MS,
    now: input.ahora,
  });
  await enqueueEmail(db, correoEnlaceBaja(input.appUrl, input.email, rawToken, input.idioma), {
    runAt: input.ahora,
    idempotencyKey: `email:baja-enlace:${hashToken(rawToken)}`,
  });
}

export function correoBajaHecha(email: string, idioma: Idioma): CorreoListo {
  const t = textosCorreo(idioma, "correos");
  const notas = [t("bajaHecha_conservamos"), t("bajaHecha_volver"), t("bajaHecha_noHasSido")];
  return correoEn(idioma, {
    to: email,
    subject: t("bajaHecha_asunto"),
    text: [t("bajaHecha_intro"), "", ...notas].join("\n"),
    html: renderCorreoHtml(
      {
        preheader: t("bajaHecha_intro"),
        titulo: t("bajaHecha_titulo"),
        intro: t("bajaHecha_intro"),
        notas,
      },
      idioma,
    ),
  });
}

/** Encola la confirmación. Una por cuenta: la clave es el id (la dirección ya no está en la fila). */
export function encolarBajaHecha(
  tx: Db,
  input: { userId: string; email: string; idioma: Idioma; ahora: Date },
): Promise<void> {
  return enqueueEmail(tx, correoBajaHecha(input.email, input.idioma), {
    runAt: input.ahora,
    idempotencyKey: `email:baja-hecha:${input.userId}`,
  });
}

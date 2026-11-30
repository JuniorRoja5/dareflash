/**
 * Verificacion de email — CONTROL DE SEGURIDAD, no tramite. Sin OAuth, es la unica barrera contra
 * el registro masivo de cuentas falsas.
 *
 * El MECANISMO del token (un solo uso, hash SHA-256 en BD, caducidad, un token activo por
 * proposito, `purpose` dentro del WHERE) vive en `@/server/auth/email-token` y se COMPARTE con el
 * desbloqueo de cuenta — no se duplica. Aqui esta solo lo PROPIO de la verificacion: el TTL, el
 * efecto (marcar `emailVerified`) y el correo.
 *
 * SIN ENUMERACION / TIMING y el anti-prefetch (GET -> pagina -> POST del boton) se aplican en el
 * ENDPOINT/pagina, no aqui. Nunca se loguea el token.
 */
import "server-only";

import { EMAIL_VERIFICATION_TTL_MS } from "@/config/constants";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  consumeEmailToken,
  createEmailToken,
  hashToken,
  type CreatedToken,
} from "@/server/auth/email-token";
import type { Idioma } from "@/lib/formato";
import { correoEn, type CorreoListo } from "@/server/email/correo";
import { enlaceCorreo, renderCorreoHtml, textosCorreo } from "@/server/email/plantilla";
import { enqueueEmail } from "@/server/email/send";

export type CreatedVerification = CreatedToken;

/** Crea (renovando) el token de verificacion de una direccion. Devuelve el token en claro para el
 *  enlace del correo. */
export function createEmailVerification(
  db: PrismaClient,
  input: { email: string; now?: Date },
): Promise<CreatedVerification> {
  return createEmailToken(db, {
    identifier: input.email,
    purpose: "EMAIL_VERIFY",
    ttlMs: EMAIL_VERIFICATION_TTL_MS,
    now: input.now,
  });
}

export type ConfirmResult =
  { verified: true; email: string } | { verified: false; reason: "INVALID" | "EXPIRED" };

/** Confirma el token de verificacion (POST del boton de la pagina `/verify`). Un solo uso; al
 *  acertar marca la cuenta de esa direccion como verificada. */
export async function confirmEmailVerification(
  db: PrismaClient,
  input: { rawToken: string; now?: Date },
): Promise<ConfirmResult> {
  const now = input.now ?? new Date();
  const r = await consumeEmailToken(db, {
    rawToken: input.rawToken,
    purpose: "EMAIL_VERIFY",
    now,
  });
  if (!r.ok) return { verified: false, reason: r.reason };

  // Marcar verificada la cuenta de esa direccion (email es unico).
  await db.user.updateMany({ where: { email: r.identifier }, data: { emailVerified: now } });

  // EL PREMIO DE REFERIDO SE PAGA AQUI, y no al registrarse: verificar es la barrera antifraude que
  // impide fabricar puntos con direcciones desechables (ver `services/referidos`). Va DESPUES de
  // marcar la verificacion —el premio depende de que conste— y no puede tumbarla: si falla, se anota
  // y la cuenta queda verificada igual. Es idempotente, asi que reverificar no paga dos veces.
  const cuenta = await db.user.findFirst({
    where: { email: r.identifier },
    select: { id: true },
  });
  if (cuenta) {
    const { premiarReferidoSinFallar } = await import("./referidos");
    await premiarReferidoSinFallar(db, cuenta.id);
  }

  return { verified: true, email: r.identifier };
}

/**
 * Construye el correo de verificacion, en el idioma del destinatario (P7). El enlace se arma desde
 * `appUrl` (env.APP_URL), nunca fijo, con el prefijo de su idioma (en castellano, sin prefijo), y lleva
 * a la pagina de confirmacion (no verifica en el GET).
 */
export function buildVerificationEmail(
  appUrl: string,
  email: string,
  rawToken: string,
  idioma: Idioma,
): CorreoListo {
  const t = textosCorreo(idioma, "correos");
  const link = enlaceCorreo(appUrl, idioma, "/verify", { token: rawToken });
  return correoEn(idioma, {
    to: email,
    subject: t("verificacion_asunto"),
    text: [
      t("verificacion_bienvenida"),
      "",
      t("verificacion_instruccion"),
      link,
      "",
      `${t("verificacion_noRegistrado")} ${t("verificacion_caduca")}`,
    ].join("\n"),
    html: renderCorreoHtml(
      {
        preheader: t("verificacion_preheader"),
        titulo: t("verificacion_titulo"),
        intro: `${t("verificacion_bienvenida")} ${t("verificacion_confirma")}`,
        cta: { texto: t("verificacion_cta"), href: link },
        notas: [t("verificacion_noRegistrado"), t("verificacion_caduca")],
      },
      idioma,
    ),
  });
}

/** Crea el token y ENCOLA el correo de verificacion. Lo usan registro y reenvio. */
export async function requestEmailVerification(
  db: PrismaClient,
  input: {
    email: string;
    appUrl: string;
    /** El idioma del correo (P7): el guardado de la cuenta, o el de la página, o el de siempre. */
    idioma: Idioma;
    now?: Date;
  },
): Promise<void> {
  const { rawToken } = await createEmailVerification(db, { email: input.email, now: input.now });
  const message = buildVerificationEmail(input.appUrl, input.email, rawToken, input.idioma);
  // Idempotencia determinista atada al token: un doble encolado del MISMO correo no crea dos jobs.
  // Un reenvio genera un token nuevo -> clave nueva -> job nuevo (correcto: SI reenvia).
  const idempotencyKey = `email:verify:${hashToken(rawToken)}`;
  await enqueueEmail(db, message, { runAt: input.now, idempotencyKey });
}

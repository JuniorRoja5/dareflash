/**
 * DESBLOQUEO de cuenta por correo (Opcion 3 del hallazgo 1). Cuando el cubo de cuenta frena un
 * login, se envia al DUEÑO un enlace de un solo uso que resetea SOLO ese cubo. El atacante no tiene
 * el buzon de la victima, asi que no puede usar la salida; y el ataque se convierte en un aviso.
 *
 * El token reutiliza el mecanismo generico (`email-token`, purpose LOGIN_UNLOCK). El RESET del cubo
 * (login:acct, nunca login:ip) lo hace el endpoint `/api/auth/unlock` al consumir el token.
 */
import "server-only";

import { LOGIN_UNLOCK_TTL_MS, RATE_LIMITS } from "@/config/constants";
import type { PrismaClient } from "@/generated/prisma/client";
import { createEmailToken, hashToken } from "@/server/auth/email-token";
import type { Idioma } from "@/lib/formato";
import { correoEn, idiomaDelDestinatario, type CorreoListo } from "@/server/email/correo";
import { enlaceCorreo, renderCorreoHtml, textosCorreo } from "@/server/email/plantilla";
import { enqueueEmail } from "@/server/email/send";
import { rateLimit } from "@/server/security/rate-limit";

/*
 * LA VENTANA DE ~40 MIN, CERRADA (mantenimiento · Pieza C).
 *
 * Era esto: el enlace caduca en 2 h (LOGIN_UNLOCK_TTL_MS) y la cadencia es 1 correo/hora, asi que
 * SIEMPRE habia un enlace valido esperando... hasta que el usuario lo USABA, porque el token es de
 * un solo uso. El dueño se desbloqueaba a las 10:05 (gastando el enlace), el atacante re-bloqueaba
 * a las 10:20 y no habia correo nuevo hasta las 11:00: ~40 min sin salida.
 *
 * EL ARREGLO NO FUE HACER EL TOKEN REUTILIZABLE —eso obligaba a romper el "un solo uso" del
 * servicio generico de tokens, que protege otras cosas—, sino RESETEAR EL CUBO `unlock:acct` al
 * consumir el desbloqueo (ver `/api/auth/unlock`). Asi el siguiente bloqueo manda un correo nuevo
 * en el acto y la salida nunca se cierra.
 *
 * Y NO ABRE UN BOMBARDEO: cada reseteo cuesta una accion del DUEÑO (abrir su correo y pulsar), asi
 * que el atacante no puede provocar mas de un correo por cada desbloqueo legitimo. El tope por IP
 * (`unlock:ip`) sigue siendo el que frena el barrido hacia muchas cuentas.
 */

/**
 * Construye el correo de desbloqueo. Es una NOTIFICACION DE SEGURIDAD: texto llano y SIN NINGUN
 * detalle del intento (ni IP, ni numero de intentos, ni hora exacta, ni ubicacion). Al dueño no le
 * sirven y le asustan; y a un atacante que provoque el correo hacia si mismo le confirmarian
 * informacion. Solo: demasiados intentos, cuenta frenada, enlace para reactivar, y "si no fuiste
 * tu, cambia la contrasena".
 */
export function buildUnlockEmail(
  appUrl: string,
  email: string,
  rawToken: string,
  idioma: Idioma,
): CorreoListo {
  const t = textosCorreo(idioma, "correos");
  const link = enlaceCorreo(appUrl, idioma, "/unlock", { token: rawToken });
  return correoEn(idioma, {
    to: email,
    subject: t("desbloqueo_asunto"),
    // Una frase por línea (P7): antes dos frases iban partidas a mano en dos líneas del texto plano;
    // una frase es UNA clave, y al traducir el corte no caería en el mismo sitio.
    text: [
      t("desbloqueo_intentos"),
      "",
      t("desbloqueo_instruccion"),
      link,
      "",
      t("desbloqueo_caduca"),
      "",
      t("desbloqueo_noHasSido"),
    ].join("\n"),
    html: renderCorreoHtml(
      {
        preheader: t("desbloqueo_preheader"),
        titulo: t("desbloqueo_titulo"),
        intro: t("desbloqueo_intentos"),
        cta: { texto: t("desbloqueo_cta"), href: link },
        notas: [t("desbloqueo_caduca"), t("desbloqueo_noHasSido")],
      },
      idioma,
    ),
  });
}

/**
 * Considera enviar el correo de desbloqueo cuando una cuenta queda frenada. UN correo por VENTANA
 * de bloqueo por cuenta (cubo `unlock:acct` 1/hora) + tope por IP (anti-spray hacia muchas cuentas).
 * Los cubos se consumen SIEMPRE (exista o no la cuenta): uniformidad. El correo solo se manda si la
 * cuenta EXISTE, pero la respuesta al atacante ya fue el 429 uniforme — esto corre APARTE.
 *
 * IMPORTANTE: se llama FUERA del hueco del semaforo y SIN await (best-effort). Meter estas
 * escrituras en el camino de rechazo del login (dentro del hueco) llenaria los 4 huecos de
 * peticiones RECHAZADAS escribiendo en BD bajo ataque y romperia la garantia de 2a (el rechazo
 * suelta el hueco 50-100x mas rapido PORQUE no escribe).
 *
 * NOTA (anotada a proposito, no es un fallo): un usuario SIN VERIFICAR tambien puede quedar frenado
 * (el rate-limit dispara antes que la comprobacion de verificacion en login) y recibira este correo
 * aunque, desbloqueado o no, no podria entrar hasta verificar. Es raro e inofensivo.
 */
export async function requestAccountUnlockEmail(
  db: PrismaClient,
  input: { email: string; appUrl: string; unlockAcctKey: string; unlockIpKey: string; now?: Date },
): Promise<void> {
  const perIp = await rateLimit(db, { key: input.unlockIpKey, ...RATE_LIMITS.UNLOCK_EMAIL_PER_IP });
  const perAcct = await rateLimit(db, {
    key: input.unlockAcctKey,
    ...RATE_LIMITS.UNLOCK_EMAIL_PER_ACCOUNT,
  });
  if (!perIp.allowed || !perAcct.allowed) return; // ya se mando uno esta ventana / anti-spray

  // El idioma de la cuenta BLOQUEADA (P7), en la MISMA consulta que ya comprobaba que existe.
  const user = await db.user.findUnique({
    where: { email: input.email },
    select: { id: true, idioma: true },
  });
  if (!user) return; // no existe -> no se manda (sin enumeracion; la respuesta ya fue 429 uniforme)

  const { rawToken } = await createEmailToken(db, {
    identifier: input.email,
    purpose: "LOGIN_UNLOCK",
    ttlMs: LOGIN_UNLOCK_TTL_MS,
    now: input.now,
  });
  const idioma = idiomaDelDestinatario(user.idioma);
  const message = buildUnlockEmail(input.appUrl, input.email, rawToken, idioma);
  const idempotencyKey = `email:unlock:${hashToken(rawToken)}`;
  await enqueueEmail(db, message, { runAt: input.now, idempotencyKey });
}

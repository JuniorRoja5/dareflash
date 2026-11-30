/**
 * Encolado de email. `enqueueEmail` NO envia: crea un job `SEND_EMAIL`. Asi un SMTP lento o
 * caido nunca tumba la peticion (p.ej. un registro): el usuario recibe respuesta inmediata y
 * el correo sale despues, por el worker (ver src/server/jobs/). El ENVIO (adapter.send) y el
 * borrado del payload al terminar viven en el runner/registro, no aqui.
 */
import "server-only";

import { Prisma } from "@/generated/prisma/client";
import type { Db } from "@/server/db/types";

import type { CorreoListo } from "./correo";

const SEND_EMAIL = "SEND_EMAIL";

export interface EnqueueEmailOptions {
  /** Clave de idempotencia DETERMINISTA: un doble encolado del mismo correo no crea dos jobs. */
  idempotencyKey?: string;
  /** Cuando enviarlo (UTC). Por defecto, ya. */
  runAt?: Date;
}

/**
 * Encola un correo. No envia. Un `idempotencyKey` repetido es un no-op silencioso (no duplica). Solo
 * acepta un `CorreoListo` (P7): el de una persona lleva SU idioma (`correoEn`), el del equipo va en
 * castellano (`correoAlEquipo`).
 *
 * ACEPTA UN CLIENTE DE TRANSACCION (`Db`), no solo el `PrismaClient`. Es lo que permite encolar el
 * aviso EN LA MISMA TRANSACCION que el hecho que lo provoca (p.ej. el registro de una empresa y el
 * aviso al admin). Fuera de la transaccion hay dos huecos reales: el hecho sin aviso —alguien
 * esperando que nadie sabe que existe— y el aviso sin hecho, si la transaccion revierte despues.
 */
export async function enqueueEmail(
  db: Db,
  correo: CorreoListo,
  options: EnqueueEmailOptions = {},
): Promise<void> {
  // El trabajo lleva SOLO el mensaje ya escrito (P7): el idioma se decidió al componerlo, y el envío no
  // sabe nada de idiomas. Un `EmailMessage` suelto no compila: ver `email/correo`.
  const message = correo.mensaje;
  try {
    await db.job.create({
      data: {
        type: SEND_EMAIL,
        payload: message as unknown as Prisma.InputJsonValue,
        runAt: options.runAt ?? new Date(),
        ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
      },
    });
  } catch (e) {
    // P2002 en idempotencyKey (unico): ya hay un job para este correo -> no-op, no duplicar.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return;
    throw e;
  }
}

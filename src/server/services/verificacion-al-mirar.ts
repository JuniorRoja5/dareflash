/**
 * SINCRONIZAR AL MIRAR (PQA-2, hallazgo 27) — server-only.
 *
 * El fallo: una sesión empezada seguía «En curso» en el panel mucho después de que la persona la
 * dejara (o la terminara sin que llegase el aviso de Didit). El webhook ignora «Not Started» e «In
 * Progress», y el barrido de reconciliación solo coge las sesiones sin resultado de más de 30 min: entre
 * medias, nadie le preguntaba a Didit.
 *
 * Ahora, quien MIRA su verificación (/verificacion, y `GET /api/verificacion/estado`, que es lo que
 * sondea la vuelta) con su última sesión sin resultado ENCOLA en el acto la sincronización de esa
 * sesión: el mismo job, con la misma idempotencia, que el barrido. La llamada a Didit la sigue haciendo
 * el job, nunca la página (una página no espera a Didit, y un fallo suyo se reintenta con backoff).
 *
 *  - Solo la ÚLTIMA sesión de la persona, y solo si es CREADA o EN_CURSO, sin purgar y de este entorno
 *    (con otras claves no se puede leer).
 *  - Como mucho una cada `VERIFICACION_SINCRONIZAR_AL_MIRAR_CADA_MS` por sesión: ni si se acaba de
 *    sincronizar (`sincronizadaEn`), ni dos veces en el mismo tramo (la clave lo lleva).
 *
 * Devuelve si encoló, para los tests.
 */
import "server-only";

import {
  type EntornoDidit,
  type EstadoVerificacion,
  VERIFICACION_SINCRONIZAR_AL_MIRAR_CADA_MS,
} from "@/config/constants";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";

import { TIPO_JOB_VERIFICACION } from "./verificacion-webhook";

const SIN_RESULTADO: ReadonlySet<string> = new Set<EstadoVerificacion>(["CREADA", "EN_CURSO"]);

export async function sincronizarAlMirar(
  db: PrismaClient,
  entrada: { userId: string; entorno: EntornoDidit; ahora: Date },
): Promise<boolean> {
  const t = entrada.ahora.getTime();
  const ultima = await db.verificacionIdentidad.findFirst({
    where: { userId: entrada.userId },
    orderBy: [{ creadaEn: "desc" }, { id: "desc" }],
    select: { id: true, estado: true, entorno: true, purgadaEn: true, sincronizadaEn: true },
  });
  if (!ultima || !SIN_RESULTADO.has(ultima.estado)) return false;
  if (ultima.purgadaEn || ultima.entorno !== entrada.entorno) return false;
  if (
    ultima.sincronizadaEn &&
    ultima.sincronizadaEn.getTime() > t - VERIFICACION_SINCRONIZAR_AL_MIRAR_CADA_MS
  ) {
    return false;
  }
  const tramo = Math.floor(t / VERIFICACION_SINCRONIZAR_AL_MIRAR_CADA_MS);
  try {
    await db.job.create({
      data: {
        type: TIPO_JOB_VERIFICACION,
        payload: { verificacionId: ultima.id },
        runAt: entrada.ahora,
        idempotencyKey: `verif-mirar:${ultima.id}:${tramo}`,
      },
    });
    return true;
  } catch (e) {
    // Otra petición del mismo tramo ya la encoló (la vuelta sondea cada pocos segundos).
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return false;
    throw e;
  }
}

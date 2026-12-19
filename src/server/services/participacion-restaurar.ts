/**
 * RESTAURAR una participación retirada por moderación (PQA-2). Es el inverso de VERDAD de
 * `retirarParticipacion`: la participación vuelve al reto tal como estaba, con sus votos, y esos votos
 * vuelven a contar.
 *
 * ┌─ POR QUÉ ES POSIBLE ───────────────────────────────────────────────────────────────────────────┐
 * │ Retirar OCULTA, no destruye: deja `voteCount` y las filas de `Vote` intactas y conserva el      │
 * │ objeto en Bunny. Mientras está retirada sus votos no cuentan porque todas las listas y el      │
 * │ cierre filtran por PUBLISHED, no porque se hayan borrado. Devolver los dos estados a PUBLISHED │
 * │ basta para que vuelvan a contar. `desbloquearParticipacion`, en cambio, BORRA la fila y sus    │
 * │ votos: después ya no hay nada que restaurar.                                                   │
 * └────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * Cuándo NO se puede (cada caso, un rechazo con su motivo):
 *  · el reto ya cerró o tiene ganadores: devolver una participación cambiaría un resultado que ya se
 *    calculó (`RETO_CERRADO`). Se mira DENTRO de la transacción, con la fila bloqueada;
 *  · no la retiró moderación (la quitó su autor: no hay decisión que deshacer) — `NO_MODERACION`;
 *  · la cuenta del autor se borró o está suspendida: no se vuelve a publicar a quien no puede estar
 *    (`AUTOR_NO_DISPONIBLE`);
 *  · el vídeo ya no está listo en Bunny, o nunca llegó a publicarse: se publicaría un vídeo que no se
 *    puede ver (`VIDEO_NO_DISPONIBLE`);
 *  · ya no existe (se desbloqueó, que la borra) — `NO_EXISTE`;
 *  · el vídeo sigue ESCONDIDO POR DENUNCIAS (`ocultoAutoEn`): volvería a PUBLISHED, se le diría a su
 *    autor que vuelve al reto, y `VIDEO_VISIBLE` lo seguiría dejando fuera (`OCULTO_POR_DENUNCIAS`).
 *    Desde la revisión de la PQA-2 retirar desde el panel ya levanta el auto-oculto; esto cubre las
 *    filas de antes. NO se levanta aquí: levantar un auto-oculto es solo cosa de la cola.
 *
 * IDEMPOTENTE ante el doble clic: la fila se bloquea con `FOR UPDATE` y el cambio es un `UPDATE`
 * condicionado a seguir retirada; el segundo clic encuentra la participación ya visible y devuelve
 * `sin_cambios`, sin segunda traza ni segundo aviso.
 */
import "server-only";

import type { PrismaClient } from "@/generated/prisma/client";
import { avisoParticipacionRestaurada } from "@/lib/notificaciones";
import { retoEstaAbierto } from "@/lib/reto-ventana";

import { BunnyNotFoundError, type ClienteBunny, type ConfigBunny } from "./bunny";
import { emitirAviso } from "./notificaciones";
import { conReintentos } from "./publicidad-cerrojos";

/**
 * Qué dice Bunny del vídeo. La consulta es de RED y va FUERA de la transacción (una transacción no
 * espera a internet con una fila bloqueada); se inyecta para poder probar sin Bunny. `listo` = existe
 * y terminó de codificar; `no-existe` = 404; `no-listo` = existe pero no se puede reproducir.
 */
export type SondeoVideo = (bunnyVideoId: string) => Promise<"listo" | "no-existe" | "no-listo">;

/**
 * El sondeo de verdad, contra la API de Bunny. Estado 4 = codificado (el mismo umbral con el que se
 * publicó, ver `decidirTransicion`). Un 404 es `no-existe`; un fallo de RED no se disfraza de nada:
 * LANZA, y la ruta dice «inténtalo de nuevo» en vez de rechazar por un vídeo que quizá sigue ahí.
 */
export function sondeoBunny(cliente: ClienteBunny, config: ConfigBunny): SondeoVideo {
  return async (bunnyVideoId) => {
    try {
      const info = await cliente.getVideo({
        libraryId: config.libraryId,
        apiKey: config.apiKey,
        videoId: bunnyVideoId,
      });
      return info.status === 4 ? "listo" : "no-listo";
    } catch (e) {
      if (e instanceof BunnyNotFoundError) return "no-existe";
      throw e;
    }
  };
}

export type MotivoNoRestaurar =
  | "NO_EXISTE"
  | "NO_MODERACION"
  | "RETO_CERRADO"
  | "AUTOR_NO_DISPONIBLE"
  | "VIDEO_NO_DISPONIBLE"
  | "OCULTO_POR_DENUNCIAS";

export type ResultadoRestaurar =
  | { estado: "restaurada" }
  /** Ya estaba visible: el segundo clic de un doble clic. No escribe nada. */
  | { estado: "sin_cambios" }
  | { estado: "rechazado"; motivo: MotivoNoRestaurar };

export async function restaurarParticipacion(
  db: PrismaClient,
  submissionId: string,
  actorId: string,
  sondear: SondeoVideo,
  ahora: Date = new Date(),
): Promise<ResultadoRestaurar> {
  // Lectura previa SOLO para saber qué vídeo preguntar a Bunny. Nada de lo que se decide sale de aquí:
  // la transacción lo vuelve a leer todo con la fila bloqueada.
  const previa = await db.submission.findUnique({
    where: { id: submissionId },
    select: { retiradaMotivo: true, video: { select: { bunnyVideoId: true } } },
  });
  if (!previa) return { estado: "rechazado", motivo: "NO_EXISTE" };
  // Sin retirada de moderación no hay nada que preguntar: la transacción dirá qué es.
  const sondeo =
    previa.retiradaMotivo === "MODERACION" ? await sondear(previa.video.bunnyVideoId) : null;

  return conReintentos(() =>
    db.$transaction(async (tx) => {
      // PRIMERA sentencia: el cerrojo. La instantánea de la transacción se toma después de esperarlo,
      // así que lo que se lee a continuación es lo que dejó el clic anterior, no lo de antes.
      await tx.$queryRaw`SELECT \`id\` FROM \`Submission\` WHERE \`id\` = ${submissionId} FOR UPDATE`;
      const sub = await tx.submission.findUnique({
        where: { id: submissionId },
        select: {
          status: true,
          retiradaMotivo: true,
          videoId: true,
          userId: true,
          video: { select: { durationSec: true, ocultoAutoEn: true } },
          user: { select: { deletedAt: true, bannedAt: true } },
          challenge: {
            select: {
              id: true,
              status: true,
              startsAt: true,
              deadline: true,
              closedAt: true,
              title: true,
              publicCode: true,
              slug: true,
            },
          },
        },
      });
      if (!sub) return { estado: "rechazado", motivo: "NO_EXISTE" } as const;
      if (sub.status === "PUBLISHED" && sub.retiradaMotivo === null) {
        return { estado: "sin_cambios" } as const;
      }
      if (sub.retiradaMotivo !== "MODERACION") {
        return { estado: "rechazado", motivo: "NO_MODERACION" } as const;
      }
      const reto = sub.challenge;
      const conResultado =
        (await tx.challengeResult.count({ where: { challengeId: reto.id } })) > 0;
      if (reto.closedAt !== null || conResultado || !retoEstaAbierto(reto, ahora)) {
        return { estado: "rechazado", motivo: "RETO_CERRADO" } as const;
      }
      if (sub.user.deletedAt !== null || sub.user.bannedAt !== null) {
        return { estado: "rechazado", motivo: "AUTOR_NO_DISPONIBLE" } as const;
      }
      // Escondido por denuncias: restaurarlo diría «vuelve al reto» y seguiría fuera del feed.
      if (sub.video.ocultoAutoEn !== null) {
        return { estado: "rechazado", motivo: "OCULTO_POR_DENUNCIAS" } as const;
      }
      // `durationSec` solo se fija al PUBLICAR: sin él, el vídeo se retiró antes de terminar de
      // procesarse y nunca estuvo visible. Restaurarlo publicaría algo que no se vio jamás.
      if (sondeo !== "listo" || sub.video.durationSec === null) {
        return { estado: "rechazado", motivo: "VIDEO_NO_DISPONIBLE" } as const;
      }

      const cambio = await tx.submission.updateMany({
        where: { id: submissionId, status: "REMOVED", retiradaMotivo: "MODERACION" },
        data: { status: "PUBLISHED", retiradaMotivo: null, retiradaEn: null },
      });
      if (cambio.count === 0) return { estado: "sin_cambios" } as const;
      await tx.video.updateMany({
        where: { id: sub.videoId, status: "REMOVED" },
        data: { status: "PUBLISHED" },
      });
      await tx.auditLog.create({
        data: {
          actorId,
          action: "PARTICIPACION_RESTAURADA",
          targetType: "VIDEO",
          targetId: sub.videoId,
        },
      });
      // Un aviso por vuelta: el de una restauración anterior se quita, o la clave única callaría este.
      await tx.notification.deleteMany({
        where: {
          userId: sub.userId,
          tipo: "PARTICIPACION_RESTAURADA",
          refType: "SUBMISSION",
          refId: submissionId,
        },
      });
      await emitirAviso(
        tx,
        sub.userId,
        avisoParticipacionRestaurada({
          submissionId,
          reto: { titulo: reto.title, codigo: reto.publicCode, slug: reto.slug },
        }),
      );
      return { estado: "restaurada" } as const;
    }),
  );
}

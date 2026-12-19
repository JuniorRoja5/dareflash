/**
 * LAS DOS DECISIONES DE MODERACIÓN (Fase 5, pieza 2): RETIRAR o DESCARTAR.
 *
 * Es el PUNTO ÚNICO de la retirada por moderación, y despacha por tipo SIN duplicar nada:
 *
 *  - VÍDEO CON PARTICIPACIÓN: reutiliza `retirarParticipacionEnTx`, que ya existía. Arrastra la
 *    Submission a REMOVED con `retiradaMotivo = "MODERACION"`, que es la FUENTE ÚNICA de la que
 *    depende la re-participación: dejar la Submission viva con el vídeo retirado rompería esa regla
 *    y el usuario podría volver a participar como si nada.
 *  - VÍDEO SUELTO (sin participación): se marca REMOVED a secas. En ninguno de los dos casos se
 *    encola `BUNNY_DELETE_VIDEO`: retirar es OCULTAR, no destruir — el objeto se conserva como
 *    evidencia, igual que en la retirada de una participación.
 *  - COMENTARIO: el mismo núcleo que usa el autor al borrar el suyo (`retirarComentarioEnTx`), con
 *    dos diferencias: el motivo es MODERACION y el `userId` NO va en el WHERE, porque el moderador
 *    retira lo que no es suyo. El contador del vídeo baja en la misma transacción.
 *
 * Y LAS DENUNCIAS SE CIERRAN CON EL MISMO ACTO: los `Report` OPEN del objeto pasan a RESOLVED dentro
 * de la MISMA transacción que la retirada. Separarlo dejaría contenido retirado con denuncias abiertas
 * —volvería a la cola— o denuncias cerradas sobre contenido que sigue a la vista.
 *
 * DESCARTAR no toca el contenido: marca sus denuncias abiertas como DISMISSED. La fila se queda (es el
 * registro de que alguien avisó y de que se revisó), así que ese denunciante ya no vuelve a contar: el
 * objeto solo re-sube a la cola si lo denuncia alguien NUEVO.
 *
 * Las dos son IDEMPOTENTES: repetirlas no vuelve a cambiar nada ni cuenta dos veces.
 */
import "server-only";

import { type ReportReason, type ReportTargetModerable } from "@/config/constants";
import type { PrismaClient } from "@/generated/prisma/client";
import { type EleccionRetirada, motivoMasRepetido } from "@/lib/motivo-retirada";
import type { Db } from "@/server/db/types";

import { retirarComentarioEnTx } from "./comentarios";
import { levantarAutoOcultoEnTx, sellarDescarteEnTx } from "./ocultado-automatico";
import { retirarParticipacionEnTx } from "./participacion";

export type ResultadoModeracion =
  /** Algo cambió: el contenido, las denuncias, o las dos cosas. */
  | { estado: "hecho"; denunciasCerradas: number }
  /** Ya estaba así: ni contenido ni denuncias que tocar. */
  | { estado: "sin_cambios" }
  | { estado: "rechazado"; motivo: "NO_ENCONTRADO" };

/** Cierra las denuncias ABIERTAS de un objeto. Devuelve cuántas. */
async function cerrarDenuncias(
  tx: Db,
  objeto: { targetType: ReportTargetModerable; targetId: string },
  estado: "RESOLVED" | "DISMISSED",
): Promise<number> {
  const r = await tx.report.updateMany({
    // Solo las ABIERTAS y solo las de ESTE objeto: lo ya decidido no se vuelve a tocar, y lo de otros
    // objetos no se arrastra por error.
    where: { targetType: objeto.targetType, targetId: objeto.targetId, status: "OPEN" },
    data: { status: estado },
  });
  return r.count;
}

/**
 * EL MOTIVO MÁS REPETIDO entre las denuncias ABIERTAS de un objeto: la SUGERENCIA con la que nace el
 * desplegable de la confirmación (PQA-2). Ya no decide nada: el motivo que se le dice a la persona lo
 * elige quien modera. La regla (empate → el primero del catálogo) vive en `lib/motivo-retirada`.
 * `null` si no hay ninguna abierta.
 */
export async function motivoSugeridoDe(
  db: Db,
  objeto: { targetType: ReportTargetModerable; targetId: string },
): Promise<ReportReason | null> {
  const grupos = await db.report.groupBy({
    by: ["reason"],
    where: { targetType: objeto.targetType, targetId: objeto.targetId, status: "OPEN" },
    _count: { _all: true },
  });
  return motivoMasRepetido(grupos.map((g) => ({ motivo: g.reason, n: g._count._all })));
}

/**
 * RETIRAR lo denunciado. Oculta el contenido y cierra sus denuncias, todo junto.
 */
export async function retirarPorModeracion(
  db: PrismaClient,
  objeto: { targetType: ReportTargetModerable; targetId: string },
  /**
   * El motivo que ELIGIÓ quien modera (PQA-2), para el aviso a la persona cuyo vídeo con participación
   * se retira. Un comentario no avisa a nadie, así que ahí no se usa.
   */
  eleccion: EleccionRetirada | null = null,
): Promise<ResultadoModeracion> {
  if (objeto.targetType === "VIDEO") {
    const video = await db.video.findUnique({
      where: { id: objeto.targetId },
      select: { id: true, status: true, submission: { select: { id: true } } },
    });
    if (!video) return { estado: "rechazado", motivo: "NO_ENCONTRADO" };

    return db.$transaction(async (tx) => {
      // Se LEVANTA el auto-oculto antes de retirar. Para un vídeo da casi igual; para un comentario
      // es lo que hace que el contador baje una sola vez (ver `levantarAutoOcultoEnTx`), y el
      // camino es el mismo en los dos para no tener dos reglas que recordar.
      await levantarAutoOcultoEnTx(tx, objeto);
      let cambiado = false;
      if (video.submission) {
        // Con participación: la vía que ya existía, que arrastra la Submission y su motivo. El
        // motivo del aviso es el que eligió quien modera (PQA-2), no uno deducido.
        const { retirada } = await retirarParticipacionEnTx(tx, video.submission.id, eleccion);
        cambiado = retirada && video.status !== "REMOVED";
      } else {
        // Suelto: se oculta el vídeo y nada más. El objeto en Bunny se conserva.
        const r = await tx.video.updateMany({
          where: { id: objeto.targetId, status: { not: "REMOVED" } },
          data: { status: "REMOVED" },
        });
        cambiado = r.count > 0;
      }
      const denunciasCerradas = await cerrarDenuncias(tx, objeto, "RESOLVED");
      return cambiado || denunciasCerradas > 0
        ? { estado: "hecho", denunciasCerradas }
        : { estado: "sin_cambios" };
    });
  }

  const comentario = await db.comment.findUnique({
    where: { id: objeto.targetId },
    select: { videoId: true },
  });
  if (!comentario) return { estado: "rechazado", motivo: "NO_ENCONTRADO" };

  return db.$transaction(async (tx) => {
    await levantarAutoOcultoEnTx(tx, objeto);
    const r = await retirarComentarioEnTx(tx, {
      commentId: objeto.targetId,
      videoId: comentario.videoId,
      motivo: "MODERACION",
    });
    const denunciasCerradas = await cerrarDenuncias(tx, objeto, "RESOLVED");
    const cambiado = r?.estado === "retirado";
    return cambiado || denunciasCerradas > 0
      ? { estado: "hecho", denunciasCerradas }
      : { estado: "sin_cambios" };
  });
}

/**
 * RETIRAR UNA PARTICIPACIÓN DESDE LA FICHA DEL RETO (PQA-2, corrección de la revisión). Es la MISMA
 * retirada que la de la cola: va de la participación a su vídeo y llama a `retirarPorModeracion`.
 *
 * ┌─ UN SOLO CAMINO PARA RETIRAR DESDE EL PANEL ────────────────────────────────────────────────────┐
 * │ Antes la ficha del reto llamaba a `retirarParticipacion` a secas: retiraba, pero NO levantaba el │
 * │ auto-oculto ni cerraba las denuncias. Un vídeo escondido por el umbral, retirado desde la ficha y │
 * │ luego RESTAURADO volvía a PUBLISHED con el aviso «vuelve a estar en el reto»… y seguía fuera del │
 * │ feed (`VIDEO_VISIBLE` exige `ocultoAutoEn: null`), con sus denuncias abiertas en la cola. Ahora    │
 * │ las dos puertas hacen lo mismo en la misma transacción. Lo vigila `tests/panel-retira-un-camino`.  │
 * └──────────────────────────────────────────────────────────────────────────────────────────────────┘
 */
export async function retirarParticipacionPorModeracion(
  db: PrismaClient,
  submissionId: string,
  eleccion: EleccionRetirada | null,
): Promise<ResultadoModeracion> {
  const sub = await db.submission.findUnique({
    where: { id: submissionId },
    select: { videoId: true },
  });
  if (!sub) return { estado: "rechazado", motivo: "NO_ENCONTRADO" };
  return retirarPorModeracion(db, { targetType: "VIDEO", targetId: sub.videoId }, eleccion);
}

/**
 * DESCARTAR las denuncias: el contenido se queda como está y sus avisos pasan a DISMISSED.
 *
 * Y ES EL ÚNICO SITIO DE TODO EL CÓDIGO QUE LEVANTA UN AUTO-OCULTO sin retirar nada. Si el umbral
 * lo había escondido, descartar lo devuelve a la vista: esa es la vuelta atrás del automatismo, y
 * la toma una persona. No hay barrido, ni job, ni "se levanta solo al bajar el recuento".
 *
 * ADEMÁS SELLA EL JUICIO, y eso es lo que impide que el automatismo deshaga a la persona: durante
 * `INMUNIDAD_TRAS_DESCARTE_DIAS`, el umbral no vuelve a esconder este objeto. Las denuncias nuevas
 * se siguen registrando y vuelven a la cola —un moderador puede actuar en cualquier momento—; lo
 * que se suspende es el ocultado automático, que es el que no tiene juicio.
 */
export async function descartarDenuncias(
  db: PrismaClient,
  objeto: { targetType: ReportTargetModerable; targetId: string },
  ahora: Date = new Date(),
): Promise<ResultadoModeracion> {
  const { denunciasCerradas, levantado } = await db.$transaction(async (tx) => {
    const levantado = await levantarAutoOcultoEnTx(tx, objeto);
    const denunciasCerradas = await cerrarDenuncias(tx, objeto, "DISMISSED");
    // EL JUICIO SE SELLA solo si de verdad hubo algo que juzgar. Un "descartar" sobre un objeto
    // sin denuncias abiertas no es una absolución: sería regalar inmunidad por pulsar un botón.
    if (denunciasCerradas > 0) await sellarDescarteEnTx(tx, objeto, ahora);
    return { levantado, denunciasCerradas };
  });
  // Devolver el contenido a la vista YA es un cambio, aunque no quedara ninguna denuncia abierta
  // que cerrar: decir "sin cambios" después de des-ocultar algo sería mentirle al moderador.
  return denunciasCerradas > 0 || levantado
    ? { estado: "hecho", denunciasCerradas }
    : { estado: "sin_cambios" };
}

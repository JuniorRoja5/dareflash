import { apiError, apiOk } from "@/server/http/api";
import { mutatingRoute } from "@/server/auth/mutating-route";

export const dynamic = "force-dynamic";

/**
 * Lo que se le dice al ADMIN por cada rechazo (el panel se lee en castellano). Cada frase dice QUÉ
 * impide restaurar y, cuando la hay, la salida.
 */
const COPY: Record<string, { mensaje: string; http: number }> = {
  NO_EXISTE: {
    mensaje: "Esa participación ya no existe: si se desbloqueó, se borró con sus votos.",
    http: 404,
  },
  NO_MODERACION: {
    mensaje: "Solo se puede restaurar una participación que retiró moderación.",
    http: 409,
  },
  RETO_CERRADO: {
    mensaje: "El reto ya cerró: restaurar cambiaría el resultado.",
    http: 409,
  },
  AUTOR_NO_DISPONIBLE: {
    mensaje: "La cuenta de su autor está borrada o suspendida: no se puede restaurar.",
    http: 409,
  },
  OCULTO_POR_DENUNCIAS: {
    mensaje: "Tiene denuncias sin resolver: resuélvelas en la cola de moderación.",
    http: 409,
  },
  VIDEO_NO_DISPONIBLE: {
    mensaje:
      "El vídeo ya no está disponible en Bunny: no se puede restaurar. Con «Desbloquear» puede subir otro.",
    http: 409,
  },
};

/**
 * POST /api/panel/participaciones/[id]/restaurar — el ADMIN deshace una retirada de moderación: la
 * participación vuelve al reto con sus votos (PQA-2). Distinto de `desbloquear`, que la BORRA para que
 * pueda subir otro vídeo. Toda la regla vive en `restaurarParticipacion`; aquí solo el guard, la
 * consulta a Bunny (con la configuración del entorno, leída por petición) y la frase de cada rechazo.
 *
 * Su PROPIO guard (`requireRole("ADMIN")`, no se fía del layout) + `mutatingRoute`. Idempotente.
 */
export const POST = mutatingRoute<{ params: Promise<{ id: string }> }>(
  async (_req, { prisma, env, user }, { params }) => {
    const { requireRole } = await import("@/server/auth/rbac");
    const { restaurarParticipacion, sondeoBunny } =
      await import("@/server/services/participacion-restaurar");
    const { clienteBunnyReal } = await import("@/server/services/bunny");

    try {
      await requireRole("ADMIN");
    } catch {
      return apiError("FORBIDDEN", "No tienes permiso para restaurar participaciones.", 403);
    }

    const { id } = await params;
    const sondear = sondeoBunny(clienteBunnyReal, {
      libraryId: env.BUNNY_STREAM_LIBRARY_ID,
      apiKey: env.BUNNY_STREAM_API_KEY,
    });
    let r;
    try {
      r = await restaurarParticipacion(prisma, id, user.userId, sondear);
    } catch {
      // Bunny no respondió (red, 5xx): no se sabe si el vídeo sigue ahí, así que no se rechaza nada.
      return apiError(
        "BUNNY_NO_RESPONDE",
        "No hemos podido comprobar el vídeo en Bunny. Inténtalo de nuevo en un momento.",
        503,
      );
    }
    if (r.estado === "rechazado") {
      const copy = COPY[r.motivo] ?? { mensaje: "No se puede restaurar.", http: 409 };
      return apiError(r.motivo, copy.mensaje, copy.http);
    }
    return apiOk({ ok: true });
  },
);

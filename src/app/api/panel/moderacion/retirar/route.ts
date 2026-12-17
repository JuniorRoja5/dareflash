import { z } from "zod";

import {
  NOTA_RETIRADA_MAX,
  MSG_MODERACION_NO_ENCONTRADO,
  MSG_MODERACION_RETIRADO,
  MSG_MODERACION_SIN_CAMBIOS,
  MSG_SIN_PERMISO_COLA,
} from "@/config/constants";
import { ReportReasonSchema, ReportTargetModerableSchema } from "@/config/esquemas";
import { mutatingRoute } from "@/server/auth/mutating-route";
import { apiError, apiOk } from "@/server/http/api";

export const dynamic = "force-dynamic";

/**
 * `motivo` (y su `nota` con «Otro») es lo que ELIGIÓ quien modera (PQA-2) y lo que se le dice a la
 * persona. Para un VÍDEO es obligatorio —su autor recibe un aviso—; un comentario no avisa a nadie.
 */
const CuerpoSchema = z
  .object({
    targetType: ReportTargetModerableSchema,
    targetId: z.string().min(1).max(64),
    motivo: ReportReasonSchema.optional(),
    nota: z.string().max(NOTA_RETIRADA_MAX).optional(),
  })
  .refine((c) => c.targetType !== "VIDEO" || c.motivo !== undefined);

/**
 * POST /api/panel/moderacion/retirar — RETIRAR lo denunciado.
 *
 * Guard `requireRole("MODERATOR")`, no `"ADMIN"`: retirar contenido es el trabajo del moderador (el
 * administrador lo cumple por jerarquía). `mutatingRoute` pone Origin/sesión/CSRF.
 *
 * La ruta no sabe retirar: el servicio (`retirarPorModeracion`) oculta el contenido y cierra sus
 * denuncias en la misma transacción. Aquí solo se traduce el resultado a copy humano — ni REMOVED, ni
 * RESOLVED, ni códigos.
 */
export const POST = mutatingRoute(async (req, { prisma }) => {
  const { requireRole } = await import("@/server/auth/rbac");
  const { retirarPorModeracion } = await import("@/server/services/moderar");
  const { normalizarEleccion } = await import("@/lib/motivo-retirada");

  try {
    await requireRole("MODERATOR");
  } catch {
    return apiError("FORBIDDEN", MSG_SIN_PERMISO_COLA, 403);
  }

  const cuerpo = CuerpoSchema.safeParse(await req.json().catch(() => null));
  if (!cuerpo.success) return apiError("VALIDATION", "No se entiende qué hay que retirar.", 400);

  const { targetType, targetId, motivo, nota } = cuerpo.data;
  const r = await retirarPorModeracion(
    prisma,
    { targetType, targetId },
    motivo ? normalizarEleccion(motivo, nota) : null,
  );
  if (r.estado === "rechazado") {
    return apiError("NOT_FOUND", MSG_MODERACION_NO_ENCONTRADO, 404);
  }
  return apiOk({
    ok: true,
    cambiado: r.estado === "hecho",
    mensaje: r.estado === "hecho" ? MSG_MODERACION_RETIRADO : MSG_MODERACION_SIN_CAMBIOS,
  });
});

import { z } from "zod";

import { NOTA_RETIRADA_MAX } from "@/config/constants";
import { ReportReasonSchema } from "@/config/esquemas";
import { apiError, apiOk } from "@/server/http/api";
import { mutatingRoute } from "@/server/auth/mutating-route";

export const dynamic = "force-dynamic";

/**
 * POST /api/panel/participaciones/[id]/retirar — el ADMIN retira una participación indebida (moderación
 * reactiva mínima; la Moderación completa es Fase 5). Su PROPIO guard (`requireRole("ADMIN")`, no confía
 * en el layout) + `mutatingRoute` (Origin/sesión/CSRF).
 *
 * Marca la Submission Y su Video REMOVED -> desaparece de reto, feed y perfil. PRESERVA el objeto en
 * Bunny (NO encola BUNNY_DELETE_VIDEO): evidencia / preservación de contenido; el barrido de huérfanos
 * ya conserva los REMOVED. `[id]` = id de la Submission. Idempotente.
 *
 * EL MOTIVO ES OBLIGATORIO (PQA-2): lo elige quien modera en la confirmación y es el que se le dice a
 * la persona. Antes esta puerta retiraba sin ninguno. Con «Otro», un texto libre opcional.
 */
const CuerpoSchema = z.object({
  motivo: ReportReasonSchema,
  nota: z.string().max(NOTA_RETIRADA_MAX).optional(),
});

export const POST = mutatingRoute<{ params: Promise<{ id: string }> }>(
  async (req, { prisma }, { params }) => {
    const { requireRole } = await import("@/server/auth/rbac");
    const { retirarParticipacion } = await import("@/server/services/participacion");
    const { normalizarEleccion } = await import("@/lib/motivo-retirada");

    try {
      await requireRole("ADMIN");
    } catch {
      return apiError("FORBIDDEN", "No tienes permiso para retirar participaciones.", 403);
    }

    const cuerpo = CuerpoSchema.safeParse(await req.json().catch(() => null));
    if (!cuerpo.success) {
      return apiError("VALIDATION", "Elige el motivo de la retirada.", 400);
    }

    const { id } = await params;
    const { retirada } = await retirarParticipacion(
      prisma,
      id,
      normalizarEleccion(cuerpo.data.motivo, cuerpo.data.nota),
    );
    if (!retirada) return apiError("NOT_FOUND", "Esa participación no existe.", 404);
    return apiOk({ ok: true });
  },
);

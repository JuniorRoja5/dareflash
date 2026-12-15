import { z } from "zod";

import { mutatingRoute } from "@/server/auth/mutating-route";
import { apiError, apiOk } from "@/server/http/api";

export const dynamic = "force-dynamic";

const ParamsSchema = z.object({ id: z.string().min(1).max(191) });

const SIN_PERMISO = "No tienes permiso para gestionar retiradas.";
/** El copy de cada rechazo. Lo que el admin puede entender, nunca el código. */
const MENSAJE = {
  NO_EXISTE: "Esa retirada ya no está.",
  NO_DISPONIBLE:
    "El IBAN completo solo se ve mientras el cobro está en curso y la cuenta sigue existiendo.",
  ILEGIBLE: "No se ha podido descifrar. Revisa la clave de pagos.",
} as const;

/**
 * POST /api/panel/monedero/retiradas/[id]/iban — VER el IBAN completo de un cobro vivo, con rastro
 * (PQA-1). El patrón de `/api/panel/cuentas/[id]/email`:
 *
 * ES UN POST AUNQUE PAREZCA UNA LECTURA: escribe la fila `WITHDRAWAL_IBAN_VIEW` antes de devolver nada,
 * en la misma transacción (`ibanCompletoDeRetirada`). Como POST pasa por `mutatingRoute` (Origin +
 * sesión + CSRF): un GET lo podría disparar cualquier página de terceros desde el navegador del admin.
 *
 * El rol sale de `secciones.ts` (`rolDeRuta`), como la transición: es dinero y es del administrador.
 * El IBAN viaja SOLO en esta respuesta, nunca en la lista.
 */
export const POST = mutatingRoute<{ params: Promise<{ id: string }> }>(
  async (_req, { prisma }, { params }) => {
    const { requireRole } = await import("@/server/auth/rbac");
    const { rolDeRuta } = await import("@/app/panel/secciones");
    const { ibanCompletoDeRetirada } = await import("@/server/services/retirada-admin");

    let actor;
    try {
      actor = await requireRole(rolDeRuta("/panel/monedero"));
    } catch {
      return apiError("FORBIDDEN", SIN_PERMISO, 403);
    }

    const parsed = ParamsSchema.safeParse(await params);
    if (!parsed.success) return apiError("NOT_FOUND", MENSAJE.NO_EXISTE, 404);

    const r = await ibanCompletoDeRetirada(prisma, {
      actorId: actor.userId,
      retiradaId: parsed.data.id,
    });
    if (r.estado === "rechazado") {
      return r.motivo === "NO_EXISTE"
        ? apiError("NOT_FOUND", MENSAJE.NO_EXISTE, 404)
        : apiError(r.motivo, MENSAJE[r.motivo], 409);
    }
    return apiOk({ ok: true, iban: r.iban, titular: r.titular });
  },
);

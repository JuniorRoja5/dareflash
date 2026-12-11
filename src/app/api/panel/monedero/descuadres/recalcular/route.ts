import { z } from "zod";

import { RECALCULO_MOTIVO_MAX, RECALCULO_MOTIVO_MIN } from "@/config/constants";
import { mutatingRoute } from "@/server/auth/mutating-route";
import { apiError, apiOk } from "@/server/http/api";

export const dynamic = "force-dynamic";

const CuerpoSchema = z.object({
  incidenteId: z.string().min(1).max(191),
  motivo: z.string().trim().min(RECALCULO_MOTIVO_MIN).max(RECALCULO_MOTIVO_MAX),
});

/** La frase de cada rechazo, para el admin (el panel habla castellano). */
const RECHAZO: Record<string, { status: number; texto: string }> = {
  MOTIVO_NO_VALIDO: {
    status: 400,
    texto: `Escribe el motivo (entre ${RECALCULO_MOTIVO_MIN} y ${RECALCULO_MOTIVO_MAX} caracteres).`,
  },
  INCIDENTE_NO_EXISTE: { status: 404, texto: "Ese descuadre no existe." },
  YA_RESUELTO: {
    status: 409,
    texto: "Ese descuadre ya está resuelto: no hay nada que recalcular.",
  },
  NO_ES_UN_DESCUADRE: {
    status: 409,
    texto:
      "Solo se recalcula un saldo que no es la suma de sus movimientos. Este incidente es de otro tipo.",
  },
  CUENTA_NO_EXISTE: { status: 409, texto: "La cuenta de ese descuadre ya no existe." },
  SUMA_FUERA_DE_RANGO: {
    status: 409,
    texto: "La suma de sus movimientos no cabe en un saldo. Esto hay que mirarlo a mano.",
  },
};

/**
 * POST /api/panel/monedero/descuadres/recalcular — el ADMIN pone el saldo de un descuadre a lo que
 * suman sus movimientos (`recalcularSaldoDesdeLedger`), con un motivo que queda en el `AuditLog`. El
 * incidente se cierra en la misma transacción y la persona puede volver a retirar.
 *
 * EL ROL SE DERIVA DE `secciones.ts` (el del monedero), como el ajuste: quien mueve dinero en el panel
 * lo decide un solo sitio. Quién recalcula sale de la sesión, nunca del cuerpo.
 */
export const POST = mutatingRoute(async (req, { prisma, env }) => {
  const { requireRole } = await import("@/server/auth/rbac");
  const { rolDeRuta } = await import("@/app/panel/secciones");
  const { recalcularSaldoDesdeLedger } = await import("@/server/services/regularizacion-saldo");

  let adminId: string;
  try {
    adminId = (await requireRole(rolDeRuta("/panel/monedero"))).userId;
  } catch {
    return apiError("FORBIDDEN", "No tienes permiso para recalcular un saldo.", 403);
  }

  const parsed = CuerpoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const r = RECHAZO["MOTIVO_NO_VALIDO"]!;
    return apiError("MOTIVO_NO_VALIDO", r.texto, r.status);
  }

  const r = await recalcularSaldoDesdeLedger(prisma, {
    adminId,
    incidenteId: parsed.data.incidenteId,
    motivo: parsed.data.motivo,
    ahora: new Date(),
    adminEmail: env.ADMIN_EMAIL,
  });
  if (!r.ok) {
    const f = RECHAZO[r.rechazo]!;
    return apiError(r.rechazo, f.texto, f.status);
  }
  return apiOk({ saldo: r.saldo, antes: r.antes, despues: r.despues, cerrado: r.cerrado });
});

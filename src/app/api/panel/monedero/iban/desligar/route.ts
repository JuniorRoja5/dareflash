import { z } from "zod";

import { AJUSTE_NOTA_MAX } from "@/config/constants";
import { mutatingRoute } from "@/server/auth/mutating-route";
import { apiError, apiOk } from "@/server/http/api";

export const dynamic = "force-dynamic";

const CuerpoSchema = z.object({
  huella: z.string().regex(/^[0-9a-f]{64}$/),
  userId: z.string().min(1).max(191),
  motivo: z.string().trim().max(AJUSTE_NOTA_MAX),
});

const MENSAJE: Record<string, string> = {
  MOTIVO_OBLIGATORIO: "Escribe por qué lo desligas: queda en la auditoría.",
  NO_LIGADO: "Ese IBAN ya no está ligado a esa cuenta. Vuelve a buscarlo.",
  RETIRADA_EN_CURSO:
    "Esa cuenta tiene un cobro en curso a este IBAN. Resuélvelo (pagado o rechazado) antes de desligarlo.",
};

/**
 * POST /api/panel/monedero/iban/desligar — suelta un IBAN de la cuenta a la que estaba ligado (PV4 · F2).
 *
 * Por HUELLA, nunca por IBAN: el IBAN escrito al buscar no vuelve a viajar. El motivo es obligatorio y
 * queda en la auditoría con el admin, la cuenta, la huella y la pista. Del ADMIN.
 */
export const POST = mutatingRoute(async (req, { prisma }) => {
  const { requireRole } = await import("@/server/auth/rbac");
  const { rolDeRuta } = await import("@/app/panel/secciones");
  const { getCurrentUser } = await import("@/server/auth/current-user");
  const { desligarIban } = await import("@/server/services/iban-panel");

  try {
    await requireRole(rolDeRuta("/panel/monedero"));
  } catch {
    return apiError("FORBIDDEN", "No tienes permiso para desligar cuentas bancarias.", 403);
  }
  const admin = await getCurrentUser();
  if (!admin)
    return apiError("FORBIDDEN", "No tienes permiso para desligar cuentas bancarias.", 403);

  const cuerpo = CuerpoSchema.safeParse(await req.json().catch(() => null));
  if (!cuerpo.success)
    return apiError("INVALID_BODY", "Falta la cuenta, la huella o el motivo.", 400);

  const r = await desligarIban(prisma, {
    huella: cuerpo.data.huella,
    userId: cuerpo.data.userId,
    adminId: admin.userId,
    motivo: cuerpo.data.motivo,
    ahora: new Date(),
  });
  if (!r.ok) {
    return apiError(
      r.rechazo,
      MENSAJE[r.rechazo] ?? "No hemos podido desligarlo.",
      r.rechazo === "MOTIVO_OBLIGATORIO" ? 400 : 409,
    );
  }
  return apiOk({ metodosBorrados: r.metodosBorrados });
});

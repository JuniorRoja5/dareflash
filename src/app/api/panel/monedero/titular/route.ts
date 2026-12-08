import { z } from "zod";

import { AJUSTE_NOTA_MAX } from "@/config/constants";
import { mutatingRoute } from "@/server/auth/mutating-route";
import { apiError, apiOk } from "@/server/http/api";

export const dynamic = "force-dynamic";

const CuerpoSchema = z.object({
  metodoId: z.string().min(1).max(191),
  decision: z.enum(["APROBAR", "RECHAZAR"]),
  // Opcional en el esquema y OBLIGATORIO al rechazar en el servicio: la regla vive en un sitio.
  motivo: z.string().trim().max(AJUSTE_NOTA_MAX).optional(),
});

/** El copy de cada rechazo: lo que el admin puede hacer, nunca el código. */
const MENSAJE: Record<string, string> = {
  NO_EXISTE: "Ese método ya no está: su dueño lo ha borrado o reemplazado.",
  YA_REVISADO: "Ese titular ya no está por revisar. Recarga la lista.",
  SIN_IDENTIDAD:
    "La cuenta no tiene ahora una identidad verificada con la que comprobar el titular.",
  IBAN_DE_OTRA_CUENTA:
    "Ese IBAN está ligado a otra cuenta. Si debe ser de esta, deslígalo primero en «Buscar IBAN».",
  MOTIVO_OBLIGATORIO: "Escribe por qué lo rechazas: queda en la auditoría.",
};

/**
 * POST /api/panel/monedero/titular — aprobar o rechazar el titular de un método en revisión (PV4 · F1).
 *
 * Del ADMIN, con el rol derivado de `secciones.ts` como el resto del monedero. QUIÉN decide sale de la
 * sesión, nunca del cuerpo. La respuesta no lleva ni el titular ni el nombre verificado.
 */
export const POST = mutatingRoute(async (req, { prisma, env }) => {
  const { requireRole } = await import("@/server/auth/rbac");
  const { rolDeRuta } = await import("@/app/panel/secciones");
  const { getCurrentUser } = await import("@/server/auth/current-user");
  const { revisarTitular } = await import("@/server/services/titulares-panel");

  try {
    await requireRole(rolDeRuta("/panel/monedero"));
  } catch {
    return apiError("FORBIDDEN", "No tienes permiso para revisar titulares.", 403);
  }
  const admin = await getCurrentUser();
  if (!admin) return apiError("FORBIDDEN", "No tienes permiso para revisar titulares.", 403);

  const cuerpo = CuerpoSchema.safeParse(await req.json().catch(() => null));
  if (!cuerpo.success) return apiError("INVALID_BODY", "Falta el método o la decisión.", 400);

  const r = await revisarTitular(prisma, {
    metodoId: cuerpo.data.metodoId,
    adminId: admin.userId,
    decision: cuerpo.data.decision,
    motivo: cuerpo.data.motivo ?? null,
    appUrl: env.APP_URL,
    ahora: new Date(),
  });
  if (!r.ok) {
    return apiError(
      r.rechazo,
      MENSAJE[r.rechazo] ?? "No hemos podido guardar la decisión.",
      r.rechazo === "MOTIVO_OBLIGATORIO" ? 400 : 409,
    );
  }
  return apiOk({ hecho: cuerpo.data.decision });
});

import { z } from "zod";

import { mutatingRoute } from "@/server/auth/mutating-route";
import { apiError, apiOk } from "@/server/http/api";

export const dynamic = "force-dynamic";

const CuerpoSchema = z.object({ iban: z.string().max(64) });

/**
 * POST /api/panel/monedero/iban/buscar — a qué cuenta está ligado un IBAN (PV4 · F2).
 *
 * POST y no GET a propósito: un IBAN en la URL acabaría en el historial del navegador y en los logs de
 * acceso. El IBAN escrito se convierte en su huella en el servidor y NO vuelve: la respuesta lleva la
 * huella (para desligar) y la pista. Del ADMIN, con el rol de la sección.
 */
export const POST = mutatingRoute(async (req, { prisma }) => {
  const { requireRole } = await import("@/server/auth/rbac");
  const { rolDeRuta } = await import("@/app/panel/secciones");
  const { buscarIbanLigado, ibanBuscable } = await import("@/server/services/iban-panel");

  try {
    await requireRole(rolDeRuta("/panel/monedero"));
  } catch {
    return apiError("FORBIDDEN", "No tienes permiso para buscar cuentas bancarias.", 403);
  }

  const cuerpo = CuerpoSchema.safeParse(await req.json().catch(() => null));
  if (!cuerpo.success || !ibanBuscable(cuerpo.data.iban)) {
    return apiError(
      "IBAN_INVALIDO",
      "Escribe el IBAN o la CLABE entera, o el número de ruta (o el BIC) y el de cuenta separados por un espacio.",
      400,
    );
  }

  const r = await buscarIbanLigado(prisma, cuerpo.data.iban);
  if (!r) return apiOk({ ligado: null });
  return apiOk({
    ligado: {
      huella: r.huella,
      pista: r.pista,
      ligadoEn: r.ligadoEn.toISOString(),
      cuenta: r.cuenta,
      metodos: r.metodos.map((m) => ({ ...m, createdAt: m.createdAt.toISOString() })),
      retiradasEnCurso: r.retiradasEnCurso,
    },
  });
});

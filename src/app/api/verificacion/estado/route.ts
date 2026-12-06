import { apiError, apiOk } from "@/server/http/api";
import { textosApi } from "@/server/http/textos-api";

export const dynamic = "force-dynamic";

/**
 * GET /api/verificacion/estado — en qué va la verificación de identidad de quien pregunta (PV2). Lo
 * sondea la página de vuelta mientras llega el webhook, y lo pregunta el reto al entrar a participar
 * (`puerta`, PV3). UNA lectura (sus sesiones y las columnas de identidad de su `User`), sin PII y sin
 * el id de la sesión en Didit.
 */
export async function GET(req: Request) {
  const t = await textosApi(req);
  const { prisma } = await import("@/server/db/client");
  const { getCurrentUser } = await import("@/server/auth/current-user");
  const { configIdentidad, verificacionDisponible } = await import("@/server/identidad-verificada");
  const { configDidit } = await import("@/server/didit-config");
  const { estadoDeVerificacion } = await import("@/server/services/verificacion");

  const user = await getCurrentUser();
  if (!user) return apiError("UNAUTHENTICATED", t("noAutenticado"), 401);

  const estado = await estadoDeVerificacion(prisma, {
    userId: user.userId,
    entorno: configDidit()?.entorno ?? null,
    disponible: verificacionDisponible(),
    puerta: configIdentidad(),
    ahora: new Date(),
  });
  return apiOk({ ...estado });
}

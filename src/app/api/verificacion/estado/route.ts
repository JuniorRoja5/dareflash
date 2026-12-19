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
  const { sincronizarAlMirar } = await import("@/server/services/verificacion-al-mirar");

  const user = await getCurrentUser();
  if (!user) return apiError("UNAUTHENTICATED", t("noAutenticado"), 401);

  const ahora = new Date();
  const didit = configDidit();
  // PQA-2 (hallazgo 27): la vuelta sondea AQUÍ. Con su última sesión sin resultado, se encola ya su
  // sincronización con Didit (como mucho una por minuto): el estado no espera al barrido de 30 min.
  if (didit && verificacionDisponible()) {
    await sincronizarAlMirar(prisma, { userId: user.userId, entorno: didit.entorno, ahora });
  }
  const estado = await estadoDeVerificacion(prisma, {
    userId: user.userId,
    entorno: didit?.entorno ?? null,
    disponible: verificacionDisponible(),
    puerta: configIdentidad(),
    ahora,
  });
  return apiOk({ ...estado });
}

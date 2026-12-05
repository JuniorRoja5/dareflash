import { apiError, apiOk, depsRuta } from "@/server/http/api";
import { textosApi } from "@/server/http/textos-api";

export const dynamic = "force-dynamic";

/**
 * POST /api/verificacion/webhook — Didit avisa de que una verificación ha cambiado (PV2).
 *
 * ┌─ POR QUÉ ESTA RUTA NO PASA POR `mutatingRoute` ─────────────────────────────────────────────────┐
 * │ La llama el SERVIDOR de Didit: no hay navegador, ni Origin, ni cookie, ni token al que atar un    │
 * │ CSRF; con el envoltorio se rechazarían todos sus avisos. Su protección es más fuerte: la FIRMA     │
 * │ (`DIDIT_WEBHOOK_SECRET`) sobre el cuerpo CRUDO, comprobada antes de leer nada. Está en la lista de │
 * │ exentas de `tests/route-csrf.test.ts`, con esta justificación.                                     │
 * └──────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * Todo lo que decide está en `procesarWebhookDidit` (`services/verificacion-webhook`). Aquí solo se lee
 * el cuerpo crudo (con un tope que corta la lectura, antes de nada) y se traduce el resultado a una respuesta. 200 para todo
 * lo que no hay que reintentar —también lo ajeno y lo desconocido—, 401 si no es de Didit, 503 si falta
 * nuestra configuración.
 */
export async function POST(req: Request) {
  const t = await textosApi(req);
  const { prisma } = await depsRuta();
  const { VERIFICACION_WEBHOOK_MAX_BYTES } = await import("@/config/constants");
  const { configWebhookDidit } = await import("@/server/didit-config");
  const { procesarWebhookDidit } = await import("@/server/services/verificacion-webhook");
  const { sanearError } = await import("@/server/observability/sanitize-error");
  const { leerCuerpoConTope } = await import("@/server/http/leer-cuerpo-con-tope");

  // CRUDO (la firma es sobre estos bytes exactos) y CON UN TOPE QUE CORTA LA LECTURA: un cuerpo de más
  // —declarado, `chunked` o mintiendo— se deja de leer en cuanto pasa el tope (`leerCuerpoConTope`).
  // Leerlo entero antes de mirarlo dejaba a esta ruta sin autenticar agotar la memoria del servidor.
  const cuerpo = await leerCuerpoConTope(req, VERIFICACION_WEBHOOK_MAX_BYTES);
  if (cuerpo === "DEMASIADO_GRANDE") {
    return apiError("DEMASIADO_GRANDE", t("cuerpoDeLaPeticionInvalido"), 413);
  }

  try {
    const r = await procesarWebhookDidit(
      prisma,
      configWebhookDidit(),
      { cuerpo, cabeceras: req.headers },
      new Date(),
    );
    switch (r.status) {
      case 503:
        return apiError("VERIFICACION_NO_DISPONIBLE", t("verificacionNoDisponible"), 503);
      case 413:
        return apiError("DEMASIADO_GRANDE", t("cuerpoDeLaPeticionInvalido"), 413);
      case 401:
        return apiError("FIRMA_INVALIDA", t("firmaNoValida"), 401);
      default:
        return apiOk({ resultado: r.resultado });
    }
  } catch (e) {
    // Un fallo NUESTRO (la BD): 500 y Didit reintenta. Sin el cuerpo en el log.
    console.error(`[verificacion] webhook: ${sanearError(e)}`);
    return apiError("ERROR", t("noSePudo"), 500);
  }
}

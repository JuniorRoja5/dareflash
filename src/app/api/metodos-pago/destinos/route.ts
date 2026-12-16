import { NextResponse } from "next/server";

import { apiError } from "@/server/http/api";
import { idiomaDeFormatoDeLaApi, textosApi } from "@/server/http/textos-api";

export const dynamic = "force-dynamic";

/**
 * GET /api/metodos-pago/destinos — los PAÍSES a cuyos bancos se puede pagar y, por cada uno, las
 * MONEDAS que puede recibir (de Wise, `/v1/currencies`, con la caché de un día del cliente). Los
 * nombres, en el idioma de quien mira y ORDENADOS AQUÍ, en el servidor: el ICU del navegador no ordena
 * igual que el de Node y la lista no hidrataría igual.
 *
 * Con sesión (es el formulario del monedero). Si Wise no responde, 503 con la frase de siempre: sin
 * esta lista no se puede empezar el formulario, y no se inventa una.
 */
export async function GET(req: Request) {
  const t = await textosApi(req);
  const { getCurrentUser } = await import("@/server/auth/current-user");
  if (!(await getCurrentUser()))
    return apiError("UNAUTHENTICATED", t("iniciaSesionParaCobrar"), 401);

  const { clienteWise, WiseNoDisponible } = await import("@/server/services/wise");
  const { destinosDeCobro } = await import("@/server/services/cuenta-cobro");
  try {
    const paises = await destinosDeCobro(clienteWise(), await idiomaDeFormatoDeLaApi(req));
    const res = NextResponse.json({ paises });
    // SIN CACHÉ EN EL NAVEGADOR: los nombres salen en el idioma de la cookie `df-idioma` y la URL es
    // la misma en todos, así que un `max-age` servía la lista en castellano una hora después de
    // cambiar a inglés (se vio en las capturas de la PCI). La caché de un día de Wise ya está en el
    // servidor (`clienteWise`): aquí no ahorraba nada que importe.
    res.headers.set("Cache-Control", "private, no-store");
    return res;
  } catch (e) {
    if (e instanceof WiseNoDisponible) {
      return apiError("WISE_NO_DISPONIBLE", t("wiseNoDisponible"), 503);
    }
    throw e;
  }
}

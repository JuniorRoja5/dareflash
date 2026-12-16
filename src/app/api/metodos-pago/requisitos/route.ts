import { NextResponse } from "next/server";
import { z } from "zod";

import { mutatingRoute } from "@/server/auth/mutating-route";
import { apiError, apiOk } from "@/server/http/api";
import { idiomaDeFormatoDeLaApi, textosApi } from "@/server/http/textos-api";

export const dynamic = "force-dynamic";

const MONEDA = z.string().regex(/^[A-Z]{3}$/);

/**
 * GET /api/metodos-pago/requisitos?moneda=MXN — los TIPOS de cuenta de esa moneda y sus campos, como
 * los pide Wise, en el idioma de quien mira. Solo los que admiten a un particular.
 *
 * Con sesión. Si Wise no responde, 503 («Ahora mismo no podemos cargar el formulario de tu banco»).
 */
export async function GET(req: Request) {
  const t = await textosApi(req);
  const { getCurrentUser } = await import("@/server/auth/current-user");
  if (!(await getCurrentUser()))
    return apiError("UNAUTHENTICATED", t("iniciaSesionParaCobrar"), 401);

  const moneda = MONEDA.safeParse(new URL(req.url).searchParams.get("moneda"));
  if (!moneda.success) return apiError("VALIDATION", t("parametrosInvalidos"), 400);

  const { clienteWise, MonedaNoValida, WiseNoDisponible } = await import("@/server/services/wise");
  const { tiposParaParticular } = await import("@/lib/cuenta-wise");
  try {
    const tipos = tiposParaParticular(
      await clienteWise().requisitos(moneda.data, await idiomaDeFormatoDeLaApi(req)),
    );
    const res = NextResponse.json({ tipos });
    // SIN CACHÉ EN EL NAVEGADOR: los nombres salen en el idioma de la cookie `df-idioma` y la URL es
    // la misma en todos, así que un `max-age` servía la lista en castellano una hora después de
    // cambiar a inglés (se vio en las capturas de la PCI). La caché de un día de Wise ya está en el
    // servidor (`clienteWise`): aquí no ahorraba nada que importe.
    res.headers.set("Cache-Control", "private, no-store");
    return res;
  } catch (e) {
    if (e instanceof MonedaNoValida) return apiError("VALIDATION", t("parametrosInvalidos"), 400);
    if (e instanceof WiseNoDisponible) {
      return apiError("WISE_NO_DISPONIBLE", t("wiseNoDisponible"), 503);
    }
    throw e;
  }
}

const RefrescoSchema = z.object({
  moneda: MONEDA,
  tipo: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  valores: z
    .record(z.string().max(60), z.string().max(255))
    .refine((v) => Object.keys(v).length <= 20),
});

/** Cuántos refrescos por persona y ventana: cada uno puede ser una llamada a Wise. */
const REFRESCOS_LIMITE = 60;
const REFRESCOS_VENTANA_MS = 10 * 60 * 1000;

/**
 * POST /api/metodos-pago/requisitos — los campos de UN tipo de cuenta REFRESCADOS con lo elegido (p.
 * ej. el país de la dirección: en EE. UU. aparece el estado). Es POST porque lleva lo que la persona
 * ha escrito en los campos que obligan a refrescar, y eso no va en una URL.
 *
 * Con límite por persona: la caché del cliente de Wise guarda los refrescos, pero su clave lleva lo
 * escrito, así que sin límite cada variación sería una llamada a Wise.
 */
export const POST = mutatingRoute(async (req, { prisma, user }) => {
  const t = await textosApi(req);
  const cuerpo = RefrescoSchema.safeParse(await req.json().catch(() => null));
  if (!cuerpo.success) return apiError("VALIDATION", t("parametrosInvalidos"), 400);

  const { rateLimit } = await import("@/server/security/rate-limit");
  const limite = await rateLimit(prisma, {
    key: `wise-refresco:user:${user.userId}`,
    limit: REFRESCOS_LIMITE,
    windowMs: REFRESCOS_VENTANA_MS,
  });
  if (!limite.allowed) return apiError("RATE_LIMITED", t("demasiadasPeticionesIntentalo"), 429);

  const { clienteWise, MonedaNoValida, WiseNoDisponible } = await import("@/server/services/wise");
  const { requisitosDelTipo } = await import("@/server/services/cuenta-cobro");
  try {
    const tipo = await requisitosDelTipo(clienteWise(), {
      moneda: cuerpo.data.moneda,
      idioma: await idiomaDeFormatoDeLaApi(req),
      tipo: cuerpo.data.tipo,
      valores: cuerpo.data.valores,
    });
    return apiOk({ tipo });
  } catch (e) {
    if (e instanceof MonedaNoValida) return apiError("VALIDATION", t("parametrosInvalidos"), 400);
    if (e instanceof WiseNoDisponible) {
      return apiError("WISE_NO_DISPONIBLE", t("wiseNoDisponible"), 503);
    }
    throw e;
  }
});

import { z } from "zod";

import { RATE_LIMITS } from "@/config/constants";
import { apiError, apiOk, rateLimitKey } from "@/server/http/api";
import { mutatingRoute } from "@/server/auth/mutating-route";
import { textosApi } from "@/server/http/textos-api";

export const dynamic = "force-dynamic";

/** Cualquier texto corto: la regla de verdad (catálogo y servido) se aplica después, con su respuesta. */
const BodySchema = z.object({ idioma: z.string().max(8) });

/**
 * POST /api/perfil/idioma — guarda el idioma que ELIGE la cuenta (Fase 11 · P5c1) y deja la cookie de
 * preferencia igual, que es la que lee el proxy para la raíz `/`. La URL sigue mandando: esto no
 * cambia el idioma de ninguna página (el selector navega él a la misma ruta en el idioma elegido).
 *
 * MUTADORA: pasa por `mutatingRoute` (Origin -> sesión -> CSRF). Sin sesión no hay cuenta que guardar:
 * el selector deja solo la cookie, en el navegador.
 *
 * Solo se acepta un idioma del catálogo QUE SE SIRVA AHORA (`idiomasServidosAhora`): uno que da 404 no
 * es un destino. Fuera de eso, 400; y la BD lo rechaza igual por su CHECK (`User_idioma_catalogo`).
 */
export const POST = mutatingRoute(async (req, { user, env, prisma }) => {
  const t = await textosApi(req);
  const { rateLimit } = await import("@/server/security/rate-limit");
  const { idiomaPreferido } = await import("@/lib/idioma-preferencia");
  const { idiomasServidosAhora } = await import("@/server/idiomas-servidos");
  const { guardarIdiomaUsuario } = await import("@/server/services/idioma-usuario");
  const { escribirCookiePreferencia } = await import("@/server/preferencia-idioma");

  const rl = await rateLimit(prisma, {
    key: `idioma:user:${rateLimitKey(env.AUTH_SECRET, user.userId)}`,
    ...RATE_LIMITS.IDIOMA_PER_USER,
  });
  if (!rl.allowed) {
    return apiError("RATE_LIMITED", t("demasiadasPeticionesIntentalo"), 429);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError("BAD_REQUEST", t("noHemosPodidoLeerLa"), 400);
  }
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) return apiError("VALIDATION", t("datosInvalidos"), 400);
  const idioma = idiomaPreferido(parsed.data.idioma, await idiomasServidosAhora());
  if (idioma === null) return apiError("VALIDATION", t("datosInvalidos"), 400);

  await guardarIdiomaUsuario(prisma, user.userId, idioma);
  await escribirCookiePreferencia(idioma);
  return apiOk({ ok: true, idioma });
});

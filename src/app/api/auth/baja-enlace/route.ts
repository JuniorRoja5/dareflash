import { z } from "zod";

import { apiError, apiOk, clientIpKey, rateLimitKey } from "@/server/http/api";
import { textosApi } from "@/server/http/textos-api";

export const dynamic = "force-dynamic";

/**
 * PEDIR EL ENLACE PARA BORRAR LA CUENTA (PBC). Para quien no tiene contraseña (entró solo con Google) y
 * para una cuenta SUSPENDIDA, que no puede entrar y tiene el mismo derecho a borrarse.
 *
 * El mismo patrón que `forgot-password`, pieza a pieza: respuesta SIEMPRE UNIFORME (exista o no la
 * cuenta), los rate-limit por IP y por dirección evaluados ANTES de mirar nada, y el trabajo que
 * depende de la existencia en SEGUNDO PLANO, para que el tiempo de respuesta no lo delate.
 *
 * Sin sesión a la que atar un token CSRF (la cuenta suspendida no tiene ninguna): en la lista EXEMPT de
 * `tests/route-csrf.test.ts`. La protección es exigir `application/json` + los dos rate-limit. Y el
 * enlace por sí solo no borra nada: lleva a una página que enseña lo que se pierde y pide la palabra.
 */
export async function POST(req: Request) {
  const t = await textosApi(req);
  const { env } = await import("@/config/env");
  const { RATE_LIMITS } = await import("@/config/constants");
  const { prisma } = await import("@/server/db/client");
  const { rateLimit } = await import("@/server/security/rate-limit");
  const { enviarEnlaceBaja } = await import("@/server/services/baja-correos");
  const { idiomaDelDestinatario } = await import("@/server/email/correo");
  const { sanearError } = await import("@/server/observability/sanitize-error");

  const schema = z.object({ email: z.string().trim().toLowerCase().pipe(z.email().max(254)) });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError("BAD_REQUEST", t("cuerpoDeLaPeticionInvalido"), 400);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return apiError("VALIDATION", t("datosInvalidos"), 400);
  const email = parsed.data.email;

  const perIp = await rateLimit(prisma, {
    key: `baja-enlace:ip:${clientIpKey(req, env.AUTH_SECRET)}`,
    ...RATE_LIMITS.BAJA_ENLACE_PER_IP,
  });
  const perEmail = await rateLimit(prisma, {
    key: `baja-enlace:email:${rateLimitKey(env.AUTH_SECRET, email)}`,
    ...RATE_LIMITS.BAJA_ENLACE_PER_EMAIL,
  });
  if (!perIp.allowed || !perEmail.allowed) {
    return apiError("RATE_LIMITED", t("demasiadosIntentosIntenta"), 429);
  }

  // Solo a cuentas que existen y no están ya borradas. Suspendidas, SÍ (ver la cabecera).
  void (async () => {
    const user = await prisma.user.findUnique({
      where: { email },
      select: { deletedAt: true, idioma: true },
    });
    if (user && user.deletedAt === null) {
      await enviarEnlaceBaja(prisma, {
        email,
        appUrl: env.APP_URL,
        idioma: idiomaDelDestinatario(user.idioma),
      });
    }
  })().catch((e: unknown) => {
    console.error(`[api] baja-enlace: fallo al encolar el enlace: ${sanearError(e)}`);
  });

  return apiOk({ ok: true, message: t("bajaEnlaceEnviado") });
}

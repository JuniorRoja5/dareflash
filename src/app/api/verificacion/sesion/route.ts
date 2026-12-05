import { z } from "zod";

import { mutatingRoute } from "@/server/auth/mutating-route";
import { apiError, apiOk, clientIpKey, rateLimitKey } from "@/server/http/api";
import { idiomaDeFormatoDeLaApi, textosApi } from "@/server/http/textos-api";

export const dynamic = "force-dynamic";

/**
 * POST /api/verificacion/sesion — abre una verificación de identidad en Didit y devuelve su `url`
 * (PV2). El cliente navega a ella con `location.assign` (nunca un `<form>`: la CSP tiene
 * `form-action 'self'`, que en Chrome cubre también la redirección tras enviar un formulario).
 *
 * Funciona aunque la puerta esté APAGADA (`VERIFICACION_IDENTIDAD_EXIGIDA`), si Didit está
 * configurado: así se prueba en sandbox antes de encenderla. Sin configuración, 503.
 *
 * EL ORDEN, Y POR QUÉ:
 *  1. Correo confirmado (`requireVerifiedUser`) y cuenta de participante (`mutatingRoute` cierra las
 *     de empresa por defecto: no participan ni cobran).
 *  2. Rate-limit por usuario y por IP, consumido ANTES de llamar a Didit.
 *  3. `prepararSesion`, con `User` bloqueado: ya verificado (409), menor (403), sin intentos (409).
 *  4. Didit, FUERA de la transacción. Si falla, 502 y no se apunta nada: no consume intento.
 *  5. Se apunta la sesión (o se reutiliza la fila si Didit devolvió una sin terminar). Si la sesión
 *     resulta ser de OTRA cuenta, 502 y su URL no se entrega.
 *  6. Solo `{ url }`.
 */
const CuerpoSchema = z.object({ siguiente: z.string().max(512).optional() }).strict();

export const POST = mutatingRoute(async (req, { env, prisma }) => {
  const t = await textosApi(req);
  const { AuthError, requireVerifiedUser } = await import("@/server/auth/rbac");
  const { RATE_LIMITS, VERIFICACION_SESION_EXPIRA_S } = await import("@/config/constants");
  const { rateLimit } = await import("@/server/security/rate-limit");
  const { verificacionDisponible } = await import("@/server/identidad-verificada");
  const { configDidit } = await import("@/server/didit-config");
  const { clienteDiditReal } = await import("@/server/services/didit");
  const { prepararSesion, registrarSesion } = await import("@/server/services/verificacion");
  const { ruta } = await import("@/lib/idioma-ruta");
  const { idiomaParaGuardar } = await import("@/lib/idioma-preferencia");
  const { sanearError } = await import("@/server/observability/sanitize-error");

  let userId: string;
  try {
    userId = (await requireVerifiedUser()).userId;
  } catch (e) {
    if (e instanceof AuthError) {
      return apiError("EMAIL_SIN_VERIFICAR", t("verificaTuCorreoParaVerificarte"), 403);
    }
    throw e;
  }

  const config = configDidit();
  if (!verificacionDisponible() || !config) {
    return apiError("VERIFICACION_NO_DISPONIBLE", t("verificacionNoDisponible"), 503);
  }

  const cuerpo = CuerpoSchema.safeParse(await req.json().catch(() => ({})));
  if (!cuerpo.success) return apiError("VALIDATION", t("datosInvalidos"), 400);

  const porUsuario = await rateLimit(prisma, {
    key: `verificacion:user:${rateLimitKey(env.AUTH_SECRET, userId)}`,
    ...RATE_LIMITS.VERIFICACION_CREAR_POR_USUARIO,
  });
  const porIp = await rateLimit(prisma, {
    key: `verificacion:ip:${clientIpKey(req, env.AUTH_SECRET)}`,
    ...RATE_LIMITS.VERIFICACION_CREAR_POR_IP,
  });
  if (!porUsuario.allowed || !porIp.allowed) {
    return apiError("RATE_LIMITED", t("demasiadosIntentosIntenta"), 429);
  }

  const ahora = new Date();
  const preparada = await prepararSesion(prisma, { userId, entorno: config.entorno, ahora });
  if (!preparada.ok) {
    switch (preparada.rechazo) {
      case "YA_VERIFICADO":
        return apiError("YA_VERIFICADO", t("yaVerificado"), 409);
      case "MENOR":
        return apiError("IDENTIDAD_NO_HABILITADA", t("identidadNoHabilitada"), 403);
      case "LIMITE":
        return apiError("LIMITE_VERIFICACIONES", t("limiteVerificaciones"), 409);
      case "NO_EXISTE":
        return apiError("UNAUTHENTICATED", t("noAutenticado"), 401);
    }
  }

  // El idioma de la página de Didit y de la vuelta: el que eligió la persona; si no, el de la página
  // desde la que llama.
  const idioma = idiomaParaGuardar(preparada.idioma) ?? (await idiomaDeFormatoDeLaApi(req));
  let sesion;
  try {
    sesion = await clienteDiditReal.crearSesion(config, {
      vendorData: userId,
      language: idioma,
      // Sin query propia: Didit le añade `?verificationSessionId=…&status=…`, y la vuelta no decide
      // nada con eso (lo decide el webhook).
      callback: `${env.APP_URL}${ruta(idioma, "/verificacion/vuelta")}`,
      expiracionS: VERIFICACION_SESION_EXPIRA_S,
    });
  } catch (e) {
    console.error(`[verificacion] no se pudo abrir la sesión: ${sanearError(e)}`);
    return apiError("VERIFICACION_NO_ABRE", t("verificacionNoAbre"), 502);
  }

  const apuntada = await registrarSesion(prisma, {
    userId,
    diditSessionId: sesion.sessionId,
    entorno: config.entorno,
    estado: sesion.estado,
    siguiente: cuerpo.data.siguiente,
  });
  // La sesión es de OTRA cuenta: su URL no se entrega nunca (la anomalía ya quedó en el log).
  if (apuntada === "OTRA_CUENTA") {
    return apiError("VERIFICACION_NO_ABRE", t("verificacionNoAbre"), 502);
  }
  return apiOk({ url: sesion.url });
});

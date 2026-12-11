import { z } from "zod";

import { apiError, apiOk, rateLimitKey } from "@/server/http/api";
import { mutatingRoute } from "@/server/auth/mutating-route";
import { textosApi } from "@/server/http/textos-api";

export const dynamic = "force-dynamic";

/**
 * BORRAR MI CUENTA, con la sesión y la CONTRASEÑA (PBC). Quien no tiene contraseña (entró solo con
 * Google) usa el enlace por correo (`/api/auth/baja-enlace`), que además sirve a una cuenta suspendida.
 *
 * La contraseña se comprueba AQUÍ, fuera de la transacción del borrado (un argon2 dentro alargaría el
 * cerrojo del User), con un cubo POR USUARIO consumido ANTES del argon2: quien roba una sesión no puede
 * probar contraseñas sin límite. Mismo hueco del semáforo que el cambio de contraseña.
 *
 * Tras borrar: la cookie de sesión fuera (las filas ya se revocaron en la transacción) y el fichero del
 * avatar, ya confirmado el borrado.
 */
const schema = z.object({
  palabra: z.string().max(40),
  password: z.string().min(1).max(200),
  renuncia: z
    .object({
      monederoCents: z.number().int().min(0),
      boost: z.number().int().min(0),
      puntos: z.number().int().min(0),
    })
    .nullable(),
});

export const POST = mutatingRoute(
  async (req, { user, env, prisma }) => {
    const t = await textosApi(req);
    const { RATE_LIMITS } = await import("@/config/constants");
    const { rateLimit } = await import("@/server/security/rate-limit");
    const { verifyPasswordConstantTime, esArgon2Sobrecargado, ejecutarConHueco } =
      await import("@/server/auth/password");
    const { clearSessionCookie } = await import("@/server/auth/current-user");
    const { borrarCuenta, borrarFicheroAvatar, ESTADO_HTTP_BAJA } =
      await import("@/server/services/baja-cuenta");

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return apiError("BAD_REQUEST", t("cuerpoDeLaPeticionInvalido"), 400);
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) return apiError("VALIDATION", t("datosInvalidos"), 400);

    const rlKey = `baja:user:${rateLimitKey(env.AUTH_SECRET, user.userId)}`;
    try {
      const comprobada = await ejecutarConHueco(async () => {
        const rl = await rateLimit(prisma, { key: rlKey, ...RATE_LIMITS.BAJA_PASSWORD_PER_USER });
        if (!rl.allowed) return "BLOQUEADA" as const;
        const u = await prisma.user.findUnique({
          where: { id: user.userId },
          select: { passwordHash: true },
        });
        const ok = await verifyPasswordConstantTime(u?.passwordHash ?? null, parsed.data.password);
        return ok ? ("OK" as const) : ("MAL" as const);
      });
      if (comprobada === "BLOQUEADA") {
        return apiError("RATE_LIMITED", t("demasiadosIntentosIntenta"), 429);
      }
      if (comprobada === "MAL")
        return apiError("INVALID_CREDENTIALS", t("bajaClaveIncorrecta"), 403);
    } catch (e) {
      if (esArgon2Sobrecargado(e)) {
        return apiError("OVERLOADED", t("servicioOcupadoReintenta"), 503);
      }
      throw e;
    }

    const r = await borrarCuenta(prisma, {
      userId: user.userId,
      ahora: new Date(),
      palabra: parsed.data.palabra,
      renuncia: parsed.data.renuncia,
    });
    if (!r.ok)
      return apiError(r.rechazo, t(`bajaRechazo_${r.rechazo}`), ESTADO_HTTP_BAJA[r.rechazo]);

    await clearSessionCookie();
    if (r.teniaAvatar) await borrarFicheroAvatar(env.AVATARS_DIR, user.userId);
    return apiOk({ ok: true });
  },
  // CUENTA DE EMPRESA: PERMITIDA hasta el servicio, que la rechaza con su frase («escríbenos»): un
  // 403 genérico de «no participa» no le diría a quien quiere borrarse qué tiene que hacer.
  { cuentaEmpresa: "permite" },
);

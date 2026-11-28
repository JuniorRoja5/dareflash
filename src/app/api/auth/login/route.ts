import { z } from "zod";

import { apiError, apiOk, clientIp, clientIpKey, rateLimitKey } from "@/server/http/api";
import { textosApi } from "@/server/http/textos-api";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const t = await textosApi(req);
  const { env } = await import("@/config/env");
  const { RATE_LIMITS } = await import("@/config/constants");
  const { prisma } = await import("@/server/db/client");
  const { rateLimit, resetRateLimit } = await import("@/server/security/rate-limit");
  const { login } = await import("@/server/auth/login");
  const { setSessionCookie } = await import("@/server/auth/current-user");
  const { esArgon2Sobrecargado, ejecutarConHueco } = await import("@/server/auth/password");
  const { requestAccountUnlockEmail } = await import("@/server/auth/account-unlock");
  const { sanearError } = await import("@/server/observability/sanitize-error");

  const schema = z.object({
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    password: z.string().min(1).max(200), // .max evita CPU (Argon2 pre-hashea lineal al tamano)
  });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError("BAD_REQUEST", t("cuerpoDeLaPeticionInvalido"), 400);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return apiError("VALIDATION", t("datosInvalidos"), 400);
  const { email, password } = parsed.data;

  const acctKey = `login:acct:${rateLimitKey(env.AUTH_SECRET, email)}`;

  // Cubo POR IP: se consume ANTES del hueco (guardian de CPU) y se gasta INCLUSO si luego hay 503.
  // Esta BIEN y es DELIBERADO: la peticion costo algo y, sobre todo, el cubo por IP NO permite
  // bloquear una CUENTA concreta de nadie (por eso aqui SI puede gastarse en un 503). El cubo por
  // CUENTA es el que no debe gastarse en un 503 (ver mas abajo). NO muevas el de IP dentro del
  // hueco "por simetria": la asimetria es a proposito.
  const perIp = await rateLimit(prisma, {
    key: `login:ip:${clientIpKey(req, env.AUTH_SECRET)}`,
    ...RATE_LIMITS.LOGIN_PER_IP,
  });
  if (!perIp.allowed) {
    return apiError("RATE_LIMITED", t("demasiadosIntentosIntenta"), 429);
  }

  // Cubo POR CUENTA + verificacion, en un MISMO hueco del semaforo (Opcion A del hallazgo 2). Si
  // el semaforo esta saturado, el 503 salta ANTES de consumir el cubo de cuenta, asi que un
  // legitimo bajo saturacion NO se come un intento de SU cuenta (que un tercero podria usar para
  // bloquearla). El intento se cuenta DONDE se evalua; no hay refund que mantener.
  try {
    const outcome = await ejecutarConHueco(async () => {
      const perAccount = await rateLimit(prisma, {
        key: acctKey,
        ...RATE_LIMITS.LOGIN_PER_ACCOUNT,
      });
      if (!perAccount.allowed) return { tipo: "BLOQUEADA" as const };
      return { tipo: "RESULTADO" as const, result: await login(prisma, { email, password }) };
    });

    if (outcome.tipo === "BLOQUEADA") {
      // Correo de desbloqueo al dueño: FUERA del hueco (ya salimos de ejecutarConHueco) y SIN await
      // (best-effort). Meter sus escrituras DENTRO del hueco llenaria los 4 huecos de peticiones
      // RECHAZADAS escribiendo en BD bajo ataque -> el legitimo no encontraria hueco y se caeria la
      // garantia de 2a (el rechazo suelta el hueco 50-100x mas rapido PORQUE no escribe). El 429
      // uniforme se responde YA; el envio no gobierna el tiempo. (Node standalone: el event loop
      // sigue tras responder, asi que el best-effort se completa.)
      const unlockAcctKey = `unlock:acct:${rateLimitKey(env.AUTH_SECRET, email)}`;
      const unlockIpKey = `unlock:ip:${clientIpKey(req, env.AUTH_SECRET)}`;
      void requestAccountUnlockEmail(prisma, {
        email,
        appUrl: env.APP_URL,
        unlockAcctKey,
        unlockIpKey,
      }).catch((e: unknown) => {
        // NO tragar el error: si el ENCOLADO falla, no se crea el Job -> no hay FAILED -> no salta
        // el aviso al admin. Es el unico punto ciego de la vigilancia y el unico sitio donde un
        // correo puede evaporarse sin rastro. Se registra SANEADO (sin direcciones ni tokens).
        console.error(
          `[api] login: fallo al considerar el correo de desbloqueo: ${sanearError(e)}`,
        );
      });
      return apiError("RATE_LIMITED", t("demasiadosIntentosIntenta"), 429);
    }
    const result = outcome.result;
    if (!result.ok) {
      if (result.reason === "EMAIL_NOT_VERIFIED") {
        return apiError("EMAIL_NOT_VERIFIED", t("verificaTuEmail"), 403);
      }
      return apiError("INVALID_CREDENTIALS", t("credencialesInvalidas"), 401);
    }

    // Acierto: resetea el cubo de ESA cuenta (un usuario legitimo no acumula).
    await resetRateLimit(prisma, acctKey);
    // La cookie SOLO se fija ahora, tras verificar la contrasena.
    await setSessionCookie(result.session.rawToken, result.session.expires);
    // EL IDIOMA ELEGIDO (P5c1): si la cuenta no tiene y el navegador traía uno servido, se guarda el del
    // navegador; si la tiene, manda la de la cuenta. Y la cookie de preferencia queda igual a la que
    // quedó: es la que lee el proxy para la raíz `/`. Fuera del hueco: no es trabajo de argon2.
    const { preferenciaTrasEntrar } = await import("@/server/preferencia-idioma");
    await preferenciaTrasEntrar(prisma, result.userId, result.idioma);
    // DÓNDE ESTÁ (Fase 9 · P5): se guarda en la fila de la sesión, una vez. FUERA del hueco y SIN
    // await: puede esperar a que el fichero de IP termine de cargar, y ni el semáforo de argon2 ni la
    // respuesta tienen por qué pagarlo. Best-effort: si falla, la sesión queda «desconocida».
    const { ubicarSesion } = await import("@/server/geo/ubicacion");
    const { lectorIp } = await import("@/server/geo/lector-ip");
    void lectorIp()
      .then((lector) => ubicarSesion(prisma, result.session.sessionId, clientIp(req), lector))
      .catch(() => {});
    // `role` y `esCuentaEmpresa` ADITIVOS: el formulario decide el destino (destinoTrasLogin); no
    // cambian nada mas. La empresa aterriza en su portal, que es su unica puerta hasta P2.
    return apiOk({ ok: true, role: result.role, esCuentaEmpresa: result.esCuentaEmpresa });
  } catch (e) {
    if (esArgon2Sobrecargado(e)) {
      return apiError("OVERLOADED", t("servicioOcupadoReintenta"), 503);
    }
    throw e;
  }
}

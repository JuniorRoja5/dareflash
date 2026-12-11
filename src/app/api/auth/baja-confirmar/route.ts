import { z } from "zod";

import { apiError, apiOk } from "@/server/http/api";
import { textosApi } from "@/server/http/textos-api";

export const dynamic = "force-dynamic";

/**
 * CONFIRMAR EL BORRADO CON EL ENLACE DEL CORREO (PBC). El token se GASTA aquí, en el POST y dentro de
 * la transacción del borrado —nunca al abrir la página: los escáneres de correo abren los enlaces
 * solos—. Va atado a la dirección de la cuenta: el de otra no sirve, y si el borrado se niega (un cobro
 * en curso) el enlace sigue valiendo hasta que caduque.
 *
 * Sin sesión (la cuenta suspendida no tiene): en la lista EXEMPT de `tests/route-csrf.test.ts`. La
 * protección es el propio token (256 bits, un solo uso, 30 minutos) + `application/json` + la palabra
 * escrita. No hay argon2 que amplificar: un token inventado se rechaza con una lectura.
 */
const schema = z.object({
  token: z.string().min(1).max(200),
  palabra: z.string().max(40),
  renuncia: z
    .object({
      monederoCents: z.number().int().min(0),
      boost: z.number().int().min(0),
      puntos: z.number().int().min(0),
    })
    .nullable(),
});

export async function POST(req: Request) {
  const t = await textosApi(req);
  const { env } = await import("@/config/env");
  const { prisma } = await import("@/server/db/client");
  const { hashToken } = await import("@/server/auth/email-token");
  const { clearSessionCookie, getCurrentUser } = await import("@/server/auth/current-user");
  const { borrarCuenta, borrarFicheroAvatar, cuentaDelEnlace, ESTADO_HTTP_BAJA } =
    await import("@/server/services/baja-cuenta");

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError("BAD_REQUEST", t("cuerpoDeLaPeticionInvalido"), 400);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return apiError("VALIDATION", t("datosInvalidos"), 400);

  const enlaceHash = hashToken(parsed.data.token);
  const userId = await cuentaDelEnlace(prisma, enlaceHash);
  if (!userId) {
    return apiError(
      "ENLACE_NO_VALIDO",
      t("bajaRechazo_ENLACE_NO_VALIDO"),
      ESTADO_HTTP_BAJA.ENLACE_NO_VALIDO,
    );
  }

  // ¿Este navegador tiene abierta la sesión de ESA cuenta? Se mira ANTES (después ya no existe).
  const eraSuSesion = (await getCurrentUser())?.userId === userId;

  const r = await borrarCuenta(prisma, {
    userId,
    ahora: new Date(),
    palabra: parsed.data.palabra,
    renuncia: parsed.data.renuncia,
    enlaceHash,
  });
  if (!r.ok) return apiError(r.rechazo, t(`bajaRechazo_${r.rechazo}`), ESTADO_HTTP_BAJA[r.rechazo]);

  // Su cookie ya no vale (la fila se revocó). La de OTRA cuenta en este navegador no se toca.
  if (eraSuSesion) await clearSessionCookie();
  if (r.teniaAvatar) await borrarFicheroAvatar(env.AVATARS_DIR, userId);
  return apiOk({ ok: true });
}

/**
 * LA PREFERENCIA DE IDIOMA EN UNA PETICIÓN (Fase 11 · P5c1) — server-only.
 *
 * La URL manda; esto solo sirve para la raíz `/` (que lee el PROXY, de la cookie) y para el aviso de
 * «esta página está en otro idioma». Ver `lib/idioma-preferencia`.
 *
 * NI UNA CONSULTA MÁS: con sesión, la preferencia viene en el `SessionUser` (`validateSession` la lee en
 * su consulta de siempre, y `getCurrentUser` está memoizado por petición); sin sesión, de la cookie.
 */
import "server-only";

import { cookies } from "next/headers";

import type { Idioma } from "@/lib/formato";
import {
  COOKIE_IDIOMA_PREF,
  COOKIE_IDIOMA_PREF_MAX_EDAD_S,
  idiomaPreferido,
} from "@/lib/idioma-preferencia";
import type { Db } from "@/server/db/types";

import { idiomasServidosAhora } from "./idiomas-servidos";

/** La preferencia USABLE de quien mira: la de su cuenta y, si no tiene, la del navegador. */
export async function preferenciaDeLaPeticion(): Promise<Idioma | null> {
  const { getCurrentUser } = await import("@/server/auth/current-user");
  const [user, jarra, servidos] = await Promise.all([
    getCurrentUser(),
    cookies(),
    idiomasServidosAhora(),
  ]);
  return idiomaPreferido(user?.idioma ?? jarra.get(COOKIE_IDIOMA_PREF)?.value, servidos);
}

/** Deja la cookie de preferencia en `idioma` (solo desde una ruta o una acción: es una escritura). */
export async function escribirCookiePreferencia(idioma: Idioma): Promise<void> {
  (await cookies()).set(COOKIE_IDIOMA_PREF, idioma, {
    path: "/",
    sameSite: "lax",
    // Sin `httpOnly`: el selector la escribe también desde el navegador (sin sesión no hay ruta).
    httpOnly: false,
    maxAge: COOKIE_IDIOMA_PREF_MAX_EDAD_S,
  });
}

/**
 * AL ENTRAR: si la cuenta no tiene preferencia y el navegador traía una servida, se guarda la del
 * navegador; si la tiene, manda la de la cuenta. La cookie queda igual a la que quedó en la cuenta, para
 * que la raíz `/` de ESTE navegador lleve a donde dice la cuenta. Sin preferencia en ningún sitio, nada.
 */
export async function preferenciaTrasEntrar(
  db: Db,
  userId: string,
  deLaCuenta: Idioma | null,
): Promise<void> {
  const { idiomaTrasEntrar } = await import("@/server/services/idioma-usuario");
  const [jarra, servidos] = await Promise.all([cookies(), idiomasServidosAhora()]);
  const delNavegador = idiomaPreferido(jarra.get(COOKIE_IDIOMA_PREF)?.value, servidos);
  const queda = await idiomaTrasEntrar(db, userId, deLaCuenta, delNavegador);
  if (queda !== null && queda !== jarra.get(COOKIE_IDIOMA_PREF)?.value) {
    await escribirCookiePreferencia(queda);
  }
}

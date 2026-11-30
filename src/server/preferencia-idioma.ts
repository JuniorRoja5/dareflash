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

/**
 * LA PREFERENCIA QUE TRAE EL NAVEGADOR (el valor de la cookie `df-idioma-pref`), validada contra lo
 * servido. UNA sola regla para el login y para el registro (P7): al entrar se guarda en la cuenta si no
 * tenía, y al registrarse, en la cuenta nueva. Recibe el VALOR, no lee la cookie: el login la lee con
 * `cookies()` y la API del `Request` (`preferenciaDelNavegadorApi`), que es lo que tiene.
 */
export async function preferenciaDelNavegador(valor: string | undefined): Promise<Idioma | null> {
  return idiomaPreferido(valor, await idiomasServidosAhora());
}

/** La preferencia del navegador desde una ruta de la API (un `Request` pelado). */
export async function preferenciaDelNavegadorApi(req: Request): Promise<Idioma | null> {
  const { cookieDe } = await import("@/server/http/textos-api");
  return preferenciaDelNavegador(cookieDe(req, COOKIE_IDIOMA_PREF));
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
  const jarra = await cookies();
  const delNavegador = await preferenciaDelNavegador(jarra.get(COOKIE_IDIOMA_PREF)?.value);
  const queda = await idiomaTrasEntrar(db, userId, deLaCuenta, delNavegador);
  if (queda !== null && queda !== jarra.get(COOKIE_IDIOMA_PREF)?.value) {
    await escribirCookiePreferencia(queda);
  }
}

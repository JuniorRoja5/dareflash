/**
 * EL IDIOMA QUE ELIGE CADA UNO (Fase 11 · P5c1) — parte PURA: la usan el proxy, el servidor y el cliente.
 *
 * LA URL MANDA, SIEMPRE. La preferencia no cambia el idioma de ninguna página: solo decide
 *  - adónde lleva la RAÍZ `/` (y nada más: ninguna otra URL se redirige por preferencia), y
 *  - si se enseña el AVISO «esta página está en otro idioma» (que propone, nunca redirige).
 * Nunca sale de la IP ni de `Accept-Language`: sin preferencia, todo es como antes (castellano).
 *
 * Dónde vive la preferencia:
 *  - con sesión, en `User.idioma` (se lee en la MISMA consulta de `validateSession`);
 *  - y en la cookie `df-idioma-pref`, que es la que lee el PROXY (no hace E/S: no puede preguntar a la
 *    BD). Con sesión la deja igual a la de la cuenta quien la cambia: la ruta de preferencia y el login.
 *
 * Todo lo que entra se valida con UNA regla (`idiomaParaGuardar`): un idioma del catálogo. Y para USARLO
 * (llevar la raíz a él, avisar) además tiene que SERVIRSE ahora (`idiomaPreferido`): un idioma que da
 * 404 no es un destino.
 */
import { IDIOMA_PSEUDO, separarIdioma, ruta, type IdiomaDeTextos } from "./idioma-ruta";
import { IDIOMAS, type Idioma } from "./formato";

/** La cookie de la preferencia (también sin sesión). No es secreta ni identifica a nadie. */
export const COOKIE_IDIOMA_PREF = "df-idioma-pref";
export const COOKIE_IDIOMA_PREF_MAX_EDAD_S = 60 * 60 * 24 * 365;

/**
 * Cada idioma, nombrado EN SU PROPIO IDIOMA (decisión de Junior, 24 nov): quien no lee la página tiene
 * que encontrar el suyo. Por eso no está en el diccionario: no se traduce.
 */
export const NOMBRE_PROPIO_IDIOMA: Record<Idioma, string> = {
  es: "Español",
  en: "English",
  de: "Deutsch",
};

/** El código que enseña el botón de la barra (`ES`). El pseudo-idioma de desarrollo, como `XX`. */
export const codigoDeIdioma = (idioma: IdiomaDeTextos): string => idioma.toUpperCase();

/** LA regla de entrada y de lectura: un idioma del catálogo, o `null`. Nada se corrige ni se deduce. */
export function idiomaParaGuardar(valor: unknown): Idioma | null {
  return typeof valor === "string" && (IDIOMAS as readonly string[]).includes(valor)
    ? (valor as Idioma)
    : null;
}

/** La preferencia que se puede USAR: del catálogo Y servida ahora. Si no, `null` (= sin preferencia). */
export function idiomaPreferido(valor: unknown, servidos: readonly Idioma[]): Idioma | null {
  const i = idiomaParaGuardar(valor);
  return i !== null && servidos.includes(i) ? i : null;
}

/**
 * LOS IDIOMAS QUE SE SIRVEN: en producción, los publicados (`IDIOMAS_PUBLICADOS`); en DESARROLLO, todo el
 * catálogo, para poder construir y probar el selector antes de publicar (P5c1: `en`/`de` aún dicen lo
 * mismo que el castellano). Quien llama dice si es desarrollo: aquí no se lee el entorno.
 */
export function idiomasServidos(
  publicados: readonly Idioma[],
  esDesarrollo: boolean,
): readonly Idioma[] {
  return esDesarrollo ? IDIOMAS : publicados;
}

/** El `document.cookie` de la preferencia. Sin `httpOnly` (la escribe también el navegador). */
export function cookieDeIdiomaPref(idioma: Idioma): string {
  return `${COOKIE_IDIOMA_PREF}=${idioma}; path=/; max-age=${COOKIE_IDIOMA_PREF_MAX_EDAD_S}; samesite=lax`;
}

/**
 * LA MISMA PÁGINA EN OTRO IDIOMA: la ruta sin su prefijo, con el del destino, y con su query y su ancla
 * TAL CUAL. Elegir idioma no lleva a otra parte ni pierde dónde estabas (`/retos?pagina=3` en inglés es
 * `/en/retos?pagina=3`). Con el pseudo-idioma, igual que con cualquier otro.
 */
export function rutaEnIdioma(
  donde: { pathname: string; search?: string; hash?: string },
  destino: IdiomaDeTextos,
): string {
  const resto = separarIdioma(donde.pathname).resto;
  return ruta(destino, `${resto}${donde.search ?? ""}${donde.hash ?? ""}`);
}

/**
 * ¿Se avisa? Solo si hay una preferencia USABLE y la página está en OTRO idioma. En el pseudo-idioma
 * (solo desarrollo) no: nadie lo prefiere.
 */
export function hayQueAvisar(idiomaPagina: IdiomaDeTextos, preferido: Idioma | null): boolean {
  return preferido !== null && idiomaPagina !== IDIOMA_PSEUDO && idiomaPagina !== preferido;
}

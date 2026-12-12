/**
 * EL CORREO DE SOPORTE EN UNA FRASE (PBC) — la parte PURA, sin React ni servidor.
 *
 * ┌─ EL FALLO QUE CIERRA ─────────────────────────────────────────────────────────────────────────────┐
 * │ La app decía «escríbenos» en una veintena de frases y no había NINGUNA dirección en ningún sitio. │
 * │ Con el borrado de cuenta dejó de ser un detalle: el equipo, las empresas, un saldo en revisión y  │
 * │ una cuenta suspendida solo pueden pedir que se borre su cuenta escribiendo, y no sabían adónde.   │
 * └───────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * Una frase que pide escribir lleva el hueco `{soporte}` donde va la dirección: «Escríbenos a {soporte}
 * y lo hacemos contigo». `t()` NO lo rellena (no es un parámetro: ni se pasa ni se puede olvidar), y
 * quien pinta decide qué poner:
 *  - en PANTALLA, `TextoConSoporte` (components/soporte) lo cambia por `EnlaceSoporte`, un `mailto:`
 *    con el asunto del caso;
 *  - FUERA de la pantalla (la respuesta de la API, un correo, el texto de un aviso), `conCorreoDeSoporte`
 *    (server/soporte) lo cambia por la dirección, en texto.
 * Lo fija `tests/soporte-censo`: ninguna frase de los diccionarios pide escribir sin el hueco.
 */

/** El hueco de la dirección en una plantilla. */
export const HUECO_SOPORTE = "{soporte}";

/**
 * LOS CASOS, para el asunto del correo (`soporte.asunto_<CASO>` en el diccionario): quien lo recibe sabe
 * de qué va antes de abrirlo, y quien escribe no tiene que pensarlo.
 */
export const CASOS_SOPORTE = [
  "GENERAL",
  "BORRAR_CUENTA",
  "COBRO",
  "IDENTIDAD",
  "EMPRESA",
  "PRIVACIDAD",
] as const;
export type CasoSoporte = (typeof CASOS_SOPORTE)[number];

/** El `mailto:` con su asunto (codificado: un asunto con espacios o tildes es una URL válida). */
export function mailtoSoporte(email: string, asunto: string): string {
  return `mailto:${email}?subject=${encodeURIComponent(asunto)}`;
}

/** Un trozo de frase: texto, o el sitio donde va la dirección. */
export type TrozoSoporte = string | { soporte: true };

/**
 * La frase en trozos, cortada donde va la dirección: el HUECO (lo que dice el diccionario) o la
 * DIRECCIÓN YA PUESTA (lo que devuelve la API, que la rellena en el servidor). Las dos marcas son
 * exactas —el hueco es un literal y la dirección es la misma que configura el servidor—: no se adivina
 * nada con una expresión de «parece un correo».
 */
export function trozosConSoporte(texto: string, email: string): TrozoSoporte[] {
  const marcas = email ? [HUECO_SOPORTE, email] : [HUECO_SOPORTE];
  const trozos: TrozoSoporte[] = [];
  let resto = texto;
  for (;;) {
    let pos = -1;
    let largo = 0;
    for (const m of marcas) {
      const i = resto.indexOf(m);
      if (i !== -1 && (pos === -1 || i < pos)) {
        pos = i;
        largo = m.length;
      }
    }
    if (pos === -1) break;
    if (pos > 0) trozos.push(resto.slice(0, pos));
    trozos.push({ soporte: true });
    resto = resto.slice(pos + largo);
  }
  if (resto) trozos.push(resto);
  return trozos;
}

/** La frase con la dirección en TEXTO, donde no se puede pintar un enlace. */
export function rellenarSoporte(texto: string, email: string): string {
  return texto.split(HUECO_SOPORTE).join(email);
}

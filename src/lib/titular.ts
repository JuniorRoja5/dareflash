/**
 * EL TITULAR DE DISPLAY NO PARTE PALABRAS (Fase 11 · PU2) — parte PURA.
 *
 * Un titular grande de la familia display (el del hero de la portada) NUNCA corta una palabra, en ningún
 * idioma ni ancho: si la palabra más ancha no cabe, se reduce la LETRA. Para eso su tamaño se calcula con
 * el ancho de su columna (`cqi`) dividido por lo que mide esa palabra en `em`, que sale de aquí.
 *
 * El servidor no tiene la fuente, así que se SUMA letra a letra con una tabla MEDIDA en el navegador: el
 * ancho de cada carácter de la fuente de display (Archivo a «wght» 860, «wdth» 130), en `em`. Con ella,
 * «Gewinne» da 5,62 em y «Challenge» 6,33, lo mismo que mide el navegador; con un factor fijo por letra,
 * o se quedaba corto en alemán (la «w» y la «G» son anchas) o encogía el castellano de más. Un carácter
 * fuera de la tabla cuenta como `ANCHO_DESCONOCIDO`, el de una mayúscula ancha. `MARGEN`, por el redondeo.
 *
 * Si cambia la fuente o su peso/anchura, se vuelve a medir: lo exige `MEDIDA_DE_LA_TABLA`. Quien confirma que
 * ninguna palabra se parte ni se sale, en es/en/de y a 320–1440, es el rastreo en el navegador.
 */

/**
 * CON QUÉ SE MIDIÓ la tabla (PU2): la huella (sha256) de cada fichero de Archivo del repositorio y los
 * ajustes de peso y anchura del titular del hero. La tabla es una MEDIDA de esa fuente con esos ajustes:
 * si cambia un fichero o un ajuste, sigue «en verde» sin describir ya lo que se pinta (el fallo de
 * `logo-cabe` en la PM2). `tests/titular-display` compara esto con los ficheros reales y con el estilo
 * del `h1`: si no coinciden, rojo con «vuelve a medir ANCHO_LETRA_EM».
 */
export const MEDIDA_DE_LA_TABLA = {
  ficheros: {
    "archivo-latin.woff2": "4c98b9d490d1698ec95f2ff17a6c7d0e72691864c0c5d7bc2a2c161b45afe5ad",
    "archivo-latin-ext.woff2": "a75c792f980dc1dbe0e85efb721808267e32d2e7ef6c4a99d525c842d8712a08",
    "archivo-vietnamese.woff2": "e65711486b93fdc7683ea3c64e713fa0224a93e444ec97e323917e61ebd17772",
  },
  wght: 860,
  wdth: 130,
} as const;

/** El ancho de cada carácter de la fuente de display, en `em` (medido en Chrome). */
export const ANCHO_LETRA_EM: Readonly<Record<string, number>> = {
  "!": 0.378,
  '"': 0.568,
  $: 0.732,
  "%": 1.152,
  "&": 1.039,
  "(": 0.382,
  ")": 0.382,
  ",": 0.368,
  "-": 0.416,
  ".": 0.368,
  "0": 0.801,
  "1": 0.72,
  "2": 0.799,
  "3": 0.804,
  "4": 0.804,
  "5": 0.803,
  "6": 0.806,
  "7": 0.734,
  "8": 0.818,
  "9": 0.806,
  ":": 0.36,
  ";": 0.368,
  "?": 0.732,
  "@": 1.245,
  A: 0.946,
  B: 0.924,
  C: 0.94,
  D: 0.933,
  E: 0.861,
  F: 0.804,
  G: 1.012,
  H: 1.001,
  I: 0.386,
  J: 0.752,
  K: 0.973,
  L: 0.773,
  M: 1.166,
  N: 0.999,
  O: 1.01,
  P: 0.863,
  Q: 1.01,
  R: 0.939,
  S: 0.876,
  T: 0.865,
  U: 0.981,
  V: 0.924,
  W: 1.223,
  X: 0.952,
  Y: 0.947,
  Z: 0.869,
  a: 0.795,
  b: 0.783,
  c: 0.794,
  d: 0.783,
  e: 0.799,
  f: 0.478,
  g: 0.785,
  h: 0.775,
  i: 0.332,
  j: 0.33,
  k: 0.757,
  l: 0.332,
  m: 1.187,
  n: 0.775,
  o: 0.798,
  p: 0.783,
  q: 0.783,
  r: 0.501,
  s: 0.732,
  t: 0.527,
  u: 0.775,
  v: 0.732,
  w: 1.131,
  x: 0.804,
  y: 0.732,
  z: 0.675,
  "¡": 0.378,
  "«": 0.634,
  "»": 0.634,
  "¿": 0.732,
  Á: 0.946,
  Ä: 0.946,
  É: 0.861,
  Í: 0.386,
  Ñ: 0.999,
  Ó: 1.01,
  Ö: 1.01,
  Ú: 0.981,
  Ü: 0.981,
  ß: 0.789,
  á: 0.795,
  ä: 0.795,
  é: 0.799,
  í: 0.332,
  ñ: 0.775,
  ó: 0.798,
  ö: 0.798,
  ú: 0.775,
  ü: 0.775,
  "–": 0.625,
  "—": 1.25,
  "“": 0.587,
  "”": 0.587,
  "„": 0.587,
  "€": 0.811,
};

/** Un carácter que no está en la tabla: como una mayúscula ancha, para no quedarse corto. */
export const ANCHO_DESCONOCIDO = 1.05;

/** Margen sobre lo sumado (redondeos, ajuste entre letras). */
export const MARGEN = 1.04;

/** Lo que mide una palabra en `em` con la fuente de display. Un guion blando no ocupa. */
export function emDePalabra(palabra: string): number {
  let em = 0;
  for (const c of palabra.replace(/\u00AD/g, "")) em += ANCHO_LETRA_EM[c] ?? ANCHO_DESCONOCIDO;
  return em;
}

/**
 * Lo que mide la palabra MÁS ANCHA del texto, en `em`, con su margen: lo que tiene que caber entero en
 * una línea del titular. Las palabras se separan por espacios; los signos pegados cuentan («verdad.»).
 */
export function emDeLaPalabraMasAncha(texto: string): number {
  let max = 0;
  for (const p of texto.split(/\s+/)) max = Math.max(max, emDePalabra(p));
  return Math.round(max * MARGEN * 1000) / 1000;
}

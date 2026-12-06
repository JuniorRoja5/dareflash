/**
 * PLANTILLA de marca para correos transaccionales — SOLO presentacion (genera el `html` de un
 * `EmailMessage`; el `text` de cada correo se sigue escribiendo a mano en su builder, sin tocar).
 * Compartida por verificacion y desbloqueo para que los dos correos usen el MISMO lenguaje visual
 * (fondo void, UNA accion en el verde de marca, tipografia display) sin duplicar el maquetado.
 *
 * Reglas de un email que sobrevive a un cliente de correo real:
 *  - Tablas + estilos INLINE (nada de <style> de bloque: Gmail/Outlook los recortan o ignoran).
 *  - Sin webfonts externas: pila de sistema (Arial/Helvetica). El peso 800 + mayusculas imita el
 *    caracter de Archivo Expanded sin depender de que la fuente cargue.
 *  - `bgcolor` ademas de `background-color` (Outlook de escritorio ignora el CSS del atributo).
 *  - `color-scheme`/`supported-color-schemes` fijan el tema: el fondo YA es oscuro a proposito
 *    (brief: "el producto es oscuro siempre"), asi que no debe invertirse en Gmail/Apple Mail dark.
 *  - El enlace va SIEMPRE visible como texto plano bajo el boton: si el cliente bloquea el boton
 *    (o los estilos), el usuario puede copiarlo igualmente.
 */
import "server-only";
import { MARCA } from "@/config/marca";
import type { Idioma } from "@/lib/formato";
import { ruta } from "@/lib/idioma-ruta";
import { diccionario, type NombreEspacio, type Textos } from "@/textos/diccionarios";
import { crearT, type FuncionT } from "@/textos/plantilla";

/**
 * LOS TEXTOS DE UN CORREO, en el idioma del DESTINATARIO (P7). Desde `diccionarios`, que no lee la
 * petición: un correo se compone también desde la API y desde el worker, donde no hay página (y el
 * censo de la P5b3 prohíbe que la API llegue a las cabeceras de idioma).
 */
export function textosCorreo<N extends NombreEspacio>(
  idioma: Idioma,
  espacio: N,
): FuncionT<Textos[N]> {
  return crearT(diccionario(idioma)[espacio], idioma);
}

/**
 * EL ENLACE DE UN CORREO, en el idioma del destinatario: `/en/verify?…`, `/de/restablecer?…` (P7). En
 * castellano, sin prefijo, como siempre: los enlaces de los correos ya enviados siguen valiendo.
 */
export function enlaceCorreo(
  appUrl: string,
  idioma: Idioma,
  rutaSinIdioma: string,
  parametros: Record<string, string> = {},
): string {
  const url = new URL(ruta(idioma, rutaSinIdioma), appUrl);
  for (const [k, v] of Object.entries(parametros)) url.searchParams.set(k, v);
  return url.toString();
}

// Mismos valores que --df-* en globals.css, en HEX literal (los emails no leen custom properties).
// Que sigan siendo los mismos NO se confia: lo comprueba `tests/marca-hex-duplicados.test.ts`, que
// es lo que impide que un repintado cambie el producto y deje los correos con el color de antes.
const COLOR = {
  void: "#070b08",
  surface: "#0f1511",
  // Aproximacion SOLIDA de --df-line (rgb 255 255 255 / 0.1) compuesta sobre `surface`, porque en un
  // correo no hay composicion fiable. Calculada, no a ojo: 0,1*255 + 0,9*(15,21,17) = (39,44,41).
  // Si cambia `surface`, este cambia con el — por eso va el calculo escrito y no solo el resultado.
  line: "#272c29",
  text: "#f2f4f7",
  textDim: "#8d95a3",
  textFaint: "#5b6270",
  action: "#2be84b",
} as const;

const FUENTE = "Arial, Helvetica, sans-serif";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export interface PlantillaCorreoInput {
  /** Texto de previsualizacion (inbox preview); oculto en el cuerpo. */
  preheader: string;
  /** Titular (h1) de la tarjeta. */
  titulo: string;
  /** Parrafo de introduccion, antes del boton. */
  intro: string;
  /** UNICA accion del correo: boton SOLIDO de --df-action con texto --df-void encima (mismo lenguaje
   * que el CTA principal de /entrar; el texto va oscuro porque el relleno es un verde brillante).
   * OPCIONAL (PV3): un correo que no tiene nada que ofrecer (la verificacion sin intentos) no lleva
   * boton ni el enlace de debajo; un boton que lleva a una pantalla sin accion seria mentir. */
  cta?: { texto: string; href: string };
  /** Parrafos adicionales tras el boton (caducidad, avisos de seguridad), en orden. */
  notas: string[];
}

/**
 * EL LOGOTIPO DEL CORREO, a dos tonos: la última palabra de la marca (la que empieza por mayúscula al
 * final: «Revol» + «Flash») en el color de la acción, y el resto en el de texto. SALE DE `MARCA`: estuvo
 * escrito a mano, partido en dos por un `<span>`, y sobrevivió al cambio de nombre, porque partido por
 * una etiqueta ningún buscador de texto lo veía (Fase 11 · PM2). Una marca de una sola palabra va
 * entera en el color de texto.
 */
function logotipoCorreo(): string {
  const corte = MARCA.search(/[A-Z][^A-Z]*$/);
  const [inicio, final] = corte > 0 ? [MARCA.slice(0, corte), MARCA.slice(corte)] : [MARCA, ""];
  const resalte = final ? `<span style="color:${COLOR.action};">${escapeHtml(final)}</span>` : "";
  return `${escapeHtml(inicio)}${resalte}`;
}

/**
 * Compone el HTML de marca de un correo transaccional a partir de su contenido, en `idioma` (P7: el
 * `lang`, y el pie común del diccionario). TODO lo que entra se ESCAPA: un título de reto o un nombre
 * con `<script>` sale como texto.
 */
export function renderCorreoHtml(input: PlantillaCorreoInput, idioma: Idioma): string {
  const t = textosCorreo(idioma, "correos");
  const href = input.cta ? escapeHtml(input.cta.href) : null;
  const notas = input.notas
    .map(
      (nota) =>
        `<p style="margin:0 0 10px;font-family:${FUENTE};font-size:13px;line-height:1.6;color:${COLOR.textDim};">${escapeHtml(nota)}</p>`,
    )
    .join("");

  return `<!doctype html>
<html lang="${idioma}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="supported-color-schemes" content="dark">
<title>${escapeHtml(input.titulo)}</title>
</head>
<body style="margin:0;padding:0;background-color:${COLOR.void};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(input.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLOR.void}" style="background-color:${COLOR.void};">
<tr>
<td align="center" style="padding:40px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLOR.surface}" style="max-width:600px;background-color:${COLOR.surface};border:1px solid ${COLOR.line};border-radius:8px;">
<tr>
<td style="padding:32px 32px 4px;">
<p style="margin:0;font-family:${FUENTE};font-size:20px;font-weight:800;letter-spacing:0.06em;color:${COLOR.text};text-transform:uppercase;">${logotipoCorreo()}</p>
</td>
</tr>
<tr>
<td style="padding:24px 32px 0;">
<h1 style="margin:0 0 12px;font-family:${FUENTE};font-size:24px;line-height:1.3;font-weight:800;color:${COLOR.text};">${escapeHtml(input.titulo)}</h1>
<p style="margin:0 0 28px;font-family:${FUENTE};font-size:15px;line-height:1.6;color:${COLOR.textDim};">${escapeHtml(input.intro)}</p>
</td>
</tr>
${
  input.cta && href
    ? `<tr>
<td align="left" style="padding:0 32px 24px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0">
<tr>
<td align="center" bgcolor="${COLOR.action}" style="background-color:${COLOR.action};border-radius:4px;">
<a href="${href}" style="display:inline-block;padding:14px 30px;font-family:${FUENTE};font-size:15px;font-weight:700;color:${COLOR.void};text-decoration:none;border-radius:4px;">${escapeHtml(input.cta.texto)}</a>
</td>
</tr>
</table>
</td>
</tr>
<tr>
<td style="padding:0 32px 24px;">
<p style="margin:0 0 4px;font-family:${FUENTE};font-size:13px;line-height:1.6;color:${COLOR.textDim};">${escapeHtml(t("pieEnlace"))}</p>
<p style="margin:0;font-family:${FUENTE};font-size:13px;line-height:1.6;word-break:break-all;"><a href="${href}" style="color:${COLOR.action};text-decoration:underline;">${href}</a></p>
</td>
</tr>
`
    : ""
}<tr>
<td style="padding:20px 32px 0;border-top:1px solid ${COLOR.line};">
<div style="padding-top:20px;">
${notas}
</div>
</td>
</tr>
<tr>
<td style="padding:8px 32px 32px;">
<p style="margin:0;font-family:${FUENTE};font-size:12px;line-height:1.6;color:${COLOR.textFaint};">${MARCA} &middot; ${escapeHtml(t("pieLema"))}</p>
</td>
</tr>
</table>
</td>
</tr>
</table>
</body>
</html>`;
}

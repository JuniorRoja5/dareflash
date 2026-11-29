/**
 * EL DICCIONARIO DE CADA IDIOMA (Fase 11) — server-only, y SIN leer la petición.
 *
 * Vive aparte de `textos/servidor` (que pregunta el idioma a las cabeceras que pone el proxy) para que
 * la API lo use sin tocar esas cabeceras: `/api` no pasa por el proxy, así que ahí `x-df-idioma` llega
 * tal cual la mande el cliente (P5b3). La API elige el idioma por la cookie `df-idioma`
 * (`server/http/textos-api`).
 */
import "server-only";

import type { Idioma } from "@/lib/formato";
import { IDIOMA_PSEUDO, type IdiomaDeTextos } from "@/lib/idioma-ruta";

import { de } from "./de";
import { en } from "./en";
import { es } from "./es";
import { crearT, type Diccionario, type FuncionT } from "./plantilla";
import { pseudoDiccionario } from "./pseudo";

export type Textos = typeof es;
export type NombreEspacio = Exclude<keyof Textos, "__idioma">;

/**
 * Los tres idiomas (Fase 11 · P5c2). `en` y `de` cumplen la forma del castellano por
 * `satisfies Diccionario<typeof es>` (una clave que falta o sobra no compila) y sus piezas —parámetros
 * y marcas— las fija `tests/textos-traducciones`. Se SIRVEN según `IDIOMAS_PUBLICADOS`: este mapa no
 * publica nada por sí mismo.
 */
/**
 * Un diccionario traducido COMO `Textos`. `Textos` es el tipo LITERAL del castellano (de él salen las
 * claves y los parámetros de `t`), así que ninguna traducción es `typeof es` al pie de la letra; su FORMA
 * —mismas claves, plurales donde los hay— ya la exige su `satisfies Diccionario<typeof es>`, y esto solo
 * lo dice una vez en vez de en cada uso.
 */
const comoTextos = (d: Diccionario<typeof es>): Textos => d as unknown as Textos;

const DICCIONARIOS: Record<Idioma, Textos> = { es, en: comoTextos(en), de: comoTextos(de) };

let pseudo: Textos | null = null;
export function diccionario(idioma: IdiomaDeTextos): Textos {
  if (idioma === IDIOMA_PSEUDO) return (pseudo ??= pseudoDiccionario(es));
  return DICCIONARIOS[idioma];
}

/**
 * La `t` de un espacio en CASTELLANO FIJO, para lo que redacta el servidor para el PANEL (que no se
 * traduce) con la misma frase que el resto de la app (la zona de una campaña, P5b3).
 */
export function textosEnCastellano<N extends NombreEspacio>(espacio: N): FuncionT<Textos[N]> {
  return crearT(diccionario("es")[espacio], "es");
}

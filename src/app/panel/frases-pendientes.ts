/**
 * LAS FRASES DE LAS INSIGNIAS DE PENDIENTES DEL PANEL (PQA) — server-only (lee el diccionario).
 *
 * La cabecera decía «1 cosas esperan una decisión» y cada sección «1 pendientes en …»: el plural se
 * escribía a mano con la forma de «muchos». Ahora sale del mecanismo de plurales de los textos
 * (`{ one, other }`), en el idioma del equipo, como todo el panel. Se compone en el SERVIDOR porque la
 * barra del panel es de cliente y un diccionario no llega al cliente.
 */
import "server-only";

import { pendientesDeSeccion, totalPendientes, type PendientesPanel } from "@/lib/pendientes-panel";
import { textosEnIdioma } from "@/textos/servidor";

import { IDIOMA_PANEL } from "./formato-panel";
import { seccionesPara } from "./secciones";

export type FrasesPendientes = {
  /** El total, para el lector de pantalla de la insignia de la cabecera. */
  total: string;
  /** La palabra visible junto a esa insignia («pendiente» / «pendientes»). */
  palabra: string;
  /** La frase de la insignia de cada sección que ve ese rol, por `href`. */
  porSeccion: Record<string, string>;
};

export function frasesPendientes(rol: string, pendientes: PendientesPanel): FrasesPendientes {
  const t = textosEnIdioma("panelPendientes", IDIOMA_PANEL);
  const total = totalPendientes(pendientes, rol);
  return {
    total: t("total", { n: total }),
    palabra: t("palabra", { n: total }),
    porSeccion: Object.fromEntries(
      seccionesPara(rol).map((s) => [
        s.href,
        t("seccion", { n: pendientesDeSeccion(s.href, pendientes, rol), seccion: s.label }),
      ]),
    ),
  };
}

/**
 * LAS FRASES DE LA PUERTA DE IDENTIDAD, DEL ESPACIO `api` (PV3) — server-only.
 *
 * Las pantallas de verificación y el botón de participar dicen lo mismo que la API para lo mismo
 * («tienes que verificarte», «sin intentos», «no disponible»…). Se leen del diccionario de la API en el
 * idioma de la página y viajan por prop: no hay una segunda copia de ninguna frase.
 */
import "server-only";

import type { FrasesIdentidadApi } from "@/lib/verificacion-vista";
import { textos } from "@/textos/servidor";

export async function frasesIdentidadApi(): Promise<FrasesIdentidadApi> {
  const t = await textos("api");
  return {
    requerida: t("verificacionRequerida"),
    menor: t("identidadNoHabilitada"),
    duplicada: t("documentoEnOtraCuenta"),
    noDisponible: t("verificacionNoDisponible"),
    limite: t("limiteVerificaciones"),
    yaVerificado: t("yaVerificado"),
    noAbre: t("verificacionNoAbre"),
  };
}

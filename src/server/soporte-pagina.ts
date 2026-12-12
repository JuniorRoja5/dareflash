/**
 * LO QUE BAJA EL LAYOUT RAÍZ AL `SoporteProvider` (PBC): la dirección y el asunto de cada caso, en el
 * idioma de la página. Aparte de `server/soporte` para que la API (que solo rellena la dirección) no
 * arrastre los textos de la petición.
 */
import "server-only";

import type { DatosSoporte } from "@/components/soporte";
import { CASOS_SOPORTE, type CasoSoporte } from "@/lib/soporte";
import { textos } from "@/textos/servidor";

import { correoSoporte } from "./soporte";

export async function datosSoporteDeLaPeticion(): Promise<DatosSoporte> {
  const t = await textos("soporte");
  const asuntos = Object.fromEntries(
    CASOS_SOPORTE.map((caso) => [caso, t(`asunto_${caso}`)]),
  ) as Record<CasoSoporte, string>;
  return { email: await correoSoporte(), asuntos };
}

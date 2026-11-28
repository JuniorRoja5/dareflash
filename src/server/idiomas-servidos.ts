/**
 * LOS IDIOMAS QUE SE SIRVEN EN ESTA PETICIÓN (Fase 11 · P5c1) — server-only.
 *
 * En producción, `IDIOMAS_PUBLICADOS` (hoy, solo «es»); en desarrollo, todo el catálogo, para construir y
 * probar el selector antes de publicar. Lo que el usuario puede ELEGIR sale de aquí: con un solo idioma
 * servido no hay nada que elegir y el selector no se pinta. El `hreflang` NO: lista solo los publicados.
 * Se lee por petición (`env` con import dinámico), nunca al importar: el build no tiene entorno.
 */
import "server-only";

import { IDIOMAS_PUBLICADOS } from "@/config/constants";
import type { Idioma } from "@/lib/formato";
import { idiomasServidos } from "@/lib/idioma-preferencia";

export async function idiomasServidosAhora(): Promise<readonly Idioma[]> {
  const { env } = await import("@/config/env");
  return idiomasServidos(IDIOMAS_PUBLICADOS, env.NODE_ENV === "development");
}

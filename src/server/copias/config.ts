/**
 * La configuración de las copias desde `env` (PBK). Las cuatro variables van juntas (lo exige `env.ts`):
 * aquí, o están y hay configuración, o no hay (`null`) y quien la pide decide qué hacer (el worker no
 * revisa nada; el proceso de copias se niega a arrancar).
 */
import "server-only";

import type { Env } from "@/config/env";

import { almacenBunny, type AlmacenCopias } from "./almacen";

export interface ConfigCopias {
  zona: string;
  host: string;
  claveZona: string;
  /** `COPIAS_CLAVE`, la del cifrado. */
  clave: string;
}

export function configCopias(
  e: Pick<Env, "COPIAS_BUNNY_ZONA" | "COPIAS_BUNNY_HOST" | "COPIAS_BUNNY_CLAVE" | "COPIAS_CLAVE">,
): ConfigCopias | null {
  if (!e.COPIAS_BUNNY_ZONA || !e.COPIAS_BUNNY_HOST || !e.COPIAS_BUNNY_CLAVE || !e.COPIAS_CLAVE) {
    return null;
  }
  return {
    zona: e.COPIAS_BUNNY_ZONA,
    host: e.COPIAS_BUNNY_HOST,
    claveZona: e.COPIAS_BUNNY_CLAVE,
    clave: e.COPIAS_CLAVE,
  };
}

/** El destino real, por HTTPS al host de la región. */
export function almacenDeConfig(c: ConfigCopias): AlmacenCopias {
  return almacenBunny({ base: `https://${c.host}`, zona: c.zona, clave: c.claveZona });
}

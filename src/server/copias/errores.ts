/**
 * EL ERROR DE LAS COPIAS (PBK): un `tipo` cerrado (lo que lee el aviso y los tests) y un mensaje en
 * castellano que ya va limpio. Ningún mensaje de este módulo lleva una contraseña ni una clave: los
 * escribe este código, no se copian de lo que devuelve Bunny o un proceso. De un proceso solo se toma su
 * stderr, y ni `mariadb-dump`, ni `mariadb`, ni `gpg` escriben la contraseña en él (la reciben por un
 * fichero 0600 o por la entrada estándar, nunca por la línea de órdenes). Aun así, `limpiarSalida` la
 * tacha si apareciera.
 */
import "server-only";

export const TIPOS_FALLO_COPIA = [
  "CONFIG",
  "OCUPADO",
  "DISCO",
  "VOLCADO",
  "CIFRADO",
  "SUBIDA",
  "VERIFICACION",
  "NO_HAY_COPIA",
  "BD_EXISTE",
  "DESCIFRADO_CLAVE",
  "DESCIFRADO_ALTERADO",
  "DESCIFRADO",
  "CARGA",
  "RECUENTO",
  "MIGRACIONES",
  "RESULTADO",
] as const;
export type TipoFalloCopia = (typeof TIPOS_FALLO_COPIA)[number];

export class ErrorCopia extends Error {
  constructor(
    readonly tipo: TipoFalloCopia,
    message: string,
  ) {
    super(message);
    this.name = "ErrorCopia";
  }
}

/**
 * La salida de error de un proceso, recortada (las últimas líneas) y con los secretos tachados. Los
 * secretos se pasan explícitamente: lo que no se conoce no se puede tachar, así que esto es la segunda
 * red, no la primera.
 */
export function limpiarSalida(texto: string, secretos: readonly string[], maxLineas = 5): string {
  let t = texto;
  for (const s of secretos) if (s) t = t.split(s).join("[oculto]");
  return t.trim().split("\n").slice(-maxLineas).join(" | ");
}

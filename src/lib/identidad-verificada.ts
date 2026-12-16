/**
 * LA PUERTA DE IDENTIDAD (PV1), PURA. Decide UNA vez, para todo el producto, si una cuenta puede
 * PARTICIPAR en un reto con premio y COBRAR. La llaman la puerta del reto (`motivoDeBloqueoDelReto`,
 * en `server/services/participacion`) y la del dinero (`puedeCobrar`, en
 * `server/identidad-verificada`), cada una con la fila de `User` que ya leía: aquí no se consulta nada.
 *
 * ┌─ CERRADA POR DEFECTO ──────────────────────────────────────────────────────────────────────────┐
 * │ Encendida (`exigida`), SOLO habilita una aprobación explícita, del MISMO entorno de Didit que el  │
 * │ configurado y sin `identidadMenorEn`. Todo lo demás —sin aprobación, aprobación de otro entorno, │
 * │ aprobación sin entorno, configuración incompleta— es «no». Apagada, no decide nada: todo pasa.    │
 * └───────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * EL ORDEN DE LOS MOTIVOS: `MENOR` primero (es definitivo y es la verdad, esté o no configurado Didit),
 * luego `DOCUMENTO_EN_OTRA_CUENTA` (PDC: el documento aprobado ya es de otra cuenta viva; también es la
 * verdad y gana a cualquier aprobación), luego `NO_DISPONIBLE` (no se le puede pedir a nadie que se verifique si no hay con qué) y por último
 * `SIN_VERIFICAR`. Una aprobación de OTRO entorno se presenta como `SIN_VERIFICAR`: para la persona es
 * lo mismo —tiene que verificarse aquí— y el detalle del entorno no le sirve de nada.
 *
 * NO LEE la edad declarada (`birthDate`): esa no autoriza nada (`tests/edad-no-es-verificacion`).
 */
import type { EntornoDidit } from "@/config/constants";

/** Por qué una cuenta no está habilitada. Unión cerrada: cada uno tiene su código y su texto. */
export type MotivoIdentidad =
  | "SIN_VERIFICAR"
  | "MENOR"
  | "NO_DISPONIBLE"
  /** PDC: Didit aprobó un documento que ya es de OTRA cuenta viva (`User.identidadDuplicadaEn`). */
  | "DOCUMENTO_EN_OTRA_CUENTA";

/** Lo ÚNICO que la puerta lee de `User`. Va en el `select` que cada camino ya hacía. */
export interface FilaIdentidad {
  identidadAprobadaId: string | null;
  identidadAprobadaEntorno: string | null;
  identidadMenorEn: Date | null;
  identidadDuplicadaEn: Date | null;
}

/** El `select` de esas columnas, para no escribirlo a mano en cada sitio. */
export const SELECT_IDENTIDAD = {
  identidadAprobadaId: true,
  identidadAprobadaEntorno: true,
  identidadMenorEn: true,
  identidadDuplicadaEn: true,
} as const;

/** Una cuenta sin nada verificado: lo que se decide cuando no hay fila que leer. */
export const FILA_SIN_IDENTIDAD: FilaIdentidad = {
  identidadAprobadaId: null,
  identidadAprobadaEntorno: null,
  identidadMenorEn: null,
  identidadDuplicadaEn: null,
};

export interface ConfigIdentidad {
  /** `VERIFICACION_IDENTIDAD_EXIGIDA`: la puerta encendida. */
  exigida: boolean;
  /** `verificacionDisponible()`: Didit configurado (y el cifrado del nombre). */
  disponible: boolean;
  /** `DIDIT_ENTORNO`, o `null` si no está puesto. */
  entorno: EntornoDidit | null;
}

export type Habilitacion =
  | { participa: true; cobra: true; motivo: null }
  | { participa: false; cobra: false; motivo: MotivoIdentidad };

const HABILITADA: Habilitacion = { participa: true, cobra: true, motivo: null };
const no = (motivo: MotivoIdentidad): Habilitacion => ({ participa: false, cobra: false, motivo });

export function habilitacionIdentidad(fila: FilaIdentidad, config: ConfigIdentidad): Habilitacion {
  if (!config.exigida) return HABILITADA;
  if (fila.identidadMenorEn !== null) return no("MENOR");
  if (fila.identidadDuplicadaEn !== null) return no("DOCUMENTO_EN_OTRA_CUENTA");
  if (!config.disponible || config.entorno === null) return no("NO_DISPONIBLE");
  if (fila.identidadAprobadaId === null || fila.identidadAprobadaEntorno !== config.entorno) {
    return no("SIN_VERIFICAR");
  }
  return HABILITADA;
}

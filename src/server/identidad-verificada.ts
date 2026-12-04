/**
 * LA PUERTA DE IDENTIDAD, DEL LADO DEL SERVIDOR (PV1) — server-only.
 *
 * Reúne lo que la función pura (`lib/identidad-verificada`) no puede saber sola: si está encendida
 * (la constante), si Didit está configurado (el `.env`) y en qué entorno. Lee `env` por petición,
 * nunca al importar.
 */
import "server-only";

import { VERIFICACION_IDENTIDAD_EXIGIDA } from "@/config/constants";
import { env } from "@/config/env";
import {
  type ConfigIdentidad,
  type FilaIdentidad,
  type Habilitacion,
  habilitacionIdentidad,
} from "@/lib/identidad-verificada";

/**
 * ¿Está Didit configurado para verificar? Exige las cinco variables de Didit que hacen falta para crear
 * una sesión y aceptar su webhook, y `PAGOS_SECRET` (el nombre verificado se guarda cifrado con él).
 * `DIDIT_WEBHOOK_SECRET_ANTERIOR` no cuenta: solo existe durante una rotación.
 */
export function verificacionDisponible(): boolean {
  return Boolean(
    env.DIDIT_API_KEY &&
    env.DIDIT_WORKFLOW_ID &&
    env.DIDIT_WEBHOOK_SECRET &&
    env.DIDIT_ENTORNO &&
    env.DIDIT_APP_ID &&
    env.PAGOS_SECRET,
  );
}

/**
 * La configuración con la que decide la puerta, en este momento. APAGADA no lee el entorno: no
 * depende de él (no decide nada), y así un servicio que la cruza no exige un `.env` completo.
 */
export function configIdentidad(): ConfigIdentidad {
  if (!VERIFICACION_IDENTIDAD_EXIGIDA) return { exigida: false, disponible: false, entorno: null };
  return {
    exigida: VERIFICACION_IDENTIDAD_EXIGIDA,
    disponible: verificacionDisponible(),
    entorno: env.DIDIT_ENTORNO ?? null,
  };
}

/** ¿Puede COBRAR? (guardar o cambiar un método de pago, pedir una retirada). Con la fila que ya se leyó. */
export function puedeCobrar(fila: FilaIdentidad): Habilitacion {
  return habilitacionIdentidad(fila, configIdentidad());
}

/** ¿Puede PARTICIPAR en un reto con premio? La misma decisión, para la puerta del reto. */
export function puedeParticiparPorIdentidad(fila: FilaIdentidad): Habilitacion {
  return habilitacionIdentidad(fila, configIdentidad());
}

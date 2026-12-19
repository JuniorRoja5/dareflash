/**
 * LOS INTENTOS DE VERIFICACIÓN DE IDENTIDAD (PV2), PUROS. Una sola regla para quien abre una sesión
 * (`POST /api/verificacion/sesion`, que la aplica con `User` bloqueado) y para quien le dice a la
 * persona cuántos le quedan (`GET /api/verificacion/estado`).
 *
 * QUÉ CUENTA (corrección del análisis, 4 dic): TODA fila, también las que aún esperan su resultado
 * (un webhook perdido no puede regalar intentos), SALVO:
 *  - las CADUCADA y ABANDONADA: solo las escribe la sincronización tras el GET a Didit (o un 404 suyo),
 *    así que son abandonos CONFIRMADOS, y Didit no los cobra;
 *  - la sesión SIN TERMINAR que Didit va a reutilizar (una CREADA o EN_CURSO): con el mismo workflow y
 *    el mismo usuario, Didit devuelve esa misma sesión en vez de abrir otra. Es una como mucho.
 *
 * LO QUE SE ACEPTA (revisión del 5 dic), además de la carrera entre contar y apuntar que describe
 * `services/verificacion`: si se perdió el webhook de una sesión que en realidad YA tenía resultado,
 * aquí sigue figurando como CREADA o EN_CURSO, se descuenta como «la que Didit reutilizará», y Didit
 * abre otra. Se cuela UN intento de más, como mucho uno, y lo corrige el barrido de reconciliación en
 * cuanto sincroniza esa fila.
 */
import {
  type EstadoVerificacion,
  VERIFICACION_INTENTOS_TOTAL_MAX,
  VERIFICACION_INTENTOS_VENTANA_MAX,
  VERIFICACION_INTENTOS_VENTANA_MS,
} from "@/config/constants";

export interface FilaIntento {
  estado: string;
  creadaEn: Date;
}

const NO_CUENTAN: ReadonlySet<string> = new Set<EstadoVerificacion>(["CADUCADA", "ABANDONADA"]);
const REUTILIZABLES: ReadonlySet<string> = new Set<EstadoVerificacion>(["CREADA", "EN_CURSO"]);

export interface Intentos {
  /** Usados en la ventana (`VERIFICACION_INTENTOS_VENTANA_MS`). */
  ventana: number;
  /** Usados de por vida. */
  total: number;
  /** Los que le quedan: el menor de los dos topes. Nunca negativo. */
  restantes: number;
  /** ¿Puede abrir otra sesión? */
  puede: boolean;
}

/**
 * LAS FILAS QUE CUENTAN COMO INTENTO, una a una (PQA-2, hallazgo 27): la regla de arriba, para quien
 * tiene que decirlo FILA A FILA (el panel de verificaciones). Recibe TODAS las filas de UNA persona:
 * qué sesión es «la que Didit reutilizará» depende de las demás. Así el panel y la pantalla de la
 * persona no pueden contar cosas distintas: las dos salen de aquí.
 */
export function filasQueCuentan<F extends FilaIntento>(filas: readonly F[]): F[] {
  const cuentan = filas.filter((f) => !NO_CUENTAN.has(f.estado));
  // La que Didit va a reutilizar no es un intento nuevo: se descuenta UNA (la más reciente).
  const reutilizable = cuentan
    .filter((f) => REUTILIZABLES.has(f.estado))
    .sort((a, b) => b.creadaEn.getTime() - a.creadaEn.getTime())[0];
  return cuentan.filter((f) => f !== reutilizable);
}

export function intentosDeVerificacion(filas: readonly FilaIntento[], ahora: Date): Intentos {
  const desde = ahora.getTime() - VERIFICACION_INTENTOS_VENTANA_MS;
  const usadas = filasQueCuentan(filas);
  const total = usadas.length;
  const ventana = usadas.filter((f) => f.creadaEn.getTime() >= desde).length;
  const restantes = Math.max(
    0,
    Math.min(VERIFICACION_INTENTOS_VENTANA_MAX - ventana, VERIFICACION_INTENTOS_TOTAL_MAX - total),
  );
  return { ventana, total, restantes, puede: restantes > 0 };
}

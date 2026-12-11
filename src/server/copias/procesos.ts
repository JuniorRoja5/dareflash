/**
 * LANZAR UN PROCESO EXTERNO de las copias (mariadb-dump, mariadb, gpg), con PRIORIDAD BAJA. El VPS tiene
 * 1 vCPU: la copia no puede quitarle CPU ni disco a la web. En producción el prefijo es
 * `nice -n 19 ionice -c 3` (CPU: la última; disco: solo cuando nadie más lo usa). En los tests, vacío.
 *
 * Una nota honesta sobre el alcance: el volcado lo LEE el servidor de MariaDB, en sus hilos, y esos no
 * se pueden bajar de prioridad desde aquí. Lo que sí baja es lo que corre en el contenedor de copias
 * (el cliente que escribe el volcado, la compresión y el cifrado). Por eso además la copia es de
 * madrugada y con `--single-transaction`, que no bloquea a nadie.
 */
import "server-only";

import { spawn, type ChildProcess } from "node:child_process";

import { ErrorCopia, limpiarSalida, type TipoFalloCopia } from "./errores";

export interface OpcionesProcesos {
  /** Prefijo de prioridad (`["nice","-n","19","ionice","-c","3"]` en producción; `[]` en los tests). */
  prioridad: readonly string[];
  /** Los ejecutables. En producción, por su nombre en el PATH de la imagen. */
  gpg: string;
  mariadbDump: string;
  mariadb: string;
}

export const PRIORIDAD_BAJA = ["nice", "-n", "19", "ionice", "-c", "3"] as const;

/** Lanza `programa args` con el prefijo de prioridad delante. */
export function lanzar(
  op: Pick<OpcionesProcesos, "prioridad">,
  programa: string,
  args: readonly string[],
  stdio: ("pipe" | "ignore")[],
): ChildProcess {
  const [primero, ...resto] = [...op.prioridad, programa, ...args];
  return spawn(primero!, resto, { stdio, windowsHide: true });
}

/**
 * Espera a que un proceso termine. Resuelve con código 0; si no, lanza `ErrorCopia(tipo)` con el final de
 * su salida de error (tachando los `secretos`). Recoge el stderr él mismo.
 */
export function esperarProceso(
  proc: ChildProcess,
  tipo: TipoFalloCopia,
  que: string,
  secretos: readonly string[],
): Promise<void> {
  let err = "";
  proc.stderr?.on("data", (d: Buffer) => {
    err = (err + d.toString("utf8")).slice(-8000);
  });
  return new Promise((resolve, reject) => {
    proc.on("error", (e) =>
      reject(
        new ErrorCopia(
          tipo,
          `${que}: no se pudo ejecutar (${(e as NodeJS.ErrnoException).code ?? e.name})`,
        ),
      ),
    );
    proc.on("close", (codigo, senal) => {
      if (codigo === 0) return resolve();
      const detalle = limpiarSalida(err, secretos);
      reject(
        new ErrorCopia(
          tipo,
          `${que} terminó con ${senal ? `la señal ${senal}` : `el código ${codigo}`}` +
            (detalle ? `: ${detalle}` : ""),
        ),
      );
    });
  });
}

/** Mata un proceso si sigue vivo (sin esperar). */
export function matar(proc: ChildProcess | null | undefined): void {
  if (proc && proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL");
}

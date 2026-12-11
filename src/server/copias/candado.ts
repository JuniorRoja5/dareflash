/**
 * EL CANDADO DE LAS COPIAS (PBK): dos ejecuciones nunca a la vez.
 *
 * Un `flock` no sirve aquí: la copia programada corre en el contenedor `copias`, pero una copia a mano
 * (`docker compose run --rm copias …`) o una restauración corren en OTRO contenedor, con otro `/tmp`. Lo
 * que comparten todos es la base de datos, así que el candado vive en ella: una fila de `SystemState`
 * con `<token>|<caduca en ms>`.
 *
 * - Se TOMA con un UPDATE que solo acierta si está libre o caducado (filas afectadas = 1). Un UPDATE lee
 *   la última versión confirmada: dos que compiten no pueden acertar los dos (ver «Concurrencia» en
 *   CLAUDE.md: un cupo se OCUPA, no se comprueba).
 * - Se RENUEVA mientras dura el trabajo, y se SUELTA al terminar, también si falla.
 * - Si el proceso muere sin soltarlo (un SIGKILL, el VPS que se reinicia), CADUCA solo en minutos: no
 *   hace falta ir a borrar nada a mano.
 */
import "server-only";

import { randomUUID } from "node:crypto";

import { CLAVE_CANDADO_COPIAS } from "@/config/constants";
import type { PrismaClient } from "@/generated/prisma/client";

import { ErrorCopia } from "./errores";

/** Cuánto vale el candado sin renovarse. Se renueva cada `DURACION_MS / 4`. */
export const CANDADO_DURACION_MS = 10 * 60 * 1000;

type Db = Pick<PrismaClient, "$executeRaw">;

export async function tomarCandado(db: Db, token: string, ahoraMs: number): Promise<boolean> {
  await db.$executeRaw`INSERT IGNORE INTO SystemState (\`key\`, value, updatedAt) VALUES (${CLAVE_CANDADO_COPIAS}, '', NOW(3))`;
  const n = await db.$executeRaw`
    UPDATE SystemState SET value = ${`${token}|${ahoraMs + CANDADO_DURACION_MS}`}, updatedAt = NOW(3)
    WHERE \`key\` = ${CLAVE_CANDADO_COPIAS}
      AND (value = '' OR CAST(SUBSTRING_INDEX(value, '|', -1) AS UNSIGNED) < ${ahoraMs})`;
  return n === 1;
}

export async function renovarCandado(db: Db, token: string, ahoraMs: number): Promise<boolean> {
  const n = await db.$executeRaw`
    UPDATE SystemState SET value = ${`${token}|${ahoraMs + CANDADO_DURACION_MS}`}, updatedAt = NOW(3)
    WHERE \`key\` = ${CLAVE_CANDADO_COPIAS} AND SUBSTRING_INDEX(value, '|', 1) = ${token}`;
  return n === 1;
}

export async function soltarCandado(db: Db, token: string): Promise<void> {
  await db.$executeRaw`
    UPDATE SystemState SET value = '', updatedAt = NOW(3)
    WHERE \`key\` = ${CLAVE_CANDADO_COPIAS} AND SUBSTRING_INDEX(value, '|', 1) = ${token}`;
}

/**
 * Ejecuta `fn` con el candado tomado. Si otro lo tiene, lanza `OCUPADO` SIN ejecutar nada. Lo renueva
 * mientras `fn` corre y lo suelta al terminar, salga bien o mal.
 */
export async function conCandado<T>(
  db: Db,
  fn: () => Promise<T>,
  reloj: () => number = Date.now,
): Promise<T> {
  const token = randomUUID();
  if (!(await tomarCandado(db, token, reloj()))) {
    throw new ErrorCopia(
      "OCUPADO",
      "Ya hay otra copia, prueba o restauración en marcha: esta no empieza (dos a la vez, nunca).",
    );
  }
  const renovar = setInterval(() => {
    renovarCandado(db, token, reloj()).catch(() => {});
  }, CANDADO_DURACION_MS / 4);
  try {
    return await fn();
  } finally {
    clearInterval(renovar);
    await soltarCandado(db, token).catch(() => {});
  }
}

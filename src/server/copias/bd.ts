/**
 * LA BASE DE DATOS DESDE EL PROCESO DE COPIAS (PBK): con qué se conecta, cómo vuelca, cómo carga y su
 * cliente SQL.
 *
 * SE CONECTA COMO ROOT, y solo este proceso. Volcar con rutinas y eventos, y crear y borrar la BD de la
 * prueba semanal, no lo puede hacer el usuario de la app (solo tiene permisos sobre su base). El host,
 * el puerto y el nombre de la base salen de `DATABASE_URL` (la de la app: se copia lo que usa la app,
 * no otra cosa); la contraseña, de `MARIADB_ROOT_PASSWORD`.
 *
 * LA CONTRASEÑA NO VA EN LA LÍNEA DE ÓRDENES. `mariadb-dump` y `mariadb` la leen de un fichero de
 * opciones (`--defaults-extra-file`) escrito en un directorio temporal 0700 con permisos 0600, que se
 * borra al terminar el proceso, también si falla.
 */
import "server-only";

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import { PrismaMariaDb } from "@prisma/adapter-mariadb";

import { PrismaClient } from "@/generated/prisma/client";

import { ErrorCopia } from "./errores";
import { esperarProceso, lanzar, matar, type OpcionesProcesos } from "./procesos";

export interface ConexionBd {
  host: string;
  puerto: number;
  usuario: string;
  contrasena: string;
}

/** Un nombre de base de datos que se puede escribir entre comillas invertidas sin escapar nada. */
export const PATRON_NOMBRE_BD = /^[A-Za-z0-9_]{1,64}$/;

export function exigirNombreBd(bd: string): string {
  if (!PATRON_NOMBRE_BD.test(bd)) {
    throw new ErrorCopia(
      "CONFIG",
      `«${bd}» no es un nombre de base de datos válido (letras, números y _).`,
    );
  }
  return bd;
}

/** Las conexiones del proceso de copias: la de la APP (para saber qué base y qué usuario) y la de ROOT. */
export function conexionesCopias(entrada: { databaseUrl: string; rootPassword: string }): {
  bd: string;
  usuarioApp: string;
  root: ConexionBd;
} {
  const url = new URL(entrada.databaseUrl);
  return {
    bd: exigirNombreBd(decodeURIComponent(url.pathname.replace(/^\//, ""))),
    usuarioApp: decodeURIComponent(url.username),
    root: {
      host: url.hostname,
      puerto: url.port ? Number(url.port) : 3306,
      usuario: "root",
      contrasena: entrada.rootPassword,
    },
  };
}

/** Un valor de un fichero de opciones de MariaDB, entre comillas dobles y con sus escapes. */
function valorOpcion(v: string): string {
  return `"${v.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/** Escribe el fichero de opciones en su propio directorio 0700 y lo da a `fn`; lo borra siempre. */
async function conFicheroOpciones<T>(
  dirTrabajo: string,
  c: ConexionBd,
  fn: (fichero: string) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(path.join(dirTrabajo, "opciones-"));
  const fichero = path.join(dir, "cliente.cnf");
  try {
    await writeFile(
      fichero,
      `[client]\nuser=${valorOpcion(c.usuario)}\npassword=${valorOpcion(c.contrasena)}\n` +
        `host=${valorOpcion(c.host)}\nport=${c.puerto}\n`,
      { mode: 0o600 },
    );
    return await fn(fichero);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Un volcado en marcha: su salida, y la promesa de que termine BIEN (código 0). */
export interface Volcado {
  salida: Readable;
  terminado: Promise<void>;
  cancelar(): void;
}

/**
 * Lanza el volcado y llama a `fn` con él; el fichero de opciones vive lo que dura `fn`. Flags:
 *  - `--single-transaction`: una instantánea coherente SIN bloquear a nadie (todo es InnoDB).
 *  - `--quick`: fila a fila, sin cargar tablas enteras en memoria.
 *  - `--routines --triggers --events`: el esquema entero, aunque hoy no haya ninguno.
 *  - `--hex-blob`: los binarios en hex (`0x…`), nada de bytes crudos en el SQL.
 *  - sin `--databases`: el volcado NO lleva `CREATE DATABASE` ni `USE`, así que se puede cargar en una
 *    base con otro nombre (la de la prueba, o una nueva al restaurar).
 */
export type Volcador = <T>(fn: (v: Volcado) => Promise<T>) => Promise<T>;

export function volcadorMariadb(
  op: OpcionesProcesos,
  c: ConexionBd,
  bd: string,
  dirTrabajo: string,
): Volcador {
  return (fn) =>
    conFicheroOpciones(dirTrabajo, c, async (opciones) => {
      const proc = lanzar(
        op,
        op.mariadbDump,
        [
          `--defaults-extra-file=${opciones}`,
          "--single-transaction",
          "--quick",
          "--routines",
          "--triggers",
          "--events",
          "--hex-blob",
          "--default-character-set=utf8mb4",
          exigirNombreBd(bd),
        ],
        ["ignore", "pipe", "pipe"],
      );
      const terminado = esperarProceso(proc, "VOLCADO", "mariadb-dump", [c.contrasena]);
      terminado.catch(() => {}); // lo espera quien llama; esto solo evita un rechazo sin atender
      try {
        return await fn({ salida: proc.stdout!, terminado, cancelar: () => matar(proc) });
      } finally {
        matar(proc);
        await terminado.catch(() => {});
      }
    });
}

/** Carga un volcado (SQL en claro, por un flujo) en la base `bd`, que ya existe. Lanza si falla. */
export type Cargador = (bd: string, sql: Readable) => Promise<void>;

export function cargadorMariadb(op: OpcionesProcesos, c: ConexionBd, dirTrabajo: string): Cargador {
  return (bd, sql) =>
    conFicheroOpciones(dirTrabajo, c, async (opciones) => {
      const proc = lanzar(
        op,
        op.mariadb,
        [
          `--defaults-extra-file=${opciones}`,
          "--default-character-set=utf8mb4",
          `--database=${exigirNombreBd(bd)}`,
        ],
        ["pipe", "ignore", "pipe"],
      );
      const terminado = esperarProceso(proc, "CARGA", "mariadb (cargar)", [c.contrasena]);
      try {
        await pipeline(sql, proc.stdin!);
      } catch (e) {
        matar(proc);
        await terminado.catch(() => {});
        throw new ErrorCopia("CARGA", `la carga se cortó: ${e instanceof Error ? e.message : "?"}`);
      }
      await terminado;
    });
}

/** El SQL de root que usan las copias (contar, crear y borrar bases, dar permisos). */
export interface SqlRoot {
  filas<T>(sql: string): Promise<T[]>;
  ejecutar(sql: string): Promise<void>;
}

/**
 * Un cliente de Prisma conectado como root a la base de la app, con un pool MÍNIMO (2): el proceso de
 * copias hace una cosa cada vez. Sirve para el candado, para encolar el aviso y para la prueba (que
 * nombra las tablas con su base delante: `\`bd\`.\`tabla\``).
 */
export function clienteRoot(c: ConexionBd, bd: string): PrismaClient {
  const adapter = new PrismaMariaDb({
    host: c.host,
    port: c.puerto,
    user: c.usuario,
    password: c.contrasena,
    database: bd,
    connectionLimit: 2,
    minimumIdle: 0,
    timezone: "Z",
  });
  return new PrismaClient({ adapter });
}

export function sqlDePrisma(db: PrismaClient): SqlRoot {
  return {
    filas: <T>(sql: string) => db.$queryRawUnsafe<T[]>(sql),
    ejecutar: async (sql) => {
      await db.$executeRawUnsafe(sql);
    },
  };
}

/** Tamaño de una base (datos + índices), en bytes: la cota de lo que ocupa su volcado comprimido. */
export async function tamanoBd(sql: SqlRoot, bd: string): Promise<number> {
  const [fila] = await sql.filas<{ bytes: unknown }>(
    "SELECT COALESCE(SUM(data_length + index_length), 0) AS bytes FROM information_schema.tables " +
      `WHERE table_schema = '${exigirNombreBd(bd)}'`,
  );
  return Number(fila?.bytes ?? 0);
}

/**
 * UNA FILA MÍNIMA DE CUALQUIER TABLA, PARA PROBAR SUS CHECK (PCK2).
 *
 * Probar que una columna rechaza un valor exige una fila a la que cambiárselo, y montar a mano una fila
 * válida de veinte tablas distintas (con sus FK) es más código que el CHECK. Esto la construye leyendo
 * `information_schema.COLUMNS`: cada columna obligatoria sin valor por defecto recibe uno de su tipo, y
 * las que tienen CHECK reciben uno que lo cumple (`validos`). Todo corre en UNA transacción con las FK
 * apagadas y se deshace al final: no queda nada, ni la variable de sesión.
 */
import type { PrismaClient } from "../../src/generated/prisma/client";

type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

interface Columna {
  COLUMN_NAME: string;
  DATA_TYPE: string;
  COLUMN_TYPE: string;
  IS_NULLABLE: string;
  COLUMN_DEFAULT: string | null;
  EXTRA: string;
}

class Deshacer extends Error {}

/** Un valor del tipo de la columna (solo para las que no tienen CHECK). */
function valorDeTipo(c: Columna): string | number {
  const t = c.DATA_TYPE.toLowerCase();
  if (t === "enum") return /^enum\('([^']*)'/.exec(c.COLUMN_TYPE)![1]!;
  if (/int|decimal|double|float|bit/.test(t)) return 0;
  if (/date|time/.test(t)) return "2026-01-01 00:00:00";
  if (t === "json" || t === "longtext") return "{}";
  return "x";
}

/**
 * Crea una fila de `tabla` (con `validos` para las columnas que lo necesitan) y llama a `caso` con la
 * transacción y la clave para encontrarla. Lo deshace todo al terminar.
 */
export async function conFilaMinima(
  prisma: PrismaClient,
  tabla: string,
  validos: Record<string, string | number>,
  caso: (tx: Tx, donde: { columna: string; valor: string | number }) => Promise<void>,
): Promise<void> {
  try {
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe("SET FOREIGN_KEY_CHECKS = 0");
        try {
          const columnas = await tx.$queryRawUnsafe<Columna[]>(
            "SELECT COLUMN_NAME, DATA_TYPE, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION",
            tabla,
          );
          if (columnas.length === 0) throw new Error(`no existe la tabla ${tabla}`);
          const fila: Record<string, string | number> = {};
          for (const c of columnas) {
            if (c.COLUMN_NAME in validos) fila[c.COLUMN_NAME] = validos[c.COLUMN_NAME]!;
            else if (
              c.IS_NULLABLE === "NO" &&
              c.COLUMN_DEFAULT === null &&
              !/auto_increment|GENERATED/i.test(c.EXTRA)
            ) {
              fila[c.COLUMN_NAME] = valorDeTipo(c);
            }
          }
          const nombres = Object.keys(fila);
          await tx.$executeRawUnsafe(
            `INSERT INTO \`${tabla}\` (${nombres.map((n) => `\`${n}\``).join(", ")}) VALUES (${nombres.map(() => "?").join(", ")})`,
            ...nombres.map((n) => fila[n]),
          );
          // La primera columna de la clave primaria, para el WHERE de los UPDATE; si la tabla no tiene
          // (VerificationToken solo tiene un índice único), la de su primer índice único. La fila es la
          // única de la tabla con ese valor: la transacción la acaba de crear y nadie más escribe aquí.
          const [pk] = await tx.$queryRawUnsafe<Array<{ COLUMN_NAME: string }>>(
            "SELECT COLUMN_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND NON_UNIQUE = 0 ORDER BY INDEX_NAME = 'PRIMARY' DESC, INDEX_NAME, SEQ_IN_INDEX LIMIT 1",
            tabla,
          );
          if (!pk) throw new Error(`${tabla} no tiene clave primaria ni índice único`);
          const columna = pk.COLUMN_NAME;
          await caso(tx, { columna, valor: fila[columna] ?? 0 });
        } finally {
          await tx.$executeRawUnsafe("SET FOREIGN_KEY_CHECKS = 1");
        }
        throw new Deshacer();
      },
      { timeout: 30_000 },
    );
  } catch (e) {
    if (!(e instanceof Deshacer)) throw e;
  }
}

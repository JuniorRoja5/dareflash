/**
 * LOS CHECK DE LA BASE DE DATOS, COMO LOS DEJAN LAS MIGRACIONES (PCK).
 *
 * Prisma no modela los CHECK: viven solo en el SQL de `prisma/migrations`, y uno se puede rehacer en una
 * migración posterior (la PCK rehízo cinco con `COLLATE utf8mb4_bin`). Lo que vale es la ÚLTIMA vez que
 * una migración lo añade, y eso es lo que devuelve `sqlDelCheck`. Buscar la primera (lo que hacía
 * `identidad-esquema`) leía una definición que ya no estaba en vigor.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import type { PrismaClient } from "../../src/generated/prisma/client";

const MIGRACIONES = path.join(__dirname, "..", "..", "prisma", "migrations");

/** La sentencia entera (`ALTER TABLE … ADD CONSTRAINT … CHECK (…);`) de la última migración que lo añade. */
export function sqlDelCheck(nombre: string): { sql: string; tabla: string; condicion: string } {
  const patron = new RegExp(
    `^ALTER TABLE \`(\\w+)\` ADD CONSTRAINT \`${nombre}\`\\s+CHECK \\(([\\s\\S]*?)\\);$`,
    "m",
  );
  let ultimo: { sql: string; tabla: string; condicion: string } | null = null;
  for (const dir of readdirSync(MIGRACIONES).sort()) {
    let sql: string;
    try {
      sql = readFileSync(path.join(MIGRACIONES, dir, "migration.sql"), "utf8");
    } catch {
      continue;
    }
    const m = patron.exec(sql);
    if (m) ultimo = { sql: m[0], tabla: m[1]!, condicion: m[2]! };
  }
  if (!ultimo) throw new Error(`no hay ningún CHECK ${nombre} en las migraciones`);
  return ultimo;
}

/** Los valores del `IN (...)` del CHECK en vigor, en su orden. */
export function valoresDelCheck(nombre: string): string[] {
  const lista = /IN \(([^)]*)\)/.exec(sqlDelCheck(nombre).condicion);
  return lista ? [...lista[1]!.matchAll(/'([^']*)'/g)].map((x) => x[1]!) : [];
}

/**
 * Corre `caso` SIN el CHECK `nombre`, para probar una defensa del código que el CHECK ya no deja
 * alcanzar (dos monedas, un resultado en otra moneda). Al terminar, pase lo que pase, ejecuta `limpiar`
 * (lo que haga falta para que las filas vuelvan a cumplirlo) y lo REPONE con el SQL de su migración: el
 * mismo texto, no una copia. Las BD de test se recrean en cada ejecución, así que ni un fallo a medias lo
 * deja quitado más allá de ella.
 */
export async function sinCheck(
  prisma: PrismaClient,
  nombre: string,
  limpiar: string[],
  caso: () => Promise<void>,
): Promise<void> {
  const { sql, tabla } = sqlDelCheck(nombre);
  await prisma.$executeRawUnsafe(`ALTER TABLE \`${tabla}\` DROP CONSTRAINT \`${nombre}\``);
  try {
    await caso();
  } finally {
    for (const s of limpiar) await prisma.$executeRawUnsafe(s);
    await prisma.$executeRawUnsafe(sql);
  }
}

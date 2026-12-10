/**
 * LA SELECT DE SOLO LECTURA QUE JUNIOR CORRE ANTES DE DESPLEGAR LA PCK2, GENERADA DESDE LAS MIGRACIONES.
 *
 * Una fila por CHECK nuevo: cuántas filas tiene la tabla, cuántas arreglarán solas los UPDATE de la
 * migración (`se_normalizan`) y cuántas harán fallar el ALTER (`fallarian`). Sale del SQL de las propias
 * migraciones, así que cuenta exactamente lo que van a hacer: cada columna se evalúa como quedará DESPUÉS
 * de todos los UPDATE de las migraciones hasta la del CHECK (también de otra columna: la zona del aforo se
 * mira con el alcance ya normalizado).
 *
 * El valor que deja cada UPDATE se modela con un `CASE` plano (el primero que casa). Es exacto aquí porque
 * lo que deja un UPDATE nunca casa con el de otro de la misma columna: la capitalización deja una clave
 * del catálogo, y las etiquetas de categoría («🎭 Humor») no son nunca una clave.
 *
 * `tests/pck2-antes.test.ts` exige que `scripts/comprobaciones/pck2-antes.sql` sea esto, byte a byte.
 * Para regenerarlo: `npx tsx tests/helpers/select-pck2.ts --escribir`.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const RAIZ = path.join(__dirname, "..", "..");
const MIGRACIONES = path.join(RAIZ, "prisma", "migrations");
export const FICHERO_SELECT = path.join(RAIZ, "scripts", "comprobaciones", "pck2-antes.sql");

/** Las nueve migraciones de la PCK2, en orden. */
export function migracionesPck2(): string[] {
  return readdirSync(MIGRACIONES)
    .filter((d) => /^2026121112\d{4}_/.test(d))
    .sort();
}

export interface CheckDeMigracion {
  migracion: string;
  tabla: string;
  nombre: string;
  condicion: string;
}

interface Update {
  tabla: string;
  columna: string;
  valor: string;
  donde: string;
}

function leer(m: string): string {
  return readFileSync(path.join(MIGRACIONES, m, "migration.sql"), "utf8");
}

/** Cada `ADD CONSTRAINT … CHECK` de las nueve migraciones, en orden. */
export function checksPck2(): CheckDeMigracion[] {
  const fuera: CheckDeMigracion[] = [];
  for (const m of migracionesPck2()) {
    for (const a of leer(m).matchAll(
      /^ALTER TABLE `(\w+)` ADD CONSTRAINT `(\w+)` CHECK \((.*)\);$/gm,
    )) {
      fuera.push({ migracion: m, tabla: a[1]!, nombre: a[2]!, condicion: a[3]! });
    }
  }
  return fuera;
}

function updatesDe(m: string): Update[] {
  return [...leer(m).matchAll(/^UPDATE `(\w+)` SET `(\w+)` = (.+?) WHERE (.*);$/gm)].map((u) => ({
    tabla: u[1]!,
    columna: u[2]!,
    valor: u[3]!,
    donde: u[4]!,
  }));
}

const COLUMNA = /`(\w+)`/g;

/** La SELECT entera (sin la cabecera). */
export function selectPck2(): string {
  const migs = migracionesPck2();
  const filas: string[] = [];
  for (const chk of checksPck2()) {
    // Los UPDATE de esta tabla hasta la migración del CHECK (incluida).
    const hasta = migs.slice(0, migs.indexOf(chk.migracion) + 1);
    const updates = hasta.flatMap(updatesDe).filter((u) => u.tabla === chk.tabla);
    const despues = (columna: string): string => {
      const suyos = updates.filter((u) => u.columna === columna);
      if (suyos.length === 0) return `\`${columna}\``;
      const ramas = suyos.map((u) => `WHEN COALESCE(${u.donde}, 0) THEN ${u.valor}`).join(" ");
      return `(CASE ${ramas} ELSE \`${columna}\` END)`;
    };
    const columna = chk.nombre.split("_")[1]!;
    const propios = updates.filter((u) => u.columna === columna);
    const seNormaliza = propios.length
      ? propios.map((u) => `COALESCE(${u.donde}, 0)`).join(" OR ")
      : "0";
    // La condición sobre los valores de DESPUÉS de normalizar; `IS FALSE` es justo lo que rechaza un
    // CHECK (un NULL lo deja pasar).
    const condicion = chk.condicion.replace(COLUMNA, (_, c: string) => despues(c));
    filas.push(
      `SELECT '${chk.migracion.slice(15)}' AS migracion, '${chk.nombre}' AS chk, COUNT(*) AS filas,\n` +
        `       COALESCE(SUM(${seNormaliza}), 0) AS se_normalizan,\n` +
        `       COALESCE(SUM((${condicion}) IS FALSE), 0) AS fallarian\n` +
        `  FROM \`${chk.tabla}\``,
    );
  }
  return filas.join("\nUNION ALL\n") + ";\n";
}

export const CABECERA = `-- PCK2 · ANTES DE DESPLEGAR: qué haría cada CHECK nuevo con los datos de hoy. SOLO LECTURA.
--
-- Una fila por CHECK de las nueve migraciones 20261211120000…20261211120800:
--   filas          las de la tabla;
--   se_normalizan  las que arreglan solas los UPDATE de la migración (otra capitalización de un valor
--                  del catálogo, la etiqueta de una categoría en vez de su clave, un código geográfico
--                  en minúsculas);
--   fallarian      las que harían FALLAR la migración. Tiene que ser 0 en todas antes de desplegar.
--
-- Si alguna sale > 0: no se despliega; se miran esas filas y se decide con el analista.
--
-- En el VPS, desde la carpeta del repositorio:
--   docker compose -f docker-compose.prod.yml exec -T mariadb sh -c 'mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" -t "$MARIADB_DATABASE"' < scripts/comprobaciones/pck2-antes.sql
--
-- Generada desde las migraciones por tests/helpers/select-pck2.ts (no se edita a mano: el test
-- pck2-antes exige que sea exactamente lo que genera).

`;

export function ficheroSelect(): string {
  return CABECERA + selectPck2();
}

if (process.argv.includes("--escribir")) {
  writeFileSync(FICHERO_SELECT, ficheroSelect());
  console.log(`escrito ${FICHERO_SELECT}`);
}

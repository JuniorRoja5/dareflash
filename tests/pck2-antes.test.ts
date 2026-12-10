/**
 * LA SELECT QUE JUNIOR CORRE ANTES DE DESPLEGAR LA PCK2 (`scripts/comprobaciones/pck2-antes.sql`).
 *
 *  1. Es EXACTAMENTE lo que genera `helpers/select-pck2` desde las migraciones: un CHECK nuevo sin su fila,
 *     un UPDATE nuevo sin contar o un retoque a mano → rojo, con la orden para regenerarla.
 *  2. Tiene UNA fila por cada CHECK de las nueve migraciones, ni una más ni una menos.
 *  3. Su cabecera lleva el comando exacto que se lanza en el VPS.
 *  4. Corre en MariaDB de verdad (la BD de test, ya migrada: todo a cero), así que su sintaxis la vigila CI
 *     y no la descubre Junior en producción.
 *
 * Para romperlo: añadir un ADD CONSTRAINT a una migración sin regenerar el fichero (rojo 1 y 2); editar el
 * fichero a mano (rojo 1).
 */
import { existsSync, readFileSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";

import { createTestPrisma } from "./helpers/db";
import { checksPck2, FICHERO_SELECT, ficheroSelect, selectPck2 } from "./helpers/select-pck2";

const COMANDO =
  'docker compose -f docker-compose.prod.yml exec -T mariadb sh -c \'mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" -t "$MARIADB_DATABASE"\' < scripts/comprobaciones/pck2-antes.sql';

let prisma: PrismaClient;
beforeAll(() => {
  prisma = createTestPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("la SELECT de antes de desplegar la PCK2", () => {
  it("existe y es exactamente la que sale de las migraciones", () => {
    expect(existsSync(FICHERO_SELECT), "falta scripts/comprobaciones/pck2-antes.sql").toBe(true);
    expect(
      readFileSync(FICHERO_SELECT, "utf8"),
      "desactualizada: npx tsx tests/helpers/select-pck2.ts --escribir",
    ).toBe(ficheroSelect());
  });

  it("tiene una fila por cada CHECK de las nueve migraciones", () => {
    const checks = checksPck2().map((c) => c.nombre);
    // Control: los 44 de la PCK2 (34 de catálogo y 10 de forma).
    expect(checks).toHaveLength(44);
    const filas = [...readFileSync(FICHERO_SELECT, "utf8").matchAll(/'(\w+)' AS chk,/g)].map(
      (m) => m[1],
    );
    expect(filas).toEqual(checks);
  });

  it("su cabecera dice el comando exacto del VPS", () => {
    const cabecera = readFileSync(FICHERO_SELECT, "utf8")
      .split("\n")
      .filter((l) => l.startsWith("--"))
      .map((l) => l.replace(/^--\s*/, ""));
    expect(cabecera).toContain(COMANDO);
  });

  it("corre en MariaDB y, con la BD ya migrada, no hay nada que normalizar ni que falle", async () => {
    const filas = await prisma.$queryRawUnsafe<
      Array<{ chk: string; se_normalizan: unknown; fallarian: unknown }>
    >(selectPck2().replace(/;\s*$/, ""));
    expect(filas).toHaveLength(44);
    const distintas = filas.filter(
      (f) => Number(f.se_normalizan) !== 0 || Number(f.fallarian) !== 0,
    );
    expect(distintas).toEqual([]);
  });
});

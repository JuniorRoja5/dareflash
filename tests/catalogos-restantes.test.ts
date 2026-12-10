/**
 * LAS COLUMNAS DE CATÁLOGO QUE QUEDABAN SIN CHECK (PCK2 · A).
 *
 * Nueve migraciones: dinero, retos, empresas y propuestas, publicidad y suscripciones, moderación, Boost,
 * el color del nombre VIP, los catálogos que el censo de la PCK no listó, y la FORMA de los códigos
 * geográficos. Todos en binario (el estructural de `catalogos-exactos` los cubre).
 *
 *  1. CADA CATÁLOGO DICE LO MISMO QUE SU CONSTANTE (el CHECK en vigor), y cada forma, su expresión.
 *  2. DIENTES, en una fila mínima de cada tabla (`helpers/fila-minima`, que lo deshace todo al acabar):
 *     la columna rechaza un valor de fuera del catálogo y su valor del catálogo en otra capitalización, y
 *     acepta el exacto (el control: el rechazo viene del CHECK y no de otra cosa).
 *
 * Para romperlo: quitar un valor de una constante sin su migración (rojo 1); quitar el CHECK o su
 * `COLLATE utf8mb4_bin` de una migración (rojo 2 en su columna, y el estructural de `catalogos-exactos`).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";

import { CATALOGOS_PCK2, FORMAS, validosDe } from "./helpers/catalogos-bd";
import { sqlDelCheck, valoresDelCheck } from "./helpers/checks";
import { createTestPrisma, resetDb } from "./helpers/db";
import { conFilaMinima } from "./helpers/fila-minima";

let prisma: PrismaClient;
beforeAll(async () => {
  prisma = createTestPrisma();
  await resetDb(prisma);
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("1 · cada CHECK dice lo mismo que su constante", () => {
  it.each(Object.entries(CATALOGOS_PCK2))("%s", (nombre, constante) => {
    expect(valoresDelCheck(nombre)).toEqual([...constante]);
  });

  it.each(Object.entries(FORMAS))("%s", (nombre, [, , expresion]) => {
    expect(sqlDelCheck(nombre).condicion).toContain(`'${expresion}'`);
  });
});

/** Otra capitalización del mismo valor. */
function otraCapitalizacion(v: string): string {
  const otra = v === v.toUpperCase() ? v.toLowerCase() : v.toUpperCase();
  if (otra === v) throw new Error(`«${v}» no tiene otra capitalización`);
  return otra;
}

/** Cambia la columna de la fila mínima y dice si el CHECK lo rechazó (o lanza si falla otra cosa). */
async function probar(
  tabla: string,
  columna: string,
  check: string,
  valores: { exacto: string; otra: string; fuera: string },
): Promise<void> {
  await conFilaMinima(prisma, tabla, validosDe(tabla), async (tx, pk) => {
    const poner = (v: string) =>
      tx.$executeRawUnsafe(
        `UPDATE \`${tabla}\` SET \`${columna}\` = ? WHERE \`${pk.columna}\` = ?`,
        v,
        pk.valor,
      );
    const rechazo = new RegExp(check);
    await expect(poner(valores.fuera), "un valor de fuera entró").rejects.toThrow(rechazo);
    await expect(poner(valores.otra), "otra capitalización entró").rejects.toThrow(rechazo);
    expect(await poner(valores.exacto), "el valor exacto no entró").toBe(1);
  });
}

describe("2 · cada columna rechaza lo de fuera y la otra capitalización, y acepta el exacto", () => {
  it.each(Object.entries(CATALOGOS_PCK2))("%s", async (check, constante) => {
    const [tabla, columna] = check.split("_") as [string, string];
    // El de la fila mínima si lo fija (la zona del aforo va por parejas con su alcance), si no el primero.
    const exacto = validosDe(tabla)[columna] ?? constante[0]!;
    await probar(tabla, columna, check, {
      exacto,
      otra: otraCapitalizacion(exacto),
      // Tres letras: caben en la columna más corta (una moneda, CHAR(3)), así que el rechazo es del CHECK.
      fuera: "zzq",
    });
  });

  it.each(Object.entries(FORMAS))("%s", async (check, [tabla, columna, , exacto, otra, fuera]) => {
    await probar(tabla, columna, check, { exacto, otra, fuera });
  });
});

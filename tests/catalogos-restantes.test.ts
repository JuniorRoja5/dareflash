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
 *  3. CADA MIGRACIÓN SE PUEDE VOLVER A LANZAR: MariaDB no deshace el DDL, y una que falla a medias deja
 *     puestos los CHECK que ya había añadido. Dejada a medias (todos sus CHECK quitados menos uno) y
 *     relanzada entera, no lanza y deja los mismos CHECK; y una segunda vez, igual. Con datos: los UPDATE
 *     arreglan la fila la primera vez y no tocan nada la segunda.
 *
 *  4. LAS ETIQUETAS DE CATEGORÍA PASAN A SU CLAVE: la semilla guardaba «🎭 Humor» en vez de «humor», y
 *     en producción puede haber filas así. Los UPDATE que las traducen salen de `CATEGORIES` (uno por
 *     categoría y tabla, exactos), y con datos la fila queda con su clave.
 *
 * Para romperlo: quitar un valor de una constante sin su migración (rojo 1); quitar el CHECK o su
 * `COLLATE utf8mb4_bin` de una migración (rojo 2 en su columna, y el estructural de `catalogos-exactos`);
 * quitar un `DROP CONSTRAINT IF EXISTS` (rojo 3 en su migración); cambiar una etiqueta en `CATEGORIES`
 * sin regenerar su UPDATE (rojo 4).
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CATEGORIES } from "../src/config/constants";
import type { PrismaClient } from "../src/generated/prisma/client";
import { generarPublicCode } from "../src/server/services/reto-codigo";

import { CATALOGOS_PCK2, FORMAS, validosDe } from "./helpers/catalogos-bd";
import { sqlDelCheck, valoresDelCheck } from "./helpers/checks";
import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { conFilaMinima } from "./helpers/fila-minima";
import { checksPck2, migracionesPck2 } from "./helpers/select-pck2";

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

/** Las sentencias de una migración, en orden (una por línea: así las escribe la PCK2). */
function sentenciasDe(migracion: string): string[] {
  return readFileSync(path.join("prisma", "migrations", migracion, "migration.sql"), "utf8")
    .split("\n")
    .filter((l) => l.trim() !== "" && !l.startsWith("--"));
}

/** Las migraciones POSTERIORES a `migracion` que vuelven a definir alguno de esos CHECK, en orden. */
function posterioresQueRedefinen(migracion: string, nombres: string[]): string[] {
  return readdirSync(path.join("prisma", "migrations"))
    .filter((d) => d > migracion && /^\d{14}_/.test(d))
    .sort()
    .filter((d) =>
      sentenciasDe(d).some((l) => nombres.some((n) => l.includes(`ADD CONSTRAINT \`${n}\``))),
    );
}

/** Los CHECK de esa lista que hay en la BD, con su cláusula. */
async function checksEnBd(nombres: string[]): Promise<Record<string, string>> {
  const filas = await prisma.$queryRawUnsafe<
    Array<{ CONSTRAINT_NAME: string; CHECK_CLAUSE: string }>
  >(
    `SELECT CONSTRAINT_NAME, CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME IN (${nombres.map(() => "?").join(", ")})`,
    ...nombres,
  );
  return Object.fromEntries(filas.map((f) => [f.CONSTRAINT_NAME, f.CHECK_CLAUSE]));
}

/** Lanza la migración entera, sentencia a sentencia; devuelve las filas que tocaron sus UPDATE. */
async function lanzar(migracion: string): Promise<number> {
  let tocadas = 0;
  for (const s of sentenciasDe(migracion)) {
    const n = await prisma.$executeRawUnsafe(s);
    if (s.startsWith("UPDATE")) tocadas += n;
  }
  return tocadas;
}

describe("3 · cada migración se puede volver a lanzar", () => {
  it("las nueve son las que tienen los CHECK de la lista (control)", () => {
    expect(migracionesPck2()).toHaveLength(9);
    expect(checksPck2().map((c) => c.nombre)).toEqual(
      expect.arrayContaining([...Object.keys(CATALOGOS_PCK2), ...Object.keys(FORMAS)]),
    );
  });

  it.each(migracionesPck2())(
    "%s: a medias y relanzada, sin error y con los mismos CHECK",
    async (m) => {
      const suyos = checksPck2().filter((c) => c.migracion === m);
      const nombres = suyos.map((c) => c.nombre);
      // Control: los ve todos (si la consulta mirara otra BD, comparar vacío con vacío saldría verde).
      expect(Object.keys(await checksEnBd(nombres)).sort()).toEqual([...nombres].sort());
      try {
        // LA REFERENCIA es lo que deja ESTA migración aplicada entera, no lo que hay hoy en la BD: una
        // migración posterior puede ampliar uno de sus catálogos (PBC: `ACCOUNT_DELETE`, `BAJA_CUENTA`),
        // y entonces el CHECK de hoy ya no es el suyo. Lo que se prueba sigue siendo lo mismo: a medias
        // y relanzada, acaba igual que entera.
        await lanzar(m);
        const antes = await checksEnBd(nombres);
        expect(Object.keys(antes).sort()).toEqual([...nombres].sort());
        // «A medias»: como si hubiera fallado después de su primer CHECK.
        for (const c of suyos) {
          await prisma.$executeRawUnsafe(
            `ALTER TABLE \`${c.tabla}\` DROP CONSTRAINT \`${c.nombre}\``,
          );
        }
        const [primero] = sentenciasDe(m).filter((s) => / ADD CONSTRAINT /.test(s));
        await prisma.$executeRawUnsafe(primero!);

        await expect(lanzar(m), "relanzarla a medias falla").resolves.toBeTypeOf("number");
        expect(await checksEnBd(nombres)).toEqual(antes);
        // Y ya aplicada entera, otra vez: tampoco falla ni cambia nada.
        await expect(lanzar(m), "relanzarla entera falla").resolves.toBe(0);
        expect(await checksEnBd(nombres)).toEqual(antes);
      } finally {
        // Pase lo que pase, la BD de este worker vuelve a tener todos sus CHECK, en su versión de HOY:
        // esta migración y, detrás, las posteriores que redefinen alguno (si no, el worker se quedaría
        // con el catálogo viejo y fallaría otro fichero que corra después en él).
        await lanzar(m).catch(() => undefined);
        for (const posterior of posterioresQueRedefinen(m, nombres)) {
          await lanzar(posterior).catch(() => undefined);
        }
      }
    },
  );

  it("con datos: la primera vez arregla la fila, la segunda no toca nada", async () => {
    const m = "20261211120100_catalogos_retos";
    const userId = await crearUsuario(prisma);
    const reto = await prisma.challenge.create({
      data: {
        title: "Relanzar",
        slug: "relanzar-pck2",
        publicCode: generarPublicCode(),
        category: "fitness",
        prizeCurrency: "USD",
        prizeAmountCents: 5000,
        startsAt: new Date(),
        deadline: new Date(Date.now() + 86_400_000),
        createdById: userId,
      },
    });
    try {
      // La fila de antes de la migración: estado y nivel en otra capitalización.
      await prisma.$executeRawUnsafe(
        "ALTER TABLE `Challenge` DROP CONSTRAINT `Challenge_status_catalogo`",
      );
      await prisma.$executeRawUnsafe(
        "ALTER TABLE `Challenge` DROP CONSTRAINT `Challenge_nivelMinimo_catalogo`",
      );
      await prisma.$executeRawUnsafe(
        "UPDATE `Challenge` SET `status` = 'published', `nivelMinimo` = 'Rookie' WHERE `id` = ?",
        reto.id,
      );

      expect(await lanzar(m), "la primera vez no normalizó las dos columnas").toBe(2);
      expect(await lanzar(m), "la segunda vez volvió a tocar filas").toBe(0);
      const fila = await prisma.challenge.findUniqueOrThrow({ where: { id: reto.id } });
      expect([fila.status, fila.nivelMinimo]).toEqual(["PUBLISHED", "rookie"]);
    } finally {
      await lanzar(m).catch(() => undefined);
      await prisma.challenge.delete({ where: { id: reto.id } });
    }
  });
});

describe("4 · las etiquetas de categoría pasan a su clave", () => {
  /** Tabla → la migración que pone su CHECK de categoría. */
  const DONDE: Record<string, string> = {
    Challenge: "20261211120100_catalogos_retos",
    RetoSolicitud: "20261211120200_catalogos_empresas",
    Video: "20261211120700_catalogos_resto",
  };

  it.each(Object.entries(DONDE))(
    "%s: un UPDATE por categoría, sacado de CATEGORIES",
    (tabla, m) => {
      const esperados = CATEGORIES.map(
        (c) =>
          `UPDATE \`${tabla}\` SET \`category\` = '${c.key}' WHERE \`category\` COLLATE utf8mb4_bin IN ('${c.emoji} ${c.es}', '${c.es}');`,
      );
      const escritos = sentenciasDe(m).filter((l) =>
        l.startsWith(`UPDATE \`${tabla}\` SET \`category\` = '`),
      );
      expect(escritos).toEqual(esperados);
      // Y van ANTES de su CHECK (si no, el ALTER fallaría antes de traducirlas).
      const lineas = sentenciasDe(m);
      const check = lineas.findIndex((l) =>
        l.includes(`ADD CONSTRAINT \`${tabla}_category_catalogo\``),
      );
      expect(check).toBeGreaterThan(lineas.indexOf(escritos.at(-1)!));
    },
  );

  it("con datos: «🎵 Música» y «Tecnología» quedan como su clave", async () => {
    const m = DONDE.Challenge!;
    const userId = await crearUsuario(prisma);
    const retos = await Promise.all(
      ["etiqueta-1", "etiqueta-2"].map((slug) =>
        prisma.challenge.create({
          data: {
            title: slug,
            slug,
            publicCode: generarPublicCode(),
            category: "fitness",
            prizeCurrency: "USD",
            prizeAmountCents: 5000,
            startsAt: new Date(),
            deadline: new Date(Date.now() + 86_400_000),
            createdById: userId,
          },
        }),
      ),
    );
    try {
      await prisma.$executeRawUnsafe(
        "ALTER TABLE `Challenge` DROP CONSTRAINT `Challenge_category_catalogo`",
      );
      await prisma.$executeRawUnsafe(
        "UPDATE `Challenge` SET `category` = ? WHERE `id` = ?",
        "🎵 Música",
        retos[0]!.id,
      );
      await prisma.$executeRawUnsafe(
        "UPDATE `Challenge` SET `category` = ? WHERE `id` = ?",
        "Tecnología",
        retos[1]!.id,
      );

      expect(await lanzar(m)).toBe(2);
      const filas = await prisma.challenge.findMany({
        where: { id: { in: retos.map((r) => r.id) } },
        orderBy: { slug: "asc" },
      });
      expect(filas.map((f) => f.category)).toEqual(["musica", "tecnologia"]);
    } finally {
      await lanzar(m).catch(() => undefined);
      await prisma.challenge.deleteMany({ where: { id: { in: retos.map((r) => r.id) } } });
    }
  });
});

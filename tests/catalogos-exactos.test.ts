/**
 * LOS CATÁLOGOS DE LA BASE DE DATOS COMPARAN EXACTO (PCK).
 *
 * Las columnas de texto usan `utf8mb4_unicode_ci`, que no distingue mayúsculas: un CHECK
 * `idioma IN ('es','en','de')` dejaba entrar 'ES', y un `REGEXP '^[0-9a-f]{64}$'` una huella en
 * mayúsculas. La app compara exacto, así que la fila entraba y la app no la reconocía. Se descubrió con
 * la moneda del premio (PMO) y la PCK lo cierra en todos:
 *
 *  1. ESTRUCTURAL, contra la base de datos de verdad (`information_schema.CHECK_CONSTRAINTS`): todo CHECK
 *     que compara una columna de texto con una lista, un valor o un patrón lleva `utf8mb4_bin`. Uno nuevo
 *     sin él → rojo con su nombre. Y el detector se prueba a sí mismo (no puede estar ciego).
 *  2. CADA CATÁLOGO DICE LO MISMO QUE SU CONSTANTE (el CHECK en vigor: la última migración que lo añade).
 *  3. DIENTES: cada columna rechaza su valor del catálogo en otra capitalización, y acepta el exacto (el
 *     control: si no, el rechazo podría venir de otra cosa).
 *
 * Para romperlo: quitar el `COLLATE utf8mb4_bin` de cualquier CHECK de `catalogos_exactos` (rojo 1 con
 * su nombre, y rojo 3 en su columna); añadir un valor a una constante sin su CHECK (rojo 2).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  MONEDAS_PREMIO,
  VALORES_ENTORNO_DIDIT,
  VALORES_ESTADO_VERIFICACION,
  VALORES_METODO_RETIRADA,
} from "../src/config/constants";
import type { PrismaClient } from "../src/generated/prisma/client";
import { IDIOMAS } from "../src/lib/formato";
import { generarPublicCode } from "../src/server/services/reto-codigo";

import { CATALOGOS_PCK2, FORMAS } from "./helpers/catalogos-bd";
import { valoresDelCheck } from "./helpers/checks";
import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";

let prisma: PrismaClient;
beforeAll(() => {
  prisma = createTestPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});

/**
 * Las comparaciones de una columna con texto (`IN (…)`, `= '…'`, `REGEXP`, `LIKE`) que NO van en binario.
 * MariaDB guarda el CHECK reescrito (`IN ('USD')` pasa a `= 'USD'`, todo en minúsculas), así que se lee
 * esa forma: `` `columna` [collate X] operador ``.
 */
export function comparacionesSinBinario(clausula: string): string[] {
  const fuera: string[] = [];
  const patron =
    /`(\w+)`((?:\s+collate\s+\w+)?)\s+(not\s+in\s*\(|in\s*\(|=\s*'|<>\s*'|!=\s*'|regexp\b|rlike\b|like\b)/gi;
  for (const m of clausula.matchAll(patron)) {
    const collate = m[2]!.trim().toLowerCase();
    if (collate !== "collate utf8mb4_bin") fuera.push(`${m[1]} ${m[3]!.trim()}`);
  }
  return fuera;
}

describe("1 · todo CHECK que compara texto lo hace en binario", () => {
  it("el detector ve lo que tiene que ver (control: no está ciego)", () => {
    expect(comparacionesSinBinario("`idioma` is null or `idioma` in ('es','en','de')")).toEqual([
      "idioma in (",
    ]);
    expect(comparacionesSinBinario("`moneda` = 'USD'")).toEqual(["moneda = '"]);
    expect(comparacionesSinBinario("`h` = '' or `h` regexp '^[0-9a-f]{64}$'")).toHaveLength(2);
    expect(comparacionesSinBinario("`x` collate utf8mb4_unicode_ci in ('a')")).toHaveLength(1);
    expect(comparacionesSinBinario("`x` not in ('a')")).toHaveLength(1);
    // Lo que sí vale, y lo que no es una comparación de texto.
    expect(comparacionesSinBinario("`prizeCurrency` collate utf8mb4_bin = 'USD'")).toEqual([]);
    expect(comparacionesSinBinario("json_valid(`payload`)")).toEqual([]);
  });

  it("en la base de datos de verdad, ninguno sin `utf8mb4_bin`", async () => {
    const filas = await prisma.$queryRaw<
      Array<{ TABLE_NAME: string; CONSTRAINT_NAME: string; CHECK_CLAUSE: string }>
    >`SELECT TABLE_NAME, CONSTRAINT_NAME, CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()`;
    // Control: la consulta ve los CHECK de catálogo (si mirara otra base de datos, saldría vacía y verde).
    const nombres = filas.map((f) => f.CONSTRAINT_NAME);
    for (const n of Object.keys(CATALOGOS)) expect(nombres).toContain(n);
    // Y los de la PCK2 (catálogos y formas): el detector los mira igual que a los de la PCK.
    for (const n of [...Object.keys(CATALOGOS_PCK2), ...Object.keys(FORMAS)]) {
      expect(nombres).toContain(n);
    }
    expect(nombres).toContain("PaymentMethod_ibanHuella_forma");
    expect(nombres).toContain("IbanHuella_huella_forma");

    const sinBinario = filas
      .map((f) => ({
        check: `${f.TABLE_NAME}.${f.CONSTRAINT_NAME}`,
        fuera: comparacionesSinBinario(f.CHECK_CLAUSE),
      }))
      .filter((f) => f.fuera.length > 0);
    expect(sinBinario, "un CHECK compara texto sin COLLATE utf8mb4_bin").toEqual([]);
  });
});

/** Cada CHECK de catálogo, con la constante que repite. */
const CATALOGOS: Record<string, readonly string[]> = {
  User_idioma_catalogo: IDIOMAS,
  User_identidadAprobadaEntorno_catalogo: VALORES_ENTORNO_DIDIT,
  VerificacionIdentidad_estado_catalogo: VALORES_ESTADO_VERIFICACION,
  VerificacionIdentidad_entorno_catalogo: VALORES_ENTORNO_DIDIT,
  Challenge_prizeCurrency_catalogo: MONEDAS_PREMIO,
  ChallengeResult_currency_catalogo: MONEDAS_PREMIO,
  WalletLedger_currency_catalogo: MONEDAS_PREMIO,
  Withdrawal_currency_catalogo: MONEDAS_PREMIO,
  PaymentMethod_metodo_catalogo: VALORES_METODO_RETIRADA,
  Withdrawal_metodo_catalogo: VALORES_METODO_RETIRADA,
};

describe("2 · cada catálogo de la base de datos dice lo mismo que su constante", () => {
  it.each(Object.entries(CATALOGOS))("%s", (nombre, constante) => {
    expect(valoresDelCheck(nombre)).toEqual([...constante]);
  });
});

/** Otra capitalización del mismo valor: la que la comparación sin binario confundiría con él. */
function otraCapitalizacion(v: string): string {
  const otra = v === v.toUpperCase() ? v.toLowerCase() : v.toUpperCase();
  if (otra === v) throw new Error(`«${v}» no tiene otra capitalización`);
  return otra;
}

describe("3 · cada columna rechaza su valor en otra capitalización", () => {
  /** Una fila de cada tabla, para cambiarle la columna con un UPDATE (lo que haría alguien a mano). */
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    await resetDb(prisma);
    const userId = await crearUsuario(prisma);
    ids.User = userId;
    ids.VerificacionIdentidad = (
      await prisma.verificacionIdentidad.create({
        data: { userId, diditSessionId: "sesion-catalogos", entorno: "live", estado: "CREADA" },
      })
    ).id;
    ids.PaymentMethod = (
      await prisma.paymentMethod.create({
        data: {
          userId,
          metodo: "BANK",
          datosPago: "v1:x:y:z",
          pista: "1332",
          ibanHuella: "a".repeat(64),
        },
      })
    ).id;
    await prisma.ibanHuella.create({ data: { huella: "c".repeat(64), userId, pista: "1332" } });
    ids.IbanHuella = "c".repeat(64);
    const reto = await prisma.challenge.create({
      data: {
        title: "Catálogos",
        slug: "catalogos",
        publicCode: generarPublicCode(),
        category: "fitness",
        prizeCurrency: "USD",
        prizeAmountCents: 5000,
        startsAt: new Date(),
        deadline: new Date(Date.now() + 86_400_000),
        createdById: userId,
      },
    });
    ids.Challenge = reto.id;
    ids.ChallengeResult = (
      await prisma.challengeResult.create({
        data: { challengeId: reto.id, userId, submissionId: "sub", rank: 1, currency: "USD" },
      })
    ).id;
    ids.WalletLedger = (
      await prisma.walletLedger.create({
        data: {
          userId,
          amountCents: 100,
          currency: "USD",
          entryType: "CREDIT",
          idempotencyKey: "catalogos",
        },
      })
    ).id;
    ids.Withdrawal = (
      await prisma.withdrawal.create({
        data: {
          userId,
          amountCents: 100,
          currency: "USD",
          metodo: "BANK",
          datosPago: "v1:x:y:z",
          pista: "1332",
          idempotencyKey: "catalogos",
        },
      })
    ).id;
  });

  /** [check, tabla, columna, clave primaria, el valor exacto del catálogo]. */
  const CASOS: Array<[string, string, string, string, string]> = [
    ["User_idioma_catalogo", "User", "idioma", "id", "es"],
    ["User_identidadAprobadaEntorno_catalogo", "User", "identidadAprobadaEntorno", "id", "live"],
    ["VerificacionIdentidad_estado_catalogo", "VerificacionIdentidad", "estado", "id", "APROBADA"],
    ["VerificacionIdentidad_entorno_catalogo", "VerificacionIdentidad", "entorno", "id", "sandbox"],
    ["PaymentMethod_ibanHuella_forma", "PaymentMethod", "ibanHuella", "id", "b".repeat(64)],
    ["PaymentMethod_metodo_catalogo", "PaymentMethod", "metodo", "id", "BANK"],
    ["IbanHuella_huella_forma", "IbanHuella", "huella", "huella", "d".repeat(64)],
    ["Challenge_prizeCurrency_catalogo", "Challenge", "prizeCurrency", "id", "USD"],
    ["ChallengeResult_currency_catalogo", "ChallengeResult", "currency", "id", "USD"],
    ["WalletLedger_currency_catalogo", "WalletLedger", "currency", "id", "USD"],
    ["Withdrawal_currency_catalogo", "Withdrawal", "currency", "id", "USD"],
    ["Withdrawal_metodo_catalogo", "Withdrawal", "metodo", "id", "BANK"],
  ];

  it.each(CASOS)("%s", async (check, tabla, columna, pk, exacto) => {
    const poner = (valor: string) =>
      prisma.$executeRawUnsafe(
        `UPDATE \`${tabla}\` SET \`${columna}\` = ? WHERE \`${pk}\` = ?`,
        valor,
        ids[tabla]!,
      );
    await expect(poner(otraCapitalizacion(exacto)), "otra capitalización entró").rejects.toThrow(
      new RegExp(`${check}|CONSTRAINT`),
    );
    // El control: el valor exacto sí entra (y la fila queda con él, que es la clave para el siguiente).
    expect(await poner(exacto)).toBe(1);
    if (pk === columna) ids[tabla] = exacto;
  });
});

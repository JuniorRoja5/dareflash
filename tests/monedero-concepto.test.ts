/**
 * CADA MOVIMIENTO DEL MONEDERO SE LLAMA POR SU NOMBRE (PQA-1, hallazgo 39) — contra la BD.
 *
 * La cadena entera, sin huecos:
 *  1. `catalogos-sin-check` vigila que cada `applyWallet` escriba un `refType` de `VALORES_REF_WALLET`.
 *  2. Aquí: CADA valor de ese catálogo tiene su frase propia (no el genérico «Movimiento»), y el
 *     `Record` de la vista no compila si falta uno.
 *  3. Y el premio dice DE QUÉ RETO: el movimiento que escribe el cierre (`refType` CHALLENGE, `refId`
 *     el reto) sale como «Premio · <título>». Antes la vista esperaba "PRIZE", que nadie escribe, y
 *     todos los premios salían como «Movimiento».
 *  El `refId` NO sale del servicio: en un ajuste es el id del admin.
 *
 * Para romperlo: volver a `case "PRIZE"` (rojo el premio), quitar una frase del catálogo (no compila;
 * y rojo aquí si se rellena con el genérico), o devolver `refId` en el DTO (rojo).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { DEFAULT_CURRENCY, VALORES_REF_WALLET } from "@/config/constants";
import { conceptoDeMovimiento } from "@/app/(app)/(shell)/wallet/movimientos-monedero";
import { porQueNoSePuedePedir } from "@/lib/retirada";
import { crearT } from "@/textos/plantilla";
import { de } from "@/textos/de";
import { en } from "@/textos/en";
import { es } from "@/textos/es";
import type { PrismaClient } from "../src/generated/prisma/client";
import { applyWallet } from "../src/server/services/ledger";
import { generarPublicCode } from "../src/server/services/reto-codigo";
import { misMovimientosMonedero } from "../src/server/services/retirada";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";

const T = {
  es: crearT(es.monedero, "es"),
  en: crearT(en.monedero, "en"),
  de: crearT(de.monedero, "de"),
};

describe("la frase de cada concepto", () => {
  it.each(["es", "en", "de"] as const)(
    "%s: cada refType del catálogo tiene la suya, distinta del genérico y de las demás",
    (idioma) => {
      const t = T[idioma];
      const frases = VALORES_REF_WALLET.map((ref) =>
        conceptoDeMovimiento(t, { concepto: ref, reto: "Reto X" }),
      );
      for (const [i, f] of frases.entries()) {
        expect(f, VALORES_REF_WALLET[i]).not.toBe(t("conceptoOtro"));
        expect(f.length, VALORES_REF_WALLET[i]).toBeGreaterThan(3);
      }
      expect(new Set(frases).size).toBe(frases.length);
    },
  );

  it("el premio con su reto, sin reto el genérico de premio, y lo desconocido «Movimiento»", () => {
    const t = T.es;
    expect(conceptoDeMovimiento(t, { concepto: "CHALLENGE", reto: "Saltos de longitud" })).toBe(
      "Premio · Saltos de longitud",
    );
    expect(conceptoDeMovimiento(t, { concepto: "CHALLENGE", reto: null })).toBe(
      "Premio de un reto",
    );
    expect(conceptoDeMovimiento(t, { concepto: "PRIZE", reto: null })).toBe("Movimiento");
    expect(conceptoDeMovimiento(t, { concepto: null, reto: null })).toBe("Movimiento");
  });
});

describe("por qué no se puede pedir (pura)", () => {
  it.each([
    ["", 9000, "FALTA_IMPORTE"],
    ["   ", 9000, "FALTA_IMPORTE"],
    ["abc", 9000, "FORMATO"],
    ["50,123", 9000, "FORMATO"],
    ["20", 9000, "BAJO_MINIMO"],
    // El mínimo ANTES que el saldo, como `evaluarImporte`: a quien tiene 20 y pide 20, el mínimo.
    ["20", 2000, "BAJO_MINIMO"],
    ["100", 9000, "SIN_SALDO"],
    ["60", 9000, null],
    ["90,00", 9000, null],
  ] as const)("«%s» con saldo %i → %s", (entrada, saldo, esperado) => {
    expect(porQueNoSePuedePedir(entrada, saldo)).toBe(esperado);
  });
});

let prisma: PrismaClient;
let userId: string;

beforeAll(() => {
  prisma = createTestPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  userId = await crearUsuario(prisma);
});

describe("el premio en los movimientos", () => {
  it("el movimiento que escribe el cierre trae el título de su reto, y nunca el refId", async () => {
    const admin = await crearUsuario(prisma);
    const reto = await prisma.challenge.create({
      data: {
        title: "Saltos de longitud",
        slug: "saltos-de-longitud",
        publicCode: generarPublicCode(),
        category: "fitness",
        status: "CLOSED",
        prizeCurrency: "USD",
        startsAt: new Date(Date.now() - 2 * 86_400_000),
        deadline: new Date(Date.now() - 86_400_000),
        createdById: admin,
      },
      select: { id: true },
    });
    // La MISMA forma que el cierre (`cierre-reto`): refType CHALLENGE, refId el reto.
    await applyWallet(prisma, {
      userId,
      amountCents: 5000,
      currency: DEFAULT_CURRENCY,
      entryType: "CREDIT",
      refType: "CHALLENGE",
      refId: reto.id,
      idempotencyKey: `pqa-premio:${userId}`,
    });
    // Y un ajuste del equipo, cuyo refId es el id del admin: no puede salir.
    await applyWallet(prisma, {
      userId,
      amountCents: 1000,
      currency: DEFAULT_CURRENCY,
      entryType: "CREDIT",
      refType: "ADMIN",
      refId: admin,
      idempotencyKey: `pqa-ajuste:${userId}`,
    });

    const { items } = await misMovimientosMonedero(prisma, userId);
    const premio = items.find((m) => m.concepto === "CHALLENGE")!;
    const ajuste = items.find((m) => m.concepto === "ADMIN")!;
    expect(premio.reto).toBe("Saltos de longitud");
    expect(conceptoDeMovimiento(T.es, premio)).toBe("Premio · Saltos de longitud");
    expect(ajuste.reto).toBeNull();
    for (const m of items) expect(Object.keys(m)).not.toContain("refId");
    expect(JSON.stringify(items)).not.toContain(admin);
  });

  it("un premio cuyo reto ya no está: el genérico de premio, no un hueco", async () => {
    await applyWallet(prisma, {
      userId,
      amountCents: 5000,
      currency: DEFAULT_CURRENCY,
      entryType: "CREDIT",
      refType: "CHALLENGE",
      refId: "reto-que-no-existe",
      idempotencyKey: `pqa-premio-huerfano:${userId}`,
    });
    const [m] = (await misMovimientosMonedero(prisma, userId)).items;
    expect(m?.reto).toBeNull();
    expect(conceptoDeMovimiento(T.es, m!)).toBe("Premio de un reto");
  });
});

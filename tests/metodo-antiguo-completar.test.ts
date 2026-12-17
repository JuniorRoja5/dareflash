/**
 * UN IBAN DE ANTES DE WISE (PCI · paso 4).
 *
 * Los métodos guardados antes de la PCI siguen valiendo, pero les faltan la moneda en que se recibe
 * y la dirección (`moneda` NULL es la marca que deja la migración `cobro_wise`). Hasta completarlos:
 *  - pedir un cobro con ellos es METODO_INCOMPLETO, sin débito ni retirada, decidido DENTRO de la
 *    transacción (el método se lee con el `User` ya bloqueado);
 *  - «Completar» es reemplazarlo (mismo PUT) y, hecho eso, cobra;
 *  - una retirada pedida ANTES conserva su copia tal cual: completar el método no la reescribe.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { cuentaDeIban } from "./helpers/cuentas";

const H = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));

vi.mock("@/config/constants", async (original) => ({
  ...(await original<typeof import("../src/config/constants")>()),
  VERIFICACION_IDENTIDAD_EXIGIDA: true,
}));
vi.mock("@/config/env", () => ({
  get env() {
    return H.env;
  },
}));

const { falso } = await import("./helpers/valores-falsos");
H.env = {
  PAGOS_SECRET: falso("pagos-metodo-antiguo-de-cuarenta-caracteres"),
  AUTH_SECRET: falso("auth-metodo-antiguo"),
  APP_URL: "https://x.test",
  DIDIT_API_KEY: falso("didit-api-metodo-antiguo"),
  DIDIT_WORKFLOW_ID: "workflow-de-prueba",
  DIDIT_WEBHOOK_SECRET: falso("didit-webhook-metodo-antiguo"),
  DIDIT_ENTORNO: "live",
  DIDIT_APP_ID: "app-de-prueba",
};

const { huellasIban, cifrarNombreVerificado, cifrarDatoDePago, descifrarDatoDePago } =
  await import("../src/server/security/cifrado-pagos");
const { serializarNombreVerificado } = await import("../src/lib/titular-coincide");
const { reemplazarMetodoPago, misMetodosPago } =
  await import("../src/server/services/metodos-pago");
const { solicitarRetirada } = await import("../src/server/services/retirada");
const { applyWallet } = await import("../src/server/services/ledger");
const { DEFAULT_CURRENCY } = await import("../src/config/constants");

const IBAN = "ES9121000418450200051332";
const V1 = JSON.stringify({ iban: IBAN, titular: "Marta Ruiz" });

let prisma: PrismaClient;
let ana: string;
let aprobacion: string;
beforeAll(() => {
  prisma = createTestPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  ana = await crearUsuario(prisma);
  const v = await prisma.verificacionIdentidad.create({
    data: {
      userId: ana,
      diditSessionId: randomUUID(),
      entorno: "live",
      estado: "APROBADA",
      creadaEn: new Date(),
      decididaEn: new Date(),
    },
    select: { id: true },
  });
  aprobacion = v.id;
  await prisma.user.update({
    where: { id: ana },
    data: {
      identidadAprobadaId: v.id,
      identidadAprobadaEntorno: "live",
      nombreVerificadoCifrado: cifrarNombreVerificado(
        serializarNombreVerificado({ nombre: "Marta", apellidos: "Ruiz" }),
      ),
    },
  });
  await applyWallet(prisma, {
    userId: ana,
    amountCents: 20_000,
    currency: DEFAULT_CURRENCY,
    entryType: "CREDIT",
    idempotencyKey: `semilla:${ana}`,
  });
});

/** Un método como los que dejó la migración: v1, titular COMPROBADO, con huella y sin moneda. */
async function metodoAntiguo(): Promise<string> {
  const m = await prisma.paymentMethod.create({
    data: {
      userId: ana,
      metodo: "BANK",
      datosPago: cifrarDatoDePago(V1),
      pista: IBAN.slice(-4),
      ibanHuella: huellasIban(IBAN)[0]!,
      verificacionId: aprobacion,
    },
    select: { id: true },
  });
  return m.id;
}

const pedir = (metodoPagoId: string, db: PrismaClient = prisma) =>
  solicitarRetirada(db, { userId: ana, importeCents: 6_000, metodoPagoId, clave: randomUUID() });

const saldo = async () =>
  (await prisma.user.findUniqueOrThrow({ where: { id: ana } })).walletBalanceCents;

describe("un IBAN de antes de Wise", () => {
  it("se ve, marcado como por completar", async () => {
    const id = await metodoAntiguo();
    const [m] = await misMetodosPago(prisma, ana, aprobacion);
    expect(m).toMatchObject({ id, completo: false, comprobacion: "COMPROBADO", moneda: null });
  });

  it("no cobra: METODO_INCOMPLETO, sin débito ni retirada", async () => {
    const r = await pedir(await metodoAntiguo());
    expect(r).toMatchObject({ ok: false, rechazo: "METODO_INCOMPLETO", retiradaId: null });
    expect(await saldo()).toBe(20_000);
    expect(await prisma.withdrawal.count()).toBe(0);
  });

  it("se decide DENTRO de la transacción: el cliente raíz no toca ni el método ni el User", async () => {
    const id = await metodoAntiguo();
    const vigilado = new Proxy(prisma, {
      get(objetivo, prop, receptor) {
        if (prop === "paymentMethod" || prop === "user") {
          throw new Error(`lectura de ${String(prop)} fuera de la transacción`);
        }
        const v = Reflect.get(objetivo, prop, receptor) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(objetivo) : v;
      },
    });
    expect((await pedir(id, vigilado)).rechazo).toBe("METODO_INCOMPLETO");
    expect(await saldo()).toBe(20_000);
  });

  it("completarlo (reemplazarlo con moneda y dirección) lo deja cobrar, y la retirada copia la moneda", async () => {
    const viejo = await metodoAntiguo();
    const r = await reemplazarMetodoPago(prisma, {
      userId: ana,
      metodoId: viejo,
      cuenta: cuentaDeIban({ iban: IBAN, titular: "Marta Ruiz" }),
    });
    if (!r.ok) throw new Error(`no se completó: ${r.rechazo}`);
    const [m] = await misMetodosPago(prisma, ana, aprobacion);
    expect(m).toMatchObject({ completo: true, moneda: "EUR", pais: "ES" });

    const p = await pedir(r.id);
    expect(p.ok).toBe(true);
    const w = await prisma.withdrawal.findFirstOrThrow({ where: { userId: ana } });
    expect(w).toMatchObject({ monedaCobro: "EUR", paisCobro: "ES", tipoCuenta: "iban" });
    expect(await saldo()).toBe(14_000);
  });

  it("una retirada pedida ANTES conserva su copia: completar el método no la toca", async () => {
    const viejo = await metodoAntiguo();
    const copia = cifrarDatoDePago(V1);
    const antes = await prisma.withdrawal.create({
      data: {
        userId: ana,
        amountCents: 5_000,
        currency: DEFAULT_CURRENCY,
        status: "PENDING",
        metodo: "BANK",
        datosPago: copia,
        pista: IBAN.slice(-4),
        idempotencyKey: `retirada-antigua:${ana}`,
      },
    });
    const r = await reemplazarMetodoPago(prisma, {
      userId: ana,
      metodoId: viejo,
      cuenta: cuentaDeIban({ iban: IBAN, titular: "Marta Ruiz" }),
    });
    expect(r.ok).toBe(true);
    const despues = await prisma.withdrawal.findUniqueOrThrow({ where: { id: antes.id } });
    expect(despues.datosPago).toBe(copia);
    expect(JSON.parse(descifrarDatoDePago(despues.datosPago!))).toEqual(JSON.parse(V1));
    expect(despues).toMatchObject({ monedaCobro: null, paisCobro: null, status: "PENDING" });
  });
});

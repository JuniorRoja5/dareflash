/**
 * DEVOLVER UN COBRO Y MARCARLO COMO PAGADO (PQA-1, hallazgos 46, 47 y 50).
 *
 *  - Desde EN PROCESO se puede «Devolver al usuario» (la transferencia rebotó): es el MISMO camino que
 *    el rechazo —reembolso EXACTO con su fila de ledger `WITHDRAWAL_REFUND`, motivo obligatorio,
 *    REJECTED final— y la traza dice que fue una devolución. La RECONCILIACIÓN sigue cuadrando: la
 *    pasada general no encuentra ningún descuadre después.
 *  - «Marcar como pagada» acepta una referencia de la transferencia OPCIONAL: se guarda, sale en la
 *    lista del panel y en la traza. Solo al pagar, y con su tope.
 *
 * Para romperlo: quitar `REJECTED` de los sucesores de PROCESSING (rojo devolver), no escribir
 * `referenciaPago` (rojo la referencia), o mover la validación de la referencia DESPUÉS del reembolso
 * (rojo: un «no se ha podido» que ya devolvió dinero no aplica aquí, pero sí el estado).
 */
import { falso } from "./helpers/valores-falsos";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** El enlace de los correos de un cobro resuelto (PQA-1): cualquier origen de prueba. */
const APP_URL_PRUEBA = "https://plataforma.test";

vi.mock("@/config/constants", async (original) => ({
  ...(await original<typeof import("@/config/constants")>()),
  VERIFICACION_IDENTIDAD_EXIGIDA: false,
}));
vi.mock("@/config/env", () => ({
  env: { PAGOS_SECRET: "p".repeat(40), AUTH_SECRET: falso("auth-secret-devolver-pagar") },
}));

import { DEFAULT_CURRENCY } from "@/config/constants";
import { REFERENCIA_PAGO_MAX } from "@/lib/retirada";
import type { PrismaClient } from "../src/generated/prisma/client";
import { pasadaGeneral } from "../src/server/services/reconciliacion-saldos";
import { listarRetiradas, transicionarRetirada } from "../src/server/services/retirada-admin";
import { solicitarRetirada } from "../src/server/services/retirada";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { cuentaDeIban } from "./helpers/cuentas";

let prisma: PrismaClient;
let userId: string;
let adminId: string;
let n = 0;

const BANCO = { metodo: "BANK", iban: "ES9121000418450200051332", titular: "Marta Ruiz" } as const;

beforeAll(() => {
  prisma = createTestPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  n = 0;
  userId = await crearUsuario(prisma);
  adminId = await crearUsuario(prisma, { username: "la_admin" });
});

/** Saldo por ledger, método guardado y solicitud: deja una retirada PENDING de `cents`. */
async function pedir(cents = 7500): Promise<string> {
  n += 1;
  const { applyWallet } = await import("../src/server/services/ledger");
  await applyWallet(prisma, {
    userId,
    amountCents: cents,
    currency: DEFAULT_CURRENCY,
    entryType: "CREDIT",
    idempotencyKey: `semilla:${userId}:${n}`,
  });
  const { guardarMetodoPago } = await import("../src/server/services/metodos-pago");
  const m = await guardarMetodoPago(prisma, { userId, cuenta: cuentaDeIban(BANCO) });
  expect(m.ok).toBe(true);
  const r = await solicitarRetirada(prisma, {
    userId,
    importeCents: cents,
    metodoPagoId: m.ok ? m.id : "",
    clave: `6666666${n}-2222-4333-8444-555555555551`,
  });
  expect(r.ok).toBe(true);
  return r.retiradaId!;
}

async function enProceso(cents = 7500): Promise<string> {
  const id = await pedir(cents);
  expect(
    (
      await transicionarRetirada(prisma, {
        appUrl: APP_URL_PRUEBA,
        retiradaId: id,
        adminId,
        hasta: "APPROVED",
      })
    ).ok,
  ).toBe(true);
  expect(
    (
      await transicionarRetirada(prisma, {
        appUrl: APP_URL_PRUEBA,
        retiradaId: id,
        adminId,
        hasta: "PROCESSING",
      })
    ).ok,
  ).toBe(true);
  return id;
}

const saldo = async () =>
  (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).walletBalanceCents;
const fila = (id: string) => prisma.withdrawal.findUniqueOrThrow({ where: { id } });
const traza = async (id: string) =>
  (
    await prisma.auditLog.findMany({
      where: { action: "WITHDRAWAL_TRANSITION", targetId: id },
      orderBy: { createdAt: "asc" },
    })
  ).at(-1)!.metadata as Record<string, unknown>;

describe("devolver al usuario (desde EN PROCESO)", () => {
  it("devuelve el importe EXACTO con su fila de ledger, queda RECHAZADA y la traza dice devolución", async () => {
    const id = await enProceso(7500);
    expect(await saldo(), "el dinero no salió al pedir").toBe(0);

    const r = await transicionarRetirada(prisma, {
      appUrl: APP_URL_PRUEBA,
      retiradaId: id,
      adminId,
      hasta: "REJECTED",
      motivo: "DATOS_BANCARIOS",
    });
    expect(r).toEqual({ ok: true, rechazo: null, estado: "REJECTED", devueltoCents: 7500 });
    expect(await saldo()).toBe(7500);

    const reembolso = await prisma.walletLedger.findMany({
      where: { userId, refType: "WITHDRAWAL_REFUND", refId: id },
    });
    expect(reembolso).toHaveLength(1);
    expect(reembolso[0]!.amountCents).toBe(7500);
    expect(reembolso[0]!.entryType).toBe("CREDIT");

    const f = await fila(id);
    expect(f.status).toBe("REJECTED");
    expect(f.motivoRechazo).toBe("DATOS_BANCARIOS");
    expect(await traza(id)).toMatchObject({
      desde: "PROCESSING",
      hasta: "REJECTED",
      devolucion: true,
      devueltoCents: 7500,
    });
  });

  it("la reconciliación sigue cuadrando después: ningún descuadre en la pasada general", async () => {
    const devuelta = await enProceso(7500);
    await transicionarRetirada(prisma, {
      appUrl: APP_URL_PRUEBA,
      retiradaId: devuelta,
      adminId,
      hasta: "REJECTED",
      motivo: "OTRO",
      motivoTexto: "El banco devolvió la transferencia: revisa el IBAN.",
    });
    // Y otra pagada al lado, para que la pasada mire una cuenta con los dos caminos.
    const pagada = await enProceso(5000);
    await transicionarRetirada(prisma, {
      appUrl: APP_URL_PRUEBA,
      retiradaId: pagada,
      adminId,
      hasta: "PAID",
    });

    expect(await saldo()).toBe(7500);
    expect(await pasadaGeneral(prisma)).toEqual([]);
  });

  it("sin motivo no devuelve nada: MOTIVO_OBLIGATORIO y sigue EN PROCESO", async () => {
    const id = await enProceso();
    const r = await transicionarRetirada(prisma, {
      appUrl: APP_URL_PRUEBA,
      retiradaId: id,
      adminId,
      hasta: "REJECTED",
    });
    expect(r.rechazo).toBe("MOTIVO_OBLIGATORIO");
    expect(await saldo()).toBe(0);
    expect((await fila(id)).status).toBe("PROCESSING");
  });

  it("dos veces: la segunda no pasa, y el dinero vuelve UNA vez", async () => {
    const id = await enProceso(7500);
    const una = {
      appUrl: APP_URL_PRUEBA,
      retiradaId: id,
      adminId,
      hasta: "REJECTED" as const,
      motivo: "DATOS_BANCARIOS",
    };
    expect((await transicionarRetirada(prisma, una)).ok).toBe(true);
    expect((await transicionarRetirada(prisma, una)).rechazo).toBe("TRANSICION_INVALIDA");
    expect(await saldo()).toBe(7500);
  });

  it("un rechazo ANTES de transferir no se marca como devolución", async () => {
    const id = await pedir();
    await transicionarRetirada(prisma, {
      appUrl: APP_URL_PRUEBA,
      retiradaId: id,
      adminId,
      hasta: "REJECTED",
      motivo: "DATOS_BANCARIOS",
    });
    expect(await traza(id)).not.toHaveProperty("devolucion");
  });
});

describe("marcar como pagada, con referencia opcional", () => {
  it("guarda la referencia, la enseña la lista del panel y va en la traza", async () => {
    const id = await enProceso();
    const r = await transicionarRetirada(prisma, {
      appUrl: APP_URL_PRUEBA,
      retiradaId: id,
      adminId,
      hasta: "PAID",
      referencia: "  TRF-2026-0042  ",
    });
    expect(r.ok).toBe(true);
    expect((await fila(id)).referenciaPago).toBe("TRF-2026-0042");
    expect((await listarRetiradas(prisma)).items[0]!.referenciaPago).toBe("TRF-2026-0042");
    expect(await traza(id)).toMatchObject({ hasta: "PAID", referencia: "TRF-2026-0042" });
  });

  it("sin referencia (o en blanco): pagada igual, con la referencia vacía", async () => {
    const id = await enProceso();
    await transicionarRetirada(prisma, {
      appUrl: APP_URL_PRUEBA,
      retiradaId: id,
      adminId,
      hasta: "PAID",
      referencia: "  ",
    });
    expect((await fila(id)).status).toBe("PAID");
    expect((await fila(id)).referenciaPago).toBeNull();
    expect(await traza(id)).toMatchObject({ referencia: null });
  });

  it("una referencia en otra transición: REFERENCIA_SOBRA, y no se mueve nada", async () => {
    const id = await pedir();
    const r = await transicionarRetirada(prisma, {
      appUrl: APP_URL_PRUEBA,
      retiradaId: id,
      adminId,
      hasta: "APPROVED",
      referencia: "TRF-1",
    });
    expect(r.rechazo).toBe("REFERENCIA_SOBRA");
    expect((await fila(id)).status).toBe("PENDING");
  });

  it("demasiado larga: REFERENCIA_LARGA, y sigue EN PROCESO", async () => {
    const id = await enProceso();
    const r = await transicionarRetirada(prisma, {
      appUrl: APP_URL_PRUEBA,
      retiradaId: id,
      adminId,
      hasta: "PAID",
      referencia: "x".repeat(REFERENCIA_PAGO_MAX + 1),
    });
    expect(r.rechazo).toBe("REFERENCIA_LARGA");
    expect((await fila(id)).status).toBe("PROCESSING");
  });
});

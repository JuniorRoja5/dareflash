/**
 * RECALCULAR UN SALDO DESDE SU LEDGER (PRC · corrección), contra la base real.
 *
 *  1. Cierra el incidente en la misma transacción y la retirada vuelve a funcionar; deja el AuditLog
 *     con el admin, la cuenta, el saldo, antes, después y el motivo. También en créditos de empresa.
 *  2. Un escritor concurrente: el FOR UPDATE los ordena y el resultado cuadra (la reconciliación
 *     siguiente no ve nada).
 *  3. Rechazos sin escribir nada: incidente cerrado, de otro motivo, inexistente, sin motivo.
 *  4. La ruta: solo el rol del monedero (un MODERATOR → 403), el motivo obligatorio, y responde
 *     las cifras.
 *
 * Para romperlo: quitar el `FOR UPDATE` de `bloquearYLeer` (rojo 2), quitar `revisarCuentaEnTx` del
 * recálculo (rojo 1: el incidente sigue abierto), aceptar un NEGATIVO (rojo 3).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/config/constants", async (original) => ({
  ...(await original<typeof import("@/config/constants")>()),
  VERIFICACION_IDENTIDAD_EXIGIDA: false,
}));

import type { PrismaClient } from "../src/generated/prisma/client";

const H = vi.hoisted(() => ({
  prisma: null as unknown as PrismaClient,
  user: {
    userId: "",
    sessionId: "s1",
    role: "ADMIN" as "ADMIN" | "MODERATOR" | "USER",
    emailVerified: new Date() as Date | null,
  },
}));

vi.mock("@/server/db/client", () => ({
  get prisma() {
    return H.prisma;
  },
}));
vi.mock("@/config/env", async () => {
  const { falso } = await import("./helpers/valores-falsos");
  return {
    env: {
      PAGOS_SECRET: falso("pagos-regularizacion"),
      AUTH_SECRET: falso("auth-regularizacion"),
    },
  };
});
vi.mock("@/server/auth/mutating-route", () => ({
  mutatingRoute:
    (handler: (req: Request, ctx: unknown, rc: unknown) => Promise<Response>) =>
    (req: Request, rc: unknown) =>
      handler(req, { user: H.user, env: {}, prisma: H.prisma }, rc),
}));
vi.mock("@/server/auth/current-user", () => ({
  getCurrentUser: async () => (H.user.userId ? H.user : null),
}));

import {
  DEFAULT_CURRENCY,
  RAZON_AJUSTE_ADMIN,
  RECALCULO_MOTIVO_MIN,
  RETIRADA_MINIMA_CENTS,
} from "@/config/constants";
import { POST } from "../src/app/api/panel/monedero/descuadres/recalcular/route";
import { aplicarCreditos } from "../src/server/services/creditos";
import { applyPoints, applyWallet } from "../src/server/services/ledger";
import { guardarMetodoPago } from "../src/server/services/metodos-pago";
import { reconciliarSaldos } from "../src/server/services/reconciliacion-saldos";
import { recalcularSaldoDesdeLedger } from "../src/server/services/regularizacion-saldo";
import { solicitarRetirada } from "../src/server/services/retirada";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { cuentaDeIban } from "./helpers/cuentas";

const AHORA = new Date("2026-12-11T09:00:00.000Z");
const MOTIVO = "La fila del premio entró sin mover el saldo (cierre interrumpido).";

let prisma: PrismaClient;
let admin: string;
beforeAll(() => {
  prisma = createTestPrisma();
  H.prisma = prisma;
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  admin = await crearUsuario(prisma, { username: "la_admin" });
  H.user.userId = admin;
  H.user.role = "ADMIN";
});

let n = 0;
const clave = (p: string) => `prc-reg:${p}:${(n += 1)}`;

/** Una persona con 120 puntos y 500 $ cuadrados, y una fila de +30 puntos que no movió el saldo. */
async function conDescuadreDePuntos(): Promise<{ ana: string; incidenteId: string }> {
  const ana = await crearUsuario(prisma);
  await applyPoints(prisma, {
    userId: ana,
    delta: 120,
    reason: RAZON_AJUSTE_ADMIN,
    idempotencyKey: clave("p"),
  });
  await applyWallet(prisma, {
    userId: ana,
    amountCents: 50_000,
    currency: DEFAULT_CURRENCY,
    entryType: "CREDIT",
    idempotencyKey: clave("w"),
  });
  await prisma.pointsLedger.create({
    data: { userId: ana, delta: 30, reason: RAZON_AJUSTE_ADMIN, idempotencyKey: clave("suelta") },
  });
  await reconciliarSaldos(prisma, { ahora: AHORA });
  const d = await prisma.descuadreSaldo.findFirstOrThrow({ where: { cuentaId: ana } });
  return { ana, incidenteId: d.id };
}

const recalcular = (incidenteId: string, motivo = MOTIVO) =>
  recalcularSaldoDesdeLedger(prisma, { adminId: admin, incidenteId, motivo, ahora: AHORA });

const puntos = async (id: string) =>
  (await prisma.user.findUniqueOrThrow({ where: { id } })).pointsBalance;

async function pedirCobro(userId: string) {
  const m = await guardarMetodoPago(prisma, {
    userId,
    cuenta: cuentaDeIban({
      metodo: "BANK",
      iban: "ES9121000418450200051332",
      titular: "Marta Ruiz",
    }),
  });
  if (!m.ok) throw new Error(`fixture: ${m.rechazo}`);
  return solicitarRetirada(prisma, {
    userId,
    importeCents: RETIRADA_MINIMA_CENTS,
    metodoPagoId: m.id,
    clave: crypto.randomUUID(),
  });
}

describe("1 · recalcular cierra el incidente", () => {
  it("el saldo pasa a la suma, el incidente se cierra y la retirada vuelve a funcionar", async () => {
    const { ana, incidenteId } = await conDescuadreDePuntos();
    expect((await pedirCobro(ana)).rechazo).toBe("SALDO_EN_REVISION");

    const r = await recalcular(incidenteId);
    expect(r).toEqual({ ok: true, saldo: "PUNTOS", antes: 120, despues: 150, cerrado: true });
    expect(await puntos(ana)).toBe(150);
    const d = await prisma.descuadreSaldo.findUniqueOrThrow({ where: { id: incidenteId } });
    expect(d.resueltoEn).toEqual(AHORA);
    expect(d.claveAbierta).toBeNull();

    // Ni una fila de ledger nueva: es el caché lo que se recalcula.
    expect(await prisma.pointsLedger.count({ where: { userId: ana } })).toBe(2);
    expect((await pedirCobro(ana)).ok).toBe(true);
  });

  it("deja el AuditLog: el admin, la cuenta, el saldo, antes, después y el motivo", async () => {
    const { ana, incidenteId } = await conDescuadreDePuntos();
    await recalcular(incidenteId);
    const a = await prisma.auditLog.findFirstOrThrow({ where: { action: "SALDO_RECALCULADO" } });
    expect(a).toMatchObject({ actorId: admin, targetType: "USER", targetId: ana });
    expect(a.metadata).toEqual({
      incidenteId,
      saldo: "PUNTOS",
      antes: 120,
      despues: 150,
      motivo: MOTIVO,
    });
  });

  it("los créditos de una empresa, igual (bloquea la Empresa, no el User)", async () => {
    const dueno = await crearUsuario(prisma);
    const e = await prisma.empresa.create({
      data: {
        ownerUserId: dueno,
        nombre: "Empresa PRC",
        tipoCuenta: "EMPRESA",
        tipoNegocio: "FISICO",
        estado: "VERIFICADA",
        paisIso: "ES",
        personaContacto: "Lucía",
      },
      select: { id: true },
    });
    await aplicarCreditos(prisma, {
      empresaId: e.id,
      delta: 40,
      reason: "AJUSTE_ADMIN",
      idempotencyKey: clave("c"),
    });
    await prisma.empresa.update({ where: { id: e.id }, data: { creditosSaldo: 7 } });
    await reconciliarSaldos(prisma, { ahora: AHORA });
    const d = await prisma.descuadreSaldo.findFirstOrThrow({ where: { cuentaId: e.id } });
    expect(await recalcular(d.id)).toMatchObject({
      ok: true,
      antes: 7,
      despues: 40,
      cerrado: true,
    });
  });

  it("si el saldo baja de cero al recalcular, el NEGATIVO se abre (y se avisa)", async () => {
    const { ana } = await conDescuadreDePuntos();
    // Una fila de −500 que nunca movió el saldo: la suma es negativa.
    await prisma.pointsLedger.create({
      data: { userId: ana, delta: -500, reason: RAZON_AJUSTE_ADMIN, idempotencyKey: clave("n") },
    });
    const d = await prisma.descuadreSaldo.findFirstOrThrow({ where: { cuentaId: ana } });
    const r = await recalcularSaldoDesdeLedger(prisma, {
      adminId: admin,
      incidenteId: d.id,
      motivo: MOTIVO,
      ahora: AHORA,
      adminEmail: "equipo@x.test",
    });
    expect(r).toMatchObject({ ok: true, despues: -350, cerrado: true });
    expect(
      await prisma.descuadreSaldo.findMany({
        where: { resueltoEn: null },
        select: { motivo: true },
      }),
    ).toEqual([{ motivo: "NEGATIVO" }]);
    expect(await prisma.job.count({ where: { type: "SEND_EMAIL" } })).toBe(1);
  });
});

describe("2 · un escritor concurrente", () => {
  it.each([
    ["el escritor primero", 0],
    ["el recálculo primero", 1],
  ])("%s: el FOR UPDATE los ordena y el resultado cuadra", async (_, orden) => {
    const { ana, incidenteId } = await conDescuadreDePuntos();
    const escritor = () =>
      applyPoints(
        prisma,
        { userId: ana, delta: 5, reason: RAZON_AJUSTE_ADMIN, idempotencyKey: clave("c") },
        // Retiene el User bloqueado entre leer y escribir el saldo: el recálculo tiene que esperarlo.
        { holdMs: 300 },
      );
    const [a, b] =
      orden === 0
        ? [escritor, () => recalcular(incidenteId)]
        : [() => recalcular(incidenteId), escritor];
    const primero = a();
    await new Promise((r) => setTimeout(r, 50));
    await Promise.all([primero, b()]);

    expect(await puntos(ana)).toBe(155);
    const r = await reconciliarSaldos(prisma, { ahora: new Date(AHORA.getTime() + 60_000) });
    expect(r).toMatchObject({ sospechosas: 0, abiertos: 0 });
    expect(await prisma.descuadreSaldo.count({ where: { resueltoEn: null } })).toBe(0);
  });
});

describe("3 · rechazos, sin escribir nada", () => {
  async function nadaCambia(ana: string, antes: number): Promise<void> {
    expect(await puntos(ana)).toBe(antes);
    expect(await prisma.auditLog.count({ where: { action: "SALDO_RECALCULADO" } })).toBe(0);
  }

  it("un incidente ya cerrado → YA_RESUELTO", async () => {
    const { ana, incidenteId } = await conDescuadreDePuntos();
    await prisma.descuadreSaldo.update({
      where: { id: incidenteId },
      data: { resueltoEn: AHORA, claveAbierta: null },
    });
    expect(await recalcular(incidenteId)).toEqual({ ok: false, rechazo: "YA_RESUELTO" });
    await nadaCambia(ana, 120);
  });

  it("un incidente de otro motivo (NEGATIVO) → NO_ES_UN_DESCUADRE", async () => {
    const ana = await crearUsuario(prisma, { pointsBalance: -5 });
    await prisma.pointsLedger.create({
      data: { userId: ana, delta: -5, reason: RAZON_AJUSTE_ADMIN, idempotencyKey: clave("neg") },
    });
    await reconciliarSaldos(prisma, { ahora: AHORA });
    const d = await prisma.descuadreSaldo.findFirstOrThrow({ where: { cuentaId: ana } });
    expect(d.motivo).toBe("NEGATIVO");
    expect(await recalcular(d.id)).toEqual({ ok: false, rechazo: "NO_ES_UN_DESCUADRE" });
    await nadaCambia(ana, -5);
  });

  it("sin motivo, o con uno demasiado corto → MOTIVO_NO_VALIDO", async () => {
    const { ana, incidenteId } = await conDescuadreDePuntos();
    expect(await recalcular(incidenteId, "")).toEqual({ ok: false, rechazo: "MOTIVO_NO_VALIDO" });
    expect(await recalcular(incidenteId, "x".repeat(RECALCULO_MOTIVO_MIN - 1))).toEqual({
      ok: false,
      rechazo: "MOTIVO_NO_VALIDO",
    });
    // Los espacios no cuentan, pero diez letras de verdad sí bastan.
    expect(await recalcular(incidenteId, "    sí arreglado   ")).toMatchObject({ ok: true });
    expect(await puntos(ana)).toBe(150);
  });

  it("un incidente que no existe → INCIDENTE_NO_EXISTE", async () => {
    expect(await recalcular("no-existe")).toEqual({ ok: false, rechazo: "INCIDENTE_NO_EXISTE" });
  });
});

describe("4 · la ruta del panel", () => {
  const pedir = (cuerpo: unknown) =>
    POST(
      new Request("http://test/api/panel/monedero/descuadres/recalcular", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://test" },
        body: JSON.stringify(cuerpo),
      }),
      undefined,
    );

  it("un MODERATOR → 403, y no toca nada", async () => {
    const { ana, incidenteId } = await conDescuadreDePuntos();
    H.user.role = "MODERATOR";
    const r = await pedir({ incidenteId, motivo: MOTIVO });
    expect(r.status).toBe(403);
    expect(await puntos(ana)).toBe(120);
  });

  it("sin motivo → 400", async () => {
    const { incidenteId } = await conDescuadreDePuntos();
    const r = await pedir({ incidenteId, motivo: "corto" });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe("MOTIVO_NO_VALIDO");
  });

  it("el ADMIN → 200 con las cifras; repetirlo → 409 YA_RESUELTO", async () => {
    const { incidenteId } = await conDescuadreDePuntos();
    const r = await pedir({ incidenteId, motivo: MOTIVO, adminId: "otro" });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({
      saldo: "PUNTOS",
      antes: 120,
      despues: 150,
      cerrado: true,
    });
    // Quién recalcula sale de la sesión, nunca del cuerpo.
    const a = await prisma.auditLog.findFirstOrThrow({ where: { action: "SALDO_RECALCULADO" } });
    expect(a.actorId).toBe(admin);
    const otra = await pedir({ incidenteId, motivo: MOTIVO });
    expect(otra.status).toBe(409);
  });
});

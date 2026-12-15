/**
 * LOS GANADORES DE UN RETO CERRADO (PQA) — `ganadoresDeReto`, contra la base.
 *
 * Por puesto, y el resultado no se reordena: quien ya no es visible (borrada o suspendida) conserva su
 * puesto como «Cuenta eliminada», sin su nombre. Para romperlo: quitar `USUARIO_VISIBLE` de la consulta
 * de personas (rojo: la suspendida sale con su handle).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";
import { generarPublicCode } from "../src/server/services/reto-codigo";
import { ganadoresDeReto } from "../src/server/services/retos-publico";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";

let prisma: PrismaClient;

beforeAll(() => {
  prisma = createTestPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
});

describe("ganadoresDeReto", () => {
  it("por puesto; la suspendida y la borrada salen como cuenta eliminada", async () => {
    const admin = await crearUsuario(prisma, { username: "la_admin" });
    const visible = await crearUsuario(prisma, { username: "visible_1" });
    const suspendida = await crearUsuario(prisma, { username: "suspendida_2" });
    const borrada = await crearUsuario(prisma, { username: "borrada_3" });
    await prisma.user.update({ where: { id: suspendida }, data: { bannedAt: new Date() } });
    await prisma.user.update({ where: { id: borrada }, data: { deletedAt: new Date() } });
    const reto = await prisma.challenge.create({
      data: {
        title: "Cerrado",
        slug: "cerrado",
        publicCode: generarPublicCode(),
        category: "fitness",
        status: "CLOSED",
        prizeCurrency: "USD",
        prizeAmountCents: 3000,
        winnersCount: 3,
        startsAt: new Date(Date.now() - 10 * 86_400_000),
        deadline: new Date(Date.now() - 86_400_000),
        createdById: admin,
      },
      select: { id: true },
    });
    // Escritos en desorden: el orden lo pone el puesto.
    for (const [rank, userId] of [
      [3, borrada],
      [1, visible],
      [2, suspendida],
    ] as const) {
      await prisma.challengeResult.create({
        data: { challengeId: reto.id, userId, submissionId: `s-${rank}`, rank, currency: "USD" },
      });
    }

    expect(await ganadoresDeReto(prisma, reto.id)).toEqual([
      { puesto: 1, tipo: "persona", username: "visible_1", displayName: null },
      { puesto: 2, tipo: "eliminada" },
      { puesto: 3, tipo: "eliminada" },
    ]);
    expect(await ganadoresDeReto(prisma, "otro-reto")).toEqual([]);
  });
});

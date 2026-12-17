/**
 * LOS GANADORES DE UN RETO CERRADO (PQA) — `ganadoresDeReto`, contra la base.
 *
 * Por puesto, y el resultado no se reordena: quien ya no es visible (borrada o suspendida) conserva su
 * puesto como «Cuenta eliminada», sin su nombre. Para romperlo: quitar `USUARIO_VISIBLE` de la consulta
 * de personas (rojo: la suspendida sale con su handle).
 *
 * Y (PQA-2) los VOTOS de cada ganador son el `voteCount` de SU participación, el mismo que usó el
 * cierre. La medición del «0 votos» del informe: un cierre REAL con una sola participación sin votos la
 * declara ganadora con 0 (el mínimo es una participación, no un voto). Para romperlo: leer los votos de
 * otra participación, o devolver 0 en vez de `null` cuando la fila no existe.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";
import { cerrarRetoVencido } from "../src/server/services/cierre-reto";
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
      { puesto: 1, tipo: "persona", username: "visible_1", displayName: null, votos: null },
      { puesto: 2, tipo: "eliminada", votos: null },
      { puesto: 3, tipo: "eliminada", votos: null },
    ]);
    expect(await ganadoresDeReto(prisma, "otro-reto")).toEqual([]);
  });

  async function retoVencido(winnersCount: number) {
    const admin = await crearUsuario(prisma);
    return prisma.challenge.create({
      data: {
        title: "Vencido",
        slug: "vencido",
        publicCode: generarPublicCode(),
        category: "fitness",
        status: "PUBLISHED",
        prizeCurrency: "USD",
        prizeAmountCents: 3000,
        winnersCount,
        startsAt: new Date(Date.now() - 10 * 86_400_000),
        deadline: new Date(Date.now() - 3_600_000),
        createdById: admin,
      },
      select: { id: true },
    });
  }
  async function participar(challengeId: string, votos: number) {
    const userId = await crearUsuario(prisma);
    const video = await prisma.video.create({
      data: { userId, bunnyVideoId: `guid-${userId}`, status: "PUBLISHED" },
      select: { id: true },
    });
    await prisma.submission.create({
      data: { challengeId, userId, videoId: video.id, status: "PUBLISHED", voteCount: votos },
    });
    return userId;
  }

  it("cada ganador, con los votos de SU participación tras un cierre real", async () => {
    const reto = await retoVencido(2);
    await participar(reto.id, 3);
    await participar(reto.id, 9);
    await participar(reto.id, 1);
    await cerrarRetoVencido(prisma, reto.id);
    const g = await ganadoresDeReto(prisma, reto.id);
    expect(g.map((x) => [x.puesto, x.votos])).toEqual([
      [1, 9],
      [2, 3],
    ]);
  });

  it("MEDIDO: una sola participación sin votos gana con 0 votos (el mínimo es participar)", async () => {
    const reto = await retoVencido(1);
    await participar(reto.id, 0);
    await cerrarRetoVencido(prisma, reto.id);
    const r = await prisma.challenge.findUniqueOrThrow({
      where: { id: reto.id },
      select: { motivoCierre: true },
    });
    expect(r.motivoCierre).toBe("CON_GANADORES");
    expect((await ganadoresDeReto(prisma, reto.id)).map((x) => x.votos)).toEqual([0]);
  });
});

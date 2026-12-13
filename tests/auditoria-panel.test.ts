/**
 * LA AUDITORÍA DEL PANEL (PQA) — `listarAuditoria`, contra la base.
 *
 * Lo que se fija:
 *  - CADA FILA, LEGIBLE: quién por su handle, «Cuenta eliminada» si ya no está, «Sistema» sin actor; y
 *    el objeto resuelto a lo que se reconoce (título del reto, nombre de la empresa, @handle, de quién
 *    es un cobro). Ningún id llega a la vista.
 *  - EL `metadata` NO SALE: ni el correo de un script de admin, ni la pista de un IBAN, ni un motivo.
 *  - KEYSET: recorrer todo no repite ni se salta filas.
 *  - LOS FILTROS FILTRAN: por acción, por quién (también «Sistema») y por rango de fechas.
 *
 * Para romperlo: devolver el `metadata` en la fila (rojo: el correo aparece), cambiar el `lt` del
 * cursor por `lte` (rojo: repite), o pintar `targetId` como objeto (rojo: sale un id).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";
import {
  ACTOR_SISTEMA,
  AUDITORIA_LIMITE,
  equipoDelPanel,
  listarAuditoria,
} from "../src/server/services/auditoria-panel";
import { generarPublicCode } from "../src/server/services/reto-codigo";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";

let prisma: PrismaClient;
let adminId: string;
let userId: string;

const EPOCA = new Date("2026-10-01T10:00:00Z");
const enMinuto = (n: number): Date => new Date(EPOCA.getTime() + n * 60_000);

beforeAll(() => {
  prisma = createTestPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  adminId = await crearUsuario(prisma, { username: "la_admin" });
  await prisma.user.update({ where: { id: adminId }, data: { role: "ADMIN" } });
  userId = await crearUsuario(prisma, { username: "persona_x" });
});

async function linea(data: {
  actorId?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  metadata?: object;
  createdAt?: Date;
}): Promise<string> {
  const f = await prisma.auditLog.create({
    data: {
      actorId: data.actorId ?? null,
      action: data.action,
      targetType: data.targetType ?? null,
      targetId: data.targetId ?? null,
      metadata: data.metadata ?? {},
      createdAt: data.createdAt ?? EPOCA,
    },
    select: { id: true },
  });
  return f.id;
}

describe("listarAuditoria: cada fila en lenguaje humano", () => {
  it("quién, qué y sobre qué, sin ids ni metadata", async () => {
    const reto = await prisma.challenge.create({
      data: {
        title: "Salto mortal en la playa",
        slug: "salto",
        publicCode: generarPublicCode(),
        category: "fitness",
        status: "PUBLISHED",
        prizeCurrency: "USD",
        prizeAmountCents: 5000,
        winnersCount: 1,
        startsAt: EPOCA,
        deadline: enMinuto(60 * 24),
        createdById: adminId,
      },
      select: { id: true },
    });
    const correo = "alguien@ejemplo.test";
    await linea({
      actorId: adminId,
      action: "BAN",
      targetType: "USER",
      targetId: userId,
      createdAt: enMinuto(1),
    });
    await linea({
      actorId: adminId,
      action: "CHALLENGE_REOPEN",
      targetType: "CHALLENGE",
      targetId: reto.id,
      createdAt: enMinuto(2),
    });
    await linea({
      action: "ADMIN_BOOTSTRAP",
      targetType: "USER",
      targetId: adminId,
      metadata: { email: correo },
      createdAt: enMinuto(3),
    });
    await linea({
      actorId: adminId,
      action: "TITULAR_RECHAZADO",
      targetType: "PAYMENT_METHOD",
      targetId: "metodo-que-ya-no-existe",
      metadata: { userId, pista: "ES12••3456", motivo: "No coincide" },
      createdAt: enMinuto(4),
    });
    await linea({
      actorId: adminId,
      action: "WALLET_EXPORT",
      targetType: "EXPORT",
      targetId: "retiradas",
      createdAt: enMinuto(5),
    });
    await linea({ action: "PAGOS_SECRET_ROTADO", createdAt: enMinuto(6) });
    await linea({ actorId: adminId, action: "ACCION_DE_OTRA_EPOCA", createdAt: enMinuto(7) });

    const p = await listarAuditoria(prisma);
    expect(p.proximoCursor).toBeNull();
    expect(p.items.map((f) => [f.accion, f.quien, f.objeto])).toEqual([
      [null, { tipo: "persona", handle: "la_admin" }, { tipo: "ninguno" }],
      ["PAGOS_SECRET_ROTADO", { tipo: "sistema" }, { tipo: "ninguno" }],
      [
        "WALLET_EXPORT",
        { tipo: "persona", handle: "la_admin" },
        { tipo: "export", cual: "retiradas" },
      ],
      [
        "TITULAR_RECHAZADO",
        { tipo: "persona", handle: "la_admin" },
        { tipo: "metodo", quien: { tipo: "persona", handle: "persona_x" } },
      ],
      [
        "ADMIN_BOOTSTRAP",
        { tipo: "sistema" },
        { tipo: "usuario", quien: { tipo: "persona", handle: "la_admin" } },
      ],
      [
        "CHALLENGE_REOPEN",
        { tipo: "persona", handle: "la_admin" },
        { tipo: "reto", titulo: "Salto mortal en la playa" },
      ],
      [
        "BAN",
        { tipo: "persona", handle: "la_admin" },
        { tipo: "usuario", quien: { tipo: "persona", handle: "persona_x" } },
      ],
    ]);

    // Lo que guarda el JSON no viaja: ni el correo, ni la pista, ni el motivo, ni un id.
    const todo = JSON.stringify(p.items);
    for (const prohibido of [correo, "ES12", "No coincide", userId, adminId, reto.id]) {
      expect(todo).not.toContain(prohibido);
    }
  });

  it("una cuenta borrada sale como «Cuenta eliminada», como actor y como objeto", async () => {
    await prisma.user.update({
      where: { id: userId },
      data: { deletedAt: EPOCA, username: "borrada_abc123" },
    });
    await linea({
      actorId: userId,
      action: "CUENTA_BORRADA",
      targetType: "USER",
      targetId: userId,
    });
    await linea({
      actorId: adminId,
      action: "UNBAN",
      targetType: "USER",
      targetId: "no-existe",
      createdAt: enMinuto(1),
    });

    const p = await listarAuditoria(prisma);
    expect(p.items.map((f) => [f.quien, f.objeto])).toEqual([
      [
        { tipo: "persona", handle: "la_admin" },
        { tipo: "usuario", quien: { tipo: "eliminada" } },
      ],
      [{ tipo: "eliminada" }, { tipo: "usuario", quien: { tipo: "eliminada" } }],
    ]);
    expect(JSON.stringify(p.items)).not.toContain("borrada_abc123");
  });
});

describe("listarAuditoria: keyset y filtros", () => {
  it("recorrer todo por cursor no repite ni se salta (con filas del mismo milisegundo)", async () => {
    const ids: string[] = [];
    for (let i = 0; i < AUDITORIA_LIMITE * 2 + 3; i++) {
      // De tres en tres en el MISMO instante: el desempate por id es lo que se prueba.
      ids.push(
        await linea({
          actorId: adminId,
          action: "EMAIL_VIEW",
          createdAt: enMinuto(Math.floor(i / 3)),
        }),
      );
    }
    const vistos: string[] = [];
    let cursor: string | null = null;
    let vueltas = 0;
    do {
      const p = await listarAuditoria(prisma, { cursor });
      vistos.push(...p.items.map((f) => f.id));
      cursor = p.proximoCursor;
      vueltas += 1;
    } while (cursor && vueltas < 10);
    expect(vueltas).toBe(3);
    expect(new Set(vistos).size).toBe(vistos.length);
    expect([...vistos].sort()).toEqual([...ids].sort());
  });

  it("por acción, por quién (también Sistema) y por rango", async () => {
    const otraId = await crearUsuario(prisma, { username: "el_mod" });
    await prisma.user.update({ where: { id: otraId }, data: { role: "MODERATOR" } });
    await linea({ actorId: adminId, action: "BAN", createdAt: enMinuto(1) });
    await linea({ actorId: otraId, action: "BAN", createdAt: enMinuto(2) });
    await linea({ actorId: otraId, action: "UNBAN", createdAt: enMinuto(60 * 24 * 10) });
    await linea({ action: "AUTO_OCULTO_UMBRAL", createdAt: enMinuto(3) });

    const acciones = async (f: Parameters<typeof listarAuditoria>[1]) =>
      (await listarAuditoria(prisma, f)).items.map((i) => i.accion);

    expect(await acciones({ accion: "BAN" })).toEqual(["BAN", "BAN"]);
    expect(await acciones({ actor: otraId })).toEqual(["UNBAN", "BAN"]);
    expect(await acciones({ actor: ACTOR_SISTEMA })).toEqual(["AUTO_OCULTO_UMBRAL"]);
    expect(await acciones({ accion: "BAN", actor: otraId })).toEqual(["BAN"]);
    expect(await acciones({ rango: { desde: EPOCA, hasta: enMinuto(60 * 24) } })).toEqual([
      "AUTO_OCULTO_UMBRAL",
      "BAN",
      "BAN",
    ]);

    // El filtro «quién»: el equipo que sigue existiendo, por handle.
    expect((await equipoDelPanel(prisma)).map((p) => p.handle)).toEqual(["el_mod", "la_admin"]);
  });
});

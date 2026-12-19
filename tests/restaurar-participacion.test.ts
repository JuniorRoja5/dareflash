/**
 * RESTAURAR (ADMIN, PQA-2) — deshacer una retirada de moderación: la participación vuelve al reto
 * tal como estaba y sus votos vuelven a contar.
 *
 * Con dientes, contra la BD real:
 *  - restaurada → visible, y sus votos cuentan en el ranking del reto (con el mismo `voteCount`);
 *  - reto cerrado (o con ganadores) → rechazada, aunque el reloj diga que sigue abierto;
 *  - después de Desbloquear → rechazada (la fila ya no existe);
 *  - retirada por su autor → rechazada; autor suspendido o borrado → rechazada;
 *  - vídeo que ya no está en Bunny, o que nunca llegó a publicarse → rechazada;
 *  - doble clic (en paralelo, contra el servicio) → un cambio, una traza, un aviso;
 *  - retirar → restaurar → retirar → restaurar avisa en cada vuelta (la clave única no la calla);
 *  - (revisión) «visible» es con la regla del FEED (`VIDEO_VISIBLE`), no con `status`: un vídeo
 *    escondido por 3 denuncias, retirado desde la ficha del reto y restaurado, sale en el feed y sin
 *    denuncias abiertas; y uno con `ocultoAutoEn` (filas de antes) no se restaura: OCULTO_POR_DENUNCIAS.
 *
 * Para romperlo: quitar del servicio la comprobación de `closedAt`/resultados, la de `retiradaMotivo`,
 * la de la cuenta o el `FOR UPDATE` + `updateMany` condicionado (rojo con su caso); volver a poner
 * `retirarParticipacion` en la ruta de la ficha, o quitar la comprobación de `ocultoAutoEn` (rojo).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Este test no es de la puerta de identidad: la deja APAGADA, como `desbloqueo-admin`.
vi.mock("@/config/constants", async (original) => ({
  ...(await original<typeof import("@/config/constants")>()),
  VERIFICACION_IDENTIDAD_EXIGIDA: false,
}));

import type { PrismaClient } from "../src/generated/prisma/client";
import { avisoParticipacionRestaurada } from "../src/lib/notificaciones";
import { componerAviso } from "../src/server/avisos-texto";
import {
  desbloquearParticipacion,
  iniciarParticipacion,
  retirarParticipacion,
} from "../src/server/services/participacion";
import {
  restaurarParticipacion,
  type SondeoVideo,
} from "../src/server/services/participacion-restaurar";
import { topDelReto } from "../src/server/services/ranking";
import { denunciar } from "../src/server/services/denuncias";
import { retirarParticipacionPorModeracion } from "../src/server/services/moderar";
import { VIDEO_VISIBLE } from "../src/server/services/video-visible";
import { generarPublicCode } from "../src/server/services/reto-codigo";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";

let prisma: PrismaClient;
let challengeId: string;
let userId: string;
let adminId: string;
let n = 0;

const listo: SondeoVideo = async () => "listo";

beforeAll(() => {
  prisma = createTestPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  n = 0;
  adminId = await crearUsuario(prisma);
  const reto = await prisma.challenge.create({
    data: {
      title: "Reto de prueba",
      slug: "reto-de-prueba",
      publicCode: generarPublicCode(),
      category: "fitness",
      status: "PUBLISHED",
      prizeCurrency: "USD",
      startsAt: new Date(Date.now() - 3_600_000),
      deadline: new Date(Date.now() + 86_400_000),
      createdById: adminId,
    },
    select: { id: true },
  });
  challengeId = reto.id;
  userId = await crearUsuario(prisma);
});

/** Una participación publicada de verdad (con duración: así queda al publicarse), con `votos` votos. */
async function participar(votos = 0, autor = userId) {
  n += 1;
  const r = await prisma.$transaction((tx) =>
    iniciarParticipacion(tx, { challengeId, userId: autor, bunnyGuid: `g${n}`, title: `V${n}` }),
  );
  if (r.modo === "bloqueada") throw new Error("inesperado");
  await prisma.video.update({
    where: { id: r.videoId },
    data: { status: "PUBLISHED", durationSec: 20 },
  });
  await prisma.submission.update({
    where: { id: r.submissionId },
    data: { status: "PUBLISHED", voteCount: votos },
  });
  for (let i = 0; i < votos; i += 1) {
    const votante = await crearUsuario(prisma);
    await prisma.vote.create({
      data: { userId: votante, challengeId, submissionId: r.submissionId },
    });
  }
  return r;
}

/** ¿Lo sirve el feed? Con la MISMA regla que el feed y todo lo que cuelga de él. */
const visibleEnFeed = async (videoId: string) =>
  (await prisma.video.count({ where: { AND: [VIDEO_VISIBLE, { id: videoId }] } })) === 1;

const avisos = (tipo: string, submissionId: string) =>
  prisma.notification.count({ where: { tipo, refType: "SUBMISSION", refId: submissionId } });

describe("restaurar devuelve la participación tal como estaba", () => {
  it("vuelve visible, con sus votos, y cuenta en el ranking del reto", async () => {
    const otra = await participar(3, await crearUsuario(prisma));
    const p = await participar(5);
    await retirarParticipacion(prisma, p.submissionId);
    const antes = await topDelReto(prisma, challengeId);
    expect(antes.map((f) => f.submissionId)).toEqual([otra.submissionId]);

    expect(await restaurarParticipacion(prisma, p.submissionId, adminId, listo)).toEqual({
      estado: "restaurada",
    });

    const sub = await prisma.submission.findUniqueOrThrow({
      where: { id: p.submissionId },
      select: { status: true, retiradaMotivo: true, retiradaEn: true, voteCount: true },
    });
    expect(sub).toEqual({
      status: "PUBLISHED",
      retiradaMotivo: null,
      retiradaEn: null,
      voteCount: 5,
    });
    const v = await prisma.video.findUniqueOrThrow({
      where: { id: p.videoId },
      select: { status: true },
    });
    expect(v.status).toBe("PUBLISHED");
    // Visible con la regla del FEED, no solo por `status` (revisión de la PQA-2).
    expect(await visibleEnFeed(p.videoId)).toBe(true);
    expect(await prisma.vote.count({ where: { submissionId: p.submissionId } })).toBe(5);

    const despues = await topDelReto(prisma, challengeId);
    expect(despues.map((f) => [f.submissionId, f.votos, f.puesto])).toEqual([
      [p.submissionId, 5, 1],
      [otra.submissionId, 3, 2],
    ]);
  });

  it("deja la traza PARTICIPACION_RESTAURADA y avisa a su autor en su idioma", async () => {
    const p = await participar();
    await retirarParticipacion(prisma, p.submissionId);
    await restaurarParticipacion(prisma, p.submissionId, adminId, listo);

    const trazas = await prisma.auditLog.findMany({
      where: { action: "PARTICIPACION_RESTAURADA" },
      select: { actorId: true, targetType: true, targetId: true },
    });
    expect(trazas).toEqual([{ actorId: adminId, targetType: "VIDEO", targetId: p.videoId }]);
    const aviso = await prisma.notification.findFirstOrThrow({
      where: { userId, tipo: "PARTICIPACION_RESTAURADA" },
      select: { refType: true, refId: true, datos: true },
    });
    expect(aviso.refType).toBe("SUBMISSION");
    expect(aviso.refId).toBe(p.submissionId);
    expect(aviso.datos).toMatchObject({ reto: { titulo: "Reto de prueba" } });
  });
});

describe("el aviso", () => {
  it("dice en el idioma de quien lo lee que el vídeo vuelve, y lleva al reto", () => {
    const a = avisoParticipacionRestaurada({
      submissionId: "s1",
      reto: { titulo: "Salto", codigo: "abc123", slug: "salto" },
    });
    expect(componerAviso(a, "es")!.texto).toBe("Tu vídeo en «Salto» vuelve a estar en el reto.");
    expect(componerAviso(a, "en")!.texto).toBe("Your video in «Salto» is back in the challenge.");
    expect(componerAviso(a, "de")!.texto).toBe(
      "Dein Video in «Salto» ist wieder in der Challenge.",
    );
    expect(componerAviso(a, "es")!.href).toBe("/retos/abc123-salto");
  });
});

describe("cuándo NO se puede", () => {
  it("con el reto cerrado: rechazada aunque el reloj diga que sigue abierto", async () => {
    const p = await participar();
    await retirarParticipacion(prisma, p.submissionId);
    await prisma.challenge.update({ where: { id: challengeId }, data: { closedAt: new Date() } });

    expect(await restaurarParticipacion(prisma, p.submissionId, adminId, listo)).toEqual({
      estado: "rechazado",
      motivo: "RETO_CERRADO",
    });
    const sub = await prisma.submission.findUniqueOrThrow({
      where: { id: p.submissionId },
      select: { status: true },
    });
    expect(sub.status).toBe("REMOVED");
    expect(await avisos("PARTICIPACION_RESTAURADA", p.submissionId)).toBe(0);
  });

  it("con el plazo vencido (aún sin cerrar por el job): rechazada", async () => {
    const p = await participar();
    await retirarParticipacion(prisma, p.submissionId);
    const tarde = new Date(Date.now() + 2 * 86_400_000);
    expect(await restaurarParticipacion(prisma, p.submissionId, adminId, listo, tarde)).toEqual({
      estado: "rechazado",
      motivo: "RETO_CERRADO",
    });
  });

  it("con ganadores ya escritos: rechazada", async () => {
    const otra = await participar(1, await crearUsuario(prisma));
    const p = await participar();
    await retirarParticipacion(prisma, p.submissionId);
    const ganador = await prisma.submission.findUniqueOrThrow({
      where: { id: otra.submissionId },
      select: { userId: true },
    });
    await prisma.challengeResult.create({
      data: {
        challengeId,
        userId: ganador.userId,
        submissionId: otra.submissionId,
        rank: 1,
        prizeAmountCents: 0,
        currency: "USD",
      },
    });
    expect(await restaurarParticipacion(prisma, p.submissionId, adminId, listo)).toEqual({
      estado: "rechazado",
      motivo: "RETO_CERRADO",
    });
  });

  it("después de Desbloquear: rechazada (ya no existe)", async () => {
    const p = await participar(2);
    await retirarParticipacion(prisma, p.submissionId);
    await desbloquearParticipacion(prisma, p.submissionId);

    expect(await restaurarParticipacion(prisma, p.submissionId, adminId, listo)).toEqual({
      estado: "rechazado",
      motivo: "NO_EXISTE",
    });
  });

  it("retirada por su autor: rechazada", async () => {
    const p = await participar();
    await prisma.submission.update({
      where: { id: p.submissionId },
      data: { status: "REMOVED", retiradaMotivo: "DUENO", retiradaEn: new Date() },
    });
    expect(await restaurarParticipacion(prisma, p.submissionId, adminId, listo)).toEqual({
      estado: "rechazado",
      motivo: "NO_MODERACION",
    });
  });

  it.each([
    ["suspendido", { bannedAt: new Date() }],
    ["borrado", { deletedAt: new Date() }],
  ])("autor %s: rechazada", async (_caso, data) => {
    const p = await participar();
    await retirarParticipacion(prisma, p.submissionId);
    await prisma.user.update({ where: { id: userId }, data });

    expect(await restaurarParticipacion(prisma, p.submissionId, adminId, listo)).toEqual({
      estado: "rechazado",
      motivo: "AUTOR_NO_DISPONIBLE",
    });
  });

  it.each(["no-existe", "no-listo"] as const)(
    "vídeo que Bunny da por «%s»: rechazada",
    async (estado) => {
      const p = await participar();
      await retirarParticipacion(prisma, p.submissionId);
      expect(
        await restaurarParticipacion(prisma, p.submissionId, adminId, async () => estado),
      ).toEqual({ estado: "rechazado", motivo: "VIDEO_NO_DISPONIBLE" });
    },
  );

  it("un vídeo retirado antes de publicarse (sin duración) no se publica al restaurar", async () => {
    const p = await participar();
    await prisma.video.update({ where: { id: p.videoId }, data: { durationSec: null } });
    await retirarParticipacion(prisma, p.submissionId);
    expect(await restaurarParticipacion(prisma, p.submissionId, adminId, listo)).toEqual({
      estado: "rechazado",
      motivo: "VIDEO_NO_DISPONIBLE",
    });
  });

  it("si Bunny no responde, el error sube y no cambia nada", async () => {
    const p = await participar();
    await retirarParticipacion(prisma, p.submissionId);
    await expect(
      restaurarParticipacion(prisma, p.submissionId, adminId, async () => {
        throw new Error("red caída");
      }),
    ).rejects.toThrow("red caída");
    const sub = await prisma.submission.findUniqueOrThrow({
      where: { id: p.submissionId },
      select: { status: true },
    });
    expect(sub.status).toBe("REMOVED");
  });

  it("una participación viva no tiene nada que restaurar", async () => {
    const p = await participar();
    expect(await restaurarParticipacion(prisma, p.submissionId, adminId, listo)).toEqual({
      estado: "sin_cambios",
    });
    expect(await prisma.auditLog.count({ where: { action: "PARTICIPACION_RESTAURADA" } })).toBe(0);
  });
});

describe("idempotente", () => {
  it("doble clic a la vez: un cambio, una traza y un aviso", async () => {
    const p = await participar(4);
    await retirarParticipacion(prisma, p.submissionId);

    const r = await Promise.all([
      restaurarParticipacion(prisma, p.submissionId, adminId, listo),
      restaurarParticipacion(prisma, p.submissionId, adminId, listo),
    ]);
    expect(r.map((x) => x.estado).sort()).toEqual(["restaurada", "sin_cambios"]);
    expect(await prisma.auditLog.count({ where: { action: "PARTICIPACION_RESTAURADA" } })).toBe(1);
    expect(await avisos("PARTICIPACION_RESTAURADA", p.submissionId)).toBe(1);
  });

  it("retirar → restaurar → retirar → restaurar avisa en cada vuelta", async () => {
    const p = await participar();
    await retirarParticipacion(prisma, p.submissionId);
    await restaurarParticipacion(prisma, p.submissionId, adminId, listo);
    const primero = await prisma.notification.findFirstOrThrow({
      where: { tipo: "PARTICIPACION_RESTAURADA", refId: p.submissionId },
      select: { id: true },
    });
    const retiradaPrimera = await prisma.notification.findFirstOrThrow({
      where: { tipo: "PARTICIPACION_RETIRADA", refId: p.submissionId },
      select: { id: true },
    });

    await retirarParticipacion(prisma, p.submissionId);
    await restaurarParticipacion(prisma, p.submissionId, adminId, listo);

    const restauradas = await prisma.notification.findMany({
      where: { tipo: "PARTICIPACION_RESTAURADA", refId: p.submissionId },
      select: { id: true },
    });
    const retiradas = await prisma.notification.findMany({
      where: { tipo: "PARTICIPACION_RETIRADA", refId: p.submissionId },
      select: { id: true },
    });
    // Uno de cada tipo (el último), y los dos NUEVOS: la segunda vuelta también avisó.
    expect(restauradas).toHaveLength(1);
    expect(restauradas[0]!.id).not.toBe(primero.id);
    expect(retiradas).toHaveLength(1);
    expect(retiradas[0]!.id).not.toBe(retiradaPrimera.id);
    expect(await prisma.auditLog.count({ where: { action: "PARTICIPACION_RESTAURADA" } })).toBe(2);
  });
});

describe("revisión: un vídeo escondido por denuncias", () => {
  it("auto-oculto por 3 denuncias → retirado desde la ficha → restaurado: en el feed y sin denuncias", async () => {
    const p = await participar(2);
    for (let i = 0; i < 3; i += 1) {
      const r = await denunciar(prisma, {
        reporterId: await crearUsuario(prisma),
        targetType: "VIDEO",
        targetId: p.videoId,
        reason: "SPAM",
      });
      expect(r.estado).not.toBe("rechazada");
    }
    const escondido = await prisma.video.findUniqueOrThrow({
      where: { id: p.videoId },
      select: { ocultoAutoEn: true },
    });
    expect(escondido.ocultoAutoEn).not.toBeNull();

    // La ficha del reto retira por el MISMO camino que la cola.
    const retirada = await retirarParticipacionPorModeracion(prisma, p.submissionId, {
      motivo: "SPAM",
      nota: null,
    });
    expect(retirada.estado).toBe("hecho");

    expect(await restaurarParticipacion(prisma, p.submissionId, adminId, listo)).toEqual({
      estado: "restaurada",
    });
    expect(await visibleEnFeed(p.videoId)).toBe(true);
    expect(
      await prisma.report.count({
        where: { targetType: "VIDEO", targetId: p.videoId, status: "OPEN" },
      }),
    ).toBe(0);
  });

  it("con `ocultoAutoEn` puesto (filas de antes) Restaurar lo rechaza y no toca nada", async () => {
    const p = await participar();
    await prisma.video.update({ where: { id: p.videoId }, data: { ocultoAutoEn: new Date() } });
    await retirarParticipacion(prisma, p.submissionId);

    expect(await restaurarParticipacion(prisma, p.submissionId, adminId, listo)).toEqual({
      estado: "rechazado",
      motivo: "OCULTO_POR_DENUNCIAS",
    });
    const sub = await prisma.submission.findUniqueOrThrow({
      where: { id: p.submissionId },
      select: { status: true, retiradaMotivo: true },
    });
    expect(sub).toEqual({ status: "REMOVED", retiradaMotivo: "MODERACION" });
    // Y no se levanta a escondidas: levantar un auto-oculto es cosa de la cola.
    const v = await prisma.video.findUniqueOrThrow({
      where: { id: p.videoId },
      select: { ocultoAutoEn: true },
    });
    expect(v.ocultoAutoEn).not.toBeNull();
  });
});

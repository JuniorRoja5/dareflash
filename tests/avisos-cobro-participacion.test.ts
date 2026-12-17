/**
 * LOS AVISOS DEL DINERO Y DE LA MODERACIÓN (PQA-1, punto 3) — contra la BD.
 *
 *  - Un cobro que TERMINA avisa a la persona: rechazado (con el motivo y que el importe volvió entero),
 *    devuelto (la transferencia rebotó) y pagado (el importe). Campana Y correo, en SU idioma, uno por
 *    retirada y resultado: repetir no duplica ni la campana ni el correo. Aceptar y «en proceso» son
 *    pasos internos y no avisan. Una cuenta borrada no recibe correo.
 *  - Una participación retirada por moderación avisa SOLO en la campana: con el motivo que ELIGIÓ quien
 *    modera (PQA-2; el más repetido de las denuncias solo es la sugerencia con la que nace el
 *    desplegable), y con «Otro», su texto tal cual. Una vez.
 *
 * Para romperlo: no emitir el aviso en `transicionarRetirada` (rojo cobros), encolar el correo sin
 * `idempotencyKey` o con una que no lleve el resultado (rojo «uno por resultado»), no mirar `deletedAt`
 * (rojo cuenta borrada), volver a deducir el motivo de las denuncias en vez de usar el elegido (rojo
 * motivo), o avisar aunque la participación ya estuviera retirada (rojo «una vez»).
 */
import { falso } from "./helpers/valores-falsos";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/config/constants", async (original) => ({
  ...(await original<typeof import("@/config/constants")>()),
  VERIFICACION_IDENTIDAD_EXIGIDA: false,
}));
vi.mock("@/config/env", () => ({
  env: { PAGOS_SECRET: "p".repeat(40), AUTH_SECRET: falso("auth-secret-avisos-cobro") },
}));

import { DEFAULT_CURRENCY } from "@/config/constants";
import type { PrismaClient } from "../src/generated/prisma/client";
import { componerAviso } from "../src/server/avisos-texto";
import { denunciar } from "../src/server/services/denuncias";
import { motivoSugeridoDe, retirarPorModeracion } from "../src/server/services/moderar";
import { retirarParticipacion } from "../src/server/services/participacion";
import { generarPublicCode } from "../src/server/services/reto-codigo";
import { transicionarRetirada } from "../src/server/services/retirada-admin";
import { solicitarRetirada } from "../src/server/services/retirada";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { cuentaDeIban } from "./helpers/cuentas";

const APP_URL_PRUEBA = "https://plataforma.test";

let prisma: PrismaClient;
let userId: string;
let adminId: string;
let n = 0;

const BANCO = { metodo: "BANK", iban: "ES9121000418450200051332", titular: "Marta Ruiz" } as const;
const IBAN_CIFRAS = /ES91|1332|21000418/;

beforeAll(() => {
  prisma = createTestPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  n = 0;
  userId = await crearUsuario(prisma, { username: "marta" });
  adminId = await crearUsuario(prisma, { username: "la_admin" });
  await prisma.user.update({
    where: { id: userId },
    data: { email: "marta@correo.test", idioma: "es" },
  });
});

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
    clave: `7777777${n}-2222-4333-8444-555555555551`,
  });
  expect(r.ok).toBe(true);
  return r.retiradaId!;
}

const mover = (
  retiradaId: string,
  hasta: "APPROVED" | "PROCESSING" | "PAID" | "REJECTED",
  extra: { motivo?: string; motivoTexto?: string } = {},
) => transicionarRetirada(prisma, { appUrl: APP_URL_PRUEBA, retiradaId, adminId, hasta, ...extra });

async function enProceso(cents = 7500): Promise<string> {
  const id = await pedir(cents);
  expect((await mover(id, "APPROVED")).ok).toBe(true);
  expect((await mover(id, "PROCESSING")).ok).toBe(true);
  return id;
}

const avisos = (quien = userId) =>
  prisma.notification.findMany({ where: { userId: quien }, orderBy: { createdAt: "asc" } });
const correos = async () =>
  (await prisma.job.findMany({ where: { type: "SEND_EMAIL" } })).map((j) => ({
    clave: j.idempotencyKey,
    msg: j.payload as { to: string; subject: string; text: string; html: string },
  }));

/** El ÚNICO aviso de la persona: si hay cero o más de uno, el test lo dice antes de mirar el texto. */
async function unAviso() {
  const todos = await avisos();
  expect(todos).toHaveLength(1);
  return todos[0]!;
}
async function unCorreo() {
  const todos = await correos();
  expect(todos).toHaveLength(1);
  return todos[0]!;
}

describe("los avisos de un cobro", () => {
  it("aceptar y «en proceso» no avisan: son pasos internos", async () => {
    await enProceso();
    expect(await avisos()).toEqual([]);
    expect(await correos()).toEqual([]);
  });

  it("RECHAZADO: campana con importe, que volvió entero y el motivo; correo en su idioma", async () => {
    const id = await pedir(7500);
    expect((await mover(id, "REJECTED", { motivo: "DATOS_BANCARIOS" })).ok).toBe(true);

    const a = await unAviso();
    expect(a).toMatchObject({ tipo: "COBRO_RECHAZADO", refType: "RETIRADA", refId: id });
    const texto = componerAviso(a, "es")!.texto;
    expect(texto).toContain("Hemos rechazado tu cobro de");
    expect(texto).toMatch(/75[.,]00/);
    expect(texto).toContain("ha vuelto entero a tu monedero");
    expect(texto).toContain("Comprueba el IBAN y el titular");
    expect(componerAviso(a, "es")!.href).toBe("/wallet");

    const c = await unCorreo();
    expect(c.clave).toBe(`cobro-resuelto:${id}:COBRO_RECHAZADO`);
    expect(c.msg.to).toBe("marta@correo.test");
    expect(c.msg.subject).toMatch(/^Hemos rechazado tu cobro de .*75[.,]00/);
    expect(c.msg.text).toContain(texto);
    expect(c.msg.text).toContain(`${APP_URL_PRUEBA}/wallet`);
    // Nada del destino en el aviso ni en el correo.
    expect(JSON.stringify(a.datos)).not.toMatch(IBAN_CIFRAS);
    expect(c.msg.text + c.msg.html).not.toMatch(IBAN_CIFRAS);
  });

  it("el motivo libre del equipo sale tal cual", async () => {
    const id = await pedir();
    await mover(id, "REJECTED", {
      motivo: "OTRO",
      motivoTexto: "La cuenta está a nombre de otra persona",
    });
    const a = await unAviso();
    expect(componerAviso(a, "es")!.texto).toContain("La cuenta está a nombre de otra persona");
  });

  it("DEVUELTO (desde en proceso): otra frase, otro tipo, el mismo dinero de vuelta", async () => {
    const id = await enProceso(7500);
    expect((await mover(id, "REJECTED", { motivo: "DATOS_BANCARIOS" })).ok).toBe(true);
    const a = await unAviso();
    expect(a.tipo).toBe("COBRO_DEVUELTO");
    expect(componerAviso(a, "es")!.texto).toContain("no llegó y el importe ha vuelto entero");
    const c = await unCorreo();
    expect(c.clave).toBe(`cobro-resuelto:${id}:COBRO_DEVUELTO`);
  });

  it("PAGADO: campana y correo con el importe", async () => {
    const id = await enProceso(7500);
    expect((await mover(id, "PAID")).ok).toBe(true);
    const a = await unAviso();
    expect(a.tipo).toBe("COBRO_PAGADO");
    expect(componerAviso(a, "es")!.texto).toMatch(/Hemos enviado la transferencia .*75[.,]00/);
    const c = await unCorreo();
    expect(c.clave).toBe(`cobro-resuelto:${id}:COBRO_PAGADO`);
    expect(c.msg.subject).toMatch(/75[.,]00/);
  });

  it("en inglés y en alemán, según el idioma de la persona", async () => {
    for (const [idioma, asunto, cuerpo] of [
      ["en", /^We've sent your .*75\.00/, "We've sent the transfer"],
      ["de", /^Wir haben deine Auszahlung über .*75,00/, "Wir haben die Überweisung"],
    ] as const) {
      await prisma.user.update({ where: { id: userId }, data: { idioma } });
      const id = await enProceso(7500);
      await mover(id, "PAID");
      const c = (await correos()).find((x) => x.clave === `cobro-resuelto:${id}:COBRO_PAGADO`)!;
      expect(c.msg.subject, idioma).toMatch(asunto);
      expect(c.msg.text, idioma).toContain(cuerpo);
      expect(c.msg.text, idioma).toContain(`${APP_URL_PRUEBA}/${idioma}/wallet`);
    }
  });

  it("uno por retirada y resultado: repetir la transición no duplica campana ni correo", async () => {
    const id = await pedir();
    expect((await mover(id, "REJECTED", { motivo: "DATOS_BANCARIOS" })).ok).toBe(true);
    expect((await mover(id, "REJECTED", { motivo: "DATOS_BANCARIOS" })).ok).toBe(false);
    expect(await avisos()).toHaveLength(1);
    expect(await correos()).toHaveLength(1);
  });

  it("una cuenta BORRADA no recibe correo (la campana no se ve, pero el hecho queda)", async () => {
    const id = await enProceso();
    await prisma.user.update({ where: { id: userId }, data: { deletedAt: new Date() } });
    expect((await mover(id, "PAID")).ok).toBe(true);
    expect(await correos()).toEqual([]);
  });
});

async function participacion(): Promise<{ videoId: string; submissionId: string }> {
  n += 1;
  const reto = await prisma.challenge.create({
    data: {
      title: `Reto de saltos ${n}`,
      slug: `reto-saltos-${n}`,
      publicCode: generarPublicCode(),
      category: "fitness",
      status: "PUBLISHED",
      prizeCurrency: "USD",
      startsAt: new Date(Date.now() - 86_400_000),
      deadline: new Date(Date.now() + 86_400_000),
      createdById: adminId,
    },
    select: { id: true },
  });
  const v = await prisma.video.create({
    data: { userId, bunnyVideoId: `pqa-aviso-${n}`, status: "PUBLISHED", category: "fitness" },
    select: { id: true },
  });
  const sub = await prisma.submission.create({
    data: { challengeId: reto.id, userId, videoId: v.id, status: "PUBLISHED" },
    select: { id: true },
  });
  return { videoId: v.id, submissionId: sub.id };
}

async function denunciado(videoId: string, motivos: ("SPAM" | "ACOSO" | "SEXUAL")[]) {
  for (const reason of motivos) {
    const quien = await crearUsuario(prisma);
    await denunciar(prisma, { reporterId: quien, targetType: "VIDEO", targetId: videoId, reason });
  }
}

describe("el aviso de una participación retirada por moderación", () => {
  it("desde la cola: con el motivo que ELIGIÓ quien modera (no el de las denuncias), solo campana, una vez", async () => {
    const { videoId, submissionId } = await participacion();
    await denunciado(videoId, ["SPAM", "SPAM", "SEXUAL"]);

    expect(
      (
        await retirarPorModeracion(
          prisma,
          { targetType: "VIDEO", targetId: videoId },
          { motivo: "ACOSO", nota: null },
        )
      ).estado,
    ).toBe("hecho");
    const a = await unAviso();
    expect(a).toMatchObject({
      tipo: "PARTICIPACION_RETIRADA",
      refType: "SUBMISSION",
      refId: submissionId,
    });
    const t = componerAviso(a, "es")!;
    expect(t.texto).toContain(`«Reto de saltos ${n}»`);
    expect(t.texto).toContain("(Acoso");
    expect(t.texto).toContain("Si crees que es un error, escríbenos a");
    expect(t.href.startsWith("/")).toBe(true);
    expect(await correos(), "la participación retirada no manda correo").toEqual([]);

    // Retirar otra vez (o desde el panel) no vuelve a avisar.
    await retirarParticipacion(prisma, submissionId);
    expect(await avisos()).toHaveLength(1);
  });

  it("la SUGERENCIA: el más repetido; en un empate, el primero del catálogo (regla fija)", async () => {
    const a = await participacion();
    await denunciado(a.videoId, ["SPAM", "ACOSO", "ACOSO"]);
    expect(await motivoSugeridoDe(prisma, { targetType: "VIDEO", targetId: a.videoId })).toBe(
      "ACOSO",
    );
    const b = await participacion();
    await denunciado(b.videoId, ["ACOSO", "SPAM"]);
    expect(await motivoSugeridoDe(prisma, { targetType: "VIDEO", targetId: b.videoId })).toBe(
      "SPAM",
    );
    expect(await motivoSugeridoDe(prisma, { targetType: "VIDEO", targetId: "sin-denuncias" })).toBe(
      null,
    );
  });

  it("con «Otro» y su texto, el aviso lo dice tal cual (en cualquier idioma)", async () => {
    const { submissionId } = await participacion();
    await retirarParticipacion(prisma, submissionId, {
      motivo: "OTRO",
      nota: "Sale una marca registrada",
    });
    const a = await unAviso();
    expect(componerAviso(a, "es")!.texto).toContain("Motivo: «Sale una marca registrada»");
    expect(componerAviso(a, "en")!.texto).toContain("Reason: «Sale una marca registrada»");
  });

  it("sin motivo (solo desde código: las dos rutas lo exigen): la frase sin paréntesis", async () => {
    const { submissionId } = await participacion();
    expect((await retirarParticipacion(prisma, submissionId)).retirada).toBe(true);
    const a = await unAviso();
    const t = componerAviso(a, "es")!.texto;
    expect(t).toContain("por moderación y ya no puedes volver a participar");
    expect(t).not.toContain("(");
  });
});

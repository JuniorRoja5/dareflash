/**
 * BORRAR LA CUENTA (PBC), contra la base real.
 *
 *  1. Después del borrado: el perfil no existe (404), la cuenta no sale en el feed, la búsqueda ni los
 *     comentarios; entrar con el correo viejo falla igual que con uno que no existe; registrarse otra
 *     vez con él funciona; los tres saldos están a 0, cada uno con su fila BAJA_CUENTA, y la
 *     reconciliación no ve nada; Bunny y Didit encolados; la confirmación encolada a la dirección de
 *     antes; el AuditLog solo con el id; los contadores de los vídeos ajenos bajan.
 *  2. Retos: en uno ABIERTO la participación se retira (sus votos ya no cuentan); en uno CERRADO
 *     conserva su puesto y sus votos como «Cuenta eliminada».
 *  3. Dinero: con saldo, sin renuncia → no; con una renuncia que no es la de ahora → no; una retirada en
 *     curso → no, sin tocar nada; y la carrera borrado contra retirada se ordena por el FOR UPDATE.
 *  4. Quién no: un rol del equipo, la dueña de una empresa, la palabra mal escrita. Quién sí: una
 *     cuenta suspendida (por el enlace). Ya borrada / doble clic / dos a la vez: una sola vez.
 *  5. El enlace: vale una vez, caduca, y no sirve para otra cuenta.
 *
 * Para romperlo (dientes, ver la entrega): quitar el `FOR UPDATE` del primer SELECT (rojo 4, «a la
 * vez»), saltarse `FALTA_RENUNCIA` (rojo 3), quitar la comprobación de la retirada (rojo 3), poner a 0
 * con un UPDATE suelto sin fila (rojo 1, la reconciliación lo ve), y perfil visible (rojo 1).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/config/constants", async (original) => ({
  ...(await original<typeof import("@/config/constants")>()),
  VERIFICACION_IDENTIDAD_EXIGIDA: false,
}));
vi.mock("@/config/env", async () => {
  const { falso } = await import("./helpers/valores-falsos");
  return {
    env: {
      PAGOS_SECRET: falso("pagos-baja"),
      AUTH_SECRET: falso("auth-baja"),
    },
  };
});

import { randomUUID } from "node:crypto";

import { DEFAULT_CURRENCY, RAZON_BAJA_CUENTA, RETIRADA_MINIMA_CENTS } from "@/config/constants";
import type { PrismaClient } from "../src/generated/prisma/client";
import { createEmailToken, hashToken } from "../src/server/auth/email-token";
import { login } from "../src/server/auth/login";
import { hashPassword } from "../src/server/auth/password";
import { registerUser } from "../src/server/auth/registration";
import { createSession } from "../src/server/auth/session";
import { generarPublicCode } from "../src/server/services/reto-codigo";
import { borrarCuenta, estadoParaBorrar } from "../src/server/services/baja-cuenta";
import { buscarUsuarios } from "../src/server/services/buscar";
import { listarComentarios } from "../src/server/services/comentarios";
import { feedPublicado } from "../src/server/services/feed";
import { applyBoostCredits, applyPoints, applyWallet } from "../src/server/services/ledger";
import { guardarMetodoPago } from "../src/server/services/metodos-pago";
import { perfilPublicoPorId, perfilPublicoPorUsername } from "../src/server/services/perfil";
import { topDelReto } from "../src/server/services/ranking";
import { reconciliarSaldos } from "../src/server/services/reconciliacion-saldos";
import { solicitarRetirada } from "../src/server/services/retirada";

import { contrasenaFalsa } from "./helpers/valores-falsos";
import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { cuentaDeIban } from "./helpers/cuentas";

const AHORA = new Date("2026-12-11T09:00:00.000Z");
const HORA = 3_600_000;
const CLAVE = contrasenaFalsa("baja-cuenta");
const firmar = () => ({ src: "s", poster: "p" });

let prisma: PrismaClient;
let n = 0;
beforeAll(() => {
  prisma = createTestPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  n = 0;
});

/** Una persona con correo verificado y contraseña. */
async function persona(username: string, email = `${username}@baja.test`) {
  const id = await crearUsuario(prisma, { username, displayName: `Nombre ${username}` });
  await prisma.user.update({
    where: { id },
    data: {
      email,
      emailVerified: AHORA,
      passwordHash: await hashPassword(CLAVE),
      bio: "Me gustan los retos",
      image: `/avatares/${id}.webp`,
      idioma: "en",
    },
  });
  return id;
}

async function reto(autor: string, cerrado: boolean) {
  n += 1;
  return prisma.challenge.create({
    data: {
      title: `Reto ${n}`,
      slug: `reto-${n}`,
      publicCode: generarPublicCode(),
      category: "fitness",
      status: "PUBLISHED",
      prizeCurrency: "USD",
      startsAt: new Date(AHORA.getTime() - 48 * HORA),
      deadline: new Date(AHORA.getTime() + (cerrado ? -HORA : 48 * HORA)),
      ...(cerrado ? { closedAt: new Date(AHORA.getTime() - HORA / 2) } : {}),
      createdById: autor,
    },
    select: { id: true },
  });
}

async function video(userId: string, extra: { category?: string } = {}) {
  n += 1;
  return prisma.video.create({
    data: {
      userId,
      bunnyVideoId: `guid-${n}`,
      status: "PUBLISHED",
      title: `Mi vídeo ${n}`,
      ...extra,
    },
    select: { id: true, bunnyVideoId: true },
  });
}

async function participar(challengeId: string, userId: string, votos: number) {
  const v = await video(userId);
  const s = await prisma.submission.create({
    data: { challengeId, userId, videoId: v.id, status: "PUBLISHED", voteCount: votos },
    select: { id: true },
  });
  return { videoId: v.id, submissionId: s.id, guid: v.bunnyVideoId };
}

const borrar = (userId: string, extra: Partial<Parameters<typeof borrarCuenta>[1]> = {}) =>
  borrarCuenta(prisma, { userId, ahora: AHORA, palabra: "BORRAR", renuncia: null, ...extra });

const usuario = (id: string) => prisma.user.findUniqueOrThrow({ where: { id } });

async function conSaldos(userId: string) {
  await applyPoints(prisma, {
    userId,
    delta: 300,
    reason: "AJUSTE_ADMIN",
    refType: "USER",
    refId: userId,
    idempotencyKey: `t:p:${userId}`,
  });
  await applyWallet(prisma, {
    userId,
    amountCents: 5_000,
    currency: DEFAULT_CURRENCY,
    entryType: "CREDIT",
    refType: "AJUSTE_ADMIN",
    refId: userId,
    idempotencyKey: `t:w:${userId}`,
  });
  await applyBoostCredits(prisma, {
    userId,
    delta: 2,
    reason: "ADMIN_ADJUST",
    idempotencyKey: `t:b:${userId}`,
  });
  return { monederoCents: 5_000, boost: 2, puntos: 300 };
}

/** Un IBAN español válido (mod-97) distinto por `i`: la huella no deja repetir uno entre cuentas. */
function ibanDe(i: number): string {
  const bban = `21000418450200${String(51332 + i).padStart(6, "0")}`;
  // ES = 14 28; dígitos de control = 98 - (bban + "142800") mod 97.
  const resto = BigInt(`${bban}142800`) % BigInt(97);
  return `ES${String(BigInt(98) - resto).padStart(2, "0")}${bban}`;
}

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
    clave: randomUUID(),
  });
}

describe("1 · después del borrado", () => {
  it("la cuenta desaparece de todas partes y sus datos personales quedan a NULL", async () => {
    const ana = await persona("ana_borra");
    const otro = await persona("otro_mira");
    const saldos = await conSaldos(ana);
    const libre = await video(ana, { category: "fitness" });
    const ajeno = await video(otro, { category: "fitness" });
    // Ana comenta y da like en el vídeo de otro; un comentario suyo estaba ya retirado.
    const c1 = await prisma.comment.create({
      data: { videoId: ajeno.id, userId: ana, texto: "¡Bien!" },
    });
    await prisma.comment.create({
      data: { videoId: ajeno.id, userId: ana, texto: "retirado", retiradoEn: AHORA },
    });
    await prisma.comment.create({ data: { videoId: ajeno.id, userId: otro, texto: "Gracias" } });
    await prisma.like.create({ data: { videoId: ajeno.id, userId: ana } });
    await prisma.like.create({ data: { videoId: ajeno.id, userId: otro } });
    await prisma.video.update({
      where: { id: ajeno.id },
      data: { commentCount: 2, likeCount: 2 },
    });
    // El aviso que recibió OTRO del comentario de ana (lleva su handle), un toque de ana, y uno suyo.
    await prisma.notification.create({
      data: {
        userId: otro,
        tipo: "COMENTARIO",
        refType: "COMMENT",
        refId: c1.id,
        datos: { autor: "ana_borra" },
      },
    });
    await prisma.notification.create({
      data: {
        userId: otro,
        tipo: "TOQUE",
        refType: "USER",
        refId: ana,
        datos: { autor: "ana_borra" },
      },
    });
    await prisma.notification.create({
      data: { userId: ana, tipo: "TOQUE", refType: "USER", refId: otro },
    });
    await createSession(prisma, ana);
    await prisma.account.create({
      data: { userId: ana, type: "oidc", provider: "google", providerAccountId: "g-ana" },
    });
    const v = await prisma.verificacionIdentidad.create({
      data: { userId: ana, diditSessionId: randomUUID(), entorno: "sandbox", estado: "APROBADA" },
    });
    const m = await guardarMetodoPago(prisma, {
      userId: ana,
      cuenta: cuentaDeIban({
        metodo: "BANK",
        iban: "ES9121000418450200051332",
        titular: "Ana Ruiz",
      }),
    });
    expect(m.ok).toBe(true);
    const huellasAntes = await prisma.ibanHuella.count();

    const r = await borrar(ana, { renuncia: saldos });
    expect(r).toEqual({ ok: true, yaEstaba: false, confirmacionEncolada: true, teniaAvatar: true });

    // La fila: datos personales fuera, handle neutro.
    const u = await usuario(ana);
    expect(u.deletedAt).toEqual(AHORA);
    expect(u.username).toMatch(/^del_[a-z0-9]{16}$/);
    expect({
      email: u.email,
      displayName: u.displayName,
      image: u.image,
      bio: u.bio,
      passwordHash: u.passwordHash,
      idioma: u.idioma,
      emailVerified: u.emailVerified,
    }).toEqual({
      email: null,
      displayName: null,
      image: null,
      bio: null,
      passwordHash: null,
      idioma: null,
      emailVerified: null,
    });

    // Perfil 404, ni por id ni por el handle viejo ni por el nuevo; ni en la búsqueda.
    expect(await perfilPublicoPorId(prisma, ana)).toBeNull();
    expect(await perfilPublicoPorUsername(prisma, "ana_borra")).toBeNull();
    expect(await perfilPublicoPorUsername(prisma, u.username)).toBeNull();
    expect((await buscarUsuarios(prisma, "ana_borra", null)).items).toEqual([]);
    expect((await buscarUsuarios(prisma, "del_", null)).items).toEqual([]);

    // El feed no trae su vídeo; los comentarios del vídeo ajeno ya no tienen el suyo.
    const feed = await feedPublicado(prisma, { firmar, ahora: AHORA });
    expect(feed.items.map((i) => i.id)).toEqual([ajeno.id]);
    const coms = await listarComentarios(prisma, ajeno.id);
    expect(coms?.items.map((c) => c.texto)).toEqual(["Gracias"]);
    expect(await prisma.comment.count({ where: { userId: ana } })).toBe(0);
    expect(await prisma.like.count({ where: { userId: ana } })).toBe(0);
    // Los contadores bajan lo que contaban: el retirado ya no contaba.
    const aj = await prisma.video.findUniqueOrThrow({ where: { id: ajeno.id } });
    expect({ c: aj.commentCount, l: aj.likeCount }).toEqual({ c: 1, l: 1 });
    // Los avisos con su handle, fuera; los suyos, fuera.
    expect(await prisma.notification.count()).toBe(0);

    // Saldos a 0, cada uno con su fila BAJA_CUENTA; y la reconciliación no ve nada.
    expect([u.pointsBalance, u.walletBalanceCents, u.boostBalance]).toEqual([0, 0, 0]);
    expect(
      await prisma.pointsLedger.findFirstOrThrow({
        where: { userId: ana, reason: RAZON_BAJA_CUENTA },
      }),
    ).toMatchObject({ delta: -300 });
    expect(
      await prisma.walletLedger.findFirstOrThrow({
        where: { userId: ana, refType: RAZON_BAJA_CUENTA },
      }),
    ).toMatchObject({ amountCents: -5_000, entryType: "DEBIT" });
    expect(
      await prisma.boostLedger.findFirstOrThrow({
        where: { userId: ana, reason: RAZON_BAJA_CUENTA },
      }),
    ).toMatchObject({ delta: -2 });
    const rec = await reconciliarSaldos(prisma, { ahora: AHORA });
    expect(await prisma.descuadreSaldo.count()).toBe(0);
    expect(rec).toBeDefined();

    // Acceso: sesiones, Google, IBAN cifrado fuera; la huella del IBAN se queda.
    expect(await prisma.session.count({ where: { userId: ana } })).toBe(0);
    expect(await prisma.account.count({ where: { userId: ana } })).toBe(0);
    expect(await prisma.paymentMethod.count({ where: { userId: ana } })).toBe(0);
    expect(await prisma.ibanHuella.count()).toBe(huellasAntes);

    // Jobs: Bunny por su vídeo, Didit por su sesión, la confirmación a la dirección de antes.
    const jobs = await prisma.job.findMany({
      select: { type: true, idempotencyKey: true, payload: true },
    });
    expect(jobs.find((j) => j.type === "BUNNY_DELETE_VIDEO")?.payload).toEqual({
      bunnyVideoId: libre.bunnyVideoId,
    });
    expect(jobs.find((j) => j.type === "VERIFICACION_SINCRONIZAR")?.payload).toEqual({
      verificacionId: v.id,
    });
    const correo = jobs.find((j) => j.idempotencyKey === `email:baja-hecha:${ana}`);
    expect(correo?.type).toBe("SEND_EMAIL");
    expect(correo?.payload).toMatchObject({
      to: "ana_borra@baja.test",
      subject: expect.stringContaining("deleted"),
    });
    const vid = await prisma.video.findUniqueOrThrow({ where: { id: libre.id } });
    expect({ s: vid.status, t: vid.title }).toEqual({ s: "REMOVED", t: null });

    // La traza: solo el id.
    const a = await prisma.auditLog.findFirstOrThrow({ where: { action: "CUENTA_BORRADA" } });
    expect(a).toMatchObject({ actorId: ana, targetId: ana, targetType: "USER", metadata: {} });
  });

  it("entrar con el correo viejo falla como uno que no existe, y registrarse otra vez funciona", async () => {
    const ana = await persona("ana_vuelve");
    expect((await login(prisma, { email: "ana_vuelve@baja.test", password: CLAVE })).ok).toBe(true);
    await borrar(ana);

    const viejo = await login(prisma, { email: "ana_vuelve@baja.test", password: CLAVE });
    const nadie = await login(prisma, { email: "nadie@baja.test", password: CLAVE });
    expect(viejo).toEqual(nadie);
    expect(viejo).toEqual({ ok: false, reason: "INVALID_CREDENTIALS" });

    await registerUser(prisma, {
      email: "ana_vuelve@baja.test",
      password: CLAVE,
      birthDate: new Date("1995-05-05"),
      terminosAceptadosEn: AHORA,
      appUrl: "https://x.test",
      idiomaElegido: null,
      idiomaDeLaPagina: "es",
      now: AHORA,
    });
    const nueva = await prisma.user.findUniqueOrThrow({ where: { email: "ana_vuelve@baja.test" } });
    expect(nueva.id).not.toBe(ana);
    expect(nueva.deletedAt).toBeNull();
  });

  it("un vídeo retirado por moderación se queda (material) y no se pide a Bunny que lo borre", async () => {
    const ana = await persona("ana_modera");
    const v = await video(ana);
    await prisma.video.update({ where: { id: v.id }, data: { status: "REMOVED" } });
    await borrar(ana);
    expect(await prisma.job.count({ where: { type: "BUNNY_DELETE_VIDEO" } })).toBe(0);
    const fila = await prisma.video.findUniqueOrThrow({ where: { id: v.id } });
    expect({ s: fila.status, t: fila.title }).toEqual({ s: "REMOVED", t: null });
  });
});

describe("2 · retos", () => {
  it("abierto: la participación se retira; cerrado: conserva puesto y votos como «Cuenta eliminada»", async () => {
    const admin = await crearUsuario(prisma);
    const ana = await persona("ana_reto");
    const beto = await persona("beto_reto");
    const abierto = await reto(admin, false);
    const cerrado = await reto(admin, true);
    const enAbierto = await participar(abierto.id, ana, 9);
    await participar(cerrado.id, ana, 12);
    await participar(cerrado.id, beto, 5);

    await borrar(ana);

    const sub = await prisma.submission.findUniqueOrThrow({
      where: { id: enAbierto.submissionId },
    });
    expect({ s: sub.status, m: sub.retiradaMotivo }).toEqual({ s: "REMOVED", m: "DUENO" });
    expect((await topDelReto(prisma, abierto.id)).map((f) => f.userId)).toEqual([]);

    const top = await topDelReto(prisma, cerrado.id);
    expect(top.map((f) => [f.puesto, f.votos, f.cuentaEliminada])).toEqual([
      [1, 12, true],
      [2, 5, false],
    ]);
    expect(top[0]).toMatchObject({
      displayName: null,
      image: null,
      esVip: false,
      colorNombre: null,
    });
    // El resultado no se toca.
    expect(await prisma.challengeResult.count()).toBe(0);
  });
});

describe("3 · dinero", () => {
  it("con saldo y sin renuncia no se borra, y dice qué saldos son", async () => {
    const ana = await persona("ana_saldo");
    const saldos = await conSaldos(ana);
    expect(await borrar(ana)).toEqual({ ok: false, rechazo: "FALTA_RENUNCIA", saldos });
    expect((await usuario(ana)).deletedAt).toBeNull();
  });

  it("una renuncia que no es la de ahora no vale (el saldo cambió desde que lo vio)", async () => {
    const ana = await persona("ana_cambio");
    const saldos = await conSaldos(ana);
    const vieja = { ...saldos, puntos: saldos.puntos - 50 };
    expect(await borrar(ana, { renuncia: vieja })).toEqual({
      ok: false,
      rechazo: "SALDO_CAMBIADO",
      saldos,
    });
    expect((await usuario(ana)).pointsBalance).toBe(300);
  });

  it("con una retirada en curso no se borra ni se toca nada", async () => {
    const ana = await persona("ana_cobra");
    const saldos = await conSaldos(ana);
    expect((await pedirCobro(ana)).ok).toBe(true);
    const ahora = { ...saldos, monederoCents: saldos.monederoCents - RETIRADA_MINIMA_CENTS };

    expect(await borrar(ana, { renuncia: ahora })).toEqual({
      ok: false,
      rechazo: "RETIRADA_EN_CURSO",
    });
    const u = await usuario(ana);
    expect(u.deletedAt).toBeNull();
    expect(u.walletBalanceCents).toBe(ahora.monederoCents);
    expect(await prisma.walletLedger.count({ where: { refType: RAZON_BAJA_CUENTA } })).toBe(0);
    expect(await prisma.paymentMethod.count({ where: { userId: ana } })).toBe(1);
  });

  it("PDC: sus cobros pierden destino y titular; las huellas se quedan y el IBAN sigue bloqueado", async () => {
    const ana = await persona("ana_pagada");
    const saldos = await conSaldos(ana);
    const w = await pedirCobro(ana);
    if (!w.ok || !w.retiradaId) throw new Error("fixture");
    // El equipo la paga (ya debitada al pedirla): un cobro TERMINADO, que no impide borrar.
    await prisma.withdrawal.update({
      where: { id: w.retiradaId },
      data: { status: "PAID", procesadaEn: AHORA, referenciaPago: "REF-1" },
    });
    const antes = await prisma.withdrawal.findUniqueOrThrow({ where: { id: w.retiradaId } });
    expect(antes.datosPago).not.toBeNull();
    const ibanes = await prisma.ibanHuella.findMany({ select: { huella: true, userId: true } });
    expect(ibanes).toHaveLength(1);

    const r = await borrar(ana, {
      renuncia: { ...saldos, monederoCents: saldos.monederoCents - RETIRADA_MINIMA_CENTS },
    });
    expect(r.ok).toBe(true);

    // Ni una retirada de la cuenta con `datosPago` (el destino y el titular van ahí, cifrados).
    expect(
      await prisma.withdrawal.count({ where: { userId: ana, datosPago: { not: null } } }),
    ).toBe(0);
    const despues = await prisma.withdrawal.findUniqueOrThrow({ where: { id: w.retiradaId } });
    expect(despues).toMatchObject({
      datosPago: null,
      amountCents: antes.amountCents,
      currency: antes.currency,
      status: "PAID",
      pista: antes.pista,
      createdAt: antes.createdAt,
      procesadaEn: antes.procesadaEn,
      referenciaPago: "REF-1",
    });
    // La huella del IBAN sigue ahí, ligada a la cuenta borrada.
    expect(await prisma.ibanHuella.findMany({ select: { huella: true, userId: true } })).toEqual(
      ibanes,
    );
    // Los libros siguen cuadrando.
    await reconciliarSaldos(prisma, { ahora: AHORA });
    expect(await prisma.descuadreSaldo.count()).toBe(0);

    // Con otra cuenta, el mismo IBAN sigue bloqueado hasta que el equipo lo desligue.
    const nueva = await persona("ana_vuelve", "ana.vuelve@baja.test");
    expect(
      await guardarMetodoPago(prisma, {
        userId: nueva,
        cuenta: cuentaDeIban({
          metodo: "BANK",
          iban: "ES9121000418450200051332",
          titular: "Marta Ruiz",
        }),
      }),
    ).toEqual({ ok: false, rechazo: "IBAN_EN_OTRA_CUENTA" });
  });

  it("borrado contra retirada a la vez: o se cobra y no se borra, o se borra y no se cobra", async () => {
    for (let i = 0; i < 4; i++) {
      const ana = await persona(`ana_carrera${i}`);
      const saldos = await conSaldos(ana);
      const m = await guardarMetodoPago(prisma, {
        userId: ana,
        cuenta: cuentaDeIban({ metodo: "BANK", iban: ibanDe(i), titular: "Ana Ruiz" }),
      });
      if (!m.ok) throw new Error("fixture");
      const [b, w] = await Promise.all([
        borrar(ana, { renuncia: saldos }),
        solicitarRetirada(prisma, {
          userId: ana,
          importeCents: RETIRADA_MINIMA_CENTS,
          metodoPagoId: m.id,
          clave: randomUUID(),
        }),
      ]);
      const u = await usuario(ana);
      if (b.ok) {
        expect(w.ok).toBe(false);
        expect(u.walletBalanceCents).toBe(0);
        expect(await prisma.withdrawal.count({ where: { userId: ana } })).toBe(0);
      } else {
        expect(w.ok).toBe(true);
        // Se le enseña otro saldo (el de después del cobro) o la retirada en curso.
        expect(["RETIRADA_EN_CURSO", "SALDO_CAMBIADO"]).toContain(b.rechazo);
        expect(u.deletedAt).toBeNull();
      }
    }
    await reconciliarSaldos(prisma, { ahora: AHORA });
    expect(await prisma.descuadreSaldo.count()).toBe(0);
  });
});

describe("4 · quién, y una sola vez", () => {
  it("la palabra mal escrita no borra; en otro idioma y en minúsculas, sí", async () => {
    const ana = await persona("ana_palabra");
    expect(await borrar(ana, { palabra: "BORAR" })).toEqual({
      ok: false,
      rechazo: "PALABRA_NO_VALIDA",
    });
    expect((await borrar(ana, { palabra: "  löschen " })).ok).toBe(true);
  });

  it("un rol del equipo y la dueña de una empresa, por soporte", async () => {
    const mod = await persona("mod_borra");
    await prisma.user.update({ where: { id: mod }, data: { role: "MODERATOR" } });
    expect(await borrar(mod)).toEqual({ ok: false, rechazo: "NO_ES_PARTICIPANTE" });

    const duena = await persona("duena_borra");
    await prisma.empresa.create({
      data: {
        ownerUserId: duena,
        nombre: "Panadería",
        tipoCuenta: "EMPRESA",
        tipoNegocio: "FISICO",
        estado: "VERIFICADA",
        paisIso: "ES",
        personaContacto: "Lucía",
      },
    });
    expect(await borrar(duena)).toEqual({ ok: false, rechazo: "ES_EMPRESA" });
    expect((await estadoParaBorrar(prisma, duena, AHORA))?.impide).toBe("ES_EMPRESA");
  });

  it("una VIP que se sigue cobrando no se borra (cancelar antes)", async () => {
    const ana = await persona("ana_vip");
    await prisma.subscription.create({
      data: {
        userId: ana,
        plan: "VIP_MYTHIC",
        estado: "ACTIVA",
        periodoFin: new Date(AHORA.getTime() + 10 * 24 * HORA),
      },
    });
    expect(await borrar(ana)).toEqual({ ok: false, rechazo: "SUSCRIPCION_ACTIVA" });
  });

  it("una cuenta suspendida puede borrarse (por el enlace, que no necesita sesión)", async () => {
    const ana = await persona("ana_suspendida");
    await prisma.user.update({ where: { id: ana }, data: { bannedAt: AHORA } });
    const { rawToken } = await createEmailToken(prisma, {
      identifier: "ana_suspendida@baja.test",
      purpose: "ACCOUNT_DELETE",
      ttlMs: 30 * 60_000,
      now: AHORA,
    });
    expect((await borrar(ana, { enlaceHash: hashToken(rawToken) })).ok).toBe(true);
    expect((await usuario(ana)).deletedAt).toEqual(AHORA);
  });

  it("ya borrada: no hace nada, ni manda otro correo", async () => {
    const ana = await persona("ana_dos_veces");
    await borrar(ana);
    const jobs = await prisma.job.count();
    expect(await borrar(ana)).toEqual({
      ok: true,
      yaEstaba: true,
      confirmacionEncolada: false,
      teniaAvatar: false,
    });
    expect(await prisma.job.count()).toBe(jobs);
  });

  it("dos borrados A LA VEZ (doble clic): uno borra, el otro ve la cuenta ya borrada", async () => {
    const ana = await persona("ana_doble");
    const saldos = await conSaldos(ana);
    const rs = await Promise.all([
      borrar(ana, { renuncia: saldos }),
      borrar(ana, { renuncia: saldos }),
      borrar(ana, { renuncia: saldos }),
    ]);
    expect(rs.every((r) => r.ok)).toBe(true);
    expect(rs.filter((r) => r.ok && !r.yaEstaba)).toHaveLength(1);
    expect(await prisma.pointsLedger.count({ where: { reason: RAZON_BAJA_CUENTA } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "CUENTA_BORRADA" } })).toBe(1);
    expect(await prisma.job.count({ where: { idempotencyKey: `email:baja-hecha:${ana}` } })).toBe(
      1,
    );
    expect((await usuario(ana)).pointsBalance).toBe(0);
  });
});

describe("5 · el enlace de correo", () => {
  async function enlace(email: string, ahora = AHORA) {
    const { rawToken } = await createEmailToken(prisma, {
      identifier: email,
      purpose: "ACCOUNT_DELETE",
      ttlMs: 30 * 60_000,
      now: ahora,
    });
    return hashToken(rawToken);
  }

  it("vale una sola vez", async () => {
    const ana = await persona("ana_enlace");
    const h = await enlace("ana_enlace@baja.test");
    expect((await borrar(ana, { enlaceHash: h })).ok).toBe(true);
    // Otra cuenta con el mismo enlace (ya gastado): no vale.
    const beto = await persona("beto_enlace");
    expect(await borrar(beto, { enlaceHash: h })).toEqual({
      ok: false,
      rechazo: "ENLACE_NO_VALIDO",
    });
  });

  it("caducado no vale; el de otra cuenta tampoco", async () => {
    const ana = await persona("ana_caduca");
    const viejo = await enlace("ana_caduca@baja.test", new Date(AHORA.getTime() - HORA));
    expect(await borrar(ana, { enlaceHash: viejo })).toEqual({
      ok: false,
      rechazo: "ENLACE_CADUCADO",
    });
    const beto = await persona("beto_ajeno");
    const deBeto = await enlace("beto_ajeno@baja.test");
    expect(await borrar(ana, { enlaceHash: deBeto })).toEqual({
      ok: false,
      rechazo: "ENLACE_NO_VALIDO",
    });
    expect((await usuario(ana)).deletedAt).toBeNull();
    expect((await usuario(beto)).deletedAt).toBeNull();
  });

  it("si el borrado se niega (retirada en curso), el enlace sigue valiendo", async () => {
    const ana = await persona("ana_enlace_cobro");
    await conSaldos(ana);
    expect((await pedirCobro(ana)).ok).toBe(true);
    const h = await enlace("ana_enlace_cobro@baja.test");
    expect((await borrar(ana, { enlaceHash: h })).ok).toBe(false);
    expect(await prisma.verificationToken.count({ where: { token: h } })).toBe(1);
  });
});

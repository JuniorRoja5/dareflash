/**
 * EL PANEL DEL TITULAR Y DEL IBAN (PV4 · F1 y F2), por sus rutas reales y contra la base real, con la
 * puerta de identidad ENCENDIDA.
 *
 * F1 · TITULARES POR REVISAR
 *  - la lista enseña al admin el nombre verificado y el titular, y el contador dice lo mismo que ella;
 *  - aprobar deja el método comprobado (y ya cobra), con `AuditLog`, aviso y correo;
 *  - rechazar exige motivo, borra el método, deja el IBAN ligado, con `AuditLog`, aviso y correo;
 *  - con el IBAN ligado a otra cuenta no se aprueba.
 * F2 · BUSCAR Y DESLIGAR
 *  - sin ligar → «no está ligado»; ligado → la cuenta, sus métodos y los cobros en curso;
 *  - desligar sin motivo → 400; con un cobro en curso a ese IBAN → no se desliga;
 *  - desligado: ni la fila ni los métodos de esa cuenta con ese IBAN, `AuditLog` (huella, pista,
 *    motivo; nunca el IBAN), aviso, y otra cuenta ya puede añadirlo;
 *  - EL IBAN ESCRITO NO APARECE EN NINGUNA PARTE: ni en la base de datos (todas las tablas), ni en un
 *    log, ni en la respuesta.
 * Y un MODERATOR o un USER no ven ni tocan nada (403).
 *
 * Para romperlo a propósito: quitar un `auditLog.create` de `revisarTitular` o de `desligarIban` (rojo);
 * quitar la comprobación de cobros en curso (rojo); escribir el IBAN en la auditoría (rojo el censo).
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";
import type { DestinoRetirada } from "../src/lib/retirada";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { cuentaDeIban } from "./helpers/cuentas";

const H = vi.hoisted(() => ({
  prisma: null as unknown as PrismaClient,
  env: {} as Record<string, unknown>,
  user: {
    userId: "",
    sessionId: "s1",
    role: "ADMIN" as "ADMIN" | "MODERATOR" | "USER",
    emailVerified: new Date() as Date | null,
  },
}));

vi.mock("@/config/constants", async (original) => ({
  ...(await original<typeof import("../src/config/constants")>()),
  VERIFICACION_IDENTIDAD_EXIGIDA: true,
}));
vi.mock("@/server/db/client", () => ({
  get prisma() {
    return H.prisma;
  },
}));
vi.mock("@/config/env", () => ({
  get env() {
    return H.env;
  },
}));
vi.mock("@/server/auth/mutating-route", () => ({
  mutatingRoute:
    (handler: (req: Request, ctx: unknown, rc: unknown) => Promise<Response>) =>
    (req: Request, rc: unknown) =>
      handler(req, { user: H.user, env: H.env, prisma: H.prisma }, rc),
}));
vi.mock("@/server/auth/current-user", () => ({
  getCurrentUser: async () => (H.user.userId ? H.user : null),
}));

const { falso } = await import("./helpers/valores-falsos");
H.env = {
  PAGOS_SECRET: falso("pagos-titulares-panel-de-cuarenta-caracteres"),
  AUTH_SECRET: falso("auth-titulares-panel"),
  APP_URL: "https://x.test",
  DIDIT_API_KEY: falso("didit-api-titulares-panel"),
  DIDIT_WORKFLOW_ID: "workflow-de-prueba",
  DIDIT_WEBHOOK_SECRET: falso("didit-webhook-titulares-panel"),
  DIDIT_ENTORNO: "live",
  DIDIT_APP_ID: "app-de-prueba",
};

const { POST: revisar } = await import("../src/app/api/panel/monedero/titular/route");
const { POST: buscar } = await import("../src/app/api/panel/monedero/iban/buscar/route");
const { POST: desligar } = await import("../src/app/api/panel/monedero/iban/desligar/route");
const { cifrarNombreVerificado, huellasIban } =
  await import("../src/server/security/cifrado-pagos");
/** La huella con la clave actual: la que se guarda (PRS). */
const huellaIban = (iban: string) => huellasIban(iban)[0];
const { serializarNombreVerificado } = await import("../src/lib/titular-coincide");
const { guardarMetodoPago } = await import("../src/server/services/metodos-pago");
const { solicitarRetirada } = await import("../src/server/services/retirada");
const { applyWallet } = await import("../src/server/services/ledger");
const { listarTitularesPorRevisar, contarTitularesPorRevisar } =
  await import("../src/server/services/titulares-panel");
const { DEFAULT_CURRENCY } = await import("../src/config/constants");

/** El IBAN MARCADO del censo: si aparece en algún sitio, es que se ha guardado o escrito. */
const IBAN_MARCADO = "DE89370400440532013000";
const IBAN_OTRO = "ES9121000418450200051332";
const banco = (iban: string, titular = "Marta Ruiz"): DestinoRetirada => ({
  metodo: "BANK",
  iban,
  titular,
});

let prisma: PrismaClient;
let marta: string;
beforeAll(() => {
  prisma = createTestPrisma();
  H.prisma = prisma;
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  H.user.userId = await crearUsuario(prisma, { username: "la_admin" });
  H.user.role = "ADMIN";
  marta = await crearUsuario(prisma, { username: "marta" });
  // Con correo: la decisión sobre el titular le escribe.
  await prisma.user.update({ where: { id: marta }, data: { email: "marta@test.test" } });
  await aprobar(marta);
});

async function aprobar(userId: string, nombre = { nombre: "Marta", apellidos: "Ruiz" }) {
  const v = await prisma.verificacionIdentidad.create({
    data: {
      userId,
      diditSessionId: randomUUID(),
      entorno: "live",
      estado: "APROBADA",
      decididaEn: new Date(),
    },
  });
  await prisma.user.update({
    where: { id: userId },
    data: {
      identidadAprobadaId: v.id,
      identidadAprobadaEntorno: "live",
      nombreVerificadoCifrado: cifrarNombreVerificado(serializarNombreVerificado(nombre)),
    },
  });
  return v.id;
}

const post = (ruta: (r: Request, c: unknown) => Promise<Response>, cuerpo: unknown) =>
  ruta(
    new Request("http://test/api/panel", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(cuerpo),
    }),
    undefined,
  );

async function pendiente(userId = marta, iban = IBAN_MARCADO): Promise<string> {
  const r = await guardarMetodoPago(prisma, {
    userId,
    cuenta: cuentaDeIban(banco(iban, "Pedro López")),
  });
  if (!r.ok || r.titular !== "REVISION") throw new Error("la fixture no quedó en revisión");
  return r.id;
}

async function conSaldo(userId: string, cents: number) {
  await applyWallet(prisma, {
    userId,
    amountCents: cents,
    currency: DEFAULT_CURRENCY,
    entryType: "CREDIT",
    idempotencyKey: `semilla:${userId}:${cents}`,
  });
}

describe("F1 · la lista y el contador", () => {
  it("el admin ve el nombre verificado y el titular; el contador cuadra con la lista", async () => {
    const id = await pendiente();
    const lista = await listarTitularesPorRevisar(prisma);
    expect(lista.items).toHaveLength(1);
    expect(lista.items[0]).toMatchObject({
      id,
      username: "marta",
      nombreVerificado: "Marta Ruiz",
      titular: "Pedro López",
      pista: IBAN_MARCADO.slice(-4),
      ibanDeOtraCuenta: false,
    });
    expect(await contarTitularesPorRevisar(prisma)).toBe(lista.items.length);
  });

  it("una cuenta BORRADA no se nombra: ni su sello del_…, ni su nombre, ni el del documento", async () => {
    // El borrado de verdad quita también el método; esto es la fila que se cruza con él (o la de
    // una cuenta que ya no está): la lista no puede convertir el sello en un usuario.
    const id = await pendiente();
    await prisma.user.update({
      where: { id: marta },
      data: { username: "del_0123456789abcdef", deletedAt: new Date() },
    });
    const [item] = (await listarTitularesPorRevisar(prisma)).items;
    expect(item).toMatchObject({ id, username: null, displayName: null, nombreVerificado: null });
    expect(JSON.stringify(item)).not.toContain("del_");
  });
});

describe("F1 · aprobar y rechazar", () => {
  it("APROBAR: comprobado con la aprobación de ahora, cobra, y deja auditoría, aviso y correo", async () => {
    const id = await pendiente();
    const r = await post(revisar, { metodoId: id, decision: "APROBAR" });
    expect(r.status).toBe(200);
    const m = await prisma.paymentMethod.findUniqueOrThrow({ where: { id } });
    const u = await prisma.user.findUniqueOrThrow({ where: { id: marta } });
    expect(m.verificacionId).toBe(u.identidadAprobadaId);
    expect(m.titularRevisionDesde).toBeNull();

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "TITULAR_APROBADO", targetId: id },
    });
    expect(audit.actorId).toBe(H.user.userId);
    expect(JSON.stringify(audit.metadata)).not.toMatch(/Marta|Ruiz|Pedro|López/);
    expect(
      await prisma.notification.count({ where: { userId: marta, tipo: "TITULAR_APROBADO" } }),
    ).toBe(1);
    expect(
      await prisma.job.count({ where: { idempotencyKey: `titular-revisado:${id}:APROBADO` } }),
    ).toBe(1);

    await conSaldo(marta, 20_000);
    const w = await solicitarRetirada(prisma, {
      userId: marta,
      importeCents: 6_000,
      metodoPagoId: id,
      clave: randomUUID(),
    });
    expect(w.ok).toBe(true);
  });

  it("RECHAZAR sin motivo → 400 y no cambia nada", async () => {
    const id = await pendiente();
    const r = await post(revisar, { metodoId: id, decision: "RECHAZAR", motivo: "   " });
    expect(r.status).toBe(400);
    expect(await prisma.paymentMethod.count({ where: { id } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "TITULAR_RECHAZADO" } })).toBe(0);
  });

  it("RECHAZAR con motivo: borra el método, el IBAN sigue ligado, y deja auditoría, aviso y correo", async () => {
    const id = await pendiente();
    const r = await post(revisar, {
      metodoId: id,
      decision: "RECHAZAR",
      motivo: "Es la cuenta de otra persona",
    });
    expect(r.status).toBe(200);
    expect(await prisma.paymentMethod.count({ where: { id } })).toBe(0);
    expect(
      (await prisma.ibanHuella.findUniqueOrThrow({ where: { huella: huellaIban(IBAN_MARCADO) } }))
        .userId,
    ).toBe(marta);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "TITULAR_RECHAZADO", targetId: id },
    });
    expect(audit.metadata).toMatchObject({ motivo: "Es la cuenta de otra persona", userId: marta });
    expect(
      await prisma.notification.count({ where: { userId: marta, tipo: "TITULAR_RECHAZADO" } }),
    ).toBe(1);
    const correo = await prisma.job.findFirstOrThrow({
      where: { idempotencyKey: `titular-revisado:${id}:RECHAZADO` },
    });
    // El correo dice la regla, nunca el motivo interno ni los nombres.
    expect(JSON.stringify(correo.payload)).toContain("misma persona que verificó su identidad");
    expect(JSON.stringify(correo.payload)).not.toMatch(/otra persona»|Marta Ruiz|Pedro López/);
  });

  it("con el IBAN ligado a OTRA cuenta no se aprueba", async () => {
    const id = await pendiente();
    const bea = await crearUsuario(prisma, { username: "bea" });
    await prisma.ibanHuella.update({
      where: { huella: huellaIban(IBAN_MARCADO) },
      data: { userId: bea },
    });
    const r = await post(revisar, { metodoId: id, decision: "APROBAR" });
    expect(r.status).toBe(409);
    expect(
      (await prisma.paymentMethod.findUniqueOrThrow({ where: { id } })).titularRevisionDesde,
    ).not.toBeNull();
  });
});

describe("F2 · buscar y desligar un IBAN", () => {
  it("sin ligar → `ligado: null`", async () => {
    const r = await post(buscar, { iban: IBAN_OTRO });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ligado: null });
  });

  it("ligado → la cuenta, la pista, sus métodos con ese IBAN y los cobros en curso", async () => {
    await guardarMetodoPago(prisma, { userId: marta, cuenta: cuentaDeIban(banco(IBAN_MARCADO)) });
    const r = await post(buscar, { iban: IBAN_MARCADO.toLowerCase() });
    const { ligado } = (await r.json()) as {
      ligado: {
        huella: string;
        pista: string;
        cuenta: { id: string; username: string };
        metodos: { comprobacion: string }[];
        retiradasEnCurso: number;
      };
    };
    expect(ligado.huella).toBe(huellaIban(IBAN_MARCADO));
    expect(ligado.pista).toBe(IBAN_MARCADO.slice(-4));
    expect(ligado.cuenta).toMatchObject({ id: marta, username: "marta" });
    expect(ligado.metodos.map((m) => m.comprobacion)).toEqual(["COMPROBADO"]);
    expect(ligado.retiradasEnCurso).toBe(0);
  });

  it("desligar SIN motivo → 400 y sigue ligado", async () => {
    await guardarMetodoPago(prisma, { userId: marta, cuenta: cuentaDeIban(banco(IBAN_MARCADO)) });
    const r = await post(desligar, {
      huella: huellaIban(IBAN_MARCADO),
      userId: marta,
      motivo: "",
    });
    expect(r.status).toBe(400);
    expect(await prisma.ibanHuella.count()).toBe(1);
  });

  it("con un cobro EN CURSO a ese IBAN no se desliga", async () => {
    const r1 = await guardarMetodoPago(prisma, {
      userId: marta,
      cuenta: cuentaDeIban(banco(IBAN_MARCADO)),
    });
    await conSaldo(marta, 20_000);
    await solicitarRetirada(prisma, {
      userId: marta,
      importeCents: 6_000,
      metodoPagoId: r1.ok ? r1.id : "",
      clave: randomUUID(),
    });
    const r = await post(desligar, {
      huella: huellaIban(IBAN_MARCADO),
      userId: marta,
      motivo: "Lo pide soporte",
    });
    expect(r.status).toBe(409);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe("RETIRADA_EN_CURSO");
    expect(await prisma.ibanHuella.count()).toBe(1);
    expect(await prisma.paymentMethod.count({ where: { userId: marta } })).toBe(1);
  });

  it("desligado: sin fila ni métodos con ese IBAN, auditoría y aviso, y otra cuenta ya puede añadirlo", async () => {
    await guardarMetodoPago(prisma, { userId: marta, cuenta: cuentaDeIban(banco(IBAN_MARCADO)) });
    await guardarMetodoPago(prisma, { userId: marta, cuenta: cuentaDeIban(banco(IBAN_OTRO)) });
    const r = await post(desligar, {
      huella: huellaIban(IBAN_MARCADO),
      userId: marta,
      motivo: "La cuenta es de su hermana",
    });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ metodosBorrados: 1 });
    expect(await prisma.ibanHuella.count({ where: { huella: huellaIban(IBAN_MARCADO) } })).toBe(0);
    const quedan = await prisma.paymentMethod.findMany({ where: { userId: marta } });
    expect(quedan.map((m) => m.pista)).toEqual([IBAN_OTRO.slice(-4)]);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "IBAN_DESLIGADO" } });
    expect(audit).toMatchObject({ actorId: H.user.userId, targetType: "USER", targetId: marta });
    expect(audit.metadata).toMatchObject({
      huella: huellaIban(IBAN_MARCADO),
      pista: IBAN_MARCADO.slice(-4),
      motivo: "La cuenta es de su hermana",
    });
    const aviso = await prisma.notification.findFirstOrThrow({
      where: { userId: marta, tipo: "IBAN_DESLIGADO" },
    });
    expect(aviso.refId).toBe(audit.id);

    const bea = await crearUsuario(prisma, { username: "bea" });
    await aprobar(bea, { nombre: "Bea", apellidos: "Ruiz" });
    const suyo = await guardarMetodoPago(prisma, {
      userId: bea,
      cuenta: cuentaDeIban(banco(IBAN_MARCADO, "Bea Ruiz")),
    });
    expect(suyo.ok).toBe(true);
  });

  it("CENSO: el IBAN escrito no está en ninguna tabla, ni en un log, ni en la respuesta", async () => {
    const escrito = "de89 3704 0044 0532 0130 00";
    const logs: string[] = [];
    const espias = (["log", "warn", "error", "info"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => {
        logs.push(a.map(String).join(" "));
      }),
    );
    try {
      await guardarMetodoPago(prisma, { userId: marta, cuenta: cuentaDeIban(banco(IBAN_MARCADO)) });
      const rb = await post(buscar, { iban: escrito });
      const textoBusqueda = await rb.text();
      const rd = await post(desligar, {
        huella: huellaIban(escrito),
        userId: marta,
        motivo: "Censo",
      });
      expect(rd.status).toBe(200);

      const formas = [IBAN_MARCADO, escrito, IBAN_MARCADO.toLowerCase(), "370400440532"];
      for (const f of formas) expect(textoBusqueda, f).not.toContain(f);
      for (const f of formas) expect(logs.join("\n"), f).not.toContain(f);

      // TODAS las tablas de la base, fila a fila.
      const tablas = await prisma.$queryRaw<Array<{ t: string }>>`
        SELECT TABLE_NAME AS t FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'`;
      expect(tablas.length).toBeGreaterThan(20);
      for (const { t } of tablas) {
        const filas = await prisma.$queryRawUnsafe<unknown[]>(`SELECT * FROM \`${t}\``);
        const texto = JSON.stringify(filas, (_k, v: unknown) =>
          typeof v === "bigint" ? v.toString() : v,
        );
        for (const f of formas) expect(texto, `${t} contiene ${f}`).not.toContain(f);
      }
    } finally {
      for (const e of espias) e.mockRestore();
    }
  });
});

describe("solo el ADMIN", () => {
  for (const rol of ["MODERATOR", "USER"] as const) {
    it(`un ${rol} no revisa, no busca y no desliga (403)`, async () => {
      const id = await pendiente();
      H.user.role = rol;
      expect((await post(revisar, { metodoId: id, decision: "APROBAR" })).status).toBe(403);
      expect((await post(buscar, { iban: IBAN_MARCADO })).status).toBe(403);
      expect(
        (
          await post(desligar, {
            huella: huellaIban(IBAN_MARCADO),
            userId: marta,
            motivo: "x",
          })
        ).status,
      ).toBe(403);
      expect(
        (await prisma.paymentMethod.findUniqueOrThrow({ where: { id } })).titularRevisionDesde,
      ).not.toBeNull();
      expect(await prisma.ibanHuella.count()).toBe(1);
    });
  }
});

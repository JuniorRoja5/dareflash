/**
 * EL TITULAR CONTRA LA IDENTIDAD Y «UN IBAN, UNA CUENTA» (PV4), contra la base real y con la puerta de
 * identidad ENCENDIDA.
 *
 *  1. LA HUELLA: el mismo IBAN con espacios, guiones o minúsculas da la misma; y su clave es la del
 *     dominio `huella-iban.v1`, distinta de la de los datos de pago y de la del nombre verificado.
 *  2. UN IBAN, UNA CUENTA, PARA SIEMPRE: otra cuenta con ese IBAN → IBAN_EN_OTRA_CUENTA, también
 *     después de que la primera lo borre. Y un rechazo por el tope no deja el IBAN ligado.
 *  3. EL TITULAR AL GUARDAR: coincide → comprobado con la aprobación; no coincide → en revisión.
 *  4. LA RETIRADA: con un método sin comprobar, de una aprobación antigua o en revisión →
 *     TITULAR_SIN_COMPROBAR sin tocar el saldo; y la comprobación va DENTRO de la transacción.
 *  5. LA REVALIDACIÓN: una aprobación nueva con otro nombre manda a revisión lo que ya no coincide.
 *  6. EL RELLENO del worker: los métodos de antes de la PV4 toman su huella, una vez.
 *
 * Para romperlo a propósito: firmar la huella con el dominio de los pagos (rojo 1); quitar el
 * `ligarIban` o borrar la fila de `IbanHuella` al borrar el método (rojo 2); devolver en vez de lanzar
 * `Deshacer` en el tope (rojo 2: la huella queda ligada); quitar `metodoCobrable` de la retirada o leer
 * el método con `db` fuera de la transacción (rojo 4); quitar `revalidarTitulares` (rojo 5).
 */
import { createHmac, randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";
import type { DestinoRetirada } from "../src/lib/retirada";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";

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
const SECRETO = falso("pagos-titular-verificado-de-cuarenta-caracteres");
H.env = {
  PAGOS_SECRET: SECRETO,
  AUTH_SECRET: falso("auth-titular-verificado"),
  APP_URL: "https://x.test",
  DIDIT_API_KEY: falso("didit-api-titular"),
  DIDIT_WORKFLOW_ID: "workflow-de-prueba",
  DIDIT_WEBHOOK_SECRET: falso("didit-webhook-titular"),
  DIDIT_ENTORNO: "live",
  DIDIT_APP_ID: "app-de-prueba",
};

const { huellaIban, cifrarNombreVerificado, cifrarDatoDePago } =
  await import("../src/server/security/cifrado-pagos");
const { serializarNombreVerificado } = await import("../src/lib/titular-coincide");
const { guardarMetodoPago, reemplazarMetodoPago, borrarMetodoPago, MAX_METODOS_PAGO } =
  await import("../src/server/services/metodos-pago");
const { solicitarRetirada } = await import("../src/server/services/retirada");
const { applyWallet } = await import("../src/server/services/ledger");
const { aplicarAprobacion } = await import("../src/server/services/verificacion-sincronizar");
const { rellenarHuellasIban } = await import("../src/server/titular-verificado");
const { DEFAULT_CURRENCY } = await import("../src/config/constants");

const IBAN_A = "ES9121000418450200051332";
const IBAN_B = "DE89370400440532013000";
const IBAN_C = "GB82WEST12345698765432";
const banco = (iban: string, titular = "Marta Ruiz"): DestinoRetirada => ({
  metodo: "BANK",
  iban,
  titular,
});
/** El mismo IBAN, escrito como lo escribiría otra persona: en minúsculas y en grupos. */
const desordenado = (iban: string) =>
  iban
    .toLowerCase()
    .replace(/(.{4})/g, "$1 ")
    .trim();

let prisma: PrismaClient;
let ana: string;
beforeAll(() => {
  prisma = createTestPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  ana = await crearUsuario(prisma);
});

/** Una aprobación de Didit, la de AHORA de la cuenta, con su nombre verificado. */
async function aprobar(
  userId: string,
  nombre = { nombre: "Marta", apellidos: "Ruiz" },
  creadaEn = new Date(),
): Promise<string> {
  const v = await prisma.verificacionIdentidad.create({
    data: {
      userId,
      diditSessionId: randomUUID(),
      entorno: "live",
      estado: "APROBADA",
      creadaEn,
      decididaEn: creadaEn,
    },
    select: { id: true },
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

async function conSaldo(userId: string, cents: number): Promise<void> {
  await applyWallet(prisma, {
    userId,
    amountCents: cents,
    currency: DEFAULT_CURRENCY,
    entryType: "CREDIT",
    idempotencyKey: `semilla:${userId}:${cents}`,
  });
}

const saldo = async (userId: string) =>
  (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).walletBalanceCents;

async function guardado(userId: string, destino: DestinoRetirada): Promise<string> {
  const r = await guardarMetodoPago(prisma, { userId, destino });
  if (!r.ok) throw new Error(`no se guardó: ${r.rechazo}`);
  return r.id;
}

const pedir = (userId: string, metodoPagoId: string, db: PrismaClient = prisma) =>
  solicitarRetirada(db, { userId, importeCents: 6_000, metodoPagoId, clave: randomUUID() });

describe("1 · la huella del IBAN", () => {
  it("el mismo IBAN con espacios, guiones o minúsculas da la MISMA huella; otro, otra", () => {
    const h = huellaIban(IBAN_A);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(huellaIban(desordenado(IBAN_A))).toBe(h);
    expect(huellaIban(IBAN_A.replace(/(.{4})/g, "$1-"))).toBe(h);
    expect(huellaIban(` ${IBAN_A.toLowerCase()} `)).toBe(h);
    expect(huellaIban(IBAN_B)).not.toBe(h);
  });

  it("su clave es la del dominio huella-iban.v1, ni la de los pagos ni la de la identidad", () => {
    const claveDe = (dominio: string) => createHmac("sha256", SECRETO).update(dominio).digest();
    const firma = (dominio: string) =>
      createHmac("sha256", claveDe(dominio)).update(IBAN_A).digest("hex");
    expect(huellaIban(IBAN_A)).toBe(firma("huella-iban.v1"));
    expect(huellaIban(IBAN_A)).not.toBe(firma("pagos.v1"));
    expect(huellaIban(IBAN_A)).not.toBe(firma("identidad.v1"));
  });
});

describe("2 · un IBAN, una cuenta, para siempre", () => {
  it("otra cuenta con el mismo IBAN (escrito de otra forma) → IBAN_EN_OTRA_CUENTA, sin guardar nada", async () => {
    await aprobar(ana);
    await guardado(ana, banco(IBAN_A));
    const bea = await crearUsuario(prisma, { username: "bea" });
    await aprobar(bea);
    const r = await guardarMetodoPago(prisma, { userId: bea, destino: banco(desordenado(IBAN_A)) });
    expect(r).toEqual({ ok: false, rechazo: "IBAN_EN_OTRA_CUENTA" });
    expect(await prisma.paymentMethod.count({ where: { userId: bea } })).toBe(0);
  });

  it("después de que la primera lo BORRE, la segunda sigue sin poder; la primera, sí", async () => {
    await aprobar(ana);
    const id = await guardado(ana, banco(IBAN_A));
    expect((await borrarMetodoPago(prisma, { userId: ana, metodoId: id })).borrado).toBe(true);
    const bea = await crearUsuario(prisma, { username: "bea" });
    await aprobar(bea);
    expect(await guardarMetodoPago(prisma, { userId: bea, destino: banco(IBAN_A) })).toEqual({
      ok: false,
      rechazo: "IBAN_EN_OTRA_CUENTA",
    });
    const ligado = await prisma.ibanHuella.findUniqueOrThrow({
      where: { huella: huellaIban(IBAN_A) },
    });
    expect(ligado.userId).toBe(ana);
    expect(ligado.pista).toBe(IBAN_A.slice(-4));
    expect((await guardarMetodoPago(prisma, { userId: ana, destino: banco(IBAN_A) })).ok).toBe(
      true,
    );
  });

  it("REEMPLAZAR por un IBAN de otra cuenta → IBAN_EN_OTRA_CUENTA, y el método de antes sigue", async () => {
    await aprobar(ana);
    await guardado(ana, banco(IBAN_A));
    const bea = await crearUsuario(prisma, { username: "bea" });
    await aprobar(bea);
    const suyo = await guardado(bea, banco(IBAN_B));
    const r = await reemplazarMetodoPago(prisma, {
      userId: bea,
      metodoId: suyo,
      destino: banco(IBAN_A),
    });
    expect(r).toEqual({ ok: false, rechazo: "IBAN_EN_OTRA_CUENTA" });
    const quedan = await prisma.paymentMethod.findMany({ where: { userId: bea } });
    expect(quedan.map((m) => m.id)).toEqual([suyo]);
    expect(quedan[0]!.ibanHuella).toBe(huellaIban(IBAN_B));
  });

  it("un rechazo por el TOPE no deja ligado el IBAN nuevo (la transacción se deshace entera)", async () => {
    await aprobar(ana);
    for (let i = 0; i < MAX_METODOS_PAGO; i++) await guardado(ana, banco(IBAN_A));
    const r = await guardarMetodoPago(prisma, { userId: ana, destino: banco(IBAN_C) });
    expect(r).toEqual({ ok: false, rechazo: "DEMASIADOS" });
    expect(await prisma.ibanHuella.count({ where: { huella: huellaIban(IBAN_C) } })).toBe(0);
  });
});

describe("3 · el titular al guardar", () => {
  it("coincide → comprobado con la aprobación de ahora, sin revisión", async () => {
    const aprobacion = await aprobar(ana);
    const r = await guardarMetodoPago(prisma, { userId: ana, destino: banco(IBAN_A) });
    expect(r.ok && r.titular).toBe("COINCIDE");
    const m = await prisma.paymentMethod.findFirstOrThrow({ where: { userId: ana } });
    expect(m.verificacionId).toBe(aprobacion);
    expect(m.titularRevisionDesde).toBeNull();
    expect(m.ibanHuella).toBe(huellaIban(IBAN_A));
  });

  it("no coincide → se GUARDA, en revisión y sin comprobar", async () => {
    await aprobar(ana);
    const ahora = new Date("2026-12-08T10:00:00Z");
    const r = await guardarMetodoPago(prisma, {
      userId: ana,
      destino: banco(IBAN_A, "Pedro López"),
      ahora,
    });
    expect(r.ok && r.titular).toBe("REVISION");
    const m = await prisma.paymentMethod.findFirstOrThrow({ where: { userId: ana } });
    expect(m.verificacionId).toBeNull();
    expect(m.titularRevisionDesde).toEqual(ahora);
  });
});

describe("4 · la retirada exige el titular comprobado con la aprobación de AHORA", () => {
  it("comprobado → se crea, y la retirada guarda contra qué aprobación", async () => {
    const aprobacion = await aprobar(ana);
    await conSaldo(ana, 20_000);
    const r = await pedir(ana, await guardado(ana, banco(IBAN_A)));
    expect(r.ok).toBe(true);
    const w = await prisma.withdrawal.findFirstOrThrow({ where: { userId: ana } });
    expect(w.verificacionId).toBe(aprobacion);
  });

  it("en revisión → TITULAR_SIN_COMPROBAR, sin débito ni retirada", async () => {
    await aprobar(ana);
    await conSaldo(ana, 20_000);
    const r = await pedir(ana, await guardado(ana, banco(IBAN_A, "Pedro López")));
    expect(r.rechazo).toBe("TITULAR_SIN_COMPROBAR");
    expect(await saldo(ana)).toBe(20_000);
    expect(await prisma.withdrawal.count()).toBe(0);
  });

  it("comprobado con una aprobación ANTIGUA → TITULAR_SIN_COMPROBAR", async () => {
    await aprobar(ana, undefined, new Date(Date.now() - 86_400_000));
    await conSaldo(ana, 20_000);
    const id = await guardado(ana, banco(IBAN_A));
    // Una aprobación nueva puesta a mano, SIN revalidar: el método apunta a la de antes.
    await aprobar(ana);
    expect((await pedir(ana, id)).rechazo).toBe("TITULAR_SIN_COMPROBAR");
    expect(await saldo(ana)).toBe(20_000);
  });

  it("un método sin verificacionId (de antes de la PV4) → TITULAR_SIN_COMPROBAR", async () => {
    await aprobar(ana);
    await conSaldo(ana, 20_000);
    const m = await prisma.paymentMethod.create({
      data: {
        userId: ana,
        metodo: "BANK",
        datosPago: cifrarDatoDePago(JSON.stringify({ iban: IBAN_A, titular: "Marta Ruiz" })),
        pista: IBAN_A.slice(-4),
        ibanHuella: huellaIban(IBAN_A),
      },
    });
    expect((await pedir(ana, m.id)).rechazo).toBe("TITULAR_SIN_COMPROBAR");
    expect(await saldo(ana)).toBe(20_000);
  });

  it("todo se lee DENTRO de la transacción: el cliente raíz no toca ni el método ni el User", async () => {
    await aprobar(ana);
    await conSaldo(ana, 20_000);
    const id = await guardado(ana, banco(IBAN_A));
    // Un cliente que revienta si alguien lee el método o la cuenta FUERA de una transacción. El `tx`
    // que entrega `$transaction` es el del cliente real, así que dentro todo funciona.
    const vigilado = new Proxy(prisma, {
      get(objetivo, prop, receptor) {
        if (prop === "paymentMethod" || prop === "user") {
          throw new Error(`lectura de ${String(prop)} fuera de la transacción`);
        }
        const v = Reflect.get(objetivo, prop, receptor) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(objetivo) : v;
      },
    });
    const r = await pedir(ana, id, vigilado);
    expect(r.ok).toBe(true);
    expect(await saldo(ana)).toBe(14_000);
  });
});

describe("5 · una aprobación nueva revalida los métodos", () => {
  it("con otro nombre → a revisión; con el de antes otra vez → comprobado con la nueva", async () => {
    await aprobar(ana, undefined, new Date(Date.now() - 2 * 86_400_000));
    const id = await guardado(ana, banco(IBAN_A));

    const otra = await prisma.verificacionIdentidad.create({
      data: {
        userId: ana,
        diditSessionId: randomUUID(),
        entorno: "live",
        estado: "EN_CURSO",
        creadaEn: new Date(Date.now() - 86_400_000),
      },
    });
    const ahora = new Date();
    await aplicarAprobacion(prisma, {
      verificacionId: otra.id,
      userId: ana,
      nombre: { nombre: "Pedro", apellidos: "López" },
      appUrl: "https://x.test",
      ahora,
    });
    let m = await prisma.paymentMethod.findUniqueOrThrow({ where: { id } });
    expect(m.verificacionId).toBeNull();
    expect(m.titularRevisionDesde).toEqual(ahora);

    const tercera = await prisma.verificacionIdentidad.create({
      data: { userId: ana, diditSessionId: randomUUID(), entorno: "live", estado: "EN_CURSO" },
    });
    await aplicarAprobacion(prisma, {
      verificacionId: tercera.id,
      userId: ana,
      nombre: { nombre: "Marta", apellidos: "Ruiz" },
      appUrl: "https://x.test",
      ahora: new Date(),
    });
    m = await prisma.paymentMethod.findUniqueOrThrow({ where: { id } });
    expect(m.verificacionId).toBe(tercera.id);
    expect(m.titularRevisionDesde).toBeNull();
  });
});

describe("6 · el relleno de las huellas de antes de la PV4", () => {
  it("pone la huella, liga el IBAN a la cuenta que lo usó PRIMERO, y la otra va a revisión", async () => {
    const aprobacion = await aprobar(ana);
    const bea = await crearUsuario(prisma, { username: "bea" });
    await aprobar(bea);
    const viejo = (userId: string, createdAt: Date) =>
      prisma.paymentMethod.create({
        data: {
          userId,
          metodo: "BANK",
          datosPago: cifrarDatoDePago(JSON.stringify({ iban: IBAN_A, titular: "Marta Ruiz" })),
          pista: IBAN_A.slice(-4),
          ibanHuella: "",
          createdAt,
        },
      });
    const deAna = await viejo(ana, new Date(Date.now() - 2 * 86_400_000));
    const deBea = await viejo(bea, new Date(Date.now() - 86_400_000));

    const ahora = new Date();
    expect(await rellenarHuellasIban(prisma, { ahora })).toEqual({ rellenados: 2 });
    const a = await prisma.paymentMethod.findUniqueOrThrow({ where: { id: deAna.id } });
    const b = await prisma.paymentMethod.findUniqueOrThrow({ where: { id: deBea.id } });
    expect(a.ibanHuella).toBe(huellaIban(IBAN_A));
    expect(a.verificacionId).toBe(aprobacion);
    expect(a.titularRevisionDesde).toBeNull();
    expect(b.ibanHuella).toBe(huellaIban(IBAN_A));
    expect(b.verificacionId).toBeNull();
    expect(b.titularRevisionDesde).toEqual(ahora);
    expect(
      (await prisma.ibanHuella.findUniqueOrThrow({ where: { huella: huellaIban(IBAN_A) } })).userId,
    ).toBe(ana);

    // Idempotente: la segunda pasada no encuentra nada.
    expect(await rellenarHuellasIban(prisma, { ahora })).toEqual({ rellenados: 0 });
  });
});

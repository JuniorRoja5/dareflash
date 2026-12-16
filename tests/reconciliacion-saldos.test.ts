/**
 * LA RECONCILIACIÓN DE SALDOS (PRC), contra la base real.
 *
 *  1. LO QUE VE: cada saldo contra su ledger (puntos, monedero, Boost, créditos), el saldo negativo, el
 *     monedero en dos monedas y las filas de una cuenta que no existe. Y lo que NO es un incidente: todo
 *     escrito por los primitivos, y la cuenta borrada (`deletedAt`), que existe.
 *  2. SIN FALSOS POSITIVOS: lo que la pasada vio a medias y ya está entero no se apunta, y la
 *     confirmación ESPERA al escritor que tiene la fila (FOR UPDATE) en vez de leer lo de antes. Con
 *     escritores de verdad en paralelo, cero incidentes.
 *  3. UN CORREO POR INCIDENTE, con la clave del incidente; con un tope por pasada.
 *  4. EL BLOQUEO: con uno abierto la retirada se rechaza DENTRO de la transacción, sin débito; cuando una
 *     pasada lo ve cuadrado se resuelve, y la retirada vuelve a funcionar.
 *  5. SOLO LEE: el módulo no escribe en `User`, `Empresa` ni en los ledgers (por AST).
 *  6. EL ESQUEMA (CHECK en binario, migración relanzable) y CUÁNDO corre (02:30 UTC, uno por día).
 *
 * Para romperlo a propósito: quitar el `FOR UPDATE` de `bloquearCuenta` (rojo 2), crear el incidente con
 * lo que vio la pasada sin `revisarCuenta` (rojo 2), quitar `tieneDescuadreAbierto` de la retirada o
 * leerlo con `db` fuera de la transacción (rojo 4), añadir un `tx.user.update` al módulo (rojo 5).
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/config/constants", async (original) => ({
  ...(await original<typeof import("@/config/constants")>()),
  VERIFICACION_IDENTIDAD_EXIGIDA: false,
}));
vi.mock("@/config/env", async () => {
  const { falso } = await import("./helpers/valores-falsos");
  return {
    env: {
      PAGOS_SECRET: falso("pagos-reconciliacion-saldos"),
      AUTH_SECRET: falso("auth-reconciliacion-saldos"),
    },
  };
});

import {
  DEFAULT_CURRENCY,
  RAZON_AJUSTE_ADMIN,
  RETIRADA_MINIMA_CENTS,
  VALORES_CUENTA_DESCUADRE,
  VALORES_MOTIVO_DESCUADRE,
  VALORES_SALDO_DESCUADRE,
} from "@/config/constants";
import type { PrismaClient } from "../src/generated/prisma/client";
import { applyBoostCredits, applyPoints, applyWallet } from "../src/server/services/ledger";
import { aplicarCreditos } from "../src/server/services/creditos";
import { guardarMetodoPago } from "../src/server/services/metodos-pago";
import {
  CORREOS_DESCUADRE_MAX,
  diaDeReconciliacion,
  encolarReconciliacion,
  proximaReconciliacion,
  reconciliarSaldos,
} from "../src/server/services/reconciliacion-saldos";
import { solicitarRetirada } from "../src/server/services/retirada";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { diditSinUso } from "./helpers/didit-falso";
import { falso } from "./helpers/valores-falsos";
import { cuentaDeIban } from "./helpers/cuentas";

const RAIZ = path.join(__dirname, "..");
const ADMIN = "equipo@x.test";
const AHORA = new Date("2026-12-11T02:30:00.000Z");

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

let n = 0;
const clave = (p: string) => `prc:${p}:${(n += 1)}`;

const reconciliar = (extra: Partial<Parameters<typeof reconciliarSaldos>[1]> = {}) =>
  reconciliarSaldos(prisma, { ahora: AHORA, adminEmail: ADMIN, ...extra });

const abiertos = () => prisma.descuadreSaldo.findMany({ where: { resueltoEn: null } });
const correos = () => prisma.job.findMany({ where: { type: "SEND_EMAIL" } });

/** Una persona con los tres saldos escritos por sus primitivos (cuadrados). */
async function personaCuadrada(): Promise<string> {
  const id = await crearUsuario(prisma);
  await applyPoints(prisma, {
    userId: id,
    delta: 120,
    reason: RAZON_AJUSTE_ADMIN,
    idempotencyKey: clave("p"),
  });
  await applyWallet(prisma, {
    userId: id,
    amountCents: 50_000,
    currency: DEFAULT_CURRENCY,
    entryType: "CREDIT",
    idempotencyKey: clave("w"),
  });
  await applyBoostCredits(prisma, {
    userId: id,
    delta: 3,
    reason: "ADMIN_ADJUST",
    idempotencyKey: clave("b"),
  });
  return id;
}

async function empresaCuadrada(): Promise<string> {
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
  return e.id;
}

/** Una fila del ledger de puntos SIN mover el saldo: el descuadre de «fila sin saldo». */
const filaSuelta = (userId: string, delta: number) =>
  prisma.pointsLedger.create({
    data: { userId, delta, reason: RAZON_AJUSTE_ADMIN, idempotencyKey: clave("suelta") },
  });

describe("1 · lo que ve", () => {
  it("todo escrito por los primitivos (y una cuenta borrada): ni un incidente, ni un correo", async () => {
    await personaCuadrada();
    await empresaCuadrada();
    const borrada = await personaCuadrada();
    await prisma.user.update({ where: { id: borrada }, data: { deletedAt: new Date() } });

    const r = await reconciliar();
    expect(r).toEqual({ sospechosas: 0, abiertos: 0, siguen: 0, resueltos: 0 });
    expect(await abiertos()).toEqual([]);
    expect(await correos()).toEqual([]);
  });

  it("una fila del ledger sin su cambio de saldo → DESCUADRE de PUNTOS", async () => {
    const ana = await personaCuadrada();
    await filaSuelta(ana, 30);
    await reconciliar();
    const [d, ...resto] = await abiertos();
    expect(resto).toEqual([]);
    expect(d).toMatchObject({
      tipoCuenta: "USER",
      cuentaId: ana,
      saldo: "PUNTOS",
      motivo: "DESCUADRE",
      valorGuardado: BigInt(120),
      sumaLedger: BigInt(150),
      detectadoEn: AHORA,
      claveAbierta: `DESCUADRE:PUNTOS:USER:${ana}`,
    });
  });

  it("un saldo cambiado sin su fila → DESCUADRE del MONEDERO", async () => {
    const ana = await personaCuadrada();
    await prisma.user.update({ where: { id: ana }, data: { walletBalanceCents: 90_000 } });
    await reconciliar();
    expect(await abiertos()).toMatchObject([
      {
        saldo: "MONEDERO",
        motivo: "DESCUADRE",
        valorGuardado: BigInt(90_000),
        sumaLedger: BigInt(50_000),
      },
    ]);
  });

  it("Boost y créditos de empresa, igual", async () => {
    const ana = await personaCuadrada();
    const empresa = await empresaCuadrada();
    await prisma.user.update({ where: { id: ana }, data: { boostBalance: 9 } });
    await prisma.empresa.update({ where: { id: empresa }, data: { creditosSaldo: 1 } });
    await reconciliar();
    const vistos = (await abiertos()).map((d) => `${d.tipoCuenta}:${d.saldo}:${d.motivo}`).sort();
    expect(vistos).toEqual(["EMPRESA:CREDITOS:DESCUADRE", "USER:BOOST:DESCUADRE"]);
  });

  it("un saldo negativo que CUADRA con su ledger sigue siendo un incidente (NEGATIVO)", async () => {
    const ana = await crearUsuario(prisma, { pointsBalance: -5 });
    await filaSuelta(ana, -5);
    await reconciliar();
    expect(await abiertos()).toMatchObject([
      { saldo: "PUNTOS", motivo: "NEGATIVO", valorGuardado: BigInt(-5), sumaLedger: BigInt(-5) },
    ]);
  });

  it("filas de un ledger de una cuenta que NO existe → SIN_CUENTA (y no bloquea a nadie)", async () => {
    await prisma.pointsLedger.create({
      data: {
        userId: "no-existe-esta-cuenta",
        delta: 7,
        reason: RAZON_AJUSTE_ADMIN,
        idempotencyKey: clave("huerfana"),
      },
    });
    await reconciliar();
    expect(await abiertos()).toMatchObject([
      {
        cuentaId: "no-existe-esta-cuenta",
        saldo: "PUNTOS",
        motivo: "SIN_CUENTA",
        valorGuardado: null,
        sumaLedger: BigInt(7),
        detalle: "1 filas",
      },
    ]);
  });

  it("el monedero en DOS monedas → MONEDA (sin el CHECK de la moneda, que hoy ya lo impide)", async () => {
    const ana = await personaCuadrada();
    // El CHECK `WalletLedger_currency_catalogo` solo deja USD: la reconciliación es la segunda red. Se
    // quita en la BD de ESTE worker para poder sembrarlo, y se vuelve a poner pase lo que pase.
    const check = await prisma.$queryRawUnsafe<Array<{ c: string }>>(
      "SELECT CHECK_CLAUSE AS c FROM information_schema.CHECK_CONSTRAINTS " +
        "WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'WalletLedger_currency_catalogo'",
    );
    expect(check).toHaveLength(1);
    await prisma.$executeRawUnsafe(
      "ALTER TABLE `WalletLedger` DROP CONSTRAINT `WalletLedger_currency_catalogo`",
    );
    try {
      await prisma.walletLedger.create({
        data: {
          userId: ana,
          amountCents: 0,
          currency: "EUR",
          entryType: "CREDIT",
          idempotencyKey: clave("eur"),
        },
      });
      await reconciliar();
      expect(await abiertos()).toMatchObject([
        { saldo: "MONEDERO", motivo: "MONEDA", detalle: "EUR,USD" },
      ]);
    } finally {
      await prisma.walletLedger.deleteMany({ where: { currency: "EUR" } });
      await prisma.$executeRawUnsafe(
        `ALTER TABLE \`WalletLedger\` ADD CONSTRAINT \`WalletLedger_currency_catalogo\` CHECK (${check[0]!.c})`,
      );
    }
  });
});

describe("2 · sin falsos positivos", () => {
  it("lo que la pasada vio a medias y ya está entero al confirmar NO es un incidente", async () => {
    const ana = await personaCuadrada();
    await filaSuelta(ana, 30);
    const r = await reconciliar({
      // El «escritor» termina entre la pasada y la confirmación: el saldo alcanza a su fila.
      trasPasada: async () => {
        await prisma.user.update({ where: { id: ana }, data: { pointsBalance: 150 } });
      },
    });
    expect(r.sospechosas).toBe(1);
    expect(r.abiertos).toBe(0);
    expect(await abiertos()).toEqual([]);
    expect(await correos()).toEqual([]);
  });

  it("la confirmación ESPERA al escritor que tiene la fila bloqueada, y lee lo que deja", async () => {
    const ana = await personaCuadrada();
    await filaSuelta(ana, 30);
    let escritor: Promise<unknown> = Promise.resolve();
    await reconciliar({
      trasPasada: async () => {
        let bloqueada!: () => void;
        const yaBloqueada = new Promise<void>((r) => (bloqueada = r));
        // Un escritor como los de `ledger.ts`: bloquea el User, y tarda en escribir el saldo.
        escritor = prisma.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT \`id\` FROM \`User\` WHERE \`id\` = ${ana} FOR UPDATE`;
            bloqueada();
            await new Promise((r) => setTimeout(r, 600));
            await tx.$executeRaw`UPDATE \`User\` SET \`pointsBalance\` = 150 WHERE \`id\` = ${ana}`;
          },
          { timeout: 10_000 },
        );
        await yaBloqueada;
      },
    });
    await escritor;
    // Sin el FOR UPDATE, la confirmación habría leído el saldo de ANTES (120 contra 150): incidente.
    expect(await abiertos()).toEqual([]);
  });

  it("con escritores de verdad en paralelo, cero incidentes", async () => {
    const ids = await Promise.all([personaCuadrada(), personaCuadrada(), personaCuadrada()]);
    const escrituras = Array.from({ length: 30 }, (_, i) =>
      applyPoints(prisma, {
        userId: ids[i % 3]!,
        delta: 1 + (i % 4),
        reason: RAZON_AJUSTE_ADMIN,
        idempotencyKey: clave("paralelo"),
      }),
    );
    await Promise.all([...escrituras, reconciliar(), reconciliar()]);
    expect(await abiertos()).toEqual([]);
  });
});

describe("3 · un correo por incidente", () => {
  it("al admin, con la clave del incidente; repetir la pasada no lo repite", async () => {
    const ana = await personaCuadrada();
    await filaSuelta(ana, 30);
    await reconciliar();
    const segunda = await reconciliar();
    expect(segunda).toMatchObject({ abiertos: 0, siguen: 1 });

    const [d] = await abiertos();
    const js = await correos();
    expect(js).toHaveLength(1);
    expect(js[0]!.idempotencyKey).toBe(`descuadre:${d!.id}`);
    const msg = js[0]!.payload as { to: string; text: string };
    expect(msg.to).toBe(ADMIN);
    expect(msg.text).toContain(ana);
    expect(msg.text).toContain("NO puede pedir retiradas");
  });

  it("sin ADMIN_EMAIL: el incidente se apunta igual y el log lo dice", async () => {
    const ana = await personaCuadrada();
    await filaSuelta(ana, 30);
    const log: string[] = [];
    await reconciliarSaldos(prisma, { ahora: AHORA, log: (m) => log.push(m) });
    expect(await abiertos()).toHaveLength(1);
    expect(await correos()).toEqual([]);
    expect(log.join("\n")).toContain("sin ADMIN_EMAIL");
  });

  it(`pasado el tope (${CORREOS_DESCUADRE_MAX}), UN correo más con cuántos quedan`, async () => {
    for (let i = 0; i < CORREOS_DESCUADRE_MAX + 3; i += 1) {
      await crearUsuario(prisma, { pointsBalance: 1 });
    }
    await reconciliar();
    expect(await abiertos()).toHaveLength(CORREOS_DESCUADRE_MAX + 3);
    const js = await correos();
    expect(js).toHaveLength(CORREOS_DESCUADRE_MAX + 1);
    expect(js.filter((j) => j.idempotencyKey?.startsWith("descuadre:resto:"))).toHaveLength(1);
  });
});

describe("4 · el bloqueo de la retirada", () => {
  async function pedir(userId: string, db: PrismaClient = prisma) {
    const m = await guardarMetodoPago(prisma, {
      userId,
      cuenta: cuentaDeIban({
        metodo: "BANK",
        iban: "ES9121000418450200051332",
        titular: "Marta Ruiz",
      }),
    });
    if (!m.ok) throw new Error(`fixture: ${m.rechazo}`);
    return solicitarRetirada(db, {
      userId,
      importeCents: RETIRADA_MINIMA_CENTS,
      metodoPagoId: m.id,
      clave: crypto.randomUUID(),
    });
  }
  const saldo = async (id: string) =>
    (await prisma.user.findUniqueOrThrow({ where: { id } })).walletBalanceCents;

  it("abierto → SALDO_EN_REVISION sin débito; cuadrado en la siguiente pasada → resuelto y cobra", async () => {
    const ana = await personaCuadrada();
    // El descuadre es de PUNTOS: bloquea igual (cualquiera de sus saldos).
    await filaSuelta(ana, 30);
    await reconciliar();

    const r = await pedir(ana);
    expect(r).toMatchObject({ ok: false, rechazo: "SALDO_EN_REVISION" });
    expect(await saldo(ana)).toBe(50_000);
    expect(await prisma.withdrawal.count()).toBe(0);

    // Alguien lo arregla (fuera de la reconciliación, que no toca saldos): la siguiente lo cierra.
    await prisma.user.update({ where: { id: ana }, data: { pointsBalance: 150 } });
    const despues = new Date(AHORA.getTime() + 86_400_000);
    expect(await reconciliarSaldos(prisma, { ahora: despues, adminEmail: ADMIN })).toMatchObject({
      resueltos: 1,
    });
    const d = await prisma.descuadreSaldo.findFirstOrThrow();
    expect(d.resueltoEn).toEqual(despues);
    expect(d.claveAbierta).toBeNull();

    const otra = await pedir(ana);
    expect(otra.ok).toBe(true);
    expect(await saldo(ana)).toBe(50_000 - RETIRADA_MINIMA_CENTS);
  });

  it("el mismo descuadre puede volver: un incidente NUEVO y un correo nuevo", async () => {
    const ana = await personaCuadrada();
    await filaSuelta(ana, 30);
    await reconciliar();
    await prisma.user.update({ where: { id: ana }, data: { pointsBalance: 150 } });
    await reconciliar();
    await filaSuelta(ana, 1);
    await reconciliar();
    expect(await prisma.descuadreSaldo.count()).toBe(2);
    expect(await abiertos()).toHaveLength(1);
    expect(await correos()).toHaveLength(2);
  });

  it("se lee DENTRO de la transacción: el cliente raíz no toca los descuadres", async () => {
    const ana = await personaCuadrada();
    await filaSuelta(ana, 30);
    await reconciliar();
    const vigilado = new Proxy(prisma, {
      get(objetivo, prop, receptor) {
        if (prop === "descuadreSaldo") throw new Error("descuadres leídos fuera de la transacción");
        const v = Reflect.get(objetivo, prop, receptor) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(objetivo) : v;
      },
    });
    expect(await pedir(ana, vigilado)).toMatchObject({ ok: false, rechazo: "SALDO_EN_REVISION" });
  });

  it("el descuadre de OTRA persona, o de una cuenta que no existe, no bloquea", async () => {
    const ana = await personaCuadrada();
    const otro = await personaCuadrada();
    await filaSuelta(otro, 30);
    await prisma.pointsLedger.create({
      data: { userId: "nadie", delta: 1, reason: RAZON_AJUSTE_ADMIN, idempotencyKey: clave("x") },
    });
    await reconciliar();
    expect(await abiertos()).toHaveLength(2);
    expect((await pedir(ana)).ok).toBe(true);
  });
});

describe("5 · solo lee", () => {
  const MODULO = "src/server/services/reconciliacion-saldos.ts";
  const MODELOS_PROTEGIDOS = new Set([
    "user",
    "empresa",
    "pointsLedger",
    "walletLedger",
    "boostLedger",
    "creditoLedger",
  ]);
  const ESCRIBE = new Set([
    "create",
    "createMany",
    "createManyAndReturn",
    "update",
    "updateMany",
    "updateManyAndReturn",
    "upsert",
    "delete",
    "deleteMany",
  ]);
  const PRIMITIVOS = new Set([
    "applyPoints",
    "applyWallet",
    "applyBoostCredits",
    "applyLedgerCore",
    "aplicarCreditos",
    "aplicarCreditosEnTx",
    "$executeRaw",
    "$executeRawUnsafe",
    "$queryRawUnsafe",
  ]);
  /** Las importaciones del módulo, cerradas: una nueva podría traer una escritura por la puerta de atrás. */
  const IMPORTS = [
    "server-only",
    "@/config/constants",
    "@/config/marca",
    "@/generated/prisma/client",
    "@/server/db/types",
    "@/server/email/correo",
    "@/server/email/send",
  ];

  function infracciones(codigo: string): string[] {
    const sf = ts.createSourceFile("m.ts", codigo, ts.ScriptTarget.Latest, true);
    const fuera: string[] = [];
    const linea = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
    const sql = (texto: string, n: ts.Node) => {
      // SQL que escribe. «FOR UPDATE» es un cerrojo de lectura, no una escritura.
      const sinCerrojo = texto.replace(/\bFOR UPDATE\b/g, "");
      if (/\b(UPDATE|INSERT|DELETE|REPLACE|TRUNCATE|ALTER|DROP|CREATE)\b/.test(sinCerrojo)) {
        fuera.push(`línea ${linea(n)}: SQL que escribe`);
      }
    };
    const visitar = (n: ts.Node): void => {
      if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
        if (!IMPORTS.includes(n.moduleSpecifier.text)) {
          fuera.push(`importa ${n.moduleSpecifier.text}`);
        }
      }
      // Un import dinámico se saltaría la lista cerrada: prohibido.
      if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
        fuera.push(`línea ${linea(n)}: import() dinámico`);
      }
      if (ts.isIdentifier(n) && PRIMITIVOS.has(n.text)) {
        fuera.push(`línea ${linea(n)}: ${n.text}`);
      }
      if (
        ts.isPropertyAccessExpression(n) &&
        ESCRIBE.has(n.name.text) &&
        ts.isPropertyAccessExpression(n.expression) &&
        MODELOS_PROTEGIDOS.has(n.expression.name.text)
      ) {
        fuera.push(`línea ${linea(n)}: ${n.expression.name.text}.${n.name.text}`);
      }
      if (ts.isNoSubstitutionTemplateLiteral(n) || ts.isStringLiteral(n)) sql(n.text, n);
      if (ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) sql(n.text, n);
      n.forEachChild(visitar);
    };
    visitar(sf);
    return fuera;
  }

  it("el módulo de la reconciliación no escribe en User, Empresa ni en ningún ledger", () => {
    const codigo = readFileSync(path.join(RAIZ, MODULO), "utf8");
    expect(infracciones(codigo)).toEqual([]);
  });

  it("el detector no está ciego", () => {
    expect(infracciones("await tx.user.update({ where: { id }, data: {} });")).toHaveLength(1);
    expect(infracciones("await db.walletLedger.create({ data });")).toHaveLength(1);
    expect(infracciones("await applyWallet(db, x);")).toHaveLength(1);
    expect(infracciones("await tx.$executeRaw`SET x = 1`;")).toHaveLength(1);
    expect(infracciones("await tx.$queryRaw`UPDATE \\`User\\` SET a = 1`;")).toHaveLength(1);
    expect(infracciones('import { x } from "@/server/services/ledger";')).toHaveLength(1);
    expect(infracciones('await import("@/server/services/ledger");')).toHaveLength(1);
    // Lo que sí hace: leer con cerrojo y escribir sus incidentes.
    expect(infracciones("await tx.$queryRaw`SELECT a FROM \\`User\\` FOR UPDATE`;")).toEqual([]);
    expect(infracciones("await tx.descuadreSaldo.create({ data });")).toEqual([]);
  });
});

describe("6 · el esquema y el calendario", () => {
  it.each([
    ["DescuadreSaldo_tipoCuenta_catalogo", VALORES_CUENTA_DESCUADRE],
    ["DescuadreSaldo_saldo_catalogo", VALORES_SALDO_DESCUADRE],
    ["DescuadreSaldo_motivo_catalogo", VALORES_MOTIVO_DESCUADRE],
  ])("%s dice lo mismo que su constante, en binario", async (nombre, valores) => {
    const [fila] = await prisma.$queryRawUnsafe<Array<{ c: string }>>(
      "SELECT CHECK_CLAUSE AS c FROM information_schema.CHECK_CONSTRAINTS " +
        "WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = ?",
      nombre,
    );
    expect(fila?.c.toLowerCase()).toContain("collate utf8mb4_bin");
    expect([...fila!.c.matchAll(/'([^']*)'/g)].map((m) => m[1]).sort()).toEqual(
      [...valores].sort(),
    );
  });

  it("y rechaza un valor en otra capitalización", async () => {
    const fila = (tipoCuenta: string) =>
      prisma.descuadreSaldo.create({
        data: {
          tipoCuenta,
          cuentaId: "x",
          saldo: "PUNTOS",
          motivo: "DESCUADRE",
          detectadoEn: AHORA,
        },
      });
    await expect(fila("user")).rejects.toThrow();
    await expect(fila("USER")).resolves.toBeTruthy();
  });

  it("la migración se puede volver a lanzar", async () => {
    const sql = readFileSync(
      path.join(RAIZ, "prisma/migrations/20261212090000_descuadre_saldo/migration.sql"),
      "utf8",
    );
    await prisma.$executeRawUnsafe(sql);
    await prisma.$executeRawUnsafe(sql);
    expect(await prisma.descuadreSaldo.count()).toBe(0);
  });

  it("corre a las 02:30 UTC: antes es el día anterior, a la hora es el día", () => {
    expect(diaDeReconciliacion(new Date("2026-12-11T02:29:59Z"))).toBe("2026-12-10");
    expect(diaDeReconciliacion(new Date("2026-12-11T02:30:00Z"))).toBe("2026-12-11");
    expect(proximaReconciliacion(new Date("2026-12-11T02:29:59Z"))).toEqual(
      new Date("2026-12-11T02:30:00Z"),
    );
    expect(proximaReconciliacion(new Date("2026-12-11T02:30:00Z"))).toEqual(
      new Date("2026-12-12T02:30:00Z"),
    );
  });

  it("encolarla dos veces el mismo día deja UN job", async () => {
    expect(await encolarReconciliacion(prisma, AHORA)).toEqual({
      dia: "2026-12-11",
      encolado: true,
    });
    expect(await encolarReconciliacion(prisma, new Date("2026-12-11T20:00:00Z"))).toEqual({
      dia: "2026-12-11",
      encolado: false,
    });
    expect(await prisma.job.count({ where: { type: "LEDGER_RECONCILE" } })).toBe(1);
  });

  it("el job del registro reconcilia (REQUEUE) y avisa al ADMIN_EMAIL de sus dependencias", async () => {
    const { construirRegistro } = await import("../src/server/jobs/registry");
    const registro = construirRegistro({
      db: prisma,
      emailAdapter: { name: "nulo", async send() {} },
      didit: diditSinUso,
      bunny: {
        cliente: {
          crearVideo: async () => ({ guid: "x" }),
          getVideo: async () => ({ status: 4, length: 0, thumbnailFileName: null }),
          listVideos: async () => ({ items: [], totalItems: 0 }),
          deleteVideo: async () => {},
          setThumbnail: async () => {},
        },
        config: { libraryId: "lib", apiKey: falso("key-prc") },
      },
      adminEmail: () => ADMIN,
    });
    const def = registro["LEDGER_RECONCILE"];
    expect(def?.reaper).toBe("REQUEUE");
    const ana = await personaCuadrada();
    await filaSuelta(ana, 30);
    const job = await prisma.job.create({
      data: { type: "LEDGER_RECONCILE", payload: {}, runAt: new Date() },
    });
    await def!.handler(job);
    expect(await abiertos()).toHaveLength(1);
    expect((await correos())[0]?.payload).toMatchObject({ to: ADMIN });
  });
});

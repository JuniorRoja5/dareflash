/**
 * EL IBAN EN EL PANEL (PQA-1, hallazgos 44 y 51).
 *
 * La app le dice a la persona que «el equipo solo ve sus datos al procesar un cobro suyo», y la lista
 * de retiradas enseñaba TODOS los IBAN completos: también los pagados, los rechazados y los de cuentas
 * borradas. Ahora:
 *
 *  - la lista y el detalle enseñan «ES91 ···· 1332» (país + control + cuatro últimos);
 *  - el completo solo sale de `ibanCompletoDeRetirada`, con el cobro EN CURSO (pendiente, aceptado o
 *    en proceso) y la cuenta existente, y cada consulta deja `WITHDRAWAL_IBAN_VIEW` (sin el número);
 *  - una cuenta borrada no enseña nunca el número ni el titular escrito.
 *
 * EL DIENTE es el HTML de verdad: la página `/panel/monedero` pintada con retiradas sembradas por el
 * camino real (cifradas) no contiene ningún IBAN completo, en ningún estado.
 *
 * Para romperlo: devolver `datos.iban` en vez de `enmascararIban(...)` en `listarRetiradas` (rojo el
 * HTML), quitar el `ibanCompletoVisible` de `ibanCompletoDeRetirada` (rojo pagada/borrada), o quitar el
 * `auditLog.create` (rojo el rastro).
 */
import { falso } from "./helpers/valores-falsos";
import type { ReactNode } from "react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** El enlace de los correos de un cobro resuelto (PQA-1): cualquier origen de prueba. */
const APP_URL_PRUEBA = "https://plataforma.test";

vi.mock("@/config/constants", async (original) => ({
  ...(await original<typeof import("@/config/constants")>()),
  VERIFICACION_IDENTIDAD_EXIGIDA: false,
}));
vi.mock("@/config/env", () => ({
  env: { PAGOS_SECRET: "p".repeat(40), AUTH_SECRET: falso("auth-secret-panel-iban") },
}));

const H = vi.hoisted(() => ({ prisma: null as unknown }));
vi.mock("@/server/db/client", () => ({
  get prisma() {
    return H.prisma;
  },
}));
vi.mock("@/app/panel/panel-guard", () => ({
  requireSeccion: async () => ({ userId: "admin", role: "ADMIN" }),
}));
vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return { default: (props: Record<string, unknown>) => createElement("a", props) };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/panel/monedero",
  useSearchParams: () => new URLSearchParams(),
}));

import { DEFAULT_CURRENCY } from "@/config/constants";
import { enmascararIban, ibanCompletoVisible } from "@/lib/retirada";
import type { PrismaClient } from "../src/generated/prisma/client";
import {
  ibanCompletoDeRetirada,
  listarRetiradas,
  transicionarRetirada,
} from "../src/server/services/retirada-admin";
import { solicitarRetirada } from "../src/server/services/retirada";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { resolverServidor } from "./helpers/render-servidor";
import { cuentaDeIban } from "./helpers/cuentas";

let prisma: PrismaClient;
let userId: string;
let adminId: string;
let n = 0;

const IBAN_OK = "ES9121000418450200051332";
const BANCO = { metodo: "BANK", iban: IBAN_OK, titular: "Marta Ruiz" } as const;

beforeAll(() => {
  prisma = createTestPrisma();
  H.prisma = prisma;
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  n = 0;
  userId = await crearUsuario(prisma, { username: "marta_cobra" });
  adminId = await crearUsuario(prisma, { username: "la_admin" });
});

/** Una retirada PENDING por el camino real: saldo por ledger, método guardado (cifrado) y solicitud. */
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
  expect(m.ok, "la fixture no pudo guardar el método de cobro").toBe(true);
  const r = await solicitarRetirada(prisma, {
    userId,
    importeCents: cents,
    metodoPagoId: m.ok ? m.id : "",
    clave: `7777777${n}-2222-4333-8444-555555555551`,
  });
  expect(r.ok, "la solicitud de prueba no salió").toBe(true);
  return r.retiradaId!;
}

const mover = (id: string, hasta: "APPROVED" | "PROCESSING" | "PAID" | "REJECTED") =>
  transicionarRetirada(prisma, {
    appUrl: APP_URL_PRUEBA,
    retiradaId: id,
    adminId,
    hasta,
    ...(hasta === "REJECTED" ? { motivo: "DATOS_BANCARIOS" } : {}),
  });

/** Borra la cuenta como la deja la baja: `deletedAt`, sin nombre y con un handle anonimizado. */
const borrarCuenta = () =>
  prisma.user.update({
    where: { id: userId },
    data: { deletedAt: new Date(), displayName: null, username: "del_pqa1iban", email: null },
  });

/** La página del panel, pintada de verdad con lo que hay en la base de datos. */
async function html(): Promise<string> {
  const { default: Pagina } = await import("@/app/panel/monedero/page");
  const arbol = await resolverServidor(
    (await Pagina({ searchParams: Promise.resolve({}) })) as ReactNode,
  );
  // Alrededor, lo que pone la app: el formato del layout raíz y los textos del panel.
  const { htmlDelPanel } = await import("./helpers/html-panel");
  return htmlDelPanel(arbol);
}

const vistas = (id: string) =>
  prisma.auditLog.findMany({ where: { action: "WITHDRAWAL_IBAN_VIEW", targetId: id } });

describe("la máscara", () => {
  it("país + control y los cuatro últimos, con o sin espacios al escribirlo", () => {
    expect(enmascararIban(IBAN_OK)).toBe("ES91 ···· 1332");
    expect(enmascararIban("es91 2100 0418 4502 0005 1332")).toBe("ES91 ···· 1332");
  });

  it("uno demasiado corto no enseña nada, en vez de enseñarlo entero", () => {
    expect(enmascararIban("ES91210")).toBe("····");
  });

  it("el completo, solo con el cobro en curso y la cuenta existente", () => {
    expect(ibanCompletoVisible("PENDING", false)).toBe(true);
    expect(ibanCompletoVisible("APPROVED", false)).toBe(true);
    expect(ibanCompletoVisible("PROCESSING", false)).toBe(true);
    expect(ibanCompletoVisible("PAID", false)).toBe(false);
    expect(ibanCompletoVisible("REJECTED", false)).toBe(false);
    expect(ibanCompletoVisible("PENDING", true)).toBe(false);
  });
});

describe("el HTML de la lista (el diente)", () => {
  it("no contiene NINGÚN IBAN completo, en ningún estado; sí su máscara", async () => {
    const pendiente = await pedir();
    const aceptada = await pedir();
    await mover(aceptada, "APPROVED");
    const enProceso = await pedir();
    await mover(enProceso, "APPROVED");
    await mover(enProceso, "PROCESSING");
    const pagada = await pedir();
    await mover(pagada, "APPROVED");
    await mover(pagada, "PROCESSING");
    await mover(pagada, "PAID");
    const rechazada = await pedir();
    await mover(rechazada, "REJECTED");
    expect(new Set([pendiente, aceptada, enProceso, pagada, rechazada]).size).toBe(5);

    const h = await html();
    expect(h, "la página se pintó vacía").toContain("Monedero y retiradas");
    expect(h, "un IBAN completo está en el HTML").not.toContain(IBAN_OK);
    // Tampoco troceado en bloques de cuatro (como lo pinta el botón al pedirlo).
    expect(h).not.toContain("2100 0418 4502");
    expect(h.match(/ES91 ···· 1332/g)?.length, "falta la máscara en alguna fila").toBe(5);
    // Tres vivas ofrecen verlo; la pagada y la rechazada, no.
    expect(h.match(/Ver IBAN completo/g)?.length).toBe(3);
  });

  it("una cuenta borrada: ni el número, ni el titular escrito, ni su handle anonimizado", async () => {
    const id = await pedir();
    await mover(id, "REJECTED");
    await borrarCuenta();

    const [fila] = (await listarRetiradas(prisma)).items;
    expect(fila!.cuentaBorrada).toBe(true);
    expect(fila!.destino).toEqual({ tipo: "banco", iban: "ES91 ···· 1332", titular: null });
    expect(fila!.ibanCompletoDisponible).toBe(false);

    const h = await html();
    expect(h).not.toContain(IBAN_OK);
    expect(h, "el titular escrito de una cuenta borrada se ve").not.toContain("Marta Ruiz");
    expect(h, "el sello de la baja se ve").not.toContain("del_pqa1iban");
    expect(h).toContain("Cuenta eliminada");
  });
});

describe("pedir el IBAN completo", () => {
  it("con el cobro en curso: lo da, y deja UNA fila de rastro sin el número", async () => {
    const id = await pedir();
    const r = await ibanCompletoDeRetirada(prisma, { actorId: adminId, retiradaId: id });
    expect(r).toEqual({ estado: "hecho", iban: IBAN_OK, titular: "Marta Ruiz" });

    const rastro = await vistas(id);
    expect(rastro).toHaveLength(1);
    expect(rastro[0]!.actorId).toBe(adminId);
    expect(rastro[0]!.targetType).toBe("WITHDRAWAL");
    expect(rastro[0]!.metadata).toEqual({ userId });
    expect(JSON.stringify(rastro), "el IBAN está en la traza").not.toContain(IBAN_OK);
  });

  it("también aceptada y en proceso (es cuando se transfiere)", async () => {
    const id = await pedir();
    await mover(id, "APPROVED");
    expect(
      (await ibanCompletoDeRetirada(prisma, { actorId: adminId, retiradaId: id })).estado,
    ).toBe("hecho");
    await mover(id, "PROCESSING");
    expect(
      (await ibanCompletoDeRetirada(prisma, { actorId: adminId, retiradaId: id })).estado,
    ).toBe("hecho");
    expect(await vistas(id)).toHaveLength(2);
  });

  it("pagada o rechazada: NO_DISPONIBLE, y sin rastro (no se miró nada)", async () => {
    const pagada = await pedir();
    await mover(pagada, "APPROVED");
    await mover(pagada, "PROCESSING");
    await mover(pagada, "PAID");
    const rechazada = await pedir();
    await mover(rechazada, "REJECTED");

    for (const id of [pagada, rechazada]) {
      expect(await ibanCompletoDeRetirada(prisma, { actorId: adminId, retiradaId: id })).toEqual({
        estado: "rechazado",
        motivo: "NO_DISPONIBLE",
      });
      expect(await vistas(id)).toHaveLength(0);
    }
  });

  it("la cuenta borrada: NO_DISPONIBLE aunque el cobro siguiera vivo", async () => {
    const id = await pedir();
    await borrarCuenta();
    expect(await ibanCompletoDeRetirada(prisma, { actorId: adminId, retiradaId: id })).toEqual({
      estado: "rechazado",
      motivo: "NO_DISPONIBLE",
    });
    expect(await vistas(id)).toHaveLength(0);
  });

  it("una que no existe: NO_EXISTE", async () => {
    expect(
      await ibanCompletoDeRetirada(prisma, { actorId: adminId, retiradaId: "no-existe" }),
    ).toEqual({ estado: "rechazado", motivo: "NO_EXISTE" });
  });
});

/**
 * ROTAR `PAGOS_SECRET` SIN ROMPER NADA (PRS), contra la base real y por los caminos de verdad.
 *
 * El mundo de partida, todo con la clave K1 (como producción hoy, sin `PAGOS_HUELLA_SECRET`): Marta,
 * verificada, con dos métodos y una retirada en curso; Pedro, verificado, que guardó un IBAN y BORRÓ su
 * método (el IBAN sigue ligado a él para siempre y no queda en ninguna parte: un HUÉRFANO).
 *
 *  1. DURANTE LA ROTACIÓN (PAGOS_SECRET=K2, ANTERIOR=K1, HUELLA=K1): la app lee el IBAN, el titular y
 *     el nombre verificado; el IBAN huérfano de Pedro sigue dando 409 a Marta (por la ruta); una
 *     retirada sigue funcionando; lo nuevo se cifra con K2; y las huellas son LAS MISMAS.
 *  2. EL SCRIPT: `SIMULAR` cuenta y no escribe; `REAL` deja todo legible SOLO con K2 y un AuditLog;
 *     `COMPROBAR` → 0; y sin ANTERIOR todo se lee, el 409 sigue y se cobra. Lanzado dos veces, la
 *     segunda no cambia nada. Interrumpido en el lote 1 de 2 y relanzado, termina igual. Un dato
 *     ilegible se cuenta y no para a los demás.
 *  3. EL LOG NO LLEVA DATOS: ni el IBAN, ni el titular, ni el nombre (datos marcados), en ningún modo.
 *  4. CAMBIAR LA CLAVE DE LA HUELLA (si se filtra): con la vieja en la lista, el huérfano sigue dando
 *     409 y un IBAN ya ligado no se duplica; SIN la vieja en la lista, el huérfano se cuela (el control
 *     que demuestra que es la lista lo que protege).
 *  5. LA TABLA DE CONSULTAS: guardar un método cuesta lo mismo sin claves retiradas y, con ellas, como
 *     mucho una consulta más.
 *
 * Para romperlo: que `descifrar` no pruebe la anterior (rojo 1); que la huella salga de `PAGOS_SECRET`
 * aunque haya `PAGOS_HUELLA_SECRET` (rojo 1 y 2: el 409 del huérfano); que `ligarIban` busque solo la
 * huella actual (rojo 4); que el script no condicione el UPDATE o no use keyset (rojo 2); escribir el
 * dato en el log (rojo 3).
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cuentaDeIban, cuerpoDeIban } from "./helpers/cuentas";
import { levantarWiseFalso, type WiseFalso } from "./helpers/wise-falso";

import type { PrismaClient } from "../src/generated/prisma/client";
import type { DestinoRetirada } from "../src/lib/retirada";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";

const H = vi.hoisted(() => ({
  prisma: null as unknown as PrismaClient,
  env: {} as Record<string, unknown>,
  user: {
    userId: "",
    sessionId: "s1",
    role: "USER" as const,
    esCuentaEmpresa: false,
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

// PCI: la ruta valida la cuenta contra Wise antes de guardarla. Aquí, contra el Wise falso (respuestas
// REALES guardadas en `tests/fixtures/wise`): la CI no llama a Wise.
const WISE = vi.hoisted(() => ({
  cliente: null as import("../src/server/services/wise").ClienteWise | null,
}));
vi.mock("@/server/services/wise", async (original) => ({
  ...(await original<typeof import("../src/server/services/wise")>()),
  clienteWise: () => WISE.cliente!,
}));

const { falso } = await import("./helpers/valores-falsos");
const { POST: crearMetodo } = await import("../src/app/api/metodos-pago/route");
const {
  cifrarNombreVerificado,
  descifrarDatoDePago,
  descifrarNombreVerificado,
  descifradosConAnterior,
  huellasIban,
} = await import("../src/server/security/cifrado-pagos");
const { serializarNombreVerificado } = await import("../src/lib/titular-coincide");
const { compararTitular } = await import("../src/server/titular-verificado");
const { identificadorDeCuenta, leerDatosCobro, titularDeDatos } =
  await import("../src/lib/datos-cobro");
const { guardarMetodoPago, borrarMetodoPago } = await import("../src/server/services/metodos-pago");
const { solicitarRetirada } = await import("../src/server/services/retirada");
const { buscarIbanLigado } = await import("../src/server/services/iban-panel");
const { rotarPagosSecret, quedanConAnterior } =
  await import("../src/server/services/rotacion-pagos");
const { applyWallet } = await import("../src/server/services/ledger");
const { DEFAULT_CURRENCY } = await import("../src/config/constants");

const K1 = falso("prs-clave-uno");
const K2 = falso("prs-clave-dos");
const KH2 = falso("prs-huella-dos");

const BASE = {
  AUTH_SECRET: falso("auth-rotacion-pagos"),
  APP_URL: "https://x.test",
  DIDIT_API_KEY: falso("didit-api-rotacion"),
  DIDIT_WORKFLOW_ID: "workflow-de-prueba",
  DIDIT_WEBHOOK_SECRET: falso("didit-webhook-rotacion"),
  DIDIT_ENTORNO: "live",
  DIDIT_APP_ID: "app-de-prueba",
};
/** Como producción hoy: una sola clave, y la huella sale de ella. */
const ANTES = { ...BASE, PAGOS_SECRET: K1 };
/** Rotando: la nueva para cifrar, la vieja para leer, y la huella FIJADA con la vieja. */
const ROTANDO = { ...BASE, PAGOS_SECRET: K2, PAGOS_SECRET_ANTERIOR: K1, PAGOS_HUELLA_SECRET: K1 };
/** Rotación terminada: sin la anterior. La huella sigue con la vieja (no se rota con PAGOS_SECRET). */
const DESPUES = { ...BASE, PAGOS_SECRET: K2, PAGOS_HUELLA_SECRET: K1 };

/** DATOS MARCADOS: si aparecen en un log, el log lleva datos. */
const IBAN_MARTA = "DE89370400440532013000";
const IBAN_MARTA_2 = "FR1420041010050500013M02606";
const IBAN_HUERFANO = "ES9121000418450200051332";
const IBAN_NUEVO = "NL91ABNA0417164300";
const MARCAS = [IBAN_MARTA, IBAN_MARTA_2, IBAN_HUERFANO, "Marcelina", "Rizomática", "Pedrusco"];
const banco = (iban: string, titular: string): DestinoRetirada => ({
  metodo: "BANK",
  iban,
  titular,
});
const TITULAR_MARTA = "Marcelina Rizomática";

let prisma: PrismaClient;
let marta: string;
let pedro: string;
let metodos: string[];

let wiseFalso: WiseFalso;
beforeAll(async () => {
  wiseFalso = await levantarWiseFalso();
  const { crearClienteWise } = await vi.importActual<typeof import("../src/server/services/wise")>(
    "../src/server/services/wise",
  );
  WISE.cliente = crearClienteWise({ base: wiseFalso.base });
});
afterAll(() => wiseFalso.cerrar());

beforeAll(() => {
  prisma = createTestPrisma();
  H.prisma = prisma;
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  H.env = ANTES;
  marta = await crearUsuario(prisma, { username: "marta" });
  pedro = await crearUsuario(prisma, { username: "pedro" });
  await aprobar(marta, { nombre: "Marcelina", apellidos: "Rizomática" });
  await aprobar(pedro, { nombre: "Pedrusco", apellidos: "López" });
  metodos = [
    await metodo(marta, banco(IBAN_MARTA, TITULAR_MARTA)),
    await metodo(marta, banco(IBAN_MARTA_2, TITULAR_MARTA)),
  ];
  // El HUÉRFANO: Pedro guarda el IBAN y borra el método. La fila de IbanHuella se queda.
  const dePedro = await metodo(pedro, banco(IBAN_HUERFANO, "Pedrusco López"));
  await borrarMetodoPago(prisma, { userId: pedro, metodoId: dePedro });
  // Una retirada en curso de Marta: su copia de los datos, también con K1.
  await conSaldo(marta, 20_000);
  const w = await solicitarRetirada(prisma, {
    userId: marta,
    importeCents: 6_000,
    metodoPagoId: metodos[0]!,
    clave: randomUUID(),
  });
  if (!w.ok) throw new Error("la fixture: la retirada no entró");
  H.user.userId = marta;
});

async function aprobar(userId: string, nombre: { nombre: string; apellidos: string }) {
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
}

async function metodo(userId: string, destino: DestinoRetirada): Promise<string> {
  const r = await guardarMetodoPago(prisma, { userId, cuenta: cuentaDeIban(destino) });
  if (!r.ok) throw new Error(`la fixture: el método no entró (${r.rechazo})`);
  return r.id;
}

async function conSaldo(userId: string, cents: number) {
  await applyWallet(prisma, {
    userId,
    amountCents: cents,
    currency: DEFAULT_CURRENCY,
    entryType: "CREDIT",
    idempotencyKey: `semilla:${userId}:${cents}:${randomUUID()}`,
  });
}

/** Lo cifrado de las tres tablas del censo y las huellas, tal cual están en la base. */
async function foto() {
  const [pm, w, u, ih] = await Promise.all([
    prisma.paymentMethod.findMany({
      orderBy: { id: "asc" },
      select: { id: true, datosPago: true, ibanHuella: true },
    }),
    prisma.withdrawal.findMany({
      orderBy: { id: "asc" },
      select: { id: true, datosPago: true, updatedAt: true },
    }),
    prisma.user.findMany({
      orderBy: { id: "asc" },
      select: { id: true, nombreVerificadoCifrado: true },
    }),
    prisma.ibanHuella.findMany({ orderBy: { huella: "asc" } }),
  ]);
  return { pm, w, u, ih };
}

/** ¿Lo abre todo la clave actual del `env` de ahora? Lanza si algo no. */
async function todoLegible() {
  const f = await foto();
  for (const x of [...f.pm, ...f.w]) if (x.datosPago) JSON.parse(descifrarDatoDePago(x.datosPago));
  for (const x of f.u)
    if (x.nombreVerificadoCifrado) descifrarNombreVerificado(x.nombreVerificadoCifrado);
  return f;
}

const altaPorRuta = async (destino: DestinoRetirada) => {
  const r = await crearMetodo(
    new Request("http://test/api/metodos-pago", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(cuerpoDeIban(destino)),
    }),
    undefined,
  );
  return { status: r.status, code: ((await r.json()) as { error?: { code: string } }).error?.code };
};

const lineas: string[] = [];
const rotar = (modo: "REAL" | "SIMULAR" | "COMPROBAR", extra: { lote?: number } = {}) =>
  rotarPagosSecret(prisma, { modo, log: (l) => lineas.push(l), ...extra });

describe("1 · durante la rotación (PAGOS_SECRET=K2, ANTERIOR=K1, HUELLA=K1)", () => {
  it("la app lee el IBAN, el titular y el nombre verificado de lo cifrado con K1", async () => {
    const antes = descifradosConAnterior();
    H.env = ROTANDO;
    const m = await prisma.paymentMethod.findUniqueOrThrow({ where: { id: metodos[0]! } });
    const datos = leerDatosCobro(descifrarDatoDePago(m.datosPago));
    expect(datos && [identificadorDeCuenta(datos), titularDeDatos(datos)]).toEqual([
      IBAN_MARTA,
      TITULAR_MARTA,
    ]);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: marta } });
    expect(compararTitular(u.nombreVerificadoCifrado, TITULAR_MARTA)).toBe("COINCIDE");
    // El panel: encuentra el IBAN de Marta y su cobro en curso (descifra la copia de la retirada).
    expect(await buscarIbanLigado(prisma, IBAN_MARTA)).toMatchObject({
      cuenta: { id: marta },
      retiradasEnCurso: 1,
    });
    // Se contó, y solo se contó.
    expect(descifradosConAnterior()).toBeGreaterThan(antes);
  });

  it("el IBAN HUÉRFANO de Pedro sigue dando 409 a Marta (la ruta de verdad)", async () => {
    H.env = ROTANDO;
    expect(await altaPorRuta(banco(IBAN_HUERFANO, TITULAR_MARTA))).toEqual({
      status: 409,
      code: "IBAN_EN_OTRA_CUENTA",
    });
  });

  it("las huellas son LAS MISMAS: la huella no se rota con PAGOS_SECRET", async () => {
    const h = huellasIban(IBAN_HUERFANO);
    H.env = ROTANDO;
    expect(huellasIban(IBAN_HUERFANO)).toEqual(h);
  });

  it("una retirada con un método cifrado con K1 sigue funcionando, y lo nuevo se cifra con K2", async () => {
    H.env = ROTANDO;
    await conSaldo(marta, 10_000);
    const w = await solicitarRetirada(prisma, {
      userId: marta,
      importeCents: 6_000,
      metodoPagoId: metodos[1]!,
      clave: randomUUID(),
    });
    expect(w.ok).toBe(true);
    const nuevo = await metodo(marta, banco(IBAN_NUEVO, TITULAR_MARTA));
    H.env = { ...BASE, PAGOS_SECRET: K2 };
    const m = await prisma.paymentMethod.findUniqueOrThrow({ where: { id: nuevo } });
    const datos = leerDatosCobro(descifrarDatoDePago(m.datosPago));
    expect(datos && identificadorDeCuenta(datos)).toBe(IBAN_NUEVO);
  });
});

describe("2 · el script", () => {
  it("SIMULAR cuenta y no escribe nada", async () => {
    H.env = ROTANDO;
    const antes = await foto();
    const r = await rotar("SIMULAR");
    expect(r.PaymentMethod).toMatchObject({ revisadas: 2, conAnterior: 2, ilegibles: 0 });
    expect(r.Withdrawal).toMatchObject({ revisadas: 1, conAnterior: 1 });
    expect(r.User).toMatchObject({ revisadas: 2, conAnterior: 2 });
    expect(await foto()).toEqual(antes);
    expect(await prisma.auditLog.count({ where: { action: "PAGOS_SECRET_ROTADO" } })).toBe(0);
  });

  it("REAL: todo legible SOLO con K2, huellas intactas, un AuditLog; COMPROBAR → 0; y sin ANTERIOR todo funciona", async () => {
    H.env = ROTANDO;
    const antes = await foto();
    const r = await rotar("REAL");
    expect(quedanConAnterior(r)).toBe(5);
    const audit = await prisma.auditLog.findMany({ where: { action: "PAGOS_SECRET_ROTADO" } });
    expect(audit).toHaveLength(1);
    expect(audit[0]!.metadata).toMatchObject({ PaymentMethod: { conAnterior: 2 } });

    expect(quedanConAnterior(await rotar("COMPROBAR"))).toBe(0);

    // SIN la anterior: todo se abre con K2, y nada se abre con K1.
    H.env = DESPUES;
    const despues = await todoLegible();
    H.env = ANTES;
    for (const x of despues.pm) expect(() => descifrarDatoDePago(x.datosPago)).toThrow();
    H.env = DESPUES;

    // Las huellas, los ids y el `updatedAt` de la retirada no se han movido.
    expect(despues.ih).toEqual(antes.ih);
    expect(despues.pm.map((x) => x.ibanHuella)).toEqual(antes.pm.map((x) => x.ibanHuella));
    expect(despues.w.map((x) => x.updatedAt)).toEqual(antes.w.map((x) => x.updatedAt));

    // «Un IBAN, una cuenta» sigue cumpliéndose, y se cobra.
    expect(await altaPorRuta(banco(IBAN_HUERFANO, TITULAR_MARTA))).toEqual({
      status: 409,
      code: "IBAN_EN_OTRA_CUENTA",
    });
    await conSaldo(marta, 10_000);
    const w = await solicitarRetirada(prisma, {
      userId: marta,
      importeCents: 6_000,
      metodoPagoId: metodos[1]!,
      clave: randomUUID(),
    });
    expect(w.ok).toBe(true);
  });

  it("lanzado DOS veces, la segunda no cambia nada", async () => {
    H.env = ROTANDO;
    await rotar("REAL");
    const una = await foto();
    const r = await rotar("REAL");
    expect(quedanConAnterior(r)).toBe(0);
    expect(r.PaymentMethod).toMatchObject({ revisadas: 2, yaRotadas: 2 });
    expect(await foto()).toEqual(una);
  });

  it("interrumpido en el lote 1 de 2 y relanzado, termina igual", async () => {
    H.env = ROTANDO;
    await expect(
      rotarPagosSecret(prisma, {
        modo: "REAL",
        lote: 1,
        log: () => {},
        trasLote: (tabla, n) => {
          if (tabla === "PaymentMethod" && n === 1) throw new Error("corte");
        },
      }),
    ).rejects.toThrow("corte");
    // A medias de verdad: uno con K2, el otro todavía con K1.
    const mitad = await rotar("COMPROBAR");
    expect(mitad.PaymentMethod).toMatchObject({ yaRotadas: 1, conAnterior: 1 });

    await rotar("REAL", { lote: 1 });
    expect(quedanConAnterior(await rotar("COMPROBAR"))).toBe(0);
    H.env = DESPUES;
    await todoLegible();
  });

  it("si la app reescribe una fila entre la lectura y el UPDATE, el script NO la pisa", async () => {
    H.env = ROTANDO;
    const { cifrarDatoDePago } = await import("../src/server/security/cifrado-pagos");
    // La escritura de «la app» (ya con K2), justo antes del primer UPDATE del script.
    const deLaApp = cifrarDatoDePago(JSON.stringify({ iban: IBAN_NUEVO, titular: TITULAR_MARTA }));
    let hecho = false;
    const conCarrera = prisma.$extends({
      query: {
        async $allOperations({ operation, args, query }) {
          if (operation === "$executeRaw" && !hecho) {
            hecho = true;
            await prisma.paymentMethod.update({
              where: { id: metodos[0]! },
              data: { datosPago: deLaApp },
            });
          }
          return query(args);
        },
      },
    }) as PrismaClient;
    const r = await rotarPagosSecret(conCarrera, { modo: "REAL", log: () => {} });
    expect(r.PaymentMethod.cambiadas).toBe(1);
    const m = await prisma.paymentMethod.findUniqueOrThrow({ where: { id: metodos[0]! } });
    expect(m.datosPago).toBe(deLaApp);
  });

  it("PDC: una retirada SIN datos (de una cuenta borrada) no se revisa ni rompe la pasada", async () => {
    const w = await prisma.withdrawal.findFirstOrThrow({ select: { id: true } });
    await prisma.withdrawal.update({ where: { id: w.id }, data: { datosPago: null } });
    H.env = ROTANDO;
    const r = await rotar("REAL");
    expect(r.Withdrawal).toMatchObject({ revisadas: 0, conAnterior: 0, ilegibles: 0 });
    expect(r.PaymentMethod).toMatchObject({ revisadas: 2, conAnterior: 2 });
    expect(quedanConAnterior(await rotar("COMPROBAR"))).toBe(0);
    expect(
      (await prisma.withdrawal.findUniqueOrThrow({ where: { id: w.id } })).datosPago,
    ).toBeNull();
  });

  it("un dato ILEGIBLE se cuenta por su id, no para a los demás, y no cuenta como pendiente", async () => {
    await prisma.paymentMethod.update({
      where: { id: metodos[1]! },
      data: { datosPago: "v1:AAAA:BBBB:CCCC" },
    });
    H.env = ROTANDO;
    lineas.length = 0;
    const r = await rotar("REAL");
    expect(r.PaymentMethod).toMatchObject({ revisadas: 2, conAnterior: 1, ilegibles: 1 });
    expect(r.Withdrawal.conAnterior).toBe(1);
    expect(lineas.some((l) => l.includes(metodos[1]!) && l.includes("ilegible"))).toBe(true);
    expect(quedanConAnterior(await rotar("COMPROBAR"))).toBe(0);
  });
});

describe("3 · el log no lleva datos", () => {
  it("en ningún modo sale un IBAN, un titular o un nombre (datos marcados), ni por consola", async () => {
    const consola: string[] = [];
    const espias = (["log", "warn", "error", "info"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => {
        consola.push(a.map(String).join(" "));
      }),
    );
    try {
      // Con uno ilegible, que es el que más tienta a escribir lo que había.
      await prisma.paymentMethod.update({
        where: { id: metodos[1]! },
        data: { datosPago: `v1:${IBAN_MARTA_2}:x:y` },
      });
      H.env = ROTANDO;
      lineas.length = 0;
      await rotar("SIMULAR");
      await rotar("REAL");
      await rotar("COMPROBAR");
      const todo = [...lineas, ...consola].join("\n");
      expect(lineas.length).toBeGreaterThan(0);
      for (const marca of MARCAS) expect(todo).not.toContain(marca);
      // Ni un trozo de lo cifrado (los de verdad: el ilegible de este test tiene trozos de una letra).
      for (const x of (await foto()).pm) {
        for (const trozo of x.datosPago.split(":").filter((t) => t.length >= 16)) {
          expect(todo).not.toContain(trozo);
        }
      }
    } finally {
      for (const e of espias) e.mockRestore();
    }
  });
});

describe("4 · cambiar la CLAVE DE LA HUELLA (solo si se filtra)", () => {
  const CON_LISTA = {
    ...BASE,
    PAGOS_SECRET: K1,
    PAGOS_HUELLA_SECRET: KH2,
    // La de antes: la huella salía de PAGOS_SECRET (K1).
    PAGOS_HUELLA_SECRETS_ANTERIORES: [K1],
  };

  it("con la vieja en la lista, el huérfano sigue dando 409", async () => {
    H.env = CON_LISTA;
    expect(await altaPorRuta(banco(IBAN_HUERFANO, TITULAR_MARTA))).toEqual({
      status: 409,
      code: "IBAN_EN_OTRA_CUENTA",
    });
    // Y el panel lo encuentra, ligado a Pedro.
    expect(await buscarIbanLigado(prisma, IBAN_HUERFANO)).toMatchObject({ cuenta: { id: pedro } });
  });

  it("CONTROL: sin la vieja en la lista, el huérfano se cuela (es la lista lo que protege)", async () => {
    H.env = { ...CON_LISTA, PAGOS_HUELLA_SECRETS_ANTERIORES: [] };
    expect((await altaPorRuta(banco(IBAN_HUERFANO, TITULAR_MARTA))).status).toBe(200);
  });

  it("un IBAN ya ligado con la vieja no se duplica: el método guarda la huella con la que está ligado", async () => {
    H.env = CON_LISTA;
    const filas = await prisma.ibanHuella.count();
    const id = await metodo(marta, banco(IBAN_MARTA, TITULAR_MARTA));
    expect(await prisma.ibanHuella.count()).toBe(filas);
    const [nueva, vieja] = huellasIban(IBAN_MARTA);
    const m = await prisma.paymentMethod.findUniqueOrThrow({ where: { id } });
    expect(m.ibanHuella).toBe(vieja);
    expect(m.ibanHuella).not.toBe(nueva);

    // Uno de verdad nuevo, con la huella de la clave actual.
    const otro = await metodo(marta, banco(IBAN_NUEVO, TITULAR_MARTA));
    const o = await prisma.paymentMethod.findUniqueOrThrow({ where: { id: otro } });
    expect(o.ibanHuella).toBe(huellasIban(IBAN_NUEVO)[0]);
  });
});

describe("5 · la tabla de consultas de guardar un método", () => {
  /** Las consultas de UNA alta de un IBAN nuevo, contadas a nivel de cliente (también las crudas). */
  async function consultasDeUnAlta(env: Record<string, unknown>, iban: string): Promise<number> {
    let n = 0;
    const contado = prisma.$extends({
      query: {
        async $allOperations({ args, query }) {
          n += 1;
          return query(args);
        },
      },
    }) as PrismaClient;
    H.env = env;
    const r = await guardarMetodoPago(contado, {
      userId: pedro,
      cuenta: cuentaDeIban(banco(iban, "Pedrusco López")),
    });
    if (!r.ok) throw new Error(`no entró (${r.rechazo})`);
    return n;
  }

  it("sin claves retiradas, las mismas que antes; con ellas, como mucho una más", async () => {
    const normal = await consultasDeUnAlta(ANTES, IBAN_NUEVO);
    expect(await consultasDeUnAlta(ROTANDO, "GB29NWBK60161331926819")).toBe(normal);
    const conLista = await consultasDeUnAlta(
      {
        ...BASE,
        PAGOS_SECRET: K1,
        PAGOS_HUELLA_SECRET: KH2,
        PAGOS_HUELLA_SECRETS_ANTERIORES: [K1],
      },
      "IT60X0542811101000000123456",
    );
    expect(conLista - normal).toBeLessThanOrEqual(1);
  });
});

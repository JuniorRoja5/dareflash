/**
 * LA CUENTA DE COBRO CONTRA WISE, POR LAS RUTAS DE VERDAD (PCI, paso 2).
 *
 * El formulario del monedero pide los campos que Wise exige para el banco de cada país, pero el que
 * DECIDE es el servidor: la ruta vuelve a pedir los requisitos (al Wise falso, con respuestas reales
 * guardadas) y valida antes de guardar. Lo que se fija aquí:
 *
 *  - WISE CAÍDO → 503 con su frase, y NADA guardado: sin requisitos no hay contra qué validar, y no se
 *    acepta un formulario sin validarlo.
 *  - Un campo obligatorio que falta, uno que no cumple la regex de Wise, un IBAN sin forma de IBAN (la
 *    regex de Wise es más floja que la de antes), una dirección incompleta, el estado de EE. UU. que
 *    solo aparece al refrescar, y una moneda que ese país no recibe: rechazo, y nada guardado.
 *  - Se guarda SOLO lo que Wise pide: una clave de más se cae, y el tipo de destinatario es siempre
 *    particular aunque el navegador diga otra cosa.
 *  - El refresco de requisitos tiene tope por persona (cada uno puede ser una llamada a Wise).
 *
 * Para romperlo: quitar el `prepararCuenta` de la ruta (rojo: entra todo), cachear el fallo de Wise
 * o tragarse `WiseNoDisponible` (rojo: 503), quitar `tieneFormaDeIban` de `validarCuenta` (rojo: el
 * IBAN sin dígitos de control), o validar sin refrescar en `requisitosDelTipo` (rojo: el ZIP de EE. UU.).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";

import { cuerpoDeIban } from "./helpers/cuentas";
import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { congelarReloj, soltarReloj } from "./helpers/reloj";
import { levantarWiseFalso, type WiseFalso } from "./helpers/wise-falso";

// La puerta de identidad APAGADA: esto prueba la validación de la cuenta, no la identidad.
vi.mock("@/config/constants", async (original) => ({
  ...(await original<typeof import("@/config/constants")>()),
  VERIFICACION_IDENTIDAD_EXIGIDA: false,
}));

const H = vi.hoisted(() => ({
  prisma: null as unknown as PrismaClient,
  user: {
    userId: "",
    sessionId: "s1",
    role: "USER" as const,
    emailVerified: new Date() as Date | null,
  },
  cliente: null as import("../src/server/services/wise").ClienteWise | null,
}));

vi.mock("@/server/db/client", () => ({
  get prisma() {
    return H.prisma;
  },
}));
vi.mock("@/config/env", async () => {
  const { falso: f } = await import("./helpers/valores-falsos");
  return {
    env: {
      PAGOS_SECRET: f("pagos-metodos-pago-wise-de-cuarenta-caracteres-o-mas"),
      AUTH_SECRET: f("auth-metodos-pago-wise"),
    },
  };
});
vi.mock("@/server/auth/mutating-route", () => ({
  mutatingRoute:
    (handler: (req: Request, ctx: unknown, rc: unknown) => Promise<Response>) =>
    (req: Request, rc: unknown) =>
      handler(req, { user: H.user, env: {}, prisma: H.prisma }, rc),
}));
vi.mock("@/server/auth/current-user", () => ({
  getCurrentUser: async () => (H.user.userId ? H.user : null),
}));
vi.mock("@/server/services/wise", async (original) => ({
  ...(await original<typeof import("../src/server/services/wise")>()),
  clienteWise: () => H.cliente!,
}));

const { POST: alta } = await import("../src/app/api/metodos-pago/route");
const { PUT: sustituir } = await import("../src/app/api/metodos-pago/[id]/route");
const { GET: requisitos, POST: refrescar } =
  await import("../src/app/api/metodos-pago/requisitos/route");
const { GET: destinos } = await import("../src/app/api/metodos-pago/destinos/route");
const { crearClienteWise } = await vi.importActual<typeof import("../src/server/services/wise")>(
  "../src/server/services/wise",
);
const { descifrarDatoDePago } = await import("../src/server/security/cifrado-pagos");
const { leerDatosCobro } = await import("../src/lib/datos-cobro");

const IBAN_OK = "ES9121000418450200051332";

let prisma: PrismaClient;
let wise: WiseFalso;

beforeAll(async () => {
  prisma = createTestPrisma();
  H.prisma = prisma;
  wise = await levantarWiseFalso();
});
afterAll(async () => {
  await wise.cerrar();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  H.user.userId = await crearUsuario(prisma, { username: "cobra_wise" });
  wise.modo = "normal";
  // Un cliente NUEVO en cada caso: con la caché de un día, el «caído» respondería de memoria.
  H.cliente = crearClienteWise({ base: wise.base, timeoutMs: 1_000 });
});
afterEach(() => {
  soltarReloj();
});

const json = (url: string, method: string, cuerpo: unknown) =>
  new Request(`http://test${url}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(cuerpo),
  });

type ErrorApi = { error?: { code: string; message: string } };
async function respuesta(res: Response) {
  return { status: res.status, ...((await res.json()) as ErrorApi) };
}

const darDeAlta = (cuerpo: unknown) => alta(json("/api/metodos-pago", "POST", cuerpo), undefined);

/** El cuerpo IBAN de siempre con los `valores` cambiados (`undefined` = quitar la clave). */
function conValores(cambios: Record<string, string | undefined>) {
  const base = cuerpoDeIban({ iban: IBAN_OK, titular: "Marta Ruiz" });
  const valores: Record<string, string> = { ...base.valores };
  for (const [k, v] of Object.entries(cambios)) {
    if (v === undefined) delete valores[k];
    else valores[k] = v;
  }
  return { ...base, valores };
}

/** Una cuenta ACH de EE. UU. (fixtures `requisitos-USD-es` y su refresco con la dirección en EE. UU.). */
function cuerpoAba(direccion: Record<string, string>) {
  return {
    metodo: "BANK",
    pais: "US",
    moneda: "USD",
    tipo: "aba",
    valores: {
      legalType: "PRIVATE",
      abartn: "026009593",
      accountNumber: "12345678",
      accountType: "CHECKING",
      "address.country": "US",
      "address.city": "Austin",
      "address.firstLine": "100 Congress Ave",
      "address.postCode": "78701",
      ...direccion,
    },
    titular: "Marta Ruiz",
  };
}

async function sinNadaGuardado() {
  expect(await prisma.paymentMethod.count(), "se guardó un método").toBe(0);
  expect(await prisma.ibanHuella.count(), "se ligó una huella").toBe(0);
}

describe("el alta valida contra Wise, en el servidor", () => {
  it("control: una cuenta IBAN completa entra, con su país, su moneda y su tipo", async () => {
    const r = await respuesta(
      await darDeAlta(cuerpoDeIban({ iban: IBAN_OK, titular: "Marta Ruiz" })),
    );
    expect(r.status, JSON.stringify(r)).toBe(200);
    const fila = await prisma.paymentMethod.findFirstOrThrow();
    expect([fila.pais, fila.moneda, fila.tipoCuenta, fila.pista]).toEqual([
      "ES",
      "EUR",
      "iban",
      "1332",
    ]);
  });

  it("WISE CAÍDO: 503 con la frase de siempre, y nada guardado", async () => {
    wise.modo = "caido";
    const r = await respuesta(
      await darDeAlta(cuerpoDeIban({ iban: IBAN_OK, titular: "Marta Ruiz" })),
    );
    expect(r).toEqual({
      status: 503,
      error: {
        code: "WISE_NO_DISPONIBLE",
        message:
          "Ahora mismo no podemos cargar el formulario de tu banco. Inténtalo en unos minutos.",
      },
    });
    await sinNadaGuardado();
  });

  it("y al sustituir, igual: el método de antes sigue intacto", async () => {
    await darDeAlta(cuerpoDeIban({ iban: IBAN_OK, titular: "Marta Ruiz" }));
    const viejo = await prisma.paymentMethod.findFirstOrThrow();
    wise.modo = "caido";
    H.cliente = crearClienteWise({ base: wise.base, timeoutMs: 1_000 });
    const res = await sustituir(
      json(
        `/api/metodos-pago/${viejo.id}`,
        "PUT",
        cuerpoDeIban({ iban: "DE89370400440532013000", titular: "Marta Ruiz" }),
      ),
      { params: Promise.resolve({ id: viejo.id }) },
    );
    expect(res.status).toBe(503);
    expect((await prisma.paymentMethod.findMany()).map((m) => m.id)).toEqual([viejo.id]);
  });

  it("un campo obligatorio que falta: rechazo con su etiqueta, nada guardado", async () => {
    const r = await respuesta(await darDeAlta(conValores({ IBAN: undefined })));
    expect(r).toEqual({
      status: 400,
      error: { code: "CUENTA_CAMPOS", message: "Revisa estos datos de tu cuenta: IBAN." },
    });
    await sinNadaGuardado();
  });

  it("un valor que no cumple la regex de Wise: rechazo", async () => {
    const r = await respuesta(
      await darDeAlta(conValores({ IBAN: "ES91-2100-0418-4502-0005-1332" })),
    );
    expect([r.status, r.error?.code]).toEqual([400, "CUENTA_CAMPOS"]);
    await sinNadaGuardado();
  });

  it("un IBAN que pasa la regex de Wise pero no tiene forma de IBAN (sin dígitos de control)", async () => {
    // `^[a-zA-Z]{2}[a-zA-Z0-9 ]{12,40}$` lo acepta; antes de la PCI no entraba, y sigue sin entrar.
    const r = await respuesta(await darDeAlta(conValores({ IBAN: "ESAB21000418450200051332" })));
    expect([r.status, r.error?.code]).toEqual([400, "CUENTA_CAMPOS"]);
    await sinNadaGuardado();
  });

  // MOD-97: el navegador ya lo marca, pero quien llama a la API directamente se salta el navegador.
  it.each([
    ["una cifra cambiada", "ES9121000418450200051333"],
    ["dos cifras traspuestas", "ES9121000418450200053132"],
    ["una cifra de menos", "ES912100041845020005133"],
  ])("un IBAN con %s: rechazo en el servidor con su frase, nada guardado", async (_, iban) => {
    const r = await respuesta(await darDeAlta(conValores({ IBAN: iban })));
    expect(r).toEqual({
      status: 400,
      error: { code: "CUENTA_CAMPOS", message: "Revisa tu IBAN: falta o sobra algún número." },
    });
    await sinNadaGuardado();
  });

  it("SIN DIRECCIÓN: la ciudad y la calle faltan → rechazo que las nombra", async () => {
    const r = await respuesta(
      await darDeAlta(conValores({ "address.city": undefined, "address.firstLine": undefined })),
    );
    expect(r.status).toBe(400);
    expect(r.error?.code).toBe("CUENTA_CAMPOS");
    expect(r.error?.message).toContain("Ciudad");
    expect(r.error?.message).toContain("Dirección del destinatario");
    await sinNadaGuardado();
  });

  it("EE. UU.: el estado solo aparece al refrescar con la dirección allí, y sin él no entra", async () => {
    const sinEstado = await respuesta(await darDeAlta(cuerpoAba({})));
    expect([sinEstado.status, sinEstado.error?.code]).toEqual([400, "CUENTA_CAMPOS"]);
    expect(sinEstado.error?.message).toContain("Estado");
    await sinNadaGuardado();

    const conEstado = await respuesta(await darDeAlta(cuerpoAba({ "address.state": "TX" })));
    expect(conEstado.status, JSON.stringify(conEstado)).toBe(200);
  });

  it("EE. UU.: el código postal sigue la regla del refresco (ZIP), no la de la primera respuesta", async () => {
    // Sin refrescar, Wise pide `^.{1,32}$`; con la dirección en EE. UU., `^\d{5}(-\d{4})?$`. Es lo único
    // que trae SOLO el refresco (el estado lo exige también nuestra regla de dirección), así que es el
    // caso que prueba que el servidor valida contra los requisitos refrescados.
    const r = await respuesta(
      await darDeAlta(cuerpoAba({ "address.state": "TX", "address.postCode": "Austin TX" })),
    );
    expect([r.status, r.error?.code]).toEqual([400, "CUENTA_CAMPOS"]);
    expect(r.error?.message).toContain("Código postal (ZIP)");
    await sinNadaGuardado();
  });

  it("una moneda que un banco de ese país no recibe: rechazo", async () => {
    const r = await respuesta(
      await darDeAlta({ ...cuerpoDeIban({ iban: IBAN_OK, titular: "Marta Ruiz" }), moneda: "MXN" }),
    );
    expect([r.status, r.error?.code]).toEqual([400, "CUENTA_MONEDA_NO_DISPONIBLE"]);
    await sinNadaGuardado();
  });

  it("un país sin ninguna moneda en Wise (Venezuela) sale en la lista, pero no se guarda", async () => {
    const r = await respuesta(
      await darDeAlta({ ...cuerpoDeIban({ iban: IBAN_OK, titular: "Marta Ruiz" }), pais: "VE" }),
    );
    expect(r.status).toBe(400);
    expect(r.error?.code).toMatch(/^CUENTA_(PAIS_NO_VALIDO|MONEDA_NO_DISPONIBLE)$/);
    await sinNadaGuardado();
  });

  it("se guarda SOLO lo que pide Wise, y siempre como particular", async () => {
    const r = await respuesta(
      await darDeAlta(conValores({ legalType: "BUSINESS", colado: "algo que Wise no pide" })),
    );
    expect(r.status, JSON.stringify(r)).toBe(200);
    const fila = await prisma.paymentMethod.findFirstOrThrow();
    const texto = descifrarDatoDePago(fila.datosPago);
    expect(texto).not.toContain("colado");
    expect(texto).not.toContain("BUSINESS");
    const datos = leerDatosCobro(texto);
    expect(datos?.v === 2 && datos.campos.map((c) => c.clave)).toEqual(["IBAN"]);
  });
});

describe("las rutas del formulario", () => {
  it("los destinos: con sesión, y 503 si Wise no responde", async () => {
    const ok = await destinos(new Request("http://test/api/metodos-pago/destinos"));
    expect(ok.status).toBe(200);
    const { paises } = (await ok.json()) as {
      paises: { codigo: string; monedas: { codigo: string }[] }[];
    };
    expect(paises.find((p) => p.codigo === "MX")?.monedas.map((m) => m.codigo)).toContain("MXN");
    // Un país sin ninguna moneda en Wise SALE, con la lista vacía: el formulario dice por qué no se
    // puede (antes se quitaba y la persona no encontraba su país). Y guardarlo sigue sin poderse.
    expect(paises.find((p) => p.codigo === "VE")).toMatchObject({ monedas: [] });

    H.cliente = crearClienteWise({ base: wise.base, timeoutMs: 1_000 });
    wise.modo = "caido";
    const caido = await destinos(new Request("http://test/api/metodos-pago/destinos"));
    expect(caido.status).toBe(503);

    H.user.userId = "";
    const anon = await respuesta(
      await destinos(new Request("http://test/api/metodos-pago/destinos")),
    );
    expect(anon.status).toBe(401);
  });

  it("los requisitos de una moneda: solo los tipos para un particular", async () => {
    const res = await requisitos(new Request("http://test/api/metodos-pago/requisitos?moneda=EUR"));
    expect(res.status).toBe(200);
    const { tipos } = (await res.json()) as { tipos: { tipo: string }[] };
    expect(tipos.map((t) => t.tipo)).toEqual(["iban", "swift_code"]);
  });

  it("ni destinos ni requisitos se guardan en el navegador: el idioma va en la cookie, no en la URL", async () => {
    // Con `max-age`, cambiar a inglés seguía enseñando los países en castellano una hora (capturas
    // de la PCI): la URL es la misma en los dos idiomas. La caché de Wise vive en el servidor.
    const d = await destinos(new Request("http://test/api/metodos-pago/destinos"));
    const r = await requisitos(new Request("http://test/api/metodos-pago/requisitos?moneda=EUR"));
    for (const res of [d, r]) {
      expect(res.status).toBe(200);
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    }
  });

  it("el refresco tiene tope por persona: el de más es 429", async () => {
    congelarReloj();
    const cuerpo = { moneda: "USD", tipo: "aba", valores: { "address.country": "US" } };
    for (let i = 0; i < 60; i++) {
      const r = await refrescar(json("/api/metodos-pago/requisitos", "POST", cuerpo), undefined);
      expect(r.status, `el refresco ${i + 1}`).toBe(200);
    }
    const deMas = await respuesta(
      await refrescar(json("/api/metodos-pago/requisitos", "POST", cuerpo), undefined),
    );
    expect([deMas.status, deMas.error?.code]).toEqual([429, "RATE_LIMITED"]);
  });
});

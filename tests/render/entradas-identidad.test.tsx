/**
 * LAS ENTRADAS FIJAS DE LA VERIFICACIÓN (PV3b · E) — render real de Editar perfil y del monedero.
 *
 *  - Con la puerta APAGADA ninguna de las dos pinta nada de verificación.
 *  - Encendida, Editar perfil dice «Verificada» (check, sin verde y sin botón), «Sin verificar» con el
 *    botón SECUNDARIO a /verificacion?siguiente=/perfil/editar, o la frase de menor sin botón.
 *  - El monedero, con el cobro cerrado (SIN_VERIFICAR o MENOR), NO pinta ni el IBAN ni pedir el cobro:
 *    solo el aviso (con botón si se arregla verificándose; sin él si es menor) y lo que ya había.
 *  - La regla es la de la puerta: aprobada en sandbox con Didit en live = «sin verificar».
 *  - Cero consultas nuevas: cada página hace UNA lectura de `User`, y es la que ya hacía.
 *
 * Para romperlo: pintar el apartado o el aviso sin mirar la puerta (rojo «apagada»); poner el botón en
 * `principal` (rojo «sin verde»); comparar solo `identidadAprobadaId` sin el entorno (rojo «sandbox»).
 */
import { rellenarSoporte } from "@/lib/soporte";
import { EMAIL_SOPORTE_PRUEBA } from "../helpers/soporte-prueba";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ConfigIdentidad } from "@/lib/identidad-verificada";

import { resolverServidor } from "../helpers/render-servidor";

const H = vi.hoisted(() => ({
  config: { exigida: false, disponible: false, entorno: null } as {
    exigida: boolean;
    disponible: boolean;
    entorno: "live" | "sandbox" | null;
  },
  identidad: {
    identidadAprobadaId: null as string | null,
    identidadAprobadaEntorno: null as string | null,
    identidadMenorEn: null as Date | null,
    identidadDuplicadaEn: null as Date | null,
  },
  lecturasPerfil: [] as unknown[],
  lecturasMonedero: [] as unknown[],
  saldo: 0,
  /** PRC: la persona tiene un descuadre de saldo abierto. */
  descuadre: false,
  metodos: [] as import("../../src/server/services/metodos-pago").MetodoPagoPropio[],
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/perfil/editar",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/server/auth/solo-participante", () => ({ apartarCuentaEmpresa: async () => {} }));
vi.mock("@/server/auth/current-user", () => ({ getCurrentUser: async () => ({ userId: "u1" }) }));
vi.mock("@/server/auth/rbac", () => ({
  requireVerifiedUser: async () => ({ userId: "u1" }),
  AuthError: class extends Error {},
}));
vi.mock("@/server/identidad-verificada", () => ({ configIdentidad: () => H.config }));
vi.mock("@/server/db/client", () => ({
  prisma: {
    user: {
      findUnique: async (args: unknown) => {
        H.lecturasPerfil.push(args);
        return {
          email: "ana@x.test",
          emailPendiente: null,
          displayName: "Ana",
          username: "ana",
          image: null,
          bio: "",
          website: "",
          instagram: "",
          youtube: "",
          pointsBalance: 0,
          ...H.identidad,
        };
      },
      findUniqueOrThrow: async (args: unknown) => {
        H.lecturasMonedero.push(args);
        return { walletBalanceCents: H.saldo, ...H.identidad };
      },
    },
    withdrawal: { groupBy: async () => [] },
    // PRC: un descuadre abierto, cuando el caso lo pide.
    descuadreSaldo: { findFirst: async () => (H.descuadre ? { id: "d1" } : null) },
  },
}));
vi.mock("@/server/services/retirada", () => ({
  misMovimientosMonedero: async () => ({ items: [], nextCursor: null }),
  misRetiradas: async () => ({ items: [], nextCursor: null }),
}));
vi.mock("@/server/services/metodos-pago", () => ({ misMetodosPago: async () => H.metodos }));
vi.mock("@/server/formato-peticion", async (original) => ({
  ...(await original<typeof import("../../src/server/formato-peticion")>()),
  idiomaDeLaPeticion: async () => "es",
  zonaDeLaPeticion: async () => "Europe/Madrid",
}));

import EditarPerfilPage from "@/app/(app)/(shell)/perfil/editar/page";
import WalletPage from "@/app/(app)/(shell)/wallet/page";
import { es } from "@/textos/es";

afterEach(cleanup);

const APAGADA: ConfigIdentidad = { exigida: false, disponible: false, entorno: null };
const ENCENDIDA_SANDBOX: ConfigIdentidad = { exigida: true, disponible: true, entorno: "sandbox" };
const ENCENDIDA_LIVE: ConfigIdentidad = { exigida: true, disponible: true, entorno: "live" };
const SIN_NADA = {
  identidadAprobadaId: null,
  identidadAprobadaEntorno: null,
  identidadMenorEn: null,
  identidadDuplicadaEn: null,
};
const APROBADA_SANDBOX = {
  ...SIN_NADA,
  identidadAprobadaId: "v1",
  identidadAprobadaEntorno: "sandbox",
};
const MENOR = { ...SIN_NADA, identidadMenorEn: new Date("2026-12-01T00:00:00Z") };
/** PDC: aprobada, pero su documento ya estaba en otra cuenta viva. */
const DUPLICADA = { ...SIN_NADA, identidadDuplicadaEn: new Date("2026-12-16T00:00:00Z") };

beforeEach(() => {
  H.descuadre = false;
  H.config = APAGADA;
  H.identidad = SIN_NADA;
  H.lecturasPerfil = [];
  H.lecturasMonedero = [];
  H.saldo = 0;
  H.metodos = [];
});

/** Con saldo de sobra y un método guardado: el caso en que, sin puerta, se puede pedir el cobro. */
function conSaldoYMetodo() {
  H.saldo = 10_000;
  H.metodos = [
    {
      id: "m1",
      metodo: "BANK",
      pista: "4321",
      createdAt: new Date("2026-11-01"),
      comprobacion: "COMPROBADO",
      pais: "ES",
      moneda: "EUR",
      tipoCuenta: "iban",
      completo: true,
    },
  ];
}

const perfil = async () =>
  render(<>{await resolverServidor(await EditarPerfilPage())}</>).container;
const monedero = async () =>
  render(<>{await resolverServidor(await WalletPage({ searchParams: Promise.resolve({}) }))}</>)
    .container;

const apartado = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-estado-identidad]");
const avisoPrevio = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-aviso-previo-cobro]");
/** Lo que lleva a escribir un IBAN o a pedir el cobro. */
/** El formulario de la cuenta (PCI): su caja, que se pinta antes de que lleguen los países de Wise. */
const inputIban = (c: HTMLElement) =>
  c.querySelector(`[role="group"][aria-label="${es.cobros.formAria_anadir}"]`);
const botonAnadir = (c: HTMLElement) =>
  [...c.querySelectorAll("button")].find((b) => b.textContent === es.cobros.anadir);
const botonReemplazar = (c: HTMLElement) =>
  [...c.querySelectorAll("button")].find((b) => b.textContent === es.cobros.reemplazar);
const formPedirCobro = (c: HTMLElement) =>
  c.querySelector(`form[aria-label="${es.cobros.pedirTitulo}"]`);
const enlaceVerificar = (c: HTMLElement) =>
  [...c.querySelectorAll("a")].find((a) => a.textContent === es.verificacion.verificarMiIdentidad);

/** La frase como se LEE: con la dirección de soporte (enlace) donde va `{soporte}` (PBC). */
const conSoporte = (frase: string) => rellenarSoporte(frase, EMAIL_SOPORTE_PRUEBA);
const enlacesQueNoSonSoporte = (e: Element) =>
  [...e.querySelectorAll("a")].filter((x) => !x.getAttribute("href")?.startsWith("mailto:"));

describe("con la puerta apagada no se pinta nada de verificación", () => {
  it("ni en Editar perfil ni en el monedero, ni siquiera sin verificar", async () => {
    const p = await perfil();
    expect(apartado(p)).toBeNull();
    expect(p.textContent).not.toContain(es.verificacion.seccionIdentidad);
    const m = await monedero();
    expect(avisoPrevio(m)).toBeNull();
    expect(m.textContent).not.toContain(es.api.cobroRequiereVerificacion);
  });

  it("el monedero, como siempre: el formulario del IBAN y el de pedir cobro existen", async () => {
    const vacio = await monedero();
    expect(inputIban(vacio)).not.toBeNull();
    cleanup();
    conSaldoYMetodo();
    const lleno = await monedero();
    expect(formPedirCobro(lleno)).not.toBeNull();
    expect(botonAnadir(lleno)).not.toBeUndefined();
    expect(botonReemplazar(lleno)).not.toBeUndefined();
  });
});

describe("Editar perfil, con la puerta encendida", () => {
  it("verificada → «Verificada» con su check, sin botón y sin verde", async () => {
    H.config = ENCENDIDA_SANDBOX;
    H.identidad = APROBADA_SANDBOX;
    const a = apartado(await perfil())!;
    expect(a.dataset["estadoIdentidad"]).toBe("VERIFICADA");
    expect(a.textContent).toContain(es.verificacion.seccionIdentidad);
    expect(a.textContent).toContain(es.verificacion.estadoVerificada);
    expect(a.querySelector("svg")).not.toBeNull();
    expect(a.querySelector("a")).toBeNull();
    expect(a.innerHTML).not.toContain("action");
  });

  it("sin verificar → el texto y el botón SECUNDARIO que vuelve a Editar perfil", async () => {
    H.config = ENCENDIDA_SANDBOX;
    const c = await perfil();
    expect(apartado(c)!.textContent).toContain(es.verificacion.estadoSinVerificar);
    const enlace = enlaceVerificar(c)!;
    expect(enlace.getAttribute("href")).toBe(
      `/verificacion?siguiente=${encodeURIComponent("/perfil/editar")}`,
    );
    // Un verde por pantalla: el de esta es «Guardar».
    expect(enlace.className).not.toContain("bg-action");
  });

  it("menor → la frase del bloqueo, sin botón", async () => {
    H.config = ENCENDIDA_SANDBOX;
    H.identidad = MENOR;
    const a = apartado(await perfil())!;
    expect(a.dataset["estadoIdentidad"]).toBe("MENOR");
    expect(a.textContent).toContain(conSoporte(es.api.identidadNoHabilitada));
    // El único enlace es la dirección de soporte (PBC): ningún botón para verificarse.
    expect(enlacesQueNoSonSoporte(a)).toEqual([]);
    expect(a.querySelector('a[href^="mailto:"]')).not.toBeNull();
  });

  it("PDC: documento en otra cuenta → su frase con soporte, sin botón", async () => {
    H.config = ENCENDIDA_SANDBOX;
    H.identidad = DUPLICADA;
    const a = apartado(await perfil())!;
    expect(a.dataset["estadoIdentidad"]).toBe("DUPLICADA");
    expect(a.textContent).toContain(conSoporte(es.api.documentoEnOtraCuenta));
    expect(enlacesQueNoSonSoporte(a)).toEqual([]);
  });

  it("aprobada en sandbox con Didit en live → «Sin verificar» (la misma regla que la puerta)", async () => {
    H.config = ENCENDIDA_LIVE;
    H.identidad = APROBADA_SANDBOX;
    expect(apartado(await perfil())!.dataset["estadoIdentidad"]).toBe("SIN_VERIFICAR");
  });

  it("sin Didit configurado no hay apartado (no se le pide a nadie lo que no se puede hacer)", async () => {
    H.config = { exigida: true, disponible: false, entorno: null };
    expect(apartado(await perfil())).toBeNull();
  });

  it("cero consultas nuevas: UNA lectura de User, con las columnas de la puerta dentro", async () => {
    H.config = ENCENDIDA_SANDBOX;
    await perfil();
    expect(H.lecturasPerfil).toHaveLength(1);
    expect(H.lecturasPerfil[0]).toMatchObject({
      select: {
        identidadAprobadaId: true,
        identidadAprobadaEntorno: true,
        identidadMenorEn: true,
        identidadDuplicadaEn: true,
      },
    });
  });
});

describe("el monedero, con la puerta encendida", () => {
  it("sin verificar → el aviso previo con la frase de la API y el botón que vuelve al monedero", async () => {
    H.config = ENCENDIDA_SANDBOX;
    const c = await monedero();
    const aviso = avisoPrevio(c)!;
    expect(aviso.textContent).toContain(es.api.cobroRequiereVerificacion);
    const enlace = enlaceVerificar(aviso)!;
    expect(enlace.getAttribute("href")).toBe(
      `/verificacion?siguiente=${encodeURIComponent("/wallet")}`,
    );
    expect(enlace.className).not.toContain("bg-action");
  });

  it("y va ANTES de «Métodos de cobro» (antes de que la persona escriba un IBAN)", async () => {
    H.config = ENCENDIDA_SANDBOX;
    conSaldoYMetodo();
    const c = await monedero();
    const html = c.innerHTML;
    expect(html.indexOf("data-aviso-previo-cobro")).toBeGreaterThan(-1);
    expect(html.indexOf("data-aviso-previo-cobro")).toBeLessThan(html.indexOf('id="donde-cobrar"'));
  });

  it("verificada → sin aviso previo", async () => {
    H.config = ENCENDIDA_SANDBOX;
    H.identidad = APROBADA_SANDBOX;
    expect(avisoPrevio(await monedero())).toBeNull();
  });

  it("sin verificar → NI el input del IBAN, NI «Añadir», NI el formulario de pedir cobro", async () => {
    H.config = ENCENDIDA_SANDBOX;
    // Sin métodos: sin puerta, el formulario del IBAN saldría ya abierto.
    const vacio = await monedero();
    expect(avisoPrevio(vacio)).not.toBeNull();
    expect(inputIban(vacio)).toBeNull();
    expect(botonAnadir(vacio)).toBeUndefined();
    expect(vacio.querySelector("#donde-cobrar")).toBeNull();
    cleanup();
    // Con saldo y método: sin puerta, se podría pedir el cobro.
    conSaldoYMetodo();
    const lleno = await monedero();
    expect(formPedirCobro(lleno)).toBeNull();
    expect(inputIban(lleno)).toBeNull();
    expect(botonAnadir(lleno)).toBeUndefined();
    expect(botonReemplazar(lleno)).toBeUndefined();
  });

  it("sin verificar → los métodos guardados, el historial y los movimientos se siguen viendo", async () => {
    H.config = ENCENDIDA_SANDBOX;
    conSaldoYMetodo();
    const c = await monedero();
    expect(c.querySelector("#donde-cobrar")).not.toBeNull();
    expect(c.textContent).toContain("····4321");
    // Borrar no pasa por la puerta: se queda.
    expect([...c.querySelectorAll("button")].some((b) => b.textContent === es.cobros.borrar)).toBe(
      true,
    );
    expect(c.querySelector("#tus-solicitudes")).not.toBeNull();
  });

  it("menor → la frase del bloqueo SIN botón, y tampoco IBAN ni pedir cobro", async () => {
    H.config = ENCENDIDA_SANDBOX;
    H.identidad = MENOR;
    conSaldoYMetodo();
    const c = await monedero();
    const aviso = avisoPrevio(c)!;
    expect(aviso.dataset["avisoPrevioCobro"]).toBe("MENOR");
    expect(aviso.textContent).toContain(conSoporte(es.api.identidadNoHabilitada));
    // El único enlace es la dirección de soporte (PBC): ningún botón para verificarse.
    expect(enlacesQueNoSonSoporte(aviso)).toEqual([]);
    expect(aviso.querySelector('a[href^="mailto:"]')).not.toBeNull();
    expect(formPedirCobro(c)).toBeNull();
    expect(inputIban(c)).toBeNull();
    expect(botonAnadir(c)).toBeUndefined();
  });

  it("PDC: documento en otra cuenta → su frase SIN botón, y tampoco IBAN ni pedir cobro", async () => {
    H.config = ENCENDIDA_SANDBOX;
    H.identidad = DUPLICADA;
    conSaldoYMetodo();
    const c = await monedero();
    const aviso = avisoPrevio(c)!;
    expect(aviso.dataset["avisoPrevioCobro"]).toBe("DUPLICADA");
    expect(aviso.textContent).toContain(conSoporte(es.api.documentoEnOtraCuenta));
    expect(enlacesQueNoSonSoporte(aviso)).toEqual([]);
    expect(formPedirCobro(c)).toBeNull();
    expect(inputIban(c)).toBeNull();
  });

  it("verificada → el formulario de pedir cobro y el del IBAN existen", async () => {
    H.config = ENCENDIDA_SANDBOX;
    H.identidad = APROBADA_SANDBOX;
    const vacio = await monedero();
    expect(inputIban(vacio)).not.toBeNull();
    cleanup();
    conSaldoYMetodo();
    const lleno = await monedero();
    expect(formPedirCobro(lleno)).not.toBeNull();
    expect(botonAnadir(lleno)).not.toBeUndefined();
    expect(botonReemplazar(lleno)).not.toBeUndefined();
  });

  it("con un descuadre de saldo abierto (PRC) → la frase de la API en el sitio de pedir el cobro", async () => {
    H.config = ENCENDIDA_SANDBOX;
    H.identidad = APROBADA_SANDBOX;
    H.descuadre = true;
    conSaldoYMetodo();
    const c = await monedero();
    expect(formPedirCobro(c)).toBeNull();
    expect(c.querySelector("[data-saldo-en-revision]")?.textContent).toBe(
      "Estamos revisando tu saldo. Te escribiremos en cuanto esté listo.",
    );
    // Lo demás sigue: los métodos se pueden gestionar.
    expect(botonAnadir(c)).not.toBeUndefined();
  });

  it("aprobada en sandbox con Didit en live → el aviso sale (la misma regla que la puerta)", async () => {
    H.config = ENCENDIDA_LIVE;
    H.identidad = APROBADA_SANDBOX;
    expect(avisoPrevio(await monedero())).not.toBeNull();
  });

  it("cero consultas nuevas: UNA lectura de User, con las columnas de la puerta dentro", async () => {
    H.config = ENCENDIDA_SANDBOX;
    await monedero();
    expect(H.lecturasMonedero).toHaveLength(1);
    expect(H.lecturasMonedero[0]).toMatchObject({
      select: {
        walletBalanceCents: true,
        identidadAprobadaId: true,
        identidadAprobadaEntorno: true,
        identidadMenorEn: true,
        identidadDuplicadaEn: true,
      },
    });
  });
});

describe("el titular en el monedero (PV4)", () => {
  const metodo = (id: string, pista: string, comprobacion: "COMPROBADO" | "PENDIENTE") => ({
    id,
    metodo: "BANK",
    pista,
    createdAt: new Date("2026-11-01"),
    comprobacion,
    pais: "ES",
    moneda: "EUR",
    tipoCuenta: "iban",
    completo: true,
  });
  const etiquetas = (c: HTMLElement) => [...c.querySelectorAll("[data-titular-pendiente]")];

  it("solo pendientes → la etiqueta y su explicación, sin pedir cobro y con la frase de por qué", async () => {
    H.config = ENCENDIDA_SANDBOX;
    H.identidad = APROBADA_SANDBOX;
    H.saldo = 10_000;
    H.metodos = [metodo("m1", "4321", "PENDIENTE")];
    const c = await monedero();
    expect(formPedirCobro(c)).toBeNull();
    expect(c.querySelector("[data-solo-pendientes]")?.textContent).toBe(es.cobros.soloPendientes);
    expect(etiquetas(c)).toHaveLength(1);
    expect(etiquetas(c)[0]!.textContent).toContain(es.cobros.titularPendiente);
    expect(etiquetas(c)[0]!.textContent).toContain(es.cobros.titularPendienteExplica);
  });

  it("uno comprobado y uno pendiente → pedir cobro ofrece SOLO el comprobado", async () => {
    H.config = ENCENDIDA_SANDBOX;
    H.identidad = APROBADA_SANDBOX;
    H.saldo = 10_000;
    H.metodos = [metodo("m1", "4321", "COMPROBADO"), metodo("m2", "9876", "PENDIENTE")];
    const c = await monedero();
    const opciones = [...formPedirCobro(c)!.querySelectorAll("option")].map((o) => o.value);
    expect(opciones).toEqual(["m1"]);
    expect(c.querySelector("[data-solo-pendientes]")).toBeNull();
    expect(etiquetas(c)).toHaveLength(1);
  });

  it("comprobado → ni etiqueta ni frase (el monedero de siempre)", async () => {
    H.config = ENCENDIDA_SANDBOX;
    H.identidad = APROBADA_SANDBOX;
    conSaldoYMetodo();
    const c = await monedero();
    expect(formPedirCobro(c)).not.toBeNull();
    expect(etiquetas(c)).toHaveLength(0);
    expect(c.querySelector("[data-solo-pendientes]")).toBeNull();
  });
});

describe("un IBAN de antes de Wise en el monedero (PCI)", () => {
  const antiguo = (id: string, pista: string) => ({
    id,
    metodo: "BANK",
    pista,
    createdAt: new Date("2026-11-01"),
    comprobacion: "COMPROBADO" as const,
    pais: null,
    moneda: null,
    tipoCuenta: null,
    completo: false,
  });
  const avisos = (c: HTMLElement) => [...c.querySelectorAll("[data-metodo-incompleto]")];
  const botonCompletar = (c: HTMLElement) =>
    [...c.querySelectorAll("button")].find((b) => b.textContent === es.cobros.completar);

  it("solo él → su aviso y «Completar», sin pedir cobro y con la frase de por qué", async () => {
    H.config = ENCENDIDA_SANDBOX;
    H.identidad = APROBADA_SANDBOX;
    H.saldo = 10_000;
    H.metodos = [antiguo("m1", "1332")];
    const c = await monedero();
    expect(formPedirCobro(c)).toBeNull();
    expect(c.querySelector("[data-solo-incompletos]")?.textContent).toBe(es.cobros.soloIncompletos);
    expect(avisos(c)).toHaveLength(1);
    expect(avisos(c)[0]!.textContent).toContain(es.cobros.metodoIncompleto);
    expect(avisos(c)[0]!.textContent).toContain(es.cobros.metodoIncompletoExplica);
    expect(botonCompletar(c)).not.toBeUndefined();
    expect(botonReemplazar(c)).toBeUndefined();
  });

  it("«Completar» abre el formulario SOBRE ese método, con sus palabras", async () => {
    H.config = ENCENDIDA_SANDBOX;
    H.identidad = APROBADA_SANDBOX;
    H.metodos = [antiguo("m1", "1332")];
    const c = await monedero();
    await act(async () => {
      fireEvent.click(botonCompletar(c)!);
    });
    const caja = c.querySelector(`[role="group"][aria-label="${es.cobros.formAria_reemplazar}"]`);
    expect(caja?.querySelector("h3")?.textContent).toBe(es.cobros.tituloCompletar);
    expect(caja?.textContent).toContain(es.cobros.completarAviso);
  });

  it("uno completo y uno antiguo → pedir cobro ofrece SOLO el completo, sin la frase", async () => {
    H.config = ENCENDIDA_SANDBOX;
    H.identidad = APROBADA_SANDBOX;
    conSaldoYMetodo();
    H.metodos = [...H.metodos, antiguo("m2", "1332")];
    const c = await monedero();
    const opciones = [...formPedirCobro(c)!.querySelectorAll("option")].map((o) => o.value);
    expect(opciones).toEqual(["m1"]);
    expect(c.querySelector("[data-solo-incompletos]")).toBeNull();
    expect(avisos(c)).toHaveLength(1);
  });
});

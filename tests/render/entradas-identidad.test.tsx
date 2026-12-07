/**
 * LAS ENTRADAS FIJAS DE LA VERIFICACIÓN (PV3b · E) — render real de Editar perfil y del monedero.
 *
 *  - Con la puerta APAGADA ninguna de las dos pinta nada de verificación.
 *  - Encendida, Editar perfil dice «Verificada» (check, sin verde y sin botón), «Sin verificar» con el
 *    botón SECUNDARIO a /verificacion?siguiente=/perfil/editar, o la frase de menor sin botón.
 *  - El monedero avisa ANTES de añadir un IBAN, solo si falta verificarse (SIN_VERIFICAR).
 *  - La regla es la de la puerta: aprobada en sandbox con Didit en live = «sin verificar».
 *  - Cero consultas nuevas: cada página hace UNA lectura de `User`, y es la que ya hacía.
 *
 * Para romperlo: pintar el apartado o el aviso sin mirar la puerta (rojo «apagada»); poner el botón en
 * `principal` (rojo «sin verde»); comparar solo `identidadAprobadaId` sin el entorno (rojo «sandbox»).
 */
import { cleanup, render } from "@testing-library/react";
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
  },
  lecturasPerfil: [] as unknown[],
  lecturasMonedero: [] as unknown[],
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
        return { walletBalanceCents: 0, ...H.identidad };
      },
    },
    withdrawal: { groupBy: async () => [] },
  },
}));
vi.mock("@/server/services/retirada", () => ({
  misMovimientosMonedero: async () => ({ items: [], nextCursor: null }),
  misRetiradas: async () => ({ items: [], nextCursor: null }),
}));
vi.mock("@/server/services/metodos-pago", () => ({ misMetodosPago: async () => [] }));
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
};
const APROBADA_SANDBOX = {
  ...SIN_NADA,
  identidadAprobadaId: "v1",
  identidadAprobadaEntorno: "sandbox",
};
const MENOR = { ...SIN_NADA, identidadMenorEn: new Date("2026-12-01T00:00:00Z") };

beforeEach(() => {
  H.config = APAGADA;
  H.identidad = SIN_NADA;
  H.lecturasPerfil = [];
  H.lecturasMonedero = [];
});

const perfil = async () =>
  render(<>{await resolverServidor(await EditarPerfilPage())}</>).container;
const monedero = async () =>
  render(<>{await resolverServidor(await WalletPage({ searchParams: Promise.resolve({}) }))}</>)
    .container;

const apartado = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-estado-identidad]");
const avisoPrevio = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-aviso-previo-cobro]");
const enlaceVerificar = (c: HTMLElement) =>
  [...c.querySelectorAll("a")].find((a) => a.textContent === es.verificacion.verificarMiIdentidad);

describe("con la puerta apagada no se pinta nada de verificación", () => {
  it("ni en Editar perfil ni en el monedero, ni siquiera sin verificar", async () => {
    const p = await perfil();
    expect(apartado(p)).toBeNull();
    expect(p.textContent).not.toContain(es.verificacion.seccionIdentidad);
    const m = await monedero();
    expect(avisoPrevio(m)).toBeNull();
    expect(m.textContent).not.toContain(es.api.cobroRequiereVerificacion);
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
    expect(a.textContent).toContain(es.api.identidadNoHabilitada);
    expect(a.querySelector("a")).toBeNull();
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
      select: { identidadAprobadaId: true, identidadAprobadaEntorno: true, identidadMenorEn: true },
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
    const c = await monedero();
    const html = c.innerHTML;
    expect(html.indexOf("data-aviso-previo-cobro")).toBeGreaterThan(-1);
    expect(html.indexOf("data-aviso-previo-cobro")).toBeLessThan(html.indexOf('id="donde-cobrar"'));
  });

  it("verificada o menor → sin aviso previo", async () => {
    H.config = ENCENDIDA_SANDBOX;
    H.identidad = APROBADA_SANDBOX;
    expect(avisoPrevio(await monedero())).toBeNull();
    H.identidad = MENOR;
    expect(avisoPrevio(await monedero())).toBeNull();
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
      },
    });
  });
});

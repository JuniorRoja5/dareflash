/**
 * LAS ENTRADAS FIJAS CON LA PUERTA ENCENDIDA DE VERDAD (PV3b · D).
 *
 * `entradas-identidad` dobla `configIdentidad` para recorrer cada caso; este no dobla ni la constante
 * ni la configuración: con `VERIFICACION_IDENTIDAD_EXIGIDA` tal y como sale y Didit en el `env`, Editar
 * perfil pinta «Sin verificar» y el monedero su aviso previo a quien no se ha verificado.
 *
 * Para romperlo: volver a poner la constante en `false` (rojo los dos).
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolverServidor } from "../helpers/render-servidor";

vi.mock("@/config/env", async () => {
  const { falso: f } = await import("../helpers/valores-falsos");
  return {
    env: {
      APP_URL: "https://x.test",
      PAGOS_SECRET: f("pagos-entradas-encendida-de-cuarenta-caracteres"),
      DIDIT_API_KEY: f("didit-api-entradas-encendida"),
      DIDIT_WORKFLOW_ID: "workflow-entradas",
      DIDIT_WEBHOOK_SECRET: f("didit-webhook-entradas-encendida"),
      DIDIT_ENTORNO: "sandbox",
      DIDIT_APP_ID: "app-entradas",
    },
  };
});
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
const SIN_IDENTIDAD = {
  identidadAprobadaId: null,
  identidadAprobadaEntorno: null,
  identidadMenorEn: null,
  identidadDuplicadaEn: null,
};
vi.mock("@/server/db/client", () => ({
  prisma: {
    user: {
      findUnique: async () => ({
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
        ...SIN_IDENTIDAD,
      }),
      findUniqueOrThrow: async () => ({ walletBalanceCents: 0, ...SIN_IDENTIDAD }),
    },
    withdrawal: { groupBy: async () => [] },
    // PRC: sin descuadre abierto (el monedero de siempre).
    descuadreSaldo: { findFirst: async () => null },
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

describe("con la puerta tal y como sale", () => {
  it("Editar perfil pinta «Sin verificar» con su botón", async () => {
    const c = render(<>{await resolverServidor(await EditarPerfilPage())}</>).container;
    const a = c.querySelector<HTMLElement>("[data-estado-identidad]");
    expect(a?.dataset["estadoIdentidad"]).toBe("SIN_VERIFICAR");
    expect(a?.textContent).toContain(es.verificacion.verificarMiIdentidad);
  });

  it("el monedero pinta el aviso previo, y NO el formulario del IBAN", async () => {
    const c = render(
      <>{await resolverServidor(await WalletPage({ searchParams: Promise.resolve({}) }))}</>,
    ).container;
    expect(c.querySelector("[data-aviso-previo-cobro]")?.textContent).toContain(
      es.api.cobroRequiereVerificacion,
    );
    expect(c.querySelector("input#iban")).toBeNull();
  });
});

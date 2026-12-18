/**
 * UNA CUENTA DE PARTICIPANTE EN EL PORTAL DE EMPRESA (PQA-2, punto 8, hallazgo 23) — hooks de verdad.
 *
 * Antes, /empresa mandaba a quien no tiene empresa al alta sin explicar nada y con su sesión de
 * participante abierta (y /empresa/retos le pedía confirmar el correo de un portal que no es suyo).
 * Ahora el LAYOUT del portal, para todo el subárbol:
 *  - dice que la cuenta es de participante y que una empresa se registra con una cuenta aparte;
 *  - no pinta la navegación del portal ni la página de debajo;
 *  - su botón CIERRA LA SESIÓN (POST con CSRF) y solo después abre el alta, en navegación dura;
 *  - con una cuenta de empresa, nada de esto: el portal de siempre.
 * Nunca se convierte una cuenta: no hay ninguna llamada que lo haga, solo el cierre de sesión.
 *
 * Para romperlo: quitar el `if (sesion && !sesion.esCuentaEmpresa)` del layout (rojo: sale la
 * navegación), o volver a `navegarDuro("/")` fijo en `useCerrarSesion` (rojo: no va al alta).
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resolverServidor } from "../helpers/render-servidor";

vi.mock("@/components/textos-provider", async (original) => await original());

const H = vi.hoisted(() => ({
  empresa: false,
  post: vi.fn(),
  duro: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/empresa",
  redirect: (u: string) => {
    throw new Error(`REDIRECT:${u}`);
  },
}));
vi.mock("@/server/auth/current-user", () => ({
  getCurrentUser: async () => ({
    userId: "u1",
    sessionId: "s1",
    role: "USER",
    emailVerified: new Date(),
    esCuentaEmpresa: H.empresa,
  }),
}));
vi.mock("@/lib/cliente-http", async (orig) => ({
  ...(await orig<typeof import("@/lib/cliente-http")>()),
  postJsonCsrf: H.post,
}));
vi.mock("@/lib/navegacion-dura", () => ({ navegarDuro: H.duro }));

import LayoutPortal from "@/app/(app)/(shell)/empresa/layout";
import { TextosProvider } from "@/components/textos-provider";
import { es } from "@/textos/es";
import { ESPACIOS_ARMAZON } from "@/textos/espacios";

const ARMAZON = Object.fromEntries(ESPACIOS_ARMAZON.map((n) => [n, es[n]]));
const t = es.empresaResumen;

async function pintar(): Promise<HTMLElement> {
  const arbol = await LayoutPortal({ children: <p data-pagina="">la página</p> });
  return render(<TextosProvider textos={ARMAZON}>{await resolverServidor(arbol)}</TextosProvider>)
    .container;
}

beforeEach(() => {
  H.post.mockReset().mockResolvedValue({ ok: true, status: 200, code: "", data: {} });
  H.duro.mockReset();
});

describe("/empresa con una cuenta de participante", () => {
  it("lo explica, sin la navegación del portal ni la página", async () => {
    H.empresa = false;
    const c = await pintar();
    expect(c.querySelector("h1")?.textContent).toBe(t.participanteTitulo);
    expect(c.textContent).toContain(t.participanteTexto);
    expect(c.querySelector("[data-pagina]")).toBeNull();
    expect(c.textContent).not.toContain(es.portal.seccion_creditos);
  });

  it("el botón cierra la sesión y DESPUÉS abre el alta de empresa", async () => {
    H.empresa = false;
    await pintar();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: t.participanteBoton }));
    });
    expect(H.post).toHaveBeenCalledWith("/api/auth/logout", {});
    expect(H.duro).toHaveBeenCalledWith("/empezar/empresa");
    expect(H.post.mock.invocationCallOrder[0]!).toBeLessThan(H.duro.mock.invocationCallOrder[0]!);
  });

  it("si el cierre falla, no se va al alta (seguiría con la sesión vieja)", async () => {
    H.empresa = false;
    H.post.mockResolvedValue({ ok: false, status: 500, code: "", data: {} });
    await pintar();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: t.participanteBoton }));
    });
    expect(H.duro).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(es.cuenta.errorSalir);
  });

  it("una cuenta de empresa ve su portal de siempre", async () => {
    H.empresa = true;
    const c = await pintar();
    expect(c.querySelector("[data-pagina]")).not.toBeNull();
    expect(c.querySelector("nav")?.getAttribute("aria-label")).toBe(es.portal.navegacion);
    expect(c.querySelector("[data-cuenta-participante]")).toBeNull();
  });
});

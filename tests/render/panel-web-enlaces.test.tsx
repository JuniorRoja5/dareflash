/**
 * PNV · DEL PANEL A LA WEB Y VUELTA, pintado de verdad (jsdom).
 *
 *  - La cabecera del PANEL lleva «Ir a la web» a "/" (el proxy decide móvil o escritorio y el idioma),
 *    con el nombre accesible que dice que la sesión sigue abierta. Un admin entra directo al panel y,
 *    sin esto, desde allí solo podía «Salir».
 *  - El menú del avatar de la WEB ofrece «Panel de administración» a ADMIN y MODERATOR, y a nadie más.
 *
 * El layout se monta ENTERO (con su guard, Prisma y los pendientes sustituidos): así se ve el enlace en
 * la cabecera que se sirve, no en una pieza suelta que alguien podría dejar de montar.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { PendientesPanel } from "@/lib/pendientes-panel";

import { resolverServidor } from "../helpers/render-servidor";

const H = vi.hoisted(() => ({ rol: "ADMIN" }));

vi.mock("next/navigation", () => ({ usePathname: () => "/panel" }));
vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return { default: (props: Record<string, unknown>) => createElement("a", props) };
});
vi.mock("@/app/panel/panel-guard", () => ({
  protegerPanel: async () => ({ userId: "u-admin", role: H.rol }),
}));
vi.mock("@/server/db/client", () => ({
  prisma: { user: { findUnique: async () => ({ displayName: "Ana", username: "ana" }) } },
}));
const NADA: PendientesPanel = {
  empresas: 0,
  propuestas: 0,
  publicidad: 0,
  verificacionesEnRevision: 0,
  verificacionesIncidencias: 0,
  titularesPorRevisar: 0,
  metodosIlegibles: 0,
};
vi.mock("@/server/services/pendientes-panel", () => ({ pendientesPanel: async () => NADA }));
vi.mock("@/app/(app)/(shell)/usar-cerrar-sesion", () => ({
  useCerrarSesion: () => ({ salir: () => {}, cargando: false, error: null }),
  useFrasesSalir: () => ({ fallo: "", limite: "", ocupado: "" }),
}));

import { MenuCuenta } from "@/app/(app)/(shell)/menu-cuenta";
import PanelLayout from "@/app/panel/layout";

const NOMBRE = "Ir a la web: abre la web principal sin cerrar tu sesión";

describe("PNV · «Ir a la web» en la cabecera del panel", () => {
  it.each(["ADMIN", "MODERATOR"])(
    "con %s: enlace a '/', con su nombre accesible y su title",
    async (rol) => {
      H.rol = rol;
      render(await resolverServidor(await PanelLayout({ children: <p>contenido</p> })));
      const enlace = within(screen.getByRole("banner")).getByRole("link", { name: NOMBRE });
      expect(enlace.getAttribute("href")).toBe("/");
      expect(enlace.getAttribute("title")).toBe(NOMBRE);
      // El texto visible, para quien tiene sitio (escritorio); en móvil queda el icono con el nombre.
      expect(enlace.textContent).toContain("Ir a la web");
    },
  );
});

const USUARIO = { nombre: "Ana", imagen: null, puntos: 10 };

function abrirMenu(props: Parameters<typeof MenuCuenta>[0]) {
  render(<MenuCuenta {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /cuenta/i }));
  return screen.getByRole("menu");
}

describe("PNV · «Panel de administración» en el menú del avatar", () => {
  it.each(["ADMIN", "MODERATOR"])("con %s sale, y lleva a /panel", (rol) => {
    const menu = abrirMenu({ usuario: USUARIO, rol });
    const enlace = within(menu).getByRole("menuitem", { name: "Panel de administración" });
    expect(enlace.getAttribute("href")).toBe("/panel");
  });

  it("con USER no sale", () => {
    const menu = abrirMenu({ usuario: USUARIO, rol: "USER" });
    expect(within(menu).queryByText("Panel de administración")).toBeNull();
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((i) => i.getAttribute("href")),
    ).not.toContain("/panel");
  });

  it("una cuenta de EMPRESA no la ve, tenga el rol que tenga", () => {
    for (const rol of ["USER", "ADMIN"]) {
      const menu = abrirMenu({ usuario: USUARIO, rol, esCuentaEmpresa: true });
      expect(within(menu).queryByText("Panel de administración")).toBeNull();
      cleanup();
    }
  });
});

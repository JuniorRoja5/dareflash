/**
 * LA NAV DEL PANEL ENSEÑA LO QUE EL ROL ALCANZA. No es seguridad —la aplica `requireSeccion` en cada
 * página—, pero sí es honestidad: una barra que ofrece "Retos" a un moderador le promete una pantalla
 * que va a responder 404.
 *
 * Sale de la MISMA lista que el guard (`secciones.ts`), así que las dos no pueden discrepar.
 *
 * Y LA INSIGNIA DE PENDIENTES se pinta de verdad: el número junto a «Empresas» es lo que hace que el
 * admin se entere sin buscar (corrección de P1, lo pidió Junior tras probarlo en producción).
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/panel/moderacion" }));

import { frasesPendientes } from "@/app/panel/frases-pendientes";
import { PanelNav } from "@/app/panel/panel-nav";
import { SECCIONES_PANEL } from "@/app/panel/secciones";
import type { PendientesPanel } from "@/lib/pendientes-panel";

const NADA = {
  empresas: 0,
  propuestas: 0,
  publicidad: 0,
  verificacionesEnRevision: 0,
  verificacionesIncidencias: 0,
  titularesPorRevisar: 0,
  metodosIlegibles: 0,
};

/** La barra como la monta el layout: con las frases de sus insignias, compuestas en el servidor. */
const Nav = ({ rol, pendientes }: { rol: string; pendientes: PendientesPanel }) => (
  <PanelNav
    rol={rol}
    pendientes={pendientes}
    etiquetasSeccion={frasesPendientes(rol, pendientes).porSeccion}
  />
);

const enlaces = (): string[] =>
  screen.getAllByRole("link").map((a) => a.getAttribute("href") ?? "");

describe("PanelNav", () => {
  it("un MODERADOR solo ve su trabajo", () => {
    render(<Nav rol="MODERATOR" pendientes={NADA} />);
    expect(enlaces()).toEqual(["/panel/moderacion", "/panel/usuarios"]);
    // Nada de negocio: ni retos, ni puntos, ni anuncios, ni dinero.
    for (const href of ["/panel", "/panel/retos", "/panel/ranking", "/panel/notificaciones"]) {
      expect(enlaces(), href).not.toContain(href);
    }
  });

  it("un ADMINISTRADOR las ve todas", () => {
    render(<Nav rol="ADMIN" pendientes={NADA} />);
    expect(enlaces()).toEqual(SECCIONES_PANEL.map((s) => s.href));
  });

  it("y la sección activa se marca igual que antes", () => {
    render(<Nav rol="MODERATOR" pendientes={NADA} />);
    const activo = screen.getByRole("link", { name: /Moderación/ });
    expect(activo.getAttribute("aria-current")).toBe("page");
  });
});

describe("la insignia de pendientes", () => {
  it("con empresas por verificar, el número sale junto a «Empresas»", () => {
    render(<Nav rol="ADMIN" pendientes={{ ...NADA, empresas: 3 }} />);
    const empresas = screen.getByRole("link", { name: /Empresas/ });
    const insignia = empresas.querySelector("[data-insignia]");
    expect(insignia?.getAttribute("data-insignia")).toBe("3");
    expect(insignia?.textContent).toContain("3");
    expect(insignia?.textContent).toContain("3 pendientes en Empresas");
    // Y solo ahí: ninguna otra sección tiene cifra todavía.
    expect(document.querySelectorAll("[data-insignia]")).toHaveLength(1);
  });

  it("con UNA, la frase va en singular (PQA: decía «1 pendientes»)", () => {
    render(<Nav rol="ADMIN" pendientes={{ ...NADA, empresas: 1 }} />);
    const insignia = screen
      .getByRole("link", { name: /Empresas/ })
      .querySelector("[data-insignia]");
    expect(insignia?.textContent).toContain("1 pendiente en Empresas");
    expect(insignia?.textContent).not.toContain("pendientes");
  });

  it("con cero, no se pinta (una insignia con un 0 enseña a no mirarla)", () => {
    render(<Nav rol="ADMIN" pendientes={NADA} />);
    expect(document.querySelectorAll("[data-insignia]")).toHaveLength(0);
  });

  it("y a un moderador no se le pinta aunque las haya: no es su sección", () => {
    render(<Nav rol="MODERATOR" pendientes={{ ...NADA, empresas: 3 }} />);
    expect(document.querySelectorAll("[data-insignia]")).toHaveLength(0);
  });
});

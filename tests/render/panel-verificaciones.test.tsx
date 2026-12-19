/**
 * /panel/verificaciones (PV3b) — render real de la página, con el servicio simulado.
 *
 *  - El estado en TEXTO HUMANO (nunca `EN_REVISION`), el entorno legible, el session_id con su botón
 *    de copiar, y la persona con enlace a su ficha (o «Cuenta borrada», sin enlace).
 *  - Cada pestaña lleva su cifra (la de la insignia) y pide al servicio SU filtro.
 *  - Vacío: cada pestaña dice lo suyo. Y nada de PII en el HTML.
 *  - El guard de la sección se ejecuta (un moderador no llega a pedir nada).
 *
 * Para romperlo: pintar `v.estado` a pelo (rojo «texto humano»); quitar `requireSeccion` (rojo el guard).
 */
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { VerificacionEnPanel } from "@/server/services/verificaciones-panel";

import { resolverServidor } from "../helpers/render-servidor";

const H = vi.hoisted(() => ({
  items: [] as unknown[],
  proximoCursor: null as string | null,
  pedidos: [] as unknown[],
  guard: vi.fn(),
}));

vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return { default: (props: Record<string, unknown>) => createElement("a", props) };
});
vi.mock("@/app/panel/panel-guard", () => ({
  requireSeccion: async (ruta: string) => {
    H.guard(ruta);
    return { userId: "admin", role: "ADMIN" };
  },
}));
vi.mock("@/server/db/client", () => ({ prisma: {} }));
vi.mock("@/server/services/verificaciones-panel", async (orig) => ({
  ...(await orig<typeof import("@/server/services/verificaciones-panel")>()),
  listarVerificaciones: async (_db: unknown, o: unknown) => {
    H.pedidos.push(o);
    return { items: H.items, proximoCursor: H.proximoCursor };
  },
}));
vi.mock("@/server/services/pendientes-panel", () => ({
  pendientesPanel: async () => ({
    empresas: 0,
    propuestas: 0,
    publicidad: 0,
    verificacionesEnRevision: 2,
    verificacionesIncidencias: 7,
    titularesPorRevisar: 0,
    metodosIlegibles: 0,
  }),
}));

import Pagina from "@/app/panel/verificaciones/page";

afterEach(cleanup);
beforeEach(() => {
  H.items = [];
  H.proximoCursor = null;
  H.pedidos = [];
  H.guard.mockReset();
});

const T = new Date("2026-12-05T10:30:00Z");
const fila = (o: Partial<VerificacionEnPanel> = {}): VerificacionEnPanel => ({
  id: "v1",
  diditSessionId: "11111111-2222-3333-4444-555555555555",
  entorno: "sandbox",
  estado: "EN_REVISION",
  creadaEn: T,
  decididaEn: T,
  purgadaEn: null,
  sincronizadaEn: T,
  persona: { id: "u1", alias: "ana" },
  menor: false,
  documentoEnOtraCuenta: null,
  documentoEnCuentaBorrada: false,
  cuentaComoIntento: true,
  ...o,
});

const pagina = async (sp: Record<string, string> = {}) =>
  render(<>{await resolverServidor(await Pagina({ searchParams: Promise.resolve(sp) }))}</>)
    .container;

describe("/panel/verificaciones", () => {
  it("ejecuta el guard de SU sección", async () => {
    await pagina();
    expect(H.guard).toHaveBeenCalledWith("/panel/verificaciones");
  });

  it("estado en texto humano, entorno legible, persona con ficha y session_id copiable", async () => {
    H.items = [fila()];
    const c = await pagina();
    const tabla = c.querySelector("table")!;
    expect(tabla.textContent).toContain("En revisión");
    expect(tabla.textContent).not.toContain("EN_REVISION");
    expect(tabla.textContent).toContain("Pruebas");
    expect(tabla.querySelector('a[href="/panel/usuarios?u=u1"]')?.textContent).toBe("@ana");
    expect(tabla.querySelector("button")?.textContent).toBe("Copiar");
  });

  it("la columna de decididaEn se llama «Con resultado» (una fila «En revisión» ya la tiene)", async () => {
    H.items = [fila()];
    const c = await pagina();
    const cabeceras = [...c.querySelectorAll("th")].map((th) => th.textContent);
    expect(cabeceras).toContain("Con resultado");
    expect(cabeceras).not.toContain("Decidida");
    const etiquetas = [...c.querySelectorAll("[data-verificacion-panel-movil] dt")].map(
      (dt) => dt.textContent,
    );
    expect(etiquetas).toContain("Con resultado");
  });

  it("la tabla enseña el id CORTO (entero en el title) y el botón copia el id ENTERO", async () => {
    const ID = "11111111-2222-3333-4444-555555555555";
    H.items = [fila()];
    const c = await pagina();
    const tabla = c.querySelector("table")!;
    const code = tabla.querySelector("code")!;
    expect(code.textContent).toBe("11111111…");
    expect(code.getAttribute("title")).toBe(ID);
    // La tarjeta de móvil lo lleva entero, a la vista.
    expect(c.querySelector("[data-verificacion-panel-movil] code")?.textContent).toBe(ID);

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    fireEvent.click(tabla.querySelector("button")!);
    await waitFor(() => expect(tabla.querySelector("button")?.textContent).toBe("Copiado"));
    expect(writeText).toHaveBeenCalledWith(ID);
  });

  it("si el portapapeles falla, la tabla enseña el id ENTERO para copiarlo a mano", async () => {
    H.items = [fila()];
    const c = await pagina();
    const tabla = c.querySelector("table")!;
    const writeText = vi.fn().mockRejectedValue(new Error("sin permiso"));
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    fireEvent.click(tabla.querySelector("button")!);
    await waitFor(() => expect(tabla.querySelector("button")?.textContent).toBe("Cópialo a mano"));
    expect(tabla.querySelector("code")?.textContent).toBe("11111111-2222-3333-4444-555555555555");
  });

  it("cuenta borrada: sin enlace; y la marca de menor", async () => {
    H.items = [fila({ persona: null, estado: "APROBADA", menor: true })];
    const c = await pagina({ filtro: "INCIDENCIAS" });
    const tabla = c.querySelector("table")!;
    expect(tabla.textContent).toContain("Cuenta borrada");
    expect(tabla.querySelector('a[href^="/panel/usuarios"]')).toBeNull();
    expect(tabla.textContent).toContain("Menor de edad");
  });

  it("PDC: el documento en otra cuenta viva, con enlace a ella; y el aviso de una cuenta borrada", async () => {
    H.items = [
      fila({
        estado: "APROBADA",
        documentoEnOtraCuenta: { id: "u9", alias: "la_otra" },
        documentoEnCuentaBorrada: true,
      }),
    ];
    const c = await pagina({ filtro: "INCIDENCIAS" });
    const tabla = c.querySelector("table")!;
    const marca = tabla.querySelector('[data-documento-en-otra-cuenta="u9"]')!;
    expect(marca.textContent).toBe("Documento ya verificado en @la_otra");
    expect(marca.querySelector("a")!.getAttribute("href")).toBe("/panel/usuarios?u=u9");
    expect(tabla.querySelector("[data-documento-en-cuenta-borrada]")!.textContent).toBe(
      "Este documento ya estuvo en una cuenta borrada",
    );
  });

  it("PDC: sin marcas, nada del documento", async () => {
    H.items = [fila({ estado: "APROBADA" })];
    const tabla = (await pagina({ filtro: "TODAS" })).querySelector("table")!;
    expect(tabla.querySelector("[data-documento-en-otra-cuenta]")).toBeNull();
    expect(tabla.querySelector("[data-documento-en-cuenta-borrada]")).toBeNull();
  });

  it("las pestañas llevan la cifra de la insignia y piden su filtro", async () => {
    const c = await pagina({ filtro: "INCIDENCIAS" });
    expect(H.pedidos[0]).toMatchObject({ filtro: "INCIDENCIAS", cursor: null });
    const tab = (f: string) => c.querySelector(`[data-filtro-verificaciones="${f}"]`)!;
    expect(tab("REVISION").textContent).toBe("En revisión2");
    expect(tab("INCIDENCIAS").textContent).toBe("Incidencias7");
    expect(tab("INCIDENCIAS").getAttribute("aria-current")).toBe("page");
    expect(tab("TODAS").textContent).toBe("Todas");
  });

  it("un filtro desconocido cae en «En revisión»", async () => {
    await pagina({ filtro: "OFFSET" });
    expect(H.pedidos[0]).toMatchObject({ filtro: "REVISION" });
  });

  it.each([
    ["REVISION", "Ninguna verificación está en revisión manual"],
    ["INCIDENCIAS", "Sin incidencias"],
    ["TODAS", "Todavía nadie ha empezado una verificación"],
  ])("vacío en %s: dice lo suyo", async (filtro, texto) => {
    const c = await pagina({ filtro });
    expect(c.querySelector("[data-verificaciones-vacio]")?.textContent).toContain(texto);
    expect(c.querySelector("table")).toBeNull();
  });

  it("con más páginas, «Siguiente» conserva el filtro", async () => {
    H.items = [fila()];
    H.proximoCursor = "1733394600000.v1";
    const c = await pagina({ filtro: "TODAS" });
    const sig = c.querySelector('a[rel="next"]')!;
    expect(sig.getAttribute("href")).toContain("filtro=TODAS");
    expect(sig.getAttribute("href")).toContain("cursor=1733394600000.v1");
  });

  it("PQA-2: cada fila dice si gasta un intento (una a medias que Didit reutiliza, no)", async () => {
    H.items = [
      fila({ id: "va", estado: "EN_CURSO", cuentaComoIntento: false }),
      fila({ id: "vb", estado: "RECHAZADA", cuentaComoIntento: true }),
    ];
    const c = await pagina({ filtro: "TODAS" });
    const fa = c.querySelector('[data-verificacion-panel="va"]')!;
    const fb = c.querySelector('[data-verificacion-panel="vb"]')!;
    expect(fa.querySelector("[data-cuenta-intento]")?.textContent).toBe("No gasta intento");
    expect(fb.querySelector("[data-cuenta-intento]")?.textContent).toBe("Cuenta como intento");
  });
});

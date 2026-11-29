/**
 * EL MARCADO DE /privacidad, FIJADO ANTES DE SACAR SUS TEXTOS (Fase 11 · P5b2b): la página entera, con
 * sus huecos `[PENDIENTE — …]`, sus resaltados y sus enlaces. Se confirmó CONTRA EL CÓDIGO DE ANTES: el
 * snapshot de `__snapshots__/` es ese HTML; después de la extracción tiene que dar idéntico, palabra por
 * palabra.
 *
 * Para romperlo: cambiar una letra de la política en `es.ts`, o la etiqueta que envuelve un trozo.
 *
 * Y LA NOTA DE LA TRADUCCIÓN (Fase 11 · P5c2): fuera del castellano, la página dice antes que nada que es
 * una traducción de cortesía y que vale la española; en castellano no sale (el snapshot sigue idéntico).
 * Para romperlo: quitar la nota de la página, o pintarla también en castellano.
 */
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { resolverServidor } from "../helpers/render-servidor";

const H = vi.hoisted(() => ({ idioma: "es" as string }));
vi.mock("@/server/formato-peticion", async (original) => ({
  ...(await original<typeof import("../../src/server/formato-peticion")>()),
  idiomaDeTextosDeLaPeticion: async () => H.idioma,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/privacidad",
  useSearchParams: () => new URLSearchParams(),
}));

import PrivacidadPage from "@/app/privacidad/page";

async function pintar(idioma: string): Promise<HTMLElement> {
  H.idioma = idioma;
  const nodo = await (PrivacidadPage as () => React.ReactNode | Promise<React.ReactNode>)();
  return render(<>{await resolverServidor(nodo)}</>).container;
}

describe("/privacidad", () => {
  it("la política entera", async () => {
    expect((await pintar("es")).innerHTML).toMatchSnapshot();
  });

  it("en castellano, sin nota de traducción", async () => {
    expect((await pintar("es")).querySelector("[data-nota-traduccion]")).toBeNull();
  });

  it.each(["en", "de"])("en «%s», la nota de la traducción, justo bajo el título", async (i) => {
    const c = await pintar(i);
    const nota = c.querySelector("[data-nota-traduccion]");
    expect(nota).not.toBeNull();
    expect(nota?.getAttribute("role")).toBe("note");
    // Lo primero tras el título: se lee antes que la política.
    expect(c.querySelector("h1")?.nextElementSibling).toBe(nota);
  });
});

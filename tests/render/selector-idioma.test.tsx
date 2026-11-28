/**
 * EL SELECTOR DE IDIOMA Y EL AVISO (Fase 11 · P5c1) — render real.
 *
 *  1. CON UN SOLO IDIOMA SERVIDO NO SE PINTA, en ninguno de sus tres sitios (producción hoy).
 *  2. Con tres, se nombran en su propio idioma, con su `lang`, y el actual marcado.
 *  3. Elegir: cookie de preferencia, POST a la cuenta SOLO con sesión, y navegación en duro a la MISMA
 *     ruta con su query y su ancla en el idioma elegido.
 *  4. El aviso PROPONE: no navega solo (ni al montarse); solo «¿Cambiar a…?» lleva al otro idioma. Se
 *     cierra y se recuerda cerrado en la sesión del navegador.
 *  5. NUNCA VERDE y sin colores fuera de tokens (censo sobre el código de los tres ficheros).
 *
 * Para romperlo: quitar el `< 2` (rojo 1); perder la query al cambiar (rojo 3); navegar en un efecto del
 * aviso (rojo 4); poner `bg-action`/`text-action` o un hex en el selector (rojo 5).
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const H = vi.hoisted(() => ({
  navegaciones: [] as string[],
  posts: [] as Array<{ url: string; body: unknown }>,
}));

vi.mock("@/lib/navegacion-dura", () => ({
  navegarDuro: (destino: string) => {
    H.navegaciones.push(destino);
  },
}));
vi.mock("@/lib/cliente-http", async (original) => ({
  ...(await original<typeof import("../../src/lib/cliente-http")>()),
  postJsonCsrf: async (url: string, body: unknown) => {
    H.posts.push({ url, body });
    return { ok: true, status: 200, data: {} };
  },
}));

import { AvisoIdioma, CLAVE_AVISO_IDIOMA_CERRADO } from "@/components/aviso-idioma";
import { FormatoProvider } from "@/components/formato-provider";
import {
  OpcionIdiomaMenu,
  SelectorIdiomaBarra,
  SelectorIdiomaPie,
} from "@/components/selector-idioma";
import type { Idioma } from "@/lib/formato";

const TRES: readonly Idioma[] = ["es", "en", "de"];

function conIdiomas(nodo: React.ReactNode, idiomas: readonly Idioma[], actual: Idioma = "es") {
  return render(
    <FormatoProvider idioma={actual} zona={null} idiomaTextos={actual} idiomasServidos={idiomas}>
      {nodo}
    </FormatoProvider>,
  );
}

beforeEach(() => {
  H.navegaciones.length = 0;
  H.posts.length = 0;
  for (const c of document.cookie.split(";")) {
    document.cookie = `${c.split("=")[0]!.trim()}=; max-age=0; path=/`;
  }
  sessionStorage.clear();
  window.history.replaceState(null, "", "/retos?pagina=3&orden=premio#lista");
});
afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("1 · con un solo idioma servido, no hay selector", () => {
  it.each([
    ["barra", <SelectorIdiomaBarra key="b" conSesion />],
    ["menú", <OpcionIdiomaMenu key="m" conSesion />],
    ["pie", <SelectorIdiomaPie key="p" conSesion={false} />],
  ])("%s: nada en el HTML", (_n, nodo) => {
    const { container } = conIdiomas(nodo, ["es"]);
    expect(container.innerHTML).toBe("");
  });

  it("y sin proveedor (un componente suelto), tampoco", () => {
    const { container } = render(<SelectorIdiomaBarra conSesion />);
    expect(container.innerHTML).toBe("");
  });
});

describe("2 · con tres: en su propio idioma, con `lang`, el actual marcado", () => {
  it("la barra: el código, y al abrir, los tres", () => {
    conIdiomas(<SelectorIdiomaBarra conSesion={false} />, TRES);
    const boton = screen.getByRole("button", { name: "Idioma: Español. Elegir otro" });
    expect(boton.textContent).toContain("ES");
    fireEvent.click(boton);
    for (const [i, nombre] of [
      ["es", "Español"],
      ["en", "English"],
      ["de", "Deutsch"],
    ] as const) {
      const b = screen.getByRole("button", { name: nombre });
      expect(b.getAttribute("lang")).toBe(i);
    }
    expect(screen.getByRole("button", { name: "Español" }).getAttribute("aria-current")).toBe(
      "true",
    );
  });

  it("el menú «Más»: «Idioma: Español», y al tocarlo, los tres", () => {
    conIdiomas(<OpcionIdiomaMenu conSesion={false} />, TRES);
    fireEvent.click(screen.getByRole("button", { name: "Idioma: Español" }));
    expect(screen.getByRole("button", { name: "Deutsch" })).toBeDefined();
  });

  it("el pie: los tres en fila, el actual sin botón", () => {
    conIdiomas(<SelectorIdiomaPie conSesion={false} />, TRES, "en");
    expect(screen.getByText("English").tagName).toBe("SPAN");
    expect(screen.getByRole("button", { name: "Español" })).toBeDefined();
  });
});

describe("3 · elegir = preferencia + la MISMA página en ese idioma", () => {
  it("sin sesión: cookie y navegación, SIN POST", async () => {
    conIdiomas(<SelectorIdiomaPie conSesion={false} />, TRES);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "English" }));
    });
    expect(document.cookie).toContain("df-idioma-pref=en");
    expect(H.posts).toEqual([]);
    expect(H.navegaciones).toEqual(["/en/retos?pagina=3&orden=premio#lista"]);
  });

  it("con sesión: además se guarda en la cuenta", async () => {
    conIdiomas(<SelectorIdiomaBarra conSesion />, TRES);
    fireEvent.click(screen.getByRole("button", { name: /Elegir otro/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Deutsch" }));
    });
    expect(H.posts).toEqual([{ url: "/api/perfil/idioma", body: { idioma: "de" } }]);
    expect(H.navegaciones).toEqual(["/de/retos?pagina=3&orden=premio#lista"]);
  });

  it("desde otro idioma de vuelta al castellano, sin prefijo y con la query", async () => {
    window.history.replaceState(null, "", "/en/u/ana?pestana=videos");
    conIdiomas(<SelectorIdiomaPie conSesion={false} />, TRES, "en");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Español" }));
    });
    expect(H.navegaciones).toEqual(["/u/ana?pestana=videos"]);
  });
});

describe("4 · el aviso propone, nunca redirige", () => {
  const aviso = (
    <AvisoIdioma
      destino="en"
      texto="Esta página está en español."
      cambiar="¿Cambiar a inglés?"
      cerrar="Cerrar el aviso"
    />
  );

  it("al montarse se enseña y NO navega", () => {
    render(aviso);
    expect(screen.getByText(/Esta página está en español/)).toBeDefined();
    expect(H.navegaciones).toEqual([]);
  });

  it("«¿Cambiar a…?» lleva a la misma página en el preferido", () => {
    render(aviso);
    fireEvent.click(screen.getByRole("button", { name: "¿Cambiar a inglés?" }));
    expect(H.navegaciones).toEqual(["/en/retos?pagina=3&orden=premio#lista"]);
  });

  it("cerrado, se recuerda en la sesión del navegador", () => {
    const { unmount } = render(aviso);
    fireEvent.click(screen.getByRole("button", { name: "Cerrar el aviso" }));
    expect(screen.queryByText(/Esta página está en español/)).toBeNull();
    expect(sessionStorage.getItem(CLAVE_AVISO_IDIOMA_CERRADO)).toBe("1");
    unmount();
    render(aviso);
    expect(screen.queryByText(/Esta página está en español/)).toBeNull();
    expect(H.navegaciones).toEqual([]);
  });
});

describe("5 · nunca verde, y solo tokens", () => {
  const FICHEROS = [
    "src/components/selector-idioma.tsx",
    "src/components/aviso-idioma.tsx",
    "src/components/pie-idioma.tsx",
  ];
  const codigo = (f: string) =>
    readFileSync(path.join(process.cwd(), f), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");

  it.each(FICHEROS)("%s: ni el verde de la acción ni un color escrito a mano", (f) => {
    const src = codigo(f);
    // El verde de la marca es `--df-action` (y sus utilidades `*-action`): es el CTA, no esto.
    expect(src).not.toMatch(/\b(bg|text|border|ring|fill|stroke|from|to|via)-action\b|--df-action/);
    // Ni otro color con significado (dinero, oro, alarma, VIP...): es un control neutro.
    expect(src).not.toMatch(/\b(bg|text|border)-(money|rank|alarm|time|vip|gold)\b/);
    // Ni un color literal: solo tokens.
    expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|oklch\(/);
    // Ni un color de la paleta de Tailwind (que no es la de MARCA.md).
    expect(src).not.toMatch(
      /\b(bg|text|border)-(red|green|emerald|lime|blue|sky|yellow|amber|orange|pink|purple|violet|gray|zinc|slate|neutral|stone)-\d{2,3}\b/,
    );
  });

  it("el aviso solo navega desde un clic (no hay navegación en sus efectos)", () => {
    const src = codigo("src/components/aviso-idioma.tsx");
    const efecto = src.slice(src.indexOf("useEffect("), src.indexOf("}, []);"));
    expect(efecto.length).toBeGreaterThan(20);
    expect(efecto).not.toMatch(/irA\(|navegar|location|router/);
    expect(src).toMatch(/onClick=\{\(\) => irA\(destino\)\}/);
  });
});

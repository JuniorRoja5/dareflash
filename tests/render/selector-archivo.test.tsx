/**
 * EL CAMPO DE ARCHIVO HABLA EL IDIOMA DE LA PÁGINA (PQA-2, punto 7, hallazgo 32).
 *
 * Un `<input type="file">` visible pinta su botón («Choose File», «Seleccionar archivo»…) en el idioma
 * del NAVEGADOR, y ningún CSS lo traduce. El logo de /empresa/retos/nuevo y la imagen de una campaña
 * pasan a `SelectorArchivo`: el input queda oculto (`sr-only`, sigue enviando el archivo y recibiendo el
 * foco) y lo que se ve es un botón y el nombre del archivo, con los textos del diccionario.
 *
 * Se fija:
 *  - el selector pinta SUS textos (aquí en inglés y alemán) y, al elegir, el nombre del archivo;
 *  - los dos formularios lo usan con sus claves `elegirArchivo` / `sinArchivo` en los tres idiomas;
 *  - fuera del panel (castellano, solo del equipo) no queda NINGÚN `type="file"` visible: todos llevan
 *    `sr-only`, también los que ya lo llevaban (avatar, subida de vídeo y miniatura).
 *
 * Para romperlo: quitar el `sr-only` del input del selector, o volver a poner el input a la vista en
 * uno de los dos formularios (rojo aquí).
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SelectorArchivo } from "@/components/ui/selector-archivo";
import { de } from "@/textos/de";
import { en } from "@/textos/en";
import { es } from "@/textos/es";

afterEach(cleanup);

describe("SelectorArchivo", () => {
  it.each([
    ["en", en.propuestaFormulario],
    ["de", de.campanaFormulario],
  ] as const)("%s: botón y «sin archivo» traducidos; al elegir, el nombre", (_i, t) => {
    const alElegir = vi.fn();
    const { container } = render(
      <>
        <label htmlFor="logo">Logo</label>
        <SelectorArchivo
          id="logo"
          accept="image/png"
          textoBoton={t.elegirArchivo}
          textoSinArchivo={t.sinArchivo}
          alElegir={alElegir}
        />
      </>,
    );
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(input.className.split(/\s+/)).toContain("sr-only");
    expect(container.querySelector("[data-selector-archivo-boton]")!.textContent).toBe(
      t.elegirArchivo,
    );
    expect(container.querySelector("[data-selector-archivo-nombre]")!.textContent).toBe(
      t.sinArchivo,
    );
    // El input sigue siendo el control con nombre accesible (las dos etiquetas).
    expect(screen.getByLabelText("Logo")).toBe(input);

    const archivo = new File(["x"], "mi-logo.png", { type: "image/png" });
    fireEvent.change(input, { target: { files: [archivo] } });
    expect(alElegir).toHaveBeenCalledWith(archivo);
    expect(container.querySelector("[data-selector-archivo-nombre]")!.textContent).toBe(
      "mi-logo.png",
    );
  });
});

const RAIZ = join(process.cwd(), "src");
const FORMULARIOS = {
  "app/(app)/(shell)/empresa/retos/nuevo/formulario-propuesta.tsx": "propuestaFormulario",
  "app/(app)/(shell)/empresa/publicidad/nueva/formulario-campana.tsx": "campanaFormulario",
} as const;

function ficheros(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? ficheros(p) : /\.tsx$/.test(n) ? [p] : [];
  });
}

describe("los formularios de empresa y el resto de la app", () => {
  it.each(Object.entries(FORMULARIOS))("%s usa SelectorArchivo con sus textos", (f, espacio) => {
    const src = readFileSync(join(RAIZ, f), "utf8");
    expect(src).toContain("<SelectorArchivo");
    expect(src).toContain('textoBoton={t("elegirArchivo")}');
    expect(src).toContain('textoSinArchivo={t("sinArchivo")}');
    expect(src).not.toMatch(/type="file"/);
    for (const d of [es, en, de]) {
      const e = d[espacio];
      expect(e.elegirArchivo.length).toBeGreaterThan(0);
      expect(e.sinArchivo.length).toBeGreaterThan(0);
    }
  });

  it("fuera del panel, ningún input de archivo se ve", () => {
    const visibles: string[] = [];
    for (const p of ficheros(RAIZ)) {
      if (p.includes(join("src", "app", "panel"))) continue;
      const src = readFileSync(p, "utf8");
      // Cada `<input …>` (hasta su `/>`) que diga type="file".
      for (const m of src.matchAll(/<input\b[\s\S]*?\/>/g)) {
        if (/type="file"/.test(m[0]) && !/\bsr-only\b/.test(m[0])) visibles.push(p);
      }
    }
    expect(visibles).toEqual([]);
  });
});

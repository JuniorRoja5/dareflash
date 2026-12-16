/**
 * LA PUERTA DE IDENTIDAD AL ENTRAR A PARTICIPAR (PV3 · C1) — render real del botón «Participar».
 *
 *  1. PUERTA APAGADA (`frasesIdentidad = null`, lo que manda la página con la constante a `false`): el
 *     botón abre la subida como siempre, NO pregunta al servidor y no aparece ningún «tienes que
 *     verificarte».
 *  2. PUERTA ENCENDIDA: antes de elegir el vídeo se pregunta a `GET /api/verificacion/estado`. Si
 *     `puerta` es SIN_VERIFICAR → la frase de la API y el botón a `/verificacion?siguiente=<el reto>`;
 *     MENOR → solo la frase; si deja pasar (o la pregunta falla) → la subida, y decide la API.
 *  3. La página solo manda las frases con la constante encendida y sesión (lectura del fuente: la
 *     decisión no cuesta ninguna consulta).
 *
 * Para romperlo: preguntar siempre, aunque `frasesIdentidad` sea null (rojo 1); pintar el aviso sin
 * mirar `puerta` (rojo 2); calcular las frases sin la constante en la página (rojo 3).
 */
import { rellenarSoporte } from "@/lib/soporte";
import { EMAIL_SOPORTE_PRUEBA } from "../helpers/soporte-prueba";
import { readFileSync } from "node:fs";
import path from "node:path";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getJson: vi.fn() }));

vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return { default: (props: Record<string, unknown>) => createElement("a", props) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/cliente-http", async (orig) => ({
  ...(await orig<typeof import("@/lib/cliente-http")>()),
  getJson: mocks.getJson,
}));
// La subida es otra pieza: aquí basta con saber que se abrió.
vi.mock("@/app/(app)/(shell)/crear/modal-subida", () => ({
  ModalSubida: () => <div data-testid="modal-subida" />,
}));

import { BotonParticipar } from "@/app/(app)/(shell)/retos/[codigo]/participar";
import type { FrasesIdentidadApi } from "@/lib/verificacion-vista";
import { es } from "@/textos/es";

afterEach(cleanup);
beforeEach(() => mocks.getJson.mockReset());

const FRASES: FrasesIdentidadApi = {
  requerida: es.api.verificacionRequerida,
  menor: es.api.identidadNoHabilitada,
  duplicada: es.api.documentoEnOtraCuenta,
  noDisponible: es.api.verificacionNoDisponible,
  limite: es.api.limiteVerificaciones,
  yaVerificado: es.api.yaVerificado,
  noAbre: es.api.verificacionNoAbre,
};
const props = {
  challengeId: "c1",
  publicCode: "abc12345",
  slug: "reto-de-prueba",
  autenticado: true,
  activo: true,
};
const estado = (puerta: string | null) => ({ ok: true, status: 200, code: "", data: { puerta } });

async function pulsar() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Participar" }));
  });
}
const hayAviso = (c: HTMLElement) => c.querySelector("[data-aviso-verificacion]") !== null;

describe("puerta apagada: nada cambia", () => {
  it("abre la subida sin preguntar y sin ningún «tienes que verificarte»", async () => {
    const { container } = render(<BotonParticipar {...props} frasesIdentidad={null} />);
    await pulsar();
    expect(mocks.getJson).not.toHaveBeenCalled();
    expect(screen.getByTestId("modal-subida")).toBeTruthy();
    expect(hayAviso(container)).toBe(false);
    expect(container.textContent).not.toContain(FRASES.requerida);
  });
});

describe("puerta encendida: primero la identidad", () => {
  it("SIN_VERIFICAR → la frase de la API y el botón a /verificacion que vuelve al reto", async () => {
    mocks.getJson.mockResolvedValue(estado("SIN_VERIFICAR"));
    const { container } = render(<BotonParticipar {...props} frasesIdentidad={FRASES} />);
    await pulsar();
    expect(mocks.getJson).toHaveBeenCalledWith("/api/verificacion/estado");
    expect(screen.queryByTestId("modal-subida")).toBeNull();
    expect(hayAviso(container)).toBe(true);
    expect(container.textContent).toContain(FRASES.requerida);
    const enlace = screen.getByRole("link", { name: es.verificacion.verificarMiIdentidad });
    expect(enlace.getAttribute("href")).toBe(
      `/verificacion?siguiente=${encodeURIComponent("/retos/abc12345-reto-de-prueba")}`,
    );
  });

  it("MENOR → solo la frase, sin botón", async () => {
    mocks.getJson.mockResolvedValue(estado("MENOR"));
    const { container } = render(<BotonParticipar {...props} frasesIdentidad={FRASES} />);
    await pulsar();
    // La frase pide escribir (PBC): se lee con la dirección de soporte, y su ÚNICO enlace es ese
    // `mailto:`; ningún botón para verificarse ni para subir.
    expect(container.textContent).toContain(rellenarSoporte(FRASES.menor, EMAIL_SOPORTE_PRUEBA));
    const enlaces = screen.queryAllByRole("link");
    expect(enlaces.map((a) => a.getAttribute("href")?.startsWith("mailto:"))).toEqual([true]);
    expect(screen.queryByTestId("modal-subida")).toBeNull();
  });

  it("deja pasar → la subida (decide la API)", async () => {
    mocks.getJson.mockResolvedValue(estado(null));
    render(<BotonParticipar {...props} frasesIdentidad={FRASES} />);
    await pulsar();
    expect(screen.getByTestId("modal-subida")).toBeTruthy();
  });

  it("la pregunta falla (sin red, o la API responde con error) → la subida (decide la API)", async () => {
    // Sin red: el `getJson` DE VERDAD, sobre un `fetch` que rechaza.
    const real = await vi.importActual<typeof import("@/lib/cliente-http")>("@/lib/cliente-http");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("sin red");
      }),
    );
    mocks.getJson.mockImplementation((url: string) => real.getJson(url));
    try {
      render(<BotonParticipar {...props} frasesIdentidad={FRASES} />);
      await pulsar();
      expect(screen.getByTestId("modal-subida")).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
    cleanup();

    mocks.getJson.mockResolvedValue({ ok: false, status: 500, code: "INTERNAL", data: {} });
    render(<BotonParticipar {...props} frasesIdentidad={FRASES} />);
    await pulsar();
    expect(screen.getByTestId("modal-subida")).toBeTruthy();
  });
});

describe("la página manda las frases solo con la puerta encendida", () => {
  it("`frasesIdentidad` sale de VERIFICACION_IDENTIDAD_EXIGIDA y de la sesión, o es null", () => {
    const fuente = readFileSync(
      path.join(process.cwd(), "src/app/(app)/(shell)/retos/[codigo]/page.tsx"),
      "utf8",
    );
    expect(fuente).toMatch(
      /const frasesIdentidad =\s*VERIFICACION_IDENTIDAD_EXIGIDA && usuario !== null\s*\?[^:]+frasesIdentidadApi\(\)\s*:\s*null;/,
    );
    expect(fuente).toContain("frasesIdentidad={frasesIdentidad}");
  });
});

/**
 * EL PANEL DE LA VERIFICACIÓN (PV3, correcciones del 6 dic) — render real.
 *
 *  1. Rechazada con intentos: el botón dice «Volver a intentarlo». «Empezar la verificación» queda para
 *     la primera vez (previa) y para la que caducó o se abandonó (noTerminaste).
 *  2. «Te avisamos»: hay una salida, un ENLACE con href local seguro (el `siguiente`, o el inicio si no
 *     es seguro), y NO es el botón principal (sin `bg-action`: el verde es de la acción).
 *
 * Para romperlo: pintar `t("empezar")` siempre (rojo 1); quitar el enlace o ponerlo `principal`, o
 * pasarle `siguiente` sin `destinoAlContinuar` (rojo 2).
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return { default: (props: Record<string, unknown>) => createElement("a", props) };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/verificacion",
}));

import {
  PanelVerificacion,
  type VistaPanel,
} from "@/app/(app)/(shell)/verificacion/panel-verificacion";
import type { FrasesIdentidadApi } from "@/lib/verificacion-vista";
import { es } from "@/textos/es";

afterEach(cleanup);

const FRASES: FrasesIdentidadApi = {
  requerida: es.api.verificacionRequerida,
  menor: es.api.identidadNoHabilitada,
  duplicada: es.api.documentoEnOtraCuenta,
  noDisponible: es.api.verificacionNoDisponible,
  limite: es.api.limiteVerificaciones,
  yaVerificado: es.api.yaVerificado,
  noAbre: es.api.verificacionNoAbre,
};
const pintar = (vista: VistaPanel, siguiente: string | null = null) =>
  render(
    <PanelVerificacion vista={vista} intentosRestantes={2} siguiente={siguiente} frases={FRASES} />,
  );

describe("el texto del botón de empezar", () => {
  it("rechazada con intentos → «Volver a intentarlo», y no «Empezar la verificación»", () => {
    pintar("rechazada");
    expect(screen.getByRole("button", { name: es.verificacion.reintentar })).toBeTruthy();
    expect(screen.queryByRole("button", { name: es.verificacion.empezar })).toBeNull();
  });

  it.each(["previa", "noTerminaste"] as const)("%s → «Empezar la verificación»", (vista) => {
    pintar(vista);
    expect(screen.getByRole("button", { name: es.verificacion.empezar })).toBeTruthy();
    expect(screen.queryByRole("button", { name: es.verificacion.reintentar })).toBeNull();
  });
});

describe("PQA-2 (hallazgo 27): una sesión a medias", () => {
  it("lo dice, cuenta los intentos CON esta y el botón la continúa (ni «Empezar» ni «Te quedan»)", () => {
    const { container } = pintar("enCurso");
    const texto = container.textContent ?? "";
    expect(texto).toContain(es.verificacion.enCurso);
    expect(texto).toContain(es.verificacion.enCursoTexto);
    expect(texto).toContain("Contando esta, te quedan 2 intentos");
    // La frase de la «previa» es justo la que mentía: aquí no sale.
    expect(texto).not.toContain("Te quedan 2 intentos");
    expect(
      screen.getByRole("button", { name: es.verificacion.continuarVerificacion }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: es.verificacion.empezar })).toBeNull();
  });
});

describe("«te avisamos» tiene una salida, secundaria", () => {
  it("con un `siguiente` seguro, el enlace lleva a él, sin el relleno del principal", () => {
    pintar("teAvisamos", "/retos/abc12345-salto");
    const enlace = screen.getByRole("link", { name: es.verificacion.continuar });
    expect(enlace.getAttribute("href")).toBe("/retos/abc12345-salto");
    expect(enlace.className).not.toContain("bg-action");
  });

  it.each(["//evil.example", "/\t/evil", null])("con %j → al inicio", (siguiente) => {
    pintar("teAvisamos", siguiente);
    const enlace = screen.getByRole("link", { name: es.verificacion.continuar });
    expect(enlace.getAttribute("href")).toBe("/");
    expect(enlace.className).not.toContain("bg-action");
  });
});

describe("PDC: el documento ya está en otra cuenta", () => {
  it("la frase con el enlace a soporte y, con intentos, «Volver a intentarlo»", () => {
    const { container } = pintar("duplicada");
    expect(container.textContent).toContain("Este documento ya está verificado en otra cuenta");
    expect(container.textContent).not.toContain("{soporte}");
    expect(container.querySelector('a[href^="mailto:"]')).toBeTruthy();
    expect(screen.getByRole("button", { name: es.verificacion.reintentar })).toBeTruthy();
  });

  it("sin intentos, solo la frase", () => {
    const { container } = render(
      <PanelVerificacion
        vista="duplicada"
        intentosRestantes={0}
        siguiente={null}
        frases={FRASES}
      />,
    );
    expect(container.textContent).toContain("Este documento ya está verificado en otra cuenta");
    expect(screen.queryByRole("button")).toBeNull();
  });
});

/**
 * LOS BOTONES DE UN COBRO EN EL PANEL (PQA-1, hallazgos 46, 47 y 50).
 *
 *  - Dicen el VERBO: «Marcar en proceso», «Marcar como pagada», «Rechazar», «Devolver al usuario»
 *    (antes «En proceso» y «Finalizar», que parecían etiquetas). Las frases salen del diccionario
 *    (`panelRetiradas`), en los tres idiomas.
 *  - Desde EN PROCESO, ir a REJECTED es «Devolver al usuario», con su propia pregunta.
 *  - «Marcar como pagada» CONFIRMA antes de mandar nada, con la referencia opcional, y la referencia
 *    viaja solo si se escribió.
 *
 * Para romperlo: volver a «Finalizar» en el diccionario (rojo), pagar con un clic sin confirmación
 * (rojo: sale una petición antes de confirmar), o mandar la referencia vacía (rojo).
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const H = vi.hoisted(() => ({ cuerpos: [] as unknown[] }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
vi.mock("@/lib/cliente-http", async (original) => ({
  ...(await original<typeof import("@/lib/cliente-http")>()),
  postJsonCsrf: async (_url: string, cuerpo: unknown) => {
    H.cuerpos.push(cuerpo);
    return { ok: true, status: 200, data: {} };
  },
}));

import {
  AccionesRetirada,
  type FrasesAccionesRetirada,
} from "@/app/panel/monedero/acciones-retirada";
import type { EstadoRetirada } from "@/lib/retirada";
import { de } from "@/textos/de";
import { en } from "@/textos/en";
import { es } from "@/textos/es";
import { crearT } from "@/textos/plantilla";

afterEach(cleanup);
beforeEach(() => {
  H.cuerpos = [];
});

/** Las frases como las construye `frasesAccionesRetirada`, en el idioma pedido. */
function frases(idioma: "es" | "en" | "de"): FrasesAccionesRetirada {
  // Los diccionarios de verdad (el `setup` de render solo simula el castellano).
  const t = crearT({ es, en, de }[idioma].panelRetiradas, idioma);
  const importe = "75,00 $";
  return {
    aceptar: t("aceptar"),
    marcarEnProceso: t("marcarEnProceso"),
    marcarPagada: t("marcarPagada"),
    rechazar: t("rechazar"),
    devolver: t("devolver"),
    confirmarPagada: t("confirmarPagada"),
    confirmarRechazo: t("confirmarRechazo"),
    confirmarDevolucion: t("confirmarDevolucion"),
    cancelar: t("cancelar"),
    preguntaPagada: t("preguntaPagada", { importe }),
    referenciaEtiqueta: t("referenciaEtiqueta"),
    referenciaAyuda: t("referenciaAyuda"),
    preguntaRechazo: t("preguntaRechazo", { importe }),
    preguntaDevolucion: t("preguntaDevolucion", { importe }),
  };
}

const pintar = (
  estado: EstadoRetirada,
  siguientes: readonly EstadoRetirada[],
  idioma: "es" | "en" | "de" = "es",
) =>
  render(
    <AccionesRetirada
      retiradaId="r1"
      estado={estado}
      siguientes={siguientes}
      frases={frases(idioma)}
    />,
  );

const botones = () => screen.queryAllByRole("button").map((b) => b.textContent?.trim() ?? "");

describe("los botones dicen el verbo", () => {
  it("pendiente: «Aceptar» y «Rechazar»", () => {
    pintar("PENDING", ["APPROVED", "REJECTED"]);
    expect(botones()).toEqual(["Aceptar", "Rechazar"]);
  });

  it("aceptada: «Marcar en proceso» y «Rechazar»", () => {
    pintar("APPROVED", ["PROCESSING", "REJECTED"]);
    expect(botones()).toEqual(["Marcar en proceso", "Rechazar"]);
  });

  it("en proceso: «Marcar como pagada» y «Devolver al usuario» (no «Rechazar»)", () => {
    pintar("PROCESSING", ["PAID", "REJECTED"]);
    expect(botones()).toEqual(["Marcar como pagada", "Devolver al usuario"]);
  });

  it("en inglés y en alemán, también con verbo", () => {
    pintar("PROCESSING", ["PAID", "REJECTED"], "en");
    expect(botones()).toEqual(["Mark as paid", "Return to the user"]);
    cleanup();
    pintar("APPROVED", ["PROCESSING", "REJECTED"], "de");
    expect(botones()).toEqual(["Als in Bearbeitung markieren", "Ablehnen"]);
  });
});

describe("marcar como pagada confirma, con la referencia opcional", () => {
  it("el primer clic NO manda nada: pregunta, con el importe y el campo de la referencia", () => {
    pintar("PROCESSING", ["PAID", "REJECTED"]);
    fireEvent.click(screen.getByRole("button", { name: "Marcar como pagada" }));
    expect(H.cuerpos, "pagó sin confirmar").toEqual([]);
    expect(screen.getByText(/Marcar como pagada la transferencia de 75,00 \$/)).toBeTruthy();
    expect(screen.getByLabelText("Referencia de la transferencia (opcional)")).toBeTruthy();
  });

  it("con referencia: viaja recortada", async () => {
    pintar("PROCESSING", ["PAID", "REJECTED"]);
    fireEvent.click(screen.getByRole("button", { name: "Marcar como pagada" }));
    fireEvent.change(screen.getByLabelText("Referencia de la transferencia (opcional)"), {
      target: { value: "  TRF-42 " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sí, marcar como pagada" }));
    await waitFor(() => expect(H.cuerpos).toHaveLength(1));
    expect(H.cuerpos[0]).toEqual({ retiradaId: "r1", hasta: "PAID", referencia: "TRF-42" });
  });

  it("sin referencia: no viaja el campo", async () => {
    pintar("PROCESSING", ["PAID", "REJECTED"]);
    fireEvent.click(screen.getByRole("button", { name: "Marcar como pagada" }));
    fireEvent.click(screen.getByRole("button", { name: "Sí, marcar como pagada" }));
    await waitFor(() => expect(H.cuerpos).toHaveLength(1));
    expect(H.cuerpos[0]).toEqual({ retiradaId: "r1", hasta: "PAID" });
  });
});

describe("devolver al usuario", () => {
  it("pregunta por la devolución, exige motivo y lo manda a REJECTED", async () => {
    pintar("PROCESSING", ["PAID", "REJECTED"]);
    fireEvent.click(screen.getByRole("button", { name: "Devolver al usuario" }));
    expect(screen.getByText(/La transferencia rebotó\? Devolvemos 75,00 \$/)).toBeTruthy();
    const confirmar = screen.getByRole("button", { name: "Sí, devolver" });
    expect((confirmar as HTMLButtonElement).disabled, "deja devolver sin motivo").toBe(true);

    fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: "DATOS_BANCARIOS" } });
    fireEvent.click(confirmar);
    await waitFor(() => expect(H.cuerpos).toHaveLength(1));
    expect(H.cuerpos[0]).toEqual({
      retiradaId: "r1",
      hasta: "REJECTED",
      motivo: "DATOS_BANCARIOS",
    });
  });
});

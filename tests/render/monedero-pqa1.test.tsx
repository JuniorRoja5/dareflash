/**
 * EL MONEDERO DICE LA VERDAD (PQA-1, punto 4) — render real.
 *
 *  - «Todavía no has ganado nada» SOLO sin movimientos (hallazgo 48): con el saldo a cero después de
 *    cobrar, la frase mentía.
 *  - El botón «Pedir cobro» apagado dice POR QUÉ a su lado (hallazgo 49): «El mínimo es …» o «Tu saldo
 *    es …» con las cifras de verdad, y el botón lo anuncia (`aria-describedby`). Encendido, nada.
 *
 * Para romperlo: volver a `saldoCents === 0` a secas en el hero (rojo el primero); quitar el párrafo o
 * su `aria-describedby` (rojo los del botón).
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { HeroMonedero } from "@/app/(app)/(shell)/wallet/hero-monedero";
import { PedirCobro } from "@/app/(app)/(shell)/wallet/pedir-cobro";
import { RETIRADA_MINIMA_CENTS } from "@/config/constants";
import { es } from "@/textos/es";

import { resolverServidor } from "../helpers/render-servidor";

afterEach(cleanup);

const SIN_GANAR = es.monedero.sinGanar;

async function hero(sinMovimientos: boolean, saldoCents = 0) {
  return render(
    <>
      {await resolverServidor(
        await HeroMonedero({
          saldoCents,
          idioma: "es",
          enRevisionCents: 0,
          cobradoCents: sinMovimientos ? 0 : 7500,
          sinMovimientos,
        }),
      )}
    </>,
  ).container;
}

describe("«Todavía no has ganado nada»", () => {
  it("sale sin ningún movimiento", async () => {
    expect((await hero(true)).textContent).toContain(SIN_GANAR);
  });

  it("NO sale con el saldo a cero después de haber ganado y cobrado", async () => {
    const c = await hero(false);
    expect(c.textContent).not.toContain(SIN_GANAR);
    // Lo que sí es cierto: aún no llega al mínimo.
    expect(c.textContent).toContain(es.monedero.sinMinimo);
  });
});

const METODO = {
  id: "m1",
  metodo: "BANK",
  pista: "1234",
  createdAt: new Date(0),
  comprobacion: "COMPROBADO" as const,
  pais: "ES",
  moneda: "EUR",
  tipoCuenta: "iban",
  completo: true,
};

function formulario(saldoCents: number) {
  const { container } = render(<PedirCobro saldoCents={saldoCents} metodos={[METODO]} />);
  const escribir = (v: string) =>
    fireEvent.change(container.querySelector("input")!, { target: { value: v } });
  const boton = () => screen.getByRole("button", { name: es.cobros.pedir });
  const motivo = () => container.querySelector("[data-motivo-sin-pedir]");
  return { escribir, boton, motivo };
}

/** Lo que el botón anuncia: el texto del elemento al que apunta su `aria-describedby`. */
function anunciado(boton: HTMLElement): string | null {
  const id = boton.getAttribute("aria-describedby");
  return id ? (document.getElementById(id)?.textContent ?? null) : null;
}

describe("el botón «Pedir cobro» apagado dice por qué", () => {
  it("sin importe: que escriba cuánto", () => {
    const f = formulario(9000);
    expect(f.boton().hasAttribute("disabled")).toBe(true);
    expect(anunciado(f.boton())).toBe(es.cobros.sinPedir_FALTA_IMPORTE);
  });

  it("por debajo del mínimo: «El mínimo es …» con la cifra de la config", () => {
    const f = formulario(9000);
    f.escribir("20");
    expect(f.boton().hasAttribute("disabled")).toBe(true);
    const minimo = (RETIRADA_MINIMA_CENTS / 100).toFixed(2);
    expect(anunciado(f.boton())).toBe(`El mínimo es $${minimo}.`);
    expect(f.motivo()?.getAttribute("data-motivo-sin-pedir")).toBe("BAJO_MINIMO");
  });

  it("por encima del saldo: «Tu saldo es …» con el saldo de verdad", () => {
    const f = formulario(9000);
    f.escribir("100");
    expect(f.boton().hasAttribute("disabled")).toBe(true);
    expect(anunciado(f.boton())).toBe("Tu saldo es $90.00.");
  });

  it("con letras: cómo escribirlo", () => {
    const f = formulario(9000);
    f.escribir("cincuenta");
    expect(anunciado(f.boton())).toBe(es.cobros.sinPedir_FORMATO);
  });

  it("encendido no dice nada ni apunta a nada", () => {
    const f = formulario(9000);
    f.escribir("60");
    expect(f.boton().hasAttribute("disabled")).toBe(false);
    expect(f.boton().hasAttribute("aria-describedby")).toBe(false);
    expect(f.motivo()).toBeNull();
  });
});

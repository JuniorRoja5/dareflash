/**
 * EL FORMULARIO DE LA CUENTA (PCI, paso 2) — render real, con los requisitos de Wise de VERDAD.
 *
 * La API va doblada (`getJson`/`postJsonCsrf`/`putJsonCsrf`), pero lo que devuelve sale de las fixtures
 * reales de Wise (`tests/fixtures/wise`) pasadas por el mismo lector que usa el servidor
 * (`leerRequisitos` + `tiposParaParticular`). Se fija:
 *
 *  - el orden: país → moneda (elegida sola si solo hay una) → tipo → campos de Wise → dirección →
 *    titular, sin nada escrito por país;
 *  - el refresco: en EE. UU. el estado aparece al elegir la dirección allí;
 *  - lo que no vale no se manda (la misma `validarCuenta` que el servidor), y dice qué falta;
 *  - lo que se manda: país, moneda, tipo, valores con las claves de Wise y titular; POST al dar de alta
 *    y PUT al reemplazar;
 *  - un error del servidor (con su frase o sin ella) y la red caída se dicen, y la red caída al abrir
 *    no deja el formulario en «Cargando…» para siempre.
 *
 * Para romperlo: no elegir la moneda única (rojo: MX se queda sin tipos), no refrescar al cambiar un
 * campo `refrescar` (rojo: EE. UU. sin estado), o quitar el `catch` de la red (rojo: «Cargando…»).
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { leerRequisitos, tiposParaParticular, type TipoCuenta } from "@/lib/cuenta-wise";
import { es } from "@/textos/es";

import { fixtureWise } from "../helpers/wise-falso";

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn() }));
vi.mock("@/lib/cliente-http", async (orig) => ({
  ...(await orig<typeof import("@/lib/cliente-http")>()),
  getJson: mocks.get,
  postJsonCsrf: mocks.post,
  putJsonCsrf: mocks.put,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { FormularioCuenta } from "@/app/(app)/(shell)/wallet/formulario-cuenta";

const ok = <T,>(data: T) => ({ ok: true, status: 200, code: "", data });
const PAISES = [
  { codigo: "ES", nombre: "España", monedas: [{ codigo: "EUR", nombre: "euro" }] },
  { codigo: "MX", nombre: "México", monedas: [{ codigo: "MXN", nombre: "peso mexicano" }] },
  {
    codigo: "US",
    nombre: "Estados Unidos",
    monedas: [
      { codigo: "USD", nombre: "dólar estadounidense" },
      { codigo: "EUR", nombre: "euro" },
    ],
  },
  // Wise no tiene ninguna moneda para Venezuela: el servidor lo manda igual, con la lista vacía.
  { codigo: "VE", nombre: "Venezuela", monedas: [] },
];

const tipos = (moneda: string): TipoCuenta[] =>
  tiposParaParticular(leerRequisitos(fixtureWise(`requisitos-${moneda}-es.json`)));

/** El refresco, como lo haría el servidor con el Wise falso: ABA con la dirección en EE. UU. → estado. */
function refresco(cuerpo: { moneda: string; tipo: string; valores: Record<string, string> }) {
  const conEstado =
    cuerpo.moneda === "USD" && cuerpo.tipo === "aba" && cuerpo.valores["address.country"] === "US";
  const lista = conEstado
    ? tiposParaParticular(leerRequisitos(fixtureWise("refresco-USD-aba-US-es.json")))
    : tipos(cuerpo.moneda);
  return ok({ tipo: lista.find((t) => t.tipo === cuerpo.tipo) ?? null });
}

beforeEach(() => {
  mocks.get.mockReset().mockImplementation(async (url: string) => {
    if (url === "/api/metodos-pago/destinos") return ok({ paises: PAISES });
    const moneda = new URL(url, "http://x").searchParams.get("moneda")!;
    return ok({ tipos: tipos(moneda) });
  });
  mocks.post
    .mockReset()
    .mockImplementation(async (url: string, cuerpo: Parameters<typeof refresco>[0]) => {
      if (url === "/api/metodos-pago/requisitos") return refresco(cuerpo);
      return ok({ id: "nuevo" });
    });
  mocks.put.mockReset().mockResolvedValue(ok({ id: "nuevo" }));
});
afterEach(cleanup);

async function montar(metodoId: string | null = null) {
  const alGuardar = vi.fn();
  let c!: HTMLElement;
  await act(async () => {
    c = render(<FormularioCuenta metodoId={metodoId} alGuardar={alGuardar} />).container;
  });
  return { c, alGuardar };
}

async function cambiar(el: Element, value: string) {
  await act(async () => {
    fireEvent.change(el, { target: { value } });
  });
}
async function salir(el: Element) {
  await act(async () => {
    fireEvent.blur(el);
  });
}
async function enviar(c: HTMLElement) {
  await act(async () => {
    fireEvent.submit(c.querySelector("form")!);
  });
}
const campo = (c: HTMLElement, clave: string) =>
  c.querySelector(`#cuenta-${clave.replace(/\W/g, "-")}`);
/** Las llamadas que GUARDAN (no los refrescos de requisitos). */
const altas = () => mocks.post.mock.calls.filter(([url]) => url === "/api/metodos-pago");

describe("el formulario sigue a Wise", () => {
  it("México: la moneda única se elige sola, y salen la CLABE y la dirección", async () => {
    const { c } = await montar();
    // Ni el proveedor ni sus comisiones: no son información para quien cobra (19 dic 2026).
    expect(c.textContent).not.toMatch(/wise|comisi/i);
    await cambiar(c.querySelector("#cuenta-pais")!, "MX");
    expect(c.textContent).toContain("MXN · peso mexicano");
    expect(campo(c, "clabe"), "no salió la CLABE").not.toBeNull();
    for (const k of ["address.city", "address.firstLine", "address.postCode"]) {
      expect(campo(c, k), k).not.toBeNull();
    }
    // La dirección empieza en el país del banco.
    expect((campo(c, "address.country") as HTMLSelectElement).value).toBe("MX");
    expect(screen.getByText(es.cobros.tuDireccion)).toBeTruthy();
  });

  it("EE. UU.: elegir ACH con la dirección allí refresca, y aparece el estado", async () => {
    const { c } = await montar();
    await cambiar(c.querySelector("#cuenta-pais")!, "US");
    // Dos monedas: se pregunta.
    await act(async () => {
      fireEvent.click(screen.getByLabelText("USD · dólar estadounidense"));
    });
    await act(async () => {
      fireEvent.click(screen.getByLabelText("ACH"));
    });
    expect(campo(c, "abartn")).not.toBeNull();
    expect(campo(c, "address.state"), "el refresco no trajo el estado").not.toBeNull();
    const refrescos = mocks.post.mock.calls.filter(([u]) => u === "/api/metodos-pago/requisitos");
    expect(refrescos.at(-1)?.[1]).toEqual({
      moneda: "USD",
      tipo: "aba",
      valores: { "address.country": "US" },
    });
  });

  it("lo que no vale no se manda, y se dice qué falta", async () => {
    const { c } = await montar();
    await cambiar(c.querySelector("#cuenta-pais")!, "MX");
    await enviar(c);
    expect(altas()).toHaveLength(0);
    expect(c.textContent).toContain(es.cobros.campo_FALTA);
    await cambiar(campo(c, "clabe")!, "123");
    await enviar(c);
    expect(c.textContent).toContain(es.cobros.campo_LARGO);
    // La longitud de Wise, pero no su regex (solo dígitos): FORMATO.
    await cambiar(campo(c, "clabe")!, "03218000011835971X");
    await enviar(c);
    expect(altas()).toHaveLength(0);
    expect(c.textContent).toContain(es.cobros.campo_FORMATO);
  });

  it("completo: manda país, moneda, tipo, las claves de Wise y el titular", async () => {
    const { c, alGuardar } = await montar();
    await cambiar(c.querySelector("#cuenta-pais")!, "MX");
    await cambiar(campo(c, "clabe")!, "032180000118359719");
    await cambiar(campo(c, "address.city")!, "Ciudad de México");
    await cambiar(campo(c, "address.firstLine")!, "Av. Reforma 1");
    await cambiar(campo(c, "address.postCode")!, "06600");
    await cambiar(c.querySelector("#cuenta-titular")!, "Marta Ruiz");
    await salir(c.querySelector("#cuenta-titular")!);
    await enviar(c);
    expect(altas()).toHaveLength(1);
    expect(altas()[0]![1]).toEqual({
      metodo: "BANK",
      pais: "MX",
      moneda: "MXN",
      tipo: "mexican",
      valores: {
        "address.country": "MX",
        clabe: "032180000118359719",
        "address.city": "Ciudad de México",
        "address.firstLine": "Av. Reforma 1",
        "address.postCode": "06600",
      },
      titular: "Marta Ruiz",
    });
    expect(alGuardar).toHaveBeenCalledOnce();
  });

  it("reemplazando, es un PUT al método; y el error del servidor se dice", async () => {
    mocks.put.mockResolvedValueOnce({
      ok: false,
      status: 400,
      code: "CUENTA_CAMPOS",
      data: {
        error: { code: "CUENTA_CAMPOS", message: "Revisa estos datos de tu cuenta: CLABE." },
      },
    });
    const { c, alGuardar } = await montar("m1");
    await cambiar(c.querySelector("#cuenta-pais")!, "MX");
    await cambiar(campo(c, "clabe")!, "032180000118359719");
    await cambiar(campo(c, "address.city")!, "Ciudad de México");
    await cambiar(campo(c, "address.firstLine")!, "Av. Reforma 1");
    await cambiar(campo(c, "address.postCode")!, "06600");
    await cambiar(c.querySelector("#cuenta-titular")!, "Marta Ruiz");
    await enviar(c);
    expect(mocks.put.mock.calls[0]?.[0]).toBe("/api/metodos-pago/m1");
    expect(screen.getByRole("alert").textContent).toBe("Revisa estos datos de tu cuenta: CLABE.");
    expect(alGuardar).not.toHaveBeenCalled();

    mocks.put.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await enviar(c);
    expect(screen.getByRole("alert").textContent).toBe(es.cobros.errorGuardar);
  });
});

describe("lo que Wise no puede hacer, se dice", () => {
  it("un país sin ninguna moneda en Wise: la frase, sin moneda, sin tipos y sin guardar", async () => {
    const { c } = await montar();
    await cambiar(c.querySelector("#cuenta-pais")!, "VE");
    const aviso = c.querySelector("[data-pais-sin-wise]");
    expect(aviso?.textContent).toBe(es.cobros.paisSinWise);
    expect(es.cobros.paisSinWise).toContain("dónde está tu banco, no dónde vives");
    // Nada más que rellenar, ni una petición de requisitos a ciegas.
    expect(c.querySelector('input[name="cuenta-moneda"]')).toBeNull();
    expect(c.querySelector('button[type="submit"]')).toBeNull();
    expect(mocks.get.mock.calls.filter(([u]) => String(u).includes("requisitos"))).toHaveLength(0);
    // Y elegir el país de otro banco lo quita.
    await cambiar(c.querySelector("#cuenta-pais")!, "MX");
    expect(c.querySelector("[data-pais-sin-wise]")).toBeNull();
  });

  it("España: un IBAN con una cifra cambiada dice que falta o sobra un número, y no se manda", async () => {
    const { c } = await montar();
    await cambiar(c.querySelector("#cuenta-pais")!, "ES");
    // EUR trae dos tipos: el IBAN es «Dentro de Europa».
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Dentro de Europa"));
    });
    await cambiar(campo(c, "IBAN")!, "ES9121000418450200051333");
    await enviar(c);
    expect(altas()).toHaveLength(0);
    expect(c.textContent).toContain(es.cobros.campo_IBAN);
  });
});

describe("si Wise o la red no responden", () => {
  it("la API dice 503: su frase, y ningún botón de guardar", async () => {
    mocks.get.mockResolvedValueOnce({
      ok: false,
      status: 503,
      code: "WISE_NO_DISPONIBLE",
      data: { error: { code: "WISE_NO_DISPONIBLE", message: es.api.wiseNoDisponible } },
    });
    const { c } = await montar();
    expect(screen.getByRole("alert").textContent).toBe(es.api.wiseNoDisponible);
    expect(c.querySelector('button[type="submit"]')).toBeNull();
  });

  it("la red cae al abrir: se dice, y no se queda en «Cargando…»", async () => {
    mocks.get.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { c } = await montar();
    expect(screen.getByRole("alert").textContent).toBe(es.cobros.errorCargarFormulario);
    expect(c.textContent).not.toContain(es.cobros.cargandoFormulario);
  });
});

/**
 * `TextoConSoporte` / `EnlaceSoporte` PINTADOS DE VERDAD (PBC), con el módulo REAL (la preparación de los
 * tests de render lo envuelve en un proveedor; aquí se usa el de verdad, también para ver que sin
 * proveedor falla en alto).
 *
 *  - El hueco `{soporte}` del diccionario y la dirección que ya trae la API se pintan IGUAL: un `<a>` con
 *    `mailto:` y el asunto del caso, y la dirección como texto del enlace.
 *  - Una frase sin ninguna de las dos sale tal cual (se puede pasar cualquier mensaje de error).
 *  - Sin `SoporteProvider`, error: un «escríbenos» sin dirección es justo lo que esto cierra.
 *  - Una frase que llega DENTRO de otra con formato (`enlazarSoporte`) también se enlaza.
 *
 * Para romperlo: devolver la frase sin cortar en `TextoConSoporte` (rojo: no hay `<a>`), o quitar el
 * asunto del `mailto:` (rojo: el `href`).
 */
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { datosSoportePrueba, EMAIL_SOPORTE_PRUEBA } from "../helpers/soporte-prueba";

const real = await vi.importActual<typeof import("../../src/components/soporte")>(
  "../../src/components/soporte",
);
const { SoporteProvider, TextoConSoporte } = real;

function conProveedor(nodo: React.ReactNode) {
  return render(<SoporteProvider datos={datosSoportePrueba}>{nodo}</SoporteProvider>);
}

const HREF_BORRAR = `mailto:${EMAIL_SOPORTE_PRUEBA}?subject=${encodeURIComponent("Borrar mi cuenta")}`;

describe("TextoConSoporte", () => {
  it("el hueco del diccionario se pinta como enlace mailto con el asunto del caso", () => {
    const { container } = conProveedor(
      <p>
        <TextoConSoporte
          texto="Escríbenos a {soporte} y lo hacemos contigo."
          caso="BORRAR_CUENTA"
        />
      </p>,
    );
    const a = container.querySelector("a")!;
    expect(a.getAttribute("href")).toBe(HREF_BORRAR);
    expect(a.textContent).toBe(EMAIL_SOPORTE_PRUEBA);
    expect(container.textContent).toBe(
      `Escríbenos a ${EMAIL_SOPORTE_PRUEBA} y lo hacemos contigo.`,
    );
  });

  it("la dirección que ya trae la API (rellenada en el servidor) se enlaza igual", () => {
    const { container } = conProveedor(
      <TextoConSoporte texto={`Escríbenos a ${EMAIL_SOPORTE_PRUEBA}.`} caso="BORRAR_CUENTA" />,
    );
    expect(container.querySelectorAll("a")).toHaveLength(1);
    expect(container.querySelector("a")!.getAttribute("href")).toBe(HREF_BORRAR);
  });

  it("una frase sin hueco ni dirección sale tal cual, sin enlace", () => {
    const { container } = conProveedor(
      <TextoConSoporte texto="La contraseña no es correcta." caso="GENERAL" />,
    );
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toBe("La contraseña no es correcta.");
  });

  it("sin proveedor, falla en alto", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() =>
      render(<TextoConSoporte texto="Escríbenos a {soporte}." caso="GENERAL" />),
    ).toThrow(/SoporteProvider/);
  });
});

describe("enlazarSoporte", () => {
  it("enlaza la frase que llega como parámetro de otra con formato", async () => {
    const { enlazarSoporte } = await import("../../src/components/soporte-nodos");
    // Como lo deja `tRico`: el texto de dentro del `<span>` es UNA cadena. (El `TextoConSoporte` que
    // usa `enlazarSoporte` es el de la preparación, ya con su proveedor.)
    const plano = (
      <>
        <span className="text-text">{"Escríbenos a {soporte} y lo vemos contigo."}</span>
        {" El importe volvió."}
      </>
    );
    const { container } = render(enlazarSoporte(plano, "COBRO"));
    const a = container.querySelector("span.text-text a")!;
    expect(a.getAttribute("href")).toContain(`mailto:${EMAIL_SOPORTE_PRUEBA}`);
    expect(container.textContent).toBe(
      `Escríbenos a ${EMAIL_SOPORTE_PRUEBA} y lo vemos contigo. El importe volvió.`,
    );
  });
});

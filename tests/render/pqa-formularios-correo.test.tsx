/**
 * LOS FORMULARIOS DE CORREO SIN SESIÓN (PQA, punto 7) — render real.
 *
 *  - /recuperar: tras enviar, «Revisa tu correo» sale UNA vez (salía en el titular y otra vez dentro).
 *  - /borrar-cuenta: tras enviar, la respuesta NO afirma que la cuenta exista (la API ya no lo hacía;
 *    la pantalla decía «Te hemos mandado el enlace»). Desde Ajustes, con sesión y tu propio correo, sí.
 *  - Los dos campos de correo se encuentran por su ETIQUETA (`getByLabelText`), no por el placeholder:
 *    es el nombre que lee un lector de pantalla. Medido además con el árbol de accesibilidad de Chrome
 *    (nombre desde `<label for>`), ver la entrega.
 *
 * Para romperlo: volver a poner «Revisa tu correo.» en `recuperar.hecho`, o pintar `enlaceEnviado` sin
 * mirar `emailFijo` (rojo).
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { es } from "@/textos/es";

vi.mock("@/lib/cliente-http", () => ({
  postJson: vi.fn(async () => ({ ok: true, status: 200, data: {} })),
}));

import { FormularioRecuperar } from "@/app/recuperar/formulario-recuperar";
import { PedirEnlaceBaja } from "@/components/baja/formulario-baja";

/** Cuántas veces aparece `aguja` en `pajar`. */
const veces = (pajar: string, aguja: string) => pajar.split(aguja).length - 1;

describe("/recuperar", () => {
  it("el campo se nombra por su etiqueta, y tras enviar «Revisa tu correo» sale una sola vez", async () => {
    render(<FormularioRecuperar />);
    const campo = screen.getByLabelText(es.formAcceso.correo);
    expect(campo.id).toBe("recuperar-email");
    fireEvent.change(campo, { target: { value: "alguien@x.test" } });
    fireEvent.submit(campo.closest("form")!);

    const aviso = await screen.findByRole("status");
    expect(veces(aviso.textContent ?? "", "Revisa tu correo")).toBe(1);
    expect(aviso.textContent).toContain(es.recuperar.hecho);
  });
});

describe("/borrar-cuenta", () => {
  it("sin sesión: el campo se nombra por su etiqueta y la respuesta no afirma que la cuenta exista", async () => {
    render(<PedirEnlaceBaja emailFijo={null} />);
    const campo = screen.getByLabelText(es.formAcceso.correo);
    expect(campo.id).toBe("baja-correo");
    fireEvent.change(campo, { target: { value: "alguien@x.test" } });
    fireEvent.submit(campo.closest("form")!);

    const aviso = await screen.findByRole("status");
    expect(aviso.textContent).toBe(es.borrarCuenta.enlaceEnviadoSiExiste);
    expect(aviso.textContent).not.toContain(es.borrarCuenta.enlaceEnviado);
  });

  it("desde Ajustes, con su propio correo, sí lo afirma", async () => {
    render(<PedirEnlaceBaja emailFijo="yo@x.test" />);
    fireEvent.submit(screen.getByRole("button").closest("form")!);
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(es.borrarCuenta.enlaceEnviado),
    );
  });
});

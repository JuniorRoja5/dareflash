/**
 * LA PUERTA DE IDENTIDAD, PURA, Y SU CONFIGURACIÓN (PV1, 4 dic).
 *
 *  1. `habilitacionIdentidad`: apagada, todo pasa; encendida, SOLO una aprobación explícita del mismo
 *     entorno y sin `identidadMenorEn`. MENOR gana a todo; sin configuración, NO_DISPONIBLE; una
 *     aprobación de sandbox con DIDIT_ENTORNO=live, o sin entorno, es SIN_VERIFICAR.
 *  2. `verificacionDisponible`: exige las cinco variables de Didit y `PAGOS_SECRET`; la sexta
 *     (el secreto anterior del webhook) no cuenta.
 *  3. El cifrado por dominio: un dato fijado de antemano con `pagos.v1` (generado con el código de
 *     ANTES de parametrizar la clave) se sigue descifrando igual; el nombre verificado va en otro
 *     dominio y no se descifra como dato de pago, ni al revés.
 *
 * Para romperlo: dejar pasar una aprobación de otro entorno (rojo 1); que `identidadMenorEn` no gane
 * (rojo 1); quitar una variable del `verificacionDisponible` (rojo 2); cambiar la derivación de
 * `pagos.v1` (rojo 3); cifrar el nombre en el dominio de pagos (rojo 3).
 */
import { describe, expect, it, vi } from "vitest";

import {
  type ConfigIdentidad,
  type FilaIdentidad,
  habilitacionIdentidad,
} from "../src/lib/identidad-verificada";

const H = vi.hoisted(() => ({ env: {} as Record<string, string | undefined> }));
vi.mock("@/config/env", () => ({
  get env() {
    return H.env;
  },
}));

const { verificacionDisponible } = await import("../src/server/identidad-verificada");
const cifrado = await import("../src/server/security/cifrado-pagos");
const { falso } = await import("./helpers/valores-falsos");

const SIN: FilaIdentidad = {
  identidadAprobadaId: null,
  identidadAprobadaEntorno: null,
  identidadMenorEn: null,
  identidadDuplicadaEn: null,
};
const APROBADA_LIVE: FilaIdentidad = {
  ...SIN,
  identidadAprobadaId: "v1",
  identidadAprobadaEntorno: "live",
};
const APROBADA_SANDBOX: FilaIdentidad = {
  ...SIN,
  identidadAprobadaId: "v1",
  identidadAprobadaEntorno: "sandbox",
};
const ENCENDIDA_LIVE: ConfigIdentidad = { exigida: true, disponible: true, entorno: "live" };

describe("habilitacionIdentidad", () => {
  it("apagada: todo pasa, también sin verificar y también un menor", () => {
    const apagada = { ...ENCENDIDA_LIVE, exigida: false };
    for (const fila of [
      SIN,
      APROBADA_SANDBOX,
      { ...APROBADA_LIVE, identidadMenorEn: new Date() },
    ]) {
      expect(habilitacionIdentidad(fila, apagada)).toEqual({
        participa: true,
        cobra: true,
        motivo: null,
      });
    }
  });

  it("encendida: una aprobación del mismo entorno habilita", () => {
    expect(habilitacionIdentidad(APROBADA_LIVE, ENCENDIDA_LIVE)).toEqual({
      participa: true,
      cobra: true,
      motivo: null,
    });
  });

  it("sin aprobación → SIN_VERIFICAR", () => {
    expect(habilitacionIdentidad(SIN, ENCENDIDA_LIVE).motivo).toBe("SIN_VERIFICAR");
  });

  it("una aprobación de sandbox con DIDIT_ENTORNO=live no habilita (y se presenta como SIN_VERIFICAR)", () => {
    expect(habilitacionIdentidad(APROBADA_SANDBOX, ENCENDIDA_LIVE)).toEqual({
      participa: false,
      cobra: false,
      motivo: "SIN_VERIFICAR",
    });
  });

  it("una aprobación SIN entorno no habilita", () => {
    expect(
      habilitacionIdentidad({ ...APROBADA_LIVE, identidadAprobadaEntorno: null }, ENCENDIDA_LIVE)
        .motivo,
    ).toBe("SIN_VERIFICAR");
  });

  it("MENOR gana a una aprobación, y también a la falta de configuración", () => {
    const menor = { ...APROBADA_LIVE, identidadMenorEn: new Date() };
    expect(habilitacionIdentidad(menor, ENCENDIDA_LIVE).motivo).toBe("MENOR");
    expect(habilitacionIdentidad(menor, { ...ENCENDIDA_LIVE, disponible: false }).motivo).toBe(
      "MENOR",
    );
  });

  it("PDC: el documento en otra cuenta viva gana a una aprobación (y a la falta de configuración)", () => {
    const duplicada = { ...APROBADA_LIVE, identidadDuplicadaEn: new Date() };
    expect(habilitacionIdentidad(duplicada, ENCENDIDA_LIVE)).toEqual({
      participa: false,
      cobra: false,
      motivo: "DOCUMENTO_EN_OTRA_CUENTA",
    });
    expect(habilitacionIdentidad(duplicada, { ...ENCENDIDA_LIVE, disponible: false }).motivo).toBe(
      "DOCUMENTO_EN_OTRA_CUENTA",
    );
    // MENOR sigue ganando: es definitivo.
    expect(
      habilitacionIdentidad({ ...duplicada, identidadMenorEn: new Date() }, ENCENDIDA_LIVE).motivo,
    ).toBe("MENOR");
  });

  it("sin configuración (o sin entorno) → NO_DISPONIBLE, incluso con aprobación", () => {
    expect(
      habilitacionIdentidad(APROBADA_LIVE, { ...ENCENDIDA_LIVE, disponible: false }).motivo,
    ).toBe("NO_DISPONIBLE");
    expect(habilitacionIdentidad(APROBADA_LIVE, { ...ENCENDIDA_LIVE, entorno: null }).motivo).toBe(
      "NO_DISPONIBLE",
    );
  });
});

describe("verificacionDisponible", () => {
  const COMPLETA = () => ({
    DIDIT_API_KEY: falso("didit-api"),
    DIDIT_WORKFLOW_ID: "workflow-de-prueba",
    DIDIT_WEBHOOK_SECRET: falso("didit-webhook"),
    DIDIT_ENTORNO: "sandbox",
    DIDIT_APP_ID: "app-de-prueba",
    PAGOS_SECRET: falso("pagos-identidad-disponible-de-cuarenta-car"),
  });

  it("con las cinco de Didit y PAGOS_SECRET, sí", () => {
    H.env = COMPLETA();
    expect(verificacionDisponible()).toBe(true);
  });

  it.each([
    "DIDIT_API_KEY",
    "DIDIT_WORKFLOW_ID",
    "DIDIT_WEBHOOK_SECRET",
    "DIDIT_ENTORNO",
    "DIDIT_APP_ID",
    "PAGOS_SECRET",
  ])("sin %s, no", (falta) => {
    H.env = { ...COMPLETA(), [falta]: undefined };
    expect(verificacionDisponible()).toBe(false);
  });

  it("el secreto ANTERIOR del webhook no cuenta (solo existe durante una rotación)", () => {
    H.env = { ...COMPLETA(), DIDIT_WEBHOOK_SECRET_ANTERIOR: undefined };
    expect(verificacionDisponible()).toBe(true);
  });
});

describe("el cifrado por dominio", () => {
  /** Generado con `cifrarDatoDePago` ANTES de parametrizar `clave()` (PV1), con este mismo secreto. */
  const ETIQUETA_FIJA = "pagos-secreto-cifrado-fijo-pv1-de-cuarenta";
  const CIFRADO_ANTES =
    "v1:n7Zbwc0wftUpxPni:15QLJBkcuhBRJ5hBBU2HKw:0OwBsNpuLo6CZhl8_gW_RW5QxniHG2mxVm0hRhtMBi4rUxXLl0V7ZKfwcxsTHxTMB2nWc3sT2sNoYA";
  const CLARO = JSON.stringify({ iban: "ES9121000418450200051332", titular: "Marta Ruiz" });

  it("un dato cifrado con `pagos.v1` antes del cambio se sigue descifrando igual", () => {
    H.env = { PAGOS_SECRET: falso(ETIQUETA_FIJA) };
    expect(cifrado.descifrarDatoDePago(CIFRADO_ANTES)).toBe(CLARO);
  });

  it("el nombre verificado va y vuelve en su dominio", () => {
    H.env = { PAGOS_SECRET: falso(ETIQUETA_FIJA) };
    const c = cifrado.cifrarNombreVerificado("Marta Ruiz Gómez");
    expect(c).not.toContain("Marta");
    expect(cifrado.descifrarNombreVerificado(c)).toBe("Marta Ruiz Gómez");
  });

  it("y los dominios no se cruzan: identidad no se descifra como pago, ni al revés", () => {
    H.env = { PAGOS_SECRET: falso(ETIQUETA_FIJA) };
    expect(() => cifrado.descifrarDatoDePago(cifrado.cifrarNombreVerificado("Marta"))).toThrow();
    expect(() => cifrado.descifrarNombreVerificado(cifrado.cifrarDatoDePago("Marta"))).toThrow();
  });

  it("sin PAGOS_SECRET, cifrar el nombre lanza (y la puerta se cierra: ver verificacionDisponible)", () => {
    H.env = {};
    expect(() => cifrado.cifrarNombreVerificado("Marta")).toThrow();
  });
});

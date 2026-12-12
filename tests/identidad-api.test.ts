/**
 * LA PUERTA DE IDENTIDAD, DICHA POR LA API (PV1, 4 dic): cada motivo con UN código, UN estado y UN
 * texto, en un solo sitio (`server/http/identidad-api`). La subida a un reto y las rutas del dinero
 * lo usan las dos; aquí se fija qué dice.
 *
 * Para romperlo: cambiar un código, un estado o un texto (rojo con su caso).
 */
import { describe, expect, it } from "vitest";

import { es } from "@/textos/es";

import { rechazoIdentidad } from "../src/server/http/identidad-api";
import { textosApiEnCastellano } from "../src/server/http/textos-api";

const t = textosApiEnCastellano();
const ver = async (r: Response) => ({ status: r.status, cuerpo: await r.json() });

describe("rechazoIdentidad", () => {
  it.each([
    ["SIN_VERIFICAR", "participar", 403, "VERIFICACION_REQUERIDA", es.api.verificacionRequerida],
    [
      "SIN_VERIFICAR",
      "cobrar",
      403,
      "COBRO_REQUIERE_VERIFICACION",
      es.api.cobroRequiereVerificacion,
    ],
    ["MENOR", "participar", 403, "IDENTIDAD_NO_HABILITADA", es.api.identidadNoHabilitada],
    ["MENOR", "cobrar", 403, "IDENTIDAD_NO_HABILITADA", es.api.identidadNoHabilitada],
    [
      "NO_DISPONIBLE",
      "participar",
      503,
      "VERIFICACION_NO_DISPONIBLE",
      es.api.verificacionNoDisponible,
    ],
    ["NO_DISPONIBLE", "cobrar", 503, "VERIFICACION_NO_DISPONIBLE", es.api.verificacionNoDisponible],
  ] as const)("%s al %s → %i %s", async (motivo, intento, status, code, message) => {
    expect(await ver(rechazoIdentidad(t, motivo, intento))).toEqual({
      status,
      cuerpo: { error: { code, message } },
    });
  });

  it("los textos son los acordados (4 dic)", () => {
    expect(es.api.verificacionRequerida).toBe(
      "Para participar en retos con premio tienes que verificar tu identidad. Solo se hace una vez.",
    );
    expect(es.api.cobroRequiereVerificacion).toBe(
      "Para cobrar tienes que verificar tu identidad. Solo se hace una vez.",
    );
    expect(es.api.verificacionNoDisponible).toBe(
      "La verificación de identidad no está disponible ahora mismo. Vuelve a intentarlo más tarde.",
    );
    // Con la dirección de soporte (PBC, 12 dic): `{soporte}` la pone quien pinta (`lib/soporte`).
    expect(es.api.identidadNoHabilitada).toBe(
      "No podemos dejarte participar en retos con premio ni cobrar. Si crees que es un error, escríbenos a {soporte}.",
    );
  });
});

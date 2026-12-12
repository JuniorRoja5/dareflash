/**
 * LA DIRECCIÓN DE SOPORTE DE LOS TESTS (PBC): un dominio reservado (`.test`) y los asuntos del
 * castellano, sacados del diccionario (no escritos otra vez).
 */
import type { DatosSoporte } from "../../src/components/soporte";
import { CASOS_SOPORTE, type CasoSoporte } from "../../src/lib/soporte";
import { es } from "../../src/textos/es";
import { crearT } from "../../src/textos/plantilla";

export const EMAIL_SOPORTE_PRUEBA = "soporte@ejemplo.test";

const t = crearT(es.soporte, "es");

export const datosSoportePrueba: DatosSoporte = {
  email: EMAIL_SOPORTE_PRUEBA,
  asuntos: Object.fromEntries(CASOS_SOPORTE.map((c) => [c, t(`asunto_${c}`)])) as Record<
    CasoSoporte,
    string
  >,
};

/**
 * LA PUERTA DE IDENTIDAD, DICHA POR LA API (PV1) — server-only.
 *
 * Cada motivo de `habilitacionIdentidad` (`lib/identidad-verificada`) tiene UN código y UN texto, y
 * se dicen AQUÍ y en ningún otro sitio: la subida a un reto y las tres rutas del dinero responden lo
 * mismo para lo mismo. El código lo lee el cliente; el texto, la persona.
 *
 *  - `SIN_VERIFICAR` → 403 `VERIFICACION_REQUERIDA` al participar, `COBRO_REQUIERE_VERIFICACION` al
 *    cobrar (lo que tiene que hacer es lo mismo, verificarse; lo que intentaba no).
 *  - `MENOR` → 403 `IDENTIDAD_NO_HABILITADA`. Sin decir por qué: es definitivo, y lo revisa una persona.
 *  - `DOCUMENTO_EN_OTRA_CUENTA` (PDC) → 403 `DOCUMENTO_EN_OTRA_CUENTA`, diciendo por qué y con
 *    {soporte}: la persona puede tener una explicación (es su documento y la otra cuenta no es suya).
 *  - `NO_DISPONIBLE` → 503 `VERIFICACION_NO_DISPONIBLE`: falta configuración NUESTRA, no es culpa de
 *    nadie y se arregla sola cuando esté puesta.
 */
import "server-only";

import type { MotivoIdentidad } from "@/lib/identidad-verificada";

import { apiError } from "./api";
import type { TApi } from "./textos-api";

export function rechazoIdentidad(
  t: TApi,
  motivo: MotivoIdentidad,
  intento: "participar" | "cobrar",
): Response {
  switch (motivo) {
    case "NO_DISPONIBLE":
      return apiError("VERIFICACION_NO_DISPONIBLE", t("verificacionNoDisponible"), 503);
    case "MENOR":
      return apiError("IDENTIDAD_NO_HABILITADA", t("identidadNoHabilitada"), 403);
    case "DOCUMENTO_EN_OTRA_CUENTA":
      return apiError("DOCUMENTO_EN_OTRA_CUENTA", t("documentoEnOtraCuenta"), 403);
    case "SIN_VERIFICAR":
      return intento === "participar"
        ? apiError("VERIFICACION_REQUERIDA", t("verificacionRequerida"), 403)
        : apiError("COBRO_REQUIERE_VERIFICACION", t("cobroRequiereVerificacion"), 403);
  }
}

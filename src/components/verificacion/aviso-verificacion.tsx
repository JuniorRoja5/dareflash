"use client";

import { useTextos } from "@/components/textos-provider";
import { Boton } from "@/components/ui/boton";
import { enlaceVerificacion } from "@/lib/verificacion-vista";

/**
 * «TIENES QUE VERIFICARTE» + EL BOTÓN QUE LLEVA A /verificacion (PV3). UN solo componente para los tres
 * caminos que lo piden: el reto al entrar a participar (lo dice `GET /api/verificacion/estado`), la
 * subida que la API rechaza con `VERIFICACION_REQUERIDA` y el monedero con
 * `COBRO_REQUIERE_VERIFICACION`. El enlace sale de `enlaceVerificacion` (con `siguiente` solo si es
 * seguro), así que los tres vuelven igual.
 *
 * `mensaje` es la frase del SERVIDOR (la de la respuesta, o la misma clave de `api` resuelta en la
 * página): aquí no se escribe ninguna.
 *
 * `principal` solo donde este botón OCUPA el sitio de la acción de la pantalla (el «Participar» del
 * reto). Donde convive con otra acción de `--df-action` (el modal de subida, el monedero), va
 * secundario: un verde por pantalla (MARCA.md).
 */
export function AvisoVerificacion({
  mensaje,
  siguiente,
  principal = false,
}: {
  mensaje: string;
  siguiente: string | null;
  principal?: boolean;
}) {
  const t = useTextos("verificacion");
  return (
    <div data-aviso-verificacion>
      <p role="status" className="text-sm text-text">
        {mensaje}
      </p>
      <Boton
        href={enlaceVerificacion(siguiente)}
        variante={principal ? "principal" : "secundario"}
        className={principal ? "mt-3 w-full py-3.5" : "mt-3 w-full py-3 sm:w-auto sm:px-6"}
      >
        {t("verificarMiIdentidad")}
      </Boton>
    </div>
  );
}

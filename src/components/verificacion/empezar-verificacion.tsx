"use client";

import { TextoConSoporte } from "@/components/soporte";
import { useState } from "react";

import { useTextos } from "@/components/textos-provider";
import { Boton } from "@/components/ui/boton";
import { mensajeDe, postJsonCsrf } from "@/lib/cliente-http";
import { esRutaLocalSegura } from "@/lib/ruta-siguiente";

/**
 * EL BOTÓN QUE ABRE LA VERIFICACIÓN EN DIDIT (PV3) — el ÚNICO de `--df-action` de su pantalla.
 *
 * `POST /api/verificacion/sesion` con `{ siguiente }` y, con la `url` que devuelve, `location.assign`.
 * NUNCA un `<form>`: la CSP tiene `form-action 'self'`, que en Chrome cubre también la redirección de
 * después de enviar un formulario, y la página de Didit es otro origen. Y no el router: no puede salir
 * del sitio.
 *
 * `siguiente` solo viaja si es una ruta local segura (el servidor lo vuelve a comprobar al guardarlo).
 * Un rechazo pinta el mensaje del SERVIDOR (como `modal-subida`): sin intentos, menor, ya verificado,
 * 429… El fallo de red, la frase de «no se pudo abrir» de la API, que llega por prop.
 *
 * `reintentar`: tras una verificación RECHAZADA (con intentos) el botón dice «Volver a intentarlo»;
 * «Empezar la verificación» es para la primera vez y para la que caducó o se abandonó.
 *
 * `continuar` (PQA-2): con una sesión a medias, «Continuar la verificación». Es la MISMA llamada: Didit
 * devuelve la sesión sin terminar en vez de abrir otra, así que no gasta otro intento.
 */
export function EmpezarVerificacion({
  siguiente,
  textoSinConexion,
  reintentar = false,
  continuar = false,
}: {
  siguiente: string | null;
  /** `api.verificacionNoAbre`. */
  textoSinConexion: string;
  reintentar?: boolean;
  continuar?: boolean;
}) {
  const t = useTextos("verificacion");
  const [abriendo, setAbriendo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const empezar = async () => {
    setError(null);
    setAbriendo(true);
    try {
      const r = await postJsonCsrf<{ url?: string }>(
        "/api/verificacion/sesion",
        esRutaLocalSegura(siguiente) ? { siguiente } : {},
      );
      if (r.ok && typeof r.data.url === "string") {
        // A Didit. `abriendo` se queda: la pestaña se va, y un segundo clic abriría otra sesión.
        window.location.assign(r.data.url);
        return;
      }
      setError(mensajeDe(r.data) || textoSinConexion);
    } catch {
      setError(textoSinConexion);
    }
    setAbriendo(false);
  };

  return (
    <div>
      <Boton
        variante="principal"
        className="w-full py-3.5 sm:w-auto sm:px-8"
        disabled={abriendo}
        aria-busy={abriendo}
        onClick={() => void empezar()}
      >
        {continuar ? t("continuarVerificacion") : reintentar ? t("reintentar") : t("empezar")}
      </Boton>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-alarm">
          {/* Sin intentos o menor, la frase pide escribir: la dirección como enlace (PBC). */}
          <TextoConSoporte texto={error} caso="IDENTIDAD" />
        </p>
      ) : null}
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";

import {
  VERIFICACION_VUELTA_SONDEO_MAX_MS,
  VERIFICACION_VUELTA_SONDEO_MS,
} from "@/config/constants";
import { getJson } from "@/lib/cliente-http";
import {
  type EstadoVerificacionPersona,
  type FrasesIdentidadApi,
  vistaDeVuelta,
  vueltaSigueComprobando,
} from "@/lib/verificacion-vista";

import { PanelVerificacion, type VistaPanel } from "../panel-verificacion";

/**
 * EL SONDEO DE LA VUELTA DE DIDIT (PV3). Pregunta `GET /api/verificacion/estado` cada
 * `VERIFICACION_VUELTA_SONDEO_MS`, como mucho `VERIFICACION_VUELTA_SONDEO_MAX_MS`, y para en cuanto hay
 * algo decidido que enseñar (`vistaDeVuelta`). Agotado el tiempo, «te avisamos»: el aviso y el correo
 * los manda el job cuando llegue el resultado, esté o no esta página abierta.
 *
 * No lee la URL: el `status` que añade Didit no decide nada (lo decide el servidor). Un fallo de red
 * no concluye nada: se vuelve a preguntar en la siguiente vuelta.
 */
export function SondeoVuelta({ frases }: { frases: FrasesIdentidadApi }) {
  const [vista, setVista] = useState<VistaPanel>("comprobando");
  const [estado, setEstado] = useState<EstadoVerificacionPersona | null>(null);

  useEffect(() => {
    let vivo = true;
    const hasta = Date.now() + VERIFICACION_VUELTA_SONDEO_MAX_MS;
    let espera: ReturnType<typeof setTimeout> | undefined;

    const preguntar = async () => {
      const r = await getJson<EstadoVerificacionPersona>("/api/verificacion/estado").catch(
        () => null,
      );
      if (!vivo) return;
      if (r?.ok) {
        const v = vistaDeVuelta(r.data);
        setEstado(r.data);
        if (!vueltaSigueComprobando(v)) {
          setVista(v);
          return;
        }
      }
      if (Date.now() + VERIFICACION_VUELTA_SONDEO_MS > hasta) {
        setVista("teAvisamos");
        return;
      }
      espera = setTimeout(() => void preguntar(), VERIFICACION_VUELTA_SONDEO_MS);
    };
    void preguntar();
    return () => {
      vivo = false;
      if (espera) clearTimeout(espera);
    };
  }, []);

  return (
    <PanelVerificacion
      vista={vista}
      intentosRestantes={estado?.intentosRestantes ?? 0}
      siguiente={estado?.siguiente ?? null}
      frases={frases}
    />
  );
}

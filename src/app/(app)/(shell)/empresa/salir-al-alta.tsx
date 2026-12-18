"use client";

import { Boton } from "@/components/ui/boton";

import { useCerrarSesion, useFrasesSalir } from "../usar-cerrar-sesion";

/**
 * CERRAR SESIÓN Y IR AL ALTA DE EMPRESA (PQA-2, punto 8). El alta crea una cuenta NUEVA con otro correo;
 * con la sesión de participante abierta, quien la terminara seguiría dentro de la cuenta vieja. Por eso
 * el botón cierra la sesión primero (la misma puerta que el menú: POST con CSRF + navegación dura) y
 * solo entonces abre `/empezar/empresa`.
 */
export function SalirAlAlta({ texto }: { texto: string }) {
  const { salir, cargando, error } = useCerrarSesion(useFrasesSalir(), "/empezar/empresa");
  return (
    <div>
      <Boton
        variante="principal"
        disabled={cargando}
        onClick={() => void salir()}
        data-salir-al-alta=""
      >
        {texto}
      </Boton>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-alarm">
          {error}
        </p>
      ) : null}
    </div>
  );
}

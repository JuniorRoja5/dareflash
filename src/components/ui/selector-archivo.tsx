"use client";

import { useState } from "react";

/**
 * ELEGIR UN ARCHIVO sin el botón nativo del navegador (PQA-2, punto 7, hallazgo 32).
 *
 * El `<input type="file">` a secas pinta su botón y su «ningún archivo» en el idioma DEL NAVEGADOR, no
 * en el de la página: en /en/empresa/retos/nuevo salía «Seleccionar archivo» o «Choose File» según el
 * equipo, y no hay CSS que lo traduzca. Aquí el input sigue ahí (es el que envía el archivo y el que
 * recibe el foco con el teclado), oculto con `sr-only`; lo que se ve es una etiqueta con aspecto de
 * botón y el nombre del archivo elegido, con los textos que manda quien lo usa.
 *
 * El foco: el input oculto es el que lo recibe, así que el anillo se pinta en la etiqueta con `peer`.
 * La envoltura es `relative` para que el `sr-only` (absoluto) no se escape a la página (ver
 * `avatar-sin-estirar` / la barra desplazable: un sr-only sin ancla desplaza la página entera).
 */
export function SelectorArchivo({
  id,
  accept,
  textoBoton,
  textoSinArchivo,
  alElegir,
}: {
  id: string;
  accept: string;
  /** Lo que dice el botón visible («Elegir imagen»). */
  textoBoton: string;
  /** Lo que se lee al lado mientras no hay archivo («Ningún archivo elegido»). */
  textoSinArchivo: string;
  alElegir: (archivo: File | null) => void;
}) {
  const [nombre, setNombre] = useState<string | null>(null);
  const idNombre = `${id}-nombre`;
  return (
    <div className="relative flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <input
        id={id}
        type="file"
        accept={accept}
        className="peer sr-only"
        aria-describedby={idNombre}
        onChange={(e) => {
          const archivo = e.target.files?.[0] ?? null;
          setNombre(archivo?.name ?? null);
          alElegir(archivo);
        }}
      />
      <label
        htmlFor={id}
        data-selector-archivo-boton=""
        className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center rounded-sm border border-line bg-raised px-4 text-sm font-semibold text-text transition-colors duration-150 ease-mechanical peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-text hover:bg-surface"
      >
        {textoBoton}
      </label>
      <span
        id={idNombre}
        data-selector-archivo-nombre=""
        className={`min-w-0 truncate text-sm ${nombre ? "text-text" : "text-text-dim"}`}
      >
        {nombre ?? textoSinArchivo}
      </span>
    </div>
  );
}

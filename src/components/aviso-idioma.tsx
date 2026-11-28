"use client";

import { useEffect, useState } from "react";

import { useIrAIdioma } from "@/components/enlace";
import type { Idioma } from "@/lib/formato";

/**
 * EL AVISO «ESTA PÁGINA ESTÁ EN OTRO IDIOMA» (Fase 11 · P5c1). Sale cuando la URL y la preferencia de
 * quien mira no coinciden (alguien con preferencia `en` abre un enlace en castellano), en el idioma de
 * la PREFERENCIA: los textos llegan ya escritos del servidor (`AvisoIdiomaServidor`).
 *
 * PROPONE, NUNCA REDIRIGE: la URL manda. Cambiar solo ocurre si se pulsa «¿Cambiar a…?», y entonces es
 * la misma página en el otro idioma (`useIrAIdioma`). Lo fija `tests/selector-idioma`: la navegación
 * vive solo en el `onClick`.
 *
 * SE CIERRA Y SE RECUERDA CERRADO PARA ESTA SESIÓN DEL NAVEGADOR (`sessionStorage`): la siguiente vez que
 * se abra el navegador vuelve a proponerlo. Empieza OCULTO y se enseña tras mirar el almacén, para que
 * el HTML del servidor y el primer render del cliente coincidan; como flota (`fixed`), no empuja nada.
 */
export const CLAVE_AVISO_IDIOMA_CERRADO = "df-aviso-idioma-cerrado";

export function AvisoIdioma({
  destino,
  texto,
  cambiar,
  cerrar,
}: {
  /** El idioma preferido, al que lleva «¿Cambiar a…?». */
  destino: Idioma;
  texto: string;
  cambiar: string;
  cerrar: string;
}) {
  const irA = useIrAIdioma();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let cerrado = false;
    try {
      cerrado = sessionStorage.getItem(CLAVE_AVISO_IDIOMA_CERRADO) === "1";
    } catch {
      // Sin almacén (modo privado estricto): se propone, y cerrarlo dura lo que la página.
    }
    // Se decide tras hidratar (el almacén no existe en el servidor): un render de más, a propósito.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!cerrado) setVisible(true);
  }, []);

  if (!visible) return null;

  const ocultar = () => {
    setVisible(false);
    try {
      sessionStorage.setItem(CLAVE_AVISO_IDIOMA_CERRADO, "1");
    } catch {
      // Ver arriba.
    }
  };

  return (
    <div
      role="region"
      aria-label={texto}
      lang={destino}
      data-aviso-idioma=""
      className="fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-50 flex items-center gap-3 rounded-sm border border-line bg-surface px-4 py-3 text-sm text-text shadow-[var(--df-shadow-md)] lg:inset-x-auto lg:right-6 lg:bottom-6 lg:max-w-md"
    >
      <p className="flex-1">
        {texto}{" "}
        <button
          type="button"
          onClick={() => irA(destino)}
          className="rounded-xs font-medium text-text underline underline-offset-2"
        >
          {cambiar}
        </button>
      </p>
      <button
        type="button"
        onClick={ocultar}
        aria-label={cerrar}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-sm text-text-dim transition-colors duration-[var(--df-dur-fast)] ease-mechanical hover:bg-raised hover:text-text"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinecap="round"
          className="h-4 w-4"
          aria-hidden
        >
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </div>
  );
}

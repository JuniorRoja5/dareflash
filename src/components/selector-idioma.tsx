"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { useIrAIdioma } from "@/components/enlace";
import { useIdiomaDeLaPagina, useIdiomasServidos } from "@/components/formato-provider";
import { useTextos } from "@/components/textos-provider";
import { postJsonCsrf } from "@/lib/cliente-http";
import type { Idioma } from "@/lib/formato";
import { codigoDeIdioma, cookieDeIdiomaPref, NOMBRE_PROPIO_IDIOMA } from "@/lib/idioma-preferencia";
import { IDIOMA_PSEUDO } from "@/lib/idioma-ruta";

/**
 * EL SELECTOR DE IDIOMA (Fase 11 · P5c1), en sus tres sitios (decisión de Junior, 24 nov):
 *  - ESCRITORIO: en la barra superior, junto a la campana y la cuenta, un botón discreto con el código
 *    (`ES`) que despliega los idiomas (`SelectorIdiomaBarra`);
 *  - MÓVIL: dentro del menú «Más», como una fila «Idioma: Español» (`OpcionIdiomaMenu`);
 *  - las pantallas SIN barra ni menú (entrar, recuperar, restablecer, verify, unlock): en el pie
 *    (`SelectorIdiomaPie`).
 *
 * CON UN SOLO IDIOMA SERVIDO NO SE PINTA (producción hoy: no hay nada que elegir). Lo fija un diente.
 *
 * NUNCA VERDE: no es la acción principal de ninguna pantalla. Los colores son los neutros de la nav
 * (`text-text-dim` → `text-text` / `bg-raised`), como el conmutador de tema que tiene al lado.
 *
 * Los idiomas se nombran EN SU PROPIO IDIOMA (`NOMBRE_PROPIO_IDIOMA`), con su `lang` para que un lector
 * de pantalla los pronuncie bien.
 *
 * ELEGIR = preferencia + la MISMA página en ese idioma: deja la cookie `df-idioma-pref` (también sin
 * sesión), la guarda en la cuenta si hay sesión (`/api/perfil/idioma`, con CSRF) y navega en duro a la
 * misma ruta con su query (`useIrAIdioma`). Si guardar en la cuenta falla, navega igual: la URL manda y
 * la cookie ya dice la preferencia.
 */

/** Lo que hace elegir un idioma. `conSesion` = hay cookie de sesión (la ruta comprueba si vale). */
function useElegirIdioma(conSesion: boolean) {
  const irA = useIrAIdioma();
  const [enviando, setEnviando] = useState(false);
  const elegir = useCallback(
    async (destino: Idioma) => {
      if (enviando) return;
      setEnviando(true);
      document.cookie = cookieDeIdiomaPref(destino);
      if (conSesion) {
        try {
          await postJsonCsrf("/api/perfil/idioma", { idioma: destino });
        } catch {
          // Sin red o sesión caducada: la cookie ya dice la preferencia, y la página cambia igual.
        }
      }
      irA(destino);
    },
    [conSesion, enviando, irA],
  );
  return { elegir, enviando };
}

/** Los idiomas que se pueden elegir y el de la página. `null` si no hay nada que elegir. */
function useOpciones(): { idiomas: readonly Idioma[]; actual: string } | null {
  // Los dos hooks que NO lanzan fuera del proveedor: sin él (un test que monta la nav suelta), solo el
  // de la raíz, y por tanto no hay selector.
  const idiomas = useIdiomasServidos();
  const actual = useIdiomaDeLaPagina();
  if (idiomas.length < 2) return null;
  return { idiomas, actual };
}

/** Clases neutras de una fila de opción (las de la nav y el menú «Más»). */
const claseOpcion = (actual: boolean) =>
  `flex min-h-[44px] w-full items-center px-4 text-left text-sm transition-colors duration-[var(--df-dur-fast)] ease-mechanical ${
    actual ? "bg-raised font-medium text-text" : "text-text-dim hover:bg-raised hover:text-text"
  }`;

/** La lista de idiomas (una por superficie). */
function ListaIdiomas({
  idiomas,
  actual,
  conSesion,
  id,
  etiqueta,
  className = "",
}: {
  idiomas: readonly Idioma[];
  actual: string;
  conSesion: boolean;
  id?: string;
  etiqueta: string;
  className?: string;
}) {
  const { elegir, enviando } = useElegirIdioma(conSesion);
  return (
    <ul id={id} aria-label={etiqueta} className={className}>
      {idiomas.map((i) => (
        <li key={i}>
          <button
            type="button"
            lang={i}
            disabled={enviando}
            aria-current={actual === i ? "true" : undefined}
            onClick={() => (actual === i ? undefined : void elegir(i))}
            className={claseOpcion(actual === i)}
          >
            {NOMBRE_PROPIO_IDIOMA[i]}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Cerrar al tocar fuera y con Escape, mientras está abierto. */
function useCerrarFuera(abierto: boolean, cerrar: () => void) {
  const caja = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: PointerEvent) => {
      if (!caja.current?.contains(e.target as Node)) cerrar();
    };
    const escapar = (e: KeyboardEvent) => {
      if (e.key === "Escape") cerrar();
    };
    document.addEventListener("pointerdown", fuera);
    document.addEventListener("keydown", escapar);
    return () => {
      document.removeEventListener("pointerdown", fuera);
      document.removeEventListener("keydown", escapar);
    };
  }, [abierto, cerrar]);
  return caja;
}

/** ESCRITORIO: el botón con el código en la barra superior, que despliega los idiomas. */
export function SelectorIdiomaBarra({ conSesion }: { conSesion: boolean }) {
  const t = useTextos("idioma");
  const opciones = useOpciones();
  const [abierto, setAbierto] = useState(false);
  const cerrar = useCallback(() => setAbierto(false), []);
  const caja = useCerrarFuera(abierto, cerrar);
  const idLista = useId();
  if (!opciones) return null;
  const nombreActual =
    opciones.actual === IDIOMA_PSEUDO
      ? codigoDeIdioma(IDIOMA_PSEUDO)
      : NOMBRE_PROPIO_IDIOMA[opciones.actual as Idioma];
  return (
    <div ref={caja} className="relative" data-selector-idioma="barra">
      <button
        type="button"
        onClick={() => setAbierto((v) => !v)}
        aria-expanded={abierto}
        aria-controls={idLista}
        aria-label={t("botonAria", { nombre: nombreActual })}
        className="flex h-10 items-center gap-1 rounded-sm px-2 text-xs font-medium tracking-wide text-text-dim transition-colors duration-[var(--df-dur-fast)] ease-mechanical hover:bg-raised hover:text-text"
      >
        {codigoDeIdioma(opciones.actual as Idioma)}
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`h-3.5 w-3.5 transition-transform duration-[var(--df-dur-fast)] ${abierto ? "rotate-180" : ""}`}
          aria-hidden
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {abierto ? (
        <ListaIdiomas
          id={idLista}
          etiqueta={t("etiqueta")}
          idiomas={opciones.idiomas}
          actual={opciones.actual}
          conSesion={conSesion}
          className="absolute right-0 top-full z-40 mt-1 min-w-40 overflow-hidden rounded-sm border border-line bg-surface shadow-[var(--df-shadow-md)]"
        />
      ) : null}
    </div>
  );
}

/**
 * MÓVIL: la fila «Idioma: Español» del menú «Más». Al tocarla despliega los idiomas DENTRO del menú (no
 * otro menú encima). Va dentro de un `<li>` del menú; `icono` es el de la fila, como los destinos.
 */
export function OpcionIdiomaMenu({
  conSesion,
  icono,
}: {
  conSesion: boolean;
  icono?: React.ReactNode;
}) {
  const t = useTextos("idioma");
  const opciones = useOpciones();
  const [abierto, setAbierto] = useState(false);
  const idLista = useId();
  if (!opciones) return null;
  const nombreActual =
    opciones.actual === IDIOMA_PSEUDO
      ? codigoDeIdioma(IDIOMA_PSEUDO)
      : NOMBRE_PROPIO_IDIOMA[opciones.actual as Idioma];
  return (
    <div data-selector-idioma="menu" className="border-t border-line">
      <button
        type="button"
        onClick={() => setAbierto((v) => !v)}
        aria-expanded={abierto}
        aria-controls={idLista}
        className="flex min-h-[44px] w-full items-center gap-3 px-4 text-left text-sm text-text-dim transition-colors duration-[var(--df-dur-fast)] ease-mechanical hover:bg-raised hover:text-text"
      >
        {icono}
        <span>{t("opcionMenu", { nombre: nombreActual })}</span>
      </button>
      {abierto ? (
        <ListaIdiomas
          id={idLista}
          etiqueta={t("etiqueta")}
          idiomas={opciones.idiomas}
          actual={opciones.actual}
          conSesion={conSesion}
          className="pl-8"
        />
      ) : null}
    </div>
  );
}

/** El PIE de las pantallas sin barra ni menú: los idiomas en fila, el actual marcado. */
export function SelectorIdiomaPie({
  conSesion,
  className = "",
}: {
  conSesion: boolean;
  /** Dónde va en la pantalla (lo decide quien lo coloca: al fondo de una tarjeta centrada, etc.). */
  className?: string;
}) {
  const t = useTextos("idioma");
  const opciones = useOpciones();
  const { elegir, enviando } = useElegirIdioma(conSesion);
  if (!opciones) return null;
  return (
    <nav
      aria-label={t("etiqueta")}
      data-selector-idioma="pie"
      className={`flex flex-wrap items-center justify-center gap-x-4 gap-y-1 px-4 pb-4 text-xs ${className}`}
    >
      {opciones.idiomas.map((i) =>
        opciones.actual === i ? (
          <span key={i} lang={i} aria-current="true" className="font-medium text-text">
            {NOMBRE_PROPIO_IDIOMA[i]}
          </span>
        ) : (
          <button
            key={i}
            type="button"
            lang={i}
            disabled={enviando}
            onClick={() => void elegir(i)}
            className="rounded-xs text-text-dim underline-offset-2 transition-colors duration-[var(--df-dur-fast)] ease-mechanical hover:text-text hover:underline"
          >
            {NOMBRE_PROPIO_IDIOMA[i]}
          </button>
        ),
      )}
    </nav>
  );
}

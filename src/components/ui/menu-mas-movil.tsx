"use client";

import { Enlace } from "@/components/enlace";
import { OpcionIdiomaMenu } from "@/components/selector-idioma";
import { useTextos } from "@/components/textos-provider";
import { TEMA_POR_DEFECTO, temaDeAtributo, type Tema } from "@/lib/tema";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";

import { ConmutadorTema } from "./conmutador-tema";
import {
  ACENTO_VIP,
  destinosDe,
  NAV_MOVIL_MAS,
  NAV_MOVIL_MAS_EMPRESA,
  type DestinoClave,
} from "./logic";

/**
 * EL MENÚ "MÁS" DE LA BARRA DE MÓVIL — la puerta a lo que no cabe en la barra.
 *
 * ┌─ POR QUÉ EXISTE ──────────────────────────────────────────────────────────────────────────────┐
 * │ La barra inferior tenía cinco destinos fijos, y los otros —Inicio, Ranking, Puntos, Referidos │
 * │ y Boost— NO TENÍAN PUERTA EN MÓVIL: se llegaba por los botones del perfil propio o por un      │
 * │ enlace suelto de la portada, y a Inicio no se llegaba. Un destino que nadie puede abrir no    │
 * │ rompe ninguna pantalla, así que no lo caza nada: por eso hace falta un sitio donde esté todo. │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * SU CONTENIDO SE DERIVA (`NAV_MOVIL_MAS` = escritorio menos barra) y se resuelve con `destinosDe`,
 * como cualquier otra lista de la nav. Aquí no hay una tercera lista que pueda discrepar.
 *
 * ES LA ÚNICA ISLA CLIENTE de la nav: lo que necesita estado es abierto/cerrado, y nada más. La
 * barra sigue siendo presentacional y pura.
 *
 * ┌─ NI `role="menu"` NI `role="menuitem"`, Y ES DELIBERADO ──────────────────────────────────────┐
 * │ Ese patrón ARIA obliga a implementar navegación por flechas, Home/End y foco gestionado a     │
 * │ mano; declararlo sin eso le promete a un lector de pantalla un comportamiento que no está, y  │
 * │ es peor que no declararlo. Esto es lo que de verdad es: un botón con `aria-expanded` y una    │
 * │ LISTA DE ENLACES, que el tabulador recorre solo y cualquier lector anuncia bien.              │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * EMPIEZA CERRADO Y NO RECUERDA NADA entre páginas: la nav vive en el armazón y no se desmonta al
 * navegar, así que el cierre al elegir destino se hace a mano (`onClick`). Un menú que se queda
 * abierto tras navegar tapa la pantalla a la que acabas de llegar.
 *
 * EL MOVIMIENTO DE LA FLECHA ES CSS (`transition`), nunca JS: la regla global de
 * `prefers-reduced-motion` apaga transiciones y animaciones con `!important` sobre `*`, así que
 * quien pide menos movimiento ve el giro instantáneo sin que este componente tenga que acordarse.
 * Un giro animado desde JS se saltaría esa red.
 */
export function MenuMasMovil({
  activo,
  icono,
  etiqueta,
  esCuentaEmpresa = false,
  conSesion = false,
}: {
  /** Clave del destino activo, para marcar la fila y encender el botón si lo que se ve está dentro. */
  activo?: string;
  /** El icono de cada destino, por clave. Lo pasa la barra: aquí no se dibuja nada propio. */
  icono: Record<string, ReactNode>;
  etiqueta?: string;
  /** Cuenta de EMPRESA: su menú, derivado de SUS listas (`NAV_MOVIL_MAS_EMPRESA`). */
  esCuentaEmpresa?: boolean;
  /** ¿Hay sesión? El selector de idioma guarda entonces la elección también en la cuenta (P5c1). */
  conSesion?: boolean;
}) {
  const t = useTextos("nav");
  const textoBoton = etiqueta ?? t("mas");
  const [abierto, setAbierto] = useState(false);
  /** El tema al ABRIR el menú, leído de `<html data-theme>` (ver la fila del tema, abajo). */
  const [temaAlAbrir, setTemaAlAbrir] = useState<Tema>(TEMA_POR_DEFECTO);
  const caja = useRef<HTMLDivElement>(null);
  const idMenu = useId();

  const destinos = destinosDe(
    (esCuentaEmpresa ? NAV_MOVIL_MAS_EMPRESA : NAV_MOVIL_MAS) as readonly DestinoClave[],
  );
  /** Si el destino que se está viendo vive aquí dentro, el botón se enciende como cualquier otro. */
  const dentro = destinos.some((d) => d.clave === activo);

  const cerrar = useCallback(() => setAbierto(false), []);

  useEffect(() => {
    if (!abierto) return;
    // TOCAR FUERA cierra. `pointerdown` y no `click`: en móvil el click llega tarde (tras el scroll
    // y el posible 300 ms), y mientras el menú tapa lo que el dedo quería tocar.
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

  return (
    <div ref={caja} className="relative flex flex-1">
      {abierto ? (
        /* El panel sube DESDE la barra: `bottom-full` lo ancla justo encima, así que no tapa los
           otros destinos ni se sale por abajo. Ancho mínimo para que el objetivo táctil sea cómodo. */
        <ul
          id={idMenu}
          aria-label={textoBoton}
          /* `min-w-52` y no 44: con 44 el destino más largo del catálogo ("Hazte VIP Mythic") se
             partía en dos renglones y la fila dejaba de leerse como las demás. El ancho lo marca el
             nombre más largo, no el más corto, y 208 px siguen cabiendo de sobra en 390. */
          className="absolute right-1 bottom-full mb-1 min-w-52 overflow-hidden rounded-sm border border-line bg-surface shadow-[var(--df-shadow-md)]"
        >
          {destinos.map((d) => {
            /* EL ORO DE LA PUERTA VIP TAMBIÉN AQUÍ, y del MISMO sitio que la barra lateral
               (`ACENTO_VIP`). En móvil esta es la ÚNICA puerta al VIP, así que dejarla en el gris
               de los demás destinos la escondería justo donde no hay barra lateral que la enseñe.
               Sale del dato (`acento`), como en la lateral: el día que haya otro destino premium
               no hay que volver a tocar este componente. */
            const esVip = "acento" in d && d.acento === "vip";
            return (
              <li key={d.clave}>
                <Enlace
                  href={d.href}
                  aria-current={activo === d.clave ? "page" : undefined}
                  onClick={cerrar}
                  data-nav-vip={esVip ? "" : undefined}
                  style={esVip ? ACENTO_VIP : undefined}
                  className={`flex min-h-[44px] items-center gap-3 px-4 text-sm transition-colors duration-[var(--df-dur-fast)] ease-mechanical ${
                    esVip
                      ? "font-semibold"
                      : activo === d.clave
                        ? "bg-raised font-medium text-text"
                        : "text-text-dim hover:bg-raised hover:text-text"
                  }`}
                >
                  {icono[d.clave]}
                  <span>{t(`destino_${d.clave}`)}</span>
                </Enlace>
              </li>
            );
          })}
          {/* EL IDIOMA (P5c1), la última fila: en móvil no hay barra superior, así que vive aquí. No es
              un destino (no se navega a una sección): despliega los idiomas dentro del menú. Con un solo
              idioma servido no se pinta (`OpcionIdiomaMenu` devuelve null). */}
          <li>
            <OpcionIdiomaMenu conSesion={conSesion} icono={icono.idioma} />
          </li>
          {/* EL TEMA (PQA), junto al idioma: las dos preferencias de cómo se ve el sitio, juntas. En
              móvil el conmutador solo estaba en el perfil propio, y un invitado no tiene perfil: no
              podía cambiar de tema en ninguna parte. El menú nace cerrado y solo se abre en el
              cliente, así que el tema inicial se lee del `<html>` al abrir (el servidor no lo pinta:
              no hay nada que hidratar), y vale también si se cambió en esta página sin recargar. */}
          <li>
            <ConmutadorTema inicial={temaAlAbrir} fila />
          </li>
        </ul>
      ) : null}

      <button
        type="button"
        onClick={() => {
          if (!abierto) setTemaAlAbrir(temaDeAtributo(document.documentElement.dataset.theme));
          setAbierto((v) => !v);
        }}
        aria-expanded={abierto}
        aria-controls={idMenu}
        className={`flex min-h-[44px] min-w-[44px] flex-1 flex-col items-center justify-center gap-1 py-2 text-2xs ${
          abierto || dentro ? "text-text" : "text-text-dim"
        }`}
      >
        {/* LA FLECHA ES EL MISMO BOTÓN EN DOS ESTADOS: gira 180° al desplegar y vuelve al replegar,
            con la misma transición. Dos iconos distintos harían un salto en vez de un gesto. */}
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`h-5 w-5 shrink-0 transition-transform duration-[var(--df-dur-fast)] ease-mechanical ${
            abierto ? "rotate-180" : ""
          }`}
          aria-hidden
        >
          <path d="M6 15l6-6 6 6" />
        </svg>
        <span>{textoBoton}</span>
      </button>
    </div>
  );
}

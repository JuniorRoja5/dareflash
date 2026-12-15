"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { pendientesDeSeccion, type PendientesPanel } from "@/lib/pendientes-panel";

import { InsigniaPendientes } from "./insignia-pendientes";
import { ICONO_SECCION } from "./panel-iconos";
import { seccionActiva, seccionesPara } from "./secciones";

/**
 * Navegación del panel. Barra lateral persistente en escritorio (icono + etiqueta, columna vertical);
 * en móvil, fila horizontal desplazable dentro del área. Resalta la sección activa (`seccionActiva`) sin
 * usar el acento —reservado a la ACCIÓN principal de cada pantalla—: el activo es fondo elevado + texto
 * pleno + una barra fina a la izquierda.
 *
 * LA INSIGNIA de cada sección dice cuántas cosas esperan una decisión ahí (`pendientes`, que calcula
 * el layout). No la calcula esta barra: es un componente de cliente, y la cifra tiene que salir de la
 * MISMA consulta que la cola de la sección, que vive en el servidor.
 */
export function PanelNav({
  rol,
  pendientes,
  etiquetasSeccion,
}: {
  rol: string;
  pendientes: PendientesPanel;
  /** Lo que lee un lector de pantalla en cada insignia, por `href`, YA con su plural: lo compone el
   *  layout (servidor), porque los diccionarios no llegan a un componente de cliente. */
  etiquetasSeccion: Readonly<Record<string, string>>;
}) {
  const pathname = usePathname();
  // Lo que se enseña sale de la MISMA lista que aplica el guard de cada página (`secciones.ts`): así
  // la barra no puede ofrecer una sección que luego responde 404.
  const secciones = seccionesPara(rol);
  return (
    <nav
      aria-label="Secciones del panel"
      // `relative` NO ES DECORATIVO: sin él, el texto `sr-only` de cada insignia (posición absoluta)
      // tomaba el documento como bloque contenedor, escapaba del recorte de `overflow-x-auto` y la
      // página entera se desplazaba en horizontal en móvil y tableta (medido: 511 px de más a 768).
      className="relative flex gap-1 overflow-x-auto border-b border-line px-5 py-2 [scrollbar-width:none] lg:flex-col lg:overflow-visible lg:border-b-0 lg:px-3 lg:py-4 [&::-webkit-scrollbar]:hidden"
    >
      {secciones.map((s) => {
        const activo = seccionActiva(s.href, pathname);
        const Icono = ICONO_SECCION[s.href];
        return (
          <Link
            key={s.href}
            href={s.href}
            aria-current={activo ? "page" : undefined}
            className={`group flex shrink-0 items-center gap-2.5 rounded-sm border-l-2 px-3 py-2 text-sm transition-colors duration-150 ease-mechanical ${
              activo
                ? "border-text bg-raised font-semibold text-text"
                : "border-transparent text-text-dim hover:bg-raised/60 hover:text-text"
            }`}
          >
            {Icono ? (
              <Icono
                className={`shrink-0 ${activo ? "text-text" : "text-text-dim group-hover:text-text"}`}
              />
            ) : null}
            <span className="whitespace-nowrap">{s.label}</span>
            <span className="ml-auto pl-1">
              <InsigniaPendientes
                n={pendientesDeSeccion(s.href, pendientes, rol)}
                etiqueta={etiquetasSeccion[s.href] ?? s.label}
              />
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

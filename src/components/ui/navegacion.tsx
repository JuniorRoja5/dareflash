"use client";

import { Enlace } from "@/components/enlace";
import { useTextos, useTextosRicos } from "@/components/textos-provider";
import type { ReactNode } from "react";

import { NOTIF_NO_LEIDAS_TOPE } from "@/config/constants";
import { ctaPrincipal } from "@/lib/cta-principal";
import { textoBadge } from "@/lib/notificaciones-vista";

import {
  ACENTO_VIP,
  destinosDe,
  hrefEntrarDesde,
  NAV_ESCRITORIO,
  NAV_ESCRITORIO_EMPRESA,
  NAV_MOVIL,
  NAV_MOVIL_EMPRESA,
} from "./logic";
import { Logo } from "./logo";
import { MenuMasMovil } from "./menu-mas-movil";
import { RAYO } from "@/components/ui/logo";

// Iconos geometricos inline (sin dependencias): trazo de 1.5 px, currentColor, misma familia severa
// del sistema. Uno por destino no central.
const svg = (hijos: ReactNode) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.5}
    strokeLinecap="round"
    strokeLinejoin="round"
    className="h-5 w-5 shrink-0"
    aria-hidden
  >
    {hijos}
  </svg>
);

const ICONO: Record<string, ReactNode> = {
  // ENTRAR (PQA) — una flecha que entra por una puerta: el hueco de Perfil de quien no tiene sesión.
  entrar: svg(
    <>
      <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" />
      <path d="M4 12h11" />
      <path d="M11 8l4 4-4 4" />
    </>,
  ),
  // IDIOMA (P5c1) — el globo con su meridiano y su ecuador: la marca universal de «idioma/región». Solo
  // sale en el menú «Más» de móvil, en la fila del selector.
  idioma: svg(
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M4 12h16" />
      <path d="M12 4c2.2 2.3 3.3 5 3.3 8s-1.1 5.7-3.3 8c-2.2-2.3-3.3-5-3.3-8s1.1-5.7 3.3-8z" />
    </>,
  ),
  inicio: svg(
    <>
      <path d="M3 10.5 12 4l9 6.5" />
      <path d="M5.5 9.5V20h13V9.5" />
    </>,
  ),
  feed: svg(
    <>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M10.5 9.5l4 2.5-4 2.5z" />
    </>,
  ),
  retos: svg(<path d={RAYO} />), // el rayo de la marca: el MISMO trazado del logo
  ranking: svg(
    <>
      <rect x="4" y="12" width="4" height="7" />
      <rect x="10" y="6" width="4" height="13" />
      <rect x="16" y="14" width="4" height="5" />
    </>,
  ),
  perfil: svg(
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5.5 20a6.5 6.5 0 0 1 13 0" />
    </>,
  ),
  // PUNTOS — tres galones ascendentes: la insignia de grado de toda la vida, y nivel es exactamente
  // eso. NO se dibuja con barras: el icono de Ranking ya son barras y a 20 px los dos serian el mismo.
  puntos: svg(
    <>
      <path d="M6 9.5 12 4l6 5.5" />
      <path d="M6 14.5 12 9l6 5.5" />
      <path d="M6 19.5 12 14l6 5.5" />
    </>,
  ),
  // DESTACADOS (Boost) — una estrella de cinco puntas, hueca y de un solo trazo. Es la marca
  // universal de "destacado", y aquí además es la ÚNICA figura del juego que no es ni un rectángulo
  // ni una silueta ni un galón: a 20 px no se confunde con ninguna de las otras siete, que es la
  // prueba que de verdad importa en una barra lateral.
  destacados: svg(
    <path d="m12 3.5 2.6 5.3 5.9.9-4.25 4.15 1 5.85L12 16.9l-5.25 2.75 1-5.85L3.5 9.7l5.9-.9z" />,
  ),
  // REFERIDOS — dos siluetas: la tuya y la que traes. Misma familia de trazo que el resto.
  referidos: svg(
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 19.5a5.5 5.5 0 0 1 11 0" />
      <path d="M17 7.5v5M19.5 10h-5" />
    </>,
  ),
  // VIP — una gema tallada: corona plana arriba, faldón en punta y la línea del ancho. Es la
  // novena figura de la barra y la prueba sigue siendo la misma: a 20 px no se puede confundir con
  // ninguna de las otras ocho. Con la estrella de Boost —la única parecida de lejos— se separa por
  // silueta: la estrella es picuda por los cuatro lados y la gema es un trapecio con punta abajo.
  // `currentColor` como todas: así hereda el oro de la fila sin que el color se escriba dos veces.
  vip: svg(
    <>
      <path d="M7.5 4.5h9l3 5-7.5 10-7.5-10z" />
      <path d="M4.5 9.5h15" />
    </>,
  ),
  // LA CUENTA de una empresa: una llave (acceso: correo y contraseña), no un engranaje de "ajustes".
  cuenta: svg(
    <>
      <circle cx="8.5" cy="12" r="3.5" />
      <path d="M12 12h8.5M17.5 12v3M20.5 12v2.5" />
    </>,
  ),
};

/**
 * EL ESCAPARATE de la empresa: va DENTRO del círculo central cuando su CTA no crea nada (ver
 * `ctaPrincipal`). Es el mismo dibujo que la sección Empresas del panel, para que "empresa" se
 * reconozca igual en los dos lados.
 */
const ICONO_EMPRESA = (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.8}
    strokeLinecap="round"
    strokeLinejoin="round"
    className="h-6 w-6"
    aria-hidden
    data-cta-empresa
  >
    <path d="M4 9.5 5.5 4h13L20 9.5" />
    <path d="M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0" />
    <path d="M5.5 12v8h13v-8" />
    <path d="M10 20v-4.5h4V20" />
  </svg>
);

/**
 * NAVEGACION INFERIOR (movil) — CINCO HUECOS: los cuatro destinos de `NAV_MOVIL` (Feed es el home
 * del movil) y, en el quinto, el menu "Mas".
 *
 * ┌─ POR QUE EL QUINTO HUECO ES UN MENU Y NO UN DESTINO ──────────────────────────────────────────┐
 * │ Antes la barra eran cinco destinos fijos y los otros cinco de escritorio —Inicio, Ranking,    │
 * │ Puntos, Referidos y Boost— no tenian puerta en movil: se llegaba por los botones del perfil   │
 * │ propio, por un enlace suelto de la portada, o no se llegaba. Un destino que nadie puede abrir │
 * │ no rompe ninguna pantalla, asi que no lo caza nada.                                           │
 * │                                                                                               │
 * │ Ranking salio de la barra para dejarle el sitio; no se perdio, esta en el menu con el resto.  │
 * │ El contenido del menu se DERIVA (escritorio menos barra), asi que mover un destino de un sitio│
 * │ a otro no puede dejarlo inalcanzable (ver `NAV_MOVIL_MAS` y `MenuMasMovil`).                   │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * El [+] central es el CTA PRINCIPAL, por ROL y de la MISMA fuente que el de la barra de
 * escritorio y el hero (`ctaPrincipal`): "Subir vídeo" a /crear para el no-admin, "Crear reto" al panel
 * para el admin. Antes decia "Crear" e iba a /crear para todos: un tercer sitio con su propio texto.
 * Para una cuenta de EMPRESA es "Mi empresa", a su portal, y el circulo lleva su escaparate en vez
 * del "+": hoy su CTA no crea nada, y un "+" lo prometeria (ver `ctaPrincipal`).
 * Circulo de relleno --df-action con texto --df-void, el UNICO de la nav. Cada objetivo mide
 * 44 px. Presentacional: la posicion fija la pone el layout, y el rol se lo pasa quien la monta.
 *
 * AVISOS en movil: no hay campana (no hay barra superior). Los avisos se leen desde /perfil, y por eso
 * el icono de PERFIL lleva el numero de no-leidas, NEUTRO como todo recuento y con el mismo tope
 * ("99+") que la campana de escritorio. El badge va atado a la CLAVE `perfil`, asi que se movio con
 * el solo al cambiar el orden de la barra.
 */
export function NavegacionInferior({
  activo,
  rol,
  noLeidas = 0,
  esCuentaEmpresa = false,
  rutaActual,
}: {
  activo?: string;
  rol: string | null;
  /** La ruta SIN idioma de la página: a ella vuelve quien entra desde el hueco «Entrar». */
  rutaActual?: string;
  /** Avisos sin leer del usuario de la sesión (0 = sin número). */
  noLeidas?: number;
  /** ¿La sesión es de una cuenta de EMPRESA? Cambia la lista y el CTA (ver `NAV_MOVIL_EMPRESA`). */
  esCuentaEmpresa?: boolean;
}) {
  const t = useTextos("nav");
  const tr = useTextosRicos("nav");
  const tc = useTextos("cta");
  const cta = ctaPrincipal(rol, esCuentaEmpresa);
  const badgePerfil = textoBadge(noLeidas, NOTIF_NO_LEIDAS_TOPE);
  return (
    <nav
      aria-label={t("principal")}
      className="flex items-stretch justify-around border-t border-line bg-surface"
    >
      {(esCuentaEmpresa ? destinosDe(NAV_MOVIL_EMPRESA) : destinosDe(NAV_MOVIL)).map((d) =>
        "central" in d && d.central ? (
          <Enlace
            key={d.clave}
            href={cta.href}
            aria-label={tc(cta.clave)}
            className="flex min-h-[44px] min-w-[44px] flex-1 items-center justify-center py-2"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-action text-2xl font-bold leading-none text-void">
              {cta.crea ? "+" : ICONO_EMPRESA}
            </span>
          </Enlace>
        ) : d.clave === "perfil" && rol === null ? (
          /* SIN SESIÓN, ESTE HUECO ES «ENTRAR» (PQA, ver `hrefEntrarDesde`): un invitado no tiene
             perfil, y antes la única puerta para entrar en móvil era tocar «Perfil» y esperar el
             salto. Nunca está «activo»: `/entrar` vive fuera del armazón. */
          <Enlace
            key="entrar"
            href={hrefEntrarDesde(rutaActual)}
            data-nav-entrar
            className="flex min-h-[44px] min-w-[44px] flex-1 flex-col items-center justify-center gap-1 py-2 text-2xs font-medium text-text"
          >
            {ICONO.entrar}
            <span>{t("entrar")}</span>
          </Enlace>
        ) : (
          <Enlace
            key={d.clave}
            href={d.href}
            aria-current={activo === d.clave ? "page" : undefined}
            className={`flex min-h-[44px] min-w-[44px] flex-1 flex-col items-center justify-center gap-1 py-2 text-2xs ${
              activo === d.clave ? "text-text" : "text-text-dim"
            }`}
          >
            <span className="relative">
              {ICONO[d.clave]}
              {d.clave === "perfil" && badgePerfil ? (
                <span className="absolute -top-1.5 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-text-dim px-1 text-2xs font-semibold tabular-nums text-void">
                  {badgePerfil}
                </span>
              ) : null}
            </span>
            <span>
              {d.clave === "perfil" && badgePerfil
                ? tr(
                    "destinoConAvisos",
                    { oculto: {} },
                    {
                      destino: t(`destino_${d.clave}`),
                      badge: badgePerfil,
                    },
                  )
                : t(`destino_${d.clave}`)}
            </span>
          </Enlace>
        ),
      )}
      {/* EL QUINTO HUECO. Va después del bucle y no dentro: no es un destino del catálogo, es la
          puerta a los que no caben. Recibe el MISMO juego de iconos, así que las filas del
          desplegable se ven como las de la lateral y no como otra cosa. */}
      <MenuMasMovil
        activo={activo}
        icono={ICONO}
        esCuentaEmpresa={esCuentaEmpresa}
        conSesion={rol !== null}
      />
    </nav>
  );
}

/**
 * NAVEGACION LATERAL (escritorio) — los destinos de `NAV_ESCRITORIO` (Inicio, Feed, Retos, Ranking,
 * Perfil). El CTA principal NO va aqui: es el boton de --df-action de la barra superior (el unico de la pantalla).
 * Sin [+]. Cada fila mide 44 px; activo = neutro elevado. Presentacional: el layout la fija.
 */
export function NavegacionLateral({
  activo,
  esCuentaEmpresa = false,
}: {
  activo?: string;
  /** ¿La sesión es de una cuenta de EMPRESA? Pinta su lista (ver `NAV_ESCRITORIO_EMPRESA`). */
  esCuentaEmpresa?: boolean;
}) {
  const t = useTextos("nav");
  return (
    <nav
      aria-label={t("principal")}
      className="flex h-full w-56 flex-col gap-1 border-r border-line bg-surface p-3"
    >
      {/* LA MARCA. Antes era la palabra en texto pelado; ahora es el logotipo (`Logo`), que lleva la
          marca grafica y la palabra juntas. El literal "REVOLFLASH" vive SOLO en `logo.tsx`: escribirlo
          aqui otra vez volveria a crear dos marcas que pueden discrepar. */}
      <Logo className="mb-4 px-2 pt-2" />
      {(esCuentaEmpresa ? destinosDe(NAV_ESCRITORIO_EMPRESA) : destinosDe(NAV_ESCRITORIO)).map(
        (d) => {
          // EL ORO SALE DEL DATO, no de un `if` por clave: ver `NAV_DESTINOS`. Y el valor sale de
          // `ACENTO_VIP`, que es el MISMO que usa el menú "Más" de móvil: escrito aquí a mano, la
          // puerta de móvil se quedaría en el color viejo el día que esto cambie.
          const esVip = "acento" in d && d.acento === "vip";
          if (esVip) {
            return (
              <Enlace
                key={d.clave}
                href={d.href}
                data-nav-vip
                aria-current={activo === d.clave ? "page" : undefined}
                // El margen de arriba lo separa del resto: no es un destino de uso diario, es una
                // puerta de compra, y pegada a "Referidos" se lee como una sección más.
                className="mt-3 flex min-h-[44px] items-center gap-3 rounded-sm border px-3 text-sm font-semibold transition-colors duration-150 ease-mechanical"
                style={ACENTO_VIP}
              >
                {ICONO[d.clave]}
                <span>{t(`destino_${d.clave}`)}</span>
              </Enlace>
            );
          }
          return (
            <Enlace
              key={d.clave}
              href={d.href}
              aria-current={activo === d.clave ? "page" : undefined}
              className={`flex min-h-[44px] items-center gap-3 rounded-sm px-3 text-sm transition-colors duration-150 ease-mechanical ${
                activo === d.clave
                  ? "bg-raised font-medium text-text"
                  : "text-text-dim hover:bg-raised hover:text-text"
              }`}
            >
              {ICONO[d.clave]}
              <span>{t(`destino_${d.clave}`)}</span>
            </Enlace>
          );
        },
      )}
    </nav>
  );
}

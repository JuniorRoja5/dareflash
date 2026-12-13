import type { ComponentType, SVGProps } from "react";

/**
 * Iconos de la barra lateral del panel. SVG inline, `stroke: currentColor` (heredan el color del enlace,
 * activo o no), 20px, trazo 1.6. Uno por sección; se mapean por `href` en `ICONO_SECCION`. Decorativos
 * (`aria-hidden`): la etiqueta de texto va al lado y es la que anuncia la sección al lector de pantalla.
 */
type Icono = ComponentType<SVGProps<SVGSVGElement>>;

function Svg({ children, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={20}
      height={20}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

const Resumen: Icono = (p) => (
  <Svg {...p}>
    <rect x="3" y="3" width="7" height="7" rx="1.5" />
    <rect x="14" y="3" width="7" height="7" rx="1.5" />
    <rect x="3" y="14" width="7" height="7" rx="1.5" />
    <rect x="14" y="14" width="7" height="7" rx="1.5" />
  </Svg>
);

const Retos: Icono = (p) => (
  <Svg {...p}>
    <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />
  </Svg>
);

const Moderacion: Icono = (p) => (
  <Svg {...p}>
    <path d="M12 3 5 6v5c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6l-7-3Z" />
    <path d="m9.5 11.5 2 2 3.5-4" />
  </Svg>
);

const Usuarios: Icono = (p) => (
  <Svg {...p}>
    <circle cx="9" cy="8" r="3.2" />
    <path d="M3.5 20a5.5 5.5 0 0 1 11 0" />
    <path d="M16 5.2a3 3 0 0 1 0 5.6M17.5 20a5.2 5.2 0 0 0-3-4.7" />
  </Svg>
);

const Monedero: Icono = (p) => (
  <Svg {...p}>
    <rect x="3" y="6" width="18" height="13" rx="2.5" />
    <path d="M3 10h18" />
    <circle cx="16.5" cy="14.5" r="1.2" />
  </Svg>
);

const Boost: Icono = (p) => (
  <Svg {...p}>
    <path d="M12 3c3 1.5 5 4.5 5 8.5 0 2-.7 3.8-1.8 5.2H8.8A8.4 8.4 0 0 1 7 11.5C7 7.5 9 4.5 12 3Z" />
    <circle cx="12" cy="10" r="1.5" />
    <path d="M9 18c-1 1-1.3 2.4-1.2 3.5C9 21.4 10.2 21 11 20M15 18c1 1 1.3 2.4 1.2 3.5C15 21.4 13.8 21 13 20" />
  </Svg>
);

const Ranking: Icono = (p) => (
  <Svg {...p}>
    <path d="M6 4h12v3a4 4 0 0 1-4 4h-4A4 4 0 0 1 6 7V4Z" />
    <path d="M6 5H3.5v1.5A2.5 2.5 0 0 0 6 9M18 5h2.5v1.5A2.5 2.5 0 0 1 18 9" />
    <path d="M12 11v4M8.5 20h7M10 20l.7-3h2.6l.7 3" />
  </Svg>
);

const Notificaciones: Icono = (p) => (
  <Svg {...p}>
    <path d="M6 9a6 6 0 0 1 12 0c0 4 1 5.5 2 6.5H4c1-1 2-2.5 2-6.5Z" />
    <path d="M10 19a2 2 0 0 0 4 0" />
  </Svg>
);

/**
 * PATROCINIOS — un apretón de manos reducido a dos trazos: el trato con la marca. No es ni la
 * cartera (eso es el monedero, dinero NUESTRO) ni el rayo de Boost; a 20 px tiene que distinguirse
 * de las dos, que es la única prueba que importa en una barra lateral.
 */
const Patrocinios: Icono = (p) => (
  <Svg {...p}>
    <path d="M3 9.5h3.5L10 7l3 2 4.5-2.5H21" />
    <path d="M3 9.5v5h3l3.5 3 2-1.8 2 1.8 2-1.8 1.5 1.3V14.5h3v-5" />
  </Svg>
);

/**
 * EMPRESAS — un escaparate: toldo arriba y puerta abajo. Es «un negocio», no una persona (eso es
 * Usuarios) ni un trato (eso es Patrocinios, el apretón de manos); a 20 px tiene que distinguirse de
 * los dos, que es la única prueba que importa en una barra lateral.
 *
 * Faltaba: la sección nació sin icono y la barra la pintaba con un hueco a la izquierda. Hay test de
 * que toda sección tiene el suyo, para que la próxima no nazca igual.
 */
const Empresas: Icono = (p) => (
  <Svg {...p}>
    <path d="M4 9.5 5.5 4h13L20 9.5" />
    <path d="M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0" />
    <path d="M5.5 12v8h13v-8" />
    <path d="M10 20v-4.5h4V20" />
  </Svg>
);

/**
 * PROPUESTAS — una bandeja de entrada con una flecha que baja: "llega algo que hay que decidir".
 * Distinta del escaparate (Empresas, quién es) y del apretón de manos (Patrocinios, lo ya pactado).
 */
const Propuestas: Icono = (p) => (
  <Svg {...p}>
    <path d="M4 13.5 6.5 5h11l2.5 8.5" />
    <path d="M4 13.5V19h16v-5.5h-4.5l-1.5 2h-4l-1.5-2z" />
    <path d="M12 7.5v4.5M10 10l2 2 2-2" />
  </Svg>
);

/**
 * PUBLICIDAD (Fase 9 · P8) — un megáfono: «se anuncia algo a mucha gente». Distinto de la campana
 * (Notificaciones, avisos a los usuarios) y de la bandeja (Propuestas, algo que llega para decidir).
 */
const Publicidad: Icono = (p) => (
  <Svg {...p}>
    <path d="M4 10v4h3l7 4V6L7 10H4z" />
    <path d="M17 9.5a3.5 3.5 0 0 1 0 5" />
    <path d="M7 14l1 4.5h2.5L9.5 14" />
  </Svg>
);

/**
 * VERIFICACIONES (PV3b) — un documento de identidad: la foto a un lado y dos líneas de datos. Es «quién
 * es esta persona según un documento», distinto de la silueta de Usuarios (la cuenta).
 */
const Verificaciones: Icono = (p) => (
  <Svg {...p}>
    <rect x="3" y="5.5" width="18" height="13" rx="1.5" />
    <circle cx="8.5" cy="11" r="2" />
    <path d="M5.5 15.5a3 3 0 0 1 6 0" />
    <path d="M14 10h4M14 13.5h3" />
  </Svg>
);

/**
 * AUDITORÍA (PQA) — una lista con una lupa: «repasar lo que se hizo». Distinto de la bandeja de
 * Propuestas (algo que llega para decidir): aquí no se decide nada, se lee.
 */
const Auditoria: Icono = (p) => (
  <Svg {...p}>
    <path d="M5 6h10M5 10h7M5 14h4" />
    <circle cx="15.5" cy="15.5" r="3.5" />
    <path d="m18 18 3 3" />
  </Svg>
);

/** Icono por `href` de sección. Fuente única para la barra lateral. */
export const ICONO_SECCION: Record<string, Icono> = {
  "/panel": Resumen,
  "/panel/retos": Retos,
  "/panel/moderacion": Moderacion,
  "/panel/usuarios": Usuarios,
  "/panel/monedero": Monedero,
  "/panel/boost": Boost,
  "/panel/patrocinios": Patrocinios,
  "/panel/empresas": Empresas,
  "/panel/propuestas": Propuestas,
  "/panel/publicidad": Publicidad,
  "/panel/verificaciones": Verificaciones,
  "/panel/ranking": Ranking,
  "/panel/notificaciones": Notificaciones,
  "/panel/auditoria": Auditoria,
};

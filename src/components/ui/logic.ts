/**
 * Logica PURA de las primitivas de RevolFlash: umbrales y eleccion de token de color. Se extrae
 * aparte —sin React, sin DOM— para poder ATARLA con tests. Dos invariantes de producto que no
 * pueden depender de que alguien se acuerde:
 *   - la cuenta atras pasa de --df-time a --df-alarm por debajo de 24 h;
 *   - el oro (--df-rank) solo sale en el podio (1/2/3).
 */

import { CTA_USUARIO } from "@/lib/cta-principal";
import { esRutaLocalSegura } from "@/lib/ruta-siguiente";

/** Por debajo de esto la cuenta atras es CRITICA (--df-time -> --df-alarm). Evento de producto. */
export const UMBRAL_ALARMA_MS = 24 * 60 * 60 * 1000; // 24 h

/** ¿La cuenta atras esta en zona CRITICA? (< 24 h restantes, agotado incluido). */
export function esCuentaAtrasCritica(msRestantes: number): boolean {
  return msRestantes < UMBRAL_ALARMA_MS;
}

/**
 * Token de color de la cuenta atras. SOLO "time" o "alarm": el tiempo NUNCA es money/rank/action/ok.
 * "alarm" en zona critica (<24 h), "time" en el resto. En el limite EXACTO de 24 h todavia es time.
 *
 * ┌─ `cuenta: "apertura"` NUNCA SE PONE EN ALARMA, Y ESO ES LA REGLA, NO UNA EXCEPCION ────────┐
 * │ La alarma significa "se te acaba el tiempo": es un reto abierto al que le quedan horas para │
 * │ CERRAR, y lo que le pide a quien mira es que participe YA. Un reto que abre dentro de tres  │
 * │ horas dice lo contrario —espera, que todavia no puedes— asi que pintarlo en rojo seria       │
 * │ apremiar por algo que no se puede hacer. Lo que toca ahi es anticipacion, no urgencia.       │
 * │                                                                                               │
 * │ Va por PARAMETRO y no por un token aparte porque la decision es de SEMANTICA (a que apunta   │
 * │ la cuenta), no de color: quien la monta ya sabe si cuenta hacia la apertura o hacia el        │
 * │ cierre, y ese es el unico dato que hace falta.                                                │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 */
export type CuentaHacia = "cierre" | "apertura";

export function tokenCuentaAtras(
  msRestantes: number,
  hacia: CuentaHacia = "cierre",
): "time" | "alarm" {
  if (hacia === "apertura") return "time";
  return esCuentaAtrasCritica(msRestantes) ? "alarm" : "time";
}

/** Tiempo restante formateado: >=24 h -> "6 d 04 h"; <24 h -> "HH:MM:SS"; agotado -> "00:00:00". */
export function formatearCuentaAtras(
  msRestantes: number,
  diasHoras: (dias: number, horas: string) => string,
): string {
  if (msRestantes <= 0) return "00:00:00";
  const totalSeg = Math.floor(msRestantes / 1000);
  if (msRestantes >= UMBRAL_ALARMA_MS) {
    const dias = Math.floor(totalSeg / 86_400);
    const horas = Math.floor((totalSeg % 86_400) / 3_600);
    // Las PALABRAS («d», «h») y su orden los pone quien llama, desde el diccionario
    // (`cuentaAtras.diasHoras`): esta función solo hace la cuenta.
    return diasHoras(dias, String(horas).padStart(2, "0"));
  }
  const hh = String(Math.floor(totalSeg / 3_600)).padStart(2, "0");
  const mm = String(Math.floor((totalSeg % 3_600) / 60)).padStart(2, "0");
  const ss = String(totalSeg % 60).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

/**
 * Token de color de un puesto de ranking: "rank" (oro) SOLO en 1, 2 y 3; el resto "neutral". El oro
 * NUNCA es decorativo. Un puesto no entero o fuera de rango no es podio.
 */
export function tokenPuesto(puesto: number): "rank" | "neutral" {
  return Number.isInteger(puesto) && puesto >= 1 && puesto <= 3 ? "rank" : "neutral";
}

// ---------------------------------------------------------------------------
// BOTON — mapa variante -> tokens de color. Fuente de verdad, extraida para atarla: un boton con
// RELLENO semantico lleva SIEMPRE texto negro (--df-void), nunca blanco. Romper el mapa (p. ej.
// principal -> money, o texto de un relleno a "text") cae en rojo.
// ---------------------------------------------------------------------------

export type BotonVariante = "principal" | "secundario" | "fantasma" | "peligro";

export type BotonTokens = {
  /** Token de relleno, o null si el boton no lleva relleno (secundario/fantasma). */
  fondo: "action" | "alarm" | null;
  /** Token del texto. Sobre relleno semantico, SIEMPRE "void" (negro). */
  texto: "void" | "text";
  /** Filete de 1 px (solo el secundario). */
  filete: boolean;
};

export function botonTokens(variante: BotonVariante): BotonTokens {
  switch (variante) {
    case "principal":
      return { fondo: "action", texto: "void", filete: false };
    case "peligro":
      return { fondo: "alarm", texto: "void", filete: false };
    case "secundario":
      return { fondo: null, texto: "text", filete: true };
    case "fantasma":
      return { fondo: null, texto: "text", filete: false };
  }
}

// ---------------------------------------------------------------------------
// NAVEGACION — catalogo canonico de destinos (nombres, rutas, clave). Fuente de verdad unica,
// extraida para atarla: reordenar o perder uno cae en rojo. `central` marca el [+] de movil, que es el
// CTA PRINCIPAL: su texto y su ruta NO se escriben aqui, salen de `ctaPrincipal` (por rol). El destino
// `crear` del catalogo es el del no-admin, y sirve para marcar /crear como activo.
//
// La nav DIVERGE entre movil y escritorio (el brief: "no son la misma pantalla a distinto ancho"):
//   - Escritorio (barra lateral): Inicio, Feed, Retos, Ranking, Perfil, Puntos, Referidos. El CTA
//     principal NO va aqui: es el boton de --df-action de la barra superior (el UNICO de la pantalla).
//   - Movil (barra inferior): Feed (home del movil), Retos, [+] CTA principal, Ranking, Perfil.
//     Inicio (portada) es concepto de escritorio, no va en la barra inferior.
// ---------------------------------------------------------------------------

export const NAV_DESTINOS = [
  { clave: "inicio", href: "/inicio" },
  { clave: "feed", href: "/feed" },
  { clave: "retos", href: "/retos" },
  // El hueco CENTRAL de móvil. Su texto y su ruta los pone `ctaPrincipal` en cada barra (también en
  // la de la empresa, donde es "Mi empresa"); lo de aquí es el del participante, para marcar /crear.
  { clave: "crear", href: CTA_USUARIO.href, central: true },
  { clave: "ranking", href: "/ranking" },
  // DESTACADOS — la vitrina de perfiles con Boost. Se llama "Boost" porque es la palabra del
  // producto; la ruta es /destacados porque es lo que lista. Va con los destinos de DESCUBRIR
  // (inicio, feed, retos, ranking) y no con los de "lo mío": es el escaparate de otra gente.
  { clave: "destacados", href: "/destacados" },
  { clave: "perfil", href: "/perfil" },
  { clave: "puntos", href: "/puntos" },
  { clave: "referidos", href: "/referidos" },
  /**
   * LA PUERTA AL VIP. `acento: "vip"` NO es decoración: es lo que le da el ORO.
   *
   * ┌─ POR QUÉ ORO Y NO EL VERDE DE ACCIÓN ────────────────────────────────────────────────────┐
   * │ `--df-action` está reservado a UNA acción por pantalla, y esa acción es siempre "Subir    │
   * │ vídeo" (el CTA de la barra superior). Un segundo verde en la lateral competiría con él en │
   * │ todas las pantallas a la vez, que es justo lo que esa regla existe para evitar. El oro no │
   * │ compite: dice "premium", que es otra cosa.                                                 │
   * │                                                                                            │
   * │ Y va en el DATO y no en un `if` por clave dentro del componente: así el día que haya otro │
   * │ destino premium no hay que tocar la nav.                                                   │
   * └────────────────────────────────────────────────────────────────────────────────────────────┘
   *
   * SE LE ENSEÑA A TODO EL MUNDO, VIP incluido: quien ya lo es entra igual a /vip, que es donde
   * ve su estado y puede darse de baja. Esconderlo a los VIP dejaría la baja sin puerta.
   */
  { clave: "vip", href: "/vip", acento: "vip" },
  /**
   * LA CUENTA DE UNA EMPRESA: correo, contraseña y cerrar sesión. Es el hueco de "Perfil" en su nav,
   * porque una empresa NO tiene perfil de participante —ni vídeos, ni puntos, ni nombre público que
   * editar—, y mandarla a /perfil/editar era enseñarle un formulario que el servidor le rechaza.
   * Solo está en las listas de EMPRESA (ver `NAV_ESCRITORIO_EMPRESA`).
   */
  { clave: "cuenta", href: "/empresa/cuenta" },
] as const;

export type NavDestino = (typeof NAV_DESTINOS)[number];
export type DestinoClave = NavDestino["clave"];

/**
 * EL ORO DE LA PUERTA VIP, EN UN SOLO SITIO.
 *
 * Lo montan DOS componentes distintos: la barra lateral de escritorio y el menú "Más" de móvil.
 * Escrito en cada uno, el día que el oro cambie —o que se decida que la puerta va en otro color—
 * quedaría una de las dos en el valor viejo, y sería la de móvil: es la que menos se mira. Aquí
 * es una edición y las dos cambian a la vez.
 *
 * SON TOKENS, nunca un hex: el oro vale distinto en cada tema (`--vip-gold` en `globals.css`), y un
 * hex aquí se vería bien en uno de los dos. Y NO es `--df-action`: ese verde está reservado a UNA
 * acción por pantalla —"Subir vídeo"—, y un segundo verde en la barra competiría con él en TODAS
 * las pantallas a la vez. El porqué largo, en `NAV_DESTINOS`.
 */
export const ACENTO_VIP = {
  color: "var(--vip-gold)",
  borderColor: "color-mix(in srgb, var(--vip-gold) 40%, transparent)",
  backgroundColor: "color-mix(in srgb, var(--vip-gold) 9%, transparent)",
} as const;

/**
 * EL BOTÓN DORADO DEL VIP — relleno y tinta, en UNA línea y en UN solo sitio.
 *
 * Lo llevan los DOS sitios donde se invita a suscribirse: el CTA de `/vip` y el de un reto
 * exclusivo. Escrito en cada uno, el día que la decisión cambie —está abierta: Sergio puede
 * preferir el verde de acción— uno de los dos se queda en oro y nadie lo ve hasta que alguien abre
 * un reto exclusivo. Pasarlo al verde es cambiar esta línea por
 * `{ backgroundColor: "var(--df-action)", color: "var(--df-void)" }`.
 *
 * EL PAR VIAJA JUNTO porque se elige junto: el relleno sin su TINTA deja el texto ilegible sobre el
 * fondo nuevo. En oscuro el oro es vivo y la tinta oscura da 12,89:1; en claro el oro va apagado y
 * la tinta es blanca (4,69:1). Medido en `MarcaVip`, que usa este mismo par.
 */
export const RELLENO_VIP = {
  backgroundColor: "var(--vip-gold)",
  color: "var(--vip-tinta)",
} as const;

/** Subconjuntos ORDENADOS por contexto (claves de NAV_DESTINOS). */
export const NAV_ESCRITORIO = [
  "inicio",
  "feed",
  "retos",
  "ranking",
  "destacados",
  "perfil",
  "puntos",
  "referidos",
  // EL ÚLTIMO, y separado del resto al pintarlo: no es un sitio al que se va a menudo, es la
  // puerta a la suscripción. Al estar aquí entra SOLO en el menú "Más" de móvil, porque esa lista
  // se deriva de esta (ver `NAV_MOVIL_MAS`): si se escribiera a mano, el VIP no tendría puerta en
  // móvil y nadie se enteraría, que es exactamente el fallo que esa derivación existe para evitar.
  "vip",
] as const;
// EL MONEDERO NO ESTÁ EN ESTA LISTA, y es una decisión. Estuvo un rato como destino propio y era un
// sitio equivocado: la barra es para las cosas que se hacen a menudo —mirar el feed, ver los retos—,
// y cobrar no es una de ellas. Su puerta vive donde viven "editar perfil" y "cambiar contraseña",
// que es donde una persona busca la configuración de su cuenta. En móvil, por el perfil, igual.
//
// Lo que sí sigue siendo cierto es por qué no está dentro de `/puntos`: los puntos y el dinero son
// dos ledgers que NO se convierten entre sí, y juntarlos invita a preguntar cuántos puntos son un
// euro. Son dos pantallas distintas; lo que cambió es por dónde se entra a la segunda.

/**
 * LOS DESTINOS QUE VAN EN LA BARRA DE MOVIL. Son CUATRO, no cinco: el quinto hueco lo ocupa el boton
 * "Mas", que no es un destino sino la puerta al resto (ver `NAV_MOVIL_MAS`).
 *
 * RANKING SALIO DE LA BARRA al construirse ese menu. No se perdio: pasa al desplegable como todo lo
 * que no cabe. Antes la barra eran cinco destinos fijos y los otros cuatro —Inicio, Puntos,
 * Referidos y Boost— NO TENIAN PUERTA EN MOVIL: habia que llegar por los botones del perfil propio o
 * por un enlace suelto de la portada. Eso es lo que esta lista deja de significar.
 *
 * SIN "inicio": la portada es un concepto de escritorio; en movil el home es el feed.
 */
export const NAV_MOVIL = ["feed", "retos", "crear", "perfil"] as const;

/**
 * EL CONTENIDO DEL MENU "MAS", DERIVADO: lo que esta en la barra de escritorio y NO en la de movil.
 *
 * ┌─ NO ES UNA TERCERA LISTA, Y ESO ES EL PUNTO ─────────────────────────────────────────────────┐
 * │ Escrito a mano, mover un destino de la barra al menu (o al reves) serian DOS ediciones, y     │
 * │ olvidar una deja un destino DUPLICADO o, peor, INALCANZABLE en movil sin que nada falle: no   │
 * │ hay pantalla que se rompa por un destino que nadie puede abrir. Derivandolo, mover algo es    │
 * │ una sola edicion y la cobertura se cumple por construccion.                                  │
 * │                                                                                               │
 * │ Hoy da: Inicio, Ranking, Puntos, Referidos y Boost. Un destino nuevo de escritorio aparece    │
 * │ aqui solo, sin tocar nada.                                                                    │
 * └──────────────────────────────────────────────────────────────────────────────────────────────┘
 */
export const NAV_MOVIL_MAS = NAV_ESCRITORIO.filter(
  (clave) => !(NAV_MOVIL as readonly string[]).includes(clave),
);

/**
 * LA NAV DE UNA CUENTA DE EMPRESA (Fase 9, P2).
 *
 * ┌─ POR QUÉ OTRAS LISTAS Y NO LAS MISMAS ────────────────────────────────────────────────────────┐
 * │ Una empresa NO PARTICIPA: no sube vídeos, no vota, no gana puntos, no refiere ni se suscribe  │
 * │ (lo cierra `mutatingRoute` en el servidor, por defecto). Con la nav del participante, cada    │
 * │ puerta de "lo mío" —Perfil, Puntos, Referidos, Boost, VIP— la llevaba a una pantalla cuyo      │
 * │ botón principal le responde 403. La nav no es la seguridad, pero sí es una promesa: no ofrece │
 * │ lo que el servidor va a negar.                                                                │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * SE QUEDA CON LO DE MIRAR: Inicio, Feed, Retos y Ranking. Ver a quién le hablaría un anuncio es
 * justo lo que una empresa viene a hacer. Y en vez de Perfil, su CUENTA.
 *
 * SU PORTAL (/empresa) NO ESTÁ EN LA LISTA, igual que /crear no está en la del participante: la
 * puerta es el CTA PRINCIPAL ("Mi empresa", ver `ctaPrincipal`), el botón de la barra superior en
 * escritorio y el central en móvil. Repetirlo aquí sería el mismo destino dos veces en la pantalla.
 */
export const NAV_ESCRITORIO_EMPRESA = ["inicio", "feed", "retos", "ranking", "cuenta"] as const;

/** La barra de móvil de la empresa: los mismos cinco huecos; el central es su CTA. */
export const NAV_MOVIL_EMPRESA = ["feed", "retos", "crear", "cuenta"] as const;

/** El menú "Más" de la empresa, DERIVADO igual que el del participante: nunca una lista a mano. */
export const NAV_MOVIL_MAS_EMPRESA = NAV_ESCRITORIO_EMPRESA.filter(
  (clave) => !(NAV_MOVIL_EMPRESA as readonly string[]).includes(clave),
);

/**
 * «ENTRAR» EN LA BARRA DE MÓVIL, PARA QUIEN NO TIENE SESIÓN (PQA). Sin sesión, el hueco de Perfil no
 * lleva a ningún perfil: `/perfil` manda al invitado a `/entrar`. El informe de QA vio que en móvil la
 * única forma de entrar era tocar «Perfil» y esperar ese salto, sin nada que dijera «Entrar». Así que,
 * sin sesión, ESE hueco se llama Entrar y va a `/entrar` directamente.
 *
 * Con `siguiente=` a la página en la que estaba, para volver a ella al entrar (salvo la raíz, que es
 * lo que hace `/entrar` sin parámetro). La ruta va SIN idioma: el enlace lo pone el envoltorio.
 */
export function hrefEntrarDesde(rutaSinIdioma: string | null | undefined): string {
  // La misma regla que aplica `/entrar` al leer `siguiente` (`esRutaLocalSegura`): lo que no pasaría
  // allí no se escribe aquí.
  if (!esRutaLocalSegura(rutaSinIdioma) || rutaSinIdioma === "/") return "/entrar";
  return `/entrar?siguiente=${encodeURIComponent(rutaSinIdioma)}`;
}

/** Resuelve una lista de claves a sus destinos, preservando el orden. */
export function destinosDe(claves: readonly DestinoClave[]): NavDestino[] {
  return claves.map((c) => NAV_DESTINOS.find((d) => d.clave === c)!);
}

/**
 * Ruta actual -> clave del destino activo, o null si ninguna. PURA (sin router). Una SUBRUTA como
 * "/retos/123" sigue siendo Retos; "/retosxyz" NO es subruta de /retos; una ruta desconocida (y "/",
 * que redirige por dispositivo) es null. El armazon la llama desde una isla cliente y pasa `activo`
 * a la nav, que sigue presentacional y pura.
 */
export function destinoActivo(pathname: string): DestinoClave | null {
  for (const d of NAV_DESTINOS) {
    if (pathname === d.href || pathname.startsWith(`${d.href}/`)) return d.clave;
  }
  return null;
}

/**
 * UNA FECHA QUE SOLO SALTA DE LÍNEA TRAS UNA COMA: cada espacio que no va detrás de una coma pasa a
 * ser de no separación. «Dec 17, 2026, 01:54 PM» puede partirse en «Dec 17, 2026,» y «01:54 PM»,
 * nunca en «01:54» y «PM». Sirve igual en los tres idiomas porque `Intl` separa con coma los grupos
 * (fecha, año, hora) y con espacio lo de dentro de cada uno. Para «Cerrado el …» (PQA-2).
 */
export function saltarSoloTrasComa(fecha: string): string {
  return fecha.replace(/(?<!,) /g, "\u00A0");
}

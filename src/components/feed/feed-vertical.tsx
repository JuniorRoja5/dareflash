"use client";

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFormato } from "@/components/formato-provider";
import { useTextos } from "@/components/textos-provider";

import { BotonCompartir } from "@/components/ui/boton-compartir";
import { BotonLike } from "@/components/ui/boton-like";
import { BotonVoto } from "@/components/ui/boton-voto";
import { Denunciar } from "@/components/ui/denunciar";
import { claseHaloVip } from "@/components/ui/halo-vip";
import { AutorFeed } from "@/components/ui/marca-boost";
import { PildoraCategoria } from "@/components/ui/pildora";
import { ReproductorHls } from "@/components/ui/reproductor-hls";
import type { PostFeed } from "@/server/services/feed";
import type { PiezaEntregada } from "@/server/services/publicidad-entrega";

import { nombreDeCategoria } from "@/textos/categoria";

import { ComentariosVideo } from "./comentarios-video";
import { formatearContador } from "./feed-datos";
import { PiezaFeed } from "./pieza-feed";

/** Iconos de accion: trazo 1.8 px, currentColor (blanco sobre video; negro dentro del circulo de VOTA). */
function IconoAccion({ children, bold = false }: { children: ReactNode; bold?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={bold ? 2.5 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={bold ? "h-6 w-6" : "h-7 w-7"}
      aria-hidden
    >
      {children}
    </svg>
  );
}

// EL CORAZON ya NO se define aqui: cuando llego el boton de like real (`components/ui/boton-like`),
// este se quedo como adorno sin `onClick` y el rail acabo con DOS corazones — el que se pulsaba era
// el muerto. Se borra con el, por el mismo motivo por el que se borro el rayo del voto.
const IconoComentario = () => (
  <IconoAccion>
    <path d="M5 5h14v10H9l-4 4z" />
  </IconoAccion>
);
// VOTAR = RAYO (decision de marca, Sergio). Ya NO se define aqui: cuando llego el boton de voto real
// se EXTRAJO a `components/ui/boton-voto` —como decia su propio comentario que habia que hacer— y esta
// pantalla lo consume desde alli. Copiar el path en dos sitios era la unica salida que no valia.
// (Fase 6: el Boost llevara icono PROPIO, distinto de este rayo.)

/** Icono de altavoz (con/sin ondas) para el botón de mute global del feed. SVG inline, trazo de marca. */
function IconoSonido({ silenciado }: { silenciado: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-5 w-5"
      aria-hidden
    >
      <path d="M5 9v6h3l4 3V6L8 9H5z" />
      {silenciado ? (
        <path d="M16 9l5 6M21 9l-5 6" />
      ) : (
        <>
          <path d="M16 8.5a4 4 0 0 1 0 7" />
          <path d="M18.5 6a7 7 0 0 1 0 12" />
        </>
      )}
    </svg>
  );
}

/**
 * Boton de accion. Neutro (icono blanco) salvo VOTA (`destacado`): circulo de --df-action con icono --df-void =
 * la UNICA accion acentuada de contenido (movil sobre el video; desktop en la columna de acciones fuera
 * del video). Zona tactil 44 px.
 */
function Accion({
  label,
  valor,
  icono,
  destacado = false,
  onClick,
}: {
  label: string;
  valor: number;
  icono: ReactNode;
  destacado?: boolean;
  onClick?: () => void;
}) {
  const { idioma } = useFormato();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${label} (${formatearContador(valor, idioma)})`}
      className="flex flex-col items-center gap-1"
    >
      <span
        className={
          destacado
            ? "flex h-14 w-14 items-center justify-center rounded-full bg-action text-void"
            : "flex h-11 w-11 items-center justify-center text-video-texto lg:text-text"
        }
      >
        {icono}
      </span>
      <span className="text-2xs font-semibold tabular-nums text-video-texto lg:text-text-dim">
        {formatearContador(valor, idioma)}
      </span>
    </button>
  );
}

/**
 * UNA CIFRA DE SOLO LECTURA, en el sitio de un control de participación, para quien SOLO MIRA (una
 * cuenta de empresa, ver `lib/solo-mirar`). No es un `<button>` ni lo parece: sin círculo de acción,
 * sin icono pulsable. El número sí se enseña, porque saber cuántos votos lleva algo es mirar.
 */
function Cifra({ valor, etiqueta }: { valor: number; etiqueta: string }) {
  const { idioma } = useFormato();
  return (
    <div
      data-cifra-solo-lectura
      className="flex flex-col items-center gap-0.5 text-video-texto lg:text-text"
    >
      <span className="text-sm font-semibold tabular-nums">{formatearContador(valor, idioma)}</span>
      <span className="text-2xs text-video-texto/80 lg:text-text-dim">{etiqueta}</span>
    </div>
  );
}

/**
 * Un post. DOM en orden MOVIL (video con info/acciones ENCIMA); el grid de FeedInicio recompone en lg.
 * El VIDEO real lo reproduce `ReproductorHls` (variante `feed`, 9:16 inmersivo, autoplay en mute con
 * carga/descarga por visibilidad). `votos` sale de Submission.voteCount y `comentarios` de
 * Video.commentCount; me gusta y compartir aún no tienen modelo y muestran 0 real.
 */
function PostInicio({
  post,
  alRef,
  haySesion,
  emailVerificado,
  muted,
  mostrarHint,
  esActivo,
  onToggleSilencio,
  onNoDisponible,
  onComentar,
  soloMirar,
}: {
  post: PostFeed;
  alRef: (el: HTMLElement | null) => void;
  /** Sesión que solo mira (cuenta de empresa): cifras en vez de controles, y sin denunciar. */
  soloMirar: boolean;
  /** ¿Marcar la reproducción como "vista"? Solo con sesión y solo si el vídeo ES una participación. */
  haySesion: boolean;
  /** ¿Correo verificado? Solo lo usa el botón de denunciar (misma regla que la ruta). */
  emailVerificado: boolean;
  /** Mute EFECTIVO (preferencia del usuario O permiso del navegador aún sin desbloquear). El icono y
   *  el aria se pintan según esto: NUNCA mienten sobre lo que se oye de verdad. */
  muted: boolean;
  /** ¿Mostrar el rótulo "toca para activar el sonido"? (audio bloqueado + preferencia sonido). */
  mostrarHint: boolean;
  /** ¿Es el vídeo ACTIVO? El rótulo solo se pinta sobre él. */
  esActivo: boolean;
  /** Recibe el SNAPSHOT del mute efectivo capturado ANTES del unlock (así el 1er clic no se pierde). */
  onToggleSilencio: (estabaMudo: boolean) => void;
  /** El vídeo ya no existe en el origen: se retira este slide del scroll. */
  onNoDisponible: () => void;
  /** Abrir los comentarios de este vídeo (hoja en móvil; en escritorio, la caja del panel). */
  onComentar: () => void;
}) {
  const t = useTextos("feed");
  const tcat = useTextos("categorias");
  // Snapshot del mute efectivo en la fase de CAPTURA del pointerdown (root->botón), ANTES de que el
  // listener del contenedor (fase de burbuja) desbloquee el audio y flipe `mutedEfectivo`. Sin esto,
  // si el PRIMER gesto es el botón, el onClick leería el estado ya cambiado y mutearía en vez de sonar.
  const intentoRef = useRef(muted);
  return (
    <section
      ref={alRef}
      className="relative flex h-[100svh] snap-start items-center justify-center lg:gap-5"
    >
      {/* VIDEO real (HLS firmado). En desktop, tira 9:16 centrada con filete; en movil, a sangre.

          EL HALO DORADO DEL VIP va EN ESTE MARCO, que es "la tarjeta" del feed: en escritorio es
          literalmente una tarjeta 9:16 con su filete, y ahi el halo se lee igual que en la maqueta.
          En MOVIL el video va a sangre y no hay borde que tenir, asi que el halo se aplica solo
          desde `lg`: pintar un aro dorado alrededor de la pantalla entera mientras se desliza no
          es una marca de identidad, es una notificacion — y encima taparia el video, que es lo que
          manda aqui. En movil al VIP ya lo marcan el nombre en oro y la pildora, que van sobre el
          propio video.

          CSS ESTATICO y cero JS por tarjeta: ver `.df-vip-halo` y `claseHaloVip`. */}
      <div
        className={`relative h-full w-full overflow-hidden bg-raised lg:h-[calc(100svh-2rem)] lg:aspect-[9/16] lg:w-auto lg:rounded-sm lg:border lg:border-line ${
          post.autorVip ? `${claseHaloVip(post.autorVip)} df-vip-halo-solo-marco` : ""
        }`}
      >
        <div className="absolute inset-0">
          {/* Mute EFECTIVO GLOBAL: lo calcula el feed (preferencia + permiso del navegador); el player
              solo lo aplica. El tap-pausa y la barra de progreso viven dentro del player.
              `onNoDisponible` retira el slide si el vídeo ya no existe (404/410). */}
          <ReproductorHls
            variante="feed"
            src={post.src}
            poster={post.poster}
            silenciado={muted}
            onNoDisponible={onNoDisponible}
            /* Gate de "visto". Dos datos SEPARADOS: si el vídeo es una participación votable (del
               vídeo; null en una subida libre) y si hay sesión (del usuario). El player los junta,
               y así la guarda de sesión recibe el dato real en vez de uno dado por hecho. */
            participacionVista={post.participacionId}
            haySesion={haySesion}
          />
        </div>
        {/* VELOS — solo móvil (en escritorio el vídeo queda limpio y los controles van fuera). Los iconos
            y los textos de encima son BLANCOS en los dos temas, así que el velo es NEGRO en los dos
            temas: no es un color de la paleta, es lo que hace legible el blanco sobre cualquier vídeo.

            PQA-2 (hallazgo 34): el velo de abajo medía 224 px y la columna de acciones arranca a 96 px
            del borde y sube más de 400: Votar, Compartir y el sonido quedaban sobre el vídeo desnudo, y
            en un vídeo claro (o con el póster del tema claro detrás) no se veían. Ahora hay un velo
            LATERAL, estrecho, detrás de la columna, y el de abajo sube lo que ocupa el texto. Los dos se
            desvanecen hacia el centro: el vídeo del medio queda sin tocar. Medidas y tope de opacidad,
            fijados en `feed-velos`. */}
        <div
          data-velo="arriba"
          className="pointer-events-none absolute inset-x-0 top-0 z-10 h-24 bg-gradient-to-b from-video-velo/50 to-transparent lg:hidden"
        />
        <div
          data-velo="abajo"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-80 bg-gradient-to-t from-video-velo/75 via-video-velo/35 to-transparent lg:hidden"
        />
        <div
          data-velo="acciones"
          className="pointer-events-none absolute inset-y-0 right-0 z-10 w-28 bg-gradient-to-l from-video-velo/45 via-video-velo/20 to-transparent lg:hidden"
        />
        {/* Info sobre el video — solo movil. `pointer-events-none`: los taps la ATRAVIESAN y llegan a la
            capa de pausa/reanudar del player (no es un target interactivo).

            `data-theme="dark"` NO ES UN DESCUIDO NI UN PARCHE: esta capa va encima del VELO NEGRO
            del vídeo, así que es una superficie oscura ESTÉ LA PÁGINA EN EL TEMA QUE ESTÉ. Con los
            tokens del tema claro aquí dentro, lo que se pinta son los valores pensados para leerse
            sobre blanco encima de un fondo negro: el nombre de un VIP en el oliva del tema claro,
            o el anillo de nivel en su verde oscuro. El mismo mecanismo con el que el panel se
            queda oscuro dentro de una página clara. El texto en blanco ya estaba así escrito a
            mano, que era esta misma decisión tomada a medias. */}
        <div
          data-theme="dark"
          className="pointer-events-none absolute bottom-0 left-0 z-10 w-3/4 p-4 pb-24 lg:hidden"
        >
          {/* EL AVATAR DEL DUEÑO, que hasta ahora no se dibujaba: el feed es donde más gente ve a más
              gente, y era justo el sitio donde el nivel no aparecía. Con su anillo de nivel, que sale
              de los puntos que ya viajan en el post (misma consulta, una columna más). Y con la marca
              de Boost si su autor está destacado, en la MISMA primitiva que el panel de escritorio:
              estas dos maquetas ya divergieron una vez. */}
          <div className="mb-2">
            <AutorFeed
              username={post.username}
              displayName={post.displayName}
              imagen={post.imagen}
              puntos={post.puntos}
              destacado={post.autorDestacado}
              esVip={post.autorVip}
              colorNombre={post.colorNombre}
              claseNombre="text-base font-semibold text-video-texto"
              claseHandle="text-sm text-video-texto/80"
            />
          </div>
          <p className="mt-1 line-clamp-2 text-sm text-video-texto/90">
            {t("reto", { titulo: post.retoTitulo ?? t("videoSinTitulo") })}
          </p>
          {post.categoriaClave ? (
            <div className="mt-2">
              <PildoraCategoria>{nombreDeCategoria(tcat, post.categoriaClave)}</PildoraCategoria>
            </div>
          ) : null}
        </div>
        {/* RÓTULO "toca para activar el sonido" — arriba-centro, discreto (no tapa descripción abajo ni
            acciones a la derecha). Solo sobre el vídeo ACTIVO mientras el audio esté bloqueado y la
            preferencia sea sonido; se desvanece suave al desbloquear. `pointer-events-none`: el tap lo
            atraviesa y desbloquea igual. Permanece montado (opacidad) para animar la salida. */}
        <div
          aria-hidden={!(mostrarHint && esActivo)}
          className={`pointer-events-none absolute top-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-video-velo/60 px-3 py-1.5 text-xs font-medium whitespace-nowrap text-video-texto backdrop-blur-sm transition-opacity duration-[var(--df-dur-reveal)] ease-mechanical ${mostrarHint && esActivo ? "opacity-100" : "opacity-0"}`}
        >
          <IconoSonido silenciado={false} />
          {t("sonido")}
        </div>
      </div>

      {/* ACCIONES: sobre el video en movil (absolute), FUERA del video en desktop (static) */}
      <div className="absolute right-2 bottom-24 z-10 flex flex-col items-center gap-5 lg:static lg:right-auto lg:bottom-auto">
        {/* ME GUSTA: del VÍDEO, así que se pinta siempre — también en una subida libre, al revés
            que el voto, que necesita un reto detrás. Su estado sale del payload.

            AQUÍ HABÍA UN CORAZÓN DE ADORNO. Un `<Accion label="Me gusta" valor={0} />` sin
            `onClick`, heredado de cuando los likes no existían: pintaba un corazón, decía 0 y no
            hacía nada. Al construir los likes se añadió el botón DE VERDAD más abajo y el adorno
            se quedó, así que el rail tenía DOS corazones y el que se pulsaba era el muerto. El
            botón real ocupa ahora su sitio, que es el primero de la columna.

            QUIEN SOLO MIRA (cuenta de empresa) ve la CIFRA, no el botón: ver cuántos me gusta
            tiene es mirar; darlo, participar. */}
        {soloMirar ? (
          <Cifra valor={post.likes} etiqueta={t("cifraMeGusta")} />
        ) : (
          <BotonLike
            videoId={post.id}
            likes={post.likes}
            miLike={post.miLike}
            haySesion={haySesion}
            esMio={post.esMio}
          />
        )}
        {/* Abre los comentarios. Para quien solo mira, a LEERLOS: por eso no se llama "Comentar". */}
        <Accion
          label={soloMirar ? t("verComentarios") : t("comentar")}
          valor={post.comentarios}
          icono={<IconoComentario />}
          onClick={onComentar}
        />
        {/* VOTAR: el unico acento de contenido de la pantalla. Solo si el video ES una participacion
            —una subida libre no pertenece a ningun reto, asi que no hay nada que votar y no se pinta un
            boton muerto—. Todo su estado (visto, mi voto, reto abierto) sale del payload y de los
            registros compartidos; ver `components/ui/boton-voto`. */}
        {post.participacionId && post.retoId && soloMirar ? (
          <Cifra valor={post.votos} etiqueta={t("cifraVotos")} />
        ) : post.participacionId && post.retoId ? (
          <BotonVoto
            variante="rail"
            retoId={post.retoId}
            participacionId={post.participacionId}
            votos={post.votos}
            miVoto={post.miVoto}
            retoAbierto={post.retoAbierto}
            haySesion={haySesion}
          />
        ) : null}
        {/* COMPARTIR: hoja nativa en móvil, copiar el enlace donde no la haya. Era un `<Accion>`
            sin `onClick` —un botón que se pulsaba y no hacía nada, igual que el corazón de
            adorno—, y ademas decía `0` siempre: una cifra falsa, porque nada cuenta las veces que
            se comparte. Ahora no lleva número. */}
        <BotonCompartir videoId={post.id} titulo={post.retoTitulo} />
        {/* MUTE GLOBAL: última acción de la columna, DEBAJO de Compartir (antes tapaba la descripción
            abajo-izquierda). Mismo look de icono que las acciones pero SIN contador (no tiene número).
            Icono y aria según el mute EFECTIVO (nunca miente). Un cambio afecta a TODOS los vídeos. */}
        <button
          type="button"
          onPointerDownCapture={() => {
            intentoRef.current = muted;
          }}
          onClick={() => onToggleSilencio(intentoRef.current)}
          aria-label={muted ? t("activarSonido") : t("silenciar")}
          className="flex flex-col items-center"
        >
          <span className="flex h-11 w-11 items-center justify-center text-video-texto lg:text-text">
            <IconoSonido silenciado={muted} />
          </span>
        </button>
        {/* DENUNCIAR el vídeo: discreto y el último de la columna — es una salida, no una acción del
            producto. No aparece sobre lo propio (lo decide `Denunciar` con la regla compartida), ni a
            quien solo mira: denunciar es participar en la moderación. */}
        {soloMirar ? null : (
          <Denunciar
            targetType="VIDEO"
            targetId={post.id}
            haySesion={haySesion}
            emailVerificado={emailVerificado}
            esMio={post.esMio}
            className="text-video-texto/80 hover:text-video-texto lg:text-text-dim lg:hover:text-text"
          />
        )}
      </div>
    </section>
  );
}

/** Panel de comentarios de ESCRITORIO: cabecera del vídeo ACTIVO y sus comentarios reales, con la caja
 *  de escribir (`ComentariosVideo`, la misma pieza que la hoja de móvil). */
function PanelComentarios({
  post,
  haySesion,
  emailVerificado,
  onContador,
  anclaComentario,
  soloMirar,
}: {
  post: PostFeed;
  haySesion: boolean;
  soloMirar: boolean;
  emailVerificado: boolean;
  onContador: (videoId: string, comentarios: number) => void;
  anclaComentario?: string;
}) {
  const { idioma } = useFormato();
  const t = useTextos("feed");
  const tcat = useTextos("categorias");
  return (
    <aside className="hidden border-l border-line bg-surface shadow-[var(--df-shadow-lg)] lg:flex lg:h-[100svh] lg:flex-col lg:overflow-hidden">
      <div className="border-b border-line p-4">
        {/* Mismo bloque de autor que en movil —misma primitiva—: el dueno del video, su nivel y su
            marca de Boost se ven igual en las dos maquetas. Lo unico que cambia son los colores del
            texto: ahi va sobre video, aqui sobre el panel. */}
        <AutorFeed
          username={post.username}
          displayName={post.displayName}
          imagen={post.imagen}
          puntos={post.puntos}
          destacado={post.autorDestacado}
          esVip={post.autorVip}
          colorNombre={post.colorNombre}
          claseNombre="font-semibold text-text"
          claseHandle="text-sm text-text-dim"
        />
        <p className="mt-1 line-clamp-2 text-sm text-text-dim">
          {t("reto", { titulo: post.retoTitulo ?? t("videoSinTitulo") })}
        </p>
        <div className="mt-2 flex items-center gap-2">
          {post.categoriaClave ? (
            <PildoraCategoria>{nombreDeCategoria(tcat, post.categoriaClave)}</PildoraCategoria>
          ) : null}
          <span className="text-2xs tabular-nums text-text-dim">
            {t("resumen", {
              votos: formatearContador(post.votos, idioma),
              comentarios: formatearContador(post.comentarios, idioma),
            })}
          </span>
        </div>
      </div>
      {/* La clave es el VÍDEO: al cambiar de vídeo activo, la lista y la caja empiezan de cero. */}
      <ComentariosVideo
        key={post.id}
        videoId={post.id}
        haySesion={haySesion}
        emailVerificado={emailVerificado}
        idCaja={`comentar-${post.id}`}
        anclaId={anclaComentario}
        onContador={(n) => onContador(post.id, n)}
        soloMirar={soloMirar}
      />
    </aside>
  );
}

/**
 * Hoja de comentarios de MÓVIL: en móvil no hay panel lateral, así que el botón "Comentar" abre esto
 * desde abajo, con la MISMA pieza que el panel de escritorio. Se cierra con la ×, tocando fuera o con
 * Escape. Fuera de la columna del vídeo a propósito: un toque aquí no debe llegar al desbloqueo del
 * sonido ni a la pausa del reproductor.
 */
function HojaComentarios({
  post,
  haySesion,
  emailVerificado,
  onContador,
  onCerrar,
  anclaComentario,
  soloMirar,
}: {
  post: PostFeed;
  haySesion: boolean;
  soloMirar: boolean;
  emailVerificado: boolean;
  onContador: (videoId: string, comentarios: number) => void;
  onCerrar: () => void;
  anclaComentario?: string;
}) {
  const { idioma } = useFormato();
  const t = useTextos("feed");
  useEffect(() => {
    const alTeclear = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onCerrar();
    };
    window.addEventListener("keydown", alTeclear);
    return () => window.removeEventListener("keydown", alTeclear);
  }, [onCerrar]);

  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      <button
        type="button"
        aria-label={t("cerrarComentarios")}
        onClick={onCerrar}
        className="absolute inset-0 bg-void/60"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("comentarios")}
        className="absolute inset-x-0 bottom-0 flex h-[70svh] flex-col rounded-t-sm border-t border-line bg-surface shadow-[var(--df-shadow-lg)]"
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <p className="text-sm font-semibold text-text tabular-nums">
            {t("nComentarios", { cuenta: formatearContador(post.comentarios, idioma) })}
          </p>
          <button
            type="button"
            onClick={onCerrar}
            aria-label={t("cerrar")}
            className="grid h-9 w-9 place-items-center rounded-full text-text-dim hover:bg-raised hover:text-text"
          >
            ×
          </button>
        </div>
        <ComentariosVideo
          key={post.id}
          videoId={post.id}
          haySesion={haySesion}
          emailVerificado={emailVerificado}
          anclaId={anclaComentario}
          onContador={(n) => onContador(post.id, n)}
          soloMirar={soloMirar}
        />
      </div>
    </div>
  );
}

function Flecha({
  dir,
  onClick,
  disabled,
}: {
  dir: "up" | "down";
  onClick: () => void;
  disabled: boolean;
}) {
  const t = useTextos("feed");
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={dir === "up" ? t("videoAnterior") : t("videoSiguiente")}
      className="pointer-events-auto grid h-11 w-11 place-items-center rounded-full border border-line bg-surface text-text shadow-[var(--df-shadow-sm)] transition-colors duration-[var(--df-dur-fast)] ease-mechanical hover:bg-raised disabled:opacity-30 disabled:hover:bg-surface"
    >
      <svg
        viewBox="0 0 24 24"
        className="h-5 w-5"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        {dir === "up" ? <path d="M6 15l6-6 6 6" /> : <path d="M6 9l6 6 6-6" />}
      </svg>
    </button>
  );
}

/**
 * AVISO DE ENTRADA — una línea honesta cuando el enlace por el que se llegó ya no lleva a donde decía
 * (el vídeo del aviso se retiró). No se redirige ni se finge: se entra al feed normal y se explica.
 * Se cierra a mano; no desaparece solo, para que no se lo pierda quien tarde en mirar.
 */
function AvisoEntrada({ texto }: { texto: string }) {
  const t = useTextos("feed");
  const [visible, setVisible] = useState(true);
  if (!visible) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-3 top-3 z-40 mx-auto flex max-w-md items-center justify-between gap-3 rounded-sm border border-line bg-surface px-3 py-2 shadow-[var(--df-shadow-lg)]"
    >
      <p className="text-sm text-text-dim">{texto}</p>
      <button
        type="button"
        onClick={() => setVisible(false)}
        aria-label={t("cerrarAviso")}
        className="shrink-0 rounded-full px-2 text-text-dim hover:text-text"
      >
        ×
      </button>
    </div>
  );
}

/**
 * DE DÓNDE SALEN LAS PÁGINAS SIGUIENTES. Es lo ÚNICO que distingue al feed global del feed de un reto:
 * el resto —reproducción, carga/descarga por visibilidad, mute global, gate de "visto", botón de voto,
 * comentarios— es idéntico, así que el componente es UNO SOLO y se parametriza por aquí.
 *
 * Devuelve items ya en forma `PostFeed`: la conversión la hace cada fuente, no el componente. Así el
 * feed no sabe nada de endpoints ni de formas de payload.
 *
 * El CURSOR es OPACO: el global usa el id del último vídeo y el del reto la tupla keyset de su ranking
 * (votos, instante, id). El componente solo lo guarda y lo devuelve — nunca lo interpreta, que es lo
 * que permite que las dos paginaciones sean keyset sin que él se entere de la diferencia.
 */
/** Una pieza de publicidad y el vídeo tras el que va (Fase 9 · P7). */
export interface PiezaColocada {
  despuesDe: string;
  pieza: PiezaEntregada;
}

export interface FuenteFeed {
  /** `mostrados` = vídeos ya enseñados: decide dónde caen los huecos de publicidad de la página. */
  siguientePagina(
    cursor: string,
    mostrados: number,
  ): Promise<{ items: PostFeed[]; nextCursor: string | null; piezas?: PiezaColocada[] }>;
}

/** Fuente GLOBAL (`/api/feed`): el feed de inicio, todos los vídeos publicados, CON su publicidad. */
export const fuenteGlobal: FuenteFeed = {
  async siguientePagina(cursor, mostrados) {
    const res = await fetch(
      `/api/feed?cursor=${encodeURIComponent(cursor)}&desde=${Math.max(0, Math.floor(mostrados))}`,
    );
    if (!res.ok) throw new Error("feed");
    return (await res.json()) as {
      items: PostFeed[];
      nextCursor: string | null;
      piezas?: PiezaColocada[];
    };
  },
};

/**
 * Fuente de UN RETO (`/api/retos/{id}/participaciones`): solo sus participaciones, en su orden de
 * RANKING (votos, instante, id). Es la misma keyset que ya usaba la rejilla del detalle — no hay una
 * paginación nueva ni, por supuesto, un OFFSET: el cursor viaja opaco y el feed ni lo mira.
 *
 * Deslizar dentro de este feed NO puede sacarte del reto, y eso no lo garantiza el componente sino
 * esta fuente: es el único sitio de donde salen más vídeos, y solo devuelve los de este reto.
 *
 * El endpoint sirve a DOS consumidores (rejilla y feed), así que cada ítem trae su forma de feed ya
 * construida en `post`; aquí solo se extrae. Construirla otra vez en el cliente sería una tercera copia
 * del mapeo que podría divergir de las otras dos.
 */
export function fuenteReto(retoId: string): FuenteFeed {
  const base = `/api/retos/${encodeURIComponent(retoId)}/participaciones`;
  return {
    async siguientePagina(cursor) {
      const res = await fetch(`${base}?cursor=${encodeURIComponent(cursor)}`);
      if (!res.ok) throw new Error("participaciones");
      const data = (await res.json()) as {
        items: { post: PostFeed }[];
        nextCursor: string | null;
      };
      return { items: data.items.map((i) => i.post), nextCursor: data.nextCursor };
    },
  };
}

/**
 * FEED VERTICAL — scroll-snap, un vídeo por pantalla. La PRIMERA página llega ya renderizada
 * (`postsIniciales` + `cursorInicial`); al acercarse al final pide la siguiente a su `fuente` y la
 * anexa. MOVIL: inmersivo a sangre completa. DESKTOP (lg): columna de feed + panel de comentarios FIJO
 * del vídeo ACTIVO; flechas ↑/↓ navegan.
 *
 * Lo usan DOS superficies: el feed de inicio (fuente global) y el feed de un reto (fuente del reto,
 * abierto en la participación que se tocó). No hay dos componentes: forkearlo habría significado
 * mantener dos veces la carga/descarga por visibilidad —que es lo que hace que cientos de vídeos no
 * monten cientos de `<video>`— y cablear dos veces cada cosa que llegue (likes, comentarios, Boost).
 */
export function FeedVertical({
  postsIniciales,
  piezasIniciales = [],
  cursorInicial,
  haySesion = false,
  emailVerificado = false,
  fuente = fuenteGlobal,
  indiceInicial = 0,
  comentarioDestacado,
  aviso,
  soloMirar = false,
}: {
  postsIniciales: PostFeed[];
  /**
   * LA PUBLICIDAD de la primera página (Fase 9 · P7), cada pieza con el vídeo tras el que va. Solo la trae
   * el feed global; el de un reto no lleva publicidad (deslizar dentro de un reto no puede sacarte de él).
   */
  piezasIniciales?: PiezaColocada[];
  /**
   * ¿La sesión SOLO MIRA? (una cuenta de empresa; la decide `soloMirar` de `lib/solo-mirar` en el
   * servidor). Sin controles de participación: like y voto pasan a ser CIFRAS de solo lectura, no
   * hay denunciar, y los comentarios se leen sin caja de escribir.
   *
   * SE ESCONDEN, NO SE DESACTIVAN, y es por MARCA.md: el voto es el círculo de `--df-action`, la
   * ÚNICA acción de la pantalla; desactivado seguiría ocupando ese sitio sin hacer nada, y repetido
   * en cada vídeo del scroll. La cifra cuenta lo mismo sin prometer nada. La seguridad sigue en el
   * servidor (`mutatingRoute`): esto es que la pantalla no ofrezca lo que se va a negar.
   */
  soloMirar?: boolean;
  cursorInicial: string | null;
  /** ¿Hay sesión? Solo decide si el reproductor marca "visto" (un invitado no marca). El feed es
   *  público: esto NO oculta ni protege nada, y la seguridad real la aplica siempre el endpoint. */
  haySesion?: boolean;
  /** ¿El correo de la sesión está verificado? Solo lo usa el botón de denunciar, que aplica la MISMA
   *  regla que la ruta para no ofrecer lo que la API va a rechazar. */
  emailVerificado?: boolean;
  /** De dónde salen las páginas siguientes. Por defecto, el feed global. */
  fuente?: FuenteFeed;
  /** Índice del vídeo por el que abrir. Lo usa el feed de un reto para entrar por el que se tocó. */
  indiceInicial?: number;
  /**
   * Comentario al que se llega desde el aviso (`/feed?video=…&comentario=…`). Su vídeo es el PRIMERO
   * de `postsIniciales` —lo coloca ahí la página—, así que abrir el feed ya deja ese vídeo delante:
   * aquí solo queda enseñar sus comentarios y marcar cuál era.
   */
  comentarioDestacado?: string;
  /** Aviso honesto de la entrada (p. ej. el vídeo del enlace ya no está). Se puede cerrar. */
  aviso?: string;
}) {
  const [posts, setPosts] = useState<PostFeed[]>(postsIniciales);
  const [cursor, setCursor] = useState<string | null>(cursorInicial);
  // ┌─ LA PUBLICIDAD SE INTERCALA SIN TOCAR LA LISTA DE VÍDEOS (Fase 9 · P7) ──────────────────────┐
  // │ `posts` sigue siendo SOLO vídeos: todo lo que va por id (quitar uno roto, el contador de        │
  // │ comentarios, la hoja) no se entera de que existen piezas. Las piezas viven aparte, por el vídeo │
  // │ tras el que van, y se intercalan al pintar en `filas`. El índice ACTIVO cuenta FILAS: cuando la │
  // │ fila activa es una pieza, ningún vídeo es el activo (así ninguno suena detrás del anuncio) y el │
  // │ panel de comentarios sigue en el último vídeo visto. El feed de un reto no trae piezas, así que │
  // │ ahí filas = vídeos y nada cambia.                                                              │
  // └─────────────────────────────────────────────────────────────────────────────────────────────────┘
  const [piezas, setPiezas] = useState<ReadonlyMap<string, PiezaEntregada>>(
    () => new Map(piezasIniciales.map((p) => [p.despuesDe, p.pieza])),
  );
  const filas = useMemo(
    () =>
      posts.flatMap((post) => {
        const pieza = piezas.get(post.id);
        return pieza
          ? [
              { tipo: "post" as const, post },
              { tipo: "pieza" as const, pieza, tras: post },
            ]
          : [{ tipo: "post" as const, post }];
      }),
    [posts, piezas],
  );
  // Arranca en el índice pedido, NO en 0: si se pusiera a 0 y luego se corrigiera, el vídeo 0
  // autoreproduciría un instante antes de saltar al que el usuario tocó.
  const [activo, setActivo] = useState(indiceInicial);
  // MUTE del feed — DOS estados (una sola preferencia GLOBAL para todos los vídeos):
  //  - `silenciado`: PREFERENCIA del usuario (arranca en false = quiere sonido; el botón la togglea =
  //    mute opt-in).
  //  - `audioDesbloqueado`: PERMISO del navegador (arranca en false; el navegador bloquea el autoplay
  //    con sonido sin gesto). Pasa a true en el PRIMER gesto del usuario.
  // El mute EFECTIVO que aplican los players y pinta el icono es `silenciado || !audioDesbloqueado`:
  // el autoplay SIEMPRE arranca mudo (garantizado) y el icono NUNCA miente sobre lo que se oye.
  const [silenciado, setSilenciado] = useState(false);
  const [audioDesbloqueado, setAudioDesbloqueado] = useState(false);
  const mutedEfectivo = silenciado || !audioDesbloqueado;
  // Rótulo "toca para activar el sonido": SOLO mientras el audio está bloqueado y la preferencia es
  // sonido. Si el usuario silencia a propósito (silenciado), no se muestra; al desbloquear, desaparece.
  const mostrarHintSonido = !audioDesbloqueado && !silenciado;
  // Guarda anti-solape de la paginacion: es un ref (no se pinta), asi que no dispara renders.
  const cargandoRef = useRef(false);
  const columna = useRef<HTMLDivElement | null>(null);
  const secciones = useRef<HTMLElement[]>([]);
  // Índice del vídeo ACTIVO en un ref, para leerlo SIN closure obsoleto desde el listener de unlock.
  const activoRef = useRef(0);
  useEffect(() => {
    activoRef.current = activo;
  }, [activo]);

  // Activa el sonido del vídeo ACTIVO EN EL MISMO STACK del gesto: pone `muted=false` y reproduce. Es la
  // ÚNICA forma de que el navegador deje pasar de mudo a audible un vídeo autoplayado (la activación por
  // gesto es in-stack; un unmute async —en el efecto del player— NO se honra). El `play()` posterior
  // cubre el caso en que el navegador pause al desmutear. Solo refs -> callback estable.
  const activarSonidoVideoActivo = useCallback((): void => {
    const v = secciones.current[activoRef.current]?.querySelector("video");
    if (v) {
      v.muted = false;
      void v.play().catch(() => {});
    }
  }, []);

  // UNLOCK del audio al PRIMER gesto del usuario (el navegador exige un gesto para permitir sonido).
  // Un ÚNICO listener en el contenedor del feed. Se escucha `pointerup` (NO `pointerdown`): en TOUCH el
  // pointerdown NO otorga activación de usuario —la otorga el pointerup/touchend—, así que activar el
  // sonido en pointerdown lo bloquea el navegador. Además un SCROLL dispara `pointercancel` (no
  // pointerup), así que este listener solo salta en TAPS reales (que sí activan) y NO en scroll puro
  // (por eso el icono no miente: un scroll sin tap puede no desbloquear, es esperado). Al saltar:
  // desbloquea y, si la preferencia es sonido, activa el vídeo activo IN-STACK (dentro del gesto);
  // los siguientes suenan solos porque ya hay activación. Se auto-retira (`once`).
  useEffect(() => {
    const cont = columna.current;
    if (!cont || audioDesbloqueado) return;
    const desbloquear = (): void => {
      setAudioDesbloqueado(true);
      if (!silenciado) activarSonidoVideoActivo();
    };
    cont.addEventListener("pointerup", desbloquear, { once: true });
    cont.addEventListener("keydown", desbloquear, { once: true });
    return () => {
      cont.removeEventListener("pointerup", desbloquear);
      cont.removeEventListener("keydown", desbloquear);
    };
  }, [audioDesbloqueado, silenciado, activarSonidoVideoActivo]);

  // ENTRAR por el vídeo pedido (feed de un reto: el que se tocó en la rejilla). Sin animación y una
  // sola vez: es la posición de partida, no un desplazamiento que el usuario deba ver.
  useEffect(() => {
    if (indiceInicial <= 0) return;
    secciones.current[indiceInicial]?.scrollIntoView({ behavior: "auto", block: "start" });
    // Solo al montar: si dependiera de `posts`, cada página anexada devolvería al usuario al principio.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Detecta el video ACTIVO. Se re-suscribe cuando cambia el numero de posts (al anexar pagina) para
  // observar tambien las secciones nuevas.
  useEffect(() => {
    const io = new IntersectionObserver(
      (entradas) => {
        for (const e of entradas) {
          if (e.isIntersecting && e.intersectionRatio >= 0.6) {
            const i = secciones.current.indexOf(e.target as HTMLElement);
            if (i >= 0) setActivo(i);
          }
        }
      },
      { root: columna.current, threshold: 0.6 },
    );
    for (const s of secciones.current.slice(0, filas.length)) io.observe(s);
    return () => io.disconnect();
  }, [filas.length]);

  // Paginacion: al acercarse al final (a <=2 del ultimo) y habiendo cursor, pide la siguiente pagina.
  useEffect(() => {
    if (cursor === null || cargandoRef.current) return;
    if (activo < filas.length - 2) return;
    let vivo = true;
    cargandoRef.current = true;
    void (async () => {
      try {
        // `posts.length` = vídeos ya enseñados: con eso el servidor sabe dónde caen los huecos.
        const data = await fuente.siguientePagina(cursor, posts.length);
        if (!vivo) return;
        setPosts((prev) => [...prev, ...data.items]);
        if (data.piezas && data.piezas.length > 0) {
          const nuevas = data.piezas;
          setPiezas((prev) => {
            const m = new Map(prev);
            for (const p of nuevas) m.set(p.despuesDe, p.pieza);
            return m;
          });
        }
        setCursor(data.nextCursor);
      } catch {
        /* fallo de red: se reintentara al seguir desplazandose */
      } finally {
        cargandoRef.current = false;
      }
    })();
    return () => {
      vivo = false;
    };
  }, [activo, cursor, posts.length, filas.length, fuente]);

  // Un vídeo cuyo objeto ya no existe (404/410) se retira del scroll: no debe ocupar un slide roto.
  // Esto es robustez de cliente, NO moderación (Fase 5: el servidor filtra los REMOVED del feed).
  const quitarPost = useCallback((id: string): void => {
    setPosts((prev) => prev.filter((p) => p.id !== id));
  }, []);

  // COMENTARIOS: el contador de un vídeo se actualiza con el número que devuelve el servidor tras
  // publicar o borrar (el de la BD, no una suma local). La hoja de móvil guarda QUÉ vídeo tiene abierto.
  const [hoja, setHoja] = useState<string | null>(null);
  const cerrarHoja = useCallback((): void => setHoja(null), []);
  const alContador = useCallback((videoId: string, comentarios: number): void => {
    setPosts((prev) => prev.map((p) => (p.id === videoId ? { ...p, comentarios } : p)));
  }, []);
  // "Comentar": en escritorio el panel ya está a la vista, así que enfoca su caja; en móvil abre la hoja.
  const abrirComentarios = (videoId: string): void => {
    const escritorio =
      typeof window.matchMedia === "function" && window.matchMedia("(min-width: 1024px)").matches;
    const caja = escritorio ? document.getElementById(`comentar-${videoId}`) : null;
    if (caja) caja.focus();
    else setHoja(videoId);
  };
  const postHoja = hoja ? posts.find((p) => p.id === hoja) : undefined;

  // DEEP-LINK del aviso: el vídeo del comentario es el primero (lo pone la página). En ESCRITORIO el
  // panel ya está a la vista, así que no hay nada que abrir; en MÓVIL hay que abrir la hoja, o el
  // usuario aterrizaría en el vídeo correcto sin ver el comentario del que hablaba el aviso.
  const videoAncla = comentarioDestacado ? (postsIniciales[0]?.id ?? null) : null;
  // El estado NO puede nacer con la hoja abierta: el servidor no sabe si esto es un móvil (lo dice
  // `matchMedia`, que solo existe en el navegador), así que abrirla en el primer render rompería la
  // hidratación. Por eso se abre AQUÍ, después de montar, aunque la regla prefiera lo contrario.
  useEffect(() => {
    if (!videoAncla) return;
    const escritorio =
      typeof window.matchMedia === "function" && window.matchMedia("(min-width: 1024px)").matches;
    // Un render de más al entrar por el enlace, a cambio de no romper la hidratación: aceptado.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!escritorio) setHoja(videoAncla);
  }, [videoAncla]);

  const irA = (i: number): void => {
    const dest = Math.max(0, Math.min(filas.length - 1, i));
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    secciones.current[dest]?.scrollIntoView({
      behavior: reduce ? "auto" : "smooth",
      block: "start",
    });
  };

  return (
    <div className="lg:grid lg:h-[100svh] lg:grid-cols-[minmax(0,1fr)_380px]">
      {/* Columna del vídeo. `relative` AQUÍ (no en la rejilla entera) para que las flechas se anclen a
          ESTA columna: antes colgaban de la rejilla con un `right-[376px]` calculado a mano contra el
          ancho del panel, así que cualquier cambio de ese ancho las descuadraba. */}
      <div className="relative min-w-0">
        <div
          ref={columna}
          className="h-[100svh] snap-y snap-mandatory overflow-y-auto overscroll-y-contain"
        >
          {filas.map((fila, i) =>
            fila.tipo === "pieza" ? (
              <PiezaFeed
                key={`pieza-${fila.tras.id}`}
                pieza={fila.pieza}
                // P8: la misma regla que el botón de denunciar de un vídeo; nada para quien solo mira.
                denuncia={soloMirar ? null : { haySesion, emailVerificado }}
                alRef={(el) => {
                  if (el) secciones.current[i] = el;
                }}
              />
            ) : (
              <PostInicio
                key={fila.post.id}
                post={fila.post}
                alRef={(el) => {
                  if (el) secciones.current[i] = el;
                }}
                haySesion={haySesion}
                emailVerificado={emailVerificado}
                muted={mutedEfectivo}
                mostrarHint={mostrarHintSonido}
                esActivo={i === activo}
                onToggleSilencio={(estabaMudo) => {
                  // Decide según el SNAPSHOT (lo que el usuario VEÍA al pulsar), no según el estado ya
                  // cambiado por el unlock: si estaba mudo, quiere sonido (desbloquea + preferencia = sonido);
                  // si sonaba, mutea (opt-in).
                  if (estabaMudo) {
                    setAudioDesbloqueado(true);
                    setSilenciado(false);
                    activarSonidoVideoActivo(); // IN-STACK: suena ya, no espera al efecto async del player
                  } else {
                    setSilenciado(true);
                  }
                }}
                onNoDisponible={() => quitarPost(fila.post.id)}
                onComentar={() => abrirComentarios(fila.post.id)}
                soloMirar={soloMirar}
              />
            ),
          )}
        </div>

        {/* Flechas de navegación — solo escritorio, ancladas al borde derecho de SU columna. */}
        <div className="pointer-events-none absolute top-1/2 right-4 hidden -translate-y-1/2 flex-col gap-3 lg:flex">
          <Flecha dir="up" onClick={() => irA(activo - 1)} disabled={activo === 0} />
          <Flecha
            dir="down"
            onClick={() => irA(activo + 1)}
            disabled={activo >= filas.length - 1}
          />
        </div>
      </div>

      {posts.length > 0
        ? (() => {
            // El vídeo de la fila activa; si la activa es una pieza, el vídeo tras el que va (el
            // último que se vio): el panel no se queda vacío ni salta a otro vídeo.
            const fila = filas[activo];
            const post =
              (fila?.tipo === "post"
                ? fila.post
                : fila?.tipo === "pieza"
                  ? fila.tras
                  : undefined) ?? posts[0]!;
            return (
              <PanelComentarios
                post={post}
                haySesion={haySesion}
                emailVerificado={emailVerificado}
                onContador={alContador}
                anclaComentario={post.id === videoAncla ? comentarioDestacado : undefined}
                soloMirar={soloMirar}
              />
            );
          })()
        : null}

      {postHoja ? (
        <HojaComentarios
          post={postHoja}
          haySesion={haySesion}
          emailVerificado={emailVerificado}
          onContador={alContador}
          onCerrar={cerrarHoja}
          anclaComentario={postHoja.id === videoAncla ? comentarioDestacado : undefined}
          soloMirar={soloMirar}
        />
      ) : null}

      {aviso ? <AvisoEntrada texto={aviso} /> : null}
    </div>
  );
}

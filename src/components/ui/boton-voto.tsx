"use client";

import { useCallback, useState, useSyncExternalStore } from "react";

import { estaVista, suscribirVistas } from "@/lib/visto-cliente";
import {
  accionQuitar,
  accionVotar,
  estadoBoton,
  suscribirVotos,
  votosMostrados,
  votoVisible,
} from "@/lib/voto-cliente";

import { ContadorVotos } from "./contador-votos";
import { useNavegarDuro } from "@/components/enlace";
import { useTextos } from "@/components/textos-provider";

/**
 * BOTÓN DE VOTAR + RECUENTO — ÚNICO componente, montado donde hay reproductor (el rail del feed y el
 * modal del detalle del reto). La celda de la rejilla del reto NO lo lleva: allí el usuario aún no ha
 * reproducido nada, así que el botón nacería siempre bloqueado — enseña solo el `ContadorVotos`.
 *
 * ┌─ EL BOTÓN REFLEJA EL ESTADO REAL. Ni toque muerto, ni éxito-y-revierte ────────────────────────┐
 * │ - El estado inicial viene en el PAYLOAD (`miVoto`, `retoAbierto`), no de una ida y vuelta: se   │
 * │   pinta bien EN LA CARGA, no tras el primer tap.                                                │
 * │ - El gate de "visto" se lee EN VIVO del registro de `visto-cliente`: mientras no esté vista, el │
 * │   botón dice "reproduce para votar" en vez de ofrecer un "Votar" que el servidor tumbaría.      │
 * │ - Al pulsar, el cambio es OPTIMISTA y se DESHACE entero si el servidor dice que no.             │
 * │ - Un invitado no ve un botón muerto: va a /entrar con vuelta a donde estaba.                     │
 * └────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * TRATAMIENTO heredado del style-guide (`VotoDemo`) y del brief: relleno PLANO (`bg-action`, sin
 * degradado: los CTA no lo llevan) sobre `text-void`, el rayo, "Votar" -> "Votado", y la confirmación
 * en `--df-ok`. El recuento es la primitiva `ContadorVotos` (neutro, golpe seco). Aquí no se dibuja
 * nada nuevo: se ensambla.
 *
 * UN SOLO ACENTO POR PANTALLA: este es el de la superficie de reproducción. El diálogo de mover es la
 * única otra cosa que puede llevarlo, y solo mientras está abierto (es LA acción en ese momento).
 */

/** El rayo. Fuente única: la definió el feed y aquí se reutiliza con el mismo trazo del sistema. */
export function IconoVoto({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M13 3 5 14h5l-1 7 8-11h-5l1-7Z" />
    </svg>
  );
}

/**
 * RECUENTO SOLO LECTURA que respeta tu delta optimista. Lo usa la celda de la rejilla del reto, que NO
 * lleva botón: sin esto, votar en el modal y cerrarlo dejaría la celda de debajo con el número viejo —
 * dos sitios de la misma pantalla contándose cosas distintas.
 */
export function RecuentoVotos({
  retoId,
  participacionId,
  votos,
  miVoto,
  className = "",
}: {
  retoId: string;
  participacionId: string;
  /** Total del payload de ESTA superficie. */
  votos: number;
  /** Voto del usuario en este reto SEGÚN ESE MISMO payload: dice si `votos` ya lo contaba. */
  miVoto: string | null;
  className?: string;
}) {
  const mostrados = useSyncExternalStore(
    suscribirVotos,
    () => votosMostrados({ retoId, participacionId, votos, miVoto }),
    () => votos, // en el servidor no hay store: manda el total del payload, tal cual
  );
  return <ContadorVotos votos={mostrados} className={className} />;
}

/**
 * Suscripción a los DOS registros (vistas y votos), con la forma de `useSyncExternalStore`.
 *
 * SOLO LEE. El estado inicial sale del prop `miVoto` a través de `votoVisible`, que es pura: el render
 * no escribe en el store compartido ni avisa a otros componentes a media renderización. Y como el
 * fallback ya devuelve el valor del payload desde el PRIMER render —también en el snapshot del
 * servidor—, no hay parpadeo ni desajuste de hidratación: el botón nace pintado.
 */
function useEstadoVoto(
  retoId: string,
  participacionId: string,
  miVoto: string | null,
  votos: number,
) {
  const visto = useSyncExternalStore(
    suscribirVistas,
    () => estaVista(participacionId),
    () => false, // en el servidor nunca hay marca: el primer pintado es el conservador
  );
  const votoActual = useSyncExternalStore(
    suscribirVotos,
    () => votoVisible(retoId, miVoto),
    () => miVoto, // en el servidor no hay store: manda el payload, que es justo lo que hay que pintar
  );
  const mostrados = useSyncExternalStore(
    suscribirVotos,
    () => votosMostrados({ retoId, participacionId, votos, miVoto }),
    () => votos,
  );
  return { visto, votoActual, mostrados };
}

export interface BotonVotoProps {
  retoId: string;
  participacionId: string;
  /** Recuento que trajo el payload. El delta de TU acción se le suma encima. */
  votos: number;
  /** Voto del usuario en ESTE reto, del payload. Siembra el estado compartido en el primer montaje. */
  miVoto: string | null;
  retoAbierto: boolean;
  haySesion: boolean;
  /** ¿Es mi propia participación? No se vota (el servidor responde AUTOVOTO). */
  esMia?: boolean;
  /** Sobre vídeo (feed) el botón es un círculo con etiqueta debajo; en el modal, un botón normal. */
  variante?: "rail" | "barra";
}

export function BotonVoto({
  retoId,
  participacionId,
  votos,
  miVoto,
  retoAbierto,
  haySesion,
  esMia = false,
  variante = "barra",
}: BotonVotoProps) {
  // El render NO escribe en el store: `useEstadoVoto` solo lee, con el prop como respaldo. La siembra
  // ocurre perezosamente dentro del handler, justo antes de aplicar el cambio (ver `voto-cliente`).
  const { visto, votoActual, mostrados } = useEstadoVoto(retoId, participacionId, miVoto, votos);
  const [aviso, setAviso] = useState<string | null>(null);
  const [mover, setMover] = useState<{ mensaje: string; votoActualEn: string | null } | null>(null);
  const navegarDuro = useNavegarDuro();
  const t = useTextos("voto");
  const [ocupado, setOcupado] = useState(false);

  const estado = estadoBoton({
    retoAbierto,
    haySesion,
    visto,
    votoActual,
    participacionId,
    esMia,
  });

  const alPulsar = useCallback(async () => {
    setAviso(null);
    if (estado === "invitado") {
      // La vuelta se lee AQUÍ, no de una prop: es la ruta en la que el usuario está de verdad, y
      // ninguna pantalla puede equivocarse al pasarla. Siempre local, así que no abre open-redirect.
      const vuelta = window.location.pathname + window.location.search;
      // EN DURO, con `navegarDuro` (la misma puerta que el login y el logout): el router de cliente
      // guardaría lo pre-cargado como invitado. Era también el último aviso de lint del proyecto.
      navegarDuro(`/entrar?siguiente=${encodeURIComponent(vuelta)}`);
      return;
    }
    if (estado !== "votar" && estado !== "votado") return;

    setOcupado(true);
    try {
      // `miVoto` viaja con la acción: es lo que permite sembrar el estado previo justo antes de
      // aplicar, y con él el ORIGEN del movimiento (a quién hay que restarle el voto).
      const r =
        estado === "votado"
          ? await accionQuitar({ retoId, participacionId, miVoto })
          : await accionVotar({ retoId, participacionId, miVoto });
      if (r.estado === "requiere-mover") {
        setMover({ mensaje: r.mensaje ?? t("yaVotoOtra"), votoActualEn: r.votoActualEn });
      } else if (r.estado === "sin-ver" || r.estado === "rechazado") {
        // La frase del servidor, ya en su idioma; si no trajo ninguna, la de reserva de este espacio.
        setAviso(r.mensaje ?? (r.estado === "sin-ver" ? t("sinVer") : t("errorVotar")));
      }
    } finally {
      setOcupado(false);
    }
  }, [estado, retoId, participacionId, miVoto, navegarDuro, t]);

  const confirmarMover = useCallback(async () => {
    setMover(null);
    setOcupado(true);
    try {
      const r = await accionVotar({ retoId, participacionId, permitirMover: true, miVoto });
      if (r.estado === "sin-ver" || r.estado === "rechazado") {
        setAviso(r.mensaje ?? (r.estado === "sin-ver" ? t("sinVer") : t("errorVotar")));
      }
    } finally {
      setOcupado(false);
    }
  }, [retoId, participacionId, miVoto, t]);

  const votado = estado === "votado";
  const bloqueado = estado === "cerrado" || estado === "no-votable" || estado === "sin-ver";
  const etiqueta = t(`texto_${estado}`);
  // «sin ver», con la frase de `voto.sinVer` (la ruta dice lo mismo: test de igualdad, P5b3).
  const aria = estado === "sin-ver" ? t("sinVer") : t(`aria_${estado}`);

  const contador = (
    <span className="tabular-nums">
      <ContadorVotos votos={mostrados} />
    </span>
  );

  // RAIL (feed): círculo de --df-action con el rayo y el recuento debajo, como el resto de acciones.
  if (variante === "rail") {
    return (
      <div className="flex flex-col items-center gap-1">
        <button
          type="button"
          onClick={() => void alPulsar()}
          disabled={bloqueado || ocupado}
          aria-label={aria}
          title={estado === "sin-ver" ? t("sinVer") : undefined}
          className={`flex h-14 w-14 items-center justify-center rounded-full text-void transition-[filter,background-color] duration-[var(--df-dur-fast)] ease-mechanical ${
            votado ? "bg-ok" : "bg-action"
          } ${bloqueado ? "opacity-45" : "hover:brightness-110"}`}
        >
          <IconoVoto className="h-6 w-6" />
        </button>
        <span className="text-2xs font-semibold text-video-texto lg:text-text-dim">{contador}</span>
        {mover ? (
          <DialogoMover
            mensaje={mover.mensaje}
            onConfirmar={() => void confirmarMover()}
            onCancelar={() => setMover(null)}
          />
        ) : null}
        {aviso ? <Aviso texto={aviso} /> : null}
      </div>
    );
  }

  // BARRA (modal del detalle): botón con texto + recuento al lado.
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        onClick={() => void alPulsar()}
        disabled={bloqueado || ocupado}
        className={`inline-flex items-center gap-2 rounded-sm px-5 py-2.5 text-sm font-semibold text-void transition-[filter] duration-150 ease-mechanical disabled:opacity-60 ${
          votado ? "bg-ok" : "bg-action"
        } ${bloqueado ? "" : "hover:brightness-110"}`}
      >
        <IconoVoto />
        {etiqueta}
      </button>
      <span className="text-xl font-semibold text-text">
        {contador} <span className="text-sm font-normal text-text-dim">{t("etiquetaVotos")}</span>
      </span>
      {votado ? <span className="text-sm text-ok">{t("votoRegistrado")}</span> : null}
      {estado === "sin-ver" ? <span className="text-sm text-text-dim">{t("sinVer")}</span> : null}
      {mover ? (
        <DialogoMover
          mensaje={mover.mensaje}
          onConfirmar={() => void confirmarMover()}
          onCancelar={() => setMover(null)}
        />
      ) : null}
      {aviso ? <Aviso texto={aviso} /> : null}
    </div>
  );
}

/*
 * El texto del botón y lo que oye un lector de pantalla, POR ESTADO, viven en los textos (`voto.texto_*`
 * y `voto.aria_*`, Fase 11 · P5b1). Copy HUMANO, nunca el código del estado; y el botón NO puede decir
 * «Votar» cuando no se puede votar.
 */

function Aviso({ texto }: { texto: string }) {
  return (
    <p role="status" className="text-2xs text-alarm">
      {texto}
    </p>
  );
}

/**
 * Confirmación de MOVER. El voto es único por reto, así que moverlo se lo quita a otra persona: se
 * pregunta siempre, y el servidor no mueve nada sin `permitirMover` (el consentimiento no es solo de
 * la UI). El acento SOLO aquí mientras está abierto: es LA acción de la pantalla en ese momento.
 */
function DialogoMover({
  mensaje,
  onConfirmar,
  onCancelar,
}: {
  mensaje: string;
  onConfirmar: () => void;
  onCancelar: () => void;
}) {
  const t = useTextos("voto");
  return (
    <div
      role="alertdialog"
      aria-label={t("moverAria")}
      className="fixed inset-x-4 bottom-24 z-50 mx-auto max-w-sm rounded-sm border border-line bg-surface/95 p-4 text-left shadow-[var(--df-shadow-md)] backdrop-blur-md"
    >
      <p className="text-sm text-text">{mensaje}</p>
      <p className="mt-0.5 text-2xs text-text-dim">{t("moverPregunta")}</p>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          autoFocus
          onClick={onConfirmar}
          className="rounded-sm bg-action px-4 py-2 text-sm font-semibold text-void transition-[filter] duration-150 ease-mechanical hover:brightness-110"
        >
          {t("moverMiVoto")}
        </button>
        <button
          type="button"
          onClick={onCancelar}
          className="rounded-sm border border-line px-4 py-2 text-sm text-text transition-colors duration-[var(--df-dur-fast)] ease-mechanical hover:bg-raised"
        >
          {t("cancelar")}
        </button>
      </div>
    </div>
  );
}

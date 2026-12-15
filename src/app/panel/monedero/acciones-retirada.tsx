"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import {
  AJUSTE_NOTA_MAX,
  FRASE_RECHAZO,
  MOTIVO_RECHAZO_LIBRE,
  type MotivoRechazo,
  VALORES_MOTIVO_RECHAZO,
} from "@/config/constants";
import { TextoConSoporte } from "@/components/soporte";
import { Boton } from "@/components/ui/boton";
import { mensajeDe, postJsonCsrf } from "@/lib/cliente-http";
import {
  esDevolucion,
  REFERENCIA_PAGO_MAX,
  validarMotivoRechazo,
  type EstadoRetirada,
} from "@/lib/retirada";

/**
 * LOS BOTONES DE UNA RETIRADA. Solo se pintan los estados a los que SE PUEDE ir, y esa lista viene
 * del servidor (`siguientesEstados`), no de un `if` escrito aquí: un botón que el servidor va a
 * rechazar es una promesa que la pantalla no puede cumplir.
 *
 * LOS BOTONES DICEN EL VERBO (PQA-1): «Marcar en proceso», «Marcar como pagada», «Rechazar»,
 * «Devolver al usuario». Antes decían el ESTADO («En proceso», «Finalizar») y no se sabía si eran una
 * etiqueta o una acción. Las frases llegan del servidor (`frasesAccionesRetirada`, del diccionario).
 *
 * DOS ACCIONES PIDEN CONFIRMACIÓN:
 *  - ir a REJECTED —«Rechazar» antes de transferir, «Devolver al usuario» desde EN PROCESO, cuando la
 *    transferencia rebotó—: mueve dinero (lo devuelve) y lleva a un estado FINAL, con motivo de una
 *    lista cerrada que la persona va a leer;
 *  - «Marcar como pagada»: también es FINAL, y lleva un campo OPCIONAL con la referencia de la
 *    transferencia para encontrarla en el extracto.
 */

/**
 * El nombre CORTO de cada motivo, para el desplegable. La frase larga —la que lee la persona— vive
 * en `FRASE_RECHAZO` y se enseña debajo antes de confirmar: un desplegable con párrafos no se lee.
 */
const ETIQUETA_MOTIVO: Record<MotivoRechazo, string> = {
  DATOS_BANCARIOS: "Los datos bancarios no funcionan",
  CUENTA_NO_VERIFICADA: "Falta verificar la cuenta",
  SOSPECHA_FRAUDE: "En revisión por actividad sospechosa",
  OTRO: "Otro (lo escribo yo)",
};

type Confirmando = null | "PAID" | "REJECTED";

/** Las frases de los botones, ya rellenas: las construye el servidor (`frasesAccionesRetirada`). */
export interface FrasesAccionesRetirada {
  aceptar: string;
  marcarEnProceso: string;
  marcarPagada: string;
  rechazar: string;
  devolver: string;
  confirmarPagada: string;
  confirmarRechazo: string;
  confirmarDevolucion: string;
  cancelar: string;
  preguntaPagada: string;
  referenciaEtiqueta: string;
  referenciaAyuda: string;
  preguntaRechazo: string;
  preguntaDevolucion: string;
}

export function AccionesRetirada({
  retiradaId,
  estado,
  siguientes,
  frases,
}: {
  retiradaId: string;
  /** Dónde está ahora: desde EN PROCESO, ir a REJECTED es «Devolver al usuario». */
  estado: EstadoRetirada;
  siguientes: readonly EstadoRetirada[];
  frases: FrasesAccionesRetirada;
}) {
  const router = useRouter();
  const idReferencia = useId();
  const [ocupado, setOcupado] = useState<EstadoRetirada | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState<Confirmando>(null);
  const [motivo, setMotivo] = useState<MotivoRechazo | "">("");
  const [motivoTexto, setMotivoTexto] = useState("");
  const [referencia, setReferencia] = useState("");

  const libre = motivo === MOTIVO_RECHAZO_LIBRE;
  const puedeRechazar = validarMotivoRechazo(motivo || null, libre ? motivoTexto : null).ok;
  const devolviendo = esDevolucion(estado, "REJECTED");

  const ETIQUETA: Partial<Record<EstadoRetirada, string>> = {
    APPROVED: frases.aceptar,
    PROCESSING: frases.marcarEnProceso,
    PAID: frases.marcarPagada,
    REJECTED: devolviendo ? frases.devolver : frases.rechazar,
  };

  async function mover(hasta: EstadoRetirada) {
    setError(null);
    setOcupado(hasta);
    const r = await postJsonCsrf("/api/panel/monedero/transicion", {
      retiradaId,
      hasta,
      // El motivo SOLO viaja al ir a REJECTED, y la referencia SOLO al pagar: en el resto el servidor
      // los rechazaría, y con razón.
      ...(hasta === "REJECTED"
        ? { motivo, ...(libre ? { motivoTexto: motivoTexto.trim() } : {}) }
        : {}),
      ...(hasta === "PAID" && referencia.trim() ? { referencia: referencia.trim() } : {}),
    });
    setOcupado(null);
    if (!r.ok) {
      setError(mensajeDe(r.data) || "No hemos podido mover esa retirada.");
      return;
    }
    setConfirmando(null);
    router.refresh();
  }

  if (siguientes.length === 0) {
    // Estado FINAL: no hay nada que ofrecer, y un botón desactivado sugeriría que sí.
    return null;
  }

  if (confirmando === "PAID") {
    return (
      <div className="flex w-full flex-col gap-2" data-confirmar-pagada>
        <span className="text-xs text-text-dim">{frases.preguntaPagada}</span>
        <label htmlFor={idReferencia} className="text-xs text-text">
          {frases.referenciaEtiqueta}
        </label>
        <input
          id={idReferencia}
          type="text"
          value={referencia}
          maxLength={REFERENCIA_PAGO_MAX}
          onChange={(e) => setReferencia(e.target.value)}
          className="min-h-[40px] w-full max-w-md rounded-sm border border-line bg-raised px-3 text-sm text-text"
        />
        <span className="text-2xs text-text-dim">{frases.referenciaAyuda}</span>
        <span className="flex flex-wrap items-center gap-2">
          <Boton
            variante="secundario"
            onClick={() => void mover("PAID")}
            disabled={ocupado !== null}
          >
            {ocupado === "PAID" ? "…" : frases.confirmarPagada}
          </Boton>
          <Boton variante="fantasma" onClick={() => setConfirmando(null)}>
            {frases.cancelar}
          </Boton>
        </span>
        {error ? (
          <span role="alert" className="text-xs text-alarm">
            {error}
          </span>
        ) : null}
      </div>
    );
  }

  if (confirmando === "REJECTED") {
    /* EL MOTIVO SE ELIGE DE UNA LISTA, y es la decisión de la pieza: esta frase la lee la persona a
       la que le estás devolviendo su dinero. Un campo libre acaba, un martes con prisa, en un "datos
       mal". La lista garantiza una frase clara y que dice QUÉ HACER; "Otro" cubre el caso raro. */
    return (
      <div className="flex w-full flex-col gap-2" data-confirmar-rechazo>
        <span className="text-xs text-text-dim">
          {devolviendo ? frases.preguntaDevolucion : frases.preguntaRechazo}
        </span>
        <select
          aria-label="Motivo"
          value={motivo}
          onChange={(e) => setMotivo(e.target.value as MotivoRechazo | "")}
          className="min-h-[40px] w-full max-w-md rounded-sm border border-line bg-raised px-3 text-sm text-text"
        >
          <option value="">Elige un motivo…</option>
          {VALORES_MOTIVO_RECHAZO.map((m) => (
            <option key={m} value={m}>
              {ETIQUETA_MOTIVO[m]}
            </option>
          ))}
        </select>
        {libre ? (
          <textarea
            aria-label="Motivo escrito"
            value={motivoTexto}
            rows={2}
            maxLength={AJUSTE_NOTA_MAX}
            onChange={(e) => setMotivoTexto(e.target.value)}
            placeholder="Escríbelo como se lo dirías a la persona: lo va a leer tal cual."
            className="w-full max-w-md rounded-sm border border-line bg-raised px-3 py-2 text-sm text-text"
          />
        ) : (
          motivo && (
            // Lo que la persona va a leer, ANTES de pulsar: la lista enseña etiquetas cortas.
            <span className="max-w-md text-xs leading-relaxed text-text-dim">
              Le diremos: «<TextoConSoporte texto={FRASE_RECHAZO[motivo]} caso="COBRO" />»
            </span>
          )
        )}
        <span className="flex flex-wrap items-center gap-2">
          <Boton
            variante="peligro"
            onClick={() => void mover("REJECTED")}
            disabled={ocupado !== null || !puedeRechazar}
          >
            {ocupado === "REJECTED"
              ? "…"
              : devolviendo
                ? frases.confirmarDevolucion
                : frases.confirmarRechazo}
          </Boton>
          <Boton variante="fantasma" onClick={() => setConfirmando(null)}>
            {frases.cancelar}
          </Boton>
        </span>
        {error ? (
          <span role="alert" className="text-xs text-alarm">
            {error}
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {siguientes.map((hasta) =>
        hasta === "REJECTED" ? null : (
          <Boton
            key={hasta}
            variante="secundario"
            data-accion-retirada={hasta}
            onClick={() => (hasta === "PAID" ? setConfirmando("PAID") : void mover(hasta))}
            disabled={ocupado !== null}
          >
            {ocupado === hasta ? "…" : ETIQUETA[hasta]}
          </Boton>
        ),
      )}
      {siguientes.includes("REJECTED") ? (
        <Boton
          variante="fantasma"
          data-accion-retirada="REJECTED"
          onClick={() => setConfirmando("REJECTED")}
          disabled={ocupado !== null}
        >
          {ETIQUETA.REJECTED}
        </Boton>
      ) : null}
      {error ? (
        <span role="alert" className="text-xs text-alarm">
          {error}
        </span>
      ) : null}
    </div>
  );
}

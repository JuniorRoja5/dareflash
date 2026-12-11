"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { RECALCULO_MOTIVO_MAX, RECALCULO_MOTIVO_MIN } from "@/config/constants";
import { mensajeDe, postJsonCsrf } from "@/lib/cliente-http";

type Fase = "cerrado" | "confirmar" | "enviando";

/**
 * «RECALCULAR DESDE LOS MOVIMIENTOS» (PRC) — el botón de un descuadre abierto de motivo DESCUADRE.
 *
 * Antes de tocar nada dice, en llano, qué va a pasar: de cuánto a cuánto pasa el saldo y qué verá la
 * persona. Las cifras llegan ya formateadas del servidor (las de AHORA, no las del día que se detectó);
 * el servidor las vuelve a leer con la cuenta bloqueada al aplicar. El motivo es obligatorio: queda en
 * la auditoría.
 */
export function RecalcularDescuadre({
  incidenteId,
  antes,
  despues,
}: {
  incidenteId: string;
  /** El saldo de ahora, formateado («$150.00», «150 puntos»). */
  antes: string;
  /** Lo que suman sus movimientos, formateado. */
  despues: string;
}) {
  const router = useRouter();
  const [fase, setFase] = useState<Fase>("cerrado");
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const limpio = motivo.trim();
  const valido = limpio.length >= RECALCULO_MOTIVO_MIN && limpio.length <= RECALCULO_MOTIVO_MAX;

  async function aplicar(): Promise<void> {
    setFase("enviando");
    setError(null);
    try {
      const r = await postJsonCsrf<{ cerrado?: boolean }>(
        "/api/panel/monedero/descuadres/recalcular",
        { incidenteId, motivo: limpio },
      );
      if (r.ok) {
        router.refresh();
        return;
      }
      setError(mensajeDe(r.data) || "No se pudo recalcular el saldo.");
    } catch {
      setError("No hemos podido conectar. Reinténtalo.");
    }
    setFase("confirmar");
  }

  if (fase === "cerrado") {
    return (
      <button
        type="button"
        data-recalcular={incidenteId}
        onClick={() => setFase("confirmar")}
        className="min-h-[36px] rounded-sm border border-line px-3 text-sm font-medium text-text transition-colors hover:bg-raised"
      >
        Recalcular desde los movimientos
      </button>
    );
  }

  return (
    <div
      role="group"
      aria-label="Confirmar el recálculo del saldo"
      data-confirmar-recalculo={incidenteId}
      className="space-y-3 rounded-sm border border-line bg-surface/60 p-4"
    >
      <p className="text-sm text-text">
        El saldo pasará de <span className="font-semibold tabular-nums">{antes}</span> a{" "}
        <span className="font-semibold tabular-nums">{despues}</span> (lo que suman sus
        movimientos). La persona verá <span className="font-semibold tabular-nums">{despues}</span>.
      </p>
      <label className="block text-2xs font-semibold tracking-widest text-text-dim uppercase">
        Motivo (obligatorio)
        <textarea
          value={motivo}
          rows={2}
          maxLength={RECALCULO_MOTIVO_MAX}
          onChange={(e) => setMotivo(e.target.value)}
          placeholder="Qué pasó y por qué el saldo bueno es el de los movimientos. Queda en la auditoría."
          className="mt-1 w-full rounded-sm border border-line bg-raised px-3 py-2 text-sm font-normal tracking-normal text-text normal-case"
        />
      </label>
      {error ? (
        <p role="alert" className="text-sm text-alarm">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void aplicar()}
          disabled={!valido || fase === "enviando"}
          className="min-h-[36px] rounded-sm border border-line px-3 text-sm font-medium text-text transition-colors hover:bg-raised disabled:opacity-40"
        >
          {fase === "enviando" ? "Recalculando…" : "Sí, recalcular"}
        </button>
        <button
          type="button"
          onClick={() => {
            setFase("cerrado");
            setError(null);
          }}
          disabled={fase === "enviando"}
          className="min-h-[36px] rounded-sm border border-line px-3 text-sm text-text-dim transition-colors hover:bg-raised disabled:opacity-40"
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}

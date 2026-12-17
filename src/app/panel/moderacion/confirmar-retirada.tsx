"use client";

import { useId, useState } from "react";

import { MOTIVOS_DENUNCIA, NOTA_RETIRADA_MAX, type ReportReason } from "@/config/constants";
import type { EleccionRetirada } from "@/lib/motivo-retirada";

/**
 * LA CONFIRMACIÓN DE «RETIRAR» CON SU MOTIVO (PQA-2) — una pieza para las dos puertas: la cola de
 * moderación y la lista de participaciones del reto.
 *
 * Quien modera ELIGE el motivo, y es el que se le dice a la persona. Antes se deducía de las denuncias
 * (y desde la lista del reto no había ninguno). El desplegable nace con el MÁS REPETIDO entre las
 * denuncias abiertas, si las hay; si no, vacío y «Sí, retirar» espera a que se elija: nada se adivina.
 * Con «Otro», un texto libre OPCIONAL que se le enseña a la persona tal cual.
 */
export function ConfirmarRetirada({
  pregunta,
  sugerido,
  enviando = false,
  onConfirmar,
  onCancelar,
}: {
  pregunta: string;
  sugerido: ReportReason | null;
  enviando?: boolean;
  onConfirmar: (eleccion: EleccionRetirada) => void;
  onCancelar: () => void;
}) {
  const id = useId();
  const [motivo, setMotivo] = useState<ReportReason | "">(sugerido ?? "");
  const [nota, setNota] = useState("");

  return (
    <div data-confirmar-retirada className="flex w-full max-w-sm flex-col gap-2 text-2xs">
      <span className="text-text-dim">{pregunta}</span>
      <label htmlFor={`${id}-motivo`} className="text-text-dim">
        Motivo (es el que se le dice a la persona)
      </label>
      <select
        id={`${id}-motivo`}
        value={motivo}
        onChange={(e) => setMotivo(e.target.value as ReportReason | "")}
        className="min-h-[32px] rounded-sm border border-line bg-surface px-2 text-sm text-text"
      >
        <option value="" disabled>
          Elige un motivo
        </option>
        {MOTIVOS_DENUNCIA.map((m) => (
          <option key={m.clave} value={m.clave}>
            {m.clave === "OTRO" ? "Otro" : m.texto}
          </option>
        ))}
      </select>
      {motivo === "OTRO" ? (
        <>
          <label htmlFor={`${id}-nota`} className="text-text-dim">
            Explícalo (opcional; se le enseña tal cual)
          </label>
          <textarea
            id={`${id}-nota`}
            value={nota}
            maxLength={NOTA_RETIRADA_MAX}
            rows={2}
            onChange={(e) => setNota(e.target.value)}
            className="rounded-sm border border-line bg-surface px-2 py-1 text-sm text-text"
          />
        </>
      ) : null}
      <span className="flex items-center gap-2">
        <button
          type="button"
          disabled={motivo === "" || enviando}
          onClick={() => {
            if (motivo === "") return;
            const limpia = motivo === "OTRO" ? nota.trim() : "";
            onConfirmar({ motivo, nota: limpia === "" ? null : limpia });
          }}
          className="min-h-[32px] rounded-sm border border-line px-2 font-medium text-alarm transition-colors hover:bg-raised disabled:opacity-40"
        >
          {enviando ? "Retirando…" : "Sí, retirar"}
        </button>
        <button
          type="button"
          onClick={onCancelar}
          className="min-h-[32px] rounded-sm border border-line px-2 text-text-dim transition-colors hover:bg-raised"
        >
          Cancelar
        </button>
      </span>
    </div>
  );
}

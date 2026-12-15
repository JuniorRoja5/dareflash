"use client";

import { useState } from "react";

import { mensajeDe, postJsonCsrf } from "@/lib/cliente-http";

type Fase = "idle" | "pidiendo" | "visto";

/** El IBAN en bloques de cuatro, como lo escriben los bancos: copiarlo a mano sin saltarse un dígito. */
function enBloques(iban: string): string {
  // Sin el reemplazo `"$1 "`: el censo de monedas lo leería como un «$» junto a una cifra.
  return (iban.replace(/\s+/g, "").match(/.{1,4}/g) ?? []).join(" ");
}

/**
 * VER EL IBAN COMPLETO DE UN COBRO VIVO (PQA-1). No viene con la lista: hay que pedirlo, y pedirlo deja
 * rastro (`WITHDRAWAL_IBAN_VIEW`). Es el patrón de «Ver email» de la ficha de una cuenta.
 *
 * ESTO NO ES LA SEGURIDAD: el número no está en el HTML de la página (lo vigila
 * `tests/panel-monedero-iban`), así que no es un `display:none`. La autoridad es la ruta, que solo lo
 * da con el cobro en curso y la cuenta existente, y que es la que escribe el rastro.
 *
 * «Copiar» copia SIN espacios: es lo que pega bien en el formulario de cualquier banco.
 */
export function VerIbanRetirada({ retiradaId }: { retiradaId: string }) {
  const [fase, setFase] = useState<Fase>("idle");
  const [iban, setIban] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);

  async function pedir() {
    setFase("pidiendo");
    setError(null);
    try {
      const r = await postJsonCsrf<{ iban?: string }>(
        `/api/panel/monedero/retiradas/${encodeURIComponent(retiradaId)}/iban`,
        {},
      );
      if (r.ok && typeof r.data.iban === "string") {
        setIban(r.data.iban);
        setFase("visto");
        return;
      }
      setError(mensajeDe(r.data) || "No se ha podido consultar el IBAN.");
      setFase("idle");
    } catch {
      setError("No hemos podido conectar. Inténtalo de nuevo.");
      setFase("idle");
    }
  }

  async function copiar() {
    if (!iban) return;
    try {
      await navigator.clipboard.writeText(iban.replace(/\s+/g, ""));
      setCopiado(true);
    } catch {
      setError("No se ha podido copiar. Selecciónalo y cópialo a mano.");
    }
  }

  if (fase === "visto" && iban) {
    return (
      <span className="flex flex-wrap items-center gap-2" data-iban-completo>
        <span className="font-mono break-all text-text">{enBloques(iban)}</span>
        <button
          type="button"
          onClick={() => void copiar()}
          className="min-h-[32px] rounded-sm border border-line px-2.5 text-2xs font-medium text-text transition-colors hover:bg-raised"
        >
          {copiado ? "Copiado" : "Copiar"}
        </button>
        {error ? (
          <span role="status" className="text-2xs text-alarm">
            {error}
          </span>
        ) : null}
      </span>
    );
  }

  return (
    <span className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => void pedir()}
        disabled={fase === "pidiendo"}
        className="min-h-[32px] rounded-sm border border-line px-2.5 text-2xs font-medium text-text transition-colors hover:bg-raised disabled:opacity-40"
      >
        {fase === "pidiendo" ? "Un momento…" : "Ver IBAN completo"}
      </button>
      <span className="text-2xs text-text-dim">Queda registrado quién lo consulta.</span>
      {error ? (
        <span role="status" className="text-2xs text-alarm">
          {error}
        </span>
      ) : null}
    </span>
  );
}

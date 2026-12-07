"use client";

import { useState } from "react";

/**
 * EL SESSION_ID DE DIDIT CON SU BOTÓN DE COPIAR (PV3b): es lo que se pega en la consola de Didit para
 * encontrar la sesión. El id va siempre a la vista y seleccionable: si el portapapeles no está (permiso,
 * contexto no seguro), se copia a mano. El botón dice lo que pasó, no lo que se pidió.
 */
export function CopiarSesion({ valor }: { valor: string }) {
  const [estado, setEstado] = useState<"quieto" | "copiado" | "fallo">("quieto");

  async function copiar(): Promise<void> {
    try {
      await navigator.clipboard.writeText(valor);
      setEstado("copiado");
      window.setTimeout(() => setEstado("quieto"), 2000);
    } catch {
      setEstado("fallo");
    }
  }

  return (
    <span className="flex min-w-0 items-center gap-2">
      <code className="min-w-0 truncate font-mono text-2xs text-text select-all" title={valor}>
        {valor}
      </code>
      <button
        type="button"
        onClick={() => void copiar()}
        aria-label={`Copiar el id de sesión ${valor}`}
        className="min-h-[36px] shrink-0 rounded-sm border border-line px-2.5 text-2xs font-medium text-text transition-colors duration-[var(--df-dur-fast)] ease-mechanical hover:bg-raised"
      >
        {estado === "copiado" ? "Copiado" : estado === "fallo" ? "Cópialo a mano" : "Copiar"}
      </button>
    </span>
  );
}

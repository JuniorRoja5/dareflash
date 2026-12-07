"use client";

import { useState } from "react";

/**
 * EL SESSION_ID DE DIDIT CON SU BOTÓN DE COPIAR (PV3b): es lo que se pega en la consola de Didit para
 * encontrar la sesión. El id va siempre a la vista y seleccionable: si el portapapeles no está (permiso,
 * contexto no seguro), se copia a mano. El botón dice lo que pasó, no lo que se pidió.
 *
 * `corto` (la tabla de escritorio): se ven los primeros caracteres y el id entero va en el `title`;
 * el botón copia SIEMPRE el id entero. Con el id completo, la columna empujaba la tabla y el botón
 * quedaba fuera, tras el desplazamiento horizontal, a 1440.
 */
export function CopiarSesion({ valor, corto = false }: { valor: string; corto?: boolean }) {
  const [estado, setEstado] = useState<"quieto" | "copiado" | "fallo">("quieto");
  // Si el portapapeles falla, el id se enseña ENTERO: «cópialo a mano» sobre medio id no sirve.
  const visible = corto && estado !== "fallo" && valor.length > 8 ? `${valor.slice(0, 8)}…` : valor;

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
      <code
        className={`min-w-0 font-mono text-2xs text-text select-all ${estado === "fallo" ? "break-all" : "truncate"}`}
        title={valor}
      >
        {visible}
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

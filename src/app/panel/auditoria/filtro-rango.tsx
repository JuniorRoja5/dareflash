"use client";

import { useState } from "react";

import type { PresetExport } from "@/lib/rango-export";

import { SelectorRango } from "../selector-rango";

/**
 * EL RANGO DE FECHAS DE LA AUDITORÍA (PQA): el selector de siempre (`SelectorRango`, el de los export)
 * dentro del formulario GET de la página. El selector es controlado y no tiene campos con nombre, así
 * que este envoltorio guarda lo elegido y lo deja en tres `hidden`: el filtro viaja en la URL como los
 * demás y la página lo resuelve en el servidor.
 *
 * «Todo» (sin filtro de fechas) es lo de partida: la auditoría se lee de lo más reciente atrás, y la
 * paginación ya acota cuánto se ve de una vez.
 */
export function FiltroRangoAuditoria({
  inicial,
}: {
  inicial: { preset: PresetExport | null; desde: string; hasta: string };
}) {
  const [todo, setTodo] = useState(inicial.preset === null);
  const [preset, setPreset] = useState<PresetExport>(inicial.preset ?? "mes");
  const [desde, setDesde] = useState(inicial.desde);
  const [hasta, setHasta] = useState(inicial.hasta);

  return (
    <div className="basis-full">
      <SelectorRango
        preset={preset}
        desde={desde}
        hasta={hasta}
        onPreset={(p) => {
          setPreset(p);
          setTodo(false);
        }}
        onDesde={setDesde}
        onHasta={setHasta}
        todo={{ activo: todo, alPulsar: () => setTodo(true) }}
      />
      {todo ? null : (
        <>
          <input type="hidden" name="preset" value={preset} />
          {preset === "custom" ? (
            <>
              <input type="hidden" name="desde" value={desde} />
              <input type="hidden" name="hasta" value={hasta} />
            </>
          ) : null}
        </>
      )}
    </div>
  );
}

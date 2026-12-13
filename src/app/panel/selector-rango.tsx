"use client";

import { useTextos } from "@/components/textos-provider";
import { ETIQUETA_PRESET, PRESETS_EXPORT, type PresetExport } from "@/lib/rango-export";

/**
 * EL SELECTOR DE RANGO DE UNA EXPORTACIÓN. Lo montan los dos export del panel (monedero y
 * patrocinios), que antes bajaban siempre todo y obligaban a recortar en la hoja.
 *
 * ┌─ UNA SOLA PIEZA PARA LOS DOS ──────────────────────────────────────────────────────────────┐
 * │ Copiarlo sería tener dos sitios donde "último mes" puede querer decir cosas distintas. Las  │
 * │ etiquetas y los presets salen de `lib/rango-export`, que es el mismo módulo que usa el      │
 * │ servidor para RESOLVERLOS: la pantalla no calcula ninguna fecha. Lo único que viaja de un   │
 * │ preset es su nombre.                                                                         │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * LOS CAMPOS DE FECHA SOLO APARECEN EN "Personalizado", y no están deshabilitados el resto del
 * tiempo: un campo gris al lado de una opción activa invita a pulsarlo y no hace nada.
 *
 * ┌─ EL TOPE DE ANTIGÜEDAD SE VE, NO SOLO SE APLICA ─────────────────────────────────────────────┐
 * │ El servidor recorta cualquier «desde» anterior a `EXPORT_ANTIGUEDAD_MAX_DIAS`. Si solo lo    │
 * │ hiciera él, un «desde 2024» bajaría un fichero que parece completo y no lo es. Por eso el    │
 * │ campo lleva `min` (no deja elegir antes) y una línea dice hasta dónde llegan. Los dos salen  │
 * │ de `limitesDeExport`, calculado en el SERVIDOR y pasado por prop: la pantalla no inventa la  │
 * │ fecha ni el número. El recorte del servidor sigue siendo la barrera; esto es el aviso.       │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 */
const clasePreset = (pulsado: boolean) =>
  `min-h-[34px] rounded-full border px-3 text-sm transition-colors duration-150 ease-mechanical disabled:opacity-40 ${
    pulsado
      ? "border-action bg-action/10 font-medium text-text"
      : "border-line text-text-dim hover:bg-raised hover:text-text"
  }`;

export function SelectorRango({
  preset,
  desde,
  hasta,
  onPreset,
  onDesde,
  onHasta,
  minDesde,
  dias,
  deshabilitado = false,
  todo,
}: {
  preset: PresetExport;
  desde: string;
  hasta: string;
  onPreset: (p: PresetExport) => void;
  onDesde: (v: string) => void;
  onHasta: (v: string) => void;
  /**
   * El primer día que se puede exportar (`AAAA-MM-DD`), de `limitesDeExport` en el servidor. Sin él
   * (la auditoría, PQA: mirar no tiene tope de antigüedad) no hay `min` ni línea del tope.
   */
  minDesde?: string;
  /** El tope en días, de la misma llamada: el número de la línea de ayuda. */
  dias?: number;
  deshabilitado?: boolean;
  /**
   * Un botón «Todo» delante de los presets (la auditoría: sin filtro de fechas). Activo, ningún preset
   * sale pulsado. Los export no lo llevan: un export siempre tiene rango.
   */
  todo?: { activo: boolean; alPulsar: () => void };
}) {
  const t = useTextos("exportarPanel");
  return (
    <div data-selector-rango className="mt-4">
      <fieldset disabled={deshabilitado}>
        <legend className="text-2xs font-semibold tracking-widest text-text-dim uppercase">
          Qué periodo
        </legend>

        <div role="group" className="mt-2 flex flex-wrap gap-2">
          {todo ? (
            <button
              type="button"
              aria-pressed={todo.activo}
              onClick={todo.alPulsar}
              className={clasePreset(todo.activo)}
            >
              Todo
            </button>
          ) : null}
          {PRESETS_EXPORT.map((p) => {
            const pulsado = !todo?.activo && preset === p;
            return (
              <button
                key={p}
                type="button"
                aria-pressed={pulsado}
                onClick={() => onPreset(p)}
                className={clasePreset(pulsado)}
              >
                {ETIQUETA_PRESET[p]}
              </button>
            );
          })}
        </div>

        {!todo?.activo && preset === "custom" ? (
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="text-2xs tracking-widest text-text-dim uppercase">
              Desde
              <input
                type="date"
                value={desde}
                min={minDesde}
                onChange={(e) => onDesde(e.target.value)}
                className="mt-1 block min-h-[34px] rounded-sm border border-line bg-surface px-2 text-sm text-text"
              />
            </label>
            <label className="text-2xs tracking-widest text-text-dim uppercase">
              Hasta
              <input
                type="date"
                value={hasta}
                min={minDesde}
                onChange={(e) => onHasta(e.target.value)}
                className="mt-1 block min-h-[34px] rounded-sm border border-line bg-surface px-2 text-sm text-text"
              />
            </label>
            {/* El "hasta" INCLUYE ese día, y se dice: es la diferencia entre exportar marzo entero
                y dejarse el día 31, que nadie nota hasta que falta una fila en la factura. */}
            <p className="text-2xs text-text-dim">Las dos fechas entran en el rango.</p>
            {dias !== undefined ? (
              <p data-limite-export className="basis-full text-2xs text-text-dim">
                {t("limite", { n: dias })}
              </p>
            ) : null}
          </div>
        ) : null}
      </fieldset>
    </div>
  );
}

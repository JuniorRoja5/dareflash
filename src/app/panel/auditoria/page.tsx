import { VALORES_AUDIT_ACCION, type AuditAccion } from "@/config/constants";
import { PasosKeyset } from "@/components/ui/pasos-keyset";
import { leerPila, type Paginacion } from "@/lib/paginacion-pila";
import {
  PRESETS_EXPORT,
  motivoLegible,
  rangoDePreset,
  resolverSinTope,
  type PresetExport,
  type RangoExport,
} from "@/lib/rango-export";
import { textosEnIdioma } from "@/textos/servidor";

import { IDIOMA_PANEL, fechaPanel } from "../formato-panel";
import { requireSeccion } from "../panel-guard";
import { seccionPorHref } from "../secciones";

import { fraseAccion, textoObjeto, textoQuien } from "./etiquetas";
import { FiltroRangoAuditoria } from "./filtro-rango";

const S = seccionPorHref("/panel/auditoria")!;

export const metadata = { title: "Auditoría" };
export const dynamic = "force-dynamic";

const ESTILO_TITULO = {
  fontFamily: "var(--font-display)",
  fontVariationSettings: '"wght" 720, "wdth" 112',
} as const;

const CONTROL =
  "min-h-[38px] rounded-sm border border-line bg-surface px-3 text-sm text-text focus:outline-none";
const CABECERA = "text-2xs font-semibold tracking-widest text-text-dim uppercase";
/** Las cuatro columnas en escritorio; en móvil cada fila se apila. */
const REJILLA =
  "lg:grid lg:grid-cols-[12rem_minmax(9rem,14rem)_minmax(0,1fr)_minmax(0,1fr)] lg:gap-6";

const texto = (v: string | string[] | undefined, max = 100): string =>
  typeof v === "string" ? v.trim().slice(0, max) : "";

const esAccion = (v: string): v is AuditAccion =>
  (VALORES_AUDIT_ACCION as readonly string[]).includes(v);
const esPreset = (v: string): v is PresetExport =>
  (PRESETS_EXPORT as readonly string[]).includes(v);

/**
 * /panel/auditoria (PQA) — el registro de lo que se hace en el panel, DE SOLO LECTURA.
 *
 * TODO POR URL, como Usuarios: `?accion=`, `?quien=` (un id del equipo o `SISTEMA`) y el rango
 * (`?preset=`, y `?desde=`/`?hasta=` con «Personalizado») filtran; `?cursor=`/`?pila=` pagina. El
 * formulario es un GET normal: aplicar un filtro vuelve a la primera página.
 *
 * CADA FILA, EN LENGUAJE HUMANO: cuándo (en UTC, la hora del panel), quién (handle, «Cuenta eliminada»
 * o «Sistema»), qué (la frase de la acción, del diccionario) y sobre qué (un @handle, el título de un
 * reto, el nombre de una empresa). NUNCA un id, y NUNCA el `metadata` de la fila: puede llevar un
 * correo, la pista de un IBAN o un motivo escrito a mano (ver `listarAuditoria`).
 *
 * Las fechas filtran SIN el tope de antigüedad de los export (`resolverSinTope`): mirar no saca datos.
 */
export default async function Pagina({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSeccion("/panel/auditoria");
  const sp = await searchParams;

  const accionPedida = texto(sp["accion"], 60);
  const accion = esAccion(accionPedida) ? accionPedida : null;
  const quien = texto(sp["quien"], 64) || null;
  const presetPedido = texto(sp["preset"], 10);
  const preset = esPreset(presetPedido) ? presetPedido : null;
  const desdeTexto = texto(sp["desde"], 10);
  const hastaTexto = texto(sp["hasta"], 10);

  let rango: RangoExport | null = null;
  let errorRango: string | null = null;
  if (preset === "custom") {
    const r = resolverSinTope({ preset, desde: desdeTexto, hasta: hastaTexto }, new Date());
    if (r.ok) rango = r.rango;
    else errorRango = motivoLegible(r.motivo);
  } else if (preset !== null) {
    rango = rangoDePreset(preset, new Date());
  }

  const aqui: Paginacion = { cursor: texto(sp["cursor"], 300) || null, pila: leerPila(sp["pila"]) };

  const { prisma } = await import("@/server/db/client");
  const { ACTOR_SISTEMA, equipoDelPanel, listarAuditoria } =
    await import("@/server/services/auditoria-panel");
  const [equipo, pagina] = await Promise.all([
    equipoDelPanel(prisma),
    errorRango
      ? Promise.resolve({ items: [], proximoCursor: null })
      : listarAuditoria(prisma, { accion, actor: quien, rango, cursor: aqui.cursor }),
  ]);
  const t = textosEnIdioma("auditoria", IDIOMA_PANEL);

  // Las acciones del filtro, por su frase (es lo que se busca con la vista, no el código).
  const acciones = VALORES_AUDIT_ACCION.map((a) => ({ a, frase: fraseAccion(t, a) })).sort((x, y) =>
    x.frase.localeCompare(y.frase, IDIOMA_PANEL),
  );
  const hayFiltro = accion !== null || quien !== null || preset !== null;

  return (
    <div className="df-rise space-y-8">
      <div>
        <h1 className="text-2xl leading-none text-text" style={ESTILO_TITULO}>
          {S.label}
        </h1>
        <p className="mt-2 max-w-prose text-sm text-text-dim">
          {S.descripcion} Solo se lee: desde aquí no se deshace nada. Los detalles de cada acción
          (importes, motivos, datos de pago) no salen en esta lista.
        </p>
      </div>

      <form method="GET" className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-[14rem] flex-col gap-1">
          <span className={CABECERA}>Acción</span>
          <select name="accion" defaultValue={accion ?? ""} className={CONTROL}>
            <option value="">Todas</option>
            {acciones.map(({ a, frase }) => (
              <option key={a} value={a}>
                {frase}
              </option>
            ))}
          </select>
        </label>

        <label className="flex min-w-[12rem] flex-col gap-1">
          <span className={CABECERA}>Quién</span>
          <select name="quien" defaultValue={quien ?? ""} className={CONTROL}>
            <option value="">Todos</option>
            {equipo.map((p) => (
              <option key={p.id} value={p.id}>
                @{p.handle}
              </option>
            ))}
            <option value={ACTOR_SISTEMA}>{t("quienSistema")}</option>
          </select>
        </label>

        <FiltroRangoAuditoria inicial={{ preset, desde: desdeTexto, hasta: hastaTexto }} />

        <button
          type="submit"
          className={`${CONTROL} font-medium transition-colors duration-[var(--df-dur-fast)] ease-mechanical hover:bg-raised`}
        >
          Aplicar
        </button>
      </form>

      <section aria-label="Registro de auditoría">
        {errorRango ? (
          <p role="alert" className="text-sm text-alarm">
            {errorRango}
          </p>
        ) : pagina.items.length === 0 ? (
          <p className="text-sm text-text-dim">
            {aqui.cursor !== null
              ? "No quedan más líneas por aquí."
              : hayFiltro
                ? "Ninguna línea con estos filtros."
                : "Todavía no hay nada registrado."}
          </p>
        ) : (
          <>
            <p className={`hidden px-4 pb-2 ${REJILLA}`}>
              <span className={CABECERA}>Cuándo</span>
              <span className={CABECERA}>Quién</span>
              <span className={CABECERA}>Qué</span>
              <span className={CABECERA}>Sobre qué</span>
            </p>
            <ul className="divide-y divide-line rounded-sm border border-line bg-surface">
              {pagina.items.map((f) => {
                const quienTexto = textoQuien(t, f.quien);
                return (
                  <li
                    key={f.id}
                    data-auditoria={f.accion ?? "DESCONOCIDA"}
                    className={`space-y-1 p-4 lg:items-baseline lg:space-y-0 ${REJILLA}`}
                  >
                    <span className="block text-2xs text-text-dim tabular-nums lg:text-xs">
                      <time dateTime={f.createdAt.toISOString()}>
                        {fechaPanel(f.createdAt, "diaFijoMesAnoHora")}
                      </time>
                    </span>
                    <span
                      className={`block truncate text-sm ${
                        f.quien.tipo === "persona" ? "font-medium text-text" : "text-text-dim"
                      }`}
                    >
                      {quienTexto}
                    </span>
                    <span className="block text-sm text-text">{fraseAccion(t, f.accion)}</span>
                    <span className="block text-sm break-words text-text-dim [overflow-wrap:anywhere]">
                      {textoObjeto(t, f.objeto)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </>
        )}

        <PasosKeyset
          base="/panel/auditoria"
          aqui={aqui}
          proximoCursor={pagina.proximoCursor}
          filtro={{
            accion,
            quien,
            preset,
            desde: preset === "custom" ? desdeTexto : null,
            hasta: preset === "custom" ? hastaTexto : null,
          }}
        />
      </section>
    </div>
  );
}

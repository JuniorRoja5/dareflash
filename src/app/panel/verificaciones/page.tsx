import Link from "next/link";

import { PasosKeyset } from "@/components/ui/pasos-keyset";
import { leerPila, type Paginacion } from "@/lib/paginacion-pila";
import {
  FILTROS_VERIFICACIONES_PANEL,
  type FiltroVerificacionesPanel,
  type VerificacionEnPanel,
} from "@/server/services/verificaciones-panel";

import { fechaPanel, numeroPanel } from "../formato-panel";
import { requireSeccion } from "../panel-guard";
import { seccionPorHref } from "../secciones";

import { CopiarSesion } from "./copiar-sesion";
import {
  ETIQUETA_ENTORNO_DIDIT,
  ETIQUETA_FILTRO_VERIFICACIONES,
  etiquetaEstado,
  etiquetaIntento,
} from "./etiquetas";

const S = seccionPorHref("/panel/verificaciones")!;

export const metadata = { title: "Verificaciones" };
// Lee la sesión y consulta según el filtro: por petición, nunca cacheada.
export const dynamic = "force-dynamic";

const CABECERA = "text-2xs font-semibold tracking-widest text-text-dim uppercase";
const TH = `px-4 py-3 align-bottom ${CABECERA}`;
const PILDORA =
  "inline-block whitespace-nowrap rounded-xs border border-line px-2 py-0.5 text-2xs text-text-dim";
const ESTILO_TITULO = {
  fontFamily: "var(--font-display)",
  fontVariationSettings: '"wght" 720, "wdth" 112',
} as const;

/** La pestaña por defecto es «En revisión»: lo mismo que cuenta su insignia. */
function filtroDe(v: string | string[] | undefined): FiltroVerificacionesPanel {
  return typeof v === "string" && (FILTROS_VERIFICACIONES_PANEL as readonly string[]).includes(v)
    ? (v as FiltroVerificacionesPanel)
    : "REVISION";
}

const texto = (v: string | string[] | undefined): string =>
  typeof v === "string" ? v.trim().slice(0, 300) : "";

const fecha = (d: Date | null) => (d ? fechaPanel(d, "numericaFijaHora") : "—");

function TextoVacio({
  filtro,
  paginando,
}: {
  filtro: FiltroVerificacionesPanel;
  paginando: boolean;
}) {
  if (paginando) return <>No quedan más verificaciones por aquí.</>;
  if (filtro === "REVISION") {
    return (
      <>
        Ninguna verificación está en revisión manual. Cuando Didit mande una a revisar aparecerá
        aquí; se aprueba o se rechaza en la consola de Didit.
      </>
    );
  }
  if (filtro === "INCIDENCIAS") {
    return (
      <>
        Sin incidencias: ninguna sesión atascada, ninguna pendiente de borrar en Didit, ninguna
        cuenta marcada como menor y ningún documento repetido en otra cuenta en los últimos días.
      </>
    );
  }
  return <>Todavía nadie ha empezado una verificación de identidad.</>;
}

/** La persona: su alias con enlace a su ficha, o «cuenta borrada» (sin ficha a la que ir). */
function Persona({ v }: { v: VerificacionEnPanel }) {
  if (!v.persona) return <span className="text-text-dim">Cuenta borrada</span>;
  return (
    <Link
      href={`/panel/usuarios?u=${encodeURIComponent(v.persona.id)}`}
      className="font-medium [overflow-wrap:anywhere] text-text underline-offset-2 hover:underline"
    >
      @{v.persona.alias}
    </Link>
  );
}

function Estado({ v }: { v: VerificacionEnPanel }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      <span className={PILDORA}>{etiquetaEstado(v.estado)}</span>
      {v.menor ? <span className={PILDORA}>Menor de edad</span> : null}
      {v.documentoEnOtraCuenta ? (
        <span className={PILDORA} data-documento-en-otra-cuenta={v.documentoEnOtraCuenta.id}>
          Documento ya verificado en{" "}
          <Link
            href={`/panel/usuarios?u=${encodeURIComponent(v.documentoEnOtraCuenta.id)}`}
            className="font-medium [overflow-wrap:anywhere] underline underline-offset-2"
          >
            @{v.documentoEnOtraCuenta.alias}
          </Link>
        </span>
      ) : null}
      <span className="w-full text-xs text-text-dim" data-cuenta-intento={v.cuentaComoIntento}>
        {etiquetaIntento(v.cuentaComoIntento)}
      </span>
      {v.documentoEnCuentaBorrada ? (
        <span className="text-xs text-text-dim" data-documento-en-cuenta-borrada>
          Este documento ya estuvo en una cuenta borrada
        </span>
      ) : null}
    </span>
  );
}

/**
 * /panel/verificaciones — LAS VERIFICACIONES DE IDENTIDAD (PV3b). Solo lectura: no se aprueba ni se
 * rechaza desde aquí, eso se hace en la consola de Didit (por eso cada fila lleva su session_id con un
 * botón de copiar). Tres pestañas: «En revisión» y «Incidencias», con el MISMO filtro que sus
 * contadores del menú, y «Todas». Tabla en escritorio y tarjetas en móvil, como las demás colas.
 *
 * Solo ADMIN (lo exige `requireSeccion`). Sin PII: lo que se pinta es lo que lee `SELECT_LISTA`.
 */
export default async function PaginaVerificacionesPanel({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const quienMira = await requireSeccion("/panel/verificaciones");
  const sp = await searchParams;
  const filtro = filtroDe(sp["filtro"]);
  const aqui: Paginacion = { cursor: texto(sp["cursor"]) || null, pila: leerPila(sp["pila"]) };

  const { prisma } = await import("@/server/db/client");
  const { listarVerificaciones } = await import("@/server/services/verificaciones-panel");
  const { pendientesPanel } = await import("@/server/services/pendientes-panel");
  // Las cifras de las pestañas son las de la insignia (`pendientesPanel`): no pueden discrepar.
  const [pagina, pendientes] = await Promise.all([
    listarVerificaciones(prisma, { filtro, cursor: aqui.cursor }),
    pendientesPanel(prisma, quienMira.role),
  ]);
  const cifra: Partial<Record<FiltroVerificacionesPanel, number>> = {
    REVISION: pendientes.verificacionesEnRevision,
    INCIDENCIAS: pendientes.verificacionesIncidencias,
  };

  return (
    <div className="df-rise space-y-8">
      <div>
        <h1 className="text-2xl leading-none text-text" style={ESTILO_TITULO}>
          {S.label}
        </h1>
        <p className="mt-2 max-w-prose text-sm text-text-dim">{S.descripcion}</p>
      </div>

      <nav aria-label="Qué verificaciones mostrar" className="flex flex-wrap gap-2">
        {FILTROS_VERIFICACIONES_PANEL.map((f) => {
          const activo = f === filtro;
          const n = cifra[f];
          return (
            <Link
              key={f}
              href={`/panel/verificaciones?filtro=${f}`}
              aria-current={activo ? "page" : undefined}
              data-filtro-verificaciones={f}
              className={`inline-flex min-h-[44px] items-center gap-2 rounded-sm border px-4 text-sm transition-colors duration-[var(--df-dur-fast)] ease-mechanical lg:min-h-[38px] ${
                activo
                  ? "border-text bg-raised font-semibold text-text"
                  : "border-line text-text-dim hover:bg-raised hover:text-text"
              }`}
            >
              {ETIQUETA_FILTRO_VERIFICACIONES[f]}
              {n !== undefined ? (
                <span className="tabular-nums text-text-dim">{numeroPanel(n)}</span>
              ) : null}
            </Link>
          );
        })}
      </nav>

      <section aria-label="Verificaciones">
        {pagina.items.length === 0 ? (
          <p className="max-w-prose text-sm text-text-dim" data-verificaciones-vacio>
            <TextoVacio filtro={filtro} paginando={aqui.cursor !== null} />
          </p>
        ) : (
          <>
            <div className="hidden overflow-x-auto rounded-sm border border-line bg-surface/60 lg:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="border-b border-line">
                  <tr>
                    <th className={TH}>Persona</th>
                    <th className={TH}>Estado</th>
                    <th className={TH}>Entorno</th>
                    <th className={TH}>Creada</th>
                    <th className={TH}>Con resultado</th>
                    <th className={TH}>Borrada en Didit</th>
                    <th className={TH}>Última sincronización</th>
                    <th className={TH}>Sesión de Didit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {pagina.items.map((v) => (
                    <tr key={v.id} data-verificacion-panel={v.id}>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <Persona v={v} />
                      </td>
                      <td className="px-4 py-3">
                        <Estado v={v} />
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-text-dim">
                        {ETIQUETA_ENTORNO_DIDIT[v.entorno] ?? v.entorno}
                      </td>
                      <td className="px-4 py-3 text-text-dim tabular-nums">{fecha(v.creadaEn)}</td>
                      <td className="px-4 py-3 text-text-dim tabular-nums">
                        {fecha(v.decididaEn)}
                      </td>
                      <td className="px-4 py-3 text-text-dim tabular-nums">{fecha(v.purgadaEn)}</td>
                      <td className="px-4 py-3 text-text-dim tabular-nums">
                        {fecha(v.sincronizadaEn)}
                      </td>
                      <td className="px-4 py-3">
                        <CopiarSesion valor={v.diditSessionId} corto />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className="space-y-3 lg:hidden">
              {pagina.items.map((v) => (
                <li
                  key={v.id}
                  data-verificacion-panel-movil={v.id}
                  className="rounded-sm border border-line bg-surface p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <span className="min-w-0 text-sm">
                      <Persona v={v} />
                    </span>
                    <Estado v={v} />
                  </div>
                  <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-2xs">
                    <dt className="text-text-dim">Entorno</dt>
                    <dd className="text-text">{ETIQUETA_ENTORNO_DIDIT[v.entorno] ?? v.entorno}</dd>
                    <dt className="text-text-dim">Creada</dt>
                    <dd className="text-text tabular-nums">{fecha(v.creadaEn)}</dd>
                    <dt className="text-text-dim">Con resultado</dt>
                    <dd className="text-text tabular-nums">{fecha(v.decididaEn)}</dd>
                    <dt className="text-text-dim">Borrada en Didit</dt>
                    <dd className="text-text tabular-nums">{fecha(v.purgadaEn)}</dd>
                    <dt className="text-text-dim">Última sincronización</dt>
                    <dd className="text-text tabular-nums">{fecha(v.sincronizadaEn)}</dd>
                  </dl>
                  <div className="mt-3">
                    <CopiarSesion valor={v.diditSessionId} />
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}

        {/* Fuera del `if`: una página sin filas tiene que conservar su «Anterior». */}
        <PasosKeyset
          base="/panel/verificaciones"
          aqui={aqui}
          proximoCursor={pagina.proximoCursor}
          filtro={{ filtro }}
        />
      </section>
    </div>
  );
}

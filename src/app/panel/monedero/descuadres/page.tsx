import Link from "next/link";

import { PasosKeyset } from "@/components/ui/pasos-keyset";
import { leerPila, type Paginacion } from "@/lib/paginacion-pila";

import { DEFAULT_CURRENCY } from "@/config/constants";
import { importeConMoneda } from "@/lib/dinero";

import { requireSeccion } from "../../panel-guard";
import { fechaPanel, IDIOMA_PANEL, numeroPanel } from "@/app/panel/formato-panel";

import { RecalcularDescuadre } from "./recalcular-descuadre";

export const metadata = { title: "Descuadres de saldo" };
export const dynamic = "force-dynamic";

const ESTILO_TITULO = {
  fontFamily: "var(--font-display)",
  fontVariationSettings: '"wght" 720, "wdth" 112',
} as const;

const SALDO: Record<string, string> = {
  PUNTOS: "Puntos",
  MONEDERO: "Monedero (céntimos)",
  BOOST: "Boost",
  CREDITOS: "Créditos de publicidad",
};

const MOTIVO: Record<string, string> = {
  DESCUADRE: "El saldo no es la suma de su ledger",
  NEGATIVO: "Saldo negativo",
  MONEDA: "Movimientos en más de una moneda, o en una que no vale",
  SIN_CUENTA: "Filas del ledger de una cuenta que no existe",
};

/** Un saldo como lo lee una persona: el monedero en dinero, lo demás con su unidad. */
function cifra(saldo: string, n: number): string {
  if (saldo === "MONEDERO") return importeConMoneda(n, IDIOMA_PANEL, DEFAULT_CURRENCY);
  if (saldo === "PUNTOS") return `${numeroPanel(n)} puntos`;
  if (saldo === "BOOST") return `${numeroPanel(n)} Boost`;
  return `${numeroPanel(n)} créditos`;
}

/**
 * DESCUADRES DE SALDO (PRC) — lo que la reconciliación diaria confirmó entre un saldo y su ledger.
 *
 * NO HAY BOTÓN DE «RESOLVER»: un incidente lo cierra una revisión de la cuenta que lo ve cuadrado, con la
 * cuenta bloqueada. Lo único que se puede hacer desde aquí, en un DESCUADRE abierto, es RECALCULAR el
 * saldo desde sus movimientos (`regularizacion-saldo`): el saldo es un caché del ledger, y eso lo arregla
 * sin inventar cifras; la misma transacción revisa la cuenta y cierra el incidente. NEGATIVO y SIN_CUENTA
 * no llevan botón, sino una línea con qué hacer.
 *
 * Abiertos y resueltos son dos vistas de la misma ruta (`?estado=`), cada una con su keyset.
 */
export default async function Pagina({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSeccion("/panel/monedero/descuadres");

  const sp = await searchParams;
  const estado = sp["estado"] === "resueltos" ? "resueltos" : "abiertos";
  const aqui: Paginacion = {
    cursor: typeof sp["cursor"] === "string" ? sp["cursor"].slice(0, 300) : null,
    pila: leerPila(sp["pila"]),
  };

  const { prisma } = await import("@/server/db/client");
  const { listarDescuadres, contarDescuadresAbiertos, cifrasParaRecalcular } =
    await import("@/server/services/descuadres-panel");
  const [pagina, abiertos] = await Promise.all([
    listarDescuadres(prisma, { estado, cursor: aqui.cursor }),
    contarDescuadresAbiertos(prisma),
  ]);
  const cifras = await cifrasParaRecalcular(prisma, pagina.items);

  return (
    <div className="space-y-8">
      <header>
        <h1 style={ESTILO_TITULO} className="text-2xl text-text">
          Descuadres de saldo
        </h1>
        <p className="mt-2 max-w-prose text-sm text-text-dim">
          Cada noche, a las 02:30 UTC, se compara cada saldo con la suma de su ledger. Lo que no
          cuadra se confirma con la cuenta bloqueada y se apunta aquí. Mientras una persona tenga
          uno abierto, <span className="text-text">no puede retirar</span>. Se cierra cuando una
          reconciliación posterior ve ese saldo cuadrado, o al recalcularlo desde sus movimientos.
        </p>
        <p className="mt-3 text-sm text-text-dim">
          {abiertos === 0
            ? "No hay ningún descuadre abierto."
            : `${abiertos} descuadre${abiertos === 1 ? "" : "s"} abierto${abiertos === 1 ? "" : "s"}`}
        </p>
        <Link
          href="/panel/monedero"
          className="mt-3 inline-block min-h-[36px] rounded-sm border border-line px-3 py-1.5 text-sm text-text-dim transition-colors hover:bg-raised"
        >
          ← Volver a las retiradas
        </Link>
      </header>

      <nav aria-label="Abiertos o resueltos" className="flex flex-wrap gap-2">
        {(["abiertos", "resueltos"] as const).map((e) => (
          <Link
            key={e}
            href={
              e === "abiertos"
                ? "/panel/monedero/descuadres"
                : "/panel/monedero/descuadres?estado=resueltos"
            }
            aria-current={e === estado ? "page" : undefined}
            className={`min-h-[36px] rounded-sm border px-3 py-1.5 text-sm transition-colors ${
              e === estado
                ? "border-text bg-raised text-text"
                : "border-line text-text-dim hover:bg-raised"
            }`}
          >
            {e === "abiertos" ? "Abiertos" : "Resueltos"}
          </Link>
        ))}
      </nav>

      {pagina.items.length > 0 ? (
        <ul className="divide-y divide-line border-y border-line">
          {pagina.items.map((d) => (
            <li key={d.id} data-descuadre className="space-y-3 py-4">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <span className="min-w-0 text-sm text-text">
                  {d.tipoCuenta === "USER" && d.nombre ? (
                    <Link
                      href={`/panel/usuarios?u=${encodeURIComponent(d.cuentaId)}`}
                      className="font-medium underline-offset-2 hover:underline"
                    >
                      {d.nombre}
                    </Link>
                  ) : (
                    <span className="font-medium">
                      {d.nombre ?? (d.tipoCuenta === "USER" ? "Persona" : "Empresa")}
                    </span>
                  )}
                  <span className="ml-2 font-mono text-xs text-text-dim">{d.cuentaId}</span>
                </span>
                <span className="text-2xs tracking-widest text-text-dim uppercase">
                  Detectado el {fechaPanel(d.detectadoEn, "diaFijoMesHora")}
                  {d.resueltoEn
                    ? ` · resuelto el ${fechaPanel(d.resueltoEn, "diaFijoMesHora")}`
                    : ""}
                </span>
              </div>
              <dl className="grid gap-x-4 gap-y-1 rounded-sm border border-line bg-raised/40 p-3 text-xs sm:grid-cols-[max-content_1fr]">
                <dt className="text-text-dim">Saldo</dt>
                <dd className="text-text">{SALDO[d.saldo] ?? d.saldo}</dd>
                <dt className="text-text-dim">Qué se vio</dt>
                <dd className="text-text">{MOTIVO[d.motivo] ?? d.motivo}</dd>
                {d.valorGuardado !== null ? (
                  <>
                    <dt className="text-text-dim">Guardado</dt>
                    <dd className="font-mono text-text">{d.valorGuardado}</dd>
                  </>
                ) : null}
                {d.sumaLedger !== null ? (
                  <>
                    <dt className="text-text-dim">Suma del ledger</dt>
                    <dd className="font-mono text-text">{d.sumaLedger}</dd>
                  </>
                ) : null}
                {d.detalle ? (
                  <>
                    <dt className="text-text-dim">Detalle</dt>
                    <dd className="text-text">{d.detalle}</dd>
                  </>
                ) : null}
              </dl>
              {d.resueltoEn === null ? <QueHacer d={d} cifras={cifras.get(d.id)} /> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-text-dim">
          {estado === "abiertos" ? "Nada abierto." : "Todavía no se ha resuelto ninguno."}
        </p>
      )}

      <PasosKeyset
        base="/panel/monedero/descuadres"
        aqui={aqui}
        proximoCursor={pagina.proximoCursor}
        filtro={{ estado: estado === "resueltos" ? "resueltos" : undefined }}
      />
    </div>
  );
}

/**
 * QUÉ HACER con un incidente abierto. Un DESCUADRE se recalcula desde sus movimientos; los demás no:
 * recalcular un NEGATIVO no cambiaría nada (ya cuadra con su ledger), y un SIN_CUENTA no tiene saldo.
 */
function QueHacer({
  d,
  cifras,
}: {
  d: { id: string; motivo: string; saldo: string };
  cifras: { antes: number; despues: number } | undefined;
}) {
  if (d.motivo === "DESCUADRE" && cifras) {
    return (
      <RecalcularDescuadre
        incidenteId={d.id}
        antes={cifra(d.saldo, cifras.antes)}
        despues={cifra(d.saldo, cifras.despues)}
      />
    );
  }
  const texto =
    d.motivo === "NEGATIVO"
      ? "Se arregla con un ajuste positivo normal de ese saldo, hasta dejarlo en cero o más. La siguiente reconciliación lo cerrará."
      : d.motivo === "SIN_CUENTA"
        ? "Hay movimientos de una cuenta que no existe: escríbele a Junior para mirarlo a mano."
        : d.motivo === "MONEDA"
          ? "Hay movimientos en una moneda que no vale: escríbele a Junior para mirarlo a mano."
          : "La cuenta ya no existe: escríbele a Junior para mirarlo a mano.";
  return (
    <p data-que-hacer={d.motivo} className="text-xs text-text-dim">
      {texto}
    </p>
  );
}

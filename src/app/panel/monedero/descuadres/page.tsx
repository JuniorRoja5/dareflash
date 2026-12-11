import Link from "next/link";

import { PasosKeyset } from "@/components/ui/pasos-keyset";
import { leerPila, type Paginacion } from "@/lib/paginacion-pila";

import { requireSeccion } from "../../panel-guard";
import { fechaPanel } from "@/app/panel/formato-panel";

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

/**
 * DESCUADRES DE SALDO (PRC) — lo que la reconciliación diaria confirmó entre un saldo y su ledger.
 *
 * SOLO LECTURA, A PROPÓSITO: no hay botón de «resolver». Un incidente lo cierra la reconciliación cuando
 * vuelve a ver ese saldo cuadrado, con la cuenta bloqueada; mientras está abierto, la persona no puede
 * retirar. Un botón aquí desbloquearía la retirada sin que nadie haya comprobado nada.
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
  const { listarDescuadres, contarDescuadresAbiertos } =
    await import("@/server/services/descuadres-panel");
  const [pagina, abiertos] = await Promise.all([
    listarDescuadres(prisma, { estado, cursor: aqui.cursor }),
    contarDescuadresAbiertos(prisma),
  ]);

  return (
    <div className="space-y-8">
      <header>
        <h1 style={ESTILO_TITULO} className="text-2xl text-text">
          Descuadres de saldo
        </h1>
        <p className="mt-2 max-w-prose text-sm text-text-dim">
          Cada noche, a las 02:30 UTC, se compara cada saldo con la suma de su ledger. Lo que no
          cuadra se confirma con la cuenta bloqueada y se apunta aquí; no se corrige nada. Mientras
          una persona tenga uno abierto, <span className="text-text">no puede retirar</span>. Se
          cierra solo cuando una reconciliación posterior ve ese saldo cuadrado.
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

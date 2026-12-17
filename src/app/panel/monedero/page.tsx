import { DEFAULT_CURRENCY } from "@/config/constants";
import Link from "next/link";

import { Avatar } from "@/components/ui/avatar";
import { PasosKeyset } from "@/components/ui/pasos-keyset";
import { importeConMoneda } from "@/lib/dinero";
import { nombreMostrado } from "@/lib/identidad";
import { enlacePaginado, leerPila, PRIMERA, type Paginacion } from "@/lib/paginacion-pila";
import {
  ESTADOS_RETIRADA,
  ETIQUETA_ESTADO,
  nombreDeMetodo,
  type EstadoRetirada,
} from "@/lib/retirada";

import { requireSeccion } from "../panel-guard";

import { AccionesRetirada } from "./acciones-retirada";
import { etiquetaReferenciaPago, frasesAccionesRetirada } from "./frases-retirada";
import { AjustarSaldo } from "./ajustar-saldo";
import { BuscarIban } from "./buscar-iban";
import { ExportarCsv } from "./exportar-csv";
import { fraseFalta } from "./falta-cobro";
import { VerDatosRetirada } from "./ver-datos-retirada";
import { limitesDeExport } from "@/lib/rango-export";
import { IDIOMA_PANEL, fechaPanel } from "@/app/panel/formato-panel";

/**
 * LOS FILTROS DE LA COLA. "Pendientes" PRIMERO y es el que se usa: es lo que espera una decisión.
 * No es el de por defecto, sin embargo — al entrar se ven todas, que es lo que había antes y lo que
 * una persona espera de una lista; el filtro es un atajo, no un escondite.
 */
const FILTROS: readonly { etiqueta: string; estado?: EstadoRetirada }[] = [
  { etiqueta: "Todas" },
  { etiqueta: "Pendientes", estado: "PENDING" },
  { etiqueta: "Aceptadas", estado: "APPROVED" },
  { etiqueta: "En proceso", estado: "PROCESSING" },
  { etiqueta: "Pagadas", estado: "PAID" },
  { etiqueta: "Rechazadas", estado: "REJECTED" },
];

export const metadata = { title: "Monedero y retiradas" };
export const dynamic = "force-dynamic";

const ESTILO_TITULO = {
  fontFamily: "var(--font-display)",
  fontVariationSettings: '"wght" 720, "wdth" 112',
} as const;

/**
 * El estado, en palabras. El código no se enseña ni aquí.
 *
 * SALE DE `ETIQUETA_ESTADO`, la misma tabla que usa el monedero del usuario: tuvo su copia hasta que
 * el monedero se rehizo, y entonces las dos pantallas decían cosas distintas del mismo estado —aquí
 * "Pendiente", allí "En revisión"—. Quien escribe a soporte cita una palabra que el admin no ve.
 */
const ESTADO_HUMANO = ETIQUETA_ESTADO;

/** En UTC y diciéndolo (`fechaPanel`, Fase 11): el « UTC» lo pone él, no cada fila. */
function cuando(fecha: Date): string {
  return fechaPanel(fecha, "diaFijoMesHora");
}

/**
 * MONEDERO Y RETIRADAS (Fase 7) — la cola de cobros y su máquina de estados.
 *
 * ┌─ LA CUENTA, EN PISTA; LOS DATOS COMPLETOS SE PIDEN (PQA-1, PCI) ──────────────────────────────┐
 * │ La app le dice a la persona que el equipo solo ve sus datos al procesar un cobro suyo. La     │
 * │ lista enseña país, moneda y «····1332»; los datos para pagar desde Wise solo salen de «Ver    │
 * │ datos para pagar», con el cobro en curso y la cuenta existente, y cada consulta deja          │
 * │ `WITHDRAWAL_IBAN_VIEW` en la auditoría (sin ningún dato). El HTML de esta página no lleva     │
 * │ ningún identificador de cuenta completo.                                                      │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * ┌─ EL DINERO YA SALIÓ ──────────────────────────────────────────────────────────────────────────┐
 * │ Aceptar, "en proceso" y pagar NO mueven saldo: son anotaciones de lo que el admin hace por    │
 * │ fuera. Lo ÚNICO que mueve dinero es ir a REJECTED —rechazar, o devolver desde «en proceso»    │
 * │ cuando la transferencia rebotó (PQA-1)—, que lo devuelve entero. La confirmación lo dice con  │
 * │ el importe, porque es lo que de verdad importa de esa acción.                                 │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * LOS BOTONES SALEN DE LA MÁQUINA DE ESTADOS, no de un `if` por fila: `siguientes` viene del
 * servicio. Una retirada ya pagada o ya rechazada no ofrece NADA — son estados finales, y un botón
 * desactivado sugeriría que hay algo que hacer.
 */
export default async function Pagina({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSeccion("/panel/monedero");

  const sp = await searchParams;
  // TODO POR URL, como el inspector de puntos y el de Boost: `?q=` busca y `?u=` abre la ficha. Sin
  // estado de cliente que se desincronice, y el enlace a una ficha se puede pegar en un hilo.
  const q = typeof sp["q"] === "string" ? sp["q"].trim().slice(0, 100) : "";
  const u = typeof sp["u"] === "string" ? sp["u"] : null;
  const aqui: Paginacion = {
    cursor: typeof sp["cursor"] === "string" ? sp["cursor"].slice(0, 300) : null,
    pila: leerPila(sp["pila"]),
  };
  // EL FILTRO SE VALIDA CONTRA LA MÁQUINA DE ESTADOS, no se pasa a la consulta tal cual: un
  // `?estado=` inventado devolvería una lista vacía que parecería "no hay nada".
  const pedido = typeof sp["estado"] === "string" ? sp["estado"] : "";
  const estado = (ESTADOS_RETIRADA as readonly string[]).includes(pedido)
    ? (pedido as EstadoRetirada)
    : null;

  const { prisma } = await import("@/server/db/client");
  const { listarRetiradas } = await import("@/server/services/retirada-admin");
  const { fichaMonedero } = await import("@/server/services/monedero-admin");
  const { buscarUsuarios } = await import("@/server/services/buscar");
  const { contarTitularesPorRevisar } = await import("@/server/services/titulares-panel");
  const { contarDescuadresAbiertos } = await import("@/server/services/descuadres-panel");

  const [pagina, pendientes, resultados, ficha, titulares, descuadres] = await Promise.all([
    listarRetiradas(prisma, { ...(estado ? { estado } : {}), cursor: aqui.cursor }),
    // EL RECUENTO DE PENDIENTES ES SU PROPIA CONSULTA desde que la lista está paginada: contarlas
    // sobre la página visible daría "3 pendientes" cuando hay treinta, y esa cifra es justo la que
    // dice si hay trabajo. Un `count` no se puede derivar de una página.
    prisma.withdrawal.count({ where: { status: "PENDING" } }),
    q.length >= 2 ? buscarUsuarios(prisma, q, null, 10) : Promise.resolve(null),
    u ? fichaMonedero(prisma, u) : Promise.resolve(null),
    // PV4: los titulares que no coinciden con el documento, con la MISMA cuenta que su lista.
    contarTitularesPorRevisar(prisma),
    // PRC: los descuadres de saldo abiertos (las personas afectadas no pueden retirar).
    contarDescuadresAbiertos(prisma),
  ]);
  const retiradas = pagina.items;
  /** El filtro viaja con la posición: sin esto, "Siguiente" salta a la lista sin filtrar. */
  const filtro = { estado: estado ?? undefined, q: q || undefined, u: u ?? undefined };

  return (
    <div className="space-y-8">
      <header>
        <h1 style={ESTILO_TITULO} className="text-2xl text-text">
          Monedero y retiradas
        </h1>
        <p className="mt-2 max-w-prose text-sm text-text-dim">
          El dinero sale del monedero cuando la persona lo pide, no cuando tú lo pagas. Aceptar y
          marcar el envío no mueven saldo:{" "}
          <span className="text-text">solo rechazar o devolver mueven dinero</span>, y lo devuelven
          entero.
        </p>
        {/* La cifra sale de un RECUENTO de verdad, no de la página que se está viendo. */}
        <p className="mt-3 text-sm text-text-dim">
          {pendientes === 0
            ? "No hay ninguna solicitud pendiente de revisar."
            : `${pendientes} pendiente${pendientes === 1 ? "" : "s"} de revisar`}
        </p>
        {titulares > 0 ? (
          <p className="mt-1 text-sm">
            <Link
              href="/panel/monedero/titulares"
              data-enlace-titulares
              className="text-text underline underline-offset-2"
            >
              {titulares} titular{titulares === 1 ? "" : "es"} por revisar
            </Link>
            <span className="text-text-dim"> · no pueden cobrar hasta que los mires</span>
          </p>
        ) : null}
        {/* Siempre visible: también lleva al historial de los resueltos. */}
        <p className="mt-1 text-sm">
          <Link
            href="/panel/monedero/descuadres"
            data-enlace-descuadres
            className={`underline underline-offset-2 ${descuadres > 0 ? "text-alarm" : "text-text-dim"}`}
          >
            {descuadres > 0
              ? `${descuadres} descuadre${descuadres === 1 ? "" : "s"} de saldo abierto${descuadres === 1 ? "" : "s"}`
              : "Descuadres de saldo"}
          </Link>
          {descuadres > 0 ? (
            <span className="text-text-dim"> · esas personas no pueden retirar</span>
          ) : null}
        </p>
      </header>

      {/* EL FILTRO, ARRIBA: lo que el admin viene a hacer es despachar PENDIENTES, y en una cola
          con historia acaban debajo de las pagadas. Son enlaces, no estado de cliente: la vista
          filtrada se puede enlazar y el botón "atrás" funciona. */}
      <nav aria-label="Filtrar por estado" className="flex flex-wrap gap-2">
        {FILTROS.map((f) => {
          const activo = (f.estado ?? null) === estado;
          return (
            <Link
              key={f.etiqueta}
              // Sin cursor: cambiar de filtro empieza la lista de cero. Conservar la posición de
              // otra lista llevaría a una página que en esta no existe.
              href={enlacePaginado("/panel/monedero", PRIMERA, {
                estado: f.estado,
                q: q || undefined,
                u: u ?? undefined,
              })}
              aria-current={activo ? "page" : undefined}
              className={`min-h-[36px] rounded-sm border border-line px-3 py-1.5 text-sm transition-colors hover:bg-raised ${
                activo ? "bg-raised font-medium text-text" : "text-text-dim"
              }`}
            >
              {f.etiqueta}
            </Link>
          );
        })}
        <Link
          href="/panel/monedero/ajustes"
          className="ml-auto min-h-[36px] rounded-sm border border-line px-3 py-1.5 text-sm text-text-dim transition-colors hover:bg-raised"
        >
          Historial de ajustes →
        </Link>
      </nav>

      {retiradas.length === 0 ? (
        <p className="text-sm text-text-dim">
          {estado ? "No hay ninguna en ese estado." : "No hay ninguna solicitud todavía."}
        </p>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {retiradas.map((r) => (
            <li key={r.id} className="space-y-3 py-4">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <span className="min-w-0">
                  <span className="text-base font-medium text-text">
                    {importeConMoneda(r.amountCents, IDIOMA_PANEL, r.currency)}
                  </span>
                  <span className="ml-2 text-sm text-text-dim">
                    {r.username === null
                      ? "Cuenta eliminada"
                      : `${nombreMostrado(r.displayName, r.username)} · @${r.username}`}
                  </span>
                </span>
                <span className="text-2xs uppercase tracking-widest text-text-dim">
                  {ESTADO_HUMANO[r.estado] ?? r.estado} · {cuando(r.createdAt)}
                </span>
              </div>

              {/* EL DESTINO DEL PAGO (PCI): país, moneda y «····1332». Los datos completos se piden con
                  «Ver datos para pagar», solo con el cobro en curso y la cuenta existente, y dejan
                  rastro. Una cuenta borrada no enseña ni el titular escrito. */}
              <dl className="rounded-sm border border-line bg-raised/40 p-3 text-xs">
                <div className="flex gap-2">
                  <dt className="shrink-0 text-text-dim">Método</dt>
                  <dd className="text-text">{nombreDeMetodo(r)}</dd>
                </div>
                {r.destino.tipo === "borrado" ? (
                  <div className="mt-1 flex gap-2" data-cuenta-borrada-datos>
                    <dt className="shrink-0 text-text-dim">Cuenta</dt>
                    <dd className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="text-text">
                        {r.destino.pais ?? "sin país"} · {r.destino.moneda ?? "sin moneda"} ·{" "}
                        <span className="font-mono">····{r.destino.pista}</span>
                      </span>
                      <span className="text-2xs text-text-dim">
                        Datos bancarios borrados con la cuenta.
                      </span>
                    </dd>
                  </div>
                ) : r.destino.tipo === "error" ? (
                  <div className="mt-1 flex gap-2">
                    <dt className="shrink-0 text-text-dim">Cuenta</dt>
                    <dd className="text-alarm">
                      No se ha podido descifrar. Revisa la clave de pagos.
                    </dd>
                  </div>
                ) : (
                  <>
                    <div className="mt-1 flex gap-2">
                      <dt className="shrink-0 text-text-dim">Cuenta</dt>
                      <dd className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="text-text" data-cuenta-pista>
                          {r.destino.pais} · {r.destino.moneda ?? "sin moneda"} ·{" "}
                          <span className="font-mono">····{r.destino.pista}</span>
                        </span>
                        {r.destino.falta.length > 0 ? (
                          <span data-cuenta-falta className="text-2xs text-alarm">
                            {fraseFalta(r.destino.falta)}
                          </span>
                        ) : null}
                        {r.datosCompletosDisponibles ? (
                          <VerDatosRetirada retiradaId={r.id} />
                        ) : null}
                      </dd>
                    </div>
                    {r.destino.titular !== null ? (
                      <div className="mt-1 flex gap-2">
                        <dt className="shrink-0 text-text-dim">Titular</dt>
                        <dd className="break-words text-text">{r.destino.titular}</dd>
                      </div>
                    ) : null}
                  </>
                )}
                {r.referenciaPago ? (
                  <div className="mt-1 flex gap-2" data-referencia-pago>
                    <dt className="shrink-0 text-text-dim">{etiquetaReferenciaPago()}</dt>
                    <dd className="font-mono break-all text-text">{r.referenciaPago}</dd>
                  </div>
                ) : null}
                {/* PV4: contra qué identidad se comprobó el titular al pedirla. El nombre del
                    documento solo lo ve el admin, y solo aquí y en la lista de titulares. */}
                <div data-titular-retirada className="mt-2 border-t border-line pt-2">
                  {r.titular ? (
                    <>
                      <p className="text-text">
                        Titular comprobado con la identidad verificada el{" "}
                        {fechaPanel(r.titular.verificadaEn, "diaFijoMesAno")}
                      </p>
                      <p className="mt-0.5 text-text-dim">
                        {r.titular.nombre
                          ? `Nombre verificado: ${r.titular.nombre}`
                          : "Con una verificación anterior a la que tiene ahora la cuenta."}
                      </p>
                    </>
                  ) : (
                    <p className="text-text-dim">Titular sin comprobar al pedirla.</p>
                  )}
                </div>
              </dl>

              <AccionesRetirada
                retiradaId={r.id}
                estado={r.estado}
                siguientes={r.siguientes}
                frases={frasesAccionesRetirada(
                  importeConMoneda(r.amountCents, IDIOMA_PANEL, r.currency),
                )}
              />
            </li>
          ))}
        </ul>
      )}

      {/* FUERA del `if` de la lista: si una página posterior se queda sin filas —alguien movió algo
          entre medias—, "Anterior" tiene que seguir ahí o el admin se queda encerrado. */}
      <PasosKeyset
        base="/panel/monedero"
        aqui={aqui}
        proximoCursor={pagina.proximoCursor}
        filtro={filtro}
      />

      {/* ┌─ EL AJUSTE MANUAL, ABAJO Y APARTE ──────────────────────────────────────────────────────┐
          │ No es parte de la cola: es una corrección (y la única forma honesta de sembrar saldo    │
          │ para probar un cobro entero, en vez de escribir SQL contra la base de datos). Va al     │
          │ final para que lo primero que se vea al entrar siga siendo lo que espera una decisión.  │
          └─────────────────────────────────────────────────────────────────────────────────────────┘ */}
      <section id="ajuste" aria-labelledby="ajuste-titulo" className="border-t border-line pt-8">
        <h2 id="ajuste-titulo" className="text-sm font-semibold text-text">
          Ajustar el saldo de alguien
        </h2>
        <p className="mt-1 max-w-prose text-sm text-text-dim">
          Para corregir un premio que no entró, devolver algo a mano o preparar una prueba. Cada
          ajuste escribe un movimiento en su monedero —nunca se toca el saldo directamente— y queda
          en la auditoría con tu nombre y el motivo.
        </p>

        <form method="get" action="/panel/monedero" className="mt-4 flex flex-wrap gap-2">
          <input
            type="search"
            name="q"
            defaultValue={q}
            placeholder="Buscar por @usuario o nombre"
            aria-label="Buscar usuario"
            className="min-h-[40px] min-w-0 flex-1 rounded-sm border border-line bg-raised px-3 text-sm text-text"
          />
          <button
            type="submit"
            className="min-h-[40px] rounded-sm border border-line px-4 text-sm font-medium text-text transition-colors hover:bg-raised"
          >
            Buscar
          </button>
        </form>
        <p className="mt-1 text-2xs text-text-dim">
          Busca entre las cuentas activas (sin borradas ni baneadas).
        </p>

        {resultados ? (
          resultados.items.length === 0 ? (
            <p className="mt-4 text-sm text-text-dim">Nadie coincide con «{q}».</p>
          ) : (
            <ul className="mt-4 flex flex-wrap gap-2">
              {resultados.items.map((r) => (
                <li key={r.id}>
                  <Link
                    href={`/panel/monedero?q=${encodeURIComponent(q)}&u=${encodeURIComponent(r.id)}#ajuste`}
                    aria-current={r.id === u ? "true" : undefined}
                    className={`flex items-center gap-2 rounded-sm border border-line px-3 py-1.5 text-sm transition-colors hover:bg-raised ${
                      r.id === u ? "bg-raised text-text" : "text-text-dim"
                    }`}
                  >
                    <Avatar
                      nombre={r.username ?? "?"}
                      imagen={r.image}
                      tamano="sm"
                      puntos={r.puntos}
                    />
                    @{r.username}
                  </Link>
                </li>
              ))}
            </ul>
          )
        ) : null}

        {u && !ficha ? <p className="mt-4 text-sm text-text-dim">Ese usuario no existe.</p> : null}

        {ficha ? (
          <div className="mt-6">
            <p className="mb-3 text-sm text-text-dim">
              @{ficha.username} tiene ahora mismo{" "}
              <span className="tabular-nums text-text">
                {importeConMoneda(ficha.saldoCents, IDIOMA_PANEL, DEFAULT_CURRENCY)}
              </span>
              .
            </p>
            <AjustarSaldo
              // La clave incluye el saldo: tras un ajuste, el formulario se rehace limpio en vez de
              // quedarse con el importe escrito sobre un saldo que ya cambió.
              key={`${ficha.id}:${ficha.saldoCents}`}
              userId={ficha.id}
              username={ficha.username}
              saldoCents={ficha.saldoCents}
            />
          </div>
        ) : null}
      </section>

      {/* PV4 · F2: «un IBAN, una cuenta» es para siempre; esta es la única forma de soltarlo. */}
      <section id="iban" aria-labelledby="iban-titulo" className="border-t border-line pt-8">
        <h2 id="iban-titulo" className="text-sm font-semibold text-text">
          Buscar cuenta bancaria
        </h2>
        <p className="mt-1 max-w-prose text-sm text-text-dim">
          Cada cuenta bancaria queda ligada a la primera cuenta que la usó, aunque luego la borre.
          Busca una cuenta bancaria para ver a quién está ligada y, si hace falta, desligarla para
          que otra cuenta pueda añadirla: el IBAN o la CLABE, o el número de ruta (EE. UU.), el sort
          code (Reino Unido), el BSB (Australia) o el BIC, y el número de cuenta, separados por un
          espacio. Lo que escribes no se guarda ni aparece en la auditoría.
        </p>
        <BuscarIban />
      </section>

      <section className="border-t border-line pt-8">
        <ExportarCsv {...limitesDeExport(new Date())} />
      </section>
    </div>
  );
}

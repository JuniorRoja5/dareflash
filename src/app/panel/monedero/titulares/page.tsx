import Link from "next/link";

import { PasosKeyset } from "@/components/ui/pasos-keyset";
import { CUENTA_ELIMINADA } from "@/lib/cuenta-eliminada";
import { nombreMostrado } from "@/lib/identidad";
import { leerPila, type Paginacion } from "@/lib/paginacion-pila";

import { requireSeccion } from "../../panel-guard";
import { fechaPanel } from "@/app/panel/formato-panel";

import { AccionesTitular } from "./acciones-titular";

export const metadata = { title: "Titulares por revisar" };
export const dynamic = "force-dynamic";

const ESTILO_TITULO = {
  fontFamily: "var(--font-display)",
  fontVariationSettings: '"wght" 720, "wdth" 112',
} as const;

/**
 * TITULARES POR REVISAR (PV4 · F1) — los métodos de cobro cuyo titular no coincide con el nombre del
 * documento verificado. No cobran hasta que alguien los mire.
 *
 * ┌─ EL NOMBRE DEL DOCUMENTO SOLO SE VE AQUÍ ─────────────────────────────────────────────────────┐
 * │ Y en el detalle de una retirada. A la persona no se le enseña nunca (decisión del 8 dic): si  │
 * │ le roban la cuenta, sería una fuga. Por eso esta pantalla es de ADMIN (hereda la sección del  │
 * │ monedero) y el nombre no entra en el `AuditLog`, ni en el aviso, ni en el correo.             │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * La MÁS ANTIGUA PRIMERO: es la que más tiempo lleva esperando. Su propia ruta, como el historial de
 * ajustes, para que su paginación no choque con la de la cola de retiradas.
 */
export default async function Pagina({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSeccion("/panel/monedero/titulares");

  const sp = await searchParams;
  const aqui: Paginacion = {
    cursor: typeof sp["cursor"] === "string" ? sp["cursor"].slice(0, 300) : null,
    pila: leerPila(sp["pila"]),
  };

  const { prisma } = await import("@/server/db/client");
  const { listarTitularesPorRevisar, contarTitularesPorRevisar } =
    await import("@/server/services/titulares-panel");
  const [pagina, total] = await Promise.all([
    listarTitularesPorRevisar(prisma, { cursor: aqui.cursor }),
    contarTitularesPorRevisar(prisma),
  ]);

  return (
    <div className="space-y-8">
      <header>
        <h1 style={ESTILO_TITULO} className="text-2xl text-text">
          Titulares por revisar
        </h1>
        <p className="mt-2 max-w-prose text-sm text-text-dim">
          Cuentas bancarias cuyo titular no coincide del todo con el nombre del documento que
          verificó la persona. Mientras estén aquí, no se pueden usar para cobrar. Apruébalo si es
          la misma persona escrita de otra forma; si no, recházalo y el método se borra.
        </p>
        <p className="mt-3 text-sm text-text-dim">
          {total === 0
            ? "No hay ningún titular por revisar."
            : `${total} titular${total === 1 ? "" : "es"} por revisar`}
        </p>
        <Link
          href="/panel/monedero"
          className="mt-3 inline-block min-h-[36px] rounded-sm border border-line px-3 py-1.5 text-sm text-text-dim transition-colors hover:bg-raised"
        >
          ← Volver a las retiradas
        </Link>
      </header>

      {pagina.items.length > 0 ? (
        <ul className="divide-y divide-line border-y border-line">
          {pagina.items.map((t) => (
            <li key={t.id} data-titular-por-revisar className="space-y-3 py-4">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <span className="min-w-0 text-sm text-text">
                  {t.username === null ? (
                    // Cuenta borrada: sin ficha a la que ir y sin su sello `del_…`.
                    <span data-cuenta-eliminada className="font-medium text-text-dim">
                      {CUENTA_ELIMINADA}
                    </span>
                  ) : (
                    <>
                      <Link
                        href={`/panel/usuarios?u=${encodeURIComponent(t.userId)}`}
                        className="font-medium underline-offset-2 hover:underline"
                      >
                        {nombreMostrado(t.displayName, t.username)}
                      </Link>
                      <span className="ml-2 text-text-dim">@{t.username}</span>
                    </>
                  )}
                </span>
                <span className="text-2xs tracking-widest text-text-dim uppercase">
                  En revisión desde el {fechaPanel(t.desde, "diaFijoMesHora")}
                </span>
              </div>

              {/* LOS DOS NOMBRES, uno debajo del otro y en la misma letra: lo que el admin hace es
                  compararlos, así que tienen que leerse alineados. */}
              <dl className="grid gap-x-4 gap-y-1 rounded-sm border border-line bg-raised/40 p-3 text-xs sm:grid-cols-[max-content_1fr]">
                <dt className="text-text-dim">Nombre verificado</dt>
                <dd className="break-words text-text">
                  {t.nombreVerificado ?? (
                    <span className="text-text-dim">
                      Sin identidad verificada ahora mismo: no se puede aprobar.
                    </span>
                  )}
                </dd>
                <dt className="text-text-dim">Titular escrito</dt>
                <dd className="break-words text-text">{t.titular}</dd>
                <dt className="text-text-dim">IBAN</dt>
                <dd className="font-mono text-text">····{t.pista}</dd>
              </dl>

              {t.ibanDeOtraCuenta ? (
                <p className="text-xs text-alarm">
                  Este IBAN está ligado a otra cuenta. Para aprobarlo aquí, primero hay que
                  desligarlo en «Buscar IBAN» del monedero.
                </p>
              ) : null}

              <AccionesTitular
                metodoId={t.id}
                puedeAprobar={t.nombreVerificado !== null && !t.ibanDeOtraCuenta}
              />
            </li>
          ))}
        </ul>
      ) : null}

      <PasosKeyset
        base="/panel/monedero/titulares"
        aqui={aqui}
        proximoCursor={pagina.proximoCursor}
      />
    </div>
  );
}

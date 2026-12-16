"use client";

import { TextoConSoporte } from "@/components/soporte";
import { useRouter } from "next/navigation";
import { type SVGProps, useState } from "react";

import { Boton } from "@/components/ui/boton";
import { delCsrf, mensajeDe } from "@/lib/cliente-http";
import { useTextos } from "@/components/textos-provider";
import { nombreMetodo } from "@/textos/cobros";
import { FormularioCuenta } from "./formulario-cuenta";
import type { MetodoPagoPropio } from "@/server/services/metodos-pago";

/**
 * DÓNDE COBRAR — los métodos guardados, en tarjetas, y el formulario para añadir o sustituir uno.
 *
 * ┌─ ESTA ES LA ÚNICA PANTALLA DONDE ALGUIEN ESCRIBE SU CUENTA ───────────────────────────────────┐
 * │ Y por eso es donde más vale la validación: si una cuenta pasa mal escrita de aquí, el error   │
 * │ se congela en todas las solicitudes futuras. Desde la PCI los campos son los que pide Wise    │
 * │ para el banco de cada país (`FormularioCuenta`), validados con la MISMA función que el        │
 * │ servidor: lo de aquí solo adelanta el "no", no decide.                                        │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * SIN SELECTOR DE TIPO: el único método es la cuenta bancaria (la cripto se retiró en la Fase 11 ·
 * PC). Un selector de una sola opción es una pregunta que no pregunta nada.
 *
 * SE PUEDE CONFIGURAR CON EL MONEDERO VACÍO. Guardar un método no mueve dinero; esconderlo hasta
 * tener saldo solo conseguía que la primera vez que alguien gana se encontrara con dos pasos justo
 * cuando quiere cobrar. `saldoCents` NO decide si esta sección se ve —eso ya no depende del saldo—:
 * solo elige la frase, porque "configura una cuenta para cobrar" y "déjalo listo para cuando ganes"
 * le hablan a dos personas distintas.
 *
 * LO QUE SE ENSEÑA DE UN MÉTODO SON CUATRO CARACTERES. El IBAN completo no vuelve del servidor ni
 * para pintar esta lista: basta la pista para saber cuál es cuál, y lo que no viaja no se puede
 * quedar por el camino.
 *
 * SE DICE "REEMPLAZAR", NO "EDITAR", Y ESO ES LA DECISIÓN. Precisamente porque el dato no vuelve, el
 * formulario no se puede rellenar con él: cambiar un método es escribirlo entero otra vez. "Editar"
 * PROMETE encontrarlo relleno, así que la palabra mentía antes de que nadie pulsara. Lo que de
 * verdad ocurre —escribes otro y sustituye al anterior— es lo que dice el botón. Y el cambio es
 * atómico (`PUT`, una transacción en el servidor), para que un fallo a mitad no deje a nadie sin
 * método con el IBAN ya tecleado.
 *
 * `soloLectura` (PV3b, la puerta de identidad cerrada para esta persona: sin verificar o menor): no
 * se pinta NADA que lleve a escribir un IBAN —ni «Añadir», ni «Reemplazar», ni el formulario—, porque
 * el servidor lo rechazaría (`COBRO_REQUIERE_VERIFICACION` queda como red, no como camino). Los métodos
 * guardados se siguen viendo, y «Borrar» se queda: borrar no pasa por la puerta.
 */

type Icono = (p: SVGProps<SVGSVGElement>) => React.ReactElement;

/** Geométricos y con `currentColor`, como el resto del sistema: ni ilustraciones ni emoji. */
function Svg({ children, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={20}
      height={20}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

const IconoBanco: Icono = (p) => (
  <Svg {...p}>
    <path d="M3 10h18M5 10v8m4-8v8m6-8v8m4-8v8M3 18h18M12 3 3 7.5h18L12 3Z" />
  </Svg>
);

export function MetodosDeCobro({
  metodos,
  saldoCents,
  soloLectura = false,
}: {
  metodos: MetodoPagoPropio[];
  saldoCents: number;
  soloLectura?: boolean;
}) {
  const router = useRouter();
  const t = useTextos("cobros");
  /** `null` = cerrado; `""` = añadiendo uno nuevo; un id = reemplazando ese. */
  const [editando, setEditando] = useState<string | null>(
    metodos.length === 0 && !soloLectura ? "" : null,
  );
  // El error de BORRAR. Los de guardar (y el aviso de verificación, PV3) viven en el formulario.
  const [error, setError] = useState<string | null>(null);
  const [borrando, setBorrando] = useState<string | null>(null);
  const reemplazando = editando !== null && editando !== "";
  // Completar un método de antes de Wise (PCI) ES reemplazarlo (mismo PUT); solo cambian las palabras.
  const completando = reemplazando && metodos.some((m) => m.id === editando && !m.completo);

  function guardado() {
    setEditando(null);
    router.refresh();
  }

  async function borrar(metodoId: string) {
    setError(null);
    setBorrando(metodoId);
    const r = await delCsrf(`/api/metodos-pago/${metodoId}`);
    setBorrando(null);
    if (!r.ok) {
      setError(mensajeDe(r.data) || t("errorBorrar"));
      return;
    }
    if (editando === metodoId) setEditando(null);
    router.refresh();
  }

  return (
    <section aria-labelledby="donde-cobrar">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="donde-cobrar" className="font-medium text-text">
          {t("dondeCobrar")}
        </h2>
        {metodos.length > 0 ? (
          <span className="rounded-full border border-line px-2.5 py-0.5 text-2xs tracking-widest text-text-dim uppercase">
            {t("nMetodos", { n: metodos.length })}
          </span>
        ) : null}
      </div>

      <ul className="mt-3 space-y-2">
        {metodos.map((m) => (
          <li
            key={m.id}
            /* `flex-wrap` + un ancho mínimo para el nombre: con "Reemplazar" al lado, en móvil un
               nombre largo se partía en tres líneas. Así, cuando no cabe, son los botones los que
               bajan a su propia línea. */
            className="flex flex-wrap items-center gap-3 rounded-sm border border-line bg-surface/60 p-4 shadow-[var(--df-shadow-sm)] backdrop-blur-md"
          >
            {/* El icono es neutro, no un acento: elegir dónde cobrar no es la acción de la pantalla. */}
            <span className="grid size-10 shrink-0 place-items-center rounded-sm bg-raised text-text-dim">
              <IconoBanco />
            </span>
            <span className="min-w-[9rem] flex-1">
              <span className="block text-sm font-medium text-text">{nombreMetodo(t, m)}</span>
              <span className="block text-xs text-text-dim">
                {/* País y moneda de cobro (PCI); un método de antes de la PCI no los tiene. */}
                {m.pais && m.moneda ? `${m.pais} · ${m.moneda} · ` : null}
                <span className="font-mono">····{m.pista}</span>
              </span>
            </span>
            <span className="ml-auto flex shrink-0 gap-1">
              {/* "REEMPLAZAR", NO "EDITAR", y la palabra importa: editar PROMETE que el formulario
                  viene relleno, y no puede venirlo — los datos se guardan cifrados y no vuelven del
                  servidor ni para su dueño. Lo que ocurre de verdad es que se escribe otro y
                  sustituye al anterior, así que eso es lo que dice el botón. */}
              {/* Un IBAN de antes de Wise (PCI) dice «Completar»: es el mismo reemplazo, pero lo que la
                  persona viene a hacer es añadir lo que falta. */}
              {soloLectura ? null : m.completo ? (
                <Boton variante="fantasma" onClick={() => setEditando(m.id)}>
                  {t("reemplazar")}
                </Boton>
              ) : (
                <Boton variante="fantasma" onClick={() => setEditando(m.id)}>
                  {t("completar")}
                </Boton>
              )}
              <Boton
                variante="fantasma"
                onClick={() => void borrar(m.id)}
                disabled={borrando !== null}
              >
                {borrando === m.id ? "…" : t("borrar")}
              </Boton>
            </span>
            {/* PV4: el titular no coincide con el documento y lo revisa el equipo. Nunca se enseña
                el nombre del documento, solo que está en revisión y qué significa. Va en una fila
                entera (`basis-full`), alineada con el texto (icono 2.5rem + hueco 0.75rem): junto a
                los botones la explicación quedaba en una columna estrecha. Un método comprobado no
                añade nada: su marcado es el de siempre. */}
            {m.comprobacion === "PENDIENTE" ? (
              <span data-titular-pendiente className="block basis-full pl-[3.25rem]">
                <span className="inline-block rounded-full border border-line px-2 py-0.5 text-2xs text-text">
                  {t("titularPendiente")}
                </span>
                <span className="mt-1 block max-w-prose text-xs leading-relaxed text-text-dim">
                  {t("titularPendienteExplica")}
                </span>
              </span>
            ) : null}
            {/* PCI: un IBAN de antes de Wise. Sigue aquí y se puede borrar, pero no cobra hasta tener
                la moneda y la dirección; «Completar» abre el formulario sobre ESTE método. */}
            {m.completo ? null : (
              <span data-metodo-incompleto className="block basis-full pl-[3.25rem]">
                <span className="inline-block rounded-full border border-line px-2 py-0.5 text-2xs text-text">
                  {t("metodoIncompleto")}
                </span>
                <span className="mt-1 block max-w-prose text-xs leading-relaxed text-text-dim">
                  {t("metodoIncompletoExplica")}
                </span>
              </span>
            )}
          </li>
        ))}
      </ul>

      {editando === null && !soloLectura ? (
        <button
          type="button"
          onClick={() => setEditando("")}
          className="mt-2 w-full rounded-sm border border-dashed border-line p-4 text-sm font-medium text-text-dim transition-colors duration-[var(--df-dur-fast)] ease-mechanical hover:bg-raised hover:text-text"
        >
          {t("anadir")}
        </button>
      ) : null}

      {/* Con `soloLectura` tampoco: «déjalos listos» invita a rellenar lo que no se puede guardar. */}
      {soloLectura ? null : (
        <p className="mt-3 max-w-prose text-xs leading-relaxed text-text-dim">
          {saldoCents > 0 ? t("cifradosConSaldo") : t("cifradosSinSaldo")}
        </p>
      )}

      {error ? (
        <p role="alert" className="mt-3 text-sm text-alarm">
          <TextoConSoporte texto={error} caso="COBRO" />
        </p>
      ) : null}

      {editando !== null && !soloLectura ? (
        <div
          role="group"
          className="mt-4 space-y-5 rounded-sm border border-line bg-surface/60 p-6 shadow-[var(--df-shadow-sm)] backdrop-blur-md"
          aria-label={reemplazando ? t("formAria_reemplazar") : t("formAria_anadir")}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h3 className="font-medium text-text">
              {completando
                ? t("tituloCompletar")
                : reemplazando
                  ? t("tituloReemplazar")
                  : t("tituloNuevo")}
            </h3>
            {metodos.length > 0 ? (
              <Boton variante="fantasma" onClick={() => setEditando(null)}>
                {t("cancelar")}
              </Boton>
            ) : null}
          </div>

          {reemplazando ? (
            // Decirlo evita la pregunta "¿por qué está vacío?" y, sobre todo, evita que alguien crea
            // que el campo en blanco significa "déjalo como estaba".
            <p className="max-w-prose text-xs leading-relaxed text-text-dim">
              {completando ? t("completarAviso") : t("reemplazoAviso")}
            </p>
          ) : null}

          {/* `key`: cambiar de método empieza el formulario de cero, sin lo escrito para otro. */}
          <FormularioCuenta
            key={editando}
            metodoId={reemplazando ? editando : null}
            alGuardar={guardado}
          />
        </div>
      ) : null}
    </section>
  );
}

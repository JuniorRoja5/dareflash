import type { CSSProperties } from "react";

import { ImportePremio } from "@/components/ui/importe-premio";
import { DEFAULT_CURRENCY, RETIRADA_MINIMA_CENTS } from "@/config/constants";
import { importeConMoneda } from "@/lib/dinero";
import type { Idioma } from "@/lib/formato";
import { textos } from "@/textos/servidor";

/**
 * EL HERO DEL MONEDERO — el saldo como figura de la pantalla.
 *
 * ┌─ POR QUÉ ASÍ Y NO COMO ESTABA ────────────────────────────────────────────────────────────────┐
 * │ La primera versión de esta pantalla era un titular pequeño y una tarjeta gris con una cifra   │
 * │ dentro, y no se parecía a ninguna otra del producto: /puntos y /boosts abren con un HERO —la  │
 * │ cifra en Archivo Expanded, enorme, sobre cristal, con el halo de su color— y esta abría como  │
 * │ un formulario de ajustes. El dinero es la cifra más importante que esta persona va a ver en   │
 * │ RevolFlash, y pesaba menos en pantalla que su nivel.                                           │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * LA CIFRA LA PINTA `ImportePremio`, que es LA primitiva del dinero: Archivo Expanded, peso 850,
 * `tabular-nums`, el entero mandando sobre símbolo y céntimos, y `--df-money` obligatorio. Escribir
 * aquí un tamaño y un color a mano sería un segundo tratamiento del dinero libre de discrepar del
 * premio de un reto, que es la misma cifra en otra pantalla.
 *
 * EL HALO LLEVA `--df-money` por la misma razón por la que el de /puntos lleva el color del nivel:
 * el halo dice DE QUÉ va la tarjeta. Y es `.df-halo`, el halo por elemento, no el glow ambiental de
 * la vitrina —ese tiene dueño (`.df-rescoldo`) y una fuerza decidida para él—.
 *
 * LAS DOS CIFRAS DE ESTADO SALEN DE CONSULTAS DE VERDAD y solo se pintan si existen: una tarjeta
 * "Cobrado: $0.00" en una cuenta que nunca ha cobrado no informa de nada, ocupa el sitio de lo que
 * sí importa y, sobre todo, se parece a una maqueta.
 */
export async function HeroMonedero({
  saldoCents,
  idioma,
  enRevisionCents,
  cobradoCents,
  sinMovimientos,
}: {
  saldoCents: number;
  /** El de quien mira (Fase 11): los importes salen de `lib/formato`. */
  idioma: Idioma;
  /** Lo pedido que aún no es final (en revisión, aceptado o en camino). */
  enRevisionCents: number;
  cobradoCents: number;
  /**
   * Que la persona NO tiene ni un movimiento en el monedero (PQA-1, hallazgo 48). «Todavía no has
   * ganado nada» solo es verdad entonces: con el saldo a cero después de cobrar, mentía.
   */
  sinMovimientos: boolean;
}) {
  const llegaAlMinimo = saldoCents >= RETIRADA_MINIMA_CENTS;
  const t = await textos("monedero");

  return (
    <section
      aria-labelledby="mi-saldo"
      style={{ "--df-halo-color": "var(--df-money)" } as CSSProperties}
      className="relative overflow-hidden rounded-sm border border-line bg-surface/60 p-6 shadow-[var(--df-shadow-md)] backdrop-blur-md lg:p-10"
    >
      <span className="df-halo" aria-hidden />

      <div className="relative min-w-0">
        {/* `aria-hidden`: lo que dice ya va en el `sr-only` del titular, y repetirlo hace que un
            lector de pantalla lea la pantalla dos veces antes de llegar a la cifra. */}
        <p className="text-2xs tracking-widest text-text-dim uppercase" aria-hidden>
          {t("tuMonedero")}
        </p>
        <h1 id="mi-saldo" className="mt-1 leading-none">
          <span className="sr-only">{t("saldoOculto")} </span>
          <ImportePremio
            idioma={idioma}
            cents={saldoCents}
            currency={DEFAULT_CURRENCY}
            tamano="heroe"
            className="block"
          />
        </h1>

        <p className="mt-3 max-w-prose text-sm text-text-dim">{t("intro")}</p>

        {/* EL ESTADO, EN CHIPS Y NO EN LETRA PEQUEÑA. El mínimo es la única restricción del producto
            y decide si la mitad de esta pantalla sirve de algo: enterarse al final es tarde. */}
        <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
          <span className="inline-flex items-center rounded-full border border-line px-3 py-1 text-text-dim">
            {llegaAlMinimo
              ? t("puedesCobrar", {
                  importe: importeConMoneda(RETIRADA_MINIMA_CENTS, idioma, DEFAULT_CURRENCY),
                })
              : t("faltanMinimo", {
                  importe: importeConMoneda(
                    RETIRADA_MINIMA_CENTS - saldoCents,
                    idioma,
                    DEFAULT_CURRENCY,
                  ),
                })}
          </span>
          {enRevisionCents > 0 ? (
            <span className="inline-flex items-center rounded-full border border-line px-3 py-1 text-text-dim">
              {t("enCurso", {
                importe: importeConMoneda(enRevisionCents, idioma, DEFAULT_CURRENCY),
              })}
            </span>
          ) : null}
          {cobradoCents > 0 ? (
            <span className="inline-flex items-center rounded-full border border-line px-3 py-1 text-text-dim">
              {t("cobrados", { importe: importeConMoneda(cobradoCents, idioma, DEFAULT_CURRENCY) })}
            </span>
          ) : null}
        </div>

        {saldoCents === 0 && sinMovimientos ? (
          <p className="mt-4 max-w-prose text-sm text-text-dim">{t("sinGanar")}</p>
        ) : llegaAlMinimo ? null : (
          <p className="mt-4 max-w-prose text-sm text-text-dim">{t("sinMinimo")}</p>
        )}
      </div>
    </section>
  );
}

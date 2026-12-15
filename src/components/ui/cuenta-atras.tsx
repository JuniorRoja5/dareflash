"use client";

import { type CSSProperties, useEffect, useState } from "react";

import { useTextos } from "@/components/textos-provider";

import { type CuentaHacia, formatearCuentaAtras, tokenCuentaAtras } from "./logic";

const TAMANO_PX = { lista: 14, tarjeta: 22, heroe: 40 } as const;
export type TamanoCuenta = keyof typeof TAMANO_PX;

const PLACEHOLDER = "··:··:··";

/**
 * CUENTA ATRAS — `tabular-nums`, --df-time, y transicion a --df-alarm POR DEBAJO DE 24 H. Ese paso
 * es un EVENTO DE PRODUCTO (la eleccion del token vive en `tokenCuentaAtras`, testeada), no un
 * adorno; la transicion de color (300 ms) es de las pocas cosas que se mueven despacio y la
 * desactiva `prefers-reduced-motion` via la regla CSS global.
 *
 * `deadlineMs` es ABSOLUTO (viene de datos; sin "now" en el render -> componente puro). El tiempo
 * restante se calcula SOLO en el cliente (efecto): no hay Date.now() impuro en render, y el primer
 * render de servidor y cliente coincide en un placeholder estable que el efecto sustituye (sin
 * mismatch de hidratacion).
 *
 * SIN PLAZO (`deadlineMs === null`) NO SE PINTA NADA (PQA). Antes se quedaba en el marcador de posición
 * para siempre: un reto CERRADO enseñaba «··:··:··» como si algo fuera a contarse. Quien sabe por qué no
 * hay plazo dice otra cosa en su sitio (el `Marcador`: «Cerrado el …»).
 */
export function CuentaAtras({
  deadlineMs,
  tamano = "tarjeta",
  hacia = "cierre",
  className = "",
}: {
  deadlineMs: number | null;
  tamano?: TamanoCuenta;
  /**
   * HACIA QUÉ cuenta. Con `"apertura"` nunca pasa a la alarma: ese rojo dice "se te acaba el
   * tiempo", y a un reto que todavía no ha abierto no se le puede apremiar. Ver `tokenCuentaAtras`.
   */
  hacia?: CuentaHacia;
  className?: string;
}) {
  const [ms, setMs] = useState<number | null>(null);
  const sinPlazo = deadlineMs === null;
  const t = useTextos("cuentaAtras");

  useEffect(() => {
    if (deadlineMs === null) return;
    const tick = (): void => setMs(deadlineMs - Date.now());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [deadlineMs]);

  // Placeholder (aun sin plazo) en NEUTRO: no debe insinuar la semantica "tiempo" antes de haber
  // datos. En cuanto el efecto calcula el restante, el token pasa a time/alarm (con transicion).
  const token = ms === null ? "text-dim" : tokenCuentaAtras(ms, hacia);
  const estilo: CSSProperties = {
    fontFamily: "var(--font-display)",
    fontVariationSettings: '"wght" 640, "wdth" 112',
    fontVariantNumeric: "tabular-nums",
    fontSize: `${TAMANO_PX[tamano]}px`,
    lineHeight: 1,
    color: `var(--color-${token})`,
    transition: "color 300ms var(--ease-mechanical)",
    whiteSpace: "nowrap",
  };
  if (sinPlazo) return null;
  return (
    <span className={`tabular-nums ${className}`} style={estilo} role="timer">
      {ms === null
        ? PLACEHOLDER
        : formatearCuentaAtras(ms, (dias, horas) =>
            // `n` (los días) elige la forma del plural —«1 Tag» / «4 Tage» en alemán— y `t` la formatea
            // con la P1 (P5c2). En castellano las dos formas son la misma: «{n} d {horas} h».
            t("diasHoras", { n: dias, horas }),
          )}
    </span>
  );
}

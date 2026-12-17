import type { ReactNode } from "react";

import { formatearImporte, formatearLista, type Idioma } from "@/lib/formato";
import type { Renuncia } from "@/server/services/baja-cuenta";
import { textos } from "@/textos/servidor";

/**
 * LO QUE SE BORRA Y LO QUE SE QUEDA (servidor, PBC). Lo comparten la página de Ajustes y la de
 * confirmar con el enlace: las dos dicen exactamente lo mismo antes de pedir la palabra. El texto sale
 * del inventario (`baja-inventario.ts`) contado a una persona, no de la lista de columnas.
 */
export async function ExplicacionBaja({ children }: { children?: ReactNode }) {
  const t = await textos("borrarCuenta");
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <section className="rounded-sm border border-line bg-surface/60 p-5">
        <h2 className="text-base font-semibold text-text">{t("seBorraTitulo")}</h2>
        <ul className="mt-3 flex list-disc flex-col gap-2 pl-5 text-sm text-text-dim">
          <li>{t("seBorra_perfil")}</li>
          <li>{t("seBorra_videos")}</li>
          <li>{t("seBorra_banco")}</li>
          <li>{t("seBorra_acceso")}</li>
        </ul>
      </section>
      <section className="rounded-sm border border-line bg-surface/60 p-5">
        <h2 className="text-base font-semibold text-text">{t("seQuedaTitulo")}</h2>
        <ul className="mt-3 flex list-disc flex-col gap-2 pl-5 text-sm text-text-dim">
          <li>{t("seQueda_retos")}</li>
          <li>{t("seQueda_votos")}</li>
          <li>{t("seQueda_dinero")}</li>
          <li>{t("seQueda_huellas")}</li>
        </ul>
      </section>
      {children}
    </div>
  );
}

/**
 * «50,00 €, 300 puntos y 2 Boost»: solo lo que no es cero, formateado para quien mira. `null` si no
 * queda nada (sin saldo no hay casilla de renuncia).
 */
export async function saldoEnPalabras(
  saldos: Renuncia,
  moneda: string,
  idioma: Idioma,
): Promise<string | null> {
  const t = await textos("borrarCuenta");
  const partes = [
    saldos.monederoCents > 0
      ? t("parteMonedero", { importe: formatearImporte(saldos.monederoCents, idioma, moneda) })
      : null,
    saldos.puntos > 0 ? t("partePuntos", { n: saldos.puntos }) : null,
    saldos.boost > 0 ? t("parteBoost", { n: saldos.boost }) : null,
  ].filter((p): p is string => p !== null);
  return partes.length === 0 ? null : formatearLista(partes, idioma);
}

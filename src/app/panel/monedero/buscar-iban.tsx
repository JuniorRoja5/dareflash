"use client";

import Link from "next/link";
import { useState } from "react";

import { AJUSTE_NOTA_MAX } from "@/config/constants";
import { Boton } from "@/components/ui/boton";
import { mensajeDe, postJsonCsrf } from "@/lib/cliente-http";

import { fechaPanel } from "@/app/panel/formato-panel";

/** Lo que devuelve la búsqueda: la HUELLA y la pista, nunca el IBAN escrito. */
interface Ligado {
  huella: string;
  pista: string;
  ligadoEn: string;
  cuenta: { id: string; username: string; displayName: string | null };
  metodos: { id: string; pista: string; createdAt: string; comprobacion: string }[];
  retiradasEnCurso: number;
}

const COMPROBACION: Record<string, string> = {
  COMPROBADO: "titular comprobado",
  PENDIENTE: "titular por revisar",
  SIN_COMPROBAR: "titular sin comprobar",
};

/**
 * BUSCAR Y DESLIGAR UN IBAN (PV4 · F2).
 *
 * El IBAN se manda por POST y el campo SE VACÍA en cuanto vuelve la respuesta: no se queda en la pantalla,
 * ni en la URL, ni en el historial. Lo que sigue en pantalla es la pista, que es lo que ya enseñan el
 * monedero y la cola de retiradas.
 */
export function BuscarIban() {
  const [iban, setIban] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** `undefined` = sin buscar todavía; `null` = no está ligado. */
  const [resultado, setResultado] = useState<Ligado | null | undefined>(undefined);
  const [motivo, setMotivo] = useState("");
  const [hecho, setHecho] = useState<string | null>(null);

  async function buscar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setHecho(null);
    setOcupado(true);
    const r = await postJsonCsrf<{ ligado: Ligado | null }>("/api/panel/monedero/iban/buscar", {
      iban,
    });
    setOcupado(false);
    if (!r.ok) {
      setError(mensajeDe(r.data) || "No hemos podido buscarlo.");
      return;
    }
    setIban("");
    setMotivo("");
    setResultado(r.data.ligado);
  }

  async function desligar(l: Ligado) {
    setError(null);
    setOcupado(true);
    const r = await postJsonCsrf<{ metodosBorrados: number }>("/api/panel/monedero/iban/desligar", {
      huella: l.huella,
      userId: l.cuenta.id,
      motivo: motivo.trim(),
    });
    setOcupado(false);
    if (!r.ok) {
      setError(mensajeDe(r.data) || "No hemos podido desligarlo.");
      return;
    }
    setResultado(undefined);
    setMotivo("");
    setHecho(
      `Desligado de @${l.cuenta.username}. ${
        r.data.metodosBorrados === 1
          ? "Se ha borrado 1 método de su monedero."
          : `Se han borrado ${r.data.metodosBorrados} métodos de su monedero.`
      } Ya puede añadirlo otra cuenta.`,
    );
  }

  return (
    <div data-buscar-iban>
      <form onSubmit={(e) => void buscar(e)} className="mt-4 flex flex-wrap gap-2">
        <input
          type="text"
          name="iban"
          value={iban}
          onChange={(e) => setIban(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          placeholder="IBAN, CLABE, o ruta y cuenta"
          aria-label="Cuenta bancaria que buscas"
          className="min-h-[40px] min-w-0 flex-1 rounded-sm border border-line bg-raised px-3 font-mono text-sm text-text sm:max-w-md"
        />
        <Boton type="submit" variante="secundario" disabled={ocupado || iban.trim().length === 0}>
          {ocupado && resultado === undefined ? "…" : "Buscar cuenta"}
        </Boton>
      </form>

      {error ? (
        <p role="alert" className="mt-3 text-sm text-alarm">
          {error}
        </p>
      ) : null}
      {hecho ? (
        <p role="status" className="mt-3 text-sm text-text">
          {hecho}
        </p>
      ) : null}

      {resultado === null ? (
        <p data-iban-libre className="mt-4 text-sm text-text-dim">
          No está ligado a ninguna cuenta.
        </p>
      ) : null}

      {resultado ? (
        <div
          data-iban-ligado
          className="mt-4 max-w-2xl rounded-sm border border-line bg-raised/40 p-4"
        >
          <p className="text-sm text-text">
            Ligado a{" "}
            <Link
              href={`/panel/usuarios?u=${encodeURIComponent(resultado.cuenta.id)}`}
              className="font-medium underline underline-offset-2"
            >
              @{resultado.cuenta.username}
            </Link>{" "}
            desde el {fechaPanel(resultado.ligadoEn, "diaFijoMesAnoHora")}.
          </p>
          <p className="mt-1 font-mono text-xs text-text-dim">
            IBAN terminado en {resultado.pista}
          </p>

          {resultado.metodos.length === 0 ? (
            <p className="mt-3 text-xs text-text-dim">
              Esa cuenta ya no tiene ningún método con este IBAN: lo borró o lo reemplazó, pero
              sigue siendo suyo.
            </p>
          ) : (
            <ul className="mt-3 space-y-1 text-xs text-text-dim">
              {resultado.metodos.map((m) => (
                <li key={m.id}>
                  Método ····{m.pista}, guardado el {fechaPanel(m.createdAt, "diaFijoMesAno")} ·{" "}
                  {COMPROBACION[m.comprobacion] ?? m.comprobacion}
                </li>
              ))}
            </ul>
          )}

          {resultado.retiradasEnCurso > 0 ? (
            <p data-iban-bloqueado role="note" className="mt-4 text-sm text-alarm">
              No se puede desligar: tiene{" "}
              {resultado.retiradasEnCurso === 1
                ? "un cobro en curso"
                : `${resultado.retiradasEnCurso} cobros en curso`}{" "}
              a este IBAN. Resuélvelo en la cola (pagado o rechazado) y vuelve a buscarlo.
            </p>
          ) : (
            <div className="mt-4 flex flex-col gap-2">
              <label htmlFor="motivo-desligar" className="text-xs text-text-dim">
                Motivo para desligarlo (queda en la auditoría; a la persona le avisamos de que lo
                hemos retirado de su monedero)
              </label>
              <textarea
                id="motivo-desligar"
                value={motivo}
                rows={2}
                maxLength={AJUSTE_NOTA_MAX}
                onChange={(e) => setMotivo(e.target.value)}
                className="w-full rounded-sm border border-line bg-raised px-3 py-2 text-sm text-text"
              />
              <span>
                <Boton
                  variante="peligro"
                  onClick={() => void desligar(resultado)}
                  disabled={ocupado || motivo.trim().length === 0}
                >
                  {ocupado ? "…" : "Desligar de esta cuenta"}
                </Boton>
              </span>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { AJUSTE_NOTA_MAX } from "@/config/constants";
import { Boton } from "@/components/ui/boton";
import { mensajeDe, postJsonCsrf } from "@/lib/cliente-http";

/**
 * APROBAR O RECHAZAR UN TITULAR (PV4 · F1). Aprobar deja el método listo para cobrar; rechazar lo BORRA
 * y pide un motivo, que queda en la auditoría (a la persona le llega la frase fija del aviso, no esto).
 *
 * Sin «aprobar» cuando el IBAN es de otra cuenta: el servidor lo rechazaría, y un botón que no puede
 * funcionar es una promesa falsa. Ahí lo que toca es desligarlo antes, y la fila lo dice.
 */
export function AccionesTitular({
  metodoId,
  puedeAprobar,
}: {
  metodoId: string;
  puedeAprobar: boolean;
}) {
  const router = useRouter();
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rechazando, setRechazando] = useState(false);
  const [motivo, setMotivo] = useState("");

  async function decidir(decision: "APROBAR" | "RECHAZAR") {
    setError(null);
    setOcupado(true);
    const r = await postJsonCsrf("/api/panel/monedero/titular", {
      metodoId,
      decision,
      ...(decision === "RECHAZAR" ? { motivo: motivo.trim() } : {}),
    });
    setOcupado(false);
    if (!r.ok) {
      setError(mensajeDe(r.data) || "No hemos podido guardar la decisión.");
      return;
    }
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {rechazando ? (
        <span className="flex w-full flex-col gap-2">
          <label className="text-xs text-text-dim" htmlFor={`motivo-${metodoId}`}>
            ¿Por qué lo rechazas? Queda en la auditoría; a la persona le decimos que el titular
            tiene que ser ella y que puede añadir otra cuenta a su nombre.
          </label>
          <textarea
            id={`motivo-${metodoId}`}
            value={motivo}
            rows={2}
            maxLength={AJUSTE_NOTA_MAX}
            onChange={(e) => setMotivo(e.target.value)}
            className="w-full max-w-md rounded-sm border border-line bg-raised px-3 py-2 text-sm text-text"
          />
          <span className="flex flex-wrap items-center gap-2">
            <Boton
              variante="peligro"
              onClick={() => void decidir("RECHAZAR")}
              disabled={ocupado || motivo.trim().length === 0}
            >
              {ocupado ? "…" : "Sí, rechazar y borrar el método"}
            </Boton>
            <Boton variante="fantasma" onClick={() => setRechazando(false)}>
              Cancelar
            </Boton>
          </span>
        </span>
      ) : (
        <>
          {puedeAprobar ? (
            <Boton variante="secundario" onClick={() => void decidir("APROBAR")} disabled={ocupado}>
              {ocupado ? "…" : "Aprobar titular"}
            </Boton>
          ) : null}
          <Boton variante="fantasma" onClick={() => setRechazando(true)} disabled={ocupado}>
            Rechazar
          </Boton>
        </>
      )}
      {error ? (
        <span role="alert" className="text-xs text-alarm">
          {error}
        </span>
      ) : null}
    </div>
  );
}

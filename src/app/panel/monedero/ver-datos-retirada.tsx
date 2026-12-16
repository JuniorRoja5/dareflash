"use client";

import { useState } from "react";

import type { DatoParaCopiar, DatosParaPagar } from "@/lib/datos-cobro";
import { centimosAImporte } from "@/lib/dinero";
import { mensajeDe, postJsonCsrf } from "@/lib/cliente-http";

import { fraseFalta } from "./falta-cobro";

type Fase = "idle" | "pidiendo" | "visto";

interface Respuesta {
  datos?: DatosParaPagar;
  importeCents?: number;
  currency?: string;
}

/**
 * VER LOS DATOS PARA PAGAR UN COBRO VIVO (PQA-1 para el IBAN; la PCI lo generaliza). No vienen con la
 * lista: hay que pedirlos, y pedirlos deja rastro (`WITHDRAWAL_IBAN_VIEW`). Es el patrón de «Ver
 * email» de la ficha de una cuenta.
 *
 * EN EL ORDEN DE WISE: la moneda de destino, el tipo de cuenta, sus campos, el titular, la dirección y
 * el importe en dólares, cada uno con su «Copiar», que es como se rellena el formulario de Wise sin
 * saltarse un dígito. Lo que falta (una cuenta de antes de Wise) se DICE, en vez de un hueco.
 *
 * ESTO NO ES LA SEGURIDAD: los datos no están en el HTML de la página (lo vigila
 * `tests/panel-monedero-datos`), así que no es un `display:none`. La autoridad es la ruta, que solo los
 * da con el cobro en curso y la cuenta existente, y que es la que escribe el rastro.
 */
export function VerDatosRetirada({ retiradaId }: { retiradaId: string }) {
  const [fase, setFase] = useState<Fase>("idle");
  const [vista, setVista] = useState<Required<Respuesta> | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function pedir() {
    setFase("pidiendo");
    setError(null);
    try {
      const r = await postJsonCsrf<Respuesta>(
        `/api/panel/monedero/retiradas/${encodeURIComponent(retiradaId)}/datos`,
        {},
      );
      if (
        r.ok &&
        r.data.datos &&
        typeof r.data.importeCents === "number" &&
        typeof r.data.currency === "string"
      ) {
        setVista({
          datos: r.data.datos,
          importeCents: r.data.importeCents,
          currency: r.data.currency,
        });
        setFase("visto");
        return;
      }
      setError(mensajeDe(r.data) || "No se han podido consultar los datos.");
      setFase("idle");
    } catch {
      setError("No hemos podido conectar. Inténtalo de nuevo.");
      setFase("idle");
    }
  }

  if (fase === "visto" && vista) {
    const { datos } = vista;
    return (
      <div data-datos-completos className="mt-1 space-y-2">
        <dl className="grid gap-x-4 gap-y-1.5 sm:grid-cols-[minmax(8rem,auto)_1fr]">
          {datos.moneda ? (
            <Fila etiqueta="Moneda de destino" dato={{ valor: datos.moneda }} />
          ) : null}
          <Fila etiqueta="Tipo de cuenta" dato={{ valor: datos.tipo }} />
          {datos.campos.map((c) => (
            <Fila key={`c-${c.etiqueta}`} etiqueta={c.etiqueta} dato={c} />
          ))}
          <Fila etiqueta="Titular" dato={{ valor: datos.titular }} />
          {datos.direccion.map((c) => (
            <Fila key={`d-${c.etiqueta}`} etiqueta={c.etiqueta} dato={c} />
          ))}
          <Fila
            etiqueta={`Importe (${vista.currency})`}
            dato={{ valor: centimosAImporte(vista.importeCents) }}
          />
        </dl>
        {datos.falta.length > 0 ? (
          <p data-datos-falta role="status" className="text-2xs text-alarm">
            {fraseFalta(datos.falta)}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <span className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => void pedir()}
        disabled={fase === "pidiendo"}
        className="min-h-[32px] rounded-sm border border-line px-2.5 text-2xs font-medium text-text transition-colors hover:bg-raised disabled:opacity-40"
      >
        {fase === "pidiendo" ? "Un momento…" : "Ver datos para pagar"}
      </button>
      <span className="text-2xs text-text-dim">Queda registrado quién los consulta.</span>
      {error ? (
        <span role="status" className="text-2xs text-alarm">
          {error}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Una fila: la etiqueta, el valor y su «Copiar». En un `select` (el tipo de cuenta de EE. UU., un
 * estado) se enseña el nombre elegido y, al lado, el valor que se copia.
 */
function Fila({ etiqueta, dato }: { etiqueta: string; dato: Omit<DatoParaCopiar, "etiqueta"> }) {
  const [copiado, setCopiado] = useState(false);
  const [fallo, setFallo] = useState(false);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(dato.valor);
      setCopiado(true);
      setFallo(false);
    } catch {
      setFallo(true);
    }
  }

  return (
    <>
      <dt className="text-text-dim">{etiqueta}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="font-mono break-all text-text">
          {dato.nombre && dato.nombre !== dato.valor
            ? `${dato.nombre} (${dato.valor})`
            : dato.valor}
        </span>
        <button
          type="button"
          onClick={() => void copiar()}
          aria-label={`Copiar ${etiqueta}`}
          className="min-h-[32px] rounded-sm border border-line px-2.5 text-2xs font-medium text-text transition-colors hover:bg-raised"
        >
          {copiado ? "Copiado" : "Copiar"}
        </button>
        {fallo ? (
          <span role="status" className="text-2xs text-alarm">
            No se ha podido copiar. Selecciónalo y cópialo a mano.
          </span>
        ) : null}
      </dd>
    </>
  );
}

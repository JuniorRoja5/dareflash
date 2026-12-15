"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useMemo, useState } from "react";

import { Boton } from "@/components/ui/boton";
import { Campo } from "@/components/ui/campo";
import { DEFAULT_CURRENCY, RETIRADA_MINIMA_CENTS } from "@/config/constants";
import { codigoDe, mensajeDe, postJsonCsrf } from "@/lib/cliente-http";
import { importeACentimos, importeConMoneda } from "@/lib/dinero";
import { evaluarImporte, porQueNoSePuedePedir } from "@/lib/retirada";
import { useTextos } from "@/components/textos-provider";
import { AvisoVerificacion } from "@/components/verificacion/aviso-verificacion";
import { CODIGOS_PIDEN_VERIFICACION } from "@/lib/verificacion-vista";
import { nombreMetodo } from "@/textos/cobros";
import type { MetodoPagoPropio } from "@/server/services/metodos-pago";
import { useFormato } from "@/components/formato-provider";

/**
 * PEDIR UN COBRO. El importe y A CUÁL de tus métodos guardados.
 *
 * NO SE TECLEAN LOS DATOS DE PAGO: se elige uno de los guardados. Cada tecleo de un IBAN es una
 * oportunidad de equivocarse, así que ese momento ocurre UNA vez, al configurarlo, y no en cada
 * cobro.
 *
 * LA CLAVE DE IDEMPOTENCIA SE GENERA UNA VEZ POR INTENCIÓN, no por envío. Si la red falla a mitad y
 * la persona vuelve a pulsar, el reintento lleva la MISMA clave y el servidor no debita dos veces.
 * Si se generara una nueva en cada clic, el doble clic sería un doble cobro.
 *
 * LO QUE VALIDA AQUÍ NO ES LA REGLA: la regla vive en el servidor, que es quien tiene el saldo bajo
 * bloqueo. Esto solo evita un viaje para decir algo que ya se sabe.
 */
export function PedirCobro({
  saldoCents,
  metodos,
}: {
  saldoCents: number;
  metodos: MetodoPagoPropio[];
}) {
  const { idioma } = useFormato();
  const t = useTextos("cobros");
  const router = useRouter();
  const [importe, setImporte] = useState("");
  const [metodoId, setMetodoId] = useState(metodos[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  // COBRAR PIDE LA IDENTIDAD (PV3, `COBRO_REQUIERE_VERIFICACION`): la frase del servidor y el botón a
  // /verificacion, que vuelve al monedero. Secundario: la acción de la pantalla es pedir el cobro.
  const [pideVerificacion, setPideVerificacion] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [hecho, setHecho] = useState(false);
  const [clave, setClave] = useState(() => crypto.randomUUID());

  const cents = useMemo(() => importeACentimos(importe), [importe]);
  const importeOk = cents !== null && evaluarImporte(cents, saldoCents).ok;
  const puede = importeOk && metodoId !== "" && !ocupado;
  // POR QUÉ ESTÁ APAGADO (PQA-1, hallazgo 49): un botón gris sin explicación obliga a adivinar. Se
  // dice a su lado y el botón lo anuncia (`aria-describedby`). Mientras se envía no hay motivo.
  const motivo = ocupado ? null : porQueNoSePuedePedir(importe, saldoCents);
  const idMotivo = useId();
  const fraseMotivo =
    motivo === "BAJO_MINIMO"
      ? t("sinPedir_BAJO_MINIMO", {
          minimo: importeConMoneda(RETIRADA_MINIMA_CENTS, idioma, DEFAULT_CURRENCY),
        })
      : motivo === "SIN_SALDO"
        ? t("sinPedir_SIN_SALDO", {
            saldo: importeConMoneda(saldoCents, idioma, DEFAULT_CURRENCY),
          })
        : motivo === "FORMATO"
          ? t("sinPedir_FORMATO")
          : motivo === "FALTA_IMPORTE"
            ? t("sinPedir_FALTA_IMPORTE")
            : null;

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!puede || cents === null) return;
    setError(null);
    setPideVerificacion(false);
    setOcupado(true);
    const r = await postJsonCsrf("/api/retiradas", {
      clave,
      importeCents: cents,
      metodoPagoId: metodoId,
    });
    setOcupado(false);
    if (!r.ok) {
      setPideVerificacion(CODIGOS_PIDEN_VERIFICACION.has(codigoDe(r.data)));
      // El copy sale del servidor, no de un mapa duplicado aquí: dos juegos de mensajes son libres
      // de discrepar justo cuando más importa entenderse.
      setError(mensajeDe(r.data) || t("errorPedir"));
      return;
    }
    // Intención COMPLETADA: a partir de aquí, pedir otra vez es otra intención y lleva otra clave.
    setClave(crypto.randomUUID());
    setHecho(true);
    setImporte("");
    router.refresh();
  }

  return (
    <form
      onSubmit={enviar}
      className="space-y-5 rounded-sm border border-line bg-surface/60 p-6 shadow-[var(--df-shadow-sm)] backdrop-blur-md"
      aria-label={t("pedirTitulo")}
    >
      <h2 className="font-medium text-text">{t("pedirTitulo")}</h2>

      <div>
        <Campo
          id="importe"
          label={t("importe")}
          value={importe}
          onChange={(e) => {
            setImporte(e.target.value);
            setHecho(false);
          }}
          inputMode="decimal"
        />
        <p className="mt-1.5 text-xs text-text-dim">
          {t("minimoDisponible", {
            minimo: importeConMoneda(RETIRADA_MINIMA_CENTS, idioma, DEFAULT_CURRENCY),
            disponible: importeConMoneda(saldoCents, idioma, DEFAULT_CURRENCY),
          })}
        </p>
      </div>

      <div>
        <label htmlFor="metodo" className="mb-1.5 block text-sm font-medium text-text">
          {t("aDonde")}
        </label>
        <select
          id="metodo"
          value={metodoId}
          onChange={(e) => setMetodoId(e.target.value)}
          className="min-h-[44px] w-full rounded-sm border border-line bg-surface px-3.5 text-base text-text focus:bg-raised"
        >
          {metodos.map((m) => (
            <option key={m.id} value={m.id}>
              {/* El MISMO nombre que la tarjeta de arriba (`nombreDeMetodo`): aquí llegó a decir
                  una cosa y allí otra. Dos formas de llamar a lo mismo en la misma pantalla. */}
              {t("destino", { metodo: nombreMetodo(t, m), pista: m.pista })}
            </option>
          ))}
        </select>
      </div>

      {error && pideVerificacion ? (
        <AvisoVerificacion mensaje={error} siguiente="/wallet" />
      ) : error ? (
        <p role="alert" className="text-sm text-alarm">
          {error}
        </p>
      ) : null}
      {hecho ? (
        <p role="status" className="text-sm text-ok">
          {t("hecho")}
        </p>
      ) : null}

      {/* ÚNICA acción principal de la pantalla: guardar un método es secundario, pedir el cobro es
          LA acción. Un acento por pantalla. */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
        <Boton
          type="submit"
          variante="principal"
          disabled={!puede}
          aria-describedby={fraseMotivo ? idMotivo : undefined}
          className="w-full sm:w-auto"
        >
          {ocupado ? t("enviando") : t("pedir")}
        </Boton>
        {fraseMotivo ? (
          <p id={idMotivo} data-motivo-sin-pedir={motivo} className="text-sm text-text-dim">
            {fraseMotivo}
          </p>
        ) : null}
      </div>
    </form>
  );
}

"use client";

import { TextoConSoporte } from "@/components/soporte";
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";

import { Boton } from "@/components/ui/boton";
import { Campo } from "@/components/ui/campo";
import { useTextos } from "@/components/textos-provider";
import { AvisoVerificacion } from "@/components/verificacion/aviso-verificacion";
import {
  camposDeRefresco,
  type CampoCuenta,
  conDireccionObligatoria,
  esDireccion,
  ETIQUETA_DIRECCION,
  LEGAL_TYPE,
  type MotivoCampo,
  type TipoCuenta,
  validarCuenta,
  validarTitular,
} from "@/lib/cuenta-wise";
import { codigoDe, getJson, mensajeDe, postJsonCsrf, putJsonCsrf } from "@/lib/cliente-http";
import { CODIGOS_PIDEN_VERIFICACION } from "@/lib/verificacion-vista";

/**
 * EL FORMULARIO DE LA CUENTA BANCARIA, CON LOS CAMPOS QUE PIDE WISE (PCI).
 *
 * Los pasos, en orden: el PAÍS del banco → la MONEDA en que se recibe (elegida sola si solo hay una) →
 * el TIPO de cuenta si hay varios → los campos que Wise pide para ese tipo, con sus reglas → la
 * DIRECCIÓN → el TITULAR. Nada de esto está escrito aquí por país: lo dice Wise, a través de nuestra
 * API (`/api/metodos-pago/destinos` y `/requisitos`), con las etiquetas en el idioma de la persona.
 *
 * LA VALIDACIÓN DE AQUÍ SOLO ADELANTA EL «NO»: es la misma función que la del servidor
 * (`validarCuenta`), y el servidor vuelve a pedir los requisitos y a validar antes de guardar. Un campo
 * que al cambiar obliga a volver a preguntar (`refrescar`, p. ej. el país de la dirección) recarga los
 * campos, conservando lo ya escrito en los que siguen.
 *
 * SI WISE NO RESPONDE, se dice con su frase y no se ofrece guardar: sin los requisitos de verdad no hay
 * nada contra lo que validar.
 */

const CONTROL =
  "min-h-[44px] w-full rounded-sm border bg-surface px-3.5 text-base text-text focus:bg-raised focus:border-text";
const ETIQUETA = "mb-1.5 block text-sm font-medium text-text";

interface MonedaDestino {
  codigo: string;
  nombre: string;
}
interface PaisDestino {
  codigo: string;
  nombre: string;
  monedas: MonedaDestino[];
}

function Selector({
  id,
  label,
  value,
  onChange,
  error,
  children,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  children: ReactNode;
}) {
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div>
      <label htmlFor={id} className={ETIQUETA}>
        {label}
      </label>
      <select
        id={id}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={errorId}
        className={`${CONTROL} ${error ? "border-alarm" : "border-line"}`}
        onChange={(e) => onChange(e.target.value)}
      >
        {children}
      </select>
      {error ? (
        <p id={errorId} className="mt-1.5 text-sm text-alarm">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function Opciones({
  nombre,
  leyenda,
  opciones,
  valor,
  onChange,
  error,
}: {
  nombre: string;
  leyenda: string;
  opciones: { clave: string; nombre: string }[];
  valor: string;
  onChange: (v: string) => void;
  error?: string;
}) {
  return (
    <fieldset>
      <legend className={ETIQUETA}>{leyenda}</legend>
      <div className="flex flex-wrap gap-2">
        {opciones.map((o) => (
          <label
            key={o.clave}
            className={`flex min-h-[44px] cursor-pointer items-center gap-2 rounded-sm border px-3.5 text-sm text-text ${
              valor === o.clave ? "border-text bg-raised" : "border-line bg-surface"
            }`}
          >
            <input
              type="radio"
              name={nombre}
              value={o.clave}
              checked={valor === o.clave}
              onChange={() => onChange(o.clave)}
              className="accent-current"
            />
            {o.nombre}
          </label>
        ))}
      </div>
      {error ? <p className="mt-1.5 text-sm text-alarm">{error}</p> : null}
    </fieldset>
  );
}

export function FormularioCuenta({
  metodoId,
  alGuardar,
}: {
  /** `null` = alta; un id = reemplaza ese método (o lo completa: es el mismo `PUT`). */
  metodoId: string | null;
  alGuardar: () => void;
}) {
  const t = useTextos("cobros");
  const [paises, setPaises] = useState<PaisDestino[] | null>(null);
  const [errorWise, setErrorWise] = useState<string | null>(null);
  const [pais, setPais] = useState("");
  const [moneda, setMoneda] = useState("");
  const [tipos, setTipos] = useState<TipoCuenta[] | null>(null);
  const [tipo, setTipo] = useState("");
  const [requisitos, setRequisitos] = useState<TipoCuenta | null>(null);
  const [valores, setValores] = useState<Record<string, string>>({});
  const [titular, setTitular] = useState("");
  const [intentado, setIntentado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pideVerificacion, setPideVerificacion] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [cargando, setCargando] = useState(false);
  /** Para descartar una respuesta que llega tarde (la persona ya cambió de moneda o de tipo). */
  const vuelta = useRef(0);

  // LA RED PUEDE FALLAR (el fetch rechaza, `cliente-http` no se lo traga): en cada llamada se dice con
  // la frase de Wise no disponible. Sin el `catch`, el formulario se quedaba en «Cargando…» para siempre.
  useEffect(() => {
    getJson<{ paises: PaisDestino[] }>("/api/metodos-pago/destinos").then(
      (r) => {
        if (r.ok) setPaises(r.data.paises);
        else setErrorWise(mensajeDe(r.data) || t("errorCargarFormulario"));
      },
      () => setErrorWise(t("errorCargarFormulario")),
    );
  }, [t]);

  const monedas = useMemo(
    () => paises?.find((p) => p.codigo === pais)?.monedas ?? [],
    [paises, pais],
  );

  function elegirPais(codigo: string) {
    setPais(codigo);
    const lista = paises?.find((p) => p.codigo === codigo)?.monedas ?? [];
    elegirMoneda(lista.length === 1 ? lista[0]!.codigo : "", codigo);
  }

  function elegirMoneda(codigo: string, paisBanco = pais) {
    setMoneda(codigo);
    setTipos(null);
    setTipo("");
    setRequisitos(null);
    setErrorWise(null);
    if (!codigo) return;
    const mia = ++vuelta.current;
    setCargando(true);
    void getJson<{ tipos: TipoCuenta[] }>(
      `/api/metodos-pago/requisitos?moneda=${encodeURIComponent(codigo)}`,
    ).then(
      (r) => {
        if (mia !== vuelta.current) return;
        setCargando(false);
        if (!r.ok) {
          setErrorWise(mensajeDe(r.data) || t("errorCargarFormulario"));
          return;
        }
        setTipos(r.data.tipos);
        if (r.data.tipos.length === 1) elegirTipo(r.data.tipos[0]!, codigo, paisBanco);
      },
      () => {
        if (mia !== vuelta.current) return;
        setCargando(false);
        setErrorWise(t("errorCargarFormulario"));
      },
    );
  }

  function elegirTipo(t0: TipoCuenta, monedaElegida = moneda, paisBanco = pais) {
    setTipo(t0.tipo);
    setRequisitos(t0);
    // La dirección empieza en el país del banco: es lo normal, y se puede cambiar.
    const siguientes = { "address.country": paisBanco, ...valores };
    setValores(siguientes);
    void refrescar(t0, monedaElegida, siguientes);
  }

  async function refrescar(base: TipoCuenta, monedaElegida: string, v: Record<string, string>) {
    const claves = camposDeRefresco(base);
    const detalles = Object.fromEntries(claves.filter((k) => v[k]).map((k) => [k, v[k]!]));
    const mia = ++vuelta.current;
    setCargando(true);
    const r = await postJsonCsrf<{ tipo: TipoCuenta | null }>("/api/metodos-pago/requisitos", {
      moneda: monedaElegida,
      tipo: base.tipo,
      valores: detalles,
    }).catch(() => null);
    if (mia !== vuelta.current) return;
    if (r === null) {
      setCargando(false);
      setErrorWise(t("errorCargarFormulario"));
      return;
    }
    setCargando(false);
    if (!r.ok || !r.data.tipo) {
      setErrorWise(mensajeDe(r.data) || t("errorCargarFormulario"));
      return;
    }
    setRequisitos(r.data.tipo);
  }

  function cambiar(campo: CampoCuenta, valor: string) {
    const v = { ...valores, [campo.clave]: valor };
    setValores(v);
    // Un desplegable refresca al elegir; un texto, al salir de él (`alSalir`).
    if (campo.refrescar && campo.tipo !== "text" && requisitos)
      void refrescar(requisitos, moneda, v);
  }

  function alSalir(campo: CampoCuenta) {
    if (campo.refrescar && campo.tipo === "text" && requisitos) {
      void refrescar(requisitos, moneda, valores);
    }
  }

  const conDireccion = requisitos
    ? conDireccionObligatoria(requisitos, valores["address.country"] ?? null)
    : null;
  const validacion = conDireccion ? validarCuenta(conDireccion, valores) : null;
  const titularValido = validarTitular(titular) !== null;
  const errores: Partial<Record<string, MotivoCampo>> =
    validacion && !validacion.ok
      ? Object.fromEntries(validacion.errores.map((e) => [e.clave, e.motivo]))
      : {};
  const puede = Boolean(validacion?.ok) && titularValido && !ocupado && !cargando;

  const etiquetaDe = (c: CampoCuenta) =>
    c.etiqueta === c.clave && c.clave in ETIQUETA_DIRECCION
      ? t(ETIQUETA_DIRECCION[c.clave as keyof typeof ETIQUETA_DIRECCION])
      : c.etiqueta;
  const errorDe = (c: CampoCuenta) => {
    const m = errores[c.clave];
    return intentado && m ? t(`campo_${m}`) : undefined;
  };

  function pintarCampo(c: CampoCuenta) {
    const id = `cuenta-${c.clave.replace(/\W/g, "-")}`;
    const valor = valores[c.clave] ?? "";
    if (c.tipo === "text") {
      return (
        <Campo
          key={c.clave}
          id={id}
          label={etiquetaDe(c)}
          value={valor}
          onChange={(e) => cambiar(c, e.target.value)}
          onBlur={() => alSalir(c)}
          autoComplete="off"
          placeholder={c.ejemplo ?? undefined}
          error={errorDe(c)}
        />
      );
    }
    const opciones = c.valores ?? [];
    if (c.tipo === "radio" && opciones.length <= 4) {
      return (
        <Opciones
          key={c.clave}
          nombre={id}
          leyenda={etiquetaDe(c)}
          opciones={opciones}
          valor={valor}
          onChange={(v) => cambiar(c, v)}
          error={errorDe(c)}
        />
      );
    }
    return (
      <Selector
        key={c.clave}
        id={id}
        label={etiquetaDe(c)}
        value={valor}
        onChange={(v) => cambiar(c, v)}
        error={errorDe(c)}
      >
        <option value="">{t("elegir")}</option>
        {opciones.map((o) => (
          <option key={o.clave} value={o.clave}>
            {o.nombre}
          </option>
        ))}
      </Selector>
    );
  }

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setIntentado(true);
    if (!puede) return;
    setError(null);
    setPideVerificacion(false);
    setOcupado(true);
    const cuerpo = { metodo: "BANK", pais, moneda, tipo, valores, titular };
    const r = await (
      metodoId
        ? putJsonCsrf(`/api/metodos-pago/${metodoId}`, cuerpo)
        : postJsonCsrf("/api/metodos-pago", cuerpo)
    ).catch(() => null);
    setOcupado(false);
    if (r === null) {
      setError(t("errorGuardar"));
      return;
    }
    if (!r.ok) {
      setPideVerificacion(CODIGOS_PIDEN_VERIFICACION.has(codigoDe(r.data)));
      setError(mensajeDe(r.data) || t("errorGuardar"));
      return;
    }
    alGuardar();
  }

  const datosCuenta =
    conDireccion?.campos.filter((c) => c.clave !== LEGAL_TYPE && !esDireccion(c.clave)) ?? [];
  const direccion = conDireccion?.campos.filter((c) => esDireccion(c.clave)) ?? [];

  return (
    <form onSubmit={guardar} className="space-y-5" noValidate>
      {paises === null && !errorWise ? (
        <p className="text-sm text-text-dim">{t("cargandoFormulario")}</p>
      ) : null}

      {paises ? (
        <Selector id="cuenta-pais" label={t("paisBanco")} value={pais} onChange={elegirPais}>
          <option value="">{t("elegir")}</option>
          {paises.map((p) => (
            <option key={p.codigo} value={p.codigo}>
              {p.nombre}
            </option>
          ))}
        </Selector>
      ) : null}

      {pais && monedas.length > 1 ? (
        <Opciones
          nombre="cuenta-moneda"
          leyenda={t("monedaCobro")}
          opciones={monedas.map((m) => ({ clave: m.codigo, nombre: `${m.codigo} · ${m.nombre}` }))}
          valor={moneda}
          onChange={(v) => elegirMoneda(v)}
        />
      ) : pais && monedas.length === 1 ? (
        <p className="text-sm text-text">
          {t("monedaUnica", { moneda: `${monedas[0]!.codigo} · ${monedas[0]!.nombre}` })}
        </p>
      ) : pais && paises ? (
        // Un país sin ninguna moneda en Wise (Venezuela, p. ej.): se dice, en vez de dejar el
        // formulario vacío sin explicación. No se puede seguir; sí elegir el país de otro banco.
        <p data-pais-sin-wise role="status" className="max-w-prose text-sm text-text">
          {t("paisSinWise")}
        </p>
      ) : null}
      {/* EN QUÉ SE PAGA, junto a la moneda (elegida o única): es lo que va a cobrar, y lo necesita para
          elegir con conocimiento. Sin proveedor ni comisiones (`tests/frase-moneda-cobro`). */}
      {pais && monedas.length > 0 ? (
        <p data-moneda-usd className="-mt-2 max-w-prose text-2xs leading-relaxed text-text-dim">
          {t("monedaUsd")}
        </p>
      ) : null}

      {tipos && tipos.length > 1 ? (
        <Opciones
          nombre="cuenta-tipo"
          leyenda={t("tipoCuenta")}
          opciones={tipos.map((x) => ({ clave: x.tipo, nombre: x.titulo }))}
          valor={tipo}
          onChange={(v) => {
            const elegido = tipos.find((x) => x.tipo === v);
            if (elegido) elegirTipo(elegido);
          }}
        />
      ) : null}

      {tipos && tipos.length === 0 ? (
        <p role="alert" className="text-sm text-alarm">
          {t("monedaSinTipos")}
        </p>
      ) : null}

      {cargando ? <p className="text-sm text-text-dim">{t("cargandoFormulario")}</p> : null}

      {datosCuenta.length > 0 ? (
        <div className="space-y-5">{datosCuenta.map(pintarCampo)}</div>
      ) : null}

      {direccion.length > 0 ? (
        <fieldset className="space-y-5">
          <legend className="mb-2 font-medium text-text">{t("tuDireccion")}</legend>
          {direccion.map(pintarCampo)}
        </fieldset>
      ) : null}

      {conDireccion ? (
        <Campo
          id="cuenta-titular"
          label={t("titular")}
          value={titular}
          onChange={(e) => setTitular(e.target.value)}
          autoComplete="off"
          error={intentado && !titularValido ? t("campo_FALTA") : undefined}
        />
      ) : null}

      {errorWise ? (
        <p role="alert" className="text-sm text-alarm">
          {errorWise}
        </p>
      ) : null}

      {error && pideVerificacion ? (
        <AvisoVerificacion mensaje={error} siguiente="/wallet" />
      ) : error ? (
        <p role="alert" className="text-sm text-alarm">
          <TextoConSoporte texto={error} caso="COBRO" />
        </p>
      ) : null}

      {conDireccion ? (
        <Boton type="submit" variante="secundario" disabled={ocupado || cargando}>
          {ocupado ? t("guardando") : metodoId ? t("reemplazarMetodo") : t("guardarMetodo")}
        </Boton>
      ) : null}
    </form>
  );
}

"use client";

import { TextoConSoporte } from "@/components/soporte";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";

import { useNavegarDuro } from "@/components/enlace";
import { useTextos } from "@/components/textos-provider";
import { Boton } from "@/components/ui/boton";
import { Campo } from "@/components/ui/campo";
import { esPalabraDeBorrar } from "@/lib/baja-palabra";
import { codigoDe, mensajeDe, postJson, postJsonCsrf } from "@/lib/cliente-http";

/** Lo que se pierde, en cifras: la página lo enseña y la ruta lo compara con el saldo de AHORA. */
export interface RenunciaVista {
  monederoCents: number;
  boost: number;
  puntos: number;
}

/**
 * BORRAR LA CUENTA (isla cliente, PBC). Dos caminos, el mismo formulario:
 *  - `clave`: con la sesión y la contraseña → `/api/cuenta/borrar` (mutatingRoute).
 *  - `enlace`: con el token del correo, sin sesión → `/api/auth/baja-confirmar`. El token se gasta en
 *    ese POST, nunca al pintar la página.
 *
 * La casilla de la renuncia solo sale con saldo, y manda las cifras que la persona ha VISTO: si el saldo
 * cambió entre medias, el servidor no borra (SALDO_CAMBIADO) y la página se recarga con las nuevas. Tras
 * borrar, navegación DURA a «cuenta borrada»: la sesión ya no existe y nada del router de cliente debe
 * sobrevivir a eso.
 */
export function FormularioBaja({
  modo,
  renuncia,
  textoRenuncia,
}: {
  modo: { tipo: "clave" } | { tipo: "enlace"; token: string };
  /** `null` = sin saldo: no hay casilla. */
  renuncia: RenunciaVista | null;
  /** La frase de la casilla, con las cifras ya formateadas en el servidor. */
  textoRenuncia: string | null;
}) {
  const t = useTextos("borrarCuenta");
  const navegarDuro = useNavegarDuro();
  const router = useRouter();
  const [palabra, setPalabra] = useState("");
  const [clave, setClave] = useState("");
  const [renuncio, setRenuncio] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState("");
  // QUÉ falla, bajo SU campo (PQA-2, hallazgo 53): antes todo salía en una línea bajo el botón, y una
  // contraseña vacía decía «Datos inválidos.» sin decir cuál.
  const [errorClave, setErrorClave] = useState<string | undefined>(undefined);
  const [errorPalabra, setErrorPalabra] = useState<string | undefined>(undefined);

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError("");
    // Lo que se sabe sin preguntar al servidor, los dos a la vez: el servidor mira primero la
    // contraseña y, con las dos mal, solo contaba esa. La regla de la palabra es la suya (`lib`).
    const faltaClave = modo.tipo === "clave" && clave === "";
    const palabraMal = !esPalabraDeBorrar(palabra);
    setErrorClave(faltaClave ? t("faltaClave") : undefined);
    setErrorPalabra(palabraMal ? t("palabraNoValida") : undefined);
    if (faltaClave || palabraMal) return;
    setEnviando(true);
    const cuerpo = { palabra, renuncia: renuncio ? renuncia : null };
    try {
      const r =
        modo.tipo === "clave"
          ? await postJsonCsrf("/api/cuenta/borrar", { ...cuerpo, password: clave })
          : await postJson("/api/auth/baja-confirmar", { ...cuerpo, token: modo.token });
      if (r.ok) {
        navegarDuro("/cuenta-borrada");
        return;
      }
      const codigo = codigoDe(r.data);
      if (r.status === 429) setError(t("demasiados"));
      else if (r.status === 503) setError(t("ocupado"));
      else if (codigo === "INVALID_CREDENTIALS") setErrorClave(mensajeDe(r.data) || t("reintenta"));
      else if (codigo === "PALABRA_NO_VALIDA") setErrorPalabra(t("palabraNoValida"));
      else setError(mensajeDe(r.data) || t("reintenta"));
      if (codigo === "SALDO_CAMBIADO") {
        // Las cifras nuevas las trae el servidor: la casilla vuelve a estar sin marcar.
        setRenuncio(false);
        router.refresh();
      }
    } catch (err) {
      setError(
        err instanceof Error && err.message === "SIN_SESION"
          ? t("sesionCaducada")
          : t("sinConexion"),
      );
    }
    setEnviando(false);
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {renuncia && textoRenuncia ? (
        <label className="flex cursor-pointer items-start gap-3 rounded-sm border border-line bg-raised/60 p-4 text-sm text-text">
          <input
            type="checkbox"
            checked={renuncio}
            onChange={(e) => setRenuncio(e.target.checked)}
            disabled={enviando}
            className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--df-alarm)]"
          />
          <span>{textoRenuncia}</span>
        </label>
      ) : null}
      {modo.tipo === "clave" ? (
        <Campo
          id="baja-clave"
          label={t("claveEtiqueta")}
          type="password"
          autoComplete="current-password"
          required
          value={clave}
          onChange={(e) => {
            setClave(e.target.value);
            if (errorClave) setErrorClave(undefined);
          }}
          disabled={enviando}
          error={errorClave}
        />
      ) : null}
      <Campo
        id="baja-palabra"
        label={t("palabraEtiqueta", { palabra: t("palabra") })}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        required
        value={palabra}
        onChange={(e) => {
          setPalabra(e.target.value);
          if (errorPalabra) setErrorPalabra(undefined);
        }}
        disabled={enviando}
        error={errorPalabra}
      />
      {error ? (
        <p role="alert" className="text-sm text-alarm">
          <TextoConSoporte texto={error} caso="BORRAR_CUENTA" />
        </p>
      ) : null}
      <Boton type="submit" variante="peligro" disabled={enviando} className="w-full py-3.5">
        {enviando ? t("borrando") : t("boton")}
      </Boton>
    </form>
  );
}

/**
 * PEDIR EL ENLACE (isla cliente): para quien entra con Google (el correo viene fijado de la sesión) y
 * para quien no puede entrar (lo escribe). La respuesta es la misma exista o no la cuenta.
 */
export function PedirEnlaceBaja({ emailFijo }: { emailFijo: string | null }) {
  const t = useTextos("borrarCuenta");
  const tf = useTextos("formAcceso");
  const [email, setEmail] = useState(emailFijo ?? "");
  const [estado, setEstado] = useState<"listo" | "enviando" | "enviado">("listo");
  const [error, setError] = useState("");

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError("");
    setEstado("enviando");
    try {
      const r = await postJson("/api/auth/baja-enlace", { email });
      if (r.ok) {
        setEstado("enviado");
        return;
      }
      setError(r.status === 429 ? t("demasiados") : mensajeDe(r.data) || t("reintenta"));
    } catch {
      setError(t("sinConexion"));
    }
    setEstado("listo");
  }

  if (estado === "enviado") {
    return (
      <p role="status" className="text-sm text-ok">
        {/* Sin correo fijo es la página pública: la respuesta no puede afirmar que la cuenta existe
            (la API ya no lo hacía; esta frase sí, PQA). Con él, es tu cuenta y tu correo. */}
        {emailFijo === null ? t("enlaceEnviadoSiExiste") : t("enlaceEnviado")}
      </p>
    );
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {emailFijo === null ? (
        <Campo
          id="baja-correo"
          label={tf("correo")}
          type="email"
          autoComplete="email"
          placeholder={tf("placeholderCorreo")}
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={estado === "enviando"}
        />
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-alarm">
          <TextoConSoporte texto={error} caso="BORRAR_CUENTA" />
        </p>
      ) : null}
      <Boton
        type="submit"
        variante="secundario"
        disabled={estado === "enviando"}
        className="w-full py-3.5"
      >
        {estado === "enviando" ? t("enviando") : t("enviarEnlace")}
      </Boton>
    </form>
  );
}

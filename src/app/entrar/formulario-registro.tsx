"use client";

import { useSearchParams } from "next/navigation";
import { type FormEvent, useState } from "react";

import { useTextos, useTextosRicos } from "@/components/textos-provider";
import { Boton } from "@/components/ui/boton";
import { Campo } from "@/components/ui/campo";
import { CTA_NEGOCIO, EDAD_MIN_USO, PARAM_REFERIDO } from "@/config/constants";
import { declaraEdadMinima, leerFechaNacimiento } from "@/lib/edad";
import { postJson } from "@/lib/cliente-http";
import { fraseDeError, motivoDeError } from "@/lib/mensajes-error";

/**
 * FORMULARIO de registro (isla cliente). POST /api/auth/register
 * { email, password, birthDate, aceptaTerminos } (JSON). La validación del formulario es solo UX; el
 * SERVIDOR es el gate (edad, consentimiento, unicidad, política de contraseña) — el `required` de la
 * casilla y el `type="date"` no paran a nadie que mande el JSON a mano.
 *
 * LA EDAD ES DECLARADA, NO VERIFICADA, y el copy lo dice así ("confirmo que soy mayor de edad"):
 * aquí nadie enseña un documento. Quien verifica de verdad es Didit, con documento, antes de
 * participar en un reto con premio o de cobrar (`habilitacionIdentidad`): otra puerta y otro momento. La respuesta del endpoint es UNIFORME (sin enumeración): tanto si el correo es nuevo
 * como si ya existía, contesta "te hemos enviado un mensaje" —y es verdad en los dos casos: la
 * verificación o el aviso «ya tienes cuenta»—. Aquí NO se redirige ni se inicia sesión: se pide al
 * usuario que mire su correo. Cada error se MAPEA a copy humano.
 */
type Estado = "idle" | "enviando" | "hecho";

/**
 * Qué decirle a quien acaba de elegir una fecha, o `null` si no hay nada que decir.
 *
 * `null` TAMBIÉN cuando la fecha está a medias o no vale: el `<input type="date">` va emitiendo
 * valores incompletos mientras se teclea, y soltar "revisa tu fecha" en cada pulsación sería ruido.
 * Lo único que se adelanta es lo útil: que esa fecha no llega a la edad mínima.
 */
function avisoDeEdad(valor: string, aviso: string): string | null {
  if (!valor) return null;
  const ahora = new Date();
  const nacimiento = leerFechaNacimiento(valor, ahora);
  if (!nacimiento) return null;
  return declaraEdadMinima(nacimiento, ahora) ? null : aviso;
}

export function FormularioRegistro() {
  // El codigo de invitacion viaja en la URL (`/entrar?ref=…`) y se reenvia tal cual. NO se valida
  // aqui ni se le ensena nada al usuario: si el enlace fuera malo, el alta sigue igual (lo decide el
  // servidor) y avisar de un enlace roto en mitad del registro solo le daria una razon para dudar.
  const refCode = useSearchParams().get(PARAM_REFERIDO);
  const tn = useTextos("negocio");
  const t = useTextos("registro");
  const te = useTextos("errorComun");
  const tr = useTextosRicos("registro");
  const tf = useTextos("formAcceso");
  const ta = useTextos("acceso");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [nacimiento, setNacimiento] = useState("");
  const [aceptaTerminos, setAceptaTerminos] = useState(false);
  const [verVisible, setVerVisible] = useState(false);
  const [estado, setEstado] = useState<Estado>("idle");
  const [error, setError] = useState("");

  const ocupado = estado === "enviando";

  // LA MISMA REGLA QUE EL SERVIDOR, importada, no reescrita: `leerFechaNacimiento` +
  // `declaraEdadMinima` son las que usa `/api/auth/register`. Una comprobación propia aquí sería
  // un segundo juez que puede discrepar — y el que discrepa en silencio es siempre el del cliente.
  // Mientras la fecha está a medias (el `type="date"` va dando valores incompletos) no se dice nada:
  // avisar a cada tecla de que "la fecha no vale" es ruido, no ayuda.
  const avisoEdad = avisoDeEdad(nacimiento, t("edadMinima"));

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError("");
    setEstado("enviando");
    try {
      const r = await postJson("/api/auth/register", {
        email: email.trim(),
        password,
        birthDate: nacimiento,
        aceptaTerminos,
        ...(refCode ? { ref: refCode } : {}),
      });
      if (r.ok) {
        setEstado("hecho"); // respuesta uniforme: revisa tu correo (sin sesión ni redirección)
        return;
      }
      setError(
        fraseDeError(motivoDeError(r.status, r.code), {
          limite: te("limite"),
          ocupado: te("ocupado"),
          validacion: t("errorValidacion", { edad: String(EDAD_MIN_USO) }),
          generico: t("errorConexion"),
        }),
      );
      setEstado("idle");
    } catch {
      setError(t("errorConexion"));
      setEstado("idle");
    }
  }

  // ÉXITO: mensaje uniforme (no revela si el correo ya tenía cuenta) Y CIERTO EN LOS DOS CASOS.
  // Antes decía "te hemos enviado un enlace de verificación" también cuando el correo ya tenía
  // cuenta y no habíamos mandado nada. Ahora siempre sale un mensaje (verificación o «ya tienes
  // cuenta») y la frase dice solo eso. Ver `registro.revisaCorreo`.
  if (estado === "hecho") {
    return (
      <div
        role="status"
        className="rounded-sm border border-line bg-surface/60 p-4 text-sm text-text"
      >
        {t("revisaCorreo")}
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <Campo
        id="registro-email"
        label={tf("correo")}
        type="email"
        autoComplete="email"
        required
        placeholder={tf("placeholderCorreo")}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        disabled={ocupado}
      />

      <Campo
        id="registro-password"
        label={tf("etiquetaClave")}
        type={verVisible ? "text" : "password"}
        autoComplete="new-password"
        required
        minLength={10}
        placeholder={tf("minimo10")}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        disabled={ocupado}
        adorno={
          <button
            type="button"
            onClick={() => setVerVisible((v) => !v)}
            disabled={ocupado}
            aria-label={verVisible ? tf("ocultarContrasena") : tf("mostrarContrasena")}
            className="grid h-8 w-8 place-items-center rounded-xs text-text-dim transition-colors duration-150 ease-mechanical hover:text-text"
          >
            <IconoOjo abierto={verVisible} />
          </button>
        }
      />
      {/* Pista de UX (el SERVIDOR es el gate real): guía sin prometer "segura". */}
      {password.length > 0 && password.length < 10 ? (
        <p className="-mt-3 text-xs text-text-dim">{t("pistaCorta")}</p>
      ) : password.length >= 10 ? (
        <p className="-mt-3 text-xs text-text-dim">{t("pistaLarga")}</p>
      ) : null}

      <Campo
        id="registro-nacimiento"
        label={t("nacimiento")}
        type="date"
        autoComplete="bday"
        required
        value={nacimiento}
        onChange={(e) => setNacimiento(e.target.value)}
        disabled={ocupado}
        aria-describedby={avisoEdad ? "registro-aviso-edad" : undefined}
      />
      {/* AVISO AL ESCRIBIR, no al enviar. Antes la persona rellenaba todo el formulario, pulsaba y
          solo entonces se enteraba. Es SOLO UX: el gate de verdad sigue siendo el servidor, que
          vuelve a juzgar la misma fecha con la MISMA función. Por eso no se deshabilita el botón —
          si esto se equivocara, nadie se quedaría sin poder intentarlo. */}
      {avisoEdad ? (
        <p id="registro-aviso-edad" role="status" className="-mt-3 text-xs text-text-dim">
          {avisoEdad}
        </p>
      ) : null}

      {/* LA CASILLA. Dos cosas en una frase —edad y términos— porque es un solo acto: entrar aquí
          siendo mayor y aceptando las reglas. `required` es UX; quien decide es el servidor, que
          exige `aceptaTerminos: true` y vuelve a juzgar la fecha. */}
      <label className="flex items-start gap-2.5 text-xs text-text-dim">
        <input
          type="checkbox"
          checked={aceptaTerminos}
          onChange={(e) => setAceptaTerminos(e.target.checked)}
          disabled={ocupado}
          required
          className="mt-0.5 h-4 w-4 shrink-0 rounded-xs border-line accent-action"
        />
        <span>
          {/* ┌─ EL ENLACE PARA EL CLIC ANTES DE QUE LLEGUE A LA ETIQUETA ──────────────────────┐
              │ Un enlace DENTRO de un `<label>` hereda su comportamiento: al pulsarlo, el       │
              │ navegador marca o desmarca la casilla ADEMÁS de navegar. En una casilla          │
              │ cualquiera sería una molestia; en una de CONSENTIMIENTO es un fallo: ir a leer   │
              │ la política te cambiaría lo que has consentido, y al volver estaría distinto de  │
              │ como lo dejaste. `stopPropagation` corta el clic antes de que la etiqueta lo vea.│
              └────────────────────────────────────────────────────────────────────────────────┘
              UNA frase con el enlace dentro (P5b2a): al traducir, el enlace va donde caiga. */}
          {tr("consentimiento", {
            enlace: {
              href: "/privacidad",
              onClick: (e) => e.stopPropagation(),
              className: "underline underline-offset-2 hover:text-text",
            },
          })}
        </span>
      </label>

      {error ? (
        <p role="alert" className="text-sm text-alarm">
          {error}
        </p>
      ) : null}

      {/* ÚNICA acción principal de la vista de registro: plano + realce --df-cta-lift. */}
      <Boton
        type="submit"
        variante="principal"
        disabled={ocupado}
        className="w-full py-3.5 shadow-[var(--df-cta-lift)]"
      >
        {ocupado ? t("creando") : ta("crearCuenta")}
      </Boton>

      {/* La edad ya la dice la casilla de arriba; repetir "debes tener 18" aquí sería decirlo dos
          veces. Y el número NO se escribe en el copy: viviría separado de `EDAD_MIN_USO`. */}
      <p className="text-xs text-text-dim">{t("teEnviaremos")}</p>

      {/* LA OTRA PUERTA, A LA ALTURA DEL REGISTRO y como botón, no como letra pequeña al pie. Esta
          cuenta es de PARTICIPANTE y no se puede convertir después (una cuenta de empresa no
          participa), así que el desvío tiene que estar ANTES de crearla y tiene que verse. Es
          secundario: la acción principal de esta vista sigue siendo «Crear cuenta». */}
      <Boton variante="secundario" href={CTA_NEGOCIO.href} className="w-full">
        {tn("cta")}
      </Boton>
    </form>
  );
}

/** Icono ojo abierto / tachado (mostrar u ocultar la contraseña). SVG inline, trazo de marca. */
function IconoOjo({ abierto }: { abierto: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-5 w-5"
      aria-hidden
    >
      {abierto ? (
        <>
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
          <circle cx="12" cy="12" r="3" />
        </>
      ) : (
        <>
          <path d="M3 3l18 18" />
          <path d="M10.6 6.1A9.6 9.6 0 0 1 12 6c6.5 0 10 6 10 6a15.7 15.7 0 0 1-3.3 3.9M6 6.3A15.8 15.8 0 0 0 2 12s3.5 7 10 7a9.4 9.4 0 0 0 4-.9" />
        </>
      )}
    </svg>
  );
}

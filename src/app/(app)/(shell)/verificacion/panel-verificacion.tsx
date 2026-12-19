"use client";

import { TextoConSoporte } from "@/components/soporte";
import { useTextos } from "@/components/textos-provider";
import { Boton } from "@/components/ui/boton";
import { EmpezarVerificacion } from "@/components/verificacion/empezar-verificacion";
import {
  destinoAlContinuar,
  type FrasesIdentidadApi,
  type VistaVerificacion,
  type VistaVuelta,
} from "@/lib/verificacion-vista";

/** Lo que puede enseñar el panel: los estados de /verificacion, los de la vuelta y sus dos finales. */
export type VistaPanel = VistaVerificacion | VistaVuelta | "teAvisamos" | "otroDispositivo";

/**
 * EL ESTADO DE LA VERIFICACIÓN Y SU ÚNICA ACCIÓN (PV3), para /verificacion y para su vuelta: los dos
 * cuentan lo mismo de lo mismo porque lo pinta este componente, a partir de la vista que decide
 * `lib/verificacion-vista`. Una acción como mucho, y es la de `--df-action`: empezar (o volver a
 * intentarlo) o continuar. Sin acción donde no hay nada que hacer (en revisión, sin intentos, menor).
 *
 * Las frases que ya dice la API llegan resueltas por prop (`frases`); las de la pantalla, de su espacio.
 */
export function PanelVerificacion({
  vista,
  intentosRestantes,
  siguiente,
  frases,
}: {
  vista: VistaPanel;
  intentosRestantes: number;
  siguiente: string | null;
  frases: FrasesIdentidadApi;
}) {
  const t = useTextos("verificacion");
  const intentos = (
    <p className="text-sm text-text-dim">{t("intentosQuedan", { n: intentosRestantes })}</p>
  );
  const empezar = <EmpezarVerificacion siguiente={siguiente} textoSinConexion={frases.noAbre} />;
  const reintentar = (
    <EmpezarVerificacion siguiente={siguiente} textoSinConexion={frases.noAbre} reintentar />
  );
  const continuar = (
    <Boton
      href={destinoAlContinuar(siguiente)}
      variante="principal"
      className="w-full py-3.5 sm:w-auto sm:px-8"
    >
      {t("continuar")}
    </Boton>
  );

  return (
    <div data-vista={vista} aria-live="polite" className="space-y-4">
      {(() => {
        switch (vista) {
          case "previa":
            return (
              <>
                {intentos}
                {empezar}
              </>
            );
          case "enCurso":
            // PQA-2 (hallazgo 27): una sesión a medias. Lo dice, cuenta los intentos CON esta (aún no
            // ha gastado ninguno: si la termina, sí) y el botón la continúa en vez de «empezar».
            return (
              <>
                <Titular>{t("enCurso")}</Titular>
                <p className="text-sm text-text-dim">{t("enCursoTexto")}</p>
                <p className="text-sm text-text-dim">
                  {t("intentosContandoEsta", { n: intentosRestantes })}
                </p>
                <EmpezarVerificacion
                  siguiente={siguiente}
                  textoSinConexion={frases.noAbre}
                  continuar
                />
              </>
            );
          case "yaVerificado":
            return (
              <>
                <Titular>{frases.yaVerificado}</Titular>
                {continuar}
              </>
            );
          case "listo":
            return (
              <>
                <Titular>{t("listo")}</Titular>
                {continuar}
              </>
            );
          case "rechazada":
            return (
              <>
                <Titular>{t("rechazada")}</Titular>
                <p className="text-sm text-text-dim">{t("consejos")}</p>
                {intentos}
                {reintentar}
              </>
            );
          case "noTerminaste":
            return (
              <>
                <Titular>{t("noTerminaste")}</Titular>
                {empezar}
              </>
            );
          case "sinIntentos":
            return (
              <Titular>
                <TextoConSoporte texto={frases.limite} caso="IDENTIDAD" />
              </Titular>
            );
          case "enRevision":
            return <Titular>{t("enRevision")}</Titular>;
          case "menor":
            return (
              <Titular>
                <TextoConSoporte texto={frases.menor} caso="IDENTIDAD" />
              </Titular>
            );
          case "duplicada":
            // PDC: el documento ya está en otra cuenta viva. Con intentos, se puede volver a probar
            // (si aquella cuenta se borró, la huella está libre y esta se habilita).
            return (
              <>
                <Titular>
                  <TextoConSoporte texto={frases.duplicada} caso="IDENTIDAD" />
                </Titular>
                {intentosRestantes > 0 ? (
                  <>
                    {intentos}
                    {reintentar}
                  </>
                ) : null}
              </>
            );
          case "noDisponible":
            return <Titular>{frases.noDisponible}</Titular>;
          case "comprobando":
            return (
              <div className="flex items-center gap-3">
                <Girando />
                <Titular>{t("comprobando")}</Titular>
              </div>
            );
          case "teAvisamos":
            // Una salida para no quedarse esperando: SECUNDARIA (no hay acción que hacer aquí, y el
            // verde es de la acción), al `siguiente` si es seguro o al inicio.
            return (
              <>
                <Titular>{t("teAvisamos")}</Titular>
                <Boton
                  href={destinoAlContinuar(siguiente)}
                  variante="secundario"
                  className="w-full py-3 sm:w-auto sm:px-6"
                >
                  {t("continuar")}
                </Boton>
              </>
            );
          case "otroDispositivo":
            return <Titular>{t("vueltaOtroDispositivo")}</Titular>;
        }
      })()}
    </div>
  );
}

/** La frase del estado: la que se lee primero. Neutra: el color de la pantalla es solo el del botón. */
function Titular({ children }: { children: React.ReactNode }) {
  return <p className="text-base leading-snug font-semibold text-text sm:text-lg">{children}</p>;
}

/** Un indicador de espera que respeta `prefers-reduced-motion` (con movimiento reducido, quieto). */
function Girando() {
  return (
    <span
      aria-hidden
      className="inline-block h-5 w-5 shrink-0 rounded-full border-2 border-line border-t-text-dim motion-safe:animate-spin"
    />
  );
}

import { TextoConSoporte } from "@/components/soporte";
import { Boton } from "@/components/ui/boton";
import { enlaceVerificacion, type EntradaIdentidad } from "@/lib/verificacion-vista";

/**
 * «VERIFICACIÓN DE IDENTIDAD» EN EDITAR PERFIL (PV3b): el sitio FIJO donde la persona ve si está
 * verificada y se verifica cuando quiera, sin esperar a que se lo pida un reto o el monedero.
 *
 * Pinta lo que dice `entradaIdentidad` y nada más: con `NADA` (puerta apagada, o Didit sin configurar)
 * no hay apartado. El detalle —rechazada, en revisión, intentos— vive en /verificacion: aquí no se
 * repite, porque dos pantallas contando lo mismo acaban contándolo distinto.
 *
 * SIN VERDE: «Verificada» va con un check del color del texto, no con `--df-action` (que es la ACCIÓN
 * principal), y el botón es secundario porque la acción principal de esta pantalla es «Guardar».
 *
 * Los textos llegan por prop, ya resueltos en el idioma de la página: este componente no lee ningún
 * diccionario.
 */
export function EstadoIdentidad({
  entrada,
  siguiente,
  textos,
}: {
  entrada: EntradaIdentidad;
  siguiente: string;
  textos: {
    seccion: string;
    verificada: string;
    sinVerificar: string;
    boton: string;
    /** `api.identidadNoHabilitada`: el bloqueo definitivo, sin botón. */
    menor: string;
    /** `api.documentoEnOtraCuenta` (PDC): el documento ya está en otra cuenta viva. */
    duplicada: string;
  };
}) {
  if (entrada === "NADA") return null;
  return (
    <section
      data-estado-identidad={entrada}
      aria-labelledby="estado-identidad"
      className="rounded-sm border border-line bg-surface/60 p-5"
    >
      <h2
        id="estado-identidad"
        className="text-sm font-semibold tracking-widest text-text-dim uppercase"
      >
        {textos.seccion}
      </h2>
      {entrada === "VERIFICADA" ? (
        <p className="mt-2 flex items-center gap-2 text-sm font-medium text-text">
          <svg
            viewBox="0 0 20 20"
            width={18}
            height={18}
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="shrink-0"
          >
            <circle cx="10" cy="10" r="8" />
            <path d="m6.5 10.2 2.4 2.4 4.6-4.9" />
          </svg>
          {textos.verificada}
        </p>
      ) : entrada === "MENOR" ? (
        <p className="mt-2 text-sm text-text">
          <TextoConSoporte texto={textos.menor} caso="IDENTIDAD" />
        </p>
      ) : entrada === "DUPLICADA" ? (
        <p className="mt-2 text-sm text-text">
          <TextoConSoporte texto={textos.duplicada} caso="IDENTIDAD" />
        </p>
      ) : (
        <>
          <p className="mt-2 text-sm text-text">{textos.sinVerificar}</p>
          <Boton
            href={enlaceVerificacion(siguiente)}
            variante="secundario"
            className="mt-4 w-full py-3 sm:w-auto sm:px-6"
          >
            {textos.boton}
          </Boton>
        </>
      )}
    </section>
  );
}

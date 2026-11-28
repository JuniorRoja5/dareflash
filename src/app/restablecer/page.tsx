import { PieIdioma } from "@/components/pie-idioma";
import { TextosProvider } from "@/components/textos-provider";
import { textos, textosClienteDeLaPeticion } from "@/textos/servidor";

import { FormularioRestablecer } from "./formulario-restablecer";

export async function generateMetadata() {
  return { title: (await textos("titulos"))("restablecer") };
}

const estiloDisplay = {
  fontFamily: "var(--font-display)",
  fontVariationSettings: '"wght" 780, "wdth" 118',
} as const;

/**
 * RESTABLECER (/restablecer?token=...) — ruta SUELTA, fuera del grupo (app), sin nav (como /entrar,
 * /verify y /unlock). Destino del enlace del correo de recuperación: el usuario elige aquí su
 * contraseña nueva.
 *
 * ANTI-PREFETCH: el GET solo MUESTRA la página (no consume el token); el botón hace POST a
 * /api/auth/reset-password y ahí se consume (un solo uso). Los escáneres de correo hacen prefetch
 * del enlace y, sin esto, quemarían el token antes del clic (misma lección que /verify y /unlock).
 *
 * Marca (brief v2): fondo void con glow de acción ambiental y tarjeta glass. UNA sola acción principal.
 */
export default async function RestablecerPage() {
  const [t, textosForm] = await Promise.all([
    textos("restablecer"),
    textosClienteDeLaPeticion(["formAcceso", "restablecer"] as const),
  ]);
  return (
    <main className="relative grid min-h-svh place-items-center overflow-hidden bg-void px-4 py-10">
      {/* Glow ambiental de marca (muy tenue) detrás de la tarjeta. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{ background: "var(--df-glow-accion)" }}
      />
      <div className="df-rise relative w-full max-w-md rounded-lg border border-line bg-surface p-8 shadow-[var(--df-shadow-lg)] sm:p-10">
        <h1 className="mb-1.5 text-3xl text-text" style={estiloDisplay}>
          {t("titulo")}
        </h1>
        <TextosProvider textos={textosForm}>
          <FormularioRestablecer />
        </TextosProvider>
      </div>
      {/* El idioma (P5c1): en el pie, porque aquí no hay barra ni menú. Con un solo idioma, nada. */}
      <PieIdioma className="absolute inset-x-0 bottom-0" />
    </main>
  );
}

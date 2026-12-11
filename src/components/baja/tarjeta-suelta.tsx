import type { ReactNode } from "react";

import { PieIdioma } from "@/components/pie-idioma";

const estiloDisplay = {
  fontFamily: "var(--font-display)",
  fontVariationSettings: '"wght" 780, "wdth" 118',
} as const;

/**
 * El marco de las páginas SUELTAS del borrado (sin barra ni menú, como /restablecer): a ellas se llega
 * desde un correo o justo después de borrar, sin sesión. Fondo void con el glow de acción y una tarjeta.
 */
export function TarjetaSuelta({
  titulo,
  ancha = false,
  children,
}: {
  titulo: string;
  ancha?: boolean;
  children: ReactNode;
}) {
  return (
    <main className="relative grid min-h-svh place-items-center overflow-hidden bg-void px-4 py-10">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{ background: "var(--df-glow-accion)" }}
      />
      <div
        className={`df-rise relative w-full rounded-lg border border-line bg-surface p-6 shadow-[var(--df-shadow-lg)] sm:p-10 ${ancha ? "max-w-3xl" : "max-w-md"}`}
      >
        <h1 className="mb-3 text-3xl text-text" style={estiloDisplay}>
          {titulo}
        </h1>
        {children}
      </div>
      <PieIdioma className="absolute inset-x-0 bottom-0" />
    </main>
  );
}

"use client";

import { Boton } from "@/components/ui/boton";

/**
 * Si la lista de verificaciones falla al cargar: qué ha pasado y reintentar, sin el mensaje interno.
 * Va dentro del layout del panel, así que la barra sigue ahí para irse a otra sección.
 */
export default function ErrorVerificaciones({
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <div role="alert" className="max-w-prose rounded-sm border border-line bg-surface/60 p-5">
      <h1 className="text-base font-semibold text-text">No se ha podido cargar la lista</h1>
      <p className="mt-2 text-sm text-text-dim">
        Ha fallado la consulta de las verificaciones. No se ha cambiado nada: vuelve a intentarlo.
      </p>
      <Boton variante="secundario" className="mt-4" onClick={() => retry()}>
        Reintentar
      </Boton>
    </div>
  );
}

"use client";

import { createContext, useContext } from "react";

import type { Idioma, ZonaHoraria } from "@/lib/formato";
import { IDIOMA_RAIZ, type IdiomaDeTextos } from "@/lib/idioma-ruta";

/**
 * EL IDIOMA Y LA ZONA PARA LOS COMPONENTES DE CLIENTE (Fase 11 · P1).
 *
 * Los resuelve el servidor (cookie, ver `lib/zona-espectador`) y los baja el layout raíz: así el
 * cliente formatea con la MISMA zona que el servidor, y el HTML hidrata igual a los dos lados. La zona
 * puede ser `null` (aún no la sabemos): cada componente decide qué hacer, normalmente quitar la hora.
 */
const Contexto = createContext<{
  idioma: Idioma;
  zona: ZonaHoraria | null;
  idiomaTextos: IdiomaDeTextos;
  idiomasServidos: readonly Idioma[];
} | null>(null);

export function FormatoProvider({
  idioma,
  zona,
  idiomaTextos = idioma,
  idiomasServidos = [IDIOMA_RAIZ],
  children,
}: {
  idioma: Idioma;
  zona: ZonaHoraria | null;
  /** El de los TEXTOS y los enlaces (Fase 11 · P5b1): el mismo, o el pseudo-idioma `xx` en desarrollo. */
  idiomaTextos?: IdiomaDeTextos;
  /**
   * Los idiomas que se pueden ELEGIR (P5c1): los servidos en esta petición (`idiomasServidosAhora`). Con
   * uno solo —producción hoy— el selector no se pinta. Por defecto, solo el de la raíz.
   */
  idiomasServidos?: readonly Idioma[];
  children: React.ReactNode;
}) {
  return (
    <Contexto.Provider value={{ idioma, zona, idiomaTextos, idiomasServidos }}>
      {children}
    </Contexto.Provider>
  );
}

/** Los idiomas que se pueden elegir. Fuera del proveedor, solo el de la raíz (= no hay selector). */
export function useIdiomasServidos(): readonly Idioma[] {
  return useContext(Contexto)?.idiomasServidos ?? [IDIOMA_RAIZ];
}

/**
 * EL IDIOMA DE LA PÁGINA, para los ENLACES (`Enlace`, `useNavegar`; Fase 11 · P5a). A diferencia de
 * `useFormato`, fuera del proveedor NO lanza: devuelve el de la raíz. En la app el proveedor está
 * siempre (lo pone el layout raíz y `formato-unico` lo fija); el respaldo es para los tests que
 * renderizan un componente suelto, donde un enlace sin idioma es un enlace en castellano.
 */
export function useIdiomaDeLaPagina(): IdiomaDeTextos {
  return useContext(Contexto)?.idiomaTextos ?? IDIOMA_RAIZ;
}

/** El idioma y la zona de quien mira. Fuera del proveedor LANZA: un componente sin ellos es un fallo. */
export function useFormato(): {
  idioma: Idioma;
  zona: ZonaHoraria | null;
  idiomaTextos: IdiomaDeTextos;
  idiomasServidos: readonly Idioma[];
} {
  const v = useContext(Contexto);
  if (!v) throw new Error("useFormato fuera de FormatoProvider");
  return v;
}

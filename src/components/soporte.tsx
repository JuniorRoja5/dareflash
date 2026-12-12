"use client";

import { createContext, Fragment, useContext } from "react";

import { mailtoSoporte, trozosConSoporte, type CasoSoporte } from "@/lib/soporte";

/**
 * EL CORREO DE SOPORTE EN PANTALLA (PBC). Ver `lib/soporte`: el porqué, el hueco `{soporte}` y el censo.
 *
 * La dirección y los asuntos (ya en el idioma de la página) los baja el LAYOUT RAÍZ, leídos en el servidor
 * por petición: no hay variable pública de Next. Así cualquier pantalla —también un `error.tsx` o un
 * componente de cliente que pinta el error de la API— tiene a mano la misma dirección que el servidor.
 */
export type DatosSoporte = { email: string; asuntos: Readonly<Record<CasoSoporte, string>> };

const Contexto = createContext<DatosSoporte | null>(null);

export function SoporteProvider({
  datos,
  children,
}: {
  datos: DatosSoporte;
  children: React.ReactNode;
}) {
  return <Contexto.Provider value={datos}>{children}</Contexto.Provider>;
}

/**
 * Sin proveedor, falla EN ALTO: una frase que pide escribir sin dirección es justo lo que esto cierra,
 * y un respaldo silencioso lo devolvería sin que nada se pusiera rojo.
 */
export function useSoporte(): DatosSoporte {
  const datos = useContext(Contexto);
  if (!datos) throw new Error("TextoConSoporte/EnlaceSoporte sin SoporteProvider por encima.");
  return datos;
}

/**
 * LA DIRECCIÓN, como `mailto:` con el asunto del caso. Se lee entera (es lo que la persona copia si no
 * tiene un programa de correo), y se parte donde haga falta: en 320 px una dirección larga no desborda.
 */
export function EnlaceSoporte({ caso, className = "" }: { caso: CasoSoporte; className?: string }) {
  const { email, asuntos } = useSoporte();
  return (
    <a
      href={mailtoSoporte(email, asuntos[caso])}
      className={`rounded-xs font-medium text-text underline underline-offset-2 [overflow-wrap:anywhere] hover:text-action focus-visible:text-action${className ? ` ${className}` : ""}`}
    >
      {email}
    </a>
  );
}

/**
 * UNA FRASE QUE PIDE ESCRIBIR, con la dirección como enlace donde va: el hueco `{soporte}` del
 * diccionario, o la dirección que ya trae una respuesta de la API (que la rellena en el servidor). Una
 * frase sin ninguna de las dos sale tal cual: se puede pasar cualquier mensaje de error.
 */
export function TextoConSoporte({ texto, caso }: { texto: string; caso: CasoSoporte }) {
  const { email } = useSoporte();
  return (
    <>
      {trozosConSoporte(texto, email).map((trozo, i) =>
        typeof trozo === "string" ? (
          <Fragment key={i}>{trozo}</Fragment>
        ) : (
          <EnlaceSoporte key={i} caso={caso} />
        ),
      )}
    </>
  );
}

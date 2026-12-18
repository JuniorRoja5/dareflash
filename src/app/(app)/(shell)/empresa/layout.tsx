import type { ReactNode } from "react";

import { TextosProvider } from "@/components/textos-provider";
import { textosClienteDeLaPeticion } from "@/textos/servidor";

import { CuentaDeParticipante } from "./cuenta-de-participante";
import { NavPortal } from "./nav-portal";
import { protegerPortal } from "./portal-guard";

/**
 * LAYOUT DEL PORTAL DE EMPRESA. Dos trabajos, los dos de "edificio":
 *
 *  1. EL GUARD. Puesto aquí cubre /empresa y todo lo que cuelgue de él, sin que cada página nueva
 *     tenga que acordarse. Es el mismo reparto que el panel: el layout dice quién entra. Y es un guard
 *     de VISTA: la barrera de verdad la pone el servidor en cada endpoint.
 *  2. EL MARCO: la navegación del portal (`NavPortal`, de `SECCIONES_PORTAL`) y el ancho. Las páginas
 *     pintan solo su contenido; así una sección nueva entra con el mismo ancho y la misma navegación
 *     que las demás, sin copiar el contenedor.
 *
 * EN ESCRITORIO, NAVEGACIÓN LATERAL Y EL RESTO DEL ANCHO PARA EL CONTENIDO (fase9-diseno): antes era
 * una columna de 768 px con pestañas encima, perdida en una pantalla de 1440. En móvil, las pestañas
 * de siempre, arriba y desplazables.
 */
export default async function LayoutPortal({ children }: { children: ReactNode }) {
  await protegerPortal();
  // UNA CUENTA DE PARTICIPANTE no tiene portal (PQA-2): se le dice qué es y cómo se registra una
  // empresa, en TODO el subárbol y antes de mirar el correo (sin esto, /empresa la mandaba al alta sin
  // explicar nada, y /empresa/retos le pedía confirmar el correo de un portal que no es suyo).
  // `esCuentaEmpresa` es la caché de «tiene fila en Empresa» (migración `portal_empresa`), leída en la
  // misma consulta de la sesión: no cuesta una consulta más.
  const { getCurrentUser } = await import("@/server/auth/current-user");
  const sesion = await getCurrentUser();
  if (sesion && !sesion.esCuentaEmpresa) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-8 lg:px-8 lg:py-12">
        <CuentaDeParticipante />
      </div>
    );
  }
  // La navegación es una isla cliente: recibe SOLO su espacio (P5b2b). Las páginas ponen los suyos.
  const textosNav = await textosClienteDeLaPeticion(["portal"] as const);
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:items-start lg:gap-10 lg:px-8 lg:py-12">
      <TextosProvider textos={textosNav}>
        <NavPortal />
      </TextosProvider>
      <div className="mt-6 min-w-0 lg:mt-0">{children}</div>
    </div>
  );
}

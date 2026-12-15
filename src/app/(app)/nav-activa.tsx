"use client";

import { destinoActivo } from "@/components/ui/logic";
import { useRutaSinIdioma } from "@/components/enlace";
import { NavegacionInferior, NavegacionLateral } from "@/components/ui/navegacion";

import { useNoLeidas } from "./avisos-contexto";

/**
 * Islas cliente minimas del armazon: leen la ruta sin idioma (`useRutaSinIdioma`), calculan el destino activo con
 * la funcion PURA `destinoActivo`, y se lo pasan a la nav (que sigue presentacional y pura). Asi el
 * unico "use client" del armazon queda aislado aqui; el layout y las primitivas no se ensucian. El ROL
 * (que decide el [+] de la barra inferior) lo resuelve el layout en el servidor y llega por prop; las
 * no-leidas (el numero del icono de Perfil) salen del contador COMPARTIDO de avisos, el mismo que la
 * campana de escritorio, y se refrescan solas.
 */

export function NavInferiorActiva({
  rol,
  esCuentaEmpresa,
}: {
  rol: string | null;
  esCuentaEmpresa: boolean;
}) {
  const ruta = useRutaSinIdioma();
  const activo = destinoActivo(ruta) ?? undefined;
  const { noLeidas } = useNoLeidas();
  return (
    <NavegacionInferior
      activo={activo}
      rutaActual={ruta}
      rol={rol}
      noLeidas={noLeidas}
      esCuentaEmpresa={esCuentaEmpresa}
    />
  );
}

export function NavLateralActiva({ esCuentaEmpresa }: { esCuentaEmpresa: boolean }) {
  const activo = destinoActivo(useRutaSinIdioma()) ?? undefined;
  return <NavegacionLateral activo={activo} esCuentaEmpresa={esCuentaEmpresa} />;
}

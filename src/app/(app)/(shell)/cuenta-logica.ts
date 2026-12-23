/**
 * Lógica PURA del menú de cuenta (P5). Decide QUÉ opciones muestra el desplegable según haya sesión o
 * no, y de qué TIPO de cuenta: aislada del componente para atarla con dientes (invertir el criterio
 * —ofrecer "Cerrar sesión" a un invitado, o "Entrar" a quien ya tiene sesión— cae en rojo). El
 * componente solo mapea esta lista.
 */
import { puedeEntrarAlPanel } from "@/lib/permisos";

/**
 * Una entrada del menú. `logout` es una ACCIÓN (sin href); el resto son navegación. Sin texto: lo pone el
 * menú desde los textos (`cuenta.opcion_<id>`, Fase 11 · P5b1); aquí solo se decide QUÉ sale.
 */
export type ItemCuenta = {
  id: "perfil" | "editar" | "empresa" | "cuenta" | "panel" | "logout" | "entrar";
  href?: string;
};

/**
 * Con sesión -> ver perfil + cerrar sesión; invitado -> entrar. "Cerrar sesión" SOLO aparece con
 * sesión (requisito de P5: la acción de logout no se ofrece a quien no la tiene).
 *
 * UNA CUENTA DE EMPRESA NO TIENE PERFIL (Fase 9, P2): "Ver mi perfil" la llevaba a una página de
 * participante —vídeos, puntos, nivel— que no es la suya. Ve su portal y su cuenta.
 *
 * EDITAR PERFIL Y CUENTA (PQA-2): el participante no tenía entrada a `/perfil/editar` —nombre, foto,
 * correo, contraseña y borrar la cuenta— desde el menú; había que adivinar que estaba dentro del perfil.
 *
 * EL PANEL (PNV): a quien entra al panel (`puedeEntrarAlPanel`, el mismo rol mínimo que exige
 * `protegerPanel`; la lista NO se escribe aquí) se le ofrece «Panel de administración», justo antes de
 * cerrar sesión. Es solo un enlace: la protección sigue siendo la del layout del panel. Una cuenta de
 * EMPRESA no lo ve: su menú es el de su portal.
 */
export function itemsMenuCuenta(
  haySesion: boolean,
  esCuentaEmpresa = false,
  rol: string | null = null,
): ItemCuenta[] {
  if (haySesion && esCuentaEmpresa) {
    return [
      { id: "empresa", href: "/empresa" },
      { id: "cuenta", href: "/empresa/cuenta" },
      { id: "logout" },
    ];
  }
  if (haySesion) {
    return [
      { id: "perfil", href: "/perfil" },
      { id: "editar", href: "/perfil/editar" },
      ...(puedeEntrarAlPanel(rol) ? [{ id: "panel", href: "/panel" } as const] : []),
      { id: "logout" },
    ];
  }
  return [{ id: "entrar", href: "/entrar" }];
}

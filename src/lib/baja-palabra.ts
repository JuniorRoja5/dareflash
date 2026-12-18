import { PALABRAS_BORRAR_CUENTA } from "@/config/constants";

/**
 * ¿Escribió la palabra de borrar la cuenta? Sin distinguir mayúsculas ni los espacios de los lados.
 *
 * Pura y sin servidor (PQA-2, punto 7): la usan el servicio de baja (la barrera) y el formulario, que
 * así dice bajo el campo de la palabra que no vale ANTES de enviar, aunque la contraseña también falle
 * (el servidor mira primero la contraseña y solo contaba ese fallo).
 */
export function esPalabraDeBorrar(texto: string): boolean {
  const t = texto.trim().toLocaleUpperCase("de");
  return (PALABRAS_BORRAR_CUENTA as readonly string[]).includes(t);
}

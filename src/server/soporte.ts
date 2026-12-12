/**
 * EL CORREO DE SOPORTE, DEL LADO DEL SERVIDOR (PBC). La dirección sale de `env.SOPORTE_EMAIL` POR
 * PETICIÓN, nunca en ámbito de módulo (el build no tiene variables) y nunca como `NEXT_PUBLIC_*`. Al
 * navegador llega como dato del HTML (el proveedor del layout raíz), no horneada en el bundle.
 *
 * `env` se carga con `import()` DENTRO de cada función, como las rutas cargan Prisma: este módulo lo
 * importan `textosApi`, el envío de correos y la lista de avisos, y un import estático arrastraría la
 * configuración a todo lo que los importe (y se adelantaría a los dobles de `env` de los tests).
 */
import "server-only";

import { HUECO_SOPORTE, rellenarSoporte } from "@/lib/soporte";

/** La dirección de soporte. */
export async function correoSoporte(): Promise<string> {
  const { env } = await import("@/config/env");
  return env.SOPORTE_EMAIL;
}

/**
 * La función que pone la dirección EN TEXTO en una frase con el hueco `{soporte}`: para lo que sale de la
 * pantalla (la API, un correo, un aviso). Se prepara una vez (asíncrona) y se aplica en síncrono; solo
 * lee la configuración si una frase lleva el hueco. Una frase sin él sale igual.
 */
export async function rellenadorDeSoporte(): Promise<(texto: string) => string> {
  const { env } = await import("@/config/env");
  return (texto) =>
    texto.includes(HUECO_SOPORTE) ? rellenarSoporte(texto, env.SOPORTE_EMAIL) : texto;
}

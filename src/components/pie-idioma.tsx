import { cookies } from "next/headers";

import { SESSION_COOKIE } from "@/config/constants";
import { idiomasServidosAhora } from "@/server/idiomas-servidos";
import { textosClienteDeLaPeticion } from "@/textos/servidor";

import { SelectorIdiomaPie } from "./selector-idioma";
import { TextosProvider } from "./textos-provider";

/**
 * EL SELECTOR DE IDIOMA EN EL PIE (Fase 11 · P5c1), para las pantallas SIN barra ni menú: entrar (y el
 * registro, que vive en la misma tarjeta), recuperar, restablecer, verify y unlock. Trae su propio
 * espacio de textos (estas pantallas no tienen el del armazón).
 *
 * CON UN SOLO IDIOMA SERVIDO (producción hoy) SALE ANTES DE TOCAR NADA: ni lee cookies ni manda textos,
 * y la pantalla queda exactamente como estaba. Con más, `conSesion` = hay cookie de sesión (sin consultar
 * nada: la ruta de preferencia comprueba si vale).
 */
export async function PieIdioma({ className }: { className?: string }) {
  if ((await idiomasServidosAhora()).length < 2) return null;
  const [jarra, textosPie] = await Promise.all([
    cookies(),
    textosClienteDeLaPeticion(["idioma"] as const),
  ]);
  const conSesion = Boolean(jarra.get(SESSION_COOKIE)?.value);
  return (
    <TextosProvider textos={textosPie}>
      <SelectorIdiomaPie conSesion={conSesion} className={className} />
    </TextosProvider>
  );
}

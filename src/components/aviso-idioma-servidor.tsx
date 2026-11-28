import { hayQueAvisar } from "@/lib/idioma-preferencia";
import { idiomaDeTextosDeLaPeticion } from "@/server/formato-peticion";
import { preferenciaDeLaPeticion } from "@/server/preferencia-idioma";
import { textosEnIdioma } from "@/textos/servidor";

import { AvisoIdioma } from "./aviso-idioma";

/**
 * EL AVISO DE IDIOMA, resuelto en el SERVIDOR (Fase 11 · P5c1). Decide si toca (la URL y la preferencia
 * no coinciden: `hayQueAvisar`) y escribe sus frases en el idioma PREFERIDO, no en el de la página:
 * quien prefiere inglés lee «This page is in Spanish…». Sin preferencia, o con la misma, no pinta nada.
 *
 * NI UNA CONSULTA MÁS: la preferencia sale del `SessionUser` memoizado o de la cookie
 * (`preferenciaDeLaPeticion`). Lo monta el armazón `(app)`, que ya lee la sesión.
 */
export async function AvisoIdiomaServidor() {
  const [pagina, preferido] = await Promise.all([
    idiomaDeTextosDeLaPeticion(),
    preferenciaDeLaPeticion(),
  ]);
  if (!hayQueAvisar(pagina, preferido) || preferido === null || pagina === "xx") return null;
  const t = textosEnIdioma("idioma", preferido);
  const nombre = (i: typeof preferido) => t(`nombre_${i}`);
  return (
    <AvisoIdioma
      destino={preferido}
      texto={t("avisoTexto", { pagina: nombre(pagina) })}
      cambiar={t("avisoCambiar", { preferido: nombre(preferido) })}
      cerrar={t("avisoCerrar")}
    />
  );
}

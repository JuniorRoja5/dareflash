/**
 * EL HTML DE UNA PÁGINA DEL PANEL, pintada en Node como la sirve la app (PQA-1): con el formato del
 * layout raíz y los textos del layout del panel alrededor. Para los tests que miran el MARCADO de verdad
 * (p. ej., que ningún IBAN completo llegue al HTML) sin montar jsdom.
 *
 * Recibe el árbol YA resuelto (`resolverServidor`): los componentes de cliente se pintan aquí, con sus
 * hooks, igual que en el primer render del servidor.
 */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { FormatoProvider } from "@/components/formato-provider";
import { TextosProvider } from "@/components/textos-provider";
import { ESPACIOS_PANEL } from "@/textos/espacios";
import { textosParaCliente } from "@/textos/servidor";

export function htmlDelPanel(arbol: ReactNode): string {
  return renderToStaticMarkup(
    <FormatoProvider idioma="es" zona={null}>
      <TextosProvider textos={textosParaCliente("es", ESPACIOS_PANEL)}>{arbol}</TextosProvider>
    </FormatoProvider>,
  );
}

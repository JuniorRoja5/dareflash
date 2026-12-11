import { PedirEnlaceBaja } from "@/components/baja/formulario-baja";
import { TarjetaSuelta } from "@/components/baja/tarjeta-suelta";
import { TextosProvider } from "@/components/textos-provider";
import { textos, textosClienteDeLaPeticion } from "@/textos/servidor";

export async function generateMetadata() {
  return { title: (await textos("borrarCuenta"))("pedirTitulo") };
}

/**
 * PEDIR EL ENLACE PARA BORRAR LA CUENTA (PBC), sin sesión: para quien no puede entrar (una cuenta
 * suspendida) o ha perdido el acceso. Respuesta igual exista o no la cuenta (ver la ruta).
 */
export default async function PedirBorrarCuentaPage() {
  const t = await textos("borrarCuenta");
  return (
    <TarjetaSuelta titulo={t("pedirTitulo")}>
      <p className="mb-6 text-sm text-text-dim">{t("pedirTexto")}</p>
      <TextosProvider
        textos={await textosClienteDeLaPeticion(["borrarCuenta", "formAcceso"] as const)}
      >
        <PedirEnlaceBaja emailFijo={null} />
      </TextosProvider>
    </TarjetaSuelta>
  );
}

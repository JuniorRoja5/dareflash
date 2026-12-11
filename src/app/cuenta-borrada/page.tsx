import { TarjetaSuelta } from "@/components/baja/tarjeta-suelta";
import { Boton } from "@/components/ui/boton";
import { textos } from "@/textos/servidor";

export async function generateMetadata() {
  return { title: (await textos("borrarCuenta"))("hechaTitulo") };
}

/**
 * DESPUÉS DE BORRAR (PBC): el aviso de que se ha hecho, y la vuelta a la portada. Sin sesión (ya no
 * existe) y sin nada de la cuenta: es la misma página para todos.
 */
export default async function CuentaBorradaPage() {
  const t = await textos("borrarCuenta");
  return (
    <TarjetaSuelta titulo={t("hechaTitulo")}>
      <p role="status" className="text-sm text-text-dim">
        {t("hechaTexto")}
      </p>
      <Boton href="/" variante="principal" className="mt-6 w-full py-3">
        {t("irPortada")}
      </Boton>
    </TarjetaSuelta>
  );
}

import { TextoConSoporte } from "@/components/soporte";
import { ExplicacionBaja, saldoEnPalabras } from "@/components/baja/explicacion-baja";
import { FormularioBaja } from "@/components/baja/formulario-baja";
import { TarjetaSuelta } from "@/components/baja/tarjeta-suelta";
import { TextosProvider } from "@/components/textos-provider";
import { Boton } from "@/components/ui/boton";
import { textos, textosClienteDeLaPeticion } from "@/textos/servidor";

export async function generateMetadata() {
  return { title: (await textos("borrarCuenta"))("confirmarEnlaceTitulo") };
}

export const dynamic = "force-dynamic";

/**
 * CONFIRMAR EL BORRADO CON EL ENLACE DEL CORREO (PBC). ANTI-PREFETCH: abrir la página solo LEE de qué
 * cuenta es el enlace para enseñar lo que se pierde; el token se gasta en el POST, con la palabra
 * escrita (los escáneres de correo abren los enlaces solos, como en /restablecer).
 */
export default async function ConfirmarBorrarCuentaPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { prisma } = await import("@/server/db/client");
  const { hashToken } = await import("@/server/auth/email-token");
  const { cuentaDelEnlace, estadoParaBorrar } = await import("@/server/services/baja-cuenta");
  const { idiomaDeLaPeticion } = await import("@/server/formato-peticion");

  const [{ token }, t, tapi, idioma] = await Promise.all([
    searchParams,
    textos("borrarCuenta"),
    textos("api"),
    idiomaDeLaPeticion(),
  ]);
  const crudo = typeof token === "string" && token.length > 0 && token.length <= 200 ? token : null;
  const userId = crudo ? await cuentaDelEnlace(prisma, hashToken(crudo)) : null;
  const estado = userId ? await estadoParaBorrar(prisma, userId, new Date()) : null;

  if (!crudo || !estado) {
    return (
      <TarjetaSuelta titulo={t("enlaceInvalidoTitulo")}>
        <p className="text-sm text-text-dim">{t("enlaceInvalidoTexto")}</p>
        <Boton href="/borrar-cuenta" variante="secundario" className="mt-6 w-full py-3">
          {t("pedirOtro")}
        </Boton>
      </TarjetaSuelta>
    );
  }

  const saldo = await saldoEnPalabras(estado.saldos, estado.moneda, idioma);
  return (
    <TarjetaSuelta titulo={t("confirmarEnlaceTitulo")} ancha>
      <p className="mb-6 text-text-dim">{t("intro")}</p>
      <ExplicacionBaja />
      {saldo ? <p className="mt-4 text-sm text-text-dim">{t("saldoTexto", { saldo })}</p> : null}
      <div className="mt-6">
        {estado.impide ? (
          <div role="alert">
            <h2 className="text-base font-semibold text-text">{t("noSePuedeTitulo")}</h2>
            <p className="mt-2 text-sm text-text-dim">
              <TextoConSoporte texto={tapi(`bajaRechazo_${estado.impide}`)} caso="BORRAR_CUENTA" />
            </p>
          </div>
        ) : (
          <TextosProvider
            textos={await textosClienteDeLaPeticion(["borrarCuenta", "formAcceso"] as const)}
          >
            <FormularioBaja
              modo={{ tipo: "enlace", token: crudo }}
              renuncia={saldo ? estado.saldos : null}
              textoRenuncia={saldo ? t("renuncio", { saldo }) : null}
            />
          </TextosProvider>
        )}
      </div>
    </TarjetaSuelta>
  );
}

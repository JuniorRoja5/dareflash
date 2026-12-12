import { TextoConSoporte } from "@/components/soporte";
import { ExplicacionBaja, saldoEnPalabras } from "@/components/baja/explicacion-baja";
import { FormularioBaja, PedirEnlaceBaja } from "@/components/baja/formulario-baja";
import { Enlace } from "@/components/enlace";
import { TextosProvider } from "@/components/textos-provider";
import { Boton } from "@/components/ui/boton";
import { apartarCuentaEmpresa } from "@/server/auth/solo-participante";
import { textos, textosClienteDeLaPeticion } from "@/textos/servidor";

export async function generateMetadata() {
  return { title: (await textos("borrarCuenta"))("titulo") };
}

// Lee la sesión y los saldos de ahora: por petición.
export const dynamic = "force-dynamic";

/**
 * BORRAR MI CUENTA (PBC) — desde Ajustes. Antes de pedir nada enseña lo que se borra, lo que se queda y
 * el saldo que se pierde; si algo lo impide hoy (un cobro en curso, una VIP que se renueva…), lo dice
 * con su frase en lugar del formulario. Con contraseña, se confirma con ella; sin contraseña (entró
 * con Google), por un enlace a su correo.
 *
 * Lo que se ve aquí es una VISTA: el borrado lo vuelve a comprobar todo con la cuenta bloqueada.
 */
export default async function BorrarCuentaPage() {
  await apartarCuentaEmpresa("/empresa/cuenta");
  const { getCurrentUser } = await import("@/server/auth/current-user");
  const { prisma } = await import("@/server/db/client");
  const { estadoParaBorrar } = await import("@/server/services/baja-cuenta");
  const { idiomaDeLaPeticion } = await import("@/server/formato-peticion");

  const [sesion, t, te, tf, tapi, idioma] = await Promise.all([
    getCurrentUser(),
    textos("borrarCuenta"),
    textos("editarPerfil"),
    textos("formAcceso"),
    textos("api"),
    idiomaDeLaPeticion(),
  ]);
  if (!sesion) {
    return (
      <div className="mx-auto w-full max-w-md px-4 py-16 text-center">
        <h1 className="text-2xl font-semibold text-text">{te("sinSesionTitulo")}</h1>
        <p className="mt-3 text-text-dim">{te("sinSesionTexto")}</p>
        <Boton href="/entrar" variante="principal" className="mt-6 px-6 py-3">
          {tf("iniciarSesion")}
        </Boton>
      </div>
    );
  }

  const estado = await estadoParaBorrar(prisma, sesion.userId, new Date());
  const saldo = estado ? await saldoEnPalabras(estado.saldos, estado.moneda, idioma) : null;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 lg:px-8 lg:py-12">
      <div className="mb-2 flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold text-text">{t("titulo")}</h1>
        <Enlace
          href="/perfil/editar"
          className="rounded-xs text-sm text-text-dim transition-colors duration-150 ease-mechanical hover:text-text"
        >
          {t("volver")}
        </Enlace>
      </div>
      <p className="mb-6 text-text-dim">{t("intro")}</p>

      <ExplicacionBaja />

      {saldo ? (
        <section className="mt-4 rounded-sm border border-line bg-surface/60 p-5">
          <h2 className="text-base font-semibold text-text">{t("saldoTitulo")}</h2>
          <p className="mt-2 text-sm text-text-dim">{t("saldoTexto", { saldo })}</p>
        </section>
      ) : null}

      <section className="mt-4 rounded-sm border border-alarm/40 bg-surface/60 p-5 sm:p-6">
        {!estado || estado.impide ? (
          <div role="alert">
            <h2 className="text-base font-semibold text-text">{t("noSePuedeTitulo")}</h2>
            <p className="mt-2 text-sm text-text-dim">
              <TextoConSoporte
                texto={tapi(`bajaRechazo_${estado?.impide ?? "CUENTA_NO_EXISTE"}`)}
                caso="BORRAR_CUENTA"
              />
            </p>
          </div>
        ) : (
          <>
            <h2 className="mb-4 text-base font-semibold text-text">{t("confirmarTitulo")}</h2>
            <TextosProvider
              textos={await textosClienteDeLaPeticion(["borrarCuenta", "formAcceso"] as const)}
            >
              {estado.tienePassword ? (
                <FormularioBaja
                  modo={{ tipo: "clave" }}
                  renuncia={saldo ? estado.saldos : null}
                  textoRenuncia={saldo ? t("renuncio", { saldo }) : null}
                />
              ) : (
                <>
                  <p className="mb-4 text-sm text-text-dim">
                    {t("sinClaveTexto", { email: estado.email ?? "" })}
                  </p>
                  <PedirEnlaceBaja emailFijo={estado.email ?? ""} />
                </>
              )}
            </TextosProvider>
          </>
        )}
      </section>
    </div>
  );
}

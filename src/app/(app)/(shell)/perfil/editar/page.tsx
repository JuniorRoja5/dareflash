import { apartarCuentaEmpresa } from "@/server/auth/solo-participante";
import { Enlace } from "@/components/enlace";

import { TextosProvider } from "@/components/textos-provider";
import { Boton } from "@/components/ui/boton";
import { EstadoIdentidad } from "@/components/verificacion/estado-identidad";
import { FILA_SIN_IDENTIDAD, SELECT_IDENTIDAD } from "@/lib/identidad-verificada";
import { entradaIdentidad } from "@/lib/verificacion-vista";
import { textos, textosClienteDeLaPeticion } from "@/textos/servidor";

import { CambiarEmail } from "./cambiar-email";
import { CambiarPassword } from "./cambiar-password";
import { FormularioEditarPerfil } from "./formulario-editar-perfil";

export async function generateMetadata() {
  return { title: (await textos("titulos"))("editarPerfil") };
}

// Lee la sesión (cookie) -> render dinámico por petición. Explícito para no depender de la inferencia.
export const dynamic = "force-dynamic";

/**
 * EDITAR PERFIL — pantalla del DUEÑO de la sesión. La autorización se refleja en la UI: si no hay
 * sesión, NO se muestra el formulario, sino una invitación a entrar (el backend igual rechaza al
 * anónimo; esto es la cara amable). Solo se edita el PROPIO perfil: no hay id en la ruta, el usuario
 * que se edita es siempre el de la sesión.
 *
 * Los datos actuales (nombre, @usuario) se cargan en el SERVIDOR y se pasan al formulario como valor
 * inicial. Dentro del (shell): mismo contenedor, columna estrecha centrada (un formulario no quiere
 * el ancho completo de la rejilla de vídeos).
 */
export default async function EditarPerfilPage() {
  // Una empresa no tiene perfil que editar, pero SÍ llega aquí: el aviso a la dirección antigua de
  // un cambio de correo ("si no has sido tú, cambia tu contraseña ahora mismo") enlaza a esta ruta.
  // Por eso va a SU cuenta, donde está la contraseña, y no al portal: ese enlace no puede perderse.
  await apartarCuentaEmpresa("/empresa/cuenta");
  const { getCurrentUser } = await import("@/server/auth/current-user");
  const { prisma } = await import("@/server/db/client");

  const sesion = await getCurrentUser();
  const [t, tf, tb] = await Promise.all([
    textos("editarPerfil"),
    textos("formAcceso"),
    textos("borrarCuenta"),
  ]);

  if (!sesion) {
    return (
      <div className="mx-auto w-full max-w-md px-4 py-16 text-center">
        <h1 className="text-2xl font-semibold text-text">{t("sinSesionTitulo")}</h1>
        <p className="mt-3 text-text-dim">{t("sinSesionTexto")}</p>
        <Boton href="/entrar" variante="principal" className="mt-6 px-6 py-3">
          {tf("iniciarSesion")}
        </Boton>
      </div>
    );
  }

  const perfil = await prisma.user.findUnique({
    where: { id: sesion.userId },
    select: {
      email: true,
      emailPendiente: true,
      displayName: true,
      username: true,
      image: true,
      bio: true,
      website: true,
      instagram: true,
      youtube: true,
      pointsBalance: true,
      // La verificación de identidad (PV3b) va en ESTA consulta: el apartado no cuesta ninguna más.
      ...SELECT_IDENTIDAD,
    },
  });
  const { configIdentidad } = await import("@/server/identidad-verificada");
  const entrada = entradaIdentidad(perfil ?? FILA_SIN_IDENTIDAD, configIdentidad());
  const [tv, tapi] =
    entrada === "NADA" ? [null, null] : await Promise.all([textos("verificacion"), textos("api")]);

  return (
    // Desktop v2: contenedor ANCHO + maqueta a DOS COLUMNAS (dentro del formulario): izquierda la
    // Foto, derecha Perfil + Contraseña. En móvil es UNA columna (idéntico a antes). No se estira el
    // formulario a todo el ancho: es una maqueta de dos columnas intencional (como perfil-vista).
    <div className="mx-auto w-full max-w-5xl px-4 py-8 lg:px-8 lg:py-12">
      <div className="mb-6 flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold text-text">{t("titulo")}</h1>
        <Enlace
          href="/perfil"
          className="rounded-xs text-sm text-text-dim transition-colors duration-150 ease-mechanical hover:text-text"
        >
          {t("volver")}
        </Enlace>
      </div>

      <TextosProvider
        textos={await textosClienteDeLaPeticion([
          "editarPerfil",
          "cambioCorreo",
          "cambioClave",
          "formAcceso",
        ] as const)}
      >
        <FormularioEditarPerfil
          nombreInicial={perfil?.displayName ?? ""}
          usuario={perfil?.username ?? ""}
          puntos={perfil?.pointsBalance ?? 0}
          imagenInicial={perfil?.image ?? null}
          bioInicial={perfil?.bio ?? ""}
          websiteInicial={perfil?.website ?? ""}
          instagramInicial={perfil?.instagram ?? ""}
          youtubeInicial={perfil?.youtube ?? ""}
        >
          {/* Contraseña: va en la columna DERECHA bajo Perfil (el form la coloca). Sesión ya exigida
            arriba; el endpoint re-verifica (mutatingRoute). */}
          {/* Correo ANTES que contrasena: es el dato que el usuario no podia ni ver, y el que manda
            en su identidad de acceso. */}
          <CambiarEmail
            emailActual={perfil?.email ?? "—"}
            pendienteInicial={perfil?.emailPendiente ?? null}
          />
          <CambiarPassword />
          {/* EL SITIO FIJO DE LA VERIFICACIÓN (PV3b): solo con la puerta encendida (si no, nada). */}
          {tv && tapi ? (
            <EstadoIdentidad
              entrada={entrada}
              siguiente="/perfil/editar"
              textos={{
                seccion: tv("seccionIdentidad"),
                verificada: tv("estadoVerificada"),
                sinVerificar: tv("estadoSinVerificar"),
                boton: tv("verificarMiIdentidad"),
                menor: tapi("identidadNoHabilitada"),
                duplicada: tapi("documentoEnOtraCuenta"),
              }}
            />
          ) : null}
        </FormularioEditarPerfil>
      </TextosProvider>

      {/* BORRAR LA CUENTA (PBC): abajo del todo y aparte, con su propia página que explica antes. */}
      <section className="mt-8 flex flex-col gap-3 rounded-sm border border-alarm/40 bg-surface/60 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-text">{tb("enlaceAjustesTitulo")}</h2>
          <p className="mt-1 text-sm text-text-dim">{tb("enlaceAjustesTexto")}</p>
        </div>
        <Boton href="/perfil/borrar-cuenta" variante="peligro" className="shrink-0 px-5 py-2.5">
          {tb("enlaceAjustes")}
        </Boton>
      </section>
    </div>
  );
}

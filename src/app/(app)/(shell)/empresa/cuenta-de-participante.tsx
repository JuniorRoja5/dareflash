import { Boton } from "@/components/ui/boton";
import { Tarjeta } from "@/components/ui/tarjeta";
import { textos } from "@/textos/servidor";

import { SalirAlAlta } from "./salir-al-alta";

/**
 * UNA CUENTA DE PARTICIPANTE EN EL PORTAL (PQA-2, punto 8, hallazgo 23).
 *
 * Antes, /empresa mandaba a quien no tiene empresa al formulario de alta sin una palabra, con su sesión
 * de participante abierta. Ahora el portal le dice QUÉ pasa: esta cuenta es de participante; una empresa
 * se registra con una cuenta aparte, con otro correo; y el botón cierra la sesión y abre el alta. Nunca se
 * convierte una cuenta en otra (el alta solo crea cuentas nuevas).
 */
export async function CuentaDeParticipante() {
  const t = await textos("empresaResumen");
  return (
    <Tarjeta className="df-rise mx-auto max-w-xl p-6" data-cuenta-participante="">
      <h1 className="text-2xl text-text">{t("participanteTitulo")}</h1>
      <p className="mt-3 max-w-prose text-sm text-text-dim">{t("participanteTexto")}</p>
      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-start">
        <SalirAlAlta texto={t("participanteBoton")} />
        <Boton href="/" variante="secundario">
          {t("participanteVolver")}
        </Boton>
      </div>
    </Tarjeta>
  );
}

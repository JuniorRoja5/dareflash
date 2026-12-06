import { apartarCuentaEmpresa } from "@/server/auth/solo-participante";

import { TextosProvider } from "@/components/textos-provider";
import { textos, textosClienteDeLaPeticion } from "@/textos/servidor";

import { PanelVerificacion } from "../panel-verificacion";

import { SondeoVuelta } from "./sondeo-vuelta";

export async function generateMetadata() {
  return { title: (await textos("verificacion"))("titulo") };
}
// Lee la sesión: por petición.
export const dynamic = "force-dynamic";

/**
 * /verificacion/vuelta — ADONDE VUELVE DIDIT AL TERMINAR (PV3). Funciona SIN sesión.
 *
 * NO DECIDE NADA: Didit añade `?verificationSessionId=…&status=…` y aquí ni se lee ni se pinta (eso lo
 * puede escribir cualquiera; lo que vale es lo que aplicó el servidor). Por eso la página no recibe
 * `searchParams`.
 *  - Con sesión: «comprobando» y el sondeo del estado (`SondeoVuelta`) hasta que hay algo decidido.
 *  - Sin sesión: es la vuelta en el MÓVIL tras escanear el QR del ordenador, donde no se ha entrado.
 *    Se dice que vuelva al dispositivo donde empezó; allí está su sesión.
 */
export default async function VueltaVerificacionPage() {
  await apartarCuentaEmpresa();
  const { getCurrentUser } = await import("@/server/auth/current-user");
  const { frasesIdentidadApi } = await import("@/server/verificacion-frases");
  const [sesion, t, frases, textosCliente] = await Promise.all([
    getCurrentUser(),
    textos("verificacion"),
    frasesIdentidadApi(),
    textosClienteDeLaPeticion(["verificacion"] as const),
  ]);

  return (
    <div className="mx-auto w-full max-w-xl px-4 py-8 lg:py-14">
      <h1
        className="text-3xl leading-none text-text sm:text-4xl"
        style={{
          fontFamily: "var(--font-display)",
          fontVariationSettings: '"wght" 720, "wdth" 112',
        }}
      >
        {t("titulo")}
      </h1>
      <div className="df-rise mt-8 rounded-sm border border-line bg-surface/60 p-5 lg:p-8 lg:shadow-[var(--df-shadow-md)] lg:backdrop-blur-md">
        <TextosProvider textos={textosCliente}>
          {sesion ? (
            <SondeoVuelta frases={frases} />
          ) : (
            <PanelVerificacion
              vista="otroDispositivo"
              intentosRestantes={0}
              siguiente={null}
              frases={frases}
            />
          )}
        </TextosProvider>
      </div>
    </div>
  );
}

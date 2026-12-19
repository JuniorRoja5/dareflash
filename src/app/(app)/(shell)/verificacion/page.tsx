import { apartarCuentaEmpresa } from "@/server/auth/solo-participante";
import { redirigir } from "@/server/redirigir";

import { TextosProvider } from "@/components/textos-provider";
import { esRutaLocalSegura } from "@/lib/ruta-siguiente";
import {
  enlaceVerificacion,
  vistaConBotonEmpezar,
  vistaDeVerificacion,
} from "@/lib/verificacion-vista";
import { textos, textosClienteDeLaPeticion } from "@/textos/servidor";

import { PanelVerificacion } from "./panel-verificacion";

export async function generateMetadata() {
  return { title: (await textos("verificacion"))("titulo") };
}
// Lee la sesión y el estado de la verificación: por petición.
export const dynamic = "force-dynamic";

/**
 * /verificacion — LA PANTALLA PREVIA A LA VERIFICACIÓN DE IDENTIDAD (PV3), y su estado.
 *
 * Para quien tiene sesión; sin ella, al login con `siguiente=` (que vuelve aquí con el suyo). La vista
 * la decide `vistaDeVerificacion` con lo mismo que devuelve `GET /api/verificacion/estado` (la misma
 * función, una consulta): previa, ya verificado, rechazada, sin intentos, en revisión, sin terminar,
 * menor o no disponible. El botón de empezar es el ÚNICO de `--df-action` de la pantalla.
 *
 * Funciona con la puerta APAGADA (`VERIFICACION_IDENTIDAD_EXIGIDA`): la sesión de Didit ya se abre así,
 * para probar en sandbox antes de encenderla.
 *
 * `siguiente=` de la URL solo se usa si es una ruta local segura; si no, se ignora (al terminar, al
 * inicio).
 */
export default async function VerificacionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await apartarCuentaEmpresa();
  const crudo = (await searchParams)["siguiente"];
  const siguiente = typeof crudo === "string" && esRutaLocalSegura(crudo) ? crudo : null;

  const { getCurrentUser } = await import("@/server/auth/current-user");
  const sesion = await getCurrentUser();
  if (!sesion) {
    return redirigir(`/entrar?siguiente=${encodeURIComponent(enlaceVerificacion(siguiente))}`);
  }

  const { prisma } = await import("@/server/db/client");
  const { configIdentidad, verificacionDisponible } = await import("@/server/identidad-verificada");
  const { configDidit } = await import("@/server/didit-config");
  const { estadoDeVerificacion } = await import("@/server/services/verificacion");
  const { sincronizarAlMirar } = await import("@/server/services/verificacion-al-mirar");
  const { frasesIdentidadApi } = await import("@/server/verificacion-frases");

  const ahora = new Date();
  const didit = configDidit();
  // PQA-2 (hallazgo 27): con su última sesión sin resultado, se encola ya su sincronización con Didit
  // (como mucho una por minuto). La página no espera a Didit: lo que enseña es la vista «enCurso».
  if (didit && verificacionDisponible()) {
    await sincronizarAlMirar(prisma, { userId: sesion.userId, entorno: didit.entorno, ahora });
  }
  const [estado, t, frases, textosCliente] = await Promise.all([
    estadoDeVerificacion(prisma, {
      userId: sesion.userId,
      entorno: didit?.entorno ?? null,
      disponible: verificacionDisponible(),
      puerta: configIdentidad(),
      ahora,
    }),
    textos("verificacion"),
    frasesIdentidadApi(),
    textosClienteDeLaPeticion(["verificacion"] as const),
  ]);
  const vista = vistaDeVerificacion(estado);
  // Lo que se necesita y lo que no se guarda solo se cuenta donde se puede empezar: en los demás
  // estados no hay nada que preparar.
  const conDetalle = vistaConBotonEmpezar(vista, estado.intentosRestantes);

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 lg:px-8 lg:py-14">
      <div
        className={
          conDetalle
            ? "grid gap-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-start lg:gap-14"
            : "mx-auto max-w-xl"
        }
      >
        <section aria-labelledby="verificacion-titulo" className="df-rise">
          <h1
            id="verificacion-titulo"
            className="text-3xl leading-none text-text sm:text-4xl"
            style={{
              fontFamily: "var(--font-display)",
              fontVariationSettings: '"wght" 720, "wdth" 112',
            }}
          >
            {t("titulo")}
          </h1>
          {conDetalle ? (
            <p className="mt-4 max-w-prose text-base text-text-dim">{t("porQue")}</p>
          ) : null}
          <div className="mt-8">
            <TextosProvider textos={textosCliente}>
              <PanelVerificacion
                vista={vista}
                intentosRestantes={estado.intentosRestantes}
                siguiente={siguiente}
                frases={frases}
              />
            </TextosProvider>
          </div>
        </section>

        {conDetalle ? (
          <ul className="divide-y divide-line rounded-sm border border-line bg-surface/60 lg:shadow-[var(--df-shadow-md)] lg:backdrop-blur-md">
            <li className="flex gap-4 p-5 lg:p-6">
              <IconoDocumento />
              <p className="text-sm text-text">{t("queNecesitas")}</p>
            </li>
            <li className="flex gap-4 p-5 lg:p-6">
              <IconoCandado />
              <p className="text-sm text-text">{t("noGuardamos")}</p>
            </li>
          </ul>
        ) : null}
      </div>
    </div>
  );
}

function IconoDocumento() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="mt-0.5 h-6 w-6 shrink-0 text-text-dim"
      aria-hidden
    >
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="9" cy="11" r="2" />
      <path d="M6 16c.6-1.6 1.7-2.4 3-2.4s2.4.8 3 2.4M14.5 10h4M14.5 13.5h3" />
    </svg>
  );
}

function IconoCandado() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="mt-0.5 h-6 w-6 shrink-0 text-text-dim"
      aria-hidden
    >
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

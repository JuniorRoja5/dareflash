import { Enlace } from "@/components/enlace";
import { redirigir } from "@/server/redirigir";

import { Boton } from "@/components/ui/boton";
import { PasosKeyset } from "@/components/ui/pasos-keyset";
import { NOTIF_PAGINA } from "@/config/constants";
import { haceCuanto } from "@/lib/notificaciones-vista";
import { leerPila, type Paginacion } from "@/lib/paginacion-pila";
import { textos, textosRicos } from "@/textos/servidor";

import { MarcarLeidasAlVer } from "./marcar-leidas";

export async function generateMetadata() {
  return { title: (await textos("titulos"))("notificaciones") };
}
export const dynamic = "force-dynamic";

/** "Ahora" del render. Fuera del componente: el reloj es de la petición, no un efecto del pintado. */
function instante(): number {
  return Date.now();
}

/**
 * /notificaciones — TODOS los avisos del usuario de la SESIÓN, por páginas. Es adonde lleva "Ver todas"
 * del desplegable de la campana (escritorio) y la entrada de /perfil (móvil).
 *
 * APROVECHA EL ANCHO en vez de hacer scroll infinito (decisión de producto): rejilla de 1/2/3 columnas y
 * páginas de `NOTIF_PAGINA` (3 x 6), con Anterior / Siguiente (`PasosKeyset`). La paginación es KEYSET
 * por la URL (`?cursor=` + `?pila=`), servida por el servidor: sin estado en el cliente y sin OFFSET.
 *
 * Al ENSEÑAR los avisos, los no leídos se marcan como leídos con `MarcarLeidasAlVer` (POST con CSRF,
 * nunca por este GET). Sin sesión -> a /entrar con la vuelta aquí.
 */
export default async function NotificacionesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { getCurrentUser } = await import("@/server/auth/current-user");
  const user = await getCurrentUser();
  if (!user) return redirigir(`/entrar?siguiente=${encodeURIComponent("/notificaciones")}`);

  // ANTERIOR / SIGUIENTE (PDT · d), como el resto de listas propias: la posición y la pila de
  // cursores ya vistos viajan en la URL (`lib/paginacion-pila`). Antes solo se podía ir hacia atrás
  // en el tiempo y volver de golpe a la primera página.
  const sp = await searchParams;
  const aqui: Paginacion = {
    cursor: typeof sp["cursor"] === "string" ? sp["cursor"].slice(0, 300) : null,
    pila: leerPila(sp["pila"]),
  };
  const { cursor } = aqui;
  const { prisma } = await import("@/server/db/client");
  const { listarNotificaciones } = await import("@/server/services/notificaciones");
  const { idiomaDeTextosDeLaPeticion } = await import("@/server/formato-peticion");
  const pagina = await listarNotificaciones(prisma, user.userId, {
    cursor: cursor ?? null,
    limite: NOTIF_PAGINA,
    // Los avisos, en el idioma de la página (P5b4).
    idioma: await idiomaDeTextosDeLaPeticion(),
  });
  const ahoraMs = instante();
  const { idiomaDeLaPeticion, zonaDeLaPeticion } = await import("@/server/formato-peticion");
  const [idioma, zona] = await Promise.all([idiomaDeLaPeticion(), zonaDeLaPeticion()]);
  const sinLeer = pagina.items.filter((i) => !i.leida).map((i) => i.id);
  const [t, tr, tt] = await Promise.all([
    textos("notificaciones"),
    textosRicos("notificaciones"),
    textos("tiempoRelativo"),
  ]);

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 lg:px-8 lg:py-12">
      <h1
        className="mb-6 text-2xl leading-none text-text"
        style={{
          fontFamily: "var(--font-display)",
          fontVariationSettings: '"wght" 720, "wdth" 112',
        }}
      >
        {t("titulo")}
      </h1>

      {pagina.items.length === 0 ? (
        // Vacío = invitación a actuar (brief v2), no un mensaje triste.
        // Con cursor, la salida es el «Anterior» de abajo (fuera de este `if`).
        <div className="rounded-sm border border-line bg-surface/40 p-8 text-center">
          <p className="text-sm text-text-dim">{cursor ? t("vacioAntiguos") : t("vacio")}</p>
          {cursor ? null : (
            <Boton href="/retos" variante="secundario" className="mt-4">
              {t("explorarRetos")}
            </Boton>
          )}
        </div>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {pagina.items.map((i) => (
            <li key={i.id}>
              <Enlace
                href={i.href}
                className="flex h-full gap-3 rounded-sm border border-line bg-surface/60 p-4 transition-colors duration-150 ease-mechanical hover:bg-raised"
              >
                {/* Punto de "nuevo": NEUTRO. El dinero tiene su color y la acción el suyo; esto no es ni una
                    cosa ni la otra. */}
                <span
                  aria-hidden
                  className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${i.leida ? "bg-transparent" : "bg-text"}`}
                />
                <span className="min-w-0 flex-1">
                  <span className={`block text-sm ${i.leida ? "text-text-dim" : "text-text"}`}>
                    {i.leida ? i.texto : tr("avisoNuevo", { oculto: {} }, { texto: i.texto })}
                  </span>
                  <span className="mt-1 block text-2xs text-text-dim">
                    {haceCuanto(tt, i.creadaMs, ahoraMs, idioma, zona)}
                  </span>
                </span>
              </Enlace>
            </li>
          ))}
        </ul>
      )}

      {/* FUERA del `if` de la lista: una página posterior vacía (se borró algo entre medias) sigue
          teniendo «Anterior». La lista se REEMPLAZA al pasar de página, nunca se acumula. */}
      <PasosKeyset
        base="/notificaciones"
        aqui={aqui}
        proximoCursor={pagina.nextCursor}
        etiqueta={t("paginasAria")}
      />

      <MarcarLeidasAlVer ids={sinLeer} />
    </div>
  );
}

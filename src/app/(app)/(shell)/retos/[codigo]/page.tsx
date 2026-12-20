import { notFound } from "next/navigation";
import { redirigirPermanente } from "@/server/redirigir";

import { Enlace } from "@/components/enlace";
import { TextoConSoporte } from "@/components/soporte";
import { Marcador } from "@/components/ui/marcador";
import { saltarSoloTrasComa } from "@/components/ui/logic";
import { PildoraCategoria } from "@/components/ui/pildora";
import { soloMirar } from "@/lib/solo-mirar";
import type { GanadorReto } from "@/server/services/retos-publico";

import { ChapaExclusivo } from "../chapa-exclusivo";
import { MarcaSponsor } from "../marca-sponsor";
import { TextosProvider } from "@/components/textos-provider";
import { nombreDeCategoria } from "@/textos/categoria";
import { fraseDeLaPeticion, textos, textosClienteDeLaPeticion } from "@/textos/servidor";
import { BotonParticipar } from "./participar";
import { ParticipacionesReto, type ParticipacionUI } from "./participaciones-reto";

export const dynamic = "force-dynamic";

/** Qué se dice de MI participación según su estado (el texto, de `reto.miEstado<Estado>`). */
const COPY_MI_ESTADO: Record<
  string,
  { clave: "miEstadoProcesando" | "miEstadoFallida"; tono: "neutro" | "alarma" }
> = {
  procesando: { clave: "miEstadoProcesando", tono: "neutro" },
  fallida: { clave: "miEstadoFallida", tono: "alarma" },
};

/**
 * EL TÍTULO DE LA PESTAÑA ES EL DEL RETO (PQA): «<título> · <marca>» (la marca la pone la plantilla
 * del layout raíz). Antes todas las fichas decían solo la marca. La consulta es la de la puerta y la
 * página (`cache()`): el título no añade ninguna. Si el reto no se sirve, nada: manda el 404 o el 308.
 */
export async function generateMetadata({ params }: { params: Promise<{ codigo: string }> }) {
  const { codigo } = await params;
  const { retoDeLaPeticion } = await import("@/server/puerta-recurso");
  const r = await retoDeLaPeticion(codigo);
  return r.tipo === "ok" ? { title: r.reto.titulo } : {};
}

/**
 * DETALLE de un reto público: `/retos/{publicCode}-{slug}`. Resuelve por `publicCode` (clave
 * autoritativa): inexistente/DRAFT -> notFound() (404); si el slug de la URL no es el canónico ->
 * permanentRedirect (308) a la URL canónica.
 *
 * MAQUETA a ANCHO COMPLETO (`max-w-7xl`, como /inicio y /retos): en escritorio la FICHA del reto ocupa
 * una columna y las PARTICIPACIONES las otras dos —lo que la gente viene a ver manda el ancho—; en
 * móvil se apilan. La primera página de participaciones llega ya renderizada del servidor con su
 * póster firmado; el resto las pagina el cliente por cursor.
 */
export default async function RetoDetallePage({ params }: { params: Promise<{ codigo: string }> }) {
  const { codigo } = await params;
  const { prisma } = await import("@/server/db/client");
  // La MISMA consulta que ya hizo la puerta del armazon (`cache()` por peticion): no se repite.
  const { retoDeLaPeticion } = await import("@/server/puerta-recurso");
  const { getCurrentUser } = await import("@/server/auth/current-user");
  const { listarParticipacionesVisibles, miParticipacion } =
    await import("@/server/services/participaciones-lista");
  const { firmarReproduccion } = await import("@/server/services/reproduccion-servidor");
  const { postDeParticipacion } = await import("@/lib/post-de-participacion");

  const r = await retoDeLaPeticion(codigo);
  if (r.tipo === "noEncontrado") notFound();
  if (r.tipo === "redirect") return redirigirPermanente(r.a);
  const reto = r.reto;

  const usuario = await getCurrentUser();
  const { idiomaDeLaPeticion } = await import("@/server/formato-peticion");
  const idioma = await idiomaDeLaPeticion();
  const { instanteDeCuenta, retoEstaAbierto } = await import("@/lib/reto-ventana");
  // Reto abierto: la MISMA regla que aplica el servidor al votar (`lib/reto-ventana`). Antes aquí se
  // miraba solo el cierre, así que un reto publicado pero aún sin empezar se pintaba abierto y el voto
  // se rechazaba con RETO_CERRADO.
  const ahora = new Date();
  const ventana = { status: reto.status, startsAt: reto.startsAtMs, deadline: reto.deadlineMs };
  const activo = retoEstaAbierto(ventana, ahora);
  /**
   * LA FASE, que son TRES y no dos. "No abierto" se repartía entre un reto que ya cerró y uno que
   * todavía no empieza, y el detalle los trataba igual: a los dos les decía "Reto cerrado" y a los
   * dos les contaba atrás hacia el cierre. Para el que no ha empezado, las dos cosas son falsas.
   */
  const cuenta = instanteDeCuenta(ventana, ahora);

  const [pagina, mi, puntosMios] = await Promise.all([
    // `miVoto` viene YA en cada ítem (una sola consulta dentro del servicio): el botón de voto nace
    // pintado bien, tanto en la rejilla como en el feed del reto, sin una ida y vuelta por pantalla.
    listarParticipacionesVisibles(prisma, reto.id, { userId: usuario?.userId ?? null }),
    usuario ? miParticipacion(prisma, reto.id, usuario.userId) : Promise.resolve(null),
    // Los PUNTOS de quien mira, solo si hay sesión: es lo que decide el candado de nivel. Va en el
    // mismo `Promise.all` que ya había, así que no añade una ida y vuelta; al invitado no se le
    // consulta nada, porque a él no se le pinta candado (primero entra, luego se sabe su nivel).
    usuario
      ? prisma.user.findUnique({
          where: { id: usuario.userId },
          select: { pointsBalance: true },
        })
      : Promise.resolve(null),
  ]);

  // EL CANDADO, con la MISMA regla pura que aplica el servidor al rechazar la subida. Si no alcanza,
  // el aviso llega ya redactado al botón: la vista no vuelve a decidir quién puede.
  const { mensajeNivelInsuficiente, puedeParticiparPorNivel } = await import("@/lib/nivel-reto");
  const avisoNivel =
    puntosMios && !puedeParticiparPorNivel(puntosMios.pointsBalance, reto.nivelMinimo)
      ? await fraseDeLaPeticion(mensajeNivelInsuficiente(reto.nivelMinimo))
      : null;

  // EL OTRO CANDADO: reto exclusivo de VIP Mythic. Quién es VIP lo dice el CHOKEPOINT, aquí y en el
  // servidor que rechaza la subida — nunca una columna ni un flag de sesión.
  //
  // SOLO SI HAY SESIÓN, igual que el de nivel: al invitado no se le pinta candado (primero entra, y
  // entonces se sabe si es VIP); si no, le estaríamos pidiendo que pague antes de tener cuenta.
  const { esVipActivoDe } = await import("@/server/services/vip");
  const vetoVip =
    reto.soloVip && usuario !== null && !(await esVipActivoDe(prisma, usuario.userId));

  // Firma el póster de cada participación (el player firma su propia URL vía el endpoint firmado).
  const [t, tcat, tmar, tTarjeta, textosFicha] = await Promise.all([
    textos("reto"),
    textos("categorias"),
    textos("marcador"),
    textos("tarjetaReto"),
    textosClienteDeLaPeticion([
      "participar",
      "participaciones",
      "feed",
      "comentarios",
      "subida",
      "verificacion",
    ] as const),
  ]);
  // LA PUERTA DE IDENTIDAD AL ENTRAR A PARTICIPAR (PV3): solo encendida, y solo para quien tiene sesión,
  // viajan las frases de la API que la cuentan; con ellas, el botón pregunta al servidor antes de
  // elegir el vídeo. Leer la constante no cuesta ninguna consulta: quién tiene que verificarse se
  // pregunta al pulsar, no al pintar la página.
  const { VERIFICACION_IDENTIDAD_EXIGIDA } = await import("@/config/constants");
  const frasesIdentidad =
    VERIFICACION_IDENTIDAD_EXIGIDA && usuario !== null
      ? await (await import("@/server/verificacion-frases")).frasesIdentidadApi()
      : null;
  const contextoReto = { titulo: reto.titulo, categoriaClave: reto.categoria };
  const participacionesUI: ParticipacionUI[] = pagina.items.map((p) => {
    const urls = firmarReproduccion(p.bunnyVideoId, p.thumbnailFileName);
    return {
      submissionId: p.submissionId,
      videoId: p.videoId,
      title: p.title,
      poster: urls.poster,
      username: p.username,
      displayName: p.displayName,
      votos: p.votos,
      retoId: p.retoId,
      retoAbierto: p.retoAbierto,
      miVoto: p.miVoto,
      autorVip: p.autorVip,
      colorNombre: p.colorNombre,
      // La forma que pinta el feed, con el MISMO mapeador que usa el endpoint de paginación: la
      // primera página y las siguientes no pueden salir distintas.
      post: postDeParticipacion(p, contextoReto, urls),
    };
  });
  const miEstado = mi ? COPY_MI_ESTADO[mi.estado] : undefined;
  // EL VETO DE MODERACIÓN (PQA-2): se dice ARRIBA, antes que nada, y no se ofrece «Participar». Antes el
  // botón seguía ahí, la persona elegía un vídeo y el servidor la rechazaba al final.
  const vetoModeracion = mi?.estado === "retirada-moderacion";

  // CERRADO (PQA): cuándo cerró, en el sitio de la cuenta atrás, y quién ganó. Antes el marcador se
  // quedaba en «··:··:··» y la ficha no decía quién se llevó el premio. La fecha es la del cierre
  // (`deadline`), con la zona de quien mira si se sabe (sin ella, solo el día: una hora sin zona engaña).
  const cerrado = cuenta.fase === "cerrado";
  let cerradoEl: string | undefined;
  let ganadores: GanadorReto[] = [];
  if (cerrado) {
    const [{ ganadoresDeReto }, { zonaDeLaPeticion }, { formatearFechaParaQuienMira }] =
      await Promise.all([
        import("@/server/services/retos-publico"),
        import("@/server/zona-peticion"),
        import("@/lib/formato"),
      ]);
    const [lista, zona] = await Promise.all([ganadoresDeReto(prisma, reto.id), zonaDeLaPeticion()]);
    ganadores = lista;
    // La fecha solo salta tras una coma: la frase ya no es un bloque que no parte (PQA-2, a 1440 en
    // inglés se cortaba), pero «01:54 PM» no puede quedar partido.
    cerradoEl = t("cerradoEl", {
      fecha: saltarSoloTrasComa(
        formatearFechaParaQuienMira(reto.deadlineMs, idioma, zona, "diaMesAnoHora"),
      ),
    });
  }
  /**
   * CERRADO PERO SIN LISTA DE GANADORES (PQA-2): qué se dice en su lugar. El plazo vence a su hora y el
   * cierre lo escribe un job unos minutos después; en ese hueco antes se leía «1 ganador» sin nombre.
   * `motivoCierre` nulo = el cierre aún no ha corrido. Los otros dos son cierres que no reparten.
   */
  const estadoCierre =
    !cerrado || ganadores.length > 0
      ? null
      : reto.motivoCierre === null
        ? ("calculandoGanadores" as const)
        : reto.motivoCierre === "SIN_MINIMO"
          ? ("sinGanadorMinimo" as const)
          : reto.motivoCierre === "EMPATE_PENDIENTE"
            ? ("empatePendiente" as const)
            : null;

  return (
    <TextosProvider textos={textosFicha}>
      <div className="mx-auto w-full max-w-7xl px-4 py-5 lg:px-8 lg:py-12">
        {vetoModeracion ? (
          <p
            role="status"
            data-retirada-moderacion
            className="mb-5 rounded-sm border border-alarm/40 bg-alarm/10 px-4 py-3 text-sm text-text lg:mb-8"
          >
            <TextoConSoporte texto={t("retiradaModeracion")} caso="GENERAL" />
          </p>
        ) : null}
        {/* En móvil la ficha y las participaciones se aprietan: la ficha ocupaba la pantalla entera y
          empujaba las participaciones fuera de vista. En lg todo se queda como estaba. */}
        <div className="grid gap-5 lg:grid-cols-3 lg:items-start lg:gap-8">
          {/* FICHA del reto — una columna en escritorio, primera tarjeta en móvil. */}
          <article className="df-rise overflow-hidden rounded-sm border border-line bg-surface/60 shadow-[var(--df-shadow-md)] backdrop-blur-md">
            {/* Portada real (servida por Caddy) si hay; banner apaisado. */}
            {reto.coverImage ? (
              // eslint-disable-next-line @next/next/no-img-element -- estático servido por Caddy en /portadas/*
              <img
                src={reto.coverImage}
                alt=""
                /* Banner más bajo en móvil: 16:9 se comía un tercio de la pantalla antes del título. */
                className="aspect-[16/7] w-full border-b border-line object-cover lg:aspect-video"
              />
            ) : null}
            <div className="p-4 lg:p-6">
              <div className="flex flex-wrap items-center gap-2">
                <PildoraCategoria>{nombreDeCategoria(tcat, reto.categoria)}</PildoraCategoria>
                {/* LA CHAPA TAMBIÉN AQUÍ. Se llega a esta ficha desde una tarjeta con marco dorado:
                  sin nada que lo recuerde, el detalle parecería otro reto. No lleva el marco —el
                  oro envolviendo la columna entera competiría con la portada y con el marcador—,
                  solo la etiqueta que dice qué es. */}
                {reto.soloVip ? <ChapaExclusivo etiqueta={tTarjeta("exclusivo")} /> : null}
                {/* Y la marca, entera: aquí hay sitio para "Patrocinado por X" con todas las letras,
                  que es donde la transparencia tiene que leerse sin esfuerzo. */}
                {reto.sponsor ? (
                  <MarcaSponsor sponsor={reto.sponsor} etiqueta={tTarjeta("patrocinadoPor")} />
                ) : null}
              </div>
              <h1
                className="mt-2 text-xl leading-tight text-text lg:mt-3 lg:text-2xl"
                style={{
                  fontFamily: "var(--font-display)",
                  fontVariationSettings: '"wght" 720, "wdth" 112',
                }}
              >
                {reto.titulo}
              </h1>

              {/* Marcador: premio (en --df-money) + cuenta atrás. Unidad indivisible.
                APUNTA A LA APERTURA mientras el reto no ha empezado: contar hacia el cierre de algo
                que aún no se puede hacer es decirle a la gente que se le acaba un tiempo que no ha
                empezado a correr. Cerrado ya, no hay nada que contar y el plazo queda vacío. */}
              <div className="mt-4 lg:mt-5">
                <Marcador
                  idioma={idioma}
                  cents={reto.premioCents}
                  currency={reto.prizeCurrency}
                  deadlineMs={cuenta.objetivoMs}
                  hacia={cuenta.fase === "proximamente" ? "apertura" : "cierre"}
                  textoAbreEn={tmar("abreEn")}
                  tamano="tarjeta"
                  apilarEnMovil
                  {...(cerradoEl !== undefined ? { cerradoEl } : {})}
                />
              </div>

              <dl className="mt-4 lg:mt-6">
                <dt className="text-2xs font-semibold tracking-widest text-text-dim uppercase">
                  {t("ganadores")}
                </dt>
                {ganadores.length > 0 ? (
                  <dd className="mt-1">
                    <ol data-ganadores className="space-y-1 text-sm">
                      {ganadores.map((g) => (
                        <li key={g.puesto} className="flex items-baseline gap-2">
                          <span className="w-6 shrink-0 text-text-dim tabular-nums">
                            {g.puesto}.
                          </span>
                          {g.tipo === "persona" ? (
                            <Enlace
                              href={`/u/${g.username}`}
                              className="min-w-0 truncate font-medium text-text hover:text-action"
                            >
                              {g.displayName ?? `@${g.username}`}
                            </Enlace>
                          ) : (
                            <span className="text-text-dim">{t("cuentaEliminada")}</span>
                          )}
                          {g.votos !== null ? (
                            <span
                              data-votos-ganador
                              className="ml-auto shrink-0 text-text-dim tabular-nums"
                            >
                              {t("votosGanador", { n: g.votos })}
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ol>
                  </dd>
                ) : estadoCierre !== null ? (
                  <dd
                    data-estado-cierre={estadoCierre}
                    className="mt-1 text-sm text-text"
                    role="status"
                  >
                    {t(estadoCierre)}
                  </dd>
                ) : (
                  <dd className="mt-1 text-sm text-text">
                    {t("nGanadores", { n: reto.winnersCount })}
                  </dd>
                )}
              </dl>

              {reto.descripcion ? (
                <section className="mt-4 lg:mt-6">
                  <h2 className="text-2xs font-semibold tracking-widest text-text-dim uppercase">
                    {t("descripcion")}
                  </h2>
                  <p className="mt-2 text-sm whitespace-pre-line text-text-dim">
                    {reto.descripcion}
                  </p>
                </section>
              ) : null}

              {reto.reglas ? (
                <section className="mt-4 lg:mt-6">
                  <h2 className="text-2xs font-semibold tracking-widest text-text-dim uppercase">
                    {t("reglas")}
                  </h2>
                  <p className="mt-2 text-sm whitespace-pre-line text-text-dim">{reto.reglas}</p>
                </section>
              ) : null}

              {/* Participar: invitado -> login; logueado -> modal de subida con el challengeId. Si ya
                participó (publicada o procesándose), el CTA pasa a "Reemplazar" y avisa. Con el veto
                de moderación no hay botón: lo dice el aviso de arriba. */}
              <div className="mt-5 lg:mt-8">
                {/* QUIEN SOLO MIRA (cuenta de empresa, `soloMirar`): en el sitio del botón, la razón.
                  No un botón desactivado: "Participar" es la acción de `--df-action` de esta pantalla,
                  y apagada seguiría ocupando su sitio sin hacer nada (MARCA.md, una por pantalla). */}
                {soloMirar(usuario) ? (
                  <p data-solo-mirar className="text-sm text-text-dim">
                    {(await textos("comentarios"))("soloMira")}
                  </p>
                ) : (
                  <BotonParticipar
                    challengeId={reto.id}
                    publicCode={reto.publicCode}
                    slug={reto.slug}
                    autenticado={usuario !== null}
                    activo={activo}
                    /* POR QUÉ no está activo: un reto que aún no ha abierto NO está "cerrado", y el
                     botón lo decía igual. La fase sale de la misma regla que `activo`. */
                    fase={cuenta.fase}
                    /* Con una participación VIVA —publicada o aún procesándose— subir otro vídeo la
                     REEMPLAZA (`iniciarParticipacion`, modo «reemplazo»), y el botón lo dice. Una
                     fallida no: su hueco se libera y es una participación nueva. */
                    yaParticipa={mi?.estado === "publicada" || mi?.estado === "procesando"}
                    avisoNivel={avisoNivel}
                    vetoVip={vetoVip}
                    vetoModeracion={vetoModeracion}
                    frasesIdentidad={frasesIdentidad}
                  />
                )}
                {miEstado ? (
                  <p
                    role="status"
                    className={`mt-2 text-sm ${miEstado.tono === "alarma" ? "text-alarm" : "text-text-dim"}`}
                  >
                    {t(miEstado.clave)}
                  </p>
                ) : null}
              </div>
            </div>
          </article>

          {/* PARTICIPACIONES reales (Submission+Video PUBLISHED), más votadas primero. */}
          <section className="df-rise lg:col-span-2" style={{ animationDelay: "80ms" }}>
            <h2
              className="mb-3 text-lg leading-none text-text lg:mb-4 lg:text-xl"
              style={{
                fontFamily: "var(--font-display)",
                fontVariationSettings: '"wght" 720, "wdth" 112',
              }}
            >
              {t("participaciones")}
            </h2>
            <ParticipacionesReto
              challengeId={reto.id}
              participaciones={participacionesUI}
              cursorInicial={pagina.nextCursor}
              miSubmissionId={mi?.submissionId ?? null}
              haySesion={usuario !== null}
              emailVerificado={usuario?.emailVerified != null}
              soloMirar={soloMirar(usuario)}
            />
          </section>
        </div>
      </div>
    </TextosProvider>
  );
}

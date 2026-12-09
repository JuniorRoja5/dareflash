import Link from "next/link";
import { redirect } from "next/navigation";

import { protegerPanel, requireSeccion } from "./panel-guard";
import { ICONO_SECCION } from "./panel-iconos";
import { primeraSeccionPara, seccionesPara } from "./secciones";
import { TarjetaDinero, TarjetaMetrica } from "./tarjetas";
import { numeroPanel } from "@/app/panel/formato-panel";
import { MARCA } from "@/config/marca";

export const metadata = { title: "Panel" };
export const dynamic = "force-dynamic";

/**
 * RESUMEN del panel (portada del dashboard). TODAS las cifras salen de una consulta de verdad: no
 * queda un solo "próximamente" aquí.
 *
 * ┌─ POR QUÉ CAMBIÓ ──────────────────────────────────────────────────────────────────────────────┐
 * │ Esta pantalla era casi solo navegación: cuatro recuentos de inventario (retos y usuarios) y   │
 * │ una tarjeta "Premios pagados · Fase 7" que siguió ahí DESPUÉS de construirse el monedero —o    │
 * │ sea, diciendo "aún no se mide" sobre algo que ya se medía—. Un placeholder que sobrevive a su │
 * │ fase miente igual que una cifra inventada, y encima parece honesto.                           │
 * │                                                                                               │
 * │ El orden de los bloques es la decisión: primero LO QUE PIDE UNA DECISIÓN (retiradas por       │
 * │ revisar, denuncias sin mirar, empates sin resolver), después el DINERO, y al final el         │
 * │ inventario. Una portada de operación no se abre con el total histórico de nada.               │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * EL RESUMEN ES DEL ADMINISTRADOR (son métricas de negocio, dinero incluido), pero `/panel` es la
 * puerta por la que entra todo el mundo: un moderador que escribe la dirección no puede toparse con
 * un 404 en su propia herramienta, así que se le lleva a su primera sección ANTES de que esto se
 * renderice. Después, el guard de la sección (ADMIN) se aplica igual que en cualquier otra página.
 * Por eso aquí no hay ni un `if (role === …)`: el rol lo decide la lista de secciones, no la vista.
 */
export default async function ResumenPage() {
  const quienMira = await protegerPanel();
  const destino = primeraSeccionPara(quienMira.role);
  if (destino !== null && destino !== "/panel") redirect(destino);
  await requireSeccion("/panel");

  const { prisma } = await import("@/server/db/client");
  const { metricasDinero, metricasPanel } = await import("@/server/services/panel-metricas");
  const { pendientesPanel } = await import("@/server/services/pendientes-panel");
  // LAS DOS, Y POR SEPARADO. El dinero es una llamada explícita desde una pantalla que YA ha pasado
  // el guard de ADMIN (arriba): un moderador no llega aquí, lo desvía `primeraSeccionPara`.
  // Y lo pendiente sale de `pendientesPanel`, la MISMA función que pinta la insignia de la barra y el
  // total de la cabecera: las tres cifras no pueden discrepar.
  const [m, dinero, pendientes] = await Promise.all([
    metricasPanel(prisma),
    metricasDinero(prisma),
    pendientesPanel(prisma, quienMira.role),
  ]);

  // Los accesos que se pintan son los que ese rol alcanza (aunque aquí, hoy, siempre sea el admin).
  const secciones = seccionesPara(quienMira.role).filter((s) => s.href !== "/panel");

  return (
    <div className="df-rise space-y-10">
      <div>
        <h1
          className="text-2xl leading-none text-text"
          style={{
            fontFamily: "var(--font-display)",
            fontVariationSettings: '"wght" 720, "wdth" 112',
          }}
        >
          Resumen
        </h1>
        <p className="mt-2 text-sm text-text-dim">Vista general de la administración de {MARCA}.</p>
      </div>

      {/* ┌─ LO QUE PIDE UNA DECISIÓN, ARRIBA ──────────────────────────────────────────────────────┐
          │ Una portada de panel que empieza por "retos en total" cuenta el inventario; esto empieza │
          │ por la COLA: empresas por verificar, retiradas que esperan una firma, denuncias sin      │
          │ revisar, empates sin resolver. Lo que, si nadie lo mira hoy, alguien nota mañana.        │
          └─────────────────────────────────────────────────────────────────────────────────────────┘ */}
      <section>
        <h2 className="mb-3 text-sm font-semibold tracking-widest text-text-dim uppercase">
          Pendiente de ti
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {/* PRIMERA, porque es la que bloquea a alguien de FUERA: una empresa que se registró y no
              puede hacer nada hasta que la miremos. Lleva a la cola YA FILTRADA por pendientes. */}
          <TarjetaMetrica
            valor={pendientes.empresas}
            etiqueta="Empresas por verificar"
            nota="Esperan una revisión a mano"
            href="/panel/empresas?estado=PENDIENTE"
          />
          {/* SEGUNDA, por lo mismo: una empresa esperando a que decidamos su reto. */}
          <TarjetaMetrica
            valor={pendientes.propuestas}
            etiqueta="Retos propuestos por revisar"
            nota="Los propone una empresa; no se publica nada sin ti"
            href="/panel/propuestas?estado=PENDIENTE"
          />
          {/* PV3b: las verificaciones de identidad. Solo lectura (se deciden en la consola de Didit),
              pero alguien tiene que mirarlas: cada una lleva a su pestaña de la lista. */}
          <TarjetaMetrica
            valor={pendientes.verificacionesEnRevision}
            etiqueta="Verificaciones en revisión"
            nota="Didit las ha mandado a revisión manual"
            href="/panel/verificaciones?filtro=REVISION"
          />
          <TarjetaMetrica
            valor={pendientes.verificacionesIncidencias}
            etiqueta="Incidencias de verificación"
            nota="Atascadas, sin borrar en Didit o de menores"
            href="/panel/verificaciones?filtro=INCIDENCIAS"
          />
          {/* PV4: un titular que no coincide con el documento no cobra hasta que alguien lo mire. */}
          <TarjetaMetrica
            valor={pendientes.titularesPorRevisar}
            etiqueta="Titulares por revisar"
            nota="No coinciden con el nombre del documento"
            href="/panel/monedero/titulares"
          />
          {/* PCK: un método que el worker no pudo descifrar no cobra; si nadie lo cuenta, nadie se entera. */}
          <TarjetaMetrica
            valor={pendientes.metodosIlegibles}
            etiqueta="Métodos de cobro ilegibles"
            nota="No se pueden descifrar; no se cobra con ellos"
          />
          <TarjetaMetrica
            valor={dinero.retiradasPendientes}
            etiqueta="Retiradas por revisar"
            nota="Esperan una decisión"
          />
          <TarjetaMetrica
            valor={m.denunciasAbiertas}
            etiqueta="Denunciado sin revisar"
            nota="Objetos distintos, no denuncias"
          />
          <TarjetaMetrica
            valor={m.retosEmpatePendiente}
            etiqueta="Empates por resolver"
            nota="Retos cerrados esperando ganador"
          />
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold tracking-widest text-text-dim uppercase">
          Dinero
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {/* LAS DOS NO SE SUMAN y la nota lo dice: lo que está en los monederos todavía no se ha
              pedido, y lo que está en curso ya salió de ellos. Presentarlas juntas sin decirlo
              invitaría a sumar dos cifras que no son partes de la misma. */}
          <TarjetaDinero
            cents={dinero.retiradasEnCursoCents}
            etiqueta="Por transferir"
            nota={`${numeroPanel(dinero.retiradasEnCurso)} retiradas en curso`}
          />
          <TarjetaDinero
            cents={dinero.monederosCents}
            etiqueta="En los monederos"
            nota="Saldo sin pedir todavía"
          />
          <TarjetaDinero cents={dinero.pagadoCents} etiqueta="Pagado" nota="Histórico" />
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold tracking-widest text-text-dim uppercase">
          Plataforma
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
          {/* ABIERTOS ≠ PUBLICADOS, y la nota lo dice: `status` es lo que el admin quiso, y ahí
              dentro hay retos programados y retos cuyo plazo ya venció. Pintar solo "Publicados"
              hacía creer que ese número era lo que la gente ve. */}
          <TarjetaMetrica valor={m.retosAbiertos} etiqueta="Retos abiertos" nota="Ahora mismo" />
          <TarjetaMetrica
            valor={m.retosPublicados}
            etiqueta="Publicados"
            nota="Incluye programados"
          />
          <TarjetaMetrica valor={m.retosBorradores} etiqueta="Borradores" />
          <TarjetaMetrica valor={m.retosTotal} etiqueta="Retos en total" />
          <TarjetaMetrica valor={m.usuarios} etiqueta="Usuarios registrados" />
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold tracking-widest text-text-dim uppercase">
          Secciones
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {secciones.map((s) => {
            const Icono = ICONO_SECCION[s.href];
            return (
              <li key={s.href}>
                <Link
                  href={s.href}
                  className="flex h-full gap-3 rounded-sm border border-line bg-surface/60 p-4 transition-colors duration-150 ease-mechanical hover:bg-surface"
                >
                  {Icono ? <Icono className="mt-0.5 shrink-0 text-text-dim" /> : null}
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-text">{s.label}</span>
                      {s.fase !== null ? (
                        <span className="rounded-full border border-line px-2 py-0.5 text-2xs font-semibold tracking-widest text-text-dim uppercase">
                          Fase {s.fase}
                        </span>
                      ) : null}
                    </span>
                    <span className="mt-1 block text-sm text-text-dim">{s.descripcion}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

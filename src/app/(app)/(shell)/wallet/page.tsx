import { TextoConSoporte } from "@/components/soporte";
import { apartarCuentaEmpresa } from "@/server/auth/solo-participante";
import { redirigir } from "@/server/redirigir";

import { TextosProvider } from "@/components/textos-provider";
import { PasosKeyset } from "@/components/ui/pasos-keyset";
import { AvisoVerificacion } from "@/components/verificacion/aviso-verificacion";
import { SELECT_IDENTIDAD } from "@/lib/identidad-verificada";
import { entradaIdentidad } from "@/lib/verificacion-vista";
import {
  CLAVES_SOLICITUDES,
  conservarParaMovimientos,
  conservarParaSolicitudes,
  FILAS_POR_PAGINA_MONEDERO,
  leerPaginasMonedero,
} from "@/lib/paginas-monedero";
import { ESTADOS_RETIRADA_EN_CURSO, puedePedirCobro } from "@/lib/retirada";
import { textos, textosClienteDeLaPeticion } from "@/textos/servidor";

import { HeroMonedero } from "./hero-monedero";
import { HistorialRetiradas } from "./historial-retiradas";
import { InformacionCobro } from "./informacion-cobro";
import { MetodosDeCobro } from "./metodos-de-cobro";
import { MovimientosMonedero } from "./movimientos-monedero";
import { PedirCobro } from "./pedir-cobro";

export async function generateMetadata() {
  return { title: (await textos("titulos"))("monedero") };
}
// Depende del SALDO, que cambia con cada cierre de reto. Nunca cacheada.
export const dynamic = "force-dynamic";

/**
 * MI MONEDERO — el saldo, dónde cobrar y las solicitudes.
 *
 * ┌─ POR QUÉ SE ENTRA POR EL PERFIL Y NO POR LA BARRA ────────────────────────────────────────────┐
 * │ Estuvo un rato como destino de la nav y era un sitio equivocado: la barra es para lo que se   │
 * │ hace a menudo, y cobrar no es eso —con suerte, una vez al mes—. Vive donde una persona busca  │
 * │ la configuración de su cuenta. Lo que no cambia es por qué NO está dentro de /puntos: puntos  │
 * │ y dinero son dos ledgers que no se convierten entre sí, y juntarlos invita a preguntar        │
 * │ cuántos puntos son un euro.                                                                   │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * ┌─ HAY UNA SOLA PUERTA, Y ES LA DE PEDIR EL COBRO ──────────────────────────────────────────────┐
 * │ DÓNDE COBRAR se enseña SIEMPRE, también con el saldo a cero. La primera versión lo escondía   │
 * │ tras `saldo > 0` razonando que "pedirle el IBAN a quien no tiene dinero es pedirle un dato    │
 * │ para nada", y el razonamiento estaba del revés: guardar un método NO mueve dinero, así que    │
 * │ esconderlo solo consigue que la primera vez que alguien gana se encuentre con DOS pasos —     │
 * │ configurar y pedir— justo en el momento en que quiere cobrar. Dejarlo listo antes es          │
 * │ exactamente lo que una persona con saldo cero puede hacer de útil en esta pantalla.           │
 * │                                                                                               │
 * │ Lo que sí es una puerta es PEDIR EL COBRO: hace falta llegar al mínimo Y tener algún método   │
 * │ guardado (sin método, el formulario diría "elige uno" sobre una lista vacía).                 │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * LA PUERTA DEL MÍNIMO ES DE VERDAD: por debajo no se pinta el formulario Y la ruta rechaza igual
 * —las dos leen `RETIRADA_MINIMA_CENTS`, la vista a través de `puedePedirCobro`—. Esconder un botón
 * no es una regla.
 */
export default async function WalletPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await apartarCuentaEmpresa();
  const { requireVerifiedUser, AuthError } = await import("@/server/auth/rbac");
  const { prisma } = await import("@/server/db/client");
  const { misMovimientosMonedero, misRetiradas } = await import("@/server/services/retirada");
  const { misMetodosPago } = await import("@/server/services/metodos-pago");
  const { tieneDescuadreAbierto } = await import("@/server/services/reconciliacion-saldos");

  let userId: string;
  try {
    userId = (await requireVerifiedUser()).userId;
  } catch (e) {
    if (e instanceof AuthError) return redirigir("/entrar?siguiente=/wallet");
    throw e;
  }

  // El idioma y la zona de quien mira (Fase 11): importes y fechas salen de `lib/formato`.
  const { idiomaDeLaPeticion, zonaDeLaPeticion } = await import("@/server/formato-peticion");
  const [idioma, zona] = await Promise.all([idiomaDeLaPeticion(), zonaDeLaPeticion()]);

  const usuario = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    // La verificación de identidad (PV3b) va en ESTA consulta: el aviso previo no cuesta ninguna más.
    select: { walletBalanceCents: true, ...SELECT_IDENTIDAD },
  });
  const saldo = usuario.walletBalanceCents;
  const { configIdentidad } = await import("@/server/identidad-verificada");
  // LA PUERTA DE COBRO CERRADA PARA ESTA PERSONA (PV3b): sin verificar, menor o con el documento en
  // otra cuenta viva (PDC). Entonces no se pinta NADA que lleve a escribir un IBAN ni a pedir el
  // cobro: la UI no invita a lo que el servidor va a rechazar (`COBRO_REQUIERE_VERIFICACION` se queda como red, no como camino). Con la puerta apagada,
  // verificada o `NO_DISPONIBLE` (entrada «NADA»), todo como siempre.
  const entrada = entradaIdentidad(usuario, configIdentidad());
  const cobroCerrado =
    entrada === "SIN_VERIFICAR" || entrada === "MENOR" || entrada === "DUPLICADA";
  // DÓNDE ESTÁ CADA LISTA (PU1): cada una con sus parámetros, así que pasar de página en una no
  // mueve la otra. Ver `lib/paginas-monedero`.
  const paginas = leerPaginasMonedero(await searchParams);

  const [metodos, historial, movimientos, porEstado, saldoEnRevision] = await Promise.all([
    misMetodosPago(prisma, userId, usuario.identidadAprobadaId),
    // UNA PÁGINA del histórico, la que dice la URL, por keyset. Se REEMPLAZA al pasar de página,
    // no se acumula: traerlo entero —o ir sumando— es una pantalla cada vez más lenta.
    misRetiradas(prisma, userId, {
      cursor: paginas.solicitudes.cursor,
      limite: FILAS_POR_PAGINA_MONEDERO,
    }),
    // DE DÓNDE SALE EL SALDO. Desde que el equipo puede ajustarlo a mano, el dinero puede cambiar
    // sin que ninguna solicitud lo explique: un saldo que se mueve solo parece un error.
    misMovimientosMonedero(prisma, userId, {
      cursor: paginas.movimientos.cursor,
      limite: FILAS_POR_PAGINA_MONEDERO,
    }),
    // LAS DOS CIFRAS DEL HERO, DE UNA CONSULTA Y SOBRE TODO EL HISTORIAL. Sumarlas en memoria a
    // partir de `misRetiradas` daría un número que parece total y solo cuenta una página, que es
    // peor que no ponerlo: una cifra de dinero equivocada no se distingue de una correcta mirándola.
    prisma.withdrawal.groupBy({
      by: ["status"],
      where: { userId },
      _sum: { amountCents: true },
    }),
    // UN DESCUADRE ABIERTO (PRC): la retirada lo rechaza dentro de su transacción; aquí solo se evita
    // pintar un formulario que va a fallar. Una lectura por índice.
    tieneDescuadreAbierto(prisma, userId),
  ]);

  const sumaDe = (estados: readonly string[]): number =>
    porEstado
      .filter((g) => estados.includes(g.status))
      .reduce((t, g) => t + (g._sum.amountCents ?? 0), 0);

  // LA MISMA FUNCIÓN PURA QUE DEFINE LA REGLA, no una comparación escrita otra vez aquí: así la
  // vista y el servidor no pueden discrepar sobre dónde está el mínimo.
  const llegaAlMinimo = puedePedirCobro(saldo);
  // EL TITULAR (PV4): solo se cobra con un método COMPROBADO contra la identidad. Los pendientes de
  // revisión se ven en «Dónde cobrar» con su etiqueta, pero no se ofrecen para pedir el cobro (el
  // servidor los rechazaría con TITULAR_SIN_COMPROBAR).
  // Y COMPLETO (PCI): un IBAN de antes de Wise sin moneda ni dirección se ve en «Dónde cobrar» con su
  // aviso y su botón de completar, pero no se ofrece (el servidor lo rechazaría con METODO_INCOMPLETO).
  const cobrables = metodos.filter((m) => m.comprobacion === "COMPROBADO" && m.completo);
  const soloPendientes =
    cobrables.length === 0 && metodos.some((m) => m.comprobacion === "PENDIENTE");
  const soloIncompletos = cobrables.length === 0 && metodos.some((m) => !m.completo);
  const [t, tapi, tcobros, textosCobros] = await Promise.all([
    textos("monedero"),
    textos("api"),
    textos("cobros"),
    textosClienteDeLaPeticion(["cobros", "verificacion"] as const),
  ]);

  // DOS COLUMNAS EN ESCRITORIO (participante-diseno-wallet-puntos): a la izquierda lo que se HACE
  // —el saldo, pedir el cobro, dónde cobrar—; a la derecha lo que se CONSULTA —cómo funciona,
  // tus solicitudes, los movimientos—. En móvil se apilan en ese mismo orden, así que el saldo y
  // «Pedir cobro» quedan arriba y a mano. Solo cambia la disposición: ni una regla, ni un importe,
  // ni un texto de cobro.
  return (
    <TextosProvider textos={textosCobros}>
      <div className="df-rise mx-auto w-full max-w-6xl px-4 py-8 lg:px-8 lg:py-12 xl:grid xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] xl:items-start xl:gap-10">
        <div className="min-w-0 space-y-8">
          <HeroMonedero
            saldoCents={saldo}
            idioma={idioma}
            // DERIVADO de la máquina de estados (`en curso` = lo que no es final), no una lista escrita
            // aquí: una segunda lista de estados es una lista libre de discrepar, y lo que contaría mal
            // es dinero.
            enRevisionCents={sumaDe(ESTADOS_RETIRADA_EN_CURSO)}
            cobradoCents={sumaDe(["PAID"])}
            // Sin NINGÚN movimiento: en la primera página y vacía. Una página posterior ya dice que los
            // hay. Sin consulta extra: es la lista que ya se pide.
            sinMovimientos={paginas.movimientos.cursor === null && movimientos.items.length === 0}
          />

          {/* PEDIR EL COBRO: al llegar al mínimo Y con algún método guardado. Sin método no hay a dónde
            mandarlo, así que el formulario diría "elige uno" sobre una lista vacía. Va pegado al
            saldo: es la acción de la pantalla. */}
          {llegaAlMinimo && cobrables.length > 0 && !cobroCerrado && !saldoEnRevision ? (
            <PedirCobro saldoCents={saldo} metodos={cobrables} />
          ) : null}
          {/* SU SALDO EN REVISIÓN (PRC): la misma frase que diría la API, en el sitio de pedir el cobro.
            Sin botón: no hay nada que la persona tenga que hacer. */}
          {saldoEnRevision && !cobroCerrado ? (
            <p
              data-saldo-en-revision
              role="status"
              className="rounded-sm border border-line bg-surface/60 p-5 text-sm text-text backdrop-blur-md"
            >
              {tapi("saldoEnRevision")}
            </p>
          ) : null}
          {llegaAlMinimo && soloPendientes && !cobroCerrado ? (
            <p
              data-solo-pendientes
              role="status"
              className="rounded-sm border border-line bg-surface/60 p-5 text-sm text-text backdrop-blur-md"
            >
              {tcobros("soloPendientes")}
            </p>
          ) : null}
          {llegaAlMinimo && soloIncompletos && !cobroCerrado ? (
            <p
              data-solo-incompletos
              role="status"
              className="rounded-sm border border-line bg-surface/60 p-5 text-sm text-text backdrop-blur-md"
            >
              {tcobros("soloIncompletos")}
            </p>
          ) : null}

          {/* EL AVISO PREVIO (PV3b): ocupa el sitio de pedir el cobro y de escribir un IBAN. La misma
            frase que diría la API. Sin verificar, con su botón a /verificacion; menor, el bloqueo
            definitivo, sin botón (verificarse otra vez no lo cambia). */}
          {cobroCerrado ? (
            <section
              data-aviso-previo-cobro={entrada}
              className="rounded-sm border border-line bg-surface/60 p-5 backdrop-blur-md"
            >
              {entrada === "MENOR" ? (
                <p role="status" className="text-sm text-text">
                  <TextoConSoporte texto={tapi("identidadNoHabilitada")} caso="IDENTIDAD" />
                </p>
              ) : entrada === "DUPLICADA" ? (
                <p role="status" className="text-sm text-text">
                  <TextoConSoporte texto={tapi("documentoEnOtraCuenta")} caso="IDENTIDAD" />
                </p>
              ) : (
                <AvisoVerificacion
                  mensaje={tapi("cobroRequiereVerificacion")}
                  siguiente="/wallet"
                />
              )}
            </section>
          ) : null}

          {/* DÓNDE COBRAR: SIEMPRE, saldo o no. Guardar un método no mueve dinero y dejarlo listo de
            antemano es lo único útil que se puede hacer aquí con el monedero vacío. Con el cobro
            cerrado, solo los métodos que ya había (para verlos o borrarlos), y nada si no hay. */}
          {cobroCerrado && metodos.length === 0 ? null : (
            <MetodosDeCobro metodos={metodos} saldoCents={saldo} soloLectura={cobroCerrado} />
          )}
        </div>

        <div className="mt-10 min-w-0 space-y-10 xl:mt-0">
          <InformacionCobro idioma={idioma} />

          <section aria-labelledby="tus-solicitudes">
            <h2 id="tus-solicitudes" className="font-medium text-text">
              {t("solicitudes")}
            </h2>
            {historial.items.length === 0 && paginas.solicitudes.cursor !== null ? (
              <p className="mt-3 text-sm text-text-dim">{t("solicitudesVacioPosterior")}</p>
            ) : (
              <HistorialRetiradas filas={historial.items} />
            )}
            {/* FUERA del `if` de la lista: en una página posterior vacía, «Anterior» sigue aquí. */}
            <PasosKeyset
              base="/wallet"
              aqui={paginas.solicitudes}
              proximoCursor={historial.nextCursor}
              filtro={conservarParaSolicitudes(paginas)}
              claves={CLAVES_SOLICITUDES}
              ancla="tus-solicitudes"
              etiqueta={t("paginasSolicitudes")}
            />
          </section>

          <MovimientosMonedero
            movimientos={movimientos.items}
            proximoCursor={movimientos.nextCursor}
            aqui={paginas.movimientos}
            conservar={conservarParaMovimientos(paginas)}
            idioma={idioma}
            zona={zona}
          />
        </div>
      </div>
    </TextosProvider>
  );
}

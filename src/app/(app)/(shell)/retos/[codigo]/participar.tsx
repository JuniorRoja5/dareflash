"use client";

import { TextoConSoporte } from "@/components/soporte";
import { useState } from "react";
import { useNavegar } from "@/components/enlace";
import { AvisoVerificacion } from "@/components/verificacion/aviso-verificacion";
import { getJson } from "@/lib/cliente-http";
import type { MotivoIdentidad } from "@/lib/identidad-verificada";
import type { FrasesIdentidadApi } from "@/lib/verificacion-vista";
import { useRouter } from "next/navigation";

import { Boton } from "@/components/ui/boton";
import { RELLENO_VIP } from "@/components/ui/logic";
import { useTextos } from "@/components/textos-provider";
import type { FaseReto } from "@/lib/reto-ventana";
import { ModalSubida } from "@/app/(app)/(shell)/crear/modal-subida";

import { enlaceEntrarParaParticipar, rutaCanonicaReto } from "../participar-logica";

/**
 * BOTÓN "Participar" del detalle del reto. Invitado -> a /entrar con `?siguiente=` al reto (vuelve tras
 * entrar). Logueado -> abre el `ModalSubida` reutilizable con el `challengeId` (participación). Si el
 * reto ya no está abierto, botón deshabilitado honesto. Tras subir, refresca (la participación aparece
 * cuando el worker publique el vídeo). La 1ª participación reserva el hueco (unique); si ya participó,
 * el modal gestiona el reemplazo.
 */
export function BotonParticipar({
  challengeId,
  publicCode,
  slug,
  autenticado,
  activo,
  fase = "cerrado",
  yaParticipa = false,
  avisoNivel = null,
  vetoVip = false,
  vetoModeracion = false,
  frasesIdentidad = null,
}: {
  challengeId: string;
  publicCode: string;
  slug: string;
  autenticado: boolean;
  activo: boolean;
  /**
   * POR QUÉ no está activo. `activo` es un sí/no y el "no" tapaba dos cosas muy distintas: un reto
   * que ya cerró y uno que TODAVÍA NO HA ABIERTO. A los dos se les decía "Reto cerrado", que para
   * el segundo es sencillamente falso — y en el botón que existe para que la gente participe.
   */
  fase?: FaseReto;
  /**
   * Si ya tiene una participación VIVA (publicada o procesándose), el CTA pasa a "Reemplazar" y avisa
   * de que sustituye a la anterior (PQA-2): antes, con el vídeo aún procesándose, decía «Participar».
   */
  yaParticipa?: boolean;
  /**
   * Copy del veto por NIVEL, ya resuelto en el servidor con la regla compartida, o `null` si entra.
   * Llega hecho —no la clave del nivel— para que esta pantalla no tenga una segunda forma de decidir
   * quién puede: aquí solo se pinta. La autoridad es el endpoint, que vuelve a comprobarlo.
   */
  avisoNivel?: string | null;
  /**
   * El reto es EXCLUSIVO de VIP Mythic y quien mira no lo es. Lo resuelve el servidor por el
   * chokepoint (`esVipActivo`); aquí llega decidido, como el de nivel.
   */
  vetoVip?: boolean;
  /**
   * Moderación retiró su participación en este reto (PQA-2): no puede volver, así que no hay botón. El
   * porqué lo dice la ficha ARRIBA del todo; aquí, nada que pulsar para que el servidor lo rechace.
   */
  vetoModeracion?: boolean;
  /**
   * LA PUERTA DE IDENTIDAD AL ENTRAR A PARTICIPAR (PV3). Con la puerta ENCENDIDA, el servidor manda
   * las frases de la API (y entonces, al pulsar, se pregunta a `GET /api/verificacion/estado` ANTES de
   * elegir el vídeo); apagada, `null` y no se pregunta nada: el botón hace lo de siempre. Quién tiene
   * que verificarse lo dice SIEMPRE el servidor (`puerta`), nunca una constante del cliente. La
   * autoridad sigue siendo `upload-credential`.
   */
  frasesIdentidad?: FrasesIdentidadApi | null;
}) {
  const router = useRouter();
  const navegar = useNavegar();
  const t = useTextos("participar");
  const [abierto, setAbierto] = useState(false);
  const [puerta, setPuerta] = useState<MotivoIdentidad | null>(null);
  const [comprobando, setComprobando] = useState(false);

  /**
   * Al entrar a participar: con la puerta encendida, primero la identidad. Si el servidor dice que no
   * pasa, se cuenta aquí (y no después de elegir un vídeo de 200 MB); si dice que sí, o si la pregunta
   * falla, se abre la subida y decide `upload-credential`, que es la autoridad.
   */
  const entrarAParticipar = async () => {
    if (!frasesIdentidad) {
      setAbierto(true);
      return;
    }
    setComprobando(true);
    const r = await getJson<{ puerta?: MotivoIdentidad | null }>("/api/verificacion/estado").catch(
      () => null,
    );
    setComprobando(false);
    const motivo = r?.ok ? (r.data.puerta ?? null) : null;
    if (motivo) setPuerta(motivo);
    else setAbierto(true);
  };

  if (vetoModeracion) return null;

  if (!activo) {
    return (
      <Boton variante="principal" disabled className="w-full py-3.5">
        {fase === "proximamente" ? t("aunNoHaAbierto") : t("retoCerrado")}
      </Boton>
    );
  }

  // CANDADO POR NIVEL. El reto se ve entero —no se esconde a nadie—, pero el CTA dice por qué no se
  // puede y qué falta. Deshabilitado y con el motivo al lado: un botón que se pulsa y devuelve un
  // error del servidor es peor que uno que explica.
  //
  // VA ANTES QUE EL DEL VIP A PROPÓSITO, y el orden es el mismo que aplica el servidor: a quien le
  // faltan las DOS cosas se le dice la que no cuesta dinero. Al revés, le venderíamos una
  // suscripción para que se encontrara, nada más pagarla, con una pared que ya estaba ahí.
  if (avisoNivel) {
    return (
      <>
        <Boton variante="principal" disabled className="w-full py-3.5">
          {t("nivelInsuficiente")}
        </Boton>
        <p role="status" className="mt-2 text-sm text-text-dim">
          {avisoNivel}
        </p>
      </>
    );
  }

  // RETO EXCLUSIVO Y QUIEN MIRA NO ES VIP. Aquí el CTA NO se deshabilita: hay algo que hacer, y es
  // ir a /vip. Un botón muerto diría "no puedes" y se callaría lo único útil. En ORO y no en
  // `--df-action`, como toda puerta al VIP (ver `ACENTO_VIP`).
  if (vetoVip) {
    return (
      <>
        <Boton href="/vip" variante="fantasma" className="w-full py-3.5" style={RELLENO_VIP}>
          {t("hazteVip")}
        </Boton>
        <p role="status" className="mt-2 text-sm text-text-dim">
          {t("soloVip")}
        </p>
      </>
    );
  }

  // LA PUERTA DE IDENTIDAD DIJO QUE NO (PV3). Sin verificar: la frase de la API y el botón a
  // /verificacion, que vuelve a este reto; ocupa el sitio de «Participar», así que es el principal. Menor
  // o no disponible: solo la frase, no hay nada que hacer.
  if (puerta && frasesIdentidad) {
    return puerta === "SIN_VERIFICAR" ? (
      <AvisoVerificacion
        mensaje={frasesIdentidad.requerida}
        siguiente={rutaCanonicaReto(publicCode, slug)}
        principal
      />
    ) : (
      <p role="status" data-aviso-verificacion className="text-sm text-text">
        <TextoConSoporte
          texto={
            puerta === "MENOR"
              ? frasesIdentidad.menor
              : puerta === "DOCUMENTO_EN_OTRA_CUENTA"
                ? frasesIdentidad.duplicada
                : frasesIdentidad.noDisponible
          }
          caso="IDENTIDAD"
        />
      </p>
    );
  }

  return (
    <>
      <Boton
        variante="principal"
        className="w-full py-3.5"
        disabled={comprobando}
        aria-busy={comprobando}
        onClick={() =>
          autenticado
            ? void entrarAParticipar()
            : navegar.push(enlaceEntrarParaParticipar(publicCode, slug))
        }
      >
        {yaParticipa ? t("reemplazar") : t("participar")}
      </Boton>
      {yaParticipa ? (
        <p data-aviso-reemplazo className="mt-2 text-sm text-text-dim">
          {t("avisoReemplazo")}
        </p>
      ) : null}
      {abierto ? (
        <ModalSubida
          challengeId={challengeId}
          siguienteSiPideVerificacion={rutaCanonicaReto(publicCode, slug)}
          onCerrar={() => setAbierto(false)}
          onSubido={() => router.refresh()}
        />
      ) : null}
    </>
  );
}

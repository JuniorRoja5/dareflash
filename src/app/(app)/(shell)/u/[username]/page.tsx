import { notFound } from "next/navigation";
import { z } from "zod";

import { soloMirar } from "@/lib/solo-mirar";
import { USERNAME_MAX_URL } from "@/server/puerta-recurso";

import { PerfilVista } from "../../perfil/perfil-vista";

export const dynamic = "force-dynamic";

/** El username de la URL, validado. Un valor absurdo -> 404 (no se consulta la BD con basura). */
const ParamsSchema = z.object({ username: z.string().min(1).max(USERNAME_MAX_URL) });

/**
 * EL TÍTULO ES EL DE LA PERSONA (PQA): «<nombre> (@handle) · <marca>», o «@handle · <marca>» sin
 * nombre visible. Antes era «@<lo que dijera la URL>», también para un handle que no existe. Sale del
 * perfil que ya cargó la puerta (`cache()`): ninguna consulta más. Si no se sirve, nada: manda el 404.
 */
export async function generateMetadata({ params }: { params: Promise<{ username: string }> }) {
  const parsed = ParamsSchema.safeParse(await params);
  if (!parsed.success) return {};
  const { perfilDeLaPeticion } = await import("@/server/puerta-recurso");
  const perfil = await perfilDeLaPeticion(parsed.data.username);
  if (!perfil) return {};
  return {
    title: perfil.displayName
      ? `${perfil.displayName} (@${perfil.username})`
      : `@${perfil.username}`,
  };
}

/**
 * /u/[username] — perfil PÚBLICO de otro usuario. NO requiere sesión (es público). Devuelve SOLO
 * campos públicos (via `perfilPublicoPorUsername`): cambiar el username en la URL nunca revela email,
 * fecha de nacimiento, saldos privados ni el hash de nadie. Usuario inexistente/borrado/baneado -> 404.
 */
export default async function PerfilPublicoPage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const parsed = ParamsSchema.safeParse(await params);
  if (!parsed.success) notFound();
  const { username } = parsed.data;

  const { prisma } = await import("@/server/db/client");
  // La MISMA consulta que ya hizo la puerta del armazon (`cache()` por peticion): no se repite.
  const { perfilDeLaPeticion } = await import("@/server/puerta-recurso");
  const { firmarReproduccion } = await import("@/server/services/reproduccion-servidor");

  const perfil = await perfilDeLaPeticion(username);
  if (!perfil) notFound();

  // La marca VIP, DESPUÉS de saber que el perfil existe: preguntarla antes gastaría una consulta
  // por cada visita a un handle que no lleva a ningún sitio. Es la de uno porque esto es uno.
  const { esVipActivoDe } = await import("@/server/services/vip");
  const { getCurrentUser } = await import("@/server/auth/current-user");
  const esVip = await esVipActivoDe(prisma, perfil.id);

  // Y SI QUIEN MIRA ES VIP, que es OTRA pregunta: la de arriba habla del dueño del perfil (su
  // sello y su color), esta de si el visitante puede dar un toque. Solo se consulta habiendo
  // sesión y si el perfil no es el suyo — un invitado no tiene de dónde ser VIP, y a uno mismo no
  // se toca. El botón que esto enciende es comodidad; quien decide es el servidor.
  // Quien SOLO MIRA (cuenta de empresa, `soloMirar`) no toca: hoy no podría ser VIP de todos modos,
  // pero la regla de "no se ofrecen controles de participación" es una, y no depende de esa casualidad.
  const yo = await getCurrentUser();
  const { idiomaDeLaPeticion } = await import("@/server/formato-peticion");
  const idioma = await idiomaDeLaPeticion();
  const puedeTocar =
    yo && !soloMirar(yo) && yo.userId !== perfil.id
      ? await esVipActivoDe(prisma, yo.userId)
      : false;

  const videos = perfil.videos.map((v) => ({
    id: v.id,
    title: v.title,
    poster: firmarReproduccion(v.bunnyVideoId, v.thumbnailFileName).poster,
    categoria: v.categoria,
  }));

  return (
    <PerfilVista
      idioma={idioma}
      displayName={perfil.displayName}
      handle={perfil.username}
      imagen={perfil.image}
      bio={perfil.bio}
      website={perfil.website}
      instagram={perfil.instagram}
      youtube={perfil.youtube}
      puntos={perfil.pointsBalance}
      retosGanados={perfil.retosGanados}
      totalVideos={perfil.totalVideos}
      videos={videos}
      videosCursor={perfil.videosCursor}
      videosUrl={`/api/perfiles/${encodeURIComponent(perfil.username)}/videos`}
      esPropio={false}
      esVip={esVip}
      colorNombre={perfil.colorNombre}
      puedeTocar={puedeTocar}
      userId={perfil.id}
    />
  );
}

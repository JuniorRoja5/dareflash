import { apartarCuentaEmpresa } from "@/server/auth/solo-participante";
import { redirigir } from "@/server/redirigir";
import { textos } from "@/textos/servidor";

import { PerfilVista } from "./perfil-vista";

export async function generateMetadata() {
  return { title: (await textos("titulos"))("perfil") };
}
export const dynamic = "force-dynamic";

/**
 * /perfil — MI perfil (el de la SESIÓN). Server Component: resuelve el usuario por la COOKIE (nunca por
 * un id del cliente) y consulta sus datos reales (displayName/username, puntos -> nivel). A diferencia
 * del perfil público de otros, aquí la rejilla incluye los vídeos EN PROCESO/FALLIDOS con su ESTADO
 * (via `miPerfil`, camino separado del público). Sin sesión -> a /entrar. Solo se firma el póster de
 * los vídeos PUBLICADOS (los no publicados aún no tienen reproducción — eso es otra pieza).
 */
export default async function PerfilPage() {
  await apartarCuentaEmpresa();
  const { getCurrentUser } = await import("@/server/auth/current-user");
  const user = await getCurrentUser();
  const { idiomaDeLaPeticion } = await import("@/server/formato-peticion");
  const idioma = await idiomaDeLaPeticion();
  if (!user) return redirigir("/entrar");

  const { prisma } = await import("@/server/db/client");
  const { miPerfil } = await import("@/server/services/perfil");
  const { firmarReproduccion } = await import("@/server/services/reproduccion-servidor");

  // La racha solo en el perfil PROPIO: no entra en el DTO público (`perfil.ts`), así que mirar el
  // perfil de otro no dice cuántos días seguidos lleva. Es su actividad, no su escaparate.
  const { rachaDe } = await import("@/server/services/racha");
  // UN perfil es UNA persona: aquí la pregunta de uno es la correcta. El lote (`vipsActivosEntre`)
  // es para las listas, donde preguntar por fila serían veinte consultas.
  const { esVipActivoDe } = await import("@/server/services/vip");

  const [perfil, racha, esVip] = await Promise.all([
    miPerfil(prisma, user.userId),
    rachaDe(prisma, user.userId),
    esVipActivoDe(prisma, user.userId),
  ]);
  // Sesión válida pero la fila pudo borrarse/banearse entre validar la cookie y consultar: mismo trato.
  if (!perfil) return redirigir("/entrar");

  const videos = perfil.videos.map((v) => ({
    id: v.id,
    title: v.title,
    // Solo el vídeo PUBLICADO tiene póster firmable; los demás muestran su estado, sin miniatura.
    poster:
      v.estado === "publicado"
        ? firmarReproduccion(v.bunnyVideoId, v.thumbnailFileName).poster
        : "",
    estado: v.estado,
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
      videosUrl="/api/perfil/videos"
      racha={racha}
      esPropio
      esVip={esVip}
      colorNombre={perfil.colorNombre}
      rol={user.role}
      esCuentaEmpresa={user.esCuentaEmpresa}
    />
  );
}

import { NextResponse } from "next/server";

/**
 * `force-dynamic` es OBLIGATORIO aqui, por dos motivos:
 *  1. Un health check prerenderizado no comprueba nada: devolveria una foto
 *     congelada del momento del build.
 *  2. Esta ruta lee `env` y consulta la base de datos. Si Next la prerenderizara,
 *     se evaluaria durante `next build` —que corre sin variables— y
 *     tumbaria el despliegue. Ver la regla de acceso en `src/config/env.ts`.
 */
export const dynamic = "force-dynamic";

/** Timeout corto: el endpoint no debe colgarse si la base no responde. */
const DB_PING_TIMEOUT_MS = 2_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) =>
      setTimeout(() => reject(new Error("DB_PING_TIMEOUT")), ms),
    ),
  ]);
}

export async function GET() {
  // Importaciones DENTRO del ambito de la peticion (server-only + lectura de env).
  const { env } = await import("@/config/env");

  let dbOk = false;
  // Trabajos en FAILED: visibilidad de la cola (correos que agotaron reintentos o que el
  // reaper marco tras una caida). Sin proveedor externo ni coste; visible con el mismo curl.
  //
  // DECISION CONSCIENTE (2026-07-28): este endpoint es PUBLICO y expone `jobsFailed`. Es solo un
  // NUMERO, sin detalle de ningun job (nada de destinatarios, tipos ni errores), y su valor
  // operativo es alto (Junior lo consulta con curl sin autenticarse). Se acepta el minimo estado
  // interno visible. Si algun dia se expone algo mas que un contador, moverlo a una ruta con rol
  // de administrador.
  let jobsFailed: number | null = null;
  // EL WORKER (Fase 11 · worker vigilado): su último latido —commit, hace cuántos segundos y cuántos
  // lleva vivo—, para que un worker muerto o en bucle de reinicios se vea con el mismo curl y
  // `deploy.sh` no dé por bueno un despliegue sin él. Solo números y el SHA.
  let worker: { commit: string | null; haceS: number; vivoS: number } | null = null;
  // LAS COPIAS (PBK): lo que vio la última revisión del worker —horas desde la última copia y si la
  // última prueba buena está en plazo—. INFORMATIVO: no cambia `status` (deploy.sh depende de que sea
  // `ok`, y una copia vieja no es una web caída). Solo un número y un booleano.
  let copias: { ultimaHaceH: number | null; pruebaOk: boolean } | null = null;
  try {
    const { prisma } = await import("@/server/db/client");
    // Consulta trivial: solo comprueba que la conexion responde.
    await withTimeout(prisma.$queryRaw`SELECT 1`, DB_PING_TIMEOUT_MS);
    dbOk = true;
    jobsFailed = await withTimeout(
      prisma.job.count({ where: { status: "FAILED" } }),
      DB_PING_TIMEOUT_MS,
    );
    // Aparte: una fila de latido rara o una lectura que falla no es una base caída, y no puede
    // ponerse a decir `degraded` ni ensuciar el log de la BD. Sin latido legible, no sale.
    try {
      const { leerLatido } = await import("@/server/services/latido-worker");
      worker = await withTimeout(leerLatido(prisma, new Date()), DB_PING_TIMEOUT_MS);
    } catch {
      worker = null;
    }
    try {
      const { leerEstadoCopias } = await import("@/server/copias/avisos");
      copias = await withTimeout(leerEstadoCopias(prisma, new Date()), DB_PING_TIMEOUT_MS);
    } catch {
      copias = null;
    }
  } catch (error) {
    // El DETALLE completo va al log; NUNCA al cuerpo de la respuesta (no exponer
    // cadena de conexion, host, usuario ni el error interno).
    console.error("[health] fallo de conexion a la base de datos:", error);
  }

  // El cuerpo solo lleva booleanos/numeros, nunca detalles internos.
  //
  // `commit`: el SHA del ARTEFACTO que responde, inyectado en el build (ver GIT_SHA en env.ts y la
  // etapa `runner` del Dockerfile). Es un campo AÑADIDO: status/db/jobsFailed siguen igual, y quien
  // ya consultaba este endpoint no nota nada. Sale TAMBIÉN con la base caída, que es justo cuando
  // más interesa saber qué versión está fallando. `null` fuera de un artefacto (local, tests).
  //
  // DECISIÓN CONSCIENTE: el repositorio es público, así que el SHA no revela código que no esté ya a
  // la vista. Lo que sí revela es si producción va por detrás de `main`. Se acepta por el valor de
  // poder comprobar el despliegue con un curl; si algún día pesa más lo otro, se mueve a una ruta
  // con rol de administrador, como dice la nota de `jobsFailed`.
  const body = {
    status: dbOk ? "ok" : "degraded",
    db: dbOk,
    ...(jobsFailed !== null ? { jobsFailed } : {}),
    commit: env.GIT_SHA ?? null,
    // Sin latido (o con la base caída), no sale: la ausencia ya dice «no hay worker que se vea».
    ...(worker ? { worker } : {}),
    // Sin ninguna revisión todavía (o sin copias configuradas), no sale.
    ...(copias ? { copias } : {}),
    entorno: env.NODE_ENV,
    ...(dbOk ? {} : { error: "DB_UNAVAILABLE" }),
    momento: new Date().toISOString(),
  };

  return NextResponse.json(body, { status: dbOk ? 200 : 503 });
}

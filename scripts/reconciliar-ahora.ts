/**
 * LANZAR LA RECONCILIACIÓN DE SALDOS AHORA (PRC), sin esperar a las 02:30 UTC.
 *
 * No reconcilia aquí: ENCOLA un `LEDGER_RECONCILE` con una clave de este instante, y lo ejecuta el worker
 * por el camino de siempre (mismo handler, mismo log, mismos avisos). Ejecutarla aquí la cruzaría con la
 * del día y dejaría su resultado fuera del log del worker.
 *
 * Se ejecuta EN EL CONTENEDOR DEL WORKER (tiene el código, tsx y el `.env` del servidor):
 *   docker compose -f docker-compose.prod.yml exec -T worker \
 *     node --conditions=react-server --import tsx scripts/reconciliar-ahora.ts
 *
 * El resultado sale en el log del worker en cuanto la recoge (una línea `[reconciliacion] {...}`), y los
 * incidentes, en el panel: Monedero › Descuadres.
 */
import "dotenv/config";

import { prisma } from "@/server/db/client";
import { sanearError } from "@/server/observability/sanitize-error";
import { encolarReconciliacionManual } from "@/server/services/reconciliacion-saldos";

async function main(): Promise<void> {
  const clave = await encolarReconciliacionManual(prisma, new Date());
  console.log(
    `[reconciliar-ahora] encolada (${clave}). El worker la recoge en su siguiente vuelta.`,
  );
  console.log(
    "[reconciliar-ahora] resultado: docker compose -f docker-compose.prod.yml logs --since 10m worker | grep reconciliacion",
  );
}

main()
  .then(async () => {
    await prisma.$disconnect();
    process.exit(0);
  })
  .catch(async (e) => {
    console.error(`[reconciliar-ahora] no se pudo encolar (${sanearError(e)}).`);
    await prisma.$disconnect().catch(() => {});
    process.exit(1);
  });

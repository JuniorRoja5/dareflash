/**
 * Helper de la BASE DE DATOS DE TESTS (separada de la de desarrollo, para poder
 * truncar sin miedo). No usa el singleton `server-only`: crea su propio cliente
 * con el driver adapter, como la semilla.
 *
 * AISLAMIENTO POR WORKER: la URL base (env o default) apunta al servidor local (mismas credenciales
 * que docker-compose.dev.yml, no son secretos). El NOMBRE de BD se SUFIJA con el id del worker de
 * vitest (`_<VITEST_POOL_ID>`), así cada worker usa `dareflash_test_<id>` y NO se comparte una única
 * BD -> se elimina la contaminación cruzada y se puede correr en paralelo. El globalSetup crea y migra
 * `dareflash_test` (para los meta-tests db-client) y `dareflash_test_1..N` (workers).
 */
import { PrismaMariaDb } from "@prisma/adapter-mariadb";

import { generarCodigoReferido } from "../../src/server/auth/codigo-referido";
import { generarHandle } from "../../src/server/auth/handle";
import { PrismaClient } from "../../src/generated/prisma/client";

/**
 * URL BASE (servidor + BD base) de la BD de tests, OBLIGATORIA: `TEST_DATABASE_URL`.
 *
 * Antes tenía un valor por defecto con la clave de desarrollo escrita aquí. El repositorio es público y
 * la regla es CERO contraseñas literales (aunque sean de desarrollo), así que ahora sale del entorno:
 * en local, del `.env` sin versionar (vitest.config.ts carga de él SOLO las `TEST_*`); en CI, del
 * workflow. Sin ella, falla aquí con un mensaje que dice qué poner, en vez de un error de conexión.
 */
export const TEST_DATABASE_URL_BASE = urlBaseDeTests();

function urlBaseDeTests(): string {
  const url = process.env["TEST_DATABASE_URL"];
  if (!url) {
    throw new Error(
      "Falta TEST_DATABASE_URL. Ponla en tu .env local (no versionado), p.ej. " +
        "TEST_DATABASE_URL=mysql://<usuario>@127.0.0.1:3307/dareflash_test con la clave de tu BD de " +
        "desarrollo. Ver «Entorno de desarrollo y tests» en CLAUDE.md.",
    );
  }
  return url;
}

/** Datos de conexión al SERVIDOR de tests (sin BD concreta): para crear las BDs por worker. */
export function hostBdTest(): { host: string; port: number; user: string; password: string } {
  const url = new URL(TEST_DATABASE_URL_BASE);
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 3306,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
  };
}

/** Nombre de la BD base (`dareflash_test`), del que derivan las de worker. */
export function nombreBdBase(): string {
  return new URL(TEST_DATABASE_URL_BASE).pathname.replace(/^\//, "");
}

/** URL de conexión a la BD `nombre` en el mismo servidor de tests. */
export function urlBdTest(nombre: string): string {
  const url = new URL(TEST_DATABASE_URL_BASE);
  url.pathname = `/${nombre}`;
  return url.toString();
}

/**
 * Id del worker de vitest (1..N); fuera de vitest (o sin pool) -> "1". El proyecto `tiempo` fija
 * `BD_TEST_SUFIJO` para usar SU BD (`<base>_tiempo`) en vez de la del worker 1 (ver
 * `helpers/tests-de-tiempo.ts`).
 */
function poolId(): string {
  return process.env["BD_TEST_SUFIJO"] ?? process.env["VITEST_POOL_ID"] ?? "1";
}

/** Nombre de la BD de ESTE worker: `<base>_<poolId>`. */
export function nombreBdWorker(): string {
  return `${nombreBdBase()}_${poolId()}`;
}

/**
 * Tablas en orden SEGURO de FK para borrar (hijos antes que padres). Se usa DELETE
 * en vez de TRUNCATE + SET FOREIGN_KEY_CHECKS=0 porque esa variable es de SESION y
 * cada consulta del pool usa una conexion distinta: el TRUNCATE correria en otra
 * conexion con las FK aun activas. Con el orden correcto no hace falta desactivarlas.
 */
export const DELETE_ORDER = [
  // Fase 9 · P5. `Ciudad` NO va aquí, a propósito: es el catálogo sembrado en su migración, como las
  // categorías, y los tests lo leen; borrarlo dejaría al resto de la suite sin ciudades.
  "AforoZonaDia",
  // PRC: sin FK (en SIN_CUENTA apunta a una cuenta que no existe), así que puede ir en cualquier sitio.
  "DescuadreSaldo",
  "Notification",
  "Announcement",
  "Comment",
  // Antes que `Video` y que `User`: tiene FK a los dos (Restrict), así que borrarlos primero falla.
  "Like",
  "Vote",
  "RankingMensual",
  // Antes que `Challenge` y que `Empresa`: tiene FK (Restrict) a los dos (Fase 9 · P3).
  "RetoSolicitud",
  "ChallengeResult",
  "Submission",
  "Challenge",
  "Video",
  "Account",
  "Session",
  "PointsLedger",
  // Antes que `WalletLedger` no hace falta (no hay FK entre las dos), pero sí antes que `User`.
  // Olvidarla fue instructivo: sin esta línea las retiradas de un caso sobreviven al siguiente y el
  // fichero entero pasa a depender del ORDEN en que se ejecuten sus casos — que es una forma
  // elegante de que los tests dejen de significar nada.
  "Withdrawal",
  // Y el método guardado por el mismo motivo: un método que sobrevive al reset hace que el tope de
  // cinco se alcance en un caso que no guardó cinco.
  "PaymentMethod",
  // El IBAN ligado a una cuenta (PV4): FK al User (Restrict), y uno que sobreviva al reset haría que el
  // mismo IBAN de prueba fuera «de otra cuenta» en el caso siguiente.
  "IbanHuella",
  "DocumentoHuella",
  // La suscripción VIP: tiene FK al User (Restrict), así que va antes. Y además, una que sobreviva
  // al reset deja a un usuario nuevo siendo VIP sin que su caso lo haya pedido.
  "Subscription",
  "WalletLedger",
  "BoostLedger",
  "BoostActivation",
  // OJO: `BoostPlaza` NO entra en esta lista, y no es un olvido. Sus 60 filas SON el cupo global y
  // las crea su migración: borrarlas dejaría el escaparate sin sitios y toda activación saldría
  // "agotado". Lo que sí hay que hacer entre casos es LIBERARLAS, y de eso se encarga `resetDb`
  // justo después de vaciar las tablas (sin eso, el caso que llena el cupo deja el siguiente sin
  // plazas y los fallos aparecen en el test de al lado).
  // La empresa del portal: tiene FK al `User` (Restrict), así que va antes que él. Y además, una
  // que sobreviva al reset deja a un usuario nuevo con empresa sin que su caso la haya creado — y
  // como `ownerUserId` es UNIQUE, el siguiente registro fallaría por un duplicado que nadie pidió.
  // Sus créditos de publicidad (Fase 9 · P4) tienen FK a ella: van antes.
  "CreditoLedger",
  // Sus campañas (Fase 9 · P6): la ocupación y el alcance desplegado cuelgan de la campaña, y la
  // campaña de la empresa. En ese orden. Sus cifras por día (P10) también cuelgan de la campaña.
  "PublicidadMetricaDia",
  "ZonaOcupacion",
  "PublicidadCiudad",
  "PublicidadPais",
  "Publicidad",
  "Empresa",
  "Report",
  "AuditLog",
  "RateLimit",
  "Job",
  "SystemState",
  "VerificationToken",
  // Antes que `User` (su FK es Restrict). Y `User` apunta a su fila aprobada con `SET NULL`, así que
  // borrarla primero deja esa columna a NULL en vez de chocar (PV1).
  "VerificacionIdentidad",
  "User",
];

/**
 * Crea un cliente para tests. `poolLimit` alto a proposito: en los tests de
 * concurrencia no queremos que el cuello de botella sea el pool, sino el bloqueo
 * de filas que estamos probando.
 */
export function createTestPrisma(poolLimit = 25): PrismaClient {
  const url = new URL(urlBdTest(nombreBdWorker()));
  const adapter = new PrismaMariaDb({
    host: url.hostname,
    port: url.port ? Number(url.port) : 3306,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.replace(/^\//, ""),
    connectionLimit: poolLimit,
    timezone: "Z",
  });
  return new PrismaClient({ adapter });
}

/** Vacia todas las tablas en orden seguro de FK. */
export async function resetDb(prisma: PrismaClient): Promise<void> {
  for (const table of DELETE_ORDER) {
    await prisma.$executeRawUnsafe(`DELETE FROM \`${table}\``);
  }
  // LAS PLAZAS DEL ESCAPARATE SE LIBERAN, NO SE BORRAN: son el cupo global (ver `BoostPlaza`), así
  // que borrarlas dejaría el producto sin sitios donde destacar a nadie. La época = libre desde
  // siempre, que es como las deja su migración.
  await prisma.$executeRawUnsafe(
    "UPDATE `BoostPlaza` SET `libreDesde` = '1970-01-01 00:00:00.000', `activacionId` = NULL",
  );
}

/** Crea un usuario minimo valido y devuelve su id. `username` es NOT NULL: se auto-genera uno unico
 *  (mismo generador que produccion) salvo que el override lo fije. */
export async function crearUsuario(
  prisma: PrismaClient,
  overrides: {
    username?: string;
    /** Nombre visible. Opcional de verdad: en el producto puede ser null y el handle hace de nombre. */
    displayName?: string;
    referralCode?: string;
    pointsBalance?: number;
    walletBalanceCents?: number;
    boostBalance?: number;
  } = {},
): Promise<string> {
  const u = await prisma.user.create({
    data: {
      username: overrides.username ?? generarHandle(),
      ...(overrides.displayName !== undefined ? { displayName: overrides.displayName } : {}),
      // NOT NULL y UNIQUE: el helper usa el generador de produccion, igual que el registro.
      referralCode: overrides.referralCode ?? generarCodigoReferido(),
      pointsBalance: overrides.pointsBalance ?? 0,
      walletBalanceCents: overrides.walletBalanceCents ?? 0,
      boostBalance: overrides.boostBalance ?? 0,
    },
    select: { id: true },
  });
  return u.id;
}

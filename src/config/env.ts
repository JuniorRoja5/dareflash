/**
 * Validacion de variables de entorno (fail-fast).
 *
 * REGLA DE ORO: nadie lee `process.env` fuera de este archivo.
 * Importa `env` desde aqui y usa el objeto tipado.
 *
 * CUANDO falla: en el ARRANQUE del servidor (ver `src/instrumentation.ts`),
 * NO en el build. El despliegue ejecuta `next build` sin ninguna variable
 * configurada; si la validacion se ejecutase al compilar, tumbaria el despliegue.
 * El criterio del documento de arquitectura es que la app *no arranque*,
 * no que *no compile*.
 *
 * `server-only` hace que este modulo reviente en COMPILACION si algun
 * componente de cliente intenta importarlo, para que ningun secreto acabe
 * en el bundle del navegador.
 *
 * ============================================================================
 * REGLA DE ACCESO (importante, rompe el despliegue si se incumple)
 * ============================================================================
 * `env` valida de forma PEREZOSA: la validacion ocurre al leer una propiedad,
 * no al importar el modulo. Y `next build` SI ejecuta codigo de pagina para
 * prerenderizar. Por tanto:
 *
 *   ✅ SE PUEDE leer `env` desde codigo de servidor que corre POR PETICION:
 *      route handlers, server actions, funciones de servicio (`src/server/**`).
 *
 *   ❌ NO se puede leer `env` en AMBITO DE MODULO de nada que cuelgue de
 *      `src/app/**`, ni en componentes o layouts que se prerendericen de forma
 *      estatica. Se evaluaria durante el build del despliegue, que compila SIN
 *      ninguna variable configurada -> excepcion -> despliegue caido.
 *
 * Si una pagina necesita configuracion: o se accede dentro del ambito de la
 * peticion, o se marca esa ruta como dinamica de forma explicita y consciente.
 *
 * Esto lo vigila `npm run test:build-sin-env` (verificado: detecta una pagina
 * que lea `env` en ambito de modulo).
 * ============================================================================
 */
import "server-only";

import { z } from "zod";

import { DB_CONNECTION_LIMIT_DEFECTO, VALORES_ENTORNO_DIDIT, VALORES_HOST_WISE } from "./constants";

/**
 * Variables de SERVIDOR (privadas). Nunca llegan al navegador.
 *
 * Solo se marca obligatorio lo que la fase actual usa de verdad. El esquema
 * crece con el proyecto: cada paso que introduzca una variable la promueve a
 * obligatoria y la anade al fichero de entorno del VPS en ese mismo paso. Marcar
 * algo como obligatorio antes de tiempo tumbaria el sitio ya desplegado sin motivo.
 */
const serverSchema = z.object({
  // --- Obligatorias HOY ---
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.url("APP_URL debe ser una URL absoluta, p.ej. https://revolflash.com"),
  /** Paso 4 — base de datos. Ya configurada en el VPS (confirmado por el propietario). */
  DATABASE_URL: z
    .string()
    .min(1, "DATABASE_URL es obligatoria: cadena de conexion de MySQL/MariaDB"),

  /**
   * Tamano del pool de conexiones del RUNTIME contra MariaDB. OPCIONAL con default (ver
   * DB_CONNECTION_LIMIT_DEFECTO): no es un secreto ni algo sin lo que la app no pueda arrancar, y
   * marcarla obligatoria tumbaria el despliegue vivo sin aportar nada.
   *
   * Existe para poder AFINARLO EN CALIENTE: si el pool se queda corto (o largo) en produccion, se
   * cambia en el .env del VPS y se reinicia el servicio, sin reconstruir la imagen. El tope de 100
   * no es decorativo: evita que un dedazo (un 1500 por un 15) deje sin conexiones a MariaDB, que las
   * reparte entre TODOS los clientes —incluido el worker y la consola de administracion.
   */
  DB_CONNECTION_LIMIT: z.coerce
    .number()
    .int("DB_CONNECTION_LIMIT debe ser un numero entero.")
    .min(1, "DB_CONNECTION_LIMIT debe ser al menos 1.")
    .max(100, "DB_CONNECTION_LIMIT no puede pasar de 100 (dejaria a MariaDB sin conexiones).")
    .default(DB_CONNECTION_LIMIT_DEFECTO),

  /**
   * Paso 6 — secreto de servidor. OBLIGATORIO: se usa como clave HMAC del token CSRF
   * (acciones con efectos) Y del hash de IP del rate-limit. Sin el, ni el rate-limit
   * anonimiza la IP ni se puede proteger CSRF. `openssl rand -hex 32` (hex, sin `=`).
   * NO hay Google OAuth: registro solo email + contrasena.
   */
  AUTH_SECRET: z.string().min(32, "AUTH_SECRET es obligatoria (>=32 chars; openssl rand -hex 32)"),

  /**
   * Directorio PERSISTENTE donde se guardan los avatares (WebP). OPCIONAL con default: es una ruta de
   * CONTENEDOR, no un secreto, y no debe ser obligatoria (rompería el arranque sin aportar nada). En
   * prod es un volumen montado en `web` (escribe la app) y en `caddy` (lo sirve en /avatars/*). En
   * local, si se quiere probar la subida, se apunta a una carpeta escribible.
   */
  AVATARS_DIR: z.string().min(1).default("/srv/avatars"),

  /**
   * Directorio PERSISTENTE de las PORTADAS de reto (WebP), mismo patrón y motivos que AVATARS_DIR:
   * volumen montado en `web` (escribe la app) y en `caddy` (lo sirve en /portadas/*). Ruta de
   * contenedor, no secreto -> opcional con default.
   */
  PORTADAS_DIR: z.string().min(1).default("/srv/portadas"),

  /**
   * El FICHERO DE IP (DB-IP Lite City, MMDB, CC BY 4.0) con el que se resuelve dónde está quien mira
   * (Fase 9 · P5). Vive en un VOLUMEN, fuera del repositorio y fuera de la imagen: pesa, cambia cada mes
   * y actualizarlo no puede obligar a reconstruir la app. Lo deja ahí el guión mensual del host
   * (`scripts/actualizar-geoip.sh`) con un `rename` atómico, y el lector lo reabre solo.
   *
   * Opcional con default, como las otras rutas de volumen: SIN FICHERO NO SE ROMPE NADA, todo se
   * resuelve «desconocido» y el aviso diario de caducidad avisa al admin.
   */
  GEOIP_FICHERO: z.string().min(1).default("/srv/geoip/dbip-city-lite.mmdb"),

  /**
   * EL CORREO DE SOPORTE (PBC, decisión de Junior del 12 dic): la dirección a la que remite cada
   * «escríbenos» de la app (`{soporte}` en los diccionarios). OBLIGATORIA: varias personas solo pueden
   * pedir que se borre su cuenta ESCRIBIENDO (el equipo, las empresas, un saldo en revisión, una cuenta
   * suspendida), y un «escríbenos» sin dirección no les dice adónde. Sin ella el proceso no arranca.
   *
   * Sale del SERVIDOR y por petición (`server/soporte`): no es una `NEXT_PUBLIC_*`, así que no se
   * hornea en la imagen y cambiarla es cambiar el `.env` y reiniciar. El build no la lee.
   */
  SOPORTE_EMAIL: z.email("SOPORTE_EMAIL debe ser un correo, p.ej. soporte@example.com"),

  // --- Se promueven a obligatorias en su paso (ver comentario de cada una) ---
  /** Paso 8 — cola de trabajos disparada por cron. */
  CRON_SECRET: z.string().min(1).optional(),
  /**
   * Bunny Stream (video). OBLIGATORIAS desde el paso de subida real: el servicio de
   * credenciales las necesita (la clave de API SOLO en servidor; nunca llega al cliente).
   * Deben estar en el fichero de entorno del VPS ANTES de desplegar esta rama, o el arranque
   * falla (validacion fail-fast en instrumentation). Stripe sigue opcional hasta su paso.
   */
  BUNNY_STREAM_LIBRARY_ID: z.string().min(1),
  BUNNY_STREAM_API_KEY: z.string().min(1),
  BUNNY_CDN_HOSTNAME: z.string().min(1),
  /**
   * Clave de TOKEN AUTHENTICATION de la pull-zone (firma las URLs de reproduccion). Es DISTINTA de
   * la API key (firmar con la API key da 403 en Bunny). Obligatoria: sin firma, la .m3u8 seria
   * publica/scrapeable. Debe estar en el .env del VPS ANTES de desplegar esta rama, o crash-loop.
   */
  BUNNY_TOKEN_AUTH_KEY: z.string().min(1),
  STRIPE_SECRET_KEY: z.string().min(1).optional(),
  /**
   * UN SECRETO DE FIRMA POR ENDPOINT, Y NO ES UNA DUPLICACIÓN NUESTRA: en Stripe cada endpoint de
   * webhook se da de alta por separado y cada uno tiene SU PROPIO secreto. `STRIPE_WEBHOOK_SECRET`
   * es el de `/api/boost/webhook`; `STRIPE_WEBHOOK_SECRET_VIP`, el de `/api/vip/webhook`;
   * `STRIPE_WEBHOOK_SECRET_CREDITOS`, el de `/api/empresa/creditos/webhook`.
   *
   * Pasó en producción: la ruta de VIP verificaba con el secreto de Boost, así que TODA entrega de
   * Stripe fallaba la firma —400— y quien pagaba la suscripción no se volvía VIP. No rompía nada
   * visible: el cobro se hace, la página responde, y lo único que falta es la fila. Por eso hay
   * ahora un diente que firma con el secreto del OTRO y exige el rechazo: con un solo secreto
   * compartido, ese caso pasaría en verde con el fallo puesto.
   *
   * Las dos OPCIONALES, como el resto de Stripe: el build corre sin variables. Sin su secreto, la
   * ruta responde 503 y no verifica nada — nunca acepta un evento sin firmar.
   */
  STRIPE_WEBHOOK_SECRET: z.string().min(1).optional(),
  STRIPE_WEBHOOK_SECRET_VIP: z.string().min(1).optional(),
  /** El de `/api/empresa/creditos/webhook` (P11): la compra de créditos de publicidad. Ver arriba. */
  STRIPE_WEBHOOK_SECRET_CREDITOS: z.string().min(1).optional(),
  /**
   * Secreto del que sale la clave con la que se cifran los DATOS DE PAGO de una retirada (IBAN y
   * titular). Ver `server/security/cifrado-pagos`.
   *
   * OPCIONAL porque tiene que serlo: el build corre sin ninguna variable, y exigirla aquí tumbaría
   * el despliegue. Lo que NO es opcional es el comportamiento sin ella: sin secreto no se cifra y
   * sin cifrar no se guarda — la solicitud de retirada falla en alto en vez de dejar un IBAN en
   * claro en la base de datos. 32 caracteres mínimo porque de aquí sale una clave de 256 bits.
   *
   * SE ROTA SOLA, NO CON `AUTH_SECRET`: rotar el de sesiones es una operación normal y dejaría los
   * datos de pago ilegibles para siempre. Van en secretos distintos a propósito.
   */
  PAGOS_SECRET: z.string().min(32).optional(),
  /**
   * LA ROTACIÓN DE `PAGOS_SECRET` (PRS). Solo existe MIENTRAS se rota: el valor viejo, para LEER lo
   * cifrado con él (los datos de pago y el nombre verificado) hasta que `scripts/rotar-pagos-secret.ts`
   * lo recifre todo con la actual. Nunca cifra nada. Se quita cuando `--comprobar` da 0 (README).
   *
   * Reglas que impiden arrancar a medias (ver `reglasDeRotacion`): igual que la actual no sirve de
   * nada y esconde un error de copia; y sin `PAGOS_HUELLA_SECRET` fijada, rotar cambiaría TODAS las
   * huellas de IBAN y «un IBAN, una cuenta» dejaría de ver las que ya están ligadas.
   */
  PAGOS_SECRET_ANTERIOR: z.string().min(32).optional(),
  /**
   * LA CLAVE DE LA HUELLA DEL IBAN (PRS), separada de la del cifrado. Ausente → la huella sale de
   * `PAGOS_SECRET`, como siempre (ninguna huella guardada cambia). La huella NO se rota con
   * `PAGOS_SECRET`: el primer paso de esa rotación es fijar aquí el valor VIEJO de `PAGOS_SECRET`, y
   * así todas las huellas —también las de un IBAN cuyo método ya se borró, de las que no queda el
   * IBAN en ninguna parte— siguen siendo las mismas sin recalcular nada.
   */
  PAGOS_HUELLA_SECRET: z.string().min(32).optional(),
  /**
   * LAS CLAVES DE HUELLA RETIRADAS (PRS), separadas por comas. Solo hacen falta si la clave de la
   * huella se cambia (si se filtra). NO SE QUITAN NUNCA: una huella guardada con una de ellas no se
   * puede recalcular (no se guarda el IBAN), así que «un IBAN, una cuenta» calcula la huella con la
   * actual y con cada una de estas y busca todas. Lo nuevo se guarda con la actual.
   */
  PAGOS_HUELLA_SECRETS_ANTERIORES: z
    .string()
    .optional()
    .transform((v) =>
      (v ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0),
    )
    .pipe(z.array(z.string().min(32, "cada clave de huella anterior: 32 caracteres mínimo"))),
  /**
   * DIDIT, la verificación de identidad (PV). TODAS OPCIONALES: el build corre sin variables, y una
   * que falte no puede tumbar el arranque. Lo que NO es opcional es el comportamiento sin ellas: la
   * puerta de identidad, encendida, se CIERRA (nadie participa en retos con premio ni cobra, con un
   * mensaje honesto); nunca se abre. Lo decide `verificacionDisponible()`
   * (`server/identidad-verificada`), que exige las cinco primeras y `PAGOS_SECRET` (el nombre
   * verificado se guarda cifrado).
   *
   * `DIDIT_ENTORNO` dice en qué entorno están las claves (`live` | `sandbox`): una aprobación hecha en
   * el otro no habilita. `DIDIT_APP_ID` es el id de la aplicación: el webhook (PV2) rechaza lo que
   * venga de otra. `DIDIT_WEBHOOK_SECRET_ANTERIOR` solo existe durante una rotación del secreto (Didit
   * firma también con el anterior 24 h).
   */
  DIDIT_API_KEY: z.string().min(1).optional(),
  DIDIT_WORKFLOW_ID: z.string().min(1).optional(),
  DIDIT_WEBHOOK_SECRET: z.string().min(1).optional(),
  DIDIT_WEBHOOK_SECRET_ANTERIOR: z.string().min(1).optional(),
  DIDIT_ENTORNO: z.enum(VALORES_ENTORNO_DIDIT).optional(),
  DIDIT_APP_ID: z.string().min(1).optional(),
  /**
   * WISE (PCI): solo LECTURA y sin token (los requisitos de cada banco y las monedas de cada país). Sin
   * ella, `https://api.wise.com`. Solo acepta uno de los hosts de `VALORES_HOST_WISE` (producción o su
   * sandbox): una URL cualquiera aquí mandaría el formulario de cobro de la gente a otro servidor.
   */
  WISE_API_URL: z.enum(VALORES_HOST_WISE).optional(),
  /**
   * LAS COPIAS DE LA BASE DE DATOS (PBK). O están las CUATRO o ninguna (lo exige `reglasDeCopias`, más
   * abajo): con tres, el proceso de copias no podría ni subir ni cifrar, y lo diría a las 3 de la
   * madrugada en vez de al arrancar.
   *
   *  - `COPIAS_BUNNY_ZONA`: la zona de Bunny Storage (`revolflash-copias`).
   *  - `COPIAS_BUNNY_HOST`: el host de su región (`storage.bunnycdn.com` es Falkenstein). Solo el host,
   *    sin `https://` ni barra.
   *  - `COPIAS_BUNNY_CLAVE`: la CONTRASEÑA DE LA ZONA (no la clave de la cuenta, que lo abre todo).
   *  - `COPIAS_CLAVE`: la contraseña del cifrado. Exactamente 40 caracteres hex en minúsculas, la salida
   *    de `openssl rand -hex 20` (160 bits). Hay una copia en PAPEL con el titular del proyecto: sin
   *    ella, una copia no se puede abrir nunca.
   *
   * `MARIADB_ROOT_PASSWORD` (la misma que usa el contenedor de MariaDB) la necesita SOLO el proceso de
   * copias: volcar con rutinas y eventos, y crear y borrar la BD desechable de la prueba semanal. Ningún
   * otro proceso la lee.
   */
  COPIAS_BUNNY_ZONA: z
    .string()
    .regex(
      /^[a-z0-9][a-z0-9-]*$/,
      "COPIAS_BUNNY_ZONA: el nombre de la zona, p.ej. revolflash-copias",
    )
    .optional(),
  COPIAS_BUNNY_HOST: z
    .string()
    .regex(
      /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/,
      "COPIAS_BUNNY_HOST: solo el host, sin https:// ni barra (p.ej. storage.bunnycdn.com)",
    )
    .optional(),
  COPIAS_BUNNY_CLAVE: z.string().min(1).optional(),
  COPIAS_CLAVE: z
    .string()
    .regex(
      /^[0-9a-f]{40}$/,
      "COPIAS_CLAVE: exactamente 40 caracteres hex en minúsculas (openssl rand -hex 20)",
    )
    .optional(),
  MARIADB_ROOT_PASSWORD: z.string().min(1).optional(),
  /**
   * EL AVISO DE LAS COPIAS EN EL WORKER (PBK), con una clave de SOLO LECTURA. Las cuatro de arriba y el
   * root viven en `secretos-bd.env`, que solo cargan `mariadb` y `copias`: ni la web ni el worker pueden
   * tenerlas. Pero el «hombre muerto» del worker tiene que MIRAR el destino, así que lleva su propio trío
   * en el `.env` general, todos o ninguno (`reglasDeCopias`):
   *  - `COPIAS_LECTURA_ZONA` y `COPIAS_LECTURA_HOST`: los mismos valores que `COPIAS_BUNNY_ZONA` y
   *    `COPIAS_BUNNY_HOST`. Si no casaran, el worker no vería copias y AVISARÍA (falla del lado seguro).
   *  - `COPIAS_LECTURA_CLAVE`: la contraseña de SOLO LECTURA de la zona (Bunny: FTP & API Access >
   *    Read-only password). Lista y baja; no sube ni borra. Lo que bajara está cifrado con `COPIAS_CLAVE`.
   */
  COPIAS_LECTURA_ZONA: z
    .string()
    .regex(
      /^[a-z0-9][a-z0-9-]*$/,
      "COPIAS_LECTURA_ZONA: el nombre de la zona, p.ej. revolflash-copias",
    )
    .optional(),
  COPIAS_LECTURA_HOST: z
    .string()
    .regex(
      /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/,
      "COPIAS_LECTURA_HOST: solo el host, sin https:// ni barra (p.ej. storage.bunnycdn.com)",
    )
    .optional(),
  COPIAS_LECTURA_CLAVE: z.string().min(1).optional(),
  /**
   * Email por SMTP autenticado (Paso 6). El envio pasa por
   * la cola. Se promueven a obligatorias cuando se conecte el envio real.
   */
  EMAIL_FROM: z.email().optional(),
  SMTP_HOST: z.string().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().positive().optional(),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASSWORD: z.string().min(1).optional(),
  /**
   * Nombre HELO/EHLO que el cliente SMTP anuncia. Sin esto, nodemailer usa el hostname del contenedor
   * (127.0.0.1) -> "helo=[127.0.0.1]", que perjudica la entregabilidad. No es secreto ni obligatorio:
   * no rompe el arranque.
   *
   * SI EL `.env` NO LA DEFINE, ES EL HOST DE `APP_URL` (lo rellena `envSchema`, más abajo), nunca un
   * dominio escrito aquí. Con un literal, el día que cambie el dominio un `.env` que no la defina
   * seguiría anunciando el VIEJO en cada EHLO, y no lo vería nadie (Fase 11 · PM1). Así, cambiar de
   * dominio es cambiar `APP_URL`, que ya es la única fuente. Si el `.env` la define, manda el `.env`.
   */
  SMTP_HELO_NAME: z.string().min(1).optional(),
  /**
   * Correo del ADMIN para los AVISOS AL EQUIPO. Dos clases, y la diferencia importa:
   *
   *  - TECNICOS, por SMTP DIRECTO y no por la cola (acumulacion de jobs en FAILED, descuadres):
   *    si lo que esta roto es la cola, un aviso DENTRO de la cola no sale nunca y el silencio se
   *    lee como "todo va bien".
   *  - DE NEGOCIO, por la COLA con su `idempotencyKey` (Fase 9: una empresa esperando
   *    verificacion): un hecho, un correo, y que un SMTP lento no tumbe la peticion de nadie.
   *
   * Opcional hoy: sin ella NO se envia y NO se marca como enviado —marcarlo sin destinatario es
   * perder el aviso para siempre—, y queda una linea en el log. Se promueve a obligatoria cuando
   * algun aviso deba llegar si o si; promoverla obliga a ponerla en el `.env` del servidor EN EL
   * MISMO PASO (si falta, el proceso muere al arrancar: fail-fast deliberado).
   */
  ADMIN_EMAIL: z.email().optional(),
  /** Observabilidad. */
  SENTRY_DSN: z.url().optional(),
  /**
   * Cache de la BUSQUEDA (Redis, ya montado en el compose). OPCIONAL: sin ella la busqueda funciona
   * igual (va directa a la BD); con ella, las consultas calientes se sirven de cache (TTL corto). Un
   * fallo de Redis NO rompe la busqueda (degrada a la BD). En prod: `redis://redis:6379`.
   */
  REDIS_URL: z.string().min(1).optional(),
  /**
   * Modo de la limpieza de HUERFANOS en Bunny (reconciliacion Parte B, DESTRUCTIVA). Por defecto
   * "dry-run": el barrido LOGuea que borraria pero NO borra nada. Se pone a "borrar" en el entorno
   * del servidor SOLO tras revisar los logs del dry-run. Ausente => dry-run => despliegue SEGURO.
   * NO es secreto (no hace falta tocar el servidor para desplegar en modo seguro).
   */
  RECON_HUERFANOS_MODO: z.enum(["dry-run", "borrar"]).default("dry-run"),
  /**
   * Modo de la reconciliacion Parte C (PUBLICADOS desaparecidos). Por defecto "dry-run": LOGuea que
   * degradaria pero NO muta. Se pone a "actuar" tras revisar los logs del dry-run. INDEPENDIENTE
   * de RECON_HUERFANOS_MODO. Ausente => dry-run => despliegue SEGURO. No es secreto.
   */
  RECON_PUBLICADOS_MODO: z.enum(["dry-run", "actuar"]).default("dry-run"),
  /**
   * SHA de git del ARTEFACTO en ejecución, para `/api/health`: con él, "main = desplegado" se
   * comprueba con un curl en vez de fiarse de la memoria de quien desplegó.
   *
   * NO se lee en caliente: el contenedor no tiene `.git` (está en `.dockerignore`). Lo inyecta el
   * BUILD como argumento, y la etapa `runner` del Dockerfile se niega a construir sin uno válido.
   * OPCIONAL aquí porque en local (`npm run dev`, tests) no hay artefacto: ausente -> la salud dice
   * `commit: null`, que es la verdad. Si viene, tiene que ser un SHA completo, no un resumen de 7.
   */
  GIT_SHA: z
    .string()
    .regex(/^[0-9a-f]{40}$/, "GIT_SHA debe ser un SHA de git completo (40 caracteres hex)")
    .optional(),
});

/**
 * Variables PUBLICAS (`NEXT_PUBLIC_*`). Next las **inlinea en el bundle del
 * navegador**, asi que aqui NUNCA va un secreto.
 *
 * Ahora mismo no hay ninguna. Se mantiene separado a proposito.
 *
 * NOTA para cuando aparezca la primera: este modulo es `server-only`, asi que
 * un componente de cliente no puede importarlo. La variable publica habra que
 * exponerla ademas desde un modulo sin `server-only`, referenciandola de forma
 * literal (`process.env.NEXT_PUBLIC_X`), porque Next solo sustituye accesos
 * estaticos, no dinamicos.
 */
const clientSchema = z.object({});

/**
 * Esquema efectivo: servidor + publicas. Se fusionan (en vez de intersecar los
 * tipos) porque un `z.object({})` vacio infiere `Record<string, never>` y al
 * intersectarlo colapsaria el tipo resultante a `never`.
 */
const envSchema = serverSchema
  .extend(clientSchema.shape)
  .superRefine(reglasDeRotacion)
  .superRefine(reglasDeCopias)
  .transform((e) => ({
    ...e,
    // El EHLO nunca se queda sin valor: el del `.env`, o el host de APP_URL (ver su docblock).
    SMTP_HELO_NAME: e.SMTP_HELO_NAME ?? heloPorDefecto(e.APP_URL),
  }));

export type Env = z.output<typeof envSchema>;

/**
 * LAS CLAVES DE PAGOS QUE NO PUEDEN CONVIVIR (PRS). Fallan AL ARRANCAR, con el nombre de la variable y
 * nunca su valor: un proceso con la rotación a medio configurar leería unas cosas y otras no.
 */
function reglasDeRotacion(e: z.output<typeof serverSchema>, ctx: z.RefinementCtx): void {
  const fallo = (path: string, message: string) =>
    ctx.addIssue({ code: "custom", path: [path], message });
  if (e.PAGOS_SECRET_ANTERIOR !== undefined) {
    if (!e.PAGOS_SECRET) {
      fallo("PAGOS_SECRET_ANTERIOR", "sin PAGOS_SECRET no hay a qué rotar.");
    } else if (e.PAGOS_SECRET_ANTERIOR === e.PAGOS_SECRET) {
      fallo("PAGOS_SECRET_ANTERIOR", "es igual que PAGOS_SECRET: pon en ella el valor VIEJO.");
    }
    if (!e.PAGOS_HUELLA_SECRET) {
      fallo(
        "PAGOS_SECRET_ANTERIOR",
        "rotar PAGOS_SECRET exige fijar antes PAGOS_HUELLA_SECRET (con el valor viejo): si no, " +
          "cambian todas las huellas de IBAN.",
      );
    }
  }
  if (e.PAGOS_HUELLA_SECRETS_ANTERIORES.length > 0) {
    if (!e.PAGOS_HUELLA_SECRET) {
      fallo(
        "PAGOS_HUELLA_SECRETS_ANTERIORES",
        "con claves de huella anteriores, la actual va en PAGOS_HUELLA_SECRET.",
      );
    } else if (e.PAGOS_HUELLA_SECRETS_ANTERIORES.includes(e.PAGOS_HUELLA_SECRET)) {
      fallo(
        "PAGOS_HUELLA_SECRETS_ANTERIORES",
        "contiene la clave actual (PAGOS_HUELLA_SECRET): en la lista van solo las retiradas.",
      );
    }
  }
}

/** Las cuatro variables de las copias, que van juntas (ver su docblock). */
export const VARIABLES_COPIAS = [
  "COPIAS_BUNNY_ZONA",
  "COPIAS_BUNNY_HOST",
  "COPIAS_BUNNY_CLAVE",
  "COPIAS_CLAVE",
] as const;

/** Las tres del aviso de copias en el worker (solo lectura), que también van juntas. */
export const VARIABLES_COPIAS_LECTURA = [
  "COPIAS_LECTURA_ZONA",
  "COPIAS_LECTURA_HOST",
  "COPIAS_LECTURA_CLAVE",
] as const;

/** LAS COPIAS: cada grupo, entero o vacío. Dice cuáles faltan por su NOMBRE, nunca un valor. */
function reglasDeCopias(e: z.output<typeof serverSchema>, ctx: z.RefinementCtx): void {
  for (const [grupo, cuantas] of [
    [VARIABLES_COPIAS, "las copias necesitan las cuatro"],
    [VARIABLES_COPIAS_LECTURA, "el aviso de las copias necesita las tres"],
  ] as const) {
    const faltan = grupo.filter((k) => e[k] === undefined);
    if (faltan.length > 0 && faltan.length < grupo.length) {
      ctx.addIssue({
        code: "custom",
        path: [faltan[0]!],
        message: `${cuantas} variables o ninguna; faltan: ${faltan.join(", ")}.`,
      });
    }
  }
}

/** El HELO cuando el `.env` no lo define: el host de `APP_URL`, sin puerto ni esquema. */
export function heloPorDefecto(appUrl: string): string {
  return new URL(appUrl).hostname;
}

/**
 * Valida una FUENTE de variables (en la app, `process.env`) con el esquema efectivo. Pura y sin
 * caché: la usa `validateEnv` y la usan los tests para comprobar lo que el esquema RELLENA (el HELO
 * por defecto), no solo cómo está escrito.
 */
export function leerEnv(fuente: Record<string, string | undefined>) {
  return envSchema.safeParse(fuente);
}

/** Error dedicado, para distinguirlo de cualquier otro fallo de arranque. */
export class EnvValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvValidationError";
  }
}

function formatIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const key = issue.path.join(".") || "(raiz)";
    const falta = issue.code === "invalid_type" && issue.message.includes("undefined");
    return `  - ${key}: ${falta ? "FALTA (obligatoria y no esta definida)" : issue.message}`;
  });
}

let cache: Env | undefined;

/**
 * Valida `process.env` y devuelve el objeto tipado. Memoiza el resultado.
 * Lanza `EnvValidationError` con el detalle de lo que falta.
 */
export function validateEnv(): Env {
  if (cache) return cache;

  const parsed = leerEnv(process.env);

  if (!parsed.success) {
    const detalle = formatIssues(parsed.error).join("\n");

    throw new EnvValidationError(
      [
        "Configuracion de entorno invalida. La aplicacion NO puede arrancar.",
        "",
        detalle,
        "",
        "Define esas variables en tu `.env` local (plantilla en `.env.example`)",
        "o, en produccion, en el fichero de entorno del servidor (fuera del repo).",
      ].join("\n"),
    );
  }

  const resultado = parsed.data;
  cache = resultado;
  return resultado;
}

/**
 * Entorno tipado. La validacion es PEREZOSA: ocurre en el primer acceso a una
 * propiedad, no al importar el modulo. Asi importar `env` nunca puede tumbar
 * el build; el fallo se fuerza explicitamente en el arranque.
 */
export const env: Env = new Proxy({} as Env, {
  get(_target, prop) {
    return validateEnv()[prop as keyof Env];
  },
  has(_target, prop) {
    return prop in validateEnv();
  },
  ownKeys() {
    return Reflect.ownKeys(validateEnv());
  },
  getOwnPropertyDescriptor() {
    return { enumerable: true, configurable: true };
  },
});

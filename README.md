# RevolFlash

Plataforma web _mobile-first_ de retos en vídeo corto.

Proyecto privado. Este README recoge **solo lo necesario para trabajar en el código**; la
operación (despliegue, infraestructura, correo, copias) se documenta aparte y fuera del
repositorio.

---

## Requisitos

|            |                                                                              |
| ---------- | ---------------------------------------------------------------------------- |
| **Node**   | La versión exacta está en [`.nvmrc`](.nvmrc); `engines` exige `>=22.13 <23`. |
| **Docker** | Para levantar la base de datos de desarrollo.                                |
| **Base**   | MariaDB 11.8 (InnoDB), la misma versión en local y en producción.            |

## Arranque local

```bash
cp .env.example .env     # y rellena los valores (incluidas las claves de la BD de desarrollo
                         # y TEST_DATABASE_URL: el repositorio no lleva ninguna contraseña)
docker compose -f docker-compose.dev.yml up -d
npm ci
npx prisma migrate dev
npm run dev              # http://localhost:3000
```

El pre-commit pasa un escáner de secretos (gitleaks, en Docker) sobre lo que vas a confirmar. Un
valor falso de un test (contraseña, secreto, token) no se escribe: se genera con
`tests/helpers/valores-falsos.ts`. Detalle en [CLAUDE.md](CLAUDE.md).

### Scripts

| Script                            | Qué hace                                                                |
| --------------------------------- | ----------------------------------------------------------------------- |
| `npm run dev`                     | Servidor de desarrollo.                                                 |
| `npm run build` / `npm start`     | Build de producción y arranque.                                         |
| `npm run worker`                  | Runner de la cola de trabajos (proceso permanente).                     |
| `npm run typecheck`               | `tsc --noEmit` del código y de los tests.                               |
| `npm run lint` / `npm run format` | ESLint / Prettier.                                                      |
| `npm test`                        | Vitest. **Necesita la base de datos levantada.**                        |
| `npm run test:build-sin-env`      | Regresión: el build debe compilar sin variables de entorno (ver abajo). |

---

## Reglas que rompen el despliegue

Producción y CI ejecutan **`next build` sin ninguna variable de entorno**. De ahí dos reglas
que no son estilo, sino condición para que el despliegue no se caiga:

**1. Nadie lee `process.env` fuera de [`src/config/env.ts`](src/config/env.ts).** Se importa el
objeto `env`, tipado y validado con Zod.

**2. `env` valida de forma perezosa, al leer una propiedad.** Se puede leer desde código que
corre _por petición_ (route handlers, server actions, `src/server/**`). Está **prohibido**
leerlo en ámbito de módulo de cualquier cosa bajo `src/app/**`, o en componentes que se
prerendericen: se evaluaría durante el build y tumbaría el despliegue.

`prisma` ([`src/server/db/client.ts`](src/server/db/client.ts)) sigue el mismo patrón: singleton
construido perezosamente. Lo vigila `npm run test:build-sin-env`.

Promover una variable a **obligatoria** en `env.ts` obliga a añadirla al entorno del servidor
**en el mismo paso**: si falta, el proceso muere al arrancar (_fail-fast_ deliberado).

## Configuración: dos ficheros

En el servidor, la configuración vive en `~/dareflash-config/`, fuera del repositorio, en **dos
ficheros**:

| Fichero           | Qué lleva                                                                                                | Quién lo carga                |
| ----------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `.env`            | Todo lo demás: `DATABASE_URL`, `AUTH_SECRET`, SMTP, Bunny Stream, pagos… y `COPIAS_LECTURA_*`            | Todos los servicios           |
| `secretos-bd.env` | `MARIADB_ROOT_PASSWORD`, `COPIAS_BUNNY_ZONA`, `COPIAS_BUNNY_HOST`, `COPIAS_BUNNY_CLAVE` y `COPIAS_CLAVE` | **Solo** `mariadb` y `copias` |

**Por qué separados.** La web es la parte que da a internet. Si un fallo en ella (como los de Next que se
parchean de vez en cuando) dejara a alguien ejecutar código dentro, tendría todo lo que el contenedor
tiene en su entorno. Con un solo fichero eso sería el root de la base de datos, la contraseña que abre
todas las copias y la clave que puede **borrarlas**: la base entera y sin copias para volver atrás,
justo lo que las copias existen para evitar. Por eso esas cinco variables solo las ven la propia base
de datos y el servicio de copias. El worker tampoco las tiene: para vigilar que haya copias usa la
contraseña de **solo lectura** de la zona (`COPIAS_LECTURA_*`), que no puede borrar nada.

**`SOPORTE_EMAIL`, obligatoria, en el `.env` general.** La dirección de soporte (p. ej.
`soporte@revolflash.com`): adónde remite cada «escríbenos» de la app, como enlace `mailto:` en pantalla y
como texto en los correos y en las respuestas de la API. Sin ella, la web y el worker no arrancan. La lee
el servidor en cada petición; no se hornea en la imagen, así que cambiarla es cambiar el `.env` y
reiniciar.

Lo vigilan dos cosas: un test (solo `mariadb` y `copias` cargan `secretos-bd.env`) y `deploy.sh`, que en
cada despliegue mira dentro de la web y del worker en marcha que no tienen ninguna de las cinco (paso
6e) y avisa, con el número de línea, si alguna sigue en el `.env` general.

### Pasar de un fichero a dos (una vez, antes de desplegar la PBK)

En el servidor:

1. **Guardar el `.env` de antes**, por si hay que volver:

   ```bash
   cd ~/dareflash-config
   cp .env .env.antes-secretos-bd && chmod 600 .env.antes-secretos-bd
   ```

2. **Crear el fichero nuevo, con permisos solo para ti:**

   ```bash
   touch secretos-bd.env && chmod 600 secretos-bd.env
   ```

3. **Mover las cinco líneas** (las copia al nuevo y las borra del general; no enseña ningún valor):

   ```bash
   V='^(MARIADB_ROOT_PASSWORD|COPIAS_BUNNY_ZONA|COPIAS_BUNNY_HOST|COPIAS_BUNNY_CLAVE|COPIAS_CLAVE)='
   grep -E "$V" .env >> secretos-bd.env
   sed -i -E "/$V/d" .env
   ```

4. **Añadir al `.env` general las tres del aviso**, con `nano .env` (no con `echo`, que deja el valor en
   el historial de la terminal). La contraseña es la de **solo lectura** de la zona: panel de Bunny,
   Storage, `revolflash-copias`, FTP & API Access, _Read-only password_. **No** la contraseña normal:
   con esa el worker podría borrar las copias (y `deploy.sh` lo rechaza).

   ```
   COPIAS_LECTURA_ZONA=revolflash-copias
   COPIAS_LECTURA_HOST=storage.bunnycdn.com
   COPIAS_LECTURA_CLAVE=<la de solo lectura>
   ```

5. **Comprobar** (solo enseña nombres, nunca valores):

   ```bash
   ls -l secretos-bd.env                     # -rw------- : solo tu usuario
   cut -d= -f1 secretos-bd.env               # las cinco: MARIADB_ROOT_PASSWORD y las cuatro COPIAS_*
   grep -cE "$V" .env                        # 0: ya no queda ninguna en el general
   grep -E '^COPIAS_LECTURA_' .env | cut -d= -f1   # las tres COPIAS_LECTURA_*
   ```

6. **Desplegar** (`git pull && ./scripts/deploy.sh`). Tiene que terminar con «web y worker sin secretos
   de la base» y «copias comprobadas». Si dice que falta `secretos-bd.env` o que un contenedor tiene una
   de las cinco, no se ha seguido algún paso de arriba: repásalo.

7. **Cuando el despliegue haya salido bien**, borrar la copia del paso 1: `rm .env.antes-secretos-bd`.

---

## Base de datos

- Migraciones en local: `npx prisma migrate dev`. Datos de ejemplo: `npx prisma db seed`.
- `postinstall` ejecuta `prisma generate`; el cliente vive en `src/generated/` (ignorado por git).
- Las migraciones son un **paso manual y explícito**, nunca automáticas al arrancar la app.
- **Charset `utf8mb4`** con collation `utf8mb4_unicode_ci`, en el contenedor y en la base. No es
  opcional: títulos y categorías llevan emoji, y con `utf8mb3` o `latin1` se corrompen.

### Si una migración falla en producción

MariaDB **no deshace el DDL**: una migración que falla a medias deja aplicado lo que ya había hecho (un
CHECK puesto, una fila normalizada) y Prisma la apunta como fallida. Mientras esté así, `migrate deploy`
se niega a seguir (`P3009`) y `deploy.sh` se para en el paso 4, **antes** de cambiar la versión que
sirve: la web sigue con el commit anterior. Por eso las migraciones se escriben para poder **volver a
lanzarse** (`DROP CONSTRAINT IF EXISTS` antes de cada `ADD CONSTRAINT`, UPDATE que solo tocan lo que
falta). Los pasos, en el servidor y desde la carpeta del repositorio, con `<sha>` el commit que se
desplegaba y `<nombre>` la migración que falló:

1. **Ver qué falló.** El error de `deploy.sh` dice la migración (`Migration name: …`), el CHECK o la
   sentencia, y el número de consulta. El estado, con la imagen `migrate` de ese SHA:

   ```bash
   IMAGE_TAG=<sha> docker compose -f docker-compose.prod.yml run --rm -T --no-deps migrate npx prisma migrate status
   ```

   Si la pieza trae una comprobación previa en `scripts/comprobaciones/`, se vuelve a correr: dice qué
   filas lo provocan.

2. **Corregir los datos** que lo provocaron, con el analista y con un `UPDATE` acotado a esas filas (en
   la consola de MariaDB del contenedor `mariadb`). No se borra a mano lo que la migración ya hizo: al
   relanzarla, lo rehace.

3. **Marcar la migración como deshecha**, para que Prisma acepte volver a aplicarla:

   ```bash
   IMAGE_TAG=<sha> docker compose -f docker-compose.prod.yml run --rm -T --no-deps migrate npx prisma migrate resolve --rolled-back <nombre>
   ```

4. **Relanzar el despliegue** del mismo SHA: vuelve a migrar (desde la fallida) y sigue con el resto.

   ```bash
   ./scripts/deploy.sh <sha>
   ```

`resolve --rolled-back` solo cambia el apunte de Prisma; si la migración NO se puede volver a lanzar
(un `ADD CONSTRAINT` sin su `DROP … IF EXISTS`, un `ADD COLUMN`), antes del paso 3 hay que deshacer a
mano lo que dejó aplicado.

## Claves de pagos

`PAGOS_SECRET` cifra los datos de pago (IBAN y titular de cada método y de cada retirada) y el nombre
verificado. La HUELLA del IBAN («un IBAN, una cuenta») tiene su propia clave, `PAGOS_HUELLA_SECRET`, y
**no se rota con `PAGOS_SECRET`**: una huella no se puede recalcular sin el IBAN, y el de un método
borrado no está guardado en ninguna parte. Sin `PAGOS_HUELLA_SECRET`, la huella sale de `PAGOS_SECRET`
(así era antes de la PRS). Todo se edita en `~/dareflash-config/.env`, y los comandos se lanzan en el
servidor, desde la carpeta del repositorio, con `<sha>` el commit que está desplegado.

### Rotar `PAGOS_SECRET`

1. **Fijar la huella**, si `PAGOS_HUELLA_SECRET` no está ya: `PAGOS_HUELLA_SECRET` = el valor ACTUAL de
   `PAGOS_SECRET`. Las huellas no cambian, y se queda así para siempre: si se quitara, todas las huellas
   saldrían de la clave nueva y ningún IBAN ya ligado se reconocería. La app no arranca con
   `PAGOS_SECRET_ANTERIOR` y sin `PAGOS_HUELLA_SECRET`.
2. **Generar la clave nueva:** `openssl rand -hex 32`.
3. **En el `.env`:** `PAGOS_SECRET` = la nueva y `PAGOS_SECRET_ANTERIOR` = la vieja. La app lee lo
   cifrado con las dos y cifra solo con la nueva; no arranca si son iguales.
4. **Desplegar el mismo SHA** (recrea la web y el worker con el `.env` nuevo):

   ```bash
   ./scripts/deploy.sh <sha>
   ```

5. **Recifrar.** Primero simulado (no escribe; cuenta por tabla lo que recifraría) y después de verdad
   (deja un `AuditLog` `PAGOS_SECRET_ROTADO` con los contadores). En el contenedor del worker:

   ```bash
   docker compose -f docker-compose.prod.yml exec -T worker node --conditions=react-server --import tsx scripts/rotar-pagos-secret.ts --simular
   docker compose -f docker-compose.prod.yml exec -T worker node --conditions=react-server --import tsx scripts/rotar-pagos-secret.ts
   ```

   **Si se interrumpe, se vuelve a lanzar**: lo ya recifrado se reconoce solo y no se toca. Solo escribe
   tablas, ids de filas ilegibles y contadores, nunca un dato. Una fila «ilegible» no la abre ninguna
   de las dos claves: no la arregla rotar, se mira aparte.

6. **Comprobar** que nada depende ya de la vieja. Tiene que decir `con la clave anterior: 0` (y sale con
   código 1 si no):

   ```bash
   docker compose -f docker-compose.prod.yml exec -T worker node --conditions=react-server --import tsx scripts/rotar-pagos-secret.ts --comprobar
   ```

7. **Quitar `PAGOS_SECRET_ANTERIOR`** del `.env` (y solo esa: `PAGOS_HUELLA_SECRET` se queda).
8. **Desplegar el mismo SHA** otra vez: `./scripts/deploy.sh <sha>`.

Si la clave rotada se ha FILTRADO, la huella sigue con ella (paso 1): rótala también, abajo.

### Cambiar la clave de la huella (solo si se filtra)

Las huellas guardadas no se recalculan (no se puede), así que la clave vieja **no se retira nunca**:
«un IBAN, una cuenta» calcula la huella con la actual y con cada una de las anteriores y las busca todas;
lo nuevo se guarda con la actual.

1. **Generar la nueva:** `openssl rand -hex 32`.
2. **En el `.env`:** añadir el valor actual de `PAGOS_HUELLA_SECRET` (o de `PAGOS_SECRET`, si aquella no
   estaba) al FINAL de `PAGOS_HUELLA_SECRETS_ANTERIORES` (lista separada por comas), y poner la nueva en
   `PAGOS_HUELLA_SECRET`. La app no arranca si la nueva está también en la lista.
3. **Desplegar el mismo SHA:** `./scripts/deploy.sh <sha>`.

No se quita nunca una clave de la lista: un IBAN ligado con ella a una cuenta podría darse de alta en
otra.

## Copias de seguridad

### Qué se copia y qué no

- **Se copia la base de datos entera**: todas las tablas, con rutinas, triggers y eventos. Es donde está
  todo lo que no se puede volver a fabricar (usuarios, saldos, ledgers, retiradas, retos, la cola).
- **No se copia**: los vídeos (viven en Bunny Stream, no en nuestro servidor), Redis (no guarda nada que
  no se rehaga solo), las portadas y la imagen de publicidad del volumen de portadas, el fichero de
  GeoIP (se vuelve a descargar) ni los dos ficheros de configuración (`.env` y `secretos-bd.env`, ver
  «Configuración: dos ficheros»). Hay que tenerlos aparte: sin ellos no se abre nada.
- **La segunda red** es la copia semanal del VPS entero que hace Hostinger.

### Dónde, cuándo y cuánto tiempo

- **Dónde:** Bunny Storage, zona `revolflash-copias` (UE). Cada copia es un fichero
  `bd/AAAA/MM/copia-AAAAMMDDTHHMMSSZ.sql.gz.gpg`: el volcado comprimido y **cifrado**. El volcado en
  claro no sale nunca del servidor.
- **Cuándo:** todos los días a las **03:15 UTC** (la hora en el nombre también es UTC: el cambio de
  hora no le afecta). Si el servidor estaba parado a esa hora, la hace al volver. Lo programa el
  servicio `copias` del compose de producción: el servidor no tiene cron ni nada instalado para esto, y
  `deploy.sh` comprueba en cada despliegue que el servicio funciona.
- **Comprobación:** tras subirla, la vuelve a bajar y compara su huella (sha256). Si no casa, la borra y
  avisa.
- **Prueba de restauración:** los **domingos a las 04:15 UTC** restaura la copia de esa noche en una base
  de usar y tirar (`<base de la app>_prueba_copia`, p. ej. `dareflash_prueba_copia`), comprueba que cada tabla tiene las filas que tenía al
  copiar y que están todas las migraciones, y la borra (también si falla).
- **Cuánto tiempo:** las 7 últimas diarias, una por semana de las 4 últimas semanas y una por mes de los
  6 últimos meses. **Nunca se borra nada si la copia de hoy no ha salido bien.**
- **Avisos al `ADMIN_EMAIL`:** si una copia o una prueba falla, en el momento. Y una vez al día el worker
  mira Bunny, con la contraseña de **solo lectura** de la zona (`COPIAS_LECTURA_*`, que no puede borrar):
  si la última copia tiene más de 26 h o la última prueba buena más de 8 días, avisa (una vez por
  problema). `/api/health` lo enseña en `copias: { ultimaHaceH, pruebaOk }`.
  Al desplegar por primera vez, o en un servidor con la zona vacía, llega un correo de aviso; es
  esperado.

### La contraseña

Las copias se cifran con **una sola contraseña**, `COPIAS_CLAVE` (40 caracteres, de
`openssl rand -hex 20`). Está en **dos sitios y en ninguno más**: el `secretos-bd.env` del servidor y
**una copia en papel que guarda el titular**. **Nunca en el repositorio**, ni en un correo, ni en un chat. Sin ella las
copias no se pueden abrir: no hay forma de recuperarla.

### Restaurar

Desde la carpeta del repositorio, en el servidor:

```bash
./scripts/restaurar-copia.sh ultima                    # la última copia
./scripts/restaurar-copia.sh 2026-12-10                # la de ese día (UTC)
./scripts/restaurar-copia.sh ultima dareflash_nueva    # con el nombre de base que elijas
```

Carga la copia en una **base NUEVA** (por defecto `dareflash_restaurada_AAAAMMDD`): nunca encima de una
que exista ni de la que usa la app, así que lanzarlo no rompe nada. Comprueba que cada tabla tiene las
filas que tenía al hacer la copia, da permiso sobre ella al usuario de la app y dice al final que salió
bien. Si algo falla (contraseña equivocada, copia dañada, carga cortada), lo dice claro y no deja una
base a medias.

Para que la app pase a usarla:

1. En `~/dareflash-config/.env` (el general), cambiar el final de `DATABASE_URL` (lo que va tras la última `/`) por
   el nombre de la base restaurada.
2. Desplegar el mismo SHA: `./scripts/deploy.sh <sha>`. Recrea la web y el worker con el `.env` nuevo.
3. La base vieja no se borra sola: se borra a mano cuando ya no haga falta.

**En un servidor NUEVO** hacen falta Docker, este repositorio y los dos ficheros de
`~/dareflash-config/`:

1. **`.env`**, el general (el runbook dice qué va en él).
2. **`secretos-bd.env`** (`chmod 600`), con:
   - `MARIADB_ROOT_PASSWORD`: si la base todavía no existe, una nueva, de `openssl rand -hex 32`;
   - `COPIAS_BUNNY_ZONA` y `COPIAS_BUNNY_HOST`;
   - `COPIAS_BUNNY_CLAVE`: la contraseña de la zona, en el panel de Bunny;
   - `COPIAS_CLAVE`, si se quiere: si no está, el guion la pide por teclado.

Si falta `secretos-bd.env`, el guion se para y explica qué poner: sin él, MariaDB no arranca y no se
puede bajar ninguna copia. La contraseña tecleada es la del papel: no se ve al escribirla y no se guarda
en ningún sitio (los espacios y guiones no cuentan; mayúsculas o minúsculas da igual).

**Límite conocido:** la clave de la zona de Bunny (en `secretos-bd.env`) puede **borrar** copias. Ni la
web ni el worker la tienen, pero si alguien entrara en el servidor, podría leerla y borrarlas. Para eso está la segunda red, la copia semanal del VPS
de Hostinger.

---

## Tests

Vitest sobre Node, con **una base de datos por worker** (las crea y migra el `globalSetup`).

Además de los unitarios hay tests **estructurales**: no comprueban un resultado, fijan una
decisión que se podría deshacer en silencio. Casi todos nacieron de un fallo real, así que **no
se borran para "limpiar"**. Al tocar uno, la comprobación no es que pase en verde: es romper el
invariante a propósito y confirmar que se pone rojo.

Hooks de husky: **pre-commit** = lint-staged + typecheck; **pre-push** = build sin variables;
**commit-msg** = Conventional Commits.

---

## Arquitectura, en dos líneas

Next.js (App Router) + React + Prisma sobre MariaDB. `src/lib/` es lógica pura y testeable;
`src/server/` es todo lo que toca base de datos o red; `src/app/` son las pantallas y los
endpoints. Toda ruta que muta estado pasa por un envoltorio que comprueba origen, sesión y CSRF
— hay un test que recorre las rutas y falla si alguna se lo salta.

El detalle de convenciones para trabajar en el código está en [`CLAUDE.md`](CLAUDE.md).

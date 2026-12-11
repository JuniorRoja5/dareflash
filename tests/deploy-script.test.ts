/**
 * EL SCRIPT DE DESPLIEGUE (scripts/deploy.sh): se ejecuta DE VERDAD, con `docker`, `git` y `curl`
 * falsos al principio del PATH que anotan lo que se les pide y responden lo que cada caso necesita.
 *
 * Lo que se fija, porque cada cosa es la que impide desplegar algo que no debía:
 *  - Sin imagen, no se despliega: si CI FALLÓ, lo dice y se para; si no ha terminado, espera con tope
 *    y se para. En ninguno de los dos se descarga, se migra ni se arranca nada.
 *  - Si el health responde con OTRO commit, lo dice y sale con error (no «desplegado»).
 *  - Volver atrás con migraciones posteriores exige `--acepto-esquema-nuevo`, y no migra.
 *  - El camino bueno va en orden: descargar → migrar → arrancar → health con ESE commit.
 *
 * Para romperlo a propósito: en deploy.sh, quitar el `morir` del caso `fallo:*` (rojo «CI falló»);
 * quitar la comparación `"$COMMIT" != "$SHA"` (rojo «otro commit»); quitar el `morir` del tope de espera
 * (rojo «no ha terminado»).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { sinComentarios } from "./helpers/grafo-imports";
import { falso } from "./helpers/valores-falsos";

const RAIZ = path.resolve(__dirname, "..");
const VIEJO = "a".repeat(40);
const NUEVO = "b".repeat(40);
const OTRO = "c".repeat(40);
const MIGRACIONES = "20260101000000_una 20260201000000_otra";

/**
 * Lo que dice el health de una versión SANA: la web con ese commit y `ok`, y el worker latiendo con
 * ESE commit, hace 3 s y vivo desde hace 40 (Fase 11 · worker vigilado). Formato de `salud()`:
 * `<commit> <status> <worker.commit> <worker.haceS> <worker.vivoS>`.
 */
const sano = (sha: string) => `${sha} ok ${sha} 3 40`;

/** En Windows, el bash de Git (el de System32 es el de WSL, y no ve estos ficheros). */
function bash(): string {
  if (process.platform !== "win32") return "bash";
  const exec = execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim();
  return path.resolve(exec, "..", "..", "..", "bin", "bash.exe");
}

const FALSOS = mkdtempSync(path.join(tmpdir(), "deploy-falsos-"));
afterAll(() => rmSync(FALSOS, { recursive: true, force: true }));

writeFileSync(
  path.join(FALSOS, "docker"),
  `#!/usr/bin/env bash
echo "docker $*" >> "$FAKE_LOG"
case "$1" in
  manifest) [ "\${FAKE_IMAGEN_EXISTE:-1}" = 1 ]; exit $? ;;
  image)
    if [ "$2" = "inspect" ]; then
      img="\${@: -1}"
      # Con --format, la etiqueta revision: la de su tag (así migrate-prod ve el SHA que se despliega).
      if [ "$3" = "--format" ]; then echo "\${img##*:}"; exit 0; fi
      # Sin --format, «¿existe en local?»: sin FAKE_LOCALES, todas; con, solo las de la lista.
      [ -z "\${FAKE_LOCALES+x}" ] && exit 0
      for x in $FAKE_LOCALES; do [ "$x" = "$img" ] && exit 0; done
      exit 1
    fi
    exit 0 ;;
  images) for x in \${FAKE_IMAGENES:-}; do echo "$x"; done; exit 0 ;;
  # La etiqueta revision del contenedor web en marcha.
  inspect) echo "\${FAKE_SHA_WEB:-}"; exit 0 ;;
  compose)
    echo "IMAGE_TAG=\${IMAGE_TAG:-}" >> "$FAKE_LOG"
    case "$*" in
      *" ps -q web"*) [ -n "\${FAKE_SHA_WEB:-}" ] && echo cont-web; exit 0 ;;
      *" exec -T caddy "*)
        case "$*" in
          *" validate "*)
            [ "\${FAKE_CADDY_VALIDA:-1}" = 1 ] && exit 0
            echo "Error: adapting config using caddyfile: Caddyfile:3: unrecognized directive: rediir"; exit 1 ;;
          *" reload "*)
            [ "\${FAKE_CADDY_RECARGA:-1}" = 1 ] && exit 0
            echo "Error: sending configuration to instance: connection refused"; exit 1 ;;
          *) cat >/dev/null; exit 0 ;;
        esac ;;
      *" exec -T copias "*)
        # La comprobación de las copias: por defecto bien, y con el SHA que se acaba de etiquetar.
        [ "\${FAKE_COPIAS_OK:-1}" = 1 ] || { echo "  MAL destino (Bunny Storage) accesible: HTTP 401"; exit 1; }
        sha=$(grep -oE 'dareflash-web:[0-9a-f]{40} ' "$FAKE_LOG" | tail -1 | cut -d: -f2 | tr -d ' ')
        echo "  ok  destino (Bunny Storage) accesible"
        echo "copias comprobadas \${FAKE_COPIAS_SHA:-$sha}"; exit 0 ;;
      *" exec -T web printenv"|*" exec -T worker printenv")
        # El entorno de un contenedor en marcha (paso 6e). Por defecto, sin ningún secreto de la base.
        [ "\${FAKE_PRINTENV_FALLA:-0}" = 1 ] && { echo "service is not running" >&2; exit 1; }
        case "$*" in *" web "*) e="\${FAKE_ENV_WEB:-}" ;; *) e="\${FAKE_ENV_WORKER:-}" ;; esac
        printf 'PATH=/usr/local/bin\\nNODE_ENV=production\\nDATABASE_URL=mysql://app@mariadb/x\\n'
        [ -n "$e" ] && printf '%b\\n' "$e"
        exit 0 ;;
      *" exec "*)
        if grep -q " up -d" "$FAKE_LOG"; then h="\${FAKE_HEALTH_DESPUES:-}"; else h="\${FAKE_HEALTH_ANTES:-}"; fi
        [ -n "$h" ] && { echo "$h"; exit 0; }
        exit 1 ;;
      *"ls -1 prisma/migrations"*)
        for m in $FAKE_MIGRACIONES; do echo "$m"; done; echo migration_lock.toml; exit 0 ;;
    esac ;;
esac
exit 0
`,
  { mode: 0o755 },
);

writeFileSync(
  path.join(FALSOS, "git"),
  `#!/usr/bin/env bash
echo "git $*" >> "$FAKE_LOG"
case "$1" in
  rev-parse)
    ref="\${@: -1}"; ref="\${ref%"^{commit}"}"
    [ "$ref" = "HEAD" ] && ref="$FAKE_HEAD"
    [[ "$ref" =~ ^[0-9a-f]{40}$ ]] && { echo "$ref"; exit 0; }
    exit 1 ;;
  merge-base)
    if [ "$4" = "origin/main" ]; then [ "\${FAKE_EN_MAIN:-1}" = 1 ]; exit $?; fi
    printf '%s\\n' \${FAKE_ANCESTROS:-} | grep -qx "$3>$4"; exit $? ;;
  diff)
    [ "$2" = "--quiet" ] && exit 0
    for f in \${FAKE_POSTERIORES:-}; do echo "prisma/migrations/$f/migration.sql"; done; exit 0 ;;
  show)
    # El worker de un commit: por defecto el de hoy (late); los SHA de FAKE_SIN_LATIDO, uno de antes.
    case "$2" in
      *:scripts/worker.ts)
        [ "\${FAKE_GIT_SHOW_FALLA:-0}" = 1 ] && { echo "fatal: unable to read 1a2b3c" >&2; exit 128; }
        for x in \${FAKE_SIN_LATIDO:-}; do [ "$x" = "\${2%%:*}" ] && { echo "// worker sin latido"; exit 0; }; done
        if [ "\${FAKE_WORKER_GRANDE:-0}" = 1 ]; then
          # La marca al PRINCIPIO y >500 KB detrás (más que el búfer de una tubería). Con \`exec\`, el que
          # recibe el SIGPIPE es ESTE proceso, como le pasaría al git de verdad.
          echo "latido: (now) => anotarLatido(prisma, {})"
          exec awk 'BEGIN { for (i = 0; i < 20000; i++) print "// relleno relleno relleno" }'
        fi
        cat scripts/worker.ts; exit 0 ;;
    esac
    # Por defecto, el MISMO Caddyfile que el del disco; con FAKE_CADDYFILE_DISTINTO=1, otro.
    if [ "\${FAKE_CADDYFILE_DISTINTO:-0}" = 1 ]; then echo "otro.test {"; echo "}"; else cat caddy/Caddyfile; fi
    exit 0 ;;
  ls-tree)
    if [ "\${@: -1}" = "scripts/copias.ts" ]; then
      for x in \${FAKE_SIN_COPIAS:-}; do [ "$x" = "$3" ] && exit 0; done
      echo scripts/copias.ts; exit 0
    fi
    if [ "\${@: -1}" = "scripts/worker.ts" ]; then
      # Como el de verdad: con el fichero, su nombre; sin él, nada y 0; si git falla, 128.
      [ "\${FAKE_GIT_LSTREE_FALLA:-0}" = 1 ] && { echo "fatal: not a tree object" >&2; exit 128; }
      for x in \${FAKE_SIN_WORKER:-}; do [ "$x" = "$3" ] && exit 0; done
      echo scripts/worker.ts; exit 0
    fi
    for m in $FAKE_MIGRACIONES; do echo "prisma/migrations/$m"; done
    echo prisma/migrations/migration_lock.toml; exit 0 ;;
esac
exit 0
`,
  { mode: 0o755 },
);

writeFileSync(
  path.join(FALSOS, "curl"),
  // Como el de verdad con `-D <cabeceras> -o <cuerpo> -w '%{http_code}'`: cabeceras y cuerpo a sus
  // ficheros, el código HTTP por la salida.
  `#!/usr/bin/env bash
echo "curl $*" >> "$FAKE_LOG"
cab=/dev/null; cuerpo=/dev/null
while [ $# -gt 0 ]; do
  case "$1" in -D) cab="$2"; shift ;; -o) cuerpo="$2"; shift ;; esac
  shift
done
printf '%b' "\${FAKE_CI_CABECERAS:-}" > "$cab"
printf '%s' "$FAKE_CI_JSON" > "$cuerpo"
printf '%s' "\${FAKE_CI_CODIGO:-200}"
`,
  { mode: 0o755 },
);

/** Los ficheros de configuración de la prueba (su contenido da igual: el `docker` falso no los lee). */
const SECRETOS_BD_FALSO = path.join(FALSOS, "secretos-bd.env");
writeFileSync(SECRETOS_BD_FALSO, "");
const ENV_GENERAL_LIMPIO = path.join(FALSOS, "env-general.env");
writeFileSync(ENV_GENERAL_LIMPIO, "APP_URL=https://ejemplo.test\nNODE_ENV=production\n");

const ci = (status: string, conclusion: string | null) =>
  JSON.stringify({ total_count: 1, workflow_runs: [{ id: 1, status, conclusion }] }, null, 2);

let n = 0;
/** Ejecuta un script de scripts/ con los falsos delante. El historial va a un fichero de la prueba. */
function ejecutar(script: string, args: string[], env: Record<string, string>) {
  const log = path.join(FALSOS, `log-${++n}.txt`);
  writeFileSync(log, "");
  // Los falsos se anteponen DENTRO de bash: el bash de Git en Windows es un lanzador que pone su propio
  // /mingw64/bin (con el git de verdad) delante de lo que le llegue en PATH.
  const lanzar = `PATH="$(cygpath -u "$FAKE_DIR" 2>/dev/null || echo "$FAKE_DIR"):$PATH" exec bash scripts/${script} "$@"`;
  const r = spawnSync(bash(), ["-c", lanzar, script, ...args], {
    cwd: RAIZ,
    encoding: "utf8",
    // Un script que se queda en bucle (p.ej. si alguien quita el tope de espera) tiene que FALLAR, no
    // colgar la suite: `spawnSync` bloquea y el timeout de vitest no lo interrumpe.
    timeout: 20_000,
    env: {
      ...process.env,
      FAKE_DIR: FALSOS,
      FAKE_LOG: log,
      FAKE_HEAD: NUEVO,
      FAKE_MIGRACIONES: MIGRACIONES,
      FAKE_CI_JSON: ci("completed", "success"),
      DEPLOY_ESPERA_MAX_S: "60",
      DEPLOY_ESPERA_PASO_S: "0",
      DEPLOY_HEALTH_MAX_S: "0",
      DEPLOY_HEALTH_PASO_S: "0",
      // Nunca en el repositorio: cada ejecución, su historial.
      DEPLOY_HISTORIAL: path.join(FALSOS, `historial-${n}.txt`),
      // Los dos ficheros de configuración (PBK): por defecto, bien separados.
      DEPLOY_SECRETOS_BD: SECRETOS_BD_FALSO,
      DEPLOY_ENV_GENERAL: ENV_GENERAL_LIMPIO,
      ...env,
    },
  });
  const llamadas = readFileSync(log, "utf8").split("\n").filter(Boolean);
  return { codigo: r.status, salida: `${r.stdout}\n${r.stderr}`, llamadas };
}
const desplegar = (args: string[], env: Record<string, string>) => ejecutar("deploy.sh", args, env);

/** Lo que de verdad cambia producción: descargar, migrar o arrancar. */
const TOCA_PRODUCCION = /^docker (pull|tag)|compose[^\n]* (run|up)\b/;

describe("deploy.sh: el camino bueno", () => {
  it("descarga, migra con la imagen de ESE SHA, arranca y comprueba el health", () => {
    const r = desplegar([NUEVO], {
      FAKE_HEALTH_ANTES: `${VIEJO} ok`,
      FAKE_HEALTH_DESPUES: sano(NUEVO),
      FAKE_ANCESTROS: `${VIEJO}>${NUEVO}`,
    });
    expect(r.salida).toContain(`DESPLEGADO ${NUEVO}`);
    expect(r.codigo).toBe(0);
    const i = (re: RegExp) => r.llamadas.findIndex((l) => re.test(l));
    expect(i(/^docker pull .*dareflash-web:b{40}/)).toBeGreaterThan(-1);
    expect(i(/^docker pull/)).toBeLessThan(i(/compose[^\n]* run --rm -T migrate$/));
    expect(i(/compose[^\n]* run --rm -T migrate$/)).toBeLessThan(i(/compose[^\n]* up -d$/));
    expect(i(/^docker tag .*:b{40} .*dareflash-web:desplegada$/)).toBeLessThan(i(/ up -d$/));
    expect(r.salida).toContain(`./scripts/deploy.sh ${VIEJO}`); // cómo volver atrás
  });
});

describe("deploy.sh: el límite de la API de GitHub no se confunde con un fallo de CI", () => {
  it("un 403 por límite dice a qué hora reintentar, NO «CI falló», y no toca nada", () => {
    const reset = Date.UTC(2026, 10, 11, 15, 42) / 1000;
    const r = desplegar([NUEVO], {
      TZ: "UTC",
      FAKE_IMAGEN_EXISTE: "0",
      FAKE_CI_CODIGO: "403",
      FAKE_CI_CABECERAS: `HTTP/2 403\\r\\nx-ratelimit-remaining: 0\\r\\nx-ratelimit-reset: ${reset}\\r\\n`,
      FAKE_CI_JSON: '{"message":"API rate limit exceeded"}',
    });
    expect(r.codigo).not.toBe(0);
    expect(r.salida).toMatch(/GitHub ha limitado las consultas/);
    // `date` llama UTC «UTC» en Ubuntu y «GMT» en el bash de Git; la hora es lo que importa.
    expect(r.salida).toMatch(/vuelve a intentarlo a las 15:42 (UTC|GMT)/);
    expect(r.salida).not.toMatch(/CI FALLÓ/);
    expect(r.llamadas.filter((l) => TOCA_PRODUCCION.test(l))).toEqual([]);
  });

  it("mira el REGISTRO antes que la API: si las imágenes ya están, no gasta ni una consulta", () => {
    const r = desplegar([NUEVO], {
      FAKE_HEALTH_ANTES: `${VIEJO} ok`,
      FAKE_HEALTH_DESPUES: sano(NUEVO),
      FAKE_ANCESTROS: `${VIEJO}>${NUEVO}`,
    });
    expect(r.codigo).toBe(0);
    expect(r.llamadas.some((l) => l.startsWith("curl "))).toBe(false);
  });

  it("y espera al menos 60 s entre consultas", () => {
    expect(readFileSync(path.join(RAIZ, "scripts", "deploy.sh"), "utf8")).toMatch(
      /^ESPERA_PASO_S="\$\{DEPLOY_ESPERA_PASO_S:-(\d+)\}"$/m,
    );
    const paso = /DEPLOY_ESPERA_PASO_S:-(\d+)/.exec(
      readFileSync(path.join(RAIZ, "scripts", "deploy.sh"), "utf8"),
    )?.[1];
    expect(Number(paso)).toBeGreaterThanOrEqual(60);
  });
});

describe("deploy.sh: sin imagen no se despliega", () => {
  it("si CI FALLÓ (tests rojos), lo dice y no toca nada", () => {
    const r = desplegar([NUEVO], {
      FAKE_IMAGEN_EXISTE: "0",
      FAKE_CI_JSON: ci("completed", "failure"),
      FAKE_HEALTH_ANTES: `${VIEJO} ok`,
    });
    expect(r.codigo).not.toBe(0);
    expect(r.salida).toMatch(/CI FALLÓ/);
    expect(r.salida).toMatch(/sin tests verdes no hay imagen/);
    expect(r.llamadas.filter((l) => TOCA_PRODUCCION.test(l))).toEqual([]);
  });

  it("si CI no ha terminado, espera hasta el tope y se para sin tocar nada", () => {
    const r = desplegar([NUEVO], {
      FAKE_IMAGEN_EXISTE: "0",
      FAKE_CI_JSON: ci("in_progress", null),
      DEPLOY_ESPERA_MAX_S: "0",
    });
    expect(r.codigo).not.toBe(0);
    expect(r.salida).toMatch(/CI no ha publicado las imágenes/);
    expect(r.salida).toMatch(/en_curso/);
    expect(r.llamadas.filter((l) => TOCA_PRODUCCION.test(l))).toEqual([]);
  });

  it("un commit que no está en main no se despliega (CI no publica sus imágenes)", () => {
    const r = desplegar([NUEVO], { FAKE_EN_MAIN: "0" });
    expect(r.codigo).not.toBe(0);
    expect(r.salida).toMatch(/no está en main/);
    expect(r.llamadas.filter((l) => TOCA_PRODUCCION.test(l))).toEqual([]);
  });
});

describe("deploy.sh: el health tiene que ser el commit desplegado", () => {
  it("si responde con OTRO commit, lo dice claramente y sale con error", () => {
    const r = desplegar([NUEVO], {
      FAKE_HEALTH_ANTES: `${VIEJO} ok`,
      FAKE_HEALTH_DESPUES: `${OTRO} ok`,
      FAKE_ANCESTROS: `${VIEJO}>${NUEVO}`,
      DEPLOY_HEALTH_MAX_S: "60",
    });
    expect(r.codigo).toBe(3);
    expect(r.salida).toContain(`el health responde con el commit ${OTRO}, NO con ${NUEVO}`);
    expect(r.salida).not.toContain("DESPLEGADO");
  });

  it("si no llega a responder ok, se para en el tope y dice cómo volver", () => {
    const r = desplegar([NUEVO], {
      FAKE_HEALTH_ANTES: `${VIEJO} ok`,
      FAKE_HEALTH_DESPUES: `${NUEVO} degraded`,
      FAKE_ANCESTROS: `${VIEJO}>${NUEVO}`,
    });
    expect(r.codigo).toBe(4);
    expect(r.salida).toContain(`./scripts/deploy.sh ${VIEJO}`);
    expect(r.salida).not.toContain("DESPLEGADO");
  });
});

/**
 * EL WORKER (Fase 11 · worker vigilado). El 19 nov el worker murió al arrancar, en bucle, y este script
 * dijo «DESPLEGADO»: solo miraba la web. Ahora, con la web ya buena, espera al latido del worker.
 */
describe("deploy.sh: el worker tiene que ser ESTE commit y estar vivo", () => {
  const base = { FAKE_HEALTH_ANTES: sano(VIEJO), FAKE_ANCESTROS: `${VIEJO}>${NUEVO}` };
  const conTope = { DEPLOY_HEALTH_MAX_S: "1", DEPLOY_HEALTH_PASO_S: "1" };

  it("latido del commit desplegado, reciente y vivo: DESPLEGADO", () => {
    const r = desplegar([NUEVO], { ...base, FAKE_HEALTH_DESPUES: `${NUEVO} ok ${NUEVO} 2 45` });
    expect(r.codigo).toBe(0);
    expect(r.salida).toContain(`DESPLEGADO ${NUEVO}`);
    expect(r.salida).toContain("el worker late con él");
    expect(r.salida).not.toContain("anterior a la vigilancia");
  });

  it("latido de OTRO commit hasta el tope: error, dice cuál es y cómo volver", () => {
    const r = desplegar([NUEVO], {
      ...base,
      ...conTope,
      FAKE_HEALTH_DESPUES: `${NUEVO} ok ${VIEJO} 2 900`,
    });
    expect(r.codigo).toBe(5);
    expect(r.salida).toContain("el worker no arranca");
    expect(r.salida).toContain(VIEJO);
    expect(r.salida).toContain("logs --tail=100 worker");
    expect(r.salida).toContain(`./scripts/deploy.sh ${VIEJO}`);
    expect(r.salida).not.toContain("DESPLEGADO");
  });

  it("sin ningún latido en el tope: error, «el worker no arranca»", () => {
    const r = desplegar([NUEVO], { ...base, ...conTope, FAKE_HEALTH_DESPUES: `${NUEVO} ok` });
    expect(r.codigo).toBe(5);
    expect(r.salida).toMatch(/el worker no arranca: .*ni un latido/);
    expect(r.salida).not.toContain("DESPLEGADO");
  });

  it("EN BUCLE: latido bueno y reciente, pero el proceso no lleva vivo ni dos latidos: error", () => {
    // Lo que pasó el 19 nov: el worker alcanza a latir y muere; cada reinicio empieza de cero.
    const r = desplegar([NUEVO], {
      ...base,
      ...conTope,
      FAKE_HEALTH_DESPUES: `${NUEVO} ok ${NUEVO} 1 5`,
    });
    expect(r.codigo).toBe(5);
    expect(r.salida).toContain("no se queda vivo");
    expect(r.salida).not.toContain("DESPLEGADO");
  });

  it("latido VIEJO (el worker murió hace rato): error", () => {
    const r = desplegar([NUEVO], {
      ...base,
      ...conTope,
      FAKE_HEALTH_DESPUES: `${NUEVO} ok ${NUEVO} 300 600`,
    });
    expect(r.codigo).toBe(5);
    expect(r.salida).not.toContain("DESPLEGADO");
  });
});

/**
 * VOLVER ATRÁS A UN COMMIT QUE NO SABE LATIR. Su worker no anota latido y su health no tiene `worker`:
 * exigírselo convertía la vía de emergencia en «el worker no arranca» con todo sano, y sin recargar
 * Caddy. Se decide por el commit (su `scripts/worker.ts`), no por el health.
 */
describe("deploy.sh: volver atrás a un commit anterior a la vigilancia del worker", () => {
  // El health de una versión vieja: sin el campo `worker`.
  const atras = {
    FAKE_HEALTH_ANTES: sano(NUEVO),
    FAKE_HEALTH_DESPUES: `${VIEJO} ok`,
    FAKE_ANCESTROS: `${VIEJO}>${NUEVO}`,
    DEPLOY_HEALTH_MAX_S: "1",
    DEPLOY_HEALTH_PASO_S: "1",
  };
  const caddy = (r: { llamadas: string[] }, orden: string) =>
    r.llamadas.findIndex((l) => l.includes(" exec -T caddy caddy " + orden + " "));

  it("sin latido en ese commit: AVISA, valida y recarga Caddy, y DESPLEGADO con código 0", () => {
    const r = desplegar([VIEJO], { ...atras, FAKE_SIN_LATIDO: VIEJO });
    expect(r.codigo).toBe(0);
    expect(r.salida).toContain(
      "AVISO: este commit es anterior a la vigilancia del worker: no se puede comprobar que esté vivo.",
    );
    expect(r.salida).toContain("logs --tail=100 worker");
    expect(r.salida).not.toContain("el worker no arranca");
    expect(r.llamadas).toContain(`git show ${VIEJO}:scripts/worker.ts`);
    expect(caddy(r, "validate")).toBeGreaterThan(-1);
    expect(caddy(r, "reload")).toBeGreaterThan(caddy(r, "validate"));
    expect(r.salida).toContain(`DESPLEGADO ${VIEJO}`);
    // Y la línea final no dice que el worker late: no se ha comprobado.
    expect(r.salida).not.toContain("el worker late con él");
    expect(r.salida).toContain("el worker NO se ha podido comprobar");
  });

  it("control: si ese commit SÍ sabe latir y no late, sigue siendo error 5", () => {
    const r = desplegar([VIEJO], atras);
    expect(r.codigo).toBe(5);
    expect(r.salida).toContain("el worker no arranca");
    expect(r.salida).not.toContain("anterior a la vigilancia");
    expect(r.salida).not.toContain("DESPLEGADO");
  });

  it("un worker GRANDE con la marca al principio sabe latir (la detección no depende de un SIGPIPE)", () => {
    // Con `git show | grep -q` y `pipefail`, grep sale al primer acierto, git recibe SIGPIPE (141) y la
    // tubería «falla»: se tomaba por «no sabe latir» y la vigilancia se SALTABA, el lado peligroso.
    const r = desplegar([NUEVO], {
      FAKE_HEALTH_ANTES: sano(VIEJO),
      FAKE_HEALTH_DESPUES: sano(NUEVO),
      FAKE_ANCESTROS: `${VIEJO}>${NUEVO}`,
      FAKE_WORKER_GRANDE: "1",
    });
    expect(r.salida).not.toContain("anterior a la vigilancia");
    expect(r.salida).toContain(`Comprobando que el worker es ${NUEVO} y está vivo`);
    expect(r.salida).toContain("el worker late con él");
    expect(r.codigo).toBe(0);
  });

  it("y uno grande con el worker muerto sigue siendo error 5", () => {
    const r = desplegar([VIEJO], { ...atras, FAKE_WORKER_GRANDE: "1" });
    expect(r.codigo).toBe(5);
    expect(r.salida).not.toContain("anterior a la vigilancia");
  });

  it("si `scripts/worker.ts` NO EXISTE en ese commit: no sabe latir, avisa y sigue", () => {
    const r = desplegar([VIEJO], { ...atras, FAKE_SIN_WORKER: VIEJO });
    expect(r.codigo).toBe(0);
    expect(r.salida).toContain("AVISO: este commit es anterior a la vigilancia del worker");
    expect(r.salida).toContain(`DESPLEGADO ${VIEJO}`);
  });

  it.each([
    ["ls-tree", { FAKE_GIT_LSTREE_FALLA: "1" }],
    ["show", { FAKE_GIT_SHOW_FALLA: "1" }],
  ])("si `git %s` FALLA: error claro, ni aviso ni Caddy ni DESPLEGADO", (_orden, falla) => {
    const r = desplegar([VIEJO], { ...atras, ...falla });
    expect(r.codigo).toBe(8);
    expect(r.salida).toContain(`no se pudo leer el worker de ${VIEJO} en git`);
    expect(r.salida).toContain("fatal:"); // lo que dice git, no un genérico
    expect(r.salida).not.toContain("anterior a la vigilancia");
    expect(caddy(r, "reload")).toBe(-1);
    expect(r.salida).not.toContain("DESPLEGADO");
  });

  it("la marca que busca deploy.sh está en el worker de HOY (un renombrado no apaga la vigilancia)", () => {
    // Si `anotarLatido(` dejara de aparecer en scripts/worker.ts, deploy.sh trataría TODO commit nuevo
    // como «anterior a la vigilancia»: avisaría y seguiría, sin esperar al latido nunca más.
    const script = readFileSync(path.join(RAIZ, "scripts", "deploy.sh"), "utf8");
    const marca = /^MARCA_LATIDO='([^']+)'$/m.exec(script)?.[1];
    expect(marca, "no se encontró MARCA_LATIDO en deploy.sh").toBeTruthy();
    const worker = sinComentarios(readFileSync(path.join(RAIZ, "scripts", "worker.ts"), "utf8"));
    expect(worker, `scripts/worker.ts ya no contiene «${marca}»`).toContain(marca);
  });
});

/**
 * CADDY (Fase 11 · worker vigilado, corrección 2). Caddy monta `caddy/` pero NO relee el fichero: un
 * Caddyfile nuevo no se servía hasta un `caddy reload` a mano. Ahora deploy.sh lo valida DENTRO del
 * contenedor de Caddy y solo entonces lo recarga.
 */
describe("deploy.sh: Caddy valida ANTES de recargar, y un fallo no se da por bueno", () => {
  const base = {
    FAKE_HEALTH_ANTES: sano(VIEJO),
    FAKE_HEALTH_DESPUES: sano(NUEVO),
    FAKE_ANCESTROS: `${VIEJO}>${NUEVO}`,
  };
  const caddy = (r: { llamadas: string[] }, orden: string) =>
    r.llamadas.findIndex((l) => l.includes(" exec -T caddy caddy " + orden + " "));

  it("caso bueno: el Caddyfile de ESE SHA, `validate` antes que `reload`, y DESPLEGADO", () => {
    const r = desplegar([NUEVO], base);
    expect(r.codigo).toBe(0);
    expect(r.salida).toContain(`DESPLEGADO ${NUEVO}`);
    expect(r.llamadas).toContain(`git show ${NUEVO}:caddy/Caddyfile`);
    expect(caddy(r, "validate")).toBeGreaterThan(-1);
    expect(caddy(r, "reload")).toBeGreaterThan(caddy(r, "validate"));
    // Y después de arrancar web y worker, no antes.
    expect(caddy(r, "validate")).toBeGreaterThan(r.llamadas.findIndex((l) => / up -d$/.test(l)));
  });

  it("Caddyfile INVÁLIDO: error, dice qué pasa y NO recarga", () => {
    const r = desplegar([NUEVO], { ...base, FAKE_CADDY_VALIDA: "0" });
    expect(r.codigo).toBe(6);
    expect(r.salida).toContain(`el Caddyfile de ${NUEVO} NO es válido. NO se ha recargado`);
    expect(r.salida).toContain("unrecognized directive"); // lo que dice Caddy, no un genérico
    expect(caddy(r, "validate")).toBeGreaterThan(-1);
    expect(caddy(r, "reload")).toBe(-1);
    expect(r.salida).not.toContain("DESPLEGADO");
  });

  it("un `reload` que FALLA: error con su propia salida, sin DESPLEGADO", () => {
    const r = desplegar([NUEVO], { ...base, FAKE_CADDY_RECARGA: "0" });
    expect(r.codigo).toBe(7);
    expect(r.salida).toContain("Caddy NO lo ha podido recargar");
    expect(r.salida).toContain("connection refused");
    expect(r.salida).not.toContain("DESPLEGADO");
  });

  it("al volver atrás, valida y recarga el Caddyfile del SHA DE DESTINO", () => {
    const r = desplegar([VIEJO], {
      FAKE_HEALTH_ANTES: sano(NUEVO),
      FAKE_HEALTH_DESPUES: sano(VIEJO),
      FAKE_ANCESTROS: `${VIEJO}>${NUEVO}`,
    });
    expect(r.codigo).toBe(0);
    expect(r.llamadas).toContain(`git show ${VIEJO}:caddy/Caddyfile`);
    expect(r.llamadas.some((l) => l.includes(`git show ${NUEVO}:`))).toBe(false);
    expect(caddy(r, "reload")).toBeGreaterThan(caddy(r, "validate"));
  });

  // Caddy queda con el temporal; si su contenedor se reinicia, vuelve al fichero montado del disco.
  const AVISO = /AVISO: Caddy sirve el Caddyfile de a{40}, pero el del disco/;
  const atras = {
    FAKE_HEALTH_ANTES: sano(NUEVO),
    FAKE_HEALTH_DESPUES: sano(VIEJO),
    FAKE_ANCESTROS: `${VIEJO}>${NUEVO}`,
  };

  it("vuelta atrás con un Caddyfile DISTINTO del disco: avisa (no es un error)", () => {
    const r = desplegar([VIEJO], { ...atras, FAKE_CADDYFILE_DISTINTO: "1" });
    expect(r.codigo).toBe(0);
    expect(r.salida).toMatch(AVISO);
    expect(r.salida).toContain("si el\ncontenedor de Caddy se reinicia, cargará el del disco");
    expect(r.salida).toContain(`DESPLEGADO ${VIEJO}`);
  });

  it("con el MISMO Caddyfile que el disco: no avisa", () => {
    const r = desplegar([VIEJO], atras);
    expect(r.codigo).toBe(0);
    expect(r.salida).not.toMatch(/AVISO: Caddy/);
  });
});

describe("deploy.sh: volver atrás", () => {
  const atras = {
    FAKE_HEALTH_ANTES: `${NUEVO} ok`,
    FAKE_HEALTH_DESPUES: sano(VIEJO),
    FAKE_ANCESTROS: `${VIEJO}>${NUEVO}`,
  };

  it("con migraciones posteriores, se para y las lista si no se acepta el esquema nuevo", () => {
    const r = desplegar([VIEJO], { ...atras, FAKE_POSTERIORES: "20261101000000_nueva" });
    expect(r.codigo).not.toBe(0);
    expect(r.salida).toContain("20261101000000_nueva");
    expect(r.salida).toMatch(/--acepto-esquema-nuevo/);
    expect(r.llamadas.filter((l) => TOCA_PRODUCCION.test(l))).toEqual([]);
  });

  it("aceptándolo, vuelve SIN migrar (Prisma no deshace)", () => {
    const r = desplegar([VIEJO, "--acepto-esquema-nuevo"], {
      ...atras,
      FAKE_POSTERIORES: "20261101000000_nueva",
    });
    expect(r.salida).toContain(`DESPLEGADO ${VIEJO}`);
    expect(r.codigo).toBe(0);
    expect(r.llamadas.some((l) => / run --rm -T migrate$/.test(l))).toBe(false);
    expect(r.llamadas.some((l) => / up -d$/.test(l))).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------
// El cron de geoip y la limpieza (2026-11-12: un `docker image prune -a` borró las imágenes de geoip y
// migrate y su etiqueta `desplegada`; el cron habría fallado en diciembre)
// ---------------------------------------------------------------------------------------------------

const R = "ghcr.io/juniorroja5";
const SERV = ["web", "worker", "migrate", "geoip"];
const imagenesDe = (sha: string) => SERV.map((s) => `${R}/dareflash-${s}:${sha}`);
const ANTIGUO = "d".repeat(40);

describe("el cron de geoip NO depende de la etiqueta local `desplegada`", () => {
  it("sin la etiqueta ni la imagen en local: resuelve el SHA EN MARCHA, la descarga y la usa", () => {
    const r = ejecutar("geoip-mensual.sh", [], { FAKE_SHA_WEB: NUEVO, FAKE_LOCALES: "" });
    expect(r.codigo).toBe(0);
    const i = (re: RegExp) => r.llamadas.findIndex((l) => re.test(l));
    expect(i(new RegExp(`^docker pull --quiet ${R}/dareflash-geoip:${NUEVO}$`))).toBeGreaterThan(
      -1,
    );
    expect(i(/compose[^\n]* run --rm -T geoip$/)).toBeGreaterThan(i(/^docker pull/));
    // Y corre con la imagen de ESE SHA, no con `desplegada`.
    const run = i(/compose[^\n]* run --rm -T geoip$/);
    // (el falso apunta el IMAGE_TAG justo DESPUÉS de cada llamada a compose)
    expect(r.llamadas[run + 1]).toBe(`IMAGE_TAG=${NUEVO}`);
  });

  it("si la imagen ya está, no descarga nada", () => {
    const r = ejecutar("geoip-mensual.sh", [], {
      FAKE_SHA_WEB: NUEVO,
      FAKE_LOCALES: imagenesDe(NUEVO).join(" "),
    });
    expect(r.codigo).toBe(0);
    expect(r.llamadas.some((l) => l.startsWith("docker pull"))).toBe(false);
  });

  it("con web parado no adivina: lo dice y no ejecuta nada", () => {
    const r = ejecutar("geoip-mensual.sh", [], { FAKE_SHA_WEB: "" });
    expect(r.codigo).not.toBe(0);
    expect(r.salida).toMatch(/el contenedor web no está en marcha/);
    expect(r.llamadas.some((l) => / run /.test(l))).toBe(false);
  });
});

describe("la limpieza (scripts/limpiar.sh): conserva lo desplegado y lo anterior, borra el resto", () => {
  it("se quedan las cuatro de la versión en marcha y las cuatro de la anterior", () => {
    const historial = path.join(FALSOS, "historial-limpieza.txt");
    writeFileSync(historial, `${ANTIGUO}\n${VIEJO}\n${NUEVO}\n`);
    const todas = [
      ...imagenesDe(NUEVO),
      ...imagenesDe(VIEJO),
      ...imagenesDe(ANTIGUO),
      ...SERV.map((s) => `${R}/dareflash-${s}:desplegada`),
      "dareflash-web:latest", // construida en el servidor antes de CI
      "mariadb:11.8",
      "caddy:2",
      "<none>:<none>",
    ];
    const r = ejecutar("limpiar.sh", [], {
      FAKE_SHA_WEB: NUEVO,
      FAKE_LOCALES: todas.join(" "),
      FAKE_IMAGENES: todas.join(" "),
      DEPLOY_HISTORIAL: historial,
    });
    expect(r.codigo).toBe(0);
    const borradas = r.llamadas.filter((l) => l.startsWith("docker rmi ")).map((l) => l.slice(11));
    expect(borradas.sort()).toEqual([...imagenesDe(ANTIGUO), "dareflash-web:latest"].sort());
    // Nada de lo que hay que conservar, ni lo de terceros.
    for (const img of [...imagenesDe(NUEVO), ...imagenesDe(VIEJO), "mariadb:11.8", "caddy:2"]) {
      expect(borradas, img).not.toContain(img);
    }
    // Las colgantes y la caché de build, sí; un `prune -a` de IMÁGENES, nunca.
    expect(r.llamadas).toContain("docker image prune -f");
    expect(r.llamadas).toContain("docker builder prune -a -f");
    expect(r.llamadas.some((l) => /^docker (image|system) prune .*-a/.test(l))).toBe(false);
  });

  it("si falta alguna de la versión en marcha (p.ej. tras un prune), la descarga y le pone `desplegada`", () => {
    const sinGeoipNiMigrate = [`${R}/dareflash-web:${NUEVO}`, `${R}/dareflash-worker:${NUEVO}`];
    const r = ejecutar("limpiar.sh", [], {
      FAKE_SHA_WEB: NUEVO,
      FAKE_LOCALES: sinGeoipNiMigrate.join(" "),
      FAKE_IMAGENES: sinGeoipNiMigrate.join(" "),
    });
    expect(r.codigo).toBe(0);
    for (const s of ["migrate", "geoip"]) {
      expect(r.llamadas).toContain(`docker pull --quiet ${R}/dareflash-${s}:${NUEVO}`);
    }
    for (const s of SERV) {
      expect(r.llamadas).toContain(
        `docker tag ${R}/dareflash-${s}:${NUEVO} ${R}/dareflash-${s}:desplegada`,
      );
    }
  });

  it("y DESPUÉS de limpiar, el cron de geoip sigue funcionando", () => {
    // Tras la limpieza las cuatro del SHA en marcha están (las garantiza `limpiar.sh`).
    const r = ejecutar("geoip-mensual.sh", [], {
      FAKE_SHA_WEB: NUEVO,
      FAKE_LOCALES: imagenesDe(NUEVO).join(" "),
    });
    expect(r.codigo).toBe(0);
    expect(r.llamadas.some((l) => / run --rm -T geoip$/.test(l))).toBe(true);
  });
});

describe("deploy.sh deja el historial y limpia con limpiar.sh", () => {
  it("apunta el SHA desplegado (de ahí sale «la anterior») y llama a la limpieza", () => {
    const historial = path.join(FALSOS, "historial-deploy.txt");
    writeFileSync(historial, `${VIEJO}\n`);
    const r = desplegar([NUEVO], {
      FAKE_HEALTH_ANTES: `${VIEJO} ok`,
      FAKE_HEALTH_DESPUES: sano(NUEVO),
      FAKE_ANCESTROS: `${VIEJO}>${NUEVO}`,
      FAKE_SHA_WEB: NUEVO,
      DEPLOY_HISTORIAL: historial,
    });
    expect(r.codigo).toBe(0);
    expect(readFileSync(historial, "utf8").trim().split("\n")).toEqual([VIEJO, NUEVO]);
    expect(r.llamadas).toContain("docker builder prune -a -f");
  });
});

/**
 * LAS COPIAS (PBK). El servicio `copias` lo arranca el `up -d`; deploy.sh le pide que se compruebe a sí
 * mismo con ESTE commit. Un fallo es error 9 (lo desplegado se queda: la web, el worker y Caddy ya son
 * de este commit, y el historial lo dice). Un commit anterior a las copias para su servicio y avisa.
 */
describe("deploy.sh: las copias de la base de datos, listas con ESTE commit", () => {
  const bueno = {
    FAKE_HEALTH_ANTES: `${VIEJO} ok`,
    FAKE_HEALTH_DESPUES: sano(NUEVO),
    FAKE_ANCESTROS: `${VIEJO}>${NUEVO}`,
  };
  const copias = (r: { llamadas: string[] }) =>
    r.llamadas.findIndex((l) =>
      / exec -T copias node [^\n]*scripts\/copias\.ts comprobar$/.test(l),
    );

  it("caso bueno: se comprueban DESPUÉS de Caddy, con su commit, y DESPLEGADO lo dice", () => {
    const r = desplegar([NUEVO], bueno);
    expect(r.codigo).toBe(0);
    expect(copias(r)).toBeGreaterThan(
      r.llamadas.findIndex((l) => l.includes(" exec -T caddy caddy reload ")),
    );
    expect(r.salida).toContain(`copias comprobadas ${NUEVO}`);
    expect(r.salida).toMatch(new RegExp(`DESPLEGADO ${NUEVO} .*las copias están listas`));
  });

  it("si la comprobación FALLA: error 9, dice qué falla, sin DESPLEGADO, y el historial sí lo apunta", () => {
    const r = desplegar([NUEVO], { ...bueno, FAKE_COPIAS_OK: "0" });
    expect(r.codigo).toBe(9);
    expect(r.salida).toContain("las copias de la base de datos NO están listas");
    expect(r.salida).toContain("HTTP 401");
    expect(r.salida).not.toContain("DESPLEGADO");
    const historial = readFileSync(path.join(FALSOS, `historial-${n}.txt`), "utf8");
    expect(historial.trim().split("\n").at(-1)).toBe(NUEVO);
  });

  it("si responde OTRO commit (el contenedor viejo): error 9", () => {
    const r = desplegar([NUEVO], { ...bueno, FAKE_COPIAS_SHA: VIEJO });
    expect(r.codigo).toBe(9);
    expect(r.salida).not.toContain("DESPLEGADO");
  });

  it("vuelta atrás a un commit SIN copias: para su servicio, avisa, no lo comprueba y DESPLEGADO", () => {
    const r = desplegar([VIEJO], {
      FAKE_HEALTH_ANTES: sano(NUEVO),
      FAKE_HEALTH_DESPUES: sano(VIEJO),
      FAKE_ANCESTROS: `${VIEJO}>${NUEVO}`,
      FAKE_SIN_COPIAS: VIEJO,
    });
    expect(r.codigo).toBe(0);
    expect(r.llamadas.some((l) => / rm -sf copias$/.test(l))).toBe(true);
    expect(copias(r)).toBe(-1);
    expect(r.salida).toContain("anterior a las copias de la base de datos");
    expect(r.salida).toMatch(new RegExp(`DESPLEGADO ${VIEJO} .*SIN copias`));
  });
});

/**
 * LOS SECRETOS DE LA BASE, FUERA DE LA WEB Y DEL WORKER (PBK, paso 6e). El root de la base y las cuatro
 * COPIAS_* viven en secretos-bd.env, que solo cargan mariadb y copias. deploy.sh lo mira en los
 * contenedores EN MARCHA (por nombre, nunca por valor) y avisa de lo que siga en el .env general.
 */
describe("deploy.sh: web y worker sin los secretos de la base", () => {
  const bueno = {
    FAKE_HEALTH_ANTES: `${VIEJO} ok`,
    FAKE_HEALTH_DESPUES: sano(NUEVO),
    FAKE_ANCESTROS: `${VIEJO}>${NUEVO}`,
  };
  const VALOR = falso("pbk-secreto-que-no-sale");

  it("sin ninguno: lo dice, comprueba las copias después y DESPLEGADO", () => {
    const r = desplegar([NUEVO], bueno);
    expect(r.codigo).toBe(0);
    expect(r.salida).toContain("ni web ni worker tienen ninguna de: MARIADB_ROOT_PASSWORD");
    const i = (re: RegExp) => r.llamadas.findIndex((l) => re.test(l));
    expect(i(/ exec -T web printenv$/)).toBeGreaterThan(-1);
    expect(i(/ exec -T worker printenv$/)).toBeGreaterThan(-1);
    // Antes que las copias: un fallo de las copias (error 9) no se salta esta comprobación.
    expect(i(/ exec -T worker printenv$/)).toBeLessThan(i(/ exec -T copias /));
    expect(r.salida).toMatch(new RegExp(`DESPLEGADO ${NUEVO} .*sin secretos de la base`));
  });

  it("la WEB con COPIAS_CLAVE, o el WORKER con el root: error 10, dice cuál y NUNCA el valor", () => {
    for (const [donde, env] of [
      ["web: COPIAS_CLAVE", { FAKE_ENV_WEB: `COPIAS_CLAVE=${VALOR}` }],
      ["worker: MARIADB_ROOT_PASSWORD", { FAKE_ENV_WORKER: `MARIADB_ROOT_PASSWORD=${VALOR}` }],
    ] as const) {
      const r = desplegar([NUEVO], { ...bueno, ...env });
      expect(r.codigo, donde).toBe(10);
      expect(r.salida).toContain(donde);
      expect(r.salida).not.toContain(VALOR);
      expect(r.salida).not.toContain("DESPLEGADO");
    }
  });

  it("COPIAS_LECTURA_* en el worker SÍ vale (es la de solo lectura del aviso)", () => {
    const r = desplegar([NUEVO], {
      ...bueno,
      FAKE_ENV_WORKER: `COPIAS_LECTURA_ZONA=z\\nCOPIAS_LECTURA_HOST=h\\nCOPIAS_LECTURA_CLAVE=${VALOR}`,
    });
    expect(r.codigo).toBe(0);
  });

  it("si no puede mirar el entorno de un contenedor: error 10 (no se da por limpio)", () => {
    const r = desplegar([NUEVO], { ...bueno, FAKE_PRINTENV_FALLA: "1" });
    expect(r.codigo).toBe(10);
    expect(r.salida).toContain("no se pudo mirar el entorno del contenedor web");
  });

  it("una de las cinco en el .env GENERAL: AVISA con la línea y el NOMBRE, sin el valor", () => {
    const general = path.join(FALSOS, "env-general-sucio.env");
    writeFileSync(
      general,
      `APP_URL=https://ejemplo.test\nCOPIAS_BUNNY_CLAVE=${VALOR}\n# COPIAS_CLAVE=comentada\nexport MARIADB_ROOT_PASSWORD=${VALOR}\n`,
    );
    const r = desplegar([NUEVO], { ...bueno, DEPLOY_ENV_GENERAL: general });
    expect(r.salida).toMatch(/línea 2: COPIAS_BUNNY_CLAVE tiene que estar en .*secretos-bd\.env/);
    expect(r.salida).toMatch(/línea 4: MARIADB_ROOT_PASSWORD tiene que estar en/);
    expect(r.salida).not.toMatch(/línea 3/); // la comentada no cuenta
    expect(r.salida).not.toContain(VALOR);
  });

  it("si el compose pide secretos-bd.env y NO existe: para ANTES de tocar nada y dice cómo crearlo", () => {
    const r = desplegar([NUEVO], {
      ...bueno,
      DEPLOY_SECRETOS_BD: path.join(FALSOS, "no-existe.env"),
    });
    expect(r.codigo).not.toBe(0);
    expect(r.salida).toContain("chmod 600");
    expect(r.llamadas.filter((l) => TOCA_PRODUCCION.test(l))).toEqual([]);
  });
});

describe("restaurar-copia.sh: los dos ficheros de configuración", () => {
  const conClave = path.join(FALSOS, "secretos-con-clave.env");
  writeFileSync(conClave, `COPIAS_CLAVE=${"0f".repeat(20)}\n`);

  it("sin secretos-bd.env: se para, explica qué poner (root y Bunny) y no lanza nada", () => {
    const r = ejecutar("restaurar-copia.sh", ["ultima"], {
      RESTAURAR_ENV: ENV_GENERAL_LIMPIO,
      RESTAURAR_SECRETOS: path.join(FALSOS, "no-existe.env"),
      FAKE_SHA_WEB: NUEVO,
    });
    expect(r.codigo).not.toBe(0);
    for (const debe of ["MARIADB_ROOT_PASSWORD=", "COPIAS_BUNNY_CLAVE=", "chmod 600", "PAPEL"]) {
      expect(r.salida, debe).toContain(debe);
    }
    expect(r.llamadas.filter((l) => / run --rm/.test(l))).toEqual([]);
  });

  it("con COPIAS_CLAVE en secretos-bd.env: no la pide, no la pasa por -e, y restaura con copias", () => {
    const r = ejecutar("restaurar-copia.sh", ["ultima"], {
      RESTAURAR_ENV: ENV_GENERAL_LIMPIO,
      RESTAURAR_SECRETOS: conClave,
      FAKE_SHA_WEB: NUEVO,
    });
    expect(r.codigo).toBe(0);
    const run = r.llamadas.find((l) => / run --rm -T /.test(l)) ?? "";
    expect(run).toMatch(/ run --rm -T copias node .*scripts\/copias\.ts restaurar ultima$/);
    expect(run).not.toContain("COPIAS_CLAVE");
  });
});

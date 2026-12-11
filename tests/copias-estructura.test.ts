/**
 * LAS DECISIONES DE LAS COPIAS QUE SE PUEDEN DESHACER EN SILENCIO (PBK):
 *  - el servicio `copias` del compose usa la imagen del WORKER (no una quinta) y arranca el programador;
 *  - la etapa `worker` del Dockerfile lleva `mariadb-client`, `gpg` y `gpg-agent` (si se quitan, la copia
 *    se cae en producción y CI no lo vería sin `ci-revisar-imagenes`, que también los busca);
 *  - ninguna contraseña viaja en la LÍNEA DE ÓRDENES: gpg la lee de la entrada estándar
 *    (`--passphrase-fd 0`), nunca `--passphrase <valor>` ni `--passphrase-file`; MariaDB, de un fichero de
 *    opciones (`--defaults-extra-file`), nunca `-p…`/`--password=`;
 *  - el README tiene su sección «Copias de seguridad» con lo que Junior necesita.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "..");
const leer = (f: string) => readFileSync(path.join(RAIZ, f), "utf8");

/** Bloque YAML de un servicio del compose: desde `  <nombre>:` hasta el siguiente servicio. */
function servicio(compose: string, nombre: string): string {
  const m = compose.match(
    new RegExp(`^  ${nombre}:\\n([\\s\\S]*?)(?=^  [a-z][\\w-]*:\\n|^[a-z])`, "m"),
  );
  return m?.[1] ?? "";
}

/** Sin comentarios: un comentario que nombra la regla no la cumple. */
const sinComentariosTs = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const sinComentariosSh = (s: string) => s.replace(/^\s*#.*$/gm, "");

/** Los nombres de los servicios del compose: las claves de dos espacios dentro de `services:`. */
function servicios(compose: string): string[] {
  const bloque = compose.split(/^services:\n/m)[1]?.split(/^[a-z]/m)[0] ?? "";
  return [...bloque.matchAll(/^ {2}([a-z][\w-]*):\n/gm)].map((m) => m[1]!);
}

/**
 * LOS SECRETOS DE LA BASE, SOLO DONDE HACEN FALTA (PBK). `secretos-bd.env` (el root de la base y las
 * cuatro COPIAS_*) lo cargan EXACTAMENTE `mariadb` y `copias`. Si lo cargara la web, un fallo en ella
 * daría la base entera y la llave para borrar las copias. La segunda capa es deploy.sh (paso 6e).
 */
describe("secretos-bd.env: solo mariadb y copias", () => {
  const compose = leer("docker-compose.prod.yml");
  const nombres = servicios(compose);
  // Cada línea de env_file, sin comentarios (un comentario que lo nombra no lo carga).
  const carga = (s: string) =>
    sinComentariosSh(servicio(compose, s))
      .split("\n")
      .some((l) => /^\s+-\s+\S*\/secretos-bd\.env\s*$/.test(l.replace(/\s#.*$/, "")));

  it("el detector ve los servicios del compose", () => {
    for (const s of ["mariadb", "redis", "web", "migrate", "worker", "copias", "geoip", "caddy"]) {
      expect(nombres, s).toContain(s);
    }
  });

  it("lo cargan exactamente mariadb y copias", () => {
    expect(nombres.filter(carga).sort()).toEqual(["copias", "mariadb"]);
  });

  it("y nadie lo mete por otra puerta (un `environment` con sus variables, otro compose)", () => {
    for (const f of ["docker-compose.prod.yml", "docker-compose.construir.yml"]) {
      const codigo = sinComentariosSh(leer(f));
      for (const s of servicios(codigo).filter((x) => !["mariadb", "copias"].includes(x))) {
        expect(servicio(codigo, s), `${f}: ${s}`).not.toMatch(
          /MARIADB_ROOT_PASSWORD|COPIAS_BUNNY_|COPIAS_CLAVE|secretos-bd/,
        );
      }
    }
  });
});

describe("el servicio de copias", () => {
  const compose = leer("docker-compose.prod.yml");
  const copias = servicio(compose, "copias");

  it("existe, con la imagen del worker y el programador de scripts/copias.ts", () => {
    expect(copias).not.toBe("");
    expect(copias).toMatch(
      /^\s+image: ghcr\.io\/juniorroja5\/dareflash-worker:\$\{IMAGE_TAG:-desplegada\}$/m,
    );
    expect(copias).toMatch(
      /^\s+command: \["node", "--conditions=react-server", "--import", "tsx", "scripts\/copias\.ts"\]$/m,
    );
    expect(copias).toMatch(/^\s+restart: unless-stopped$/m);
    expect(copias).toMatch(/condition: service_healthy/);
  });

  it("no hay una quinta imagen: ningún servicio usa una `dareflash-copias`", () => {
    expect(compose).not.toMatch(/dareflash-copias/);
  });

  it("la etapa worker del Dockerfile instala mariadb-client, gpg y gpg-agent", () => {
    const docker = leer("Dockerfile");
    const etapa =
      docker.split(/^FROM /m).find((e) => / AS worker\b/i.test(e.split("\n")[0]!)) ?? "";
    const instala =
      sinComentariosSh(etapa).match(/apt-get install[^\n]*(?:\\\n[^\n]*)*/)?.[0] ?? "";
    for (const p of ["mariadb-client", "gpg", "gpg-agent"]) {
      expect(instala.split(/\s+/), p).toContain(p);
    }
  });

  it("ci-revisar-imagenes busca en la imagen del worker lo que la copia necesita", () => {
    const ci = sinComentariosSh(leer("scripts/ci-revisar-imagenes.sh"));
    for (const p of ["mariadb-dump", "gpg", "gpgconf", "ionice", "scripts/copias.ts"]) {
      expect(ci, p).toContain(p);
    }
  });
});

describe("ninguna contraseña en la línea de órdenes", () => {
  const dir = path.join(RAIZ, "src/server/copias");
  const fuentes = [
    ...readdirSync(dir).map((f) => `src/server/copias/${f}`),
    "scripts/copias.ts",
  ].map((f) => ({ f, codigo: sinComentariosTs(leer(f)) }));

  it("gpg: solo `--passphrase-fd 0`", () => {
    const cifrado = fuentes.find((x) => x.f.endsWith("cifrado.ts"))!.codigo;
    expect(cifrado).toMatch(/"--passphrase-fd",\s*"0"/);
    for (const { f, codigo } of fuentes) {
      expect(codigo, f).not.toMatch(/"--passphrase"|--passphrase=|--passphrase-file/);
    }
  });

  it("MariaDB: `--defaults-extra-file`, nunca `-p…` ni `--password`", () => {
    const bd = fuentes.find((x) => x.f.endsWith("bd.ts"))!.codigo;
    expect(bd).toContain("--defaults-extra-file=");
    for (const { f, codigo } of fuentes) {
      expect(codigo, f).not.toMatch(/"--password|"-p\$\{|`-p\$\{/);
    }
  });

  it("el guion de restaurar pasa la contraseña por variable heredada (`-e COPIAS_CLAVE`, sin valor)", () => {
    const sh = sinComentariosSh(leer("scripts/restaurar-copia.sh"));
    expect(sh).toContain("EXTRA=(-e COPIAS_CLAVE)");
    expect(sh).not.toMatch(/-e COPIAS_CLAVE=/);
    expect(sh).toMatch(/read -rsp/);
  });
});

describe("el README", () => {
  const readme = leer("README.md");
  const seccion = readme.split(/^## /m).find((s) => s.startsWith("Copias de seguridad")) ?? "";

  it("tiene «Copias de seguridad» con qué, dónde, cuándo, retención, contraseña, restaurar y el límite", () => {
    expect(seccion).not.toBe("");
    for (const debe of [
      "Qué se copia y qué no",
      "revolflash-copias",
      "03:15 UTC",
      "04:15 UTC",
      "7 últimas diarias",
      "COPIAS_CLAVE",
      "papel",
      "./scripts/restaurar-copia.sh ultima",
      "DATABASE_URL",
      "servidor NUEVO",
      "Hostinger",
      "puede **borrar**",
    ]) {
      expect(seccion, debe).toContain(debe);
    }
  });
});

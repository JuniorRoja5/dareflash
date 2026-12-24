/**
 * Test ESTRUCTURAL del Caddyfile: las CABECERAS DE SEGURIDAD siguen ahí, y con el valor conservador
 * con el que se decidieron.
 *
 * Por qué merece un test, como el de `noindex` o el de h3: una cabecera que desaparece **no rompe
 * nada**. La app sigue funcionando igual, ningún test de producto se cae, el despliegue sale verde —
 * y el sitio se queda sin la protección sin que nadie se entere. Es exactamente la clase de regresión
 * que no se ve revisando un diff.
 *
 * LO QUE ESTE TEST NO PUEDE PROBAR — y la lección salió cara, así que conviene leerla antes de
 * confiar en él: leer el Caddyfile (o su config adaptada) NO dice si la cabecera ALCANZA cada tipo de
 * respuesta. La primera versión de esta pieza pasaba este test en verde y, aun así, en producción los
 * 404 de `/avatars/*` salían sin ninguna cabecera y con el `Server` asomando, porque Caddy descarta
 * las cabeceras al componer una respuesta de ERROR. Un test de estructura no lo veía.
 *
 * Para comprobar de verdad hay que PEDIR respuestas de cada tipo y mirarlas:
 *   - en vivo, tras desplegar: `curl -sI https://revolflash.com/` y también sobre un estático que NO
 *     exista (`/avatars/noexiste.webp`), que es el caso que se escapó;
 *   - en local, sin desplegar: levantar la imagen real de Caddy con este mismo fichero (cambiando el
 *     sitio a `:PUERTO` y `auto_https off`) y hacer los mismos `curl`. Así se encontró el fallo.
 *
 * Fija las DECISIONES; la cobertura de "llega a todas las respuestas" es de esos `curl`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const CADDYFILE = readFileSync(join(RAIZ, "caddy", "Caddyfile"), "utf8");

/** Solo CONFIGURACIÓN: una cabecera nombrada en un comentario no protege nada. */
const CONFIG = CADDYFILE.split("\n")
  .filter((l) => !l.trim().startsWith("#"))
  .join("\n");

describe("Caddyfile · cabeceras de seguridad presentes", () => {
  it.each([
    ["X-Content-Type-Options", /X-Content-Type-Options\s+"nosniff"/],
    ["X-Frame-Options", /X-Frame-Options\s+"DENY"/],
    ["Referrer-Policy", /Referrer-Policy\s+"strict-origin-when-cross-origin"/],
    ["Permissions-Policy", /Permissions-Policy\s+"[^"]+"/],
    ["Strict-Transport-Security", /Strict-Transport-Security\s+"max-age=\d+"/],
    ["Content-Security-Policy", /^\s*Content-Security-Policy\s+"[^"]+"/m],
    ["Cross-Origin-Opener-Policy", /Cross-Origin-Opener-Policy\s+"same-origin"/],
  ])("%s", (_nombre, patron) => {
    expect(CONFIG).toMatch(patron);
  });

  it("se definen UNA vez (snippet) y se importan donde hagan falta: nada de listas copiadas", () => {
    expect(CONFIG).toMatch(/\(cabeceras_seguridad\)\s*\{/);
    // Importado en el apex, en www y en el camino de error. La LISTA existe una sola vez: si alguien
    // copia las cabeceras en vez de importar el snippet, este segundo aserto se cae.
    expect((CONFIG.match(/import cabeceras_seguridad/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(CONFIG.match(/X-Frame-Options/g)).toHaveLength(1);
  });

  it("las respuestas de ERROR de Caddy también las llevan (el agujero de los 404 estáticos)", () => {
    // Caddy compone las respuestas de error DESCARTANDO las cabeceras acumuladas: sin este bloque, un
    // 404 de `/avatars/*` sale desnudo y con el `Server` puesto. Pasó en producción.
    const errores = /handle_errors\s*\{([\s\S]*?)\n\t\}/.exec(CONFIG)?.[1] ?? "";
    expect(errores).toMatch(/import cabeceras_seguridad/);
  });
});

describe("Caddyfile · HSTS conservador (aún no es irreversible)", () => {
  const hsts = /Strict-Transport-Security\s+"([^"]+)"/.exec(CONFIG)?.[1] ?? "";

  it("max-age corto: horas o pocos días, NUNCA un año todavía", () => {
    // HSTS es PEGAJOSO: el navegador recuerda el valor. Con un año encima, un fallo de certificado
    // no tiene vuelta atrás para quien ya lo recibió. Se sube cuando llevemos semanas sin fallos.
    const maxAge = Number(/max-age=(\d+)/.exec(hsts)?.[1] ?? "0");
    expect(maxAge).toBeGreaterThan(0);
    expect(maxAge).toBeLessThanOrEqual(7 * 24 * 3600); // <= 7 días
  });

  it("sin `preload` (entrar en la lista de los navegadores es casi irreversible)", () => {
    expect(hsts).not.toMatch(/preload/);
  });

  it("sin `includeSubDomains` (el subdominio del correo es OTRA máquina, no la servimos)", () => {
    expect(hsts).not.toMatch(/includeSubDomains/i);
  });
});

/**
 * LA CSP BLOQUEANTE (P9). Se pasó de Report-Only a bloquear después de medirla con un navegador real
 * (0 violaciones en todas las rutas, roles, idiomas y temas, y con vídeo real). Lo que se fija aquí:
 * que hay UNA sola política, que bloquea, y que es EXACTAMENTE la medida. Una directiva que se abre
 * (un `data:` que vuelve, un comodín) no rompe nada y nadie lo ve; una que se cierra rompe la app en
 * producción. Las dos son cambios que tienen que pasar por aquí a propósito.
 */
describe("Caddyfile · la CSP bloqueante (P9)", () => {
  /** Todas las líneas de CONFIGURACIÓN que ponen una CSP, de cualquier variante. */
  const lineasCsp = CONFIG.split("\n").filter((l) => /^\s*Content-Security-Policy/i.test(l));
  const csp = /^\s*Content-Security-Policy\s+"([^"]+)"/m.exec(CONFIG)?.[1] ?? "";
  /** La política como mapa directiva -> fuentes, en el orden en que se escriben. */
  const directivas = Object.fromEntries(
    csp
      .split(";")
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const [nombre = "", ...fuentes] = d.split(/\s+/);
        return [nombre, fuentes.join(" ")];
      }),
  );

  const CDN = "https://vz-d313c251-6e3.b-cdn.net";
  const POLITICA: Record<string, string> = {
    "default-src": "'self'",
    "base-uri": "'none'",
    "object-src": "'none'",
    "frame-src": "'none'",
    "frame-ancestors": "'none'",
    "form-action": "'self'",
    "img-src": `'self' ${CDN}`,
    "media-src": `'self' blob: ${CDN}`,
    "worker-src": "'self'",
    "manifest-src": "'self'",
    "connect-src": `'self' ${CDN} https://video.bunnycdn.com`,
    "script-src": "'self' 'unsafe-inline'",
    "style-src": "'self' 'unsafe-inline'",
    "font-src": "'self'",
  };

  it("hay EXACTAMENTE una CSP en el Caddyfile, y es la que BLOQUEA (no Report-Only)", () => {
    expect(lineasCsp, lineasCsp.join("\n")).toHaveLength(1);
    expect(lineasCsp[0]).toMatch(/^\s*Content-Security-Policy\s+"/);
    expect(CONFIG).not.toMatch(/Content-Security-Policy-Report-Only/i);
  });

  it("la política es EXACTAMENTE la medida, directiva a directiva (ni una más, ni una menos)", () => {
    expect(directivas).toEqual(POLITICA);
  });

  it.each([
    ["img-src", "data:"],
    ["font-src", "data:"],
    ["worker-src", "blob:"],
    ["script-src", "'unsafe-eval'"],
  ])("%s NO abre %s (medido: nada lo usa)", (directiva, fuente) => {
    expect(directivas[directiva] ?? "").not.toContain(fuente);
  });

  it("no abre el CDN con un comodín (valdría para la zona de cualquier otro cliente de Bunny)", () => {
    expect(csp).not.toMatch(/\*/);
  });

  it("control: el lector de directivas ve la política (si no, la igualdad no mediría nada)", () => {
    expect(Object.keys(directivas).length).toBeGreaterThanOrEqual(10);
  });
});

/**
 * UN SOLO SITIO. La CSP vive en Caddy, que ve TODAS las respuestas. Si Next o el proxy pusieran otra,
 * el navegador aplicaría las DOS a la vez y la más estrecha rompería en silencio lo que la otra deja.
 */
describe("la CSP no se pone en ningún otro sitio", () => {
  function ficheros(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const ruta = join(dir, e.name);
      if (e.isDirectory()) return e.name === "generated" ? [] : ficheros(ruta);
      return /\.(ts|tsx|js|mjs)$/.test(e.name) ? [ruta] : [];
    });
  }

  it("ni next.config.ts ni nada de src/ escribe una Content-Security-Policy", () => {
    const culpables = [join(RAIZ, "next.config.ts"), ...ficheros(join(RAIZ, "src"))].filter((f) =>
      /content-security-policy/i.test(readFileSync(f, "utf8")),
    );
    expect(culpables.map((f) => f.slice(RAIZ.length + 1))).toEqual([]);
  });

  it("control: el recorrido de src/ ve ficheros", () => {
    expect(ficheros(join(RAIZ, "src")).length).toBeGreaterThan(100);
  });
});

describe("no se pisa lo que ya existía", () => {
  it("el X-Robots-Tag sigue en next.config.ts y NO se duplica en Caddy", () => {
    // Duplicarlo daría dos fuentes de verdad para la misma decisión; su test vive en `noindex`.
    expect(readFileSync(join(RAIZ, "next.config.ts"), "utf8")).toContain("X-Robots-Tag");
    expect(CONFIG).not.toMatch(/X-Robots-Tag/);
  });

  it("siguen el proxy a la app y el X-Real-IP del que depende el rate-limit", () => {
    expect(CONFIG).toContain("reverse_proxy web:3000");
    expect(CONFIG).toMatch(/header_up X-Real-IP \{remote_host\}/);
  });
});

/**
 * EL DOMINIO (Fase 11 · PM2). `revolflash.com` es el ÚNICO que sirve la plataforma, `www` redirige al
 * apex, y el dominio anterior desaparece SIN redirección (decisión de negocio: la marca nueva no debe
 * tener ninguna relación con la vieja). Se mira el fichero ENTERO, comentarios incluidos: el Caddyfile
 * se despliega, y un comentario que nombra el dominio viejo es justo lo que se quería quitar.
 */
describe("Caddyfile · el dominio", () => {
  /** Las direcciones de los bloques de sitio: la línea que abre `{` en la columna 0, sin snippets. */
  const sitios = CONFIG.split("\n")
    .filter((l) => /^\S[^{]*\{\s*$/.test(l) && !l.startsWith("("))
    .map((l) => l.replace("{", "").trim())
    .filter((d) => d.length > 0);

  it("el nombre viejo no aparece en NINGUNA forma, ni en un comentario", () => {
    const lineas = CADDYFILE.split("\n").filter((l) => /dare[\s._-]?flash/i.test(l));
    expect(
      lineas,
      `el Caddyfile nombra el dominio o la marca vieja:\n${lineas.join("\n")}`,
    ).toEqual([]);
  });

  it("el bloque principal es revolflash.com, y solo hay ese y su www", () => {
    expect(sitios).toEqual(["revolflash.com", "www.revolflash.com"]);
  });

  it("www redirige al apex con 301, y lleva las cabeceras de seguridad", () => {
    const www = /^www\.revolflash\.com\s*\{([\s\S]*?)\n\}/m.exec(CONFIG)?.[1] ?? "";
    expect(www, "no hay bloque www").not.toBe("");
    expect(www).toMatch(/redir https:\/\/revolflash\.com\{uri\} permanent/);
    expect(www).toMatch(/import cabeceras_seguridad/);
  });

  it("control: el lector de sitios ve los bloques (si no, la igualdad de arriba no mediría nada)", () => {
    expect(sitios.length).toBeGreaterThanOrEqual(2);
  });
});

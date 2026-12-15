import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Salida autocontenida para una imagen Docker ligera (VPS): Next traza las
  // dependencias necesarias y emite `.next/standalone` con un server.js minimo.
  output: "standalone",
  // SIN `X-Powered-By: Next.js` (PQA). No protege de nada por sí solo, pero regala a quien escanea el
  // framework con el que buscar fallos conocidos, y no le sirve a nadie más. Lo vigila
  // tests/sin-powered-by.test.ts. (HSTS y CSP NO van aquí: van con el lanzamiento.)
  poweredByHeader: false,
  // Paquetes que NO deben empaquetarse en el bundle del servidor: nativos (argon2)
  // o clientes de infraestructura. Se tratan como externos y se resuelven en runtime.
  serverExternalPackages: ["argon2", "@prisma/adapter-mariadb", "mariadb", "nodemailer"],
  // argon2 es NATIVO (lo usa la capa de sesion/auth PROPIA, no Auth.js —descartado—). El tracing
  // de modulos nativos no siempre los arrastra, asi que se fuerza su inclusion —con sus deps de
  // runtime y el binario .node— para que la imagen standalone lo lleve con seguridad.
  outputFileTracingIncludes: {
    "/**": [
      "./node_modules/argon2/**",
      "./node_modules/@phc/format/**",
      "./node_modules/node-gyp-build/**",
    ],
  },
  // EL OPTIMIZADOR DE IMAGENES APAGADO (PNX, 2026-12-10). No lo usa nada: avatares y portadas los
  // sirve Caddy con un `<img>` normal, y `next/image` esta vetado en `src/` (tests/next-sin-optimizador).
  // Pero el ENDPOINT `/_next/image` existe aunque nadie lo llame, y es por donde han entrado los
  // fallos graves de Next autoalojado (SSRF, un SVG del atacante procesado con `dangerouslyAllowSVG`
  // en false, RCE con librsvg). Con `unoptimized`, el servidor de Next responde 404 a esa ruta ANTES
  // de validar la URL o leer ninguna imagen: no procesa nada. Se hace aqui y no en el Caddyfile porque
  // aqui vale tambien si alguien llega al Node sin pasar por Caddy, y lo vigila un test.
  images: { unoptimized: true },
  // BLOQUEO DE INDEXACION (decision de Junior: revolflash.com NO se indexa hasta la Fase 1).
  // Cabecera en TODAS las rutas: robots.txt evita el RASTREO, pero Google puede indexar igual una
  // URL que le llega enlazada desde fuera; esta cabecera es la que impide DE VERDAD la indexacion.
  // VA FIJO EN CODIGO, sin variable de entorno: `next build` corre SIN variables (asi construye
  // Docker) y un valor leido de env se hornearia mal. Quitarlo el dia del lanzamiento es un cambio
  // de UNA linea y debe ser una decision CONSCIENTE (tests/noindex.test.ts salta si se quita).
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }],
      },
    ];
  },
};

export default nextConfig;

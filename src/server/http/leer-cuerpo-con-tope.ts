/**
 * LEER EL CUERPO DE UNA PETICIÓN CON UN TOPE QUE CORTA DE VERDAD (PV2) — server-only.
 *
 * `await req.arrayBuffer()` lee el cuerpo ENTERO en memoria antes de que nadie pueda mirar cuánto
 * ocupa. Una ruta sin autenticar (un webhook) que lo haga se puede tumbar con un cuerpo enorme: una
 * petición `chunked` no trae `Content-Length`, y una que miente tampoco frena nada. Next no pone tope en
 * los route handlers, el proxy no mira `/api` y Caddy no limita el cuerpo.
 *
 * Esto lee el `ReadableStream` a trozos y, en cuanto lo acumulado pasa de `maxBytes`, CANCELA el reader
 * y devuelve `"DEMASIADO_GRANDE"` sin leer un byte más. Si el `Content-Length` declarado ya lo pasa, ni
 * empieza. Un cuerpo justo en el tope se acepta.
 *
 * Lo usan TODOS los webhooks (Didit y los tres de Stripe), con `WEBHOOK_MAX_BYTES`. El censo
 * `webhooks-cuerpo-con-tope` pone rojo uno nuevo que lea el cuerpo de otra forma.
 *
 * Y la RESPUESTA de Wise (PCI): la misma amenaza al revés —un servidor que responde sin fin—, con
 * `WISE_MAX_BYTES`. Por eso recibe lo que comparten una petición y una respuesta (cabeceras y cuerpo).
 */
import "server-only";

export async function leerCuerpoConTope(
  req: { readonly headers: Headers; readonly body: ReadableStream<Uint8Array> | null },
  maxBytes: number,
): Promise<Uint8Array | "DEMASIADO_GRANDE"> {
  // El corte rápido: lo declarado ya pasa del tope.
  const declarado = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declarado) && declarado > maxBytes) {
    await req.body?.cancel().catch(() => {});
    return "DEMASIADO_GRANDE";
  }
  if (!req.body) return new Uint8Array(0);

  const lector = req.body.getReader();
  const trozos: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      // Se corta AQUÍ: no se pide ni un trozo más.
      await lector.cancel().catch(() => {});
      return "DEMASIADO_GRANDE";
    }
    trozos.push(value);
  }

  const cuerpo = new Uint8Array(total);
  let desde = 0;
  for (const t of trozos) {
    cuerpo.set(t, desde);
    desde += t.byteLength;
  }
  return cuerpo;
}

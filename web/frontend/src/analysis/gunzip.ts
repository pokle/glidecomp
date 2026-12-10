/**
 * Reading a stored tracklog out of a fetch() response.
 *
 * Tracklogs are stored gzipped and served with `Content-Encoding: gzip`.
 * Until 2026-12 the worker's runtime gzipped them a second time, so fetch()
 * removed the outer layer and the page removed the inner one. Now the worker
 * sends one layer and fetch() removes it. Some dev proxies strip the header
 * and leave the bytes gzipped.
 *
 * So the page does not trust the header: it looks at the bytes. Every gzip
 * stream starts with 1F 8B, and an IGC file is text that starts with an
 * A record, so the two cannot be confused. This also keeps the page working
 * while Pages and the worker are deployed in either order.
 */

/** At most this many layers are taken off. Two is what the old worker sent;
 * the cap stops a hostile file from keeping the page busy unwrapping. */
const MAX_LAYERS = 2;

export function isGzip(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/** `bytes` with any gzip layers (up to two) removed, decoded as UTF-8. */
export async function gunzipBytes(bytes: Uint8Array): Promise<string> {
  for (let i = 0; i < MAX_LAYERS && isGzip(bytes); i++) {
    const stream = new Response(bytes as BodyInit).body!.pipeThrough(new DecompressionStream('gzip'));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return new TextDecoder().decode(bytes);
}

/** A tracklog response's text, whether fetch() decoded it or not. */
export async function gunzipResponse(res: Response): Promise<string> {
  return gunzipBytes(new Uint8Array(await res.arrayBuffer()));
}

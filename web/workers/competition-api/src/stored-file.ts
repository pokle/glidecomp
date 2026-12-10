/**
 * Serving a file kept in R2 exactly as it is stored.
 *
 * Tracklogs are stored gzipped (`contentEncoding: "gzip"`, see
 * track-upload.ts and user-files.ts) and served with `Content-Encoding: gzip`
 * so the browser decodes them. Without `encodeBody: "manual"` the runtime
 * treats the body as not yet encoded and gzips it a second time: production
 * sent every tracklog with two gzip layers until 2026-12, and the outer layer
 * saved about 1% (90,164 bytes to 89,163 on one measured file).
 */

/** A Response carrying `object`'s bytes untouched, with its stored
 * Content-Encoding when it has one. */
export function storedObjectResponse(
  object: R2ObjectBody,
  init: { headers: HeadersInit; status?: number }
): Response {
  const headers = new Headers(init.headers);
  const encoding = object.httpMetadata?.contentEncoding;
  if (encoding) headers.set("Content-Encoding", encoding);
  return new Response(object.body, {
    status: init.status ?? 200,
    headers,
    // The bytes are already encoded as Content-Encoding says; send them as
    // they are rather than encoding them again.
    encodeBody: encoding ? "manual" : "automatic",
  });
}

/**
 * Reads `key` from R2 for a GET that may carry `If-None-Match`.
 *
 * Returns null when the object is missing. When the request's tag still
 * matches, R2 returns the object's metadata without its body, so a 304 costs
 * no body read, and the caller answers 304.
 *
 * Only `If-None-Match` is passed on. Handing R2 the whole request's headers
 * would also apply an `If-Match` or `If-Unmodified-Since`, whose failure must
 * be a 412, not a 304.
 */
export async function getStoredObject(
  r2: R2Bucket,
  key: string,
  request: Request
): Promise<R2ObjectBody | R2Object | null> {
  const ifNoneMatch = request.headers.get("If-None-Match");
  return r2.get(
    key,
    ifNoneMatch ? { onlyIf: new Headers({ "If-None-Match": ifNoneMatch }) } : undefined
  );
}

/** Whether `getStoredObject` returned the body, i.e. the tag did not match. */
export function hasBody(object: R2ObjectBody | R2Object): object is R2ObjectBody {
  return "body" in object && object.body !== undefined;
}

/**
 * Answer `GET /comp/<slug>-<id>/scores.pdf` (the results record) and
 * `scores.zip` (its attached data on its own, zip.ts) — the one handler both
 * the Pages Function (functions/comp/[[path]].ts) and the Vite dev mirror
 * (vite.config.ts) call, so dev and production serve the same bytes.
 *
 * OPEN TO EVERYONE, like the scores page and its CSV — the files say nothing
 * the page does not. (It was admin-only at first, to keep the menu tidy; the
 * items sit inside the Download menu, so they add no clutter either way.)
 * The data is fetched with the visitor's own cookie, so a hidden `test` comp
 * is still a 404 for anyone who cannot see it, exactly as on the page — and
 * opens for whoever's URL carries its share key, also as on the page.
 */
import { compUrlId, idFromSegment, redactShareKeys, redactedError } from "../react/lib/slug";
import { loadResultsRecord, NotFoundError, type FetchFn } from "../react/loaders";
import { buildResultsRecord, resultsRecordFilename, type Fonts } from "./build";
import { buildResultsZip } from "./zip";
import type { BaseMapSource } from "./base-map";

/** Where the embedded fonts are served from (web/frontend/public/fonts/…). */
export const RESULTS_RECORD_FONT_PATHS = {
  regular: "/fonts/results-record/NotoSans-Regular.ttf",
  bold: "/fonts/results-record/NotoSans-Bold.ttf",
} as const;

/** `/comp/<slug>-<id>/scores.pdf` or `.zip` → [, segment, format]. */
export const RESULTS_RECORD_PATTERN = /^\/comp\/([^/]+)\/scores\.(pdf|zip)$/;

export type ResultsRecordFormat = "pdf" | "zip";

export async function serveResultsRecord({
  fetch,
  segment,
  format,
  origin,
  loadFonts,
  baseMap,
  now = new Date(),
}: {
  /** The API, carrying the visitor's cookie. */
  fetch: FetchFn;
  segment: string;
  format: ResultsRecordFormat;
  /** Origin the document's links are absolute against. */
  origin: string;
  /** Only the PDF draws text; the ZIP never asks for them. */
  loadFonts: () => Promise<Fonts>;
  /** Where the base map under each task's map comes from (base-map.ts).
   * Absent, the maps are white. Asked only for the PDF. */
  baseMap?: () => Promise<BaseMapSource>;
  now?: Date;
}): Promise<Response> {
  const compId = idFromSegment(segment);
  let data: Awaited<ReturnType<typeof loadResultsRecord>>;
  try {
    // Only the PDF draws tracklogs; the ZIP never asks for them.
    data = await loadResultsRecord(fetch, compId, { traces: format === "pdf" });
  } catch (err) {
    if (err instanceof NotFoundError) return plain(404, "Competition not found");
    console.error("results record error for", redactShareKeys(compId), redactedError(err));
    return plain(503, "The results record could not be made right now — please try again");
  }
  // Every link in the document is built from comp.comp_id. On a hidden comp
  // it must carry the share key the reader's own URLs carry, or a record
  // passed on would link only to "not found".
  data = { ...data, comp: { ...data.comp, comp_id: compUrlId(data.comp, compId) } };

  // The headers go now and the file follows when it is built. A Big K PDF,
  // with a base map under every task map, takes 10–15 s to build, and until
  // the first byte of a response arrives the browser shows nothing at all;
  // with the headers sent, its download indicator appears at once. The data
  // was loaded above, before answering, so a comp that is not there is
  // still a 404 and a load that fails is still a 503 with its message.
  const build = async (): Promise<Uint8Array> => {
    if (format === "zip") return buildResultsZip(data, { origin, generatedAt: now });
    // The fonts and the base map's source are read side by side: each is a
    // round trip or two, and neither waits on the other.
    const [fonts, source] = await Promise.all([
      loadFonts(),
      baseMap?.().catch((err) => {
        console.error("results record: base map source failed", redactedError(err));
        return undefined;
      }),
    ]);
    return buildResultsRecord(data, { origin, generatedAt: now, fonts, baseMap: source });
  };
  // Built on the first read (`pull` with a high-water mark of 0), not in
  // `start`: the runtime reads the body only once it has the response, so
  // the headers are never held behind a build that happens to start first.
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          controller.enqueue(await build());
          controller.close();
        } catch (err) {
          // The 200 has gone, so the only way left to say "this failed" is
          // to break the stream: the browser marks the download failed.
          // Closing it normally would hand the reader a partial file as if
          // it were whole.
          console.error("results record build error for", redactShareKeys(compId), format, redactedError(err));
          controller.error(err);
        }
      },
    },
    { highWaterMark: 0 }
  );
  return new Response(body, {
    headers: {
      "Content-Type": format === "zip" ? "application/zip" : "application/pdf",
      "Content-Disposition": `attachment; filename="${resultsRecordFilename(data.comp, now, format)}"`,
      "X-Robots-Tag": "noindex",
      // Stamped with the moment it was made, so never served from a cache.
      "Cache-Control": "private, no-store",
    },
  });
}

function plain(status: number, message: string): Response {
  return new Response(`${message}\n`, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "X-Robots-Tag": "noindex",
      "Cache-Control": "private, no-store",
    },
  });
}

import { Hono } from "hono";
import { z } from "zod";
import {
  EMPTY_AREA_FEATURES,
  MAX_AREA_DESCRIPTION,
  MAX_AREA_FEATURES,
  MAX_AREA_NAME,
  MAX_AREA_VERTICES,
  getAreaFeatureExportFormat,
  googleMyMapsKmlUrl,
  prepareAreaFeatures,
  type AreaFeature,
  type AreaFeatureCollection,
  type AreaFeatureSource,
} from "@glidecomp/engine";
import type { AuthedEnv } from "../env";
import { sqidsMiddleware } from "../middleware/sqids";
import { requireAuth, optionalAuth, requireCompAdmin } from "../middleware/auth";
import { validated } from "../validators";
import { audit } from "../audit";
import { loadVisibleComp, slugify } from "./waypoints";

// Text from a file somebody drew: stored as written, encoded by every sink.
// Control characters are refused (they break a KML and an audit line alike);
// a description keeps its line breaks.
const oneLine = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[^\p{Cc}]*$/u, "no control characters");
const prose = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[^\u0000-\u0009\u000b-\u001f\u007f-\u009f]*$/, "no control characters");

const position = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const closedRing = z
  .array(position)
  .min(4)
  .refine(
    (ring) => ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1],
    "a polygon ring must end where it starts"
  );

const featureSchema = z.object({
  type: z.literal("Feature"),
  // Assigned here, on every save: a client's ids are not kept.
  id: z.string().max(32).optional(),
  geometry: z.discriminatedUnion("type", [
    z.object({ type: z.literal("Point"), coordinates: position }),
    z.object({ type: z.literal("LineString"), coordinates: z.array(position).min(2) }),
    z.object({ type: z.literal("Polygon"), coordinates: z.array(closedRing).min(1) }),
  ]),
  properties: z.object({
    name: oneLine(MAX_AREA_NAME),
    description: prose(MAX_AREA_DESCRIPTION).optional(),
    layer: oneLine(MAX_AREA_NAME).optional(),
    colour: z
      .string()
      .regex(/^#[0-9a-f]{6}$/, "a colour is #rrggbb")
      .optional(),
  }),
});

const layersSchema = z.array(oneLine(MAX_AREA_NAME)).max(200);
/** A Google My Maps map id: the only part of a pasted link that is kept. */
const midSchema = z.string().regex(/^[A-Za-z0-9_-]{10,100}$/, "not a Google My Maps map id");

const sourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("google-my-maps"),
    mid: midSchema,
    name: oneLine(MAX_AREA_NAME),
    layers: layersSchema,
  }),
  z.object({ kind: z.literal("file"), name: oneLine(MAX_AREA_NAME), layers: layersSchema }),
]);

const bodySchema = z.object({
  features: z.object({
    type: z.literal("FeatureCollection"),
    // The real ceilings are checked by the engine, which says which was hit.
    features: z.array(featureSchema).max(MAX_AREA_FEATURES),
  }),
  source: sourceSchema.nullable(),
});

/** Largest KML read from Google: the map that prompted this was 1.9 MB. */
const MAX_KML_BYTES = 8_000_000;

const count = (n: number) => `${n} feature${n === 1 ? "" : "s"}`;

function sourceName(source: AreaFeatureSource | null): string {
  if (!source) return "";
  return source.kind === "google-my-maps"
    ? ` from the Google map "${source.name || source.mid}"`
    : ` from the file "${source.name}"`;
}

/**
 * A competition's hazards and areas of interest (docs/area-features.md): one
 * GeoJSON blob per comp, public like its waypoints. Not a scoring input, so
 * a save is audited and bumps no score.
 */
export const areaFeaturesRoutes = new Hono<AuthedEnv>()
  // ── GET — the set (public, minus hidden test comps) ──
  .get("/api/comp/:comp_id/area-features", optionalAuth, sqidsMiddleware, async (c) => {
    const compId = c.var.ids.comp_id!;
    const comp = await loadVisibleComp(c, compId);
    if (comp instanceof Response) return comp;

    const row = await c.env.DB.prepare(
      "SELECT features, source, updated_at FROM comp_area_features WHERE comp_id = ?"
    )
      .bind(compId)
      .first<{ features: string; source: string | null; updated_at: string }>();

    return c.json({
      features: row ? (JSON.parse(row.features) as AreaFeatureCollection) : EMPTY_AREA_FEATURES,
      source: row?.source ? (JSON.parse(row.source) as AreaFeatureSource) : null,
      updated_at: row?.updated_at ?? null,
    });
  })

  // ── GET — a Google My Maps map as KML, for the import page (admin only) ──
  // The browser cannot read google.com itself (no CORS), so this fetches the
  // map's own KML export for it. Only the map id leaves the request: the
  // address is built here, so this can never be pointed at another host.
  // Mounted before `/:format`, which would otherwise take "google-map".
  .get(
    "/api/comp/:comp_id/area-features/google-map",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("query", z.object({ mid: midSchema })),
    async (c) => {
      const { mid } = c.req.valid("query");
      const refuse = (error: string, status: 404 | 413 | 502) =>
        c.json({ error, field: "link" }, status);
      let res: Response;
      try {
        // A map that is not shared answers with a redirect to a sign-in
        // page; following it would hand back HTML with a 200.
        res = await fetch(googleMyMapsKmlUrl(mid), { redirect: "manual" });
      } catch {
        return refuse("Could not reach Google Maps. Try again in a moment.", 502);
      }
      if (res.status === 404 || (res.status >= 300 && res.status < 400) || res.status === 403) {
        return refuse(
          "Google Maps would not show this map. Check the link, and that the map is shared with anyone who has the link.",
          404
        );
      }
      if (!res.ok) return refuse("Google Maps did not answer. Try again in a moment.", 502);
      const kml = await res.text();
      if (kml.length > MAX_KML_BYTES) {
        return refuse("This map is too large to bring in. Download it as KML and remove a layer.", 413);
      }
      if (!/<kml\b/i.test(kml)) {
        return refuse(
          "Google Maps would not show this map. Check the link, and that the map is shared with anyone who has the link.",
          404
        );
      }
      return c.body(kml, 200, {
        "Content-Type": "application/vnd.google-earth.kml+xml; charset=utf-8",
        "Cache-Control": "no-store",
      });
    }
  )

  // ── GET file — the set as a file (public, minus hidden test comps) ──
  .get("/api/comp/:comp_id/area-features/:format", optionalAuth, sqidsMiddleware, async (c) => {
    const compId = c.var.ids.comp_id!;
    const format = getAreaFeatureExportFormat(c.req.param("format"));
    if (!format) return c.json({ error: "Unknown format" }, 404);

    const comp = await loadVisibleComp(c, compId);
    if (comp instanceof Response) return comp;

    const row = await c.env.DB.prepare("SELECT features FROM comp_area_features WHERE comp_id = ?")
      .bind(compId)
      .first<{ features: string }>();
    const collection = row ? (JSON.parse(row.features) as AreaFeatureCollection) : EMPTY_AREA_FEATURES;
    return c.body(format.serialize(collection, `${comp.name}: hazards and areas of interest`), 200, {
      "Content-Type": format.mimeType,
      "Content-Disposition": `inline; filename="${slugify(comp.name)}-hazards.${format.extension}"`,
      "Cache-Control": "no-store",
    });
  })

  // ── PUT — replace the set (admin only). An empty set removes it. ──
  .put(
    "/api/comp/:comp_id/area-features",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("json", bodySchema),
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const body = c.req.valid("json");
      // The engine's own gate, so a set stored through any door fits and
      // carries ids: the page prepares with the same function, and this is
      // the guarantee for every other path.
      const prepared = prepareAreaFeatures(
        body.features.features.map((f) => ({ ...f, id: "" }) as AreaFeature)
      );
      if (!prepared.ok) {
        return c.json(
          {
            error:
              prepared.reason === "too-many-features"
                ? `Too many features (${prepared.features}). The most is ${MAX_AREA_FEATURES}.`
                : `Too much detail to store (${prepared.vertices} points of outline; the most is ${MAX_AREA_VERTICES}). Leave a layer out.`,
            field: "layers",
          },
          400
        );
      }
      const collection = prepared.collection;
      const empty = collection.features.length === 0;
      const source = empty ? null : (body.source as AreaFeatureSource | null);

      const comp = await c.env.DB.prepare("SELECT name FROM comp WHERE comp_id = ?")
        .bind(compId)
        .first<{ name: string }>();
      const prev = await c.env.DB.prepare(
        "SELECT json_array_length(features, '$.features') AS n FROM comp_area_features WHERE comp_id = ?"
      )
        .bind(compId)
        .first<{ n: number }>();
      const prevCount = prev?.n ?? 0;

      const now = new Date().toISOString();
      if (empty) {
        await c.env.DB.prepare("DELETE FROM comp_area_features WHERE comp_id = ?").bind(compId).run();
      } else {
        await c.env.DB.prepare(
          `INSERT INTO comp_area_features (comp_id, features, source, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(comp_id) DO UPDATE SET features = excluded.features,
             source = excluded.source, updated_at = excluded.updated_at`
        )
          .bind(compId, JSON.stringify(collection), source ? JSON.stringify(source) : null, now)
          .run();
      }

      // Not a scoring input: audited, and no score is bumped. Nothing is
      // logged for removing a set that was not there.
      if (!(empty && prevCount === 0)) {
        await audit(c.env.DB, c.var.user, compId, {
          subject_type: "comp",
          subject_id: compId,
          subject_name: comp?.name ?? "Competition",
          description: empty
            ? `Removed the hazards and areas of interest (${count(prevCount)})`
            : prevCount === 0
              ? `Added hazards and areas of interest (${count(collection.features.length)})${sourceName(source)}`
              : `Updated the hazards and areas of interest (${prevCount} → ${count(collection.features.length)})${sourceName(source)}`,
        });
      }

      return c.json({
        ok: true,
        count: collection.features.length,
        features: collection,
        source,
        updated_at: empty ? null : now,
      });
    }
  );

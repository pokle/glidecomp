/**
 * Area features: a competition's hazards and areas of interest — a power
 * line, a paddock nobody may land in, a bomb-out paddock, a pub — drawn
 * beside its waypoints (docs/area-features.md).
 *
 * There is no format of ours. A set is a GeoJSON FeatureCollection (RFC 7946)
 * of points, lines and polygons, and it comes from the map the organiser
 * already keeps: a Google My Maps map or a Google Earth file, read as KML.
 * A feature keeps the NAME, the DESCRIPTION, the LAYER (the KML folder) and
 * the COLOUR its author gave it, and nothing here classifies it: "DO NOT
 * LAND HERE" is the organiser's own wording, and it is what a pilot reads.
 *
 * A feature has no altitude of its own. KML's default altitude mode is
 * `clampToGround`, where the third coordinate is ignored, and that is what
 * Google My Maps writes (a 0 on every vertex, which is not "at sea level").
 * So a position is longitude and latitude, and the ground under it is its
 * height: the map drapes a line down the hill it runs down.
 *
 * Regex-based like waypoint-files.ts (no DOM), so the same code reads a file
 * in the browser, in a Worker and in a test. Deliberately OUTSIDE the scoring
 * closure: nothing here can move a score.
 */

/** Longitude, latitude — GeoJSON's order. */
export type LonLat = [number, number];

export type AreaFeatureGeometry =
  | { type: 'Point'; coordinates: LonLat }
  | { type: 'LineString'; coordinates: LonLat[] }
  /** Rings: the outline first, then any holes. Each ring is closed. */
  | { type: 'Polygon'; coordinates: LonLat[][] };

export interface AreaFeatureProperties {
  /** What its author called it. May be empty. */
  name: string;
  /** Plain text, with the author's line breaks. */
  description?: string;
  /** The layer (KML folder) it was drawn in. */
  layer?: string;
  /** The colour it was drawn in, `#rrggbb`. */
  colour?: string;
}

export interface AreaFeature {
  type: 'Feature';
  /** Unique within its set (`f1`, `f2`, …): what a list row is keyed by. */
  id: string;
  geometry: AreaFeatureGeometry;
  properties: AreaFeatureProperties;
}

export interface AreaFeatureCollection {
  type: 'FeatureCollection';
  features: AreaFeature[];
}

/** Where a set came from, so a reader can open the map it was drawn on. */
export type AreaFeatureSource =
  | {
      kind: 'google-my-maps';
      /** The map's id (`mid`). */
      mid: string;
      /** The map's own title. */
      name: string;
      /** The layers brought in, by name. */
      layers: string[];
    }
  | { kind: 'file'; name: string; layers: string[] };

export const EMPTY_AREA_FEATURES: AreaFeatureCollection = { type: 'FeatureCollection', features: [] };

// ── Limits ───────────────────────────────────────────────────────────────────

/** Most features a set holds. A hand-drawn hazard map is tens. */
export const MAX_AREA_FEATURES = 1000;
/**
 * Most vertices a set holds, over every feature. It bounds the stored row
 * (about 25 bytes a vertex) and what every visitor's map has to draw.
 */
export const MAX_AREA_VERTICES = 20_000;
export const MAX_AREA_NAME = 128;
export const MAX_AREA_DESCRIPTION = 1000;

/** A ring or a line longer than this may be simplified to fit the set. */
const SIMPLIFY_OVER_VERTICES = 200;
/** The tolerances tried, in metres, until the set fits. */
const SIMPLIFY_STEPS_M = [2, 5, 10, 20, 50, 100];

// ── Text ─────────────────────────────────────────────────────────────────────

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** An element's text: a CDATA section is literal, anything else is escaped. */
function xmlText(raw: string): string {
  const cdata = raw.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return cdata ? cdata[1] : decodeEntities(raw);
}

/** Control characters out (they break every line-based export), ends trimmed. */
function tidy(text: string, max: number, keepNewlines = false): string {
  const cleaned = keepNewlines
    ? text
        .replace(/\r\n?/g, '\n')
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/ ?\n ?/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
    : // eslint-disable-next-line no-control-regex
      text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ');
  const trimmed = cleaned.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1).trimEnd()}…` : trimmed;
}

/**
 * A KML description as plain text. Google My Maps writes HTML there (`<br>`,
 * `<img>`, links); the text is kept and the markup is not, so nothing from a
 * file is ever put on a page as HTML.
 */
function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<\s*br\s*\/?>/gi, '\n')
      .replace(/<\/\s*(p|div|li|tr|h[1-6])\s*>/gi, '\n')
      .replace(/<[^>]*>/g, '')
  );
}

export const escapeXml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ── KML ──────────────────────────────────────────────────────────────────────

/** The text of the first `<tag>` directly useful in `body`, or undefined. */
function firstTag(body: string, tag: string): string | undefined {
  const m = body.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  return m ? xmlText(m[1]).trim() : undefined;
}

/** KML's `aabbggrr` → `#rrggbb`. */
function kmlColour(value: string | undefined): string | undefined {
  const m = value?.trim().match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  return m ? `#${m[4]}${m[3]}${m[2]}`.toLowerCase() : undefined;
}

interface KmlStyle {
  line?: string;
  poly?: string;
  icon?: string;
}

function readStyle(body: string): KmlStyle {
  const colourOf = (tag: string) => {
    const block = body.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
    return block ? kmlColour(firstTag(block[1], 'color')) : undefined;
  };
  return { line: colourOf('LineStyle'), poly: colourOf('PolyStyle'), icon: colourOf('IconStyle') };
}

/** Every shared `<Style>` and `<StyleMap>` of a document, by `#id`. */
function readSharedStyles(content: string): Map<string, KmlStyle> {
  const styles = new Map<string, KmlStyle>();
  for (const m of content.matchAll(/<Style\b[^>]*\bid\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/Style>/gi)) {
    styles.set(`#${m[1]}`, readStyle(m[2]));
  }
  // A StyleMap names a "normal" and a "highlight" style; the normal one is
  // how the feature is drawn.
  for (const m of content.matchAll(/<StyleMap\b[^>]*\bid\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/StyleMap>/gi)) {
    for (const pair of m[2].matchAll(/<Pair\b[^>]*>([\s\S]*?)<\/Pair>/gi)) {
      if ((firstTag(pair[1], 'key') ?? 'normal') !== 'normal') continue;
      const target = styles.get(firstTag(pair[1], 'styleUrl') ?? '');
      if (target) styles.set(`#${m[1]}`, target);
    }
  }
  return styles;
}

/** `lon,lat[,alt]` tuples, whitespace-separated. The altitude is not read. */
function readCoordinates(body: string): LonLat[] {
  const raw = body.match(/<coordinates\b[^>]*>([\s\S]*?)<\/coordinates>/i)?.[1] ?? '';
  const out: LonLat[] = [];
  for (const tuple of raw.trim().split(/\s+/)) {
    if (!tuple) continue;
    const parts = tuple.split(',');
    const lon = Number(parts[0]);
    const lat = Number(parts[1]);
    if (parts.length < 2 || !Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    out.push([lon, lat]);
  }
  return out;
}

const samePlace = (a: LonLat, b: LonLat) => a[0] === b[0] && a[1] === b[1];

/** A closed ring of at least a triangle, or null. */
function closeRing(points: LonLat[]): LonLat[] | null {
  const ring = points.filter((p, i) => i === 0 || !samePlace(p, points[i - 1]));
  if (ring.length > 1 && samePlace(ring[0], ring[ring.length - 1])) ring.pop();
  if (ring.length < 3) return null;
  return [...ring, ring[0]];
}

function readGeometries(body: string): AreaFeatureGeometry[] {
  const out: AreaFeatureGeometry[] = [];
  // A MultiGeometry's members come out one after another, each its own shape.
  for (const m of body.matchAll(/<(Point|LineString|Polygon)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const kind = m[1].toLowerCase();
    if (kind === 'point') {
      const [p] = readCoordinates(m[2]);
      if (p) out.push({ type: 'Point', coordinates: p });
    } else if (kind === 'linestring') {
      const line = readCoordinates(m[2]).filter((p, i, all) => i === 0 || !samePlace(p, all[i - 1]));
      if (line.length >= 2) out.push({ type: 'LineString', coordinates: line });
    } else {
      const outer = m[2].match(/<outerBoundaryIs\b[^>]*>([\s\S]*?)<\/outerBoundaryIs>/i);
      const outline = closeRing(readCoordinates(outer ? outer[1] : m[2]));
      if (!outline) continue;
      const holes: LonLat[][] = [];
      for (const inner of m[2].matchAll(/<innerBoundaryIs\b[^>]*>([\s\S]*?)<\/innerBoundaryIs>/gi)) {
        const hole = closeRing(readCoordinates(inner[1]));
        if (hole) holes.push(hole);
      }
      out.push({ type: 'Polygon', coordinates: [outline, ...holes] });
    }
  }
  return out;
}

/** One layer of a parsed file, for the reader to choose from. */
export interface AreaLayerSummary {
  /** The folder's name; `""` for features in no folder. */
  name: string;
  points: number;
  lines: number;
  areas: number;
  /** Every vertex of every feature in it. */
  vertices: number;
}

export interface ParsedAreaFile {
  /** The document's own title, or `""`. */
  name: string;
  /** In the file's order. */
  layers: AreaLayerSummary[];
  /** Every feature, in the file's order, ids not yet assigned (`""`). */
  features: AreaFeature[];
  /**
   * The files this one points at instead of holding features itself. Google
   * My Maps' own "KMZ" download is such a pointer to the live map.
   */
  networkLinks: string[];
}

export function countVertices(geometry: AreaFeatureGeometry): number {
  if (geometry.type === 'Point') return 1;
  if (geometry.type === 'LineString') return geometry.coordinates.length;
  return geometry.coordinates.reduce((sum, ring) => sum + ring.length, 0);
}

export function summariseLayers(features: AreaFeature[]): AreaLayerSummary[] {
  const byName = new Map<string, AreaLayerSummary>();
  for (const f of features) {
    const name = f.properties.layer ?? '';
    let layer = byName.get(name);
    if (!layer) {
      layer = { name, points: 0, lines: 0, areas: 0, vertices: 0 };
      byName.set(name, layer);
    }
    if (f.geometry.type === 'Point') layer.points++;
    else if (f.geometry.type === 'LineString') layer.lines++;
    else layer.areas++;
    layer.vertices += countVertices(f.geometry);
  }
  return [...byName.values()];
}

/**
 * Read a KML document: every placemark with a point, a line or a polygon,
 * under the name of the folder it is in. Unknown elements are skipped. Never
 * throws on malformed input: what cannot be read is left out.
 */
export function parseAreaFeaturesKML(content: string): ParsedAreaFile {
  const styles = readSharedStyles(content);
  const features: AreaFeature[] = [];
  const networkLinks: string[] = [];

  // Walk the containers in document order, keeping the stack of folder names.
  // A placemark is taken whole, so nothing inside it is mistaken for a
  // container.
  const stack: Array<{ tag: string; name: string }> = [];
  const containers = /<(\/?)(Document|Folder|Placemark|NetworkLink)\b[^>]*>/gi;
  let documentName = '';
  let m: RegExpExecArray | null;
  while ((m = containers.exec(content))) {
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    if (closing) {
      if (stack.length > 0 && stack[stack.length - 1].tag === tag) stack.pop();
      continue;
    }
    if (tag === 'placemark' || tag === 'networklink') {
      const close = `</${m[2]}>`;
      const end = content.toLowerCase().indexOf(close.toLowerCase(), containers.lastIndex);
      const body = end < 0 ? content.slice(containers.lastIndex) : content.slice(containers.lastIndex, end);
      containers.lastIndex = end < 0 ? content.length : end + close.length;
      if (tag === 'networklink') {
        const href = firstTag(body, 'href');
        if (href) networkLinks.push(href);
        continue;
      }
      const geometries = readGeometries(body);
      if (geometries.length === 0) continue;
      const inline = body.match(/<Style\b[^>]*>([\s\S]*?)<\/Style>/i);
      const style = inline ? readStyle(inline[1]) : (styles.get(firstTag(body, 'styleUrl') ?? '') ?? {});
      const name = tidy(firstTag(body, 'name') ?? '', MAX_AREA_NAME);
      const description = tidy(htmlToText(firstTag(body, 'description') ?? ''), MAX_AREA_DESCRIPTION, true);
      const layer = [...stack].reverse().find((s) => s.tag === 'folder' && s.name)?.name;
      for (const geometry of geometries) {
        const colour =
          geometry.type === 'Point'
            ? style.icon
            : geometry.type === 'LineString'
              ? style.line
              : (style.line ?? style.poly);
        features.push({
          type: 'Feature',
          id: '',
          geometry,
          properties: {
            name,
            ...(description && description !== name ? { description } : {}),
            ...(layer ? { layer } : {}),
            ...(colour ? { colour } : {}),
          },
        });
      }
      continue;
    }
    // A Document or a Folder: its name is the first <name> before its first
    // child container.
    const rest = content.slice(containers.lastIndex);
    const nextChild = rest.search(/<(?:Document|Folder|Placemark|NetworkLink)\b/i);
    const head = nextChild < 0 ? rest : rest.slice(0, nextChild);
    const name = tidy(firstTag(head, 'name') ?? '', MAX_AREA_NAME);
    if (tag === 'document' && !documentName) documentName = name;
    stack.push({ tag, name });
  }

  return { name: documentName, layers: summariseLayers(features), features, networkLinks };
}

/**
 * The id of a Google My Maps map, from any of its addresses: the viewer or
 * editor link a person copies, an embed link, or the KML address its own
 * download points at. Null for anything else — the id is the only part of a
 * pasted link that is ever used, so no other host is ever fetched.
 */
export function googleMyMapsId(link: string): string | null {
  // The platform's URL, which this library's `lib` does not declare (it has
  // no DOM types); every runtime it runs in has one.
  let url: { protocol: string; hostname: string; pathname: string; searchParams: { get(name: string): string | null } };
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    url = new (globalThis as any).URL(link.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  // google.com, and a country's own (google.com.au, google.co.uk, google.de).
  if (!/^(www\.|maps\.)?google\.(com|[a-z]{2,3}|com?\.[a-z]{2})$/i.test(url.hostname)) return null;
  if (!/^\/maps\/d\//.test(url.pathname)) return null;
  const mid = url.searchParams.get('mid');
  return mid && /^[A-Za-z0-9_-]{10,100}$/.test(mid) ? mid : null;
}

/** The map as a person opens it. */
export const googleMyMapsViewerUrl = (mid: string) =>
  `https://www.google.com/maps/d/viewer?mid=${encodeURIComponent(mid)}`;

/** The map as one KML document (`forcekml`: not the KMZ pointer). */
export const googleMyMapsKmlUrl = (mid: string) =>
  `https://www.google.com/maps/d/kml?mid=${encodeURIComponent(mid)}&forcekml=1`;

// ── Simplifying ──────────────────────────────────────────────────────────────

/** Douglas–Peucker on a local plane; `closed` keeps a ring's first point. */
function simplifyLine(points: LonLat[], toleranceM: number): LonLat[] {
  if (points.length <= 2) return points;
  const lat0 = (points[0][1] * Math.PI) / 180;
  const kx = 111_320 * Math.cos(lat0);
  const ky = 110_540;
  const xy = points.map((p) => [p[0] * kx, p[1] * ky] as const);
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = xy[a];
    const [bx, by] = xy[b];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let worst = -1;
    let worstD = toleranceM * toleranceM;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = xy[i];
      let d: number;
      if (len2 === 0) d = (px - ax) ** 2 + (py - ay) ** 2;
      else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
        d = (px - (ax + t * dx)) ** 2 + (py - (ay + t * dy)) ** 2;
      }
      if (d > worstD) {
        worstD = d;
        worst = i;
      }
    }
    if (worst > 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

function simplifyRing(ring: LonLat[], toleranceM: number): LonLat[] {
  // Split a closed ring at its farthest vertex, so it cannot collapse onto
  // the line between its (identical) ends.
  const open = ring.slice(0, -1);
  let far = 0;
  let farD = -1;
  for (let i = 1; i < open.length; i++) {
    const d = (open[i][0] - open[0][0]) ** 2 + (open[i][1] - open[0][1]) ** 2;
    if (d > farD) {
      farD = d;
      far = i;
    }
  }
  const a = simplifyLine(open.slice(0, far + 1), toleranceM);
  const b = simplifyLine([...open.slice(far), open[0]], toleranceM);
  const out = [...a, ...b.slice(1)];
  return out.length >= 4 ? out : ring;
}

function simplifyGeometry(g: AreaFeatureGeometry, toleranceM: number): AreaFeatureGeometry {
  if (g.type === 'LineString' && g.coordinates.length > SIMPLIFY_OVER_VERTICES) {
    return { type: 'LineString', coordinates: simplifyLine(g.coordinates, toleranceM) };
  }
  if (g.type === 'Polygon' && g.coordinates.some((r) => r.length > SIMPLIFY_OVER_VERTICES)) {
    return {
      type: 'Polygon',
      coordinates: g.coordinates.map((r) => (r.length > SIMPLIFY_OVER_VERTICES ? simplifyRing(r, toleranceM) : r)),
    };
  }
  return g;
}

// ── A set, ready to store ────────────────────────────────────────────────────

/** Six decimals: about 0.1 m, and a third of the bytes of a raw double. */
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const roundPoint = (p: LonLat): LonLat => [round6(p[0]), round6(p[1])];

function roundGeometry(g: AreaFeatureGeometry): AreaFeatureGeometry {
  if (g.type === 'Point') return { type: 'Point', coordinates: roundPoint(g.coordinates) };
  if (g.type === 'LineString') return { type: 'LineString', coordinates: g.coordinates.map(roundPoint) };
  return { type: 'Polygon', coordinates: g.coordinates.map((r) => r.map(roundPoint)) };
}

export interface PreparedAreaFeatures {
  collection: AreaFeatureCollection;
  vertices: number;
  /**
   * The tolerance long outlines were simplified to, in metres, when the set
   * did not fit as drawn. Absent when nothing was changed.
   */
  simplifiedToM?: number;
}

export type PrepareAreaFeaturesResult =
  | ({ ok: true } & PreparedAreaFeatures)
  | { ok: false; reason: 'too-many-features' | 'too-many-vertices'; features: number; vertices: number };

/**
 * Make a set ready to store: ids assigned, coordinates rounded, and — only
 * when it would not fit otherwise — its longest outlines simplified, by the
 * smallest tolerance that makes it fit. A hand-drawn paddock is never
 * touched: only a ring or a line of more than 200 vertices is (a council
 * boundary traced from a survey has thousands).
 */
export function prepareAreaFeatures(features: AreaFeature[]): PrepareAreaFeaturesResult {
  const total = (list: AreaFeature[]) => list.reduce((sum, f) => sum + countVertices(f.geometry), 0);
  if (features.length > MAX_AREA_FEATURES) {
    return { ok: false, reason: 'too-many-features', features: features.length, vertices: total(features) };
  }
  let working = features;
  let simplifiedToM: number | undefined;
  for (const step of SIMPLIFY_STEPS_M) {
    if (total(working) <= MAX_AREA_VERTICES) break;
    working = features.map((f) => ({ ...f, geometry: simplifyGeometry(f.geometry, step) }));
    simplifiedToM = step;
  }
  const vertices = total(working);
  if (vertices > MAX_AREA_VERTICES) {
    return { ok: false, reason: 'too-many-vertices', features: features.length, vertices };
  }
  return {
    ok: true,
    vertices,
    ...(simplifiedToM !== undefined ? { simplifiedToM } : {}),
    collection: {
      type: 'FeatureCollection',
      features: working.map((f, i) => ({
        type: 'Feature',
        id: `f${i + 1}`,
        geometry: roundGeometry(f.geometry),
        properties: f.properties,
      })),
    },
  };
}

// ── Reading a set ────────────────────────────────────────────────────────────

export interface AreaBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** Every position of a geometry, outline and holes alike. */
export function areaPositions(geometry: AreaFeatureGeometry): LonLat[] {
  if (geometry.type === 'Point') return [geometry.coordinates];
  if (geometry.type === 'LineString') return geometry.coordinates;
  return geometry.coordinates.flat();
}

export function areaFeatureBounds(geometry: AreaFeatureGeometry): AreaBounds {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lon, lat] of areaPositions(geometry)) {
    if (lon < west) west = lon;
    if (lon > east) east = lon;
    if (lat < south) south = lat;
    if (lat > north) north = lat;
  }
  return { west, south, east, north };
}

/**
 * One place that stands for the feature: the point itself, the middle
 * vertex of a line (which is ON the line, unlike the middle of its box), or
 * the middle of a polygon's box.
 */
export function areaFeatureAnchor(geometry: AreaFeatureGeometry): LonLat {
  if (geometry.type === 'Point') return geometry.coordinates;
  if (geometry.type === 'LineString') return geometry.coordinates[Math.floor(geometry.coordinates.length / 2)];
  const b = areaFeatureBounds(geometry);
  return [(b.west + b.east) / 2, (b.south + b.north) / 2];
}

/** "point", "line" or "area": the word a reader is told the shape by. */
export function areaFeatureShape(geometry: AreaFeatureGeometry): 'point' | 'line' | 'area' {
  return geometry.type === 'Point' ? 'point' : geometry.type === 'LineString' ? 'line' : 'area';
}

/** Whether a lower-cased query is in the feature's name, description or layer. */
export function areaFeatureMatches(feature: AreaFeature, query: string): boolean {
  const p = feature.properties;
  return [p.name, p.description ?? '', p.layer ?? ''].some((text) => text.toLowerCase().includes(query));
}

// ── Hiding layers ────────────────────────────────────────────────────────────

/**
 * The query parameter that hides a layer from a reader's view of the set,
 * once for each hidden layer: `?hide=Districts&hide=Power%20lines`. The
 * waypoints page and its printed map read the same one, so the link to the
 * PDF carries what the reader hid. A layer is named as its author named it;
 * the features in no layer are `hide=` (empty).
 */
export const HIDDEN_LAYER_PARAM = 'hide';

/** The layer a feature is in: its author's name, or "" for none. */
export function areaFeatureLayer(feature: AreaFeature): string {
  return feature.properties.layer ?? '';
}

/** The set without the features of the hidden layers. */
export function withoutHiddenLayers(
  collection: AreaFeatureCollection,
  hidden: Iterable<string>
): AreaFeatureCollection {
  const out = new Set(hidden);
  if (out.size === 0) return collection;
  return { ...collection, features: collection.features.filter((f) => !out.has(areaFeatureLayer(f))) };
}

// ── Writing a set ────────────────────────────────────────────────────────────

/**
 * The set as a GeoJSON file. Colours are also written the way the
 * simplestyle-spec names them (`stroke`, `fill`, `marker-color`), which
 * geojson.io, GitHub and Mapbox tools draw without being told anything.
 */
export function areaFeaturesToGeoJSON(collection: AreaFeatureCollection): string {
  return JSON.stringify({
    type: 'FeatureCollection',
    features: collection.features.map((f) => {
      const { colour, ...rest } = f.properties;
      const style: Record<string, string> = {};
      if (colour) {
        if (f.geometry.type === 'Point') style['marker-color'] = colour;
        else style.stroke = colour;
        if (f.geometry.type === 'Polygon') style.fill = colour;
      }
      return { type: 'Feature', id: f.id, geometry: f.geometry, properties: { ...rest, ...style } };
    }),
  });
}

/** `#rrggbb` → KML's `aabbggrr`. */
export const toKmlColour = (colour: string, alpha: string) =>
  `${alpha}${colour.slice(5, 7)}${colour.slice(3, 5)}${colour.slice(1, 3)}`;

/**
 * The set as KML to put inside a document: a folder for each layer, in the
 * colours it was drawn in, clamped to the ground. It refers to nothing
 * outside itself.
 */
export function areaFeatureFolders(collection: AreaFeatureCollection): string {
  const coords = (points: LonLat[]) => points.map((p) => `${p[0]},${p[1]},0`).join(' ');
  const placemark = (f: AreaFeature): string => {
    const g = f.geometry;
    const colour = f.properties.colour;
    const style = !colour
      ? ''
      : g.type === 'Point'
        ? `<Style><IconStyle><color>${toKmlColour(colour, 'ff')}</color></IconStyle></Style>`
        : `<Style><LineStyle><color>${toKmlColour(colour, 'ff')}</color><width>3</width></LineStyle>${
            g.type === 'Polygon' ? `<PolyStyle><color>${toKmlColour(colour, '4d')}</color></PolyStyle>` : ''
          }</Style>`;
    const shape =
      g.type === 'Point'
        ? `<Point><coordinates>${coords([g.coordinates])}</coordinates></Point>`
        : g.type === 'LineString'
          ? `<LineString><tessellate>1</tessellate><coordinates>${coords(g.coordinates)}</coordinates></LineString>`
          : `<Polygon><tessellate>1</tessellate>${g.coordinates
              .map((ring, i) => {
                const tag = i === 0 ? 'outerBoundaryIs' : 'innerBoundaryIs';
                return `<${tag}><LinearRing><coordinates>${coords(ring)}</coordinates></LinearRing></${tag}>`;
              })
              .join('')}</Polygon>`;
    return (
      `<Placemark><name>${escapeXml(f.properties.name)}</name>` +
      (f.properties.description ? `<description>${escapeXml(f.properties.description)}</description>` : '') +
      `${style}${shape}</Placemark>`
    );
  };
  const layers = new Map<string, AreaFeature[]>();
  for (const f of collection.features) {
    const key = f.properties.layer ?? '';
    layers.set(key, [...(layers.get(key) ?? []), f]);
  }
  return [...layers]
    .map(([name, list]) =>
      name
        ? `<Folder><name>${escapeXml(name)}</name>\n${list.map(placemark).join('\n')}\n</Folder>`
        : list.map(placemark).join('\n')
    )
    .join('\n');
}

/**
 * The set as a KML file. Google Earth, Google My Maps ("Import") and most
 * mapping apps open it.
 */
export function areaFeaturesToKML(collection: AreaFeatureCollection, documentName: string): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n<Document>` +
    `<name>${escapeXml(documentName)}</name>\n${areaFeatureFolders(collection)}\n</Document>\n</kml>\n`
  );
}

export interface AreaFeatureExportFormat {
  id: 'kml' | 'geojson';
  label: string;
  extension: string;
  mimeType: string;
  serialize: (collection: AreaFeatureCollection, documentName: string) => string;
}

export const AREA_FEATURE_EXPORT_FORMATS: AreaFeatureExportFormat[] = [
  {
    id: 'kml',
    label: 'Google Earth (.kml)',
    extension: 'kml',
    mimeType: 'application/vnd.google-earth.kml+xml',
    serialize: areaFeaturesToKML,
  },
  {
    id: 'geojson',
    label: 'GeoJSON (.geojson)',
    extension: 'geojson',
    mimeType: 'application/geo+json',
    serialize: (collection) => areaFeaturesToGeoJSON(collection),
  },
];

export const getAreaFeatureExportFormat = (id: string) => AREA_FEATURE_EXPORT_FORMATS.find((f) => f.id === id);

// ── KMZ ──────────────────────────────────────────────────────────────────────

/** Whether these bytes are a zip archive (a KMZ) rather than KML text. */
export const looksLikeZip = (bytes: Uint8Array) =>
  bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;

/** The largest KML a KMZ may unpack to: a zip can hold far more than it weighs. */
const MAX_KML_BYTES = 20_000_000;

/**
 * The KML document inside a KMZ (a zip): `doc.kml`, or the first `.kml` at
 * any depth. Read from the archive's central directory, with the platform's
 * own inflate (`DecompressionStream`), so there is no zip library. Throws
 * when the archive holds no KML or cannot be read.
 */
export async function readKmz(bytes: Uint8Array): Promise<string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end-of-central-directory record is the last thing in the file, bar
  // a comment of up to 64 KiB.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65_535); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip archive');
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  // Platform globals this library's `lib` does not declare (see track-traces.ts).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  const decoder: { decode(bytes: Uint8Array): string } = new g.TextDecoder();
  let pick: { method: number; packed: number; unpacked: number; local: number; name: string } | null = null;
  for (let i = 0; i < count && at + 46 <= bytes.length; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) break;
    const nameLen = view.getUint16(at + 28, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    const entry = {
      method: view.getUint16(at + 10, true),
      packed: view.getUint32(at + 20, true),
      unpacked: view.getUint32(at + 24, true),
      local: view.getUint32(at + 42, true),
      name,
    };
    if (/\.kml$/i.test(name) && (!pick || /(^|\/)doc\.kml$/i.test(name))) pick = entry;
    at += 46 + nameLen + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  if (!pick) throw new Error('no KML document in the archive');
  if (pick.unpacked > MAX_KML_BYTES) throw new Error('the KML document is too large');
  if (pick.local + 30 > bytes.length || view.getUint32(pick.local, true) !== 0x04034b50) {
    throw new Error('damaged zip archive');
  }
  const start =
    pick.local + 30 + view.getUint16(pick.local + 26, true) + view.getUint16(pick.local + 28, true);
  const data = bytes.subarray(start, start + pick.packed);
  if (pick.method === 0) return decoder.decode(data);
  if (pick.method !== 8) throw new Error('unsupported zip compression');
  const stream = new g.Blob([data]).stream().pipeThrough(new g.DecompressionStream('deflate-raw'));
  const out = new Uint8Array((await new g.Response(stream).arrayBuffer()) as ArrayBuffer);
  if (out.length > MAX_KML_BYTES) throw new Error('the KML document is too large');
  return decoder.decode(out);
}

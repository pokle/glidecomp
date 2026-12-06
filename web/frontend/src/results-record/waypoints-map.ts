/**
 * The waypoints map: one page a pilot prints before the competition, to get
 * to know the area. `GET /comp/<slug>-<id>/waypoints.pdf`, offered in the
 * waypoints page's ⋯ menu.
 *
 * The comp's waypoints on a map that fills the whole page (the results
 * record's base map, base-map.ts), and laid over it:
 *
 * - **top left**: the competition's name, its notes for every pilot
 *   (`organiser_notes`, "Notes for every pilot" in Settings), and how to
 *   submit a tracklog (owner-approved wording, 2026-12-06);
 * - **bottom right**: a QR that downloads the waypoints as a SeeYou .cup
 *   file (owner decision, 2026-12-06: the format most flight apps open);
 * - **bottom left**: the base map's credit and every source's notice.
 *
 * The competition's hazards and areas of interest are drawn on the map too,
 * in their own colours, and named before the waypoints are
 * (area-features-pdf.ts, docs/area-features.md): a powerline a pilot has not
 * been told about matters more than the name of one more turnpoint.
 *
 * The page is A4, portrait or landscape, whichever draws the waypoints
 * larger once the panels have their room. Every waypoint is fitted into the
 * part of the page no panel covers, so no cross is ever under one.
 *
 * NOT Web Mercator: the map is drawn on the same local east/north plane as
 * the results record's maps (`localEastNorth`), and every waypoint goes
 * through the projection the base map uses (`MapFrame`), so each cross sits
 * on its place. A town's name takes precedence over a waypoint's when they
 * clash, and a waypoint within 1.5 km of a named town is that town (owner
 * decisions for the base map, 2026-12-06).
 *
 * Inks are flat greys over the base map's pale colours, so the page reads
 * the same off a greyscale printer. The hazards and areas of interest are
 * the exception, and say why themselves (area-features-pdf.ts).
 *
 * Public like the waypoints themselves. The data is fetched with the
 * visitor's own cookie, so a hidden `test` comp is a 404 for anyone who
 * cannot see it, and the QR carries the share key the reader's URL carries
 * (`compUrlId`), or it would download "not found". The tile requests carry a
 * tile address and nothing else.
 */
import { encode as encodeQr } from "uqr";
import {
  localEastNorth,
  withoutHiddenLayers,
  type AreaFeatureCollection,
  type WaypointFileRecord,
} from "@glidecomp/engine";
import type { CompDetailData } from "../react/comp/types";
import type { DiagramPoint } from "../react/comp/task-diagram-layout";
import { covers, labelBox, overlaps, type Box, type LabelAnchor } from "../react/comp/label-geometry";
import { formatTaskDate, todayInZone } from "../react/lib/format";
import { fetchWithRetry } from "../react/lib/retry";
import { compUrlId, idFromSegment, redactShareKeys, redactedError, slugify } from "../react/lib/slug";
import { NotFoundError, type AreaFeaturesData, type FetchFn } from "../react/loaders";
import { drawAreaFeatures, placeAreaFeatures, type PlacedAreaFeature } from "./area-features-pdf";
import {
  BASE_MAP_ATTRIBUTION,
  drawBaseMap,
  drawTowns,
  loadBaseMap,
  mapSourceNotices,
  placeTownLabels,
  TOWN_PT,
  type BaseMap,
  type BaseMapSource,
  type MapFrame,
  type PlacedTown,
} from "./base-map";
import { PdfWriter, type Fonts } from "./pdf-writer";
import { ink, PAPER } from "./task-diagram-pdf";

/** `/comp/<slug>-<id>/waypoints.pdf` → [, segment]. */
/** The PDF link's parameter for a hidden layer of hazards (engine's). */
export { HIDDEN_LAYER_PARAM } from "@glidecomp/engine";

export const WAYPOINTS_MAP_PATTERN = /^\/comp\/([^/]+)\/waypoints\.pdf$/;

/** The submission line, as the owner wrote it (2026-12-06). */
export const SUBMIT_LINE =
  "Submit your tracklog at glidecomp.com after landing every task. This also lets everyone know you're safe.";

/** The waypoint file the QR downloads (owner decision, 2026-12-06). */
export const QR_FORMAT = "seeyou-cup";

/** A4, in points. */
const A4_SHORT = 595.28;
const A4_LONG = 841.89;

/** How far a panel sits in from the page's edge: clear of most printers'
 * unprintable margin, which the map runs into. */
const INSET = 20;
/** Room inside a panel. */
const PAD = 8;
/** Room round the waypoints, for a cross and its name. */
const FIT_PAD = 28;
/** A map narrower than this shows nothing a pilot can find their way by. */
const MIN_SPAN_M = 8000;

const TITLE_PT = 17;
const SUB_PT = 8;
const NOTES_PT = 8.5;
const SUBMIT_PT = 9;
const NOTICE_PT = 5;
const LABEL_PT = 7.5;
/** Most lines of notes the title panel prints before it says "…". */
const MAX_NOTE_LINES = 24;
/** Widest the title panel gets: past it, a line is too long to read. */
const TITLE_PANEL_MAX = 330;
const QR_SIZE = 78;
const CROSS = 2.6;
/** A waypoint this close to a named town is taken to be that town. */
export const SAME_PLACE_M = 1500;
/** Longest waypoint name printed whole. */
const LABEL_MAX_CHARS = 24;

/** What the panel says the coloured marks are. */
export const AREA_FEATURES_LINE = "In colour: hazards and areas of interest.";

export interface WaypointsMapData {
  comp: CompDetailData;
  waypoints: WaypointFileRecord[];
  /** The hazards and areas of interest; absent is none. */
  areaFeatures?: AreaFeatureCollection;
}

// ── Loading ──────────────────────────────────────────────────────────────────

/**
 * The comp, its waypoints, and its hazards and areas of interest. A failure
 * to load any of them fails the file: a map without the waypoints is not a
 * smaller map, it is a wrong one, and a map that left the powerlines off
 * because a request dropped would say there are none.
 * Every request is retried on a 5xx or a dropped connection (issue #481).
 */
export async function loadWaypointsMap(f: FetchFn, compId: string): Promise<WaypointsMapData> {
  const cid = encodeURIComponent(compId);
  const get = async <T>(path: string): Promise<T> => {
    const res = await fetchWithRetry(() => f(path));
    if (res.status === 404 || res.status === 400) throw new NotFoundError(path);
    if (!res.ok) throw new Error(`${path} -> ${res.status}`);
    return (await res.json()) as T;
  };
  const [comp, { waypoints }, area] = await Promise.all([
    get<CompDetailData>(`/api/comp/${cid}`),
    get<{ waypoints: WaypointFileRecord[] }>(`/api/comp/${cid}/waypoints`),
    get<AreaFeaturesData>(`/api/comp/${cid}/area-features`),
  ]);
  return { comp, waypoints, areaFeatures: area.features };
}

// ── Layout ───────────────────────────────────────────────────────────────────

export interface WaypointsMapLayout {
  width: number;
  height: number;
  orientation: "portrait" | "landscape";
  frame: MapFrame;
  /** Every waypoint's place on the page, y down from the top. */
  points: DiagramPoint[];
  /** The panels laid over the map, y down. */
  panels: Box[];
}

/** The waypoints that can be drawn: a number for each coordinate. */
export function drawableWaypoints(waypoints: WaypointFileRecord[]): WaypointFileRecord[] {
  return waypoints.filter(
    (w) =>
      Number.isFinite(w.latitude) &&
      Number.isFinite(w.longitude) &&
      Math.abs(w.latitude) <= 90 &&
      Math.abs(w.longitude) <= 180
  );
}

/**
 * Where the map sits on the page: the orientation, and a frame that fits
 * every waypoint into the room the panels leave. `panelsFor` says how big
 * the panels are on a page of a given size; the fit tries the space under
 * the title panel and the space beside it, and keeps whichever is larger.
 */
export function layoutWaypointsMap(
  waypoints: WaypointFileRecord[],
  panelsFor: (width: number, height: number) => { title: Box; bottom: Box[] }
): WaypointsMapLayout | null {
  const drawable = drawableWaypoints(waypoints);
  if (drawable.length === 0) return null;

  // The plane's origin is the middle of the waypoints' spread.
  const lats = drawable.map((w) => w.latitude);
  const lons = drawable.map((w) => w.longitude);
  const lat0 = (Math.min(...lats) + Math.max(...lats)) / 2;
  const lon0 = (Math.min(...lons) + Math.max(...lons)) / 2;
  const en = drawable.map((w) => localEastNorth(lat0, lon0, w.latitude, w.longitude));
  const east = en.map((p) => p.east);
  const north = en.map((p) => p.north);
  const spanE = Math.max(MIN_SPAN_M, Math.max(...east) - Math.min(...east));
  const spanN = Math.max(MIN_SPAN_M, Math.max(...north) - Math.min(...north));
  const midE = (Math.max(...east) + Math.min(...east)) / 2;
  const midN = (Math.max(...north) + Math.min(...north)) / 2;

  let best: { scale: number; layout: WaypointsMapLayout } | null = null;
  for (const orientation of ["landscape", "portrait"] as const) {
    const width = orientation === "landscape" ? A4_LONG : A4_SHORT;
    const height = orientation === "landscape" ? A4_SHORT : A4_LONG;
    const { title, bottom } = panelsFor(width, height);
    const floor = Math.min(...bottom.map((b) => b.y0), height - INSET);
    // Under the title panel, the page's width; or beside it, the page's height.
    const regions: Box[] = [
      { x0: 0, y0: title.y1, x1: width, y1: floor },
      { x0: title.x1, y0: 0, x1: width, y1: floor },
    ];
    for (const r of regions) {
      const w = r.x1 - r.x0 - 2 * FIT_PAD;
      const h = r.y1 - r.y0 - 2 * FIT_PAD;
      if (w <= 0 || h <= 0) continue;
      // Metres of ground per point of paper.
      const k = Math.max(spanE / w, spanN / h);
      if (best && k >= best.scale) continue;
      const cx = (r.x0 + r.x1) / 2;
      const cy = (r.y0 + r.y1) / 2;
      // The spread's middle at the region's middle.
      const centre = { x: cx - midE / k, y: cy + midN / k };
      best = {
        scale: k,
        layout: {
          width,
          height,
          orientation,
          frame: { lat0, lon0, centre, metresPerUnit: k, width, height },
          points: en.map((p) => ({ x: centre.x + p.east / k, y: centre.y - p.north / k })),
          panels: [title, ...bottom],
        },
      };
    }
  }
  return best?.layout ?? null;
}

// ── Waypoint names ───────────────────────────────────────────────────────────

export interface PlacedWaypointLabel {
  index: number;
  text: string;
  x: number;
  y: number;
  anchor: LabelAnchor;
  box: Box;
}

const truncate = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/**
 * Name the waypoints that have room, in an order that spreads the names over
 * the map: each next one is the waypoint furthest from every one already
 * named. Eight places round each cross; a name never covers a panel, a
 * town's name or dot, another cross, or another name. A waypoint that IS a
 * named town (`sameAsTown`) keeps its cross and lets the town name it.
 */
export function placeWaypointLabels(
  points: DiagramPoint[],
  texts: string[],
  opts: {
    width: number;
    height: number;
    measure: (text: string) => number;
    avoid: Box[];
    towns: PlacedTown[];
    metresPerUnit: number;
    /**
     * Name a point even where a town is: a hazard beside a town is not the
     * town, as a waypoint there is.
     */
    nearTowns?: boolean;
    /** Marks of another kind that a name must not cover either. */
    marks?: DiagramPoint[];
  }
): PlacedWaypointLabel[] {
  const fs = LABEL_PT;
  const gap = CROSS + 2;
  const taken: Box[] = [...opts.avoid, ...opts.towns.map((t) => t.box)];
  const townDots = opts.towns.map((t) => t.at);
  const marks = opts.marks ?? [];
  const sameAsTown = (p: DiagramPoint) =>
    !opts.nearTowns &&
    opts.towns.some((t) => Math.hypot(t.at.x - p.x, t.at.y - p.y) * opts.metresPerUnit <= SAME_PLACE_M);

  const placed: PlacedWaypointLabel[] = [];
  const pending = points.map((_, i) => i).filter((i) => texts[i] && !sameAsTown(points[i]));
  // Start from the middle of the spread, so the first name is the most central.
  const mid = {
    x: points.reduce((s, p) => s + p.x, 0) / Math.max(1, points.length),
    y: points.reduce((s, p) => s + p.y, 0) / Math.max(1, points.length),
  };
  const nearest = points.map((p) => Math.hypot(p.x - mid.x, p.y - mid.y));
  for (let first = true; pending.length > 0; first = false) {
    let pick = 0;
    for (let i = 1; i < pending.length; i++) {
      const better = first ? nearest[pending[i]] < nearest[pending[pick]] : nearest[pending[i]] > nearest[pending[pick]];
      if (better) pick = i;
    }
    const index = pending.splice(pick, 1)[0];
    const p = points[index];
    if (first) nearest.fill(Infinity);
    for (const other of pending) {
      const d = Math.hypot(points[other].x - p.x, points[other].y - p.y);
      if (d < nearest[other]) nearest[other] = d;
    }
    const text = truncate(texts[index], LABEL_MAX_CHARS);
    const width = opts.measure(text);
    const d = gap * 0.72;
    const candidates: Array<[number, number, LabelAnchor]> = [
      [p.x + gap, p.y + fs * 0.34, "start"],
      [p.x - gap, p.y + fs * 0.34, "end"],
      [p.x, p.y - gap - fs * 0.1, "middle"],
      [p.x, p.y + gap + fs * 0.78, "middle"],
      [p.x + d, p.y - d, "start"],
      [p.x - d, p.y - d, "end"],
      [p.x + d, p.y + d + fs * 0.6, "start"],
      [p.x - d, p.y + d + fs * 0.6, "end"],
    ];
    for (const [x, y, anchor] of candidates) {
      const box = labelBox(x, y, width, fs, anchor);
      if (box.x0 < 2 || box.y0 < 2 || box.x1 > opts.width - 2 || box.y1 > opts.height - 2) continue;
      if (taken.some((b) => overlaps(box, b, 1))) continue;
      if (points.some((q, i) => i !== index && covers(box, q, CROSS + 0.5))) continue;
      if (marks.some((q) => covers(box, q, CROSS + 0.5))) continue;
      if (townDots.some((q) => covers(box, q, 2))) continue;
      taken.push(box);
      placed.push({ index, text, x, y, anchor, box });
      break;
    }
  }
  return placed;
}

// ── Drawing ──────────────────────────────────────────────────────────────────

export interface WaypointsMapDrawing {
  orientation: "portrait" | "landscape";
  /** Every waypoint's place on the page, y down. */
  points: DiagramPoint[];
  panels: Box[];
  labels: PlacedWaypointLabel[];
  towns: PlacedTown[];
  /** The hazards and areas of interest that fall on the page. */
  areaFeatures: PlacedAreaFeature[];
  /** Their names; `index` is into `areaFeatures`. */
  areaLabels: PlacedWaypointLabel[];
  /** What the QR says. */
  qrUrl: string;
  /** Every line printed in the panels, in order. */
  printed: string[];
}

export interface BuildWaypointsMapOptions {
  /** Origin the QR's link is absolute against. */
  origin: string;
  fonts: Fonts;
  /** Absent, or failing, the map is white under the waypoints. */
  baseMap?: BaseMapSource;
  generatedAt?: Date;
  /** For the tests: what was drawn where. */
  onDrawn?: (drawing: WaypointsMapDrawing) => void;
}

/** The waypoint file the QR downloads, for this reader (share key and all). */
export function waypointsQrUrl(origin: string, urlCompId: string): string {
  return `${origin}/api/comp/${encodeURIComponent(urlCompId)}/waypoints/${QR_FORMAT}`;
}

/**
 * Build the PDF. `data.comp.comp_id` must already be the id this reader's
 * URLs carry (`compUrlId`), because the QR is built from it. Null when no
 * waypoint can be drawn.
 */
export async function buildWaypointsMap(
  data: WaypointsMapData,
  opts: BuildWaypointsMapOptions
): Promise<Uint8Array | null> {
  const { comp } = data;
  const waypoints = drawableWaypoints(data.waypoints);
  const generatedAt = opts.generatedAt ?? new Date();
  const w = await PdfWriter.create(opts.fonts);
  const qrUrl = waypointsQrUrl(opts.origin, comp.comp_id);
  const qr = encodeQr(qrUrl, { ecc: "M", border: 0 }).data;

  // ---- the panels' text, which sets how much room they take ------------------
  const name = w.clean(comp.name).trim() || "Competition";
  const notes = (comp.organiser_notes ?? "").trim();
  const zone = comp.timezone ?? "UTC";
  const count = `${waypoints.length} waypoint${waypoints.length === 1 ? "" : "s"}`;
  const subtitle = `Waypoints · ${count} · as published on ${formatTaskDate(todayInZone(zone, generatedAt), { year: "numeric", month: "short", day: "numeric" })}`;
  const titleLines = (inner: number) => w.wrap(name, TITLE_PT, inner, true);
  const noteLines = (inner: number) => {
    if (!notes) return [];
    // The notes' own line breaks are kept, as on the competition's page.
    const lines = notes.split(/\r?\n/).flatMap((para) => (para.trim() ? w.wrap(para, NOTES_PT, inner) : [""]));
    return lines.length > MAX_NOTE_LINES ? [...lines.slice(0, MAX_NOTE_LINES - 1), "…"] : lines;
  };
  const submitLines = (inner: number) => w.wrap(SUBMIT_LINE, SUBMIT_PT, inner, true);
  const lead = (pt: number) => pt * 1.3;
  // Said only where there is something in colour to explain. Whether any of
  // it falls on the page is not known until the page is laid out, and the
  // panel's size is part of that; a set that all falls off it is rare, and
  // the line is then merely about nothing.
  const hasAreaFeatures = (data.areaFeatures?.features.length ?? 0) > 0;

  const titlePanel = (width: number): { box: Box; inner: number } => {
    const outer = Math.min(TITLE_PANEL_MAX, width - 2 * INSET);
    const inner = outer - 2 * PAD;
    const h =
      PAD +
      titleLines(inner).length * lead(TITLE_PT) +
      lead(SUB_PT) +
      (hasAreaFeatures ? lead(SUB_PT) : 0) +
      (notes ? 6 + noteLines(inner).length * lead(NOTES_PT) : 0) +
      9 +
      submitLines(inner).length * lead(SUBMIT_PT) +
      PAD -
      3;
    return { box: { x0: INSET, y0: INSET, x1: INSET + outer, y1: INSET + h }, inner };
  };
  const qrCaption = ["Scan to download", "the waypoints", "(SeeYou .cup)"];
  const QR_CAPTION_PT = 7;
  const qrPanel = (width: number, height: number): Box => {
    // A white quiet zone of at least four modules round the code.
    const quiet = Math.max(PAD, (QR_SIZE / qr.length) * 4);
    const outerW = QR_SIZE + 2 * quiet;
    const outerH = QR_SIZE + 2 * quiet + qrCaption.length * lead(QR_CAPTION_PT);
    return { x0: width - INSET - outerW, y0: height - INSET - outerH, x1: width - INSET, y1: height - INSET };
  };
  // The credit and the notices: known before the base map has loaded, since
  // which regional notice applies depends only on where the waypoints are.
  const notices = [BASE_MAP_ATTRIBUTION, ...mapSourceNotices(waypoints.map((p) => ({ lat: p.latitude, lon: p.longitude })))];
  const noticeLines = (inner: number) => notices.flatMap((n) => w.wrap(n, NOTICE_PT, inner));
  const noticePanel = (width: number, height: number, qrBox: Box): { box: Box; inner: number } => {
    const outer = Math.min(420, qrBox.x0 - INSET - 8);
    const inner = outer - 2 * 5;
    const h = 5 + noticeLines(inner).length * lead(NOTICE_PT) + 3;
    return { box: { x0: INSET, y0: height - INSET - h, x1: INSET + outer, y1: height - INSET }, inner };
  };

  const layout = layoutWaypointsMap(waypoints, (width, height) => {
    const qrBox = qrPanel(width, height);
    return { title: titlePanel(width).box, bottom: [qrBox, noticePanel(width, height, qrBox).box] };
  });
  if (!layout) return null;
  const { width, height, frame, points } = layout;
  w.page.setSize(width, height);
  w.doc.setTitle(`${comp.name} — waypoints`, { showInWindowTitleBar: true });
  w.doc.setSubject("The competition's waypoints on a map, to get to know the area before flying.");
  w.doc.setCreator("GlideComp");

  // ---- the base map ---------------------------------------------------------
  let baseMap: BaseMap | null = null;
  if (opts.baseMap) {
    try {
      baseMap = await loadBaseMap(frame, opts.baseMap);
    } catch (err) {
      console.error("waypoints map: base map failed", err instanceof Error ? err.message : String(err));
    }
  }

  const title = titlePanel(width);
  const qrBox = qrPanel(width, height);
  const notice = noticePanel(width, height, qrBox);
  const panels = baseMap ? [title.box, qrBox, notice.box] : [title.box, qrBox];

  // ---- who is named: towns first, then the waypoints that are not towns -----
  const towns = baseMap
    ? placeTownLabels(baseMap.towns, {
        width,
        height,
        measure: (text) => w.width(w.clean(text), TOWN_PT),
        avoid: panels,
        lines: [],
        marks: points,
      })
    : [];
  // The hazards and areas of interest are named first: there are few of
  // them, and they are what a pilot was not going to find out otherwise.
  const areaFeatures = placeAreaFeatures(data.areaFeatures ?? { type: "FeatureCollection", features: [] }, frame);
  const areaAnchors = areaFeatures.map((f) => f.anchor);
  const areaLabels = placeWaypointLabels(
    areaAnchors,
    areaFeatures.map((f) => w.clean(f.feature.properties.name || "").trim()),
    {
      width,
      height,
      measure: (text) => w.width(text, LABEL_PT),
      avoid: panels,
      towns,
      metresPerUnit: frame.metresPerUnit,
      nearTowns: true,
      marks: points,
    }
  );
  // A waypoint is known by its name; the code is for an instrument, so it is
  // only the fallback (as on the open-distance map).
  const labels = placeWaypointLabels(
    points,
    waypoints.map((p) => w.clean(p.name || p.code || "").trim()),
    {
      width,
      height,
      measure: (text) => w.width(text, LABEL_PT, true),
      avoid: [...panels, ...areaLabels.map((l) => l.box)],
      towns,
      metresPerUnit: frame.metresPerUnit,
      marks: areaFeatures.filter((f) => f.shape === "point").map((f) => f.anchor),
    }
  );

  // ---- the map, edge to edge ------------------------------------------------
  const page = w.page;
  // PDF space is y up; the layout is y down from the page's top.
  const at = (p: DiagramPoint) => ({ x: p.x, y: height - p.y });
  page.drawRectangle({ x: 0, y: 0, width, height, color: PAPER });
  if (baseMap) drawBaseMap(w, baseMap, 0, height, width, height);
  drawAreaFeatures(page, areaFeatures, height);
  drawTowns(w, towns, 0, height);

  // Each cross on a white one a little wider, so it holds on the hillshade.
  for (const [color, thickness, arm] of [
    [PAPER, 2.4, CROSS + 0.8],
    [ink(1), 1, CROSS],
  ] as const) {
    for (const p of points) {
      const q = at(p);
      page.drawLine({ start: { x: q.x - arm, y: q.y }, end: { x: q.x + arm, y: q.y }, thickness, color });
      page.drawLine({ start: { x: q.x, y: q.y - arm }, end: { x: q.x, y: q.y + arm }, thickness, color });
    }
  }
  for (const l of labels) {
    page.drawRectangle({
      x: l.box.x0,
      y: height - l.box.y1,
      width: l.box.x1 - l.box.x0,
      height: l.box.y1 - l.box.y0,
      color: PAPER,
      opacity: 0.85,
    });
    page.drawText(l.text, { x: l.box.x0 + LABEL_PT * 0.15, y: height - l.y, size: LABEL_PT, font: w.font(true), color: ink(0.95) });
  }
  // A hazard's name is in the regular face, a waypoint's in bold: the two
  // kinds of name are told apart without the colour.
  for (const l of areaLabels) {
    page.drawRectangle({
      x: l.box.x0,
      y: height - l.box.y1,
      width: l.box.x1 - l.box.x0,
      height: l.box.y1 - l.box.y0,
      color: PAPER,
      opacity: 0.85,
    });
    page.drawText(l.text, { x: l.box.x0 + LABEL_PT * 0.15, y: height - l.y, size: LABEL_PT, font: w.font(false), color: ink(0.95) });
  }

  // ---- the panels over the map ----------------------------------------------
  const panelBack = (b: Box) =>
    page.drawRectangle({
      x: b.x0,
      y: height - b.y1,
      width: b.x1 - b.x0,
      height: b.y1 - b.y0,
      color: PAPER,
      opacity: 0.93,
      borderColor: ink(0.35),
      borderWidth: 0.5,
    });
  const printed: string[] = [];
  const text = (s: string, x: number, top: number, size: number, bold: boolean, opacity: number) => {
    printed.push(s);
    page.drawText(s, { x, y: height - top - size, size, font: w.font(bold), color: ink(opacity) });
  };

  panelBack(title.box);
  let y = title.box.y0 + PAD;
  const x = title.box.x0 + PAD;
  for (const line of titleLines(title.inner)) {
    text(line, x, y, TITLE_PT, true, 1);
    y += lead(TITLE_PT);
  }
  text(w.clean(subtitle), x, y, SUB_PT, false, 0.7);
  y += lead(SUB_PT);
  if (hasAreaFeatures) {
    text(AREA_FEATURES_LINE, x, y, SUB_PT, false, 0.7);
    y += lead(SUB_PT);
  }
  if (notes) {
    y += 6;
    for (const line of noteLines(title.inner)) {
      text(line, x, y, NOTES_PT, false, 0.95);
      y += lead(NOTES_PT);
    }
  }
  y += 4;
  page.drawLine({ start: { x, y: height - y }, end: { x: title.box.x1 - PAD, y: height - y }, thickness: 0.5, color: ink(0.3) });
  y += 5;
  for (const line of submitLines(title.inner)) {
    text(line, x, y, SUBMIT_PT, true, 1);
    y += lead(SUBMIT_PT);
  }

  panelBack(qrBox);
  const qrX = (qrBox.x0 + qrBox.x1 - QR_SIZE) / 2;
  const qrTop = qrBox.y0 + (qrBox.x1 - qrBox.x0 - QR_SIZE) / 2;
  w.qr(qr, qrX, height - qrTop, QR_SIZE);
  // A reader of the file on screen can click what a reader of paper scans.
  w.link(qrUrl, qrX, height - qrTop, QR_SIZE, QR_SIZE);
  let captionTop = qrTop + QR_SIZE + (qrBox.x1 - qrBox.x0 - QR_SIZE) / 2 - 2;
  for (const line of qrCaption) {
    const lw = w.width(line, QR_CAPTION_PT);
    text(line, (qrBox.x0 + qrBox.x1 - lw) / 2, captionTop, QR_CAPTION_PT, false, 0.9);
    captionTop += lead(QR_CAPTION_PT);
  }

  if (baseMap) {
    panelBack(notice.box);
    let ny = notice.box.y0 + 5;
    for (const line of noticeLines(notice.inner)) {
      text(line, notice.box.x0 + 5, ny, NOTICE_PT, false, 0.8);
      ny += lead(NOTICE_PT);
    }
  }

  opts.onDrawn?.({
    orientation: layout.orientation,
    points,
    panels,
    labels,
    towns,
    areaFeatures,
    areaLabels,
    qrUrl,
    printed,
  });
  return w.doc.save();
}

export function waypointsMapFilename(comp: { name: string; timezone: string | null }, generatedAt: Date): string {
  return `${slugify(comp.name) || "competition"}-waypoints-${todayInZone(comp.timezone ?? "UTC", generatedAt)}.pdf`;
}

// ── Serving ──────────────────────────────────────────────────────────────────

/**
 * Answer `GET /comp/<slug>-<id>/waypoints.pdf`: the one handler the Pages
 * Function (functions/comp/[[path]].ts) and the Vite dev mirror
 * (vite.config.ts) both call, so dev and production serve the same bytes.
 */
/**
 * The map as this reader asked for it: the QR built from the id in their
 * URL, so on a hidden comp it carries the share key theirs carries, and the
 * layers of hazards they hid on the waypoints page left off the paper.
 */
export function forThisReader(
  data: WaypointsMapData,
  urlCompId: string,
  hiddenLayers: string[]
): WaypointsMapData {
  return {
    ...data,
    comp: { ...data.comp, comp_id: compUrlId(data.comp, urlCompId) },
    areaFeatures: data.areaFeatures && withoutHiddenLayers(data.areaFeatures, hiddenLayers),
  };
}

export async function serveWaypointsMap({
  fetch,
  segment,
  origin,
  loadFonts,
  baseMap,
  hiddenLayers = [],
  now = new Date(),
}: {
  /** The API, carrying the visitor's cookie. */
  fetch: FetchFn;
  segment: string;
  /**
   * The layers of hazards the reader hid on the waypoints page, from the
   * PDF link's `?hide=` (`HIDDEN_LAYER_PARAM`): left off the paper too.
   */
  hiddenLayers?: string[];
  origin: string;
  loadFonts: () => Promise<Fonts>;
  /** Where the base map comes from (base-map.ts). Absent, the map is white. */
  baseMap?: () => Promise<BaseMapSource>;
  now?: Date;
}): Promise<Response> {
  const compId = idFromSegment(segment);
  let data: WaypointsMapData;
  try {
    data = await loadWaypointsMap(fetch, compId);
  } catch (err) {
    if (err instanceof NotFoundError) return plain(404, "Competition not found");
    console.error("waypoints map error for", redactShareKeys(compId), redactedError(err));
    return plain(503, "The waypoints map could not be made right now — please try again");
  }
  data = forThisReader(data, compId, hiddenLayers);
  if (drawableWaypoints(data.waypoints).length === 0) {
    return plain(404, "This competition has no waypoints yet");
  }

  // The headers go now and the file follows when it is built, as for the
  // results record (serve.ts, #959): with a base map the build takes some
  // seconds, and until the first byte arrives the browser shows nothing. The
  // data was loaded above, so a missing comp is still a 404 and a failed
  // load still a 503. Built on the first read (`pull`, high-water mark 0),
  // so the headers are never held behind the build.
  const build = async (): Promise<Uint8Array> => {
    // The fonts and the base map's source are read side by side: each is a
    // round trip or two, and neither waits on the other.
    const [fonts, source] = await Promise.all([
      loadFonts(),
      baseMap?.().catch((err) => {
        console.error("waypoints map: base map source failed", redactedError(err));
        return undefined;
      }),
    ]);
    const bytes = await buildWaypointsMap(data, { origin, generatedAt: now, fonts, baseMap: source });
    // Checked above; a layout with nothing to draw is a failure here.
    if (!bytes) throw new Error("no drawable waypoints");
    return bytes;
  };
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          controller.enqueue(await build());
          controller.close();
        } catch (err) {
          // The 200 has gone: breaking the stream is how the browser learns
          // the download failed, rather than keeping a partial file.
          console.error("waypoints map build error for", redactShareKeys(compId), redactedError(err));
          controller.error(err);
        }
      },
    },
    { highWaterMark: 0 }
  );
  return new Response(body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${waypointsMapFilename(data.comp, now)}"`,
      "X-Robots-Tag": "noindex",
      // Stamped with the day it was made, and a hidden comp's carries its key.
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

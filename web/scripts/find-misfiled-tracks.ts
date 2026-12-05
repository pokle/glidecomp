/**
 * Find tracklogs that are on file against the wrong task, and repair them.
 *
 * Since 2026-12 the server refuses a track that was not flown on its task's
 * day, and a file that is already another task's track (competition-api
 * `track-day.ts`). This script is for what was filed BEFORE that — and for a
 * task whose date was changed under its tracks. It applies the same engine
 * rule (`judgeTrackDay`) to every track a competition holds.
 *
 * It only reads, unless you pass --move or --delete, and those change one
 * named track through the ordinary organiser routes: each is checked by the
 * server, written to the competition's public audit log, and re-scores the
 * tasks it touches.
 *
 *   bun run find-misfiled-tracks                       every listed competition
 *   bun run find-misfiled-tracks -- --comp <id>        one competition
 *   bun run find-misfiled-tracks -- --comp <id> --move <task>/<pilot> --to <task>
 *   bun run find-misfiled-tracks -- --comp <id> --delete <task>/<pilot>
 *
 * Ids are the short ones in the site's URLs and in this script's own report.
 *
 *   --api <origin>   default https://glidecomp.com (GLIDECOMP_API also sets it)
 *
 * --move and --delete need an organiser's API key in GLIDECOMP_API_KEY (make
 * one under Settings on the site). Reading needs none, except for a hidden
 * competition. The key is sent to --api and nowhere else.
 */
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { parseIGC } from "../engine/src/igc-parser";
import { judgeTrackDay } from "../engine/src/track-quality";
import { findMisfiled, type FiledTrack, type Misfiled } from "./lib/misfiled-tracks";

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

const API = (flag("api") ?? process.env.GLIDECOMP_API ?? "https://glidecomp.com").replace(/\/$/, "");
const KEY = process.env.GLIDECOMP_API_KEY;
const headers: Record<string, string> = KEY ? { "x-api-key": KEY } : {};

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${API}${path}`, {
    ...init,
    headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
  });
}

async function getJson<T>(path: string): Promise<T> {
  const res = await api(path);
  if (!res.ok) throw new Error(`${path} → ${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}

interface Comp {
  comp_id: string;
  name: string;
  timezone: string | null;
  tasks?: { task_id: string; name: string; task_date: string }[];
}

interface TrackRow {
  comp_pilot_id: string;
  pilot_name: string;
  active: boolean;
  uploaded_at: string;
}

async function tracksOf(comp: Comp): Promise<FiledTrack[]> {
  const out: FiledTrack[] = [];
  for (const task of comp.tasks ?? []) {
    const { tracks } = await getJson<{ tracks: TrackRow[] }>(
      `/api/comp/${comp.comp_id}/task/${task.task_id}/igc`
    );
    for (const t of tracks) {
      if (!t.active) continue;
      const res = await api(
        `/api/comp/${comp.comp_id}/task/${task.task_id}/igc/${t.comp_pilot_id}/download`
      );
      const base = {
        taskId: task.task_id,
        taskName: task.name,
        taskDay: task.task_date.slice(0, 10),
        compPilotId: t.comp_pilot_id,
        pilotName: t.pilot_name,
      };
      if (!res.ok) {
        out.push({ ...base, sha256: null, day: { kind: "unread", reason: `download → ${res.status}` } });
        continue;
      }
      const bytes = Buffer.from(await res.arrayBuffer());
      let text: string;
      try {
        // The route serves the stored gzip; a proxy may already have opened it.
        text = (bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes).toString("utf8");
      } catch {
        out.push({ ...base, sha256: null, day: { kind: "unread", reason: "could not be decompressed" } });
        continue;
      }
      const sha256 = createHash("sha256").update(text, "utf8").digest("hex");
      let day: FiledTrack["day"];
      try {
        const igc = parseIGC(text);
        const verdict = judgeTrackDay(igc.fixes, igc.header, {
          taskDate: task.task_date,
          timeZone: comp.timezone ?? undefined,
        });
        day =
          verdict.kind === "wrong-day" || verdict.kind === "no-date"
            ? { kind: verdict.kind, flightDay: verdict.flightDay }
            : verdict.kind === "skip"
              ? { kind: "unread", reason: verdict.reason }
              : { kind: "ok" };
      } catch {
        day = { kind: "unread", reason: "could not be read as an IGC tracklog" };
      }
      out.push({ ...base, sha256, day });
    }
  }
  return out;
}

function describe(m: Misfiled, comp: Comp): string {
  const where = `${m.track.taskName} (${m.track.taskDay})`;
  const id = `${m.track.taskId}/${m.track.compPilotId}`;
  const lines = [`  ${m.track.pilotName} on ${where}   [${id}]`];
  for (const reason of m.reasons) lines.push(`      ${reason}`);
  if (m.belongsOn) {
    lines.push(
      m.belongsOnOccupied
        ? `      It belongs on ${m.belongsOn.taskName}, which already holds this pilot's track: delete this one.`
        : `      It belongs on ${m.belongsOn.taskName}.`
    );
    lines.push(
      m.belongsOnOccupied
        ? `      bun run find-misfiled-tracks -- --comp ${comp.comp_id} --delete ${id}`
        : `      bun run find-misfiled-tracks -- --comp ${comp.comp_id} --move ${id} --to ${m.belongsOn.taskId}`
    );
  } else if (m.reasons.length > 0) {
    lines.push(`      No task of this competition was flown that day.`);
    lines.push(`      bun run find-misfiled-tracks -- --comp ${comp.comp_id} --delete ${id}`);
  }
  return lines.join("\n");
}

async function report(comp: Comp): Promise<number> {
  const full = comp.tasks ? comp : await getJson<Comp>(`/api/comp/${comp.comp_id}`);
  const tracks = await tracksOf(full);
  const found = findMisfiled(
    tracks,
    (full.tasks ?? []).map((t) => ({ taskId: t.task_id, taskName: t.name, taskDay: t.task_date.slice(0, 10) }))
  );
  const unread = tracks.filter((t) => t.day.kind === "unread");
  if (found.length === 0 && unread.length === 0) {
    console.log(`${full.name} [${full.comp_id}]: ${tracks.length} tracks, none misfiled.`);
    return 0;
  }
  console.log(`\n${full.name} [${full.comp_id}]: ${tracks.length} tracks, ${found.length} misfiled.`);
  if (!full.timezone) {
    console.log("  This competition has no time zone yet, so only a track a whole day out can be told.");
  }
  for (const m of found) console.log(describe(m, full));
  for (const t of unread) {
    const reason = t.day.kind === "unread" ? t.day.reason : "";
    console.log(`  Not checked: ${t.pilotName} on ${t.taskName} (${reason})`);
  }
  return found.length;
}

function splitTrack(value: string): { task: string; pilot: string } {
  const [task, pilot] = value.split("/");
  if (!task || !pilot) throw new Error(`Name the track as <task>/<pilot>, as the report prints it.`);
  return { task, pilot };
}

async function change(compId: string): Promise<void> {
  if (!KEY) throw new Error("Set GLIDECOMP_API_KEY to an organiser's API key to change a track.");
  const move = flag("move");
  const del = flag("delete");
  const { task, pilot } = splitTrack((move ?? del)!);
  const path = `/api/comp/${compId}/task/${task}/igc/${pilot}`;
  const res = move
    ? await api(`${path}/move`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ to_task_id: flag("to") ?? "" }),
      })
    : await api(path, { method: "DELETE" });
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(`Refused (${res.status}): ${body.error ?? res.statusText}`);
  console.log(move ? `Moved ${task}/${pilot} to ${flag("to")}.` : `Deleted ${task}/${pilot}.`);
}

async function main(): Promise<void> {
  const compId = flag("comp");
  if (flag("move") || flag("delete")) {
    if (!compId) throw new Error("--move and --delete need --comp <id>.");
    await change(compId);
    return;
  }
  const comps = compId
    ? [await getJson<Comp>(`/api/comp/${compId}`)]
    : (await getJson<{ comps: Comp[] }>("/api/comp")).comps;
  let total = 0;
  for (const comp of comps) total += await report(comp);
  console.log(`\n${total} misfiled track${total === 1 ? "" : "s"} across ${comps.length} competition${comps.length === 1 ? "" : "s"}.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

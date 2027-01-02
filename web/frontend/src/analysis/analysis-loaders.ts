// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * Task, track, sample competition, AirScore, shared-file and competition API
 * loaders for the analysis page, plus pure URL query-param parsing helpers.
 */

import {
  calculateOptimizedTaskDistance,
  igcTaskToXCTask,
  parseIGC,
  parseXCTask,
  type GAPParameters,
  type IGCFile,
  type WaypointRecord,
  type XCTask,
} from '@glidecomp/engine';
import { SAMPLE_COMPS } from '@glidecomp/samples';
import { fetchScoreBody, type ScoreFetch } from '../published-scores';
import { clearSharedFiles, readSharedFiles } from '../share-target';
import { fetchAirScoreTask, fetchAirScoreTrack, parseAirScoreUrl } from './airscore-client';
import { showStatus, updateUrlParam } from './analysis-dialogs';
import { setClockZone } from './clock';
import { byId, compTrail, setPageMode, setTrail } from './page-bar';
import { settleLimited } from './settle-limited';
import { gunzipResponse, storage } from './storage';
import { fetchTaskByCodeWithRaw } from './xctsk-fetch';

/** How many of a whole field's tracklogs download at once (settle-limited.ts). */
const TRACK_DOWNLOADS_AT_ONCE = 6;

const PUBLIC_USERNAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]{1,18}[a-zA-Z0-9]$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const TASK_CODE_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SAFE_TRACK_FILENAME_RE = /^[a-zA-Z0-9_\-\.]+\.igc$/i;

/** Sample flights wired in the analysis menu, keyed by button id. */
export const SAMPLE_FILES: Record<string, string> = {
  'sample-tushar': '2025-01-05-Tushar-Corryong.igc',
  'sample-bells-apollo': '2026-03-08-Tushar-bells-to-apollo.IGC',
};

/** Map sample track filenames to local task files (by competition date). */
export const SAMPLE_TASK_MAP: Record<string, string> = {};

/**
 * The competition deep link's requests, fired as main.ts loads so they
 * download in parallel with `/me` and map creation.
 */
export interface CompLinkPrefetch {
  compId: string;
  taskId: string;
  pilotId: string | null;
  comp: Promise<Response>;
  task: Promise<Response>;
  list: Promise<Response>;
  /** The pilot's own track, by the id in the URL. */
  own: Promise<Response> | null;
}

export interface CompTaskView {
  compId: string;
  compName: string | null;
  taskId: string;
  taskName: string | null;
  scores: ScoreFetch;
}

export interface SampleScoring {
  gapParameters: Partial<GAPParameters>;
  nominalDistancePct: number;
}

export type QueryLoadPlan =
  | { kind: 'public'; username: string; taskCode: string | null; trackId: string | null }
  | {
      kind: 'standard';
      task: { kind: 'stored'; code: string } | { kind: 'code'; code: string } | null;
      track:
        | { kind: 'stored'; id: string }
        | { kind: 'sample'; filename: string }
        | { kind: 'invalid'; filename: string }
        | null;
    };

/**
 * Parse a query string into the task and track load actions it asks for,
 * without touching the DOM or network.
 */
export function resolveQueryLoadPlan(search: string): QueryLoadPlan {
  const params = new URLSearchParams(search);

  const taskCode = params.get('task');
  const trackFile = params.get('track');
  const storedTrackId = params.get('storedTrack');
  const storedTaskCode = params.get('storedTask');
  const publicUser = params.get('u');

  // Public-by-link: ?u={username}&track={track_id} (sha256 hex) or
  // ?u={username}&task={task_code}. We re-interpret the existing `track` /
  // `task` params under that namespace. If the value doesn't match the
  // public-id shape, fall through to the legacy meaning (sample filename /
  // XContest code).
  const publicTrackId = trackFile && SHA256_HEX_RE.test(trackFile) ? trackFile : null;
  const publicTaskCode = taskCode && TASK_CODE_RE.test(taskCode.toLowerCase())
    ? taskCode.toLowerCase()
    : null;

  if (publicUser && PUBLIC_USERNAME_RE.test(publicUser) && (publicTrackId || publicTaskCode)) {
    return {
      kind: 'public',
      username: publicUser,
      taskCode: publicTaskCode,
      trackId: publicTrackId,
    };
  }

  let task: Extract<QueryLoadPlan, { kind: 'standard' }>['task'] = null;
  if (storedTaskCode) {
    task = { kind: 'stored', code: storedTaskCode };
  } else if (taskCode) {
    task = { kind: 'code', code: taskCode };
  }

  let track: Extract<QueryLoadPlan, { kind: 'standard' }>['track'] = null;
  if (storedTrackId) {
    track = { kind: 'stored', id: storedTrackId };
  } else if (trackFile) {
    // Security: validate filename to prevent directory traversal
    if (!SAFE_TRACK_FILENAME_RE.test(trackFile) || trackFile.includes('..')) {
      track = { kind: 'invalid', filename: trackFile };
    } else {
      track = { kind: 'sample', filename: trackFile };
    }
  }

  return { kind: 'standard', task, track };
}

/**
 * Whether the URL names none of the page's load paths (used to open the
 * command menu automatically on a blank start).
 */
export function hasNoLoadParams(params: URLSearchParams): boolean {
  return (
    !params.get('task') &&
    !params.get('track') &&
    !params.get('storedTrack') &&
    !params.get('storedTask') &&
    !params.get('sampleComp') &&
    !params.get('compId') &&
    params.get('shared') !== '1'
  );
}

/**
 * Let the browser paint a pending status message before a long synchronous
 * parse/analysis blocks the main thread.
 */
export function nextPaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
}

/**
 * Parse URL query parameters and load task/track if specified.
 */
export async function loadFromQueryParams(
  loadTask: (code: string) => Promise<void>,
  loadLocalTask: (taskFile: string) => Promise<void>,
  loadIGCFile: (file: File) => Promise<void>,
  loadStoredTrack: (id: string) => Promise<void>,
  loadStoredTask: (code: string) => Promise<void>,
  search: string = window.location.search,
): Promise<void> {
  const plan = resolveQueryLoadPlan(search);

  if (plan.kind === 'public') {
    storage.setPublicNamespace(plan.username);
    if (plan.taskCode) await loadStoredTask(plan.taskCode);
    if (plan.trackId) await loadStoredTrack(plan.trackId);
    return;
  }

  // Load a task stored in the account (e.g. from dashboard link)
  if (plan.task?.kind === 'stored') {
    await loadStoredTask(plan.task.code);
  }
  // Load task by code - try local file first, then remote
  else if (plan.task?.kind === 'code') {
    try {
      await loadLocalTask(plan.task.code);
    } catch {
      await loadTask(plan.task.code);
    }
  }

  // Load a track stored in the account (e.g. from dashboard link)
  if (plan.track?.kind === 'stored') {
    await loadStoredTrack(plan.track.id);
  } else if (plan.track?.kind === 'invalid') {
    console.error('Invalid track filename:', plan.track.filename);
  }
  // Load track from samples folder if specified
  else if (plan.track?.kind === 'sample') {
    const trackFile = plan.track.filename;
    try {
      const response = await fetch(`/data/tracks/${trackFile}`);
      if (!response.ok) {
        console.error(`Failed to fetch track: ${response.status}`);
        return;
      }

      const content = await response.text();
      const file = new File([content], trackFile, { type: 'text/plain' });
      await loadIGCFile(file);
    } catch (err) {
      console.error('Failed to load track from URL:', err);
    }
  }
}

/**
 * Wire the sample flight and sample competition buttons in the command menu.
 */
export function wireSampleButtons(): void {
  const loadSampleFile = (filename: string) => {
    const params = new URLSearchParams(window.location.search);
    const taskFile = SAMPLE_TASK_MAP[filename];
    if (taskFile) {
      params.set('task', taskFile);
      params.delete('storedTask');
    } else {
      params.delete('task');
      params.delete('storedTask');
    }
    params.set('track', filename);
    params.delete('storedTrack');
    window.location.search = params.toString();
  };

  Object.entries(SAMPLE_FILES).forEach(([id, filename]) => {
    byId(id)?.addEventListener('click', () => loadSampleFile(filename));
  });

  // Sample competition buttons
  byId('sample-comp-corryong')?.addEventListener('click', () => {
    const params = new URLSearchParams(window.location.search);
    params.set('sampleComp', 'corryong-cup-2026-open-t1');
    params.delete('task');
    params.delete('track');
    params.delete('storedTask');
    params.delete('storedTrack');
    window.location.search = params.toString();
  });
}

export interface AnalysisLoaderDeps {
  getTask: () => XCTask | null;
  getWaypointDatabase: () => WaypointRecord[];
  applyTask: (task: XCTask) => void;
  applyTrack: (igcFile: IGCFile) => void;
  loadMultipleIGCFiles: (
    files: File[],
    skipStorage?: boolean,
    roster?: Map<string, { pilotName: string; compPilotId: string }>,
  ) => Promise<void>;
  handlePersistError: (err: unknown, kind: 'track' | 'task') => void;
  setAnnotationTrack: (trackId: string | null, options?: { readonly?: boolean }) => void;
  setCompTask: (compTask: CompTaskView | null) => void;
  setCompScoringFormat: (format: 'gap' | 'open_distance' | null) => void;
  setSampleScoring: (scoring: SampleScoring | null) => void;
  setLoadingCompTask: (loading: boolean) => void;
  takeCompLinkPrefetch: (compId: string, taskId: string) => CompLinkPrefetch | null;
}

export interface AnalysisLoaders {
  loadXCTaskFile: (file: File) => Promise<void>;
  loadIGCFile: (file: File) => Promise<void>;
  loadIGCContent: (content: string, filename: string, shouldStore: boolean) => Promise<void>;
  loadStoredTrack: (id: string) => Promise<void>;
  loadCompTask: (compId: string, taskId: string, pilotId: string | null) => Promise<void>;
  loadTask: (code: string) => Promise<void>;
  loadStoredTask: (code: string) => Promise<void>;
  loadLocalTask: (taskFile: string) => Promise<void>;
  loadAirScoreFromUrl: (url: string) => Promise<void>;
  loadSampleComp: (compId: string) => Promise<void>;
  loadSharedFiles: () => Promise<void>;
}

/**
 * Create the analysis page's async task/track loaders bound to the page's
 * state callbacks.
 */
export function createAnalysisLoaders(deps: AnalysisLoaderDeps): AnalysisLoaders {
  /**
   * Load and parse an XCTask file.
   */
  async function loadXCTaskFile(file: File): Promise<void> {
    try {
      const rawJson = await file.text();
      const task = parseXCTask(rawJson);
      deps.applyTask(task);
    } catch (err) {
      console.error('Failed to parse task file:', err);
      showStatus(`Failed to parse task file: ${err}`, 'error');
    }
  }

  /**
   * Load and parse an IGC file.
   */
  async function loadIGCFile(file: File): Promise<void> {
    try {
      showStatus(`Analyzing ${file.name}...`, 'info');
      await nextPaint();
      const content = await file.text();
      await loadIGCContent(content, file.name, true);
      showStatus(`Loaded ${file.name}`, 'success');
    } catch (err) {
      console.error('Failed to parse IGC file:', err);
      showStatus(`Failed to parse IGC file: ${err}`, 'error');
    }
  }

  /**
   * Load IGC content (from file or storage).
   * @param shouldStore - whether to store in browser storage (true for new files, false for loading from storage)
   */
  async function loadIGCContent(content: string, filename: string, shouldStore: boolean): Promise<void> {
    const igcFile = parseIGC(content);

    // If IGC file has a declared task and no external task is loaded, use it
    if (igcFile.task && igcFile.task.start && !deps.getTask()) {
      const xcTask = igcTaskToXCTask(igcFile.task, { waypoints: deps.getWaypointDatabase() });
      deps.applyTask(xcTask);
    }

    deps.applyTrack(igcFile);

    // Store for future use. Anonymous users skip this (AuthRequiredError is
    // swallowed). Quota errors surface as a status toast.
    if (shouldStore && storage.isAvailable()) {
      try {
        const id = await storage.storeTrack(filename, content, igcFile);
        updateUrlParam('storedTrack', id);
        updateUrlParam('track', null);
        deps.setAnnotationTrack(id);
      } catch (err) {
        deps.handlePersistError(err, 'track');
      }
    } else {
      // No persistence — clear any prior annotation track and run in-memory.
      deps.setAnnotationTrack(null);
    }
  }

  /**
   * Load a stored track by ID.
   */
  async function loadStoredTrack(id: string): Promise<void> {
    try {
      showStatus('Loading track...', 'info');
      const stored = await storage.getTrack(id);
      if (!stored) {
        showStatus('Track not found in storage', 'error');
        return;
      }

      showStatus(`Analyzing ${stored.filename}...`, 'info');
      await nextPaint();
      await storage.touchTrack(id);
      await loadIGCContent(stored.content, stored.filename, false);
      showStatus(`Loaded ${stored.filename}`, 'success');
      updateUrlParam('storedTrack', id);
      updateUrlParam('track', null);
      // Wire annotation layer to the loaded track. Public-link mode is set
      // by loadFromQueryParams before this runs (or by an explicit caller).
      deps.setAnnotationTrack(id, { readonly: storage.isPublicMode() });
    } catch (err) {
      console.error('Failed to load stored track:', err);
      showStatus(`Failed to load stored track: ${err}`, 'error');
    }
  }

  /**
   * Load a competition task straight from the competition API: the task
   * definition (xctsk), every uploaded track, and the task's published
   * scores. The whole-field view shows those scores and never scores the
   * field itself (field-scores.ts says why). Used by the "View" links on the
   * task and scores pages. Tracks are not stored in browser storage (they
   * aren't the viewer's own uploads); everything runs in-memory like a
   * public-link view.
   *
   * When pilotId is given, only that pilot's track is loaded: the report
   * card they came from already shows their score.
   */
  async function loadCompTask(
    compId: string,
    taskId: string,
    pilotId: string | null,
  ): Promise<void> {
    deps.setLoadingCompTask(true);
    try {
      await loadCompTaskInner(compId, taskId, pilotId);
    } finally {
      deps.setLoadingCompTask(false);
    }
  }

  async function loadCompTaskInner(
    compId: string,
    taskId: string,
    pilotId: string | null,
  ): Promise<void> {
    // The bar's links work at once, under generic names that name nothing:
    // a hidden comp's task says not-found below without naming the comp.
    const pilot = pilotId ? { id: pilotId, name: null } : undefined;
    // Named for what the link asks for before any track arrives: one pilot's,
    // or the whole field's.
    setPageMode(pilot ? 'one' : 'field');
    setTrail(compTrail(compId, null, taskId, null, pilot));
    setClockZone(null);
    try {
      showStatus('Loading competition task...', 'info');
      const taskBase = `/api/comp/${encodeURIComponent(compId)}/task/${encodeURIComponent(taskId)}`;
      const pre = deps.takeCompLinkPrefetch(compId, taskId);
      const [compRes, taskRes, listRes] = await Promise.all([
        pre?.comp ?? fetch(`/api/comp/${encodeURIComponent(compId)}`),
        pre?.task ?? fetch(taskBase),
        pre?.list ?? fetch(`${taskBase}/igc`),
      ]);
      // A 404 is the whole answer for a hidden `test` comp: all four routes
      // give a non-admin the same "Not found" they give for an id that never
      // existed, and nothing has been read that could name the competition —
      // the breadcrumbs below are only built once the task really resolved.
      // Say not-found and stop; anything else is a genuine failure.
      if (taskRes.status === 404 || listRes.status === 404) {
        showStatus('Competition task not found', 'error');
        return;
      }
      if (!taskRes.ok || !listRes.ok) {
        showStatus('Failed to load competition task', 'error');
        return;
      }
      const taskDetail = (await taskRes.json()) as { name?: string; xctsk: unknown | null };
      const { tracks: trackList } = (await listRes.json()) as {
        tracks: Array<{ comp_pilot_id: string; pilot_name: string }>;
      };

      // Task definition (a task may not have an xctsk set yet)
      if (taskDetail.xctsk) {
        try {
          deps.applyTask(parseXCTask(JSON.stringify(taskDetail.xctsk)));
        } catch (err) {
          console.error('Failed to parse competition task definition:', err);
          showStatus(`Failed to parse task definition: ${err}`, 'error');
        }
      }

      // The comp record gives the trail its name and says which format the
      // task is scored in. Its GAP parameters are not read: the page shows
      // the published scores, which were computed with the right ones.
      let compName: string | null = null;
      if (compRes.ok) {
        const comp = (await compRes.json()) as {
          name?: string;
          scoring_format?: string | null;
          timezone?: string | null;
        };
        compName = comp.name ?? null;
        // Every time of day on the page reads in the competition's zone, as
        // the replay and the comp pages do (clock.ts).
        setClockZone(comp.timezone);
        deps.setCompScoringFormat(comp.scoring_format === 'open_distance' ? 'open_distance' : 'gap');
      }
      // The task resolved: name the trail. With a pilot, Back is their report card.
      const pilotName = pilotId
        ? trackList.find((t) => t.comp_pilot_id === pilotId)?.pilot_name ?? null
        : null;
      setTrail(
        compTrail(compId, compName, taskId, taskDetail.name ?? null, pilot && { id: pilot.id, name: pilotName }),
      );
      if (trackList.length === 0) {
        showStatus('No tracks uploaded for this task yet', 'warning');
        return;
      }

      // A pilotId means the visitor came from that pilot's report card to study
      // THAT flight, so load only their track. One track keeps the panel in
      // single-track mode, which is where Events, Glides, Climbs and Sinks
      // live; the whole field swaps those for the competition score table the
      // report card already shows.
      let wantedTracks = trackList;
      if (pilotId) {
        const own = trackList.filter((t) => t.comp_pilot_id === pilotId);
        if (own.length > 0) {
          wantedTracks = own;
        } else {
          showStatus('That pilot has no track on this task — showing the whole field', 'warning');
        }
      }

      // The whole field shows the task's published scores, so ask for them
      // while the tracks download. One pilot's track shows no score table.
      const scoresPromise: Promise<ScoreFetch> | null =
        wantedTracks.length > 1 ? fetchScoreBody(compId, taskId) : null;

      let loaded = 0;
      const fetchResults = await settleLimited(
        wantedTracks,
        TRACK_DOWNLOADS_AT_ONCE,
        async (t) => {
          const res =
            pre?.own && t.comp_pilot_id === pre.pilotId
              ? await pre.own
              : await fetch(`${taskBase}/igc/${encodeURIComponent(t.comp_pilot_id)}/download`);
          if (!res.ok) throw new Error(`HTTP ${res.status} for ${t.pilot_name}`);
          // gunzipResponse reads the bytes, not the header: it takes off any
          // gzip layer fetch() left in place (see gunzip.ts).
          const content = await gunzipResponse(res);
          loaded++;
          showStatus(`Loading tracks: ${loaded}/${wantedTracks.length}`, 'info');
          return new File([content], `${t.comp_pilot_id}.igc`, { type: 'text/plain' });
        },
      );

      const files: File[] = [];
      for (const result of fetchResults) {
        if (result.status === 'fulfilled') {
          files.push(result.value);
        } else {
          console.warn('Failed to load track:', result.reason);
        }
      }
      if (files.length === 0) {
        showStatus('No tracks loaded', 'error');
        return;
      }

      deps.setCompTask(
        scoresPromise
          ? {
              compId,
              compName,
              taskId,
              taskName: taskDetail.name ?? null,
              scores: await scoresPromise,
            }
          : null,
      );

      // Registered pilot names (keyed by download filename) beat IGC header
      // names so tracks match the official roster, and the pilot's public id
      // is what a published result is paired to its track by.
      const roster = new Map(
        wantedTracks.map((t) => [
          `${t.comp_pilot_id}.igc`,
          { pilotName: t.pilot_name, compPilotId: t.comp_pilot_id },
        ]),
      );
      await deps.loadMultipleIGCFiles(files, true, roster);

      // Some tracks are missing from the map. The scores are still whole:
      // they are the published ones, not a score of what loaded.
      if (files.length < wantedTracks.length) {
        showStatus(`Loaded ${files.length} of ${wantedTracks.length} tracks — some downloads failed`, 'warning');
      }
    } catch (err) {
      console.error('Failed to load competition task:', err);
      showStatus(`Failed to load competition task: ${err}`, 'error');
    }
  }

  /**
   * Load task by code.
   */
  async function loadTask(code: string): Promise<void> {
    try {
      // Check storage first (signed in only — anonymous users always fetch fresh)
      const stored = storage.isAvailable() ? await storage.getTask(code) : null;
      let task: XCTask;

      if (stored) {
        task = stored.task;
        await storage.touchTask(code);
      } else {
        // Fetch from XContest
        const result = await fetchTaskByCodeWithRaw(code);
        task = result.task;

        // Store for future use (signed-in users only)
        if (storage.isAvailable()) {
          try {
            await storage.storeTask(code, task, result.rawJson);
          } catch (err) {
            deps.handlePersistError(err, 'task');
          }
        }
      }

      deps.applyTask(task);
      updateUrlParam('task', code);
      updateUrlParam('storedTask', null);
    } catch (err) {
      console.error('Failed to load task:', err);
      showStatus(`Failed to load task: ${err}`, 'error');
    }
  }

  /**
   * Load a stored task by ID (code).
   */
  async function loadStoredTask(code: string): Promise<void> {
    try {
      const stored = await storage.getTask(code);
      if (!stored) {
        showStatus('Task not found in storage', 'error');
        return;
      }

      await storage.touchTask(code);
      deps.applyTask(stored.task);
      updateUrlParam('storedTask', code);
      updateUrlParam('task', null);
    } catch (err) {
      console.error('Failed to load stored task:', err);
      showStatus(`Failed to load stored task: ${err}`, 'error');
    }
  }

  /**
   * Load a local bundled task file.
   */
  async function loadLocalTask(taskFile: string): Promise<void> {
    try {
      const response = await fetch(`/data/tasks/${taskFile}.xctsk`);
      if (!response.ok) {
        throw new Error(`Failed to fetch task: ${response.status}`);
      }
      const rawJson = await response.text();
      const task = parseXCTask(rawJson);
      deps.applyTask(task);
      updateUrlParam('task', taskFile);
      updateUrlParam('storedTask', null);
    } catch (err) {
      console.warn('Failed to load local task:', err);
      throw err;
    }
  }

  /**
   * Load task and track from AirScore URL.
   */
  async function loadAirScoreFromUrl(url: string): Promise<void> {
    const params = parseAirScoreUrl(url);

    if (!params) {
      showStatus('Invalid AirScore URL. Expected format: https://xc.highcloud.net/tracklog_map.html?trackid=...&comPk=...&tasPk=...', 'error');
      return;
    }

    try {
      // Fetch task data first
      const taskData = await fetchAirScoreTask(params.comPk, params.tasPk);

      deps.applyTask(taskData.task);

      // Now fetch the track
      const igcContent = await fetchAirScoreTrack(params.trackId, params.comPk, params.tasPk);
      const igcFile = parseIGC(igcContent);
      deps.applyTrack(igcFile);
    } catch (err) {
      console.error('Failed to load from AirScore:', err);
      showStatus(`Failed to load from AirScore: ${err}`, 'error');
    }
  }

  /**
   * Load a complete sample competition: task + all IGC tracks.
   */
  async function loadSampleComp(compId: string): Promise<void> {
    const comp = SAMPLE_COMPS[compId];
    if (!comp) {
      showStatus(`Unknown sample competition: ${compId}`, 'error');
      return;
    }

    const baseUrl = `/data/comps/${compId}`;
    showStatus(`Loading ${comp.name}...`, 'info');

    // 1. Load the task
    let task: XCTask;
    try {
      const taskResponse = await fetch(`${baseUrl}/${comp.taskFile}`);
      if (!taskResponse.ok) throw new Error(`HTTP ${taskResponse.status}`);
      const rawJson = await taskResponse.text();
      task = parseXCTask(rawJson);
      deps.applyTask(task);
    } catch (err) {
      showStatus(`Failed to load task for ${comp.name}: ${err}`, 'error');
      return;
    }

    // 2. Score the sample with its competition's GAP parameters, from the
    // manifest (nominal distance converted from metres to % of task distance).
    const taskDist = calculateOptimizedTaskDistance(task);
    deps.setSampleScoring({
      gapParameters: {
        scoring: comp.gapParams.scoring,
        nominalTime: comp.gapParams.nominalTime,
        minimumDistance: comp.gapParams.minimumDistance,
        useLeading: comp.gapParams.useLeading,
        useArrival: comp.gapParams.useArrival,
      },
      nominalDistancePct: taskDist > 0
        ? Math.round((comp.gapParams.nominalDistance / taskDist) * 100)
        : 70,
    });

    // 3. Fetch all IGC files concurrently with progress
    let loaded = 0;
    const fetchResults = await Promise.allSettled(
      comp.igcFiles.map(async (filename) => {
        const response = await fetch(`${baseUrl}/${filename}`);
        if (!response.ok) throw new Error(`HTTP ${response.status} for ${filename}`);
        const content = await response.text();
        loaded++;
        showStatus(`Loading ${comp.name}: ${loaded}/${comp.igcFiles.length} tracks`, 'info');
        return new File([content], filename, { type: 'text/plain' });
      }),
    );

    const files: File[] = [];
    for (const result of fetchResults) {
      if (result.status === 'fulfilled') {
        files.push(result.value);
      } else {
        console.warn('Failed to load track:', result.reason);
      }
    }

    if (files.length === 0) {
      showStatus('No tracks loaded', 'error');
      return;
    }

    // 4. Load all tracks (sample data is not stored in the account)
    await deps.loadMultipleIGCFiles(files, true);
    showStatus(`Loaded ${comp.name}: ${files.length} tracks`, 'success');
  }

  /**
   * Load files that were shared via the Web Share Target API: a task, or
   * several files. One track alone goes to /submit instead (public/sw.js).
   * The service worker stores them in a dedicated cache bucket
   * (src/share-target.ts).
   */
  async function loadSharedFiles(): Promise<void> {
    try {
      for (const file of await readSharedFiles()) {
        const name = file.name.toLowerCase();
        if (name.endsWith('.xctsk')) {
          await loadXCTaskFile(file);
        } else if (name.endsWith('.igc')) {
          await loadIGCFile(file);
        } else {
          showStatus(`Unsupported file type: ${file.name}`, 'warning');
        }
      }

      // Clean up the cache
      await clearSharedFiles();
    } catch (err) {
      console.error('Failed to load shared files:', err);
      showStatus(`Failed to load shared files: ${err}`, 'error');
    }
  }

  return {
    loadXCTaskFile,
    loadIGCFile,
    loadIGCContent,
    loadStoredTrack,
    loadCompTask,
    loadTask,
    loadStoredTask,
    loadLocalTask,
    loadAirScoreFromUrl,
    loadSampleComp,
    loadSharedFiles,
  };
}

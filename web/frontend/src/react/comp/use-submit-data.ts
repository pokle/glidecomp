/**
 * What the submit form asks the server and the device, apart from the upload.
 *
 * SubmitTrackForm.tsx holds what a person said and decides what follows from
 * it. Each hook here answers one question the form puts while the pilot is
 * still filling it in: which competitions are open, what a linked task is
 * called, whose tracks this person may submit, which registration is theirs,
 * which pilot a logger last flew for, and what a chosen file holds.
 *
 * One rule is common to all of them (CLAUDE.md, "A failure to ask is not an
 * answer"): a request that fails leaves the answer UNKNOWN. None of these
 * turns a dropped request into "no competitions", "you are new" or "nobody
 * flies this logger" as a fact the form would then act on.
 */
import { useEffect, useRef, useState } from "react";
import { api } from "../../comp/api";
import { KEPT_HEADER } from "../../submit-shell";
import { fetchWithRetry, type PilotListEntry } from "./types";
import {
  addFiles,
  loggerLookups,
  type FilePreflight,
  type FileRow,
  type LinkedTask,
  type LoggerPilot,
} from "./submit-files";
import {
  pickDefaultTask,
  readLastSubmission,
  type IdentifierKind,
  type OpenComp,
  type OpenCompsResponse,
  type RegistrationState,
  type TaskChoice,
} from "./submit-track";

/** Somebody signed in. The hooks ask only whether there is one. */
type Session = object | null;

/**
 * The open competitions — what the task picker lists — and the form's first
 * guess at the task, handed to `onGuess` once the list is in.
 *
 * With no connection the service worker answers with the list it kept
 * (`keptFrom` says from when), so the form can still read a file's date
 * against the tasks.
 *
 * Fetched even when the caller already named a task. It used to return early
 * in that case, which broke the picker for exactly the callers that have a
 * prefill: pressing Change opened a list whose data had never been asked
 * for, so it sat on "Finding competitions flying now…" for good. The
 * response is public and edge-cached for 60s, so asking anyway is cheap.
 */
export function useOpenComps(
  named: { compId?: string; taskId?: string },
  onGuess: (pick: TaskChoice) => void
): { openComps: OpenComp[] | null; keptFrom: string | null } {
  const [openComps, setOpenComps] = useState<OpenComp[] | null>(null);
  // The list is the service worker's kept copy (public/sw.js): when it was
  // made, ISO 8601. Null for a list the server has just answered with.
  const [keptFrom, setKeptFrom] = useState<string | null>(null);
  const guess = useRef(onGuess);
  guess.current = onGuess;
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Through fetchWithRetry, not a bare fetch: a dropped request here
        // would otherwise read as "no competitions are open", which is a
        // terminal-looking answer nothing re-fetches.
        const res = await fetchWithRetry(() => fetch("/api/comp/open-now"));
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as OpenCompsResponse;
        if (cancelled) return;
        setOpenComps(data.comps);
        // No connection, and this is the list as it was when it was kept. It
        // is still what the file's date is read against, and the form says
        // how old it is. It is no ground for a guess: "today's task" on an
        // old list is some other day's.
        const kept = res.headers.get(KEPT_HEADER) === "1";
        setKeptFrom(kept ? data.generated_at : null);
        if (kept) return;
        // A caller who named a task has already answered this. Re-deciding
        // would let the list overrule the URL somebody scanned off a poster.
        if (named.taskId) return;
        const pick = pickDefaultTask(data.comps, {
          fromUrl: { compId: named.compId, taskId: named.taskId },
          last: readLastSubmission(
            typeof window === "undefined" ? undefined : window.localStorage
          ),
        });
        if (pick) guess.current(pick);
      } catch {
        // Non-fatal: the pilot can still reach a task page and submit there.
        if (!cancelled) setOpenComps([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [named.compId, named.taskId]);
  return { openComps, keptFrom };
}

/** What a task named by id alone is called, and whose it is. */
export interface LinkedNames {
  compName: string | null;
  taskName: string | null;
  pilotClasses?: string[];
  /**
   * The task itself, with its date and its competition's zone: what a file's
   * day is read against when the task is not in the open list. Null when
   * either answer did not come.
   */
  linked: LinkedTask | null;
}

/**
 * The task a link named, asked of the task and the competition themselves.
 *
 * `/submit?comp=…&task=…` is the QR-code-on-the-hill case, and the task
 * page's own Submit link. It arrives with two sqids and nothing readable.
 * Without the names the card said "Selected task" — which is precisely the
 * failure the card exists to prevent: filing a track against yesterday's
 * task without ever being shown which task it was.
 *
 * Asked directly rather than read out of the open-comps list, because a
 * linked task need not be in it: the list is a two-day window over comps
 * still accepting uploads, and a poster or a task page outlives it. The
 * answer carries the task's date, so the form can read the file's day
 * against it (`withLinkedTask` in submit-files.ts).
 *
 * Null until answered. A request that fails is answered with nothing known
 * (all nulls), so the form does not wait on it for good; it then reads the
 * file against the open list alone, as it did before.
 */
export function useLinkedNames(named: { compId?: string; taskId?: string }): LinkedNames | null {
  const [linkedNames, setLinkedNames] = useState<LinkedNames | null>(null);
  useEffect(() => {
    const wantComp = named.compId;
    const wantTask = named.taskId;
    if (!wantComp || !wantTask) return;
    let cancelled = false;
    (async () => {
      const nothing: LinkedNames = { compName: null, taskName: null, linked: null };
      try {
        const [compRes, taskRes] = await Promise.all([
          fetchWithRetry(() =>
            api.api.comp[":comp_id"].$get({ param: { comp_id: wantComp } })
          ),
          fetchWithRetry(() =>
            api.api.comp[":comp_id"].task[":task_id"].$get({
              param: { comp_id: wantComp, task_id: wantTask },
            })
          ),
        ]);
        if (cancelled) return;
        const comp = compRes.ok
          ? ((await compRes.json()) as {
              name?: string;
              category?: string;
              timezone?: string | null;
              close_date?: string | null;
            })
          : null;
        const task = taskRes.ok
          ? ((await taskRes.json()) as {
              task_id?: string;
              name?: string;
              task_date?: string;
              pilot_classes?: string[];
              xctsk?: unknown;
              submissions_closed?: boolean;
            })
          : null;
        if (cancelled) return;
        const linked: LinkedTask | null =
          comp && task?.task_date
            ? {
                comp: {
                  // As the link has it: a hidden comp's id carries its key.
                  comp_id: wantComp,
                  name: comp.name ?? "",
                  category: comp.category ?? "",
                  timezone: comp.timezone ?? null,
                  close_date: comp.close_date ?? null,
                },
                task: {
                  task_id: wantTask,
                  name: task.name ?? "",
                  task_date: task.task_date,
                  pilot_classes: task.pilot_classes ?? [],
                  has_xctsk: task.xctsk != null,
                },
                closed: !!task.submissions_closed,
              }
            : null;
        setLinkedNames({
          compName: comp?.name ?? null,
          taskName: task?.name ?? null,
          pilotClasses: task?.pilot_classes,
          linked,
        });
      } catch {
        // Nothing known: the card falls back to what the open list says,
        // rather than blocking an upload that would otherwise work.
        if (!cancelled) setLinkedNames(nothing);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [named.compId, named.taskId]);
  return linkedNames;
}

/** What a competition lets this signed-in person do for its other pilots. */
export interface OnBehalfRoster {
  compId: string;
  isAdmin: boolean;
  openIgcUpload: boolean;
  pilots: PilotListEntry[];
}

/**
 * Whether this signed-in person may submit for OTHER pilots of the chosen
 * comp, and the roster they would choose from: its admins always, and a
 * pilot on the roster when the comp has `open_igc_upload` on. The form
 * works this out itself rather than being told, because the page is reached
 * by a link — a reload or a shared URL has nobody to tell it.
 *
 * The answer carries the competition it was asked of, so a roster that
 * arrives late is never read as the next competition's.
 */
export function useOnBehalfRoster(user: Session, compId: string): OnBehalfRoster | null {
  const [onBehalf, setOnBehalf] = useState<OnBehalfRoster | null>(null);
  useEffect(() => {
    if (!user || !compId) {
      setOnBehalf(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const compRes = await api.api.comp[":comp_id"].$get({
          param: { comp_id: compId },
        });
        if (!compRes.ok || cancelled) return;
        const comp = (await compRes.json()) as {
          is_admin?: boolean;
          open_igc_upload?: boolean;
        };
        const isAdmin = !!comp.is_admin;
        const openIgcUpload = !!comp.open_igc_upload;
        let pilots: PilotListEntry[] = [];
        if (isAdmin || openIgcUpload) {
          const res = await api.api.comp[":comp_id"].pilot.$get({
            param: { comp_id: compId },
          });
          if (cancelled) return;
          if (res.ok) pilots = ((await res.json()) as { pilots: PilotListEntry[] }).pilots;
        }
        if (!cancelled) setOnBehalf({ compId, isAdmin, openIgcUpload, pilots });
      } catch {
        // Non-fatal: the user can still submit for themselves.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [compId, user]);
  return onBehalf;
}

/**
 * Which registration in this comp is this signed-in pilot? Asked NOW, while
 * they are still choosing a file, because the upload route refuses to guess
 * when the roster holds registrations nobody has claimed — and a refusal
 * that arrives after the file has been chosen is a refusal at the worst
 * possible moment.
 *
 * The chosen file's logger goes with the question: the entry that logger
 * last flew for is then listed first, and says so. It only reorders the
 * list, so the list stays on screen while it is asked again. A new
 * competition or identifier is a new question, and the old answer goes:
 * `question` names the one being answered, so the form can keep a pick made
 * from one list out of the next.
 *
 * `registration` is null while unknown — which is not the same as "new", and
 * must never be rendered as though it were.
 */
export function useRegistration(
  user: Session,
  compId: string,
  identifier: { kind: IdentifierKind; value: string } | null,
  loggerId: string | null
): { registration: RegistrationState | null; question: string } {
  const question = `${compId}\u0000${identifier?.kind ?? ""}\u0000${identifier?.value ?? ""}`;
  const [resolved, setResolved] = useState<{
    question: string;
    registration: RegistrationState;
  } | null>(null);
  useEffect(() => {
    if (!user || !compId) {
      setResolved(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        // Through fetchWithRetry: a dropped resolve must not be recorded as
        // "you are new", which is a terminal-looking answer nothing re-asks.
        const res = await fetchWithRetry(() =>
          fetch(`/api/comp/${encodeURIComponent(compId)}/registration/resolve`, {
            method: "POST",
            credentials: "include",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              ...(identifier ? { identifier } : {}),
              ...(loggerId ? { logger_id: loggerId } : {}),
            }),
          })
        );
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as RegistrationState;
        if (!cancelled) setResolved({ question, registration: data });
      } catch {
        // Leave it unknown. The upload still works for anyone the server can
        // resolve by itself, and answers 409 for anyone it cannot.
      }
    })();
    return () => {
      cancelled = true;
    };
    // `question` is the competition and the identifier together.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, question, loggerId]);
  return {
    registration: resolved?.question === question ? resolved.registration : null,
    question,
  };
}

/** No logger has been asked about yet. */
const NO_LOGGERS: Record<string, LoggerPilot | null> = {};

/**
 * Which pilot each chosen file's logger last flew for in this competition
 * (null: asked, and nobody). A proposal, never a decision: see
 * docs/track-submission.md, "Which logger is this?".
 *
 * A lookup that fails or is refused proposes nobody, and the form asks who
 * the track is for as it always did: that is a question, not a wrong fact.
 */
export function useLoggerPilots(
  compId: string,
  wanted: boolean,
  rows: readonly FileRow[]
): Record<string, LoggerPilot | null> {
  const [loggers, setLoggers] = useState<{
    compId: string;
    byId: Record<string, LoggerPilot | null>;
  } | null>(null);
  const known = loggers?.compId === compId ? loggers.byId : NO_LOGGERS;
  const loggerIds = rows.map((r) => r.preflight?.loggerId ?? "").join("\u0000");
  useEffect(() => {
    if (!compId || !wanted) return;
    const groups = loggerLookups(
      loggerIds.split("\u0000").filter((id) => !!id && !(id in known))
    );
    if (groups.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const group of groups) {
        try {
          const res = await fetch(`/api/comp/${encodeURIComponent(compId)}/logger/resolve`, {
            method: "POST",
            credentials: "include",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ logger_ids: group }),
          });
          if (cancelled) return;
          if (!res.ok) continue;
          const data = (await res.json()) as { loggers?: Record<string, LoggerPilot> };
          if (cancelled) return;
          setLoggers((prev) => {
            const byId = { ...(prev?.compId === compId ? prev.byId : {}) };
            for (const id of group) byId[id] = data.loggers?.[id] ?? null;
            return { compId, byId };
          });
        } catch {
          // No answer: nobody is proposed.
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // `known` is read as it stands when a file or the competition changes; an
    // answer arriving must not ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compId, wanted, loggerIds]);
  return known;
}

/**
 * The reader for a chosen file (submit-preflight.ts): the parser is most of
 * that chunk, so it is fetched apart from the page — on mount, to be on the
 * device before a file is chosen.
 */
const loadPreflight = () => import("./submit-preflight");

/** The chosen files, and what each one says once it has been read. */
export interface FileRows {
  rows: FileRow[];
  /**
   * The same rows, readable by a submit that has just waited on a file being
   * read: state seen through a closure would still be the click's.
   */
  current: () => FileRow[];
  update: (change: (rows: FileRow[]) => FileRow[]) => void;
  /** These files, in place of whatever was chosen. */
  replace: (files: File[]) => void;
  /** These files as well. One already chosen is not added twice. */
  add: (files: File[]) => void;
  remove: (rowId: string) => void;
  /** No files: the form as it was before any was chosen. */
  clear: () => void;
  /** Settles when every file chosen so far has been read. */
  allRead: () => Promise<unknown>;
}

/**
 * The files a pilot chose. Each is read where it is, on the device, and what
 * it says — its day, its logger, the pilot it names — arrives on its row.
 */
export function useFileRows(): FileRows {
  const [rows, setRows] = useState<FileRow[]>([]);
  const rowsRef = useRef<FileRow[]>([]);
  const reading = useRef(new Map<string, Promise<void>>());
  const rowCount = useRef(0);

  const update = (change: (rows: FileRow[]) => FileRow[]) => {
    rowsRef.current = change(rowsRef.current);
    setRows(rowsRef.current);
  };

  // The reader, fetched while the pilot is still finding their file.
  useEffect(() => {
    void loadPreflight().catch(() => {
      // Asked for again when a file is chosen.
    });
  }, []);

  /** Read one file where it is. What it says arrives on its row. */
  const readRow = (row: FileRow) => {
    const done = (async () => {
      let read: FilePreflight;
      try {
        const [{ preflightIgc }, text] = await Promise.all([loadPreflight(), row.file.text()]);
        read = preflightIgc(row.file.name || null, text);
      } catch {
        // The reader did not arrive (no signal), or the browser cannot open
        // the file. Neither stops it being sent: the server reads it again,
        // and a file it cannot read is refused there, in its own words.
        read = {
          isIgc: /\.igc$/i.test(row.file.name),
          loggerId: null,
          pilotName: null,
          summary: null,
        };
      }
      update((rs) => rs.map((r) => (r.id === row.id ? { ...r, preflight: read } : r)));
    })();
    reading.current.set(row.id, done);
  };
  const nextRowId = () => `file-${++rowCount.current}`;

  return {
    rows,
    current: () => rowsRef.current,
    update,
    replace(files) {
      if (files.length === 0) return;
      reading.current.clear();
      const next = addFiles([], files, nextRowId);
      rowsRef.current = next;
      setRows(next);
      next.forEach(readRow);
    },
    add(files) {
      const had = new Set(rowsRef.current.map((r) => r.id));
      const next = addFiles(rowsRef.current, files, nextRowId);
      rowsRef.current = next;
      setRows(next);
      next.filter((r) => !had.has(r.id)).forEach(readRow);
    },
    remove(rowId) {
      reading.current.delete(rowId);
      update((rs) => rs.filter((r) => r.id !== rowId));
    },
    clear() {
      reading.current.clear();
      rowsRef.current = [];
      setRows([]);
    },
    allRead: () => Promise.allSettled([...reading.current.values()]),
  };
}

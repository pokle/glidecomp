/**
 * The wrap-up card: once a competition's close date has passed, its admins
 * are prompted to keep the results record (src/results-record/) — the same
 * shape as the setup guide at the top of the comp page (CompSetupProgress),
 * because it is the same kind of thing: the next job to do, at the top of
 * the page where the organiser will see it.
 *
 * Why prompt at all: GlideComp re-scores every competition when the scoring
 * engine changes, and stores no snapshot. The PDF is the only copy of the
 * scores as they stood, and only if someone downloads it. The close date is
 * the natural moment — the results have settled.
 *
 * Condition-based, like the guide: shown to an admin after the close date of
 * a comp with at least one routed task. "Downloaded" is remembered per comp
 * in localStorage, which is per browser — another admin, or another device,
 * is still prompted, and that is fine: nobody is harmed by a second copy, and
 * a record nobody kept is the failure this exists to prevent. Once done the
 * card stays (checked) for the rest of the visit, so the link the admin just
 * pressed does not vanish from under their focus, and is gone on the next.
 *
 * Client-only: the page renders it after mount. The server knows an admin
 * from their cookies, but not what this browser remembers, so a card in the
 * server's HTML would not hydrate for an admin who had put it away (#1069).
 */
import { useId, useMemo, useState } from "react";
import { Check, Circle } from "lucide-react";
import { Button } from "@/react/rac/button";
import { ProgressBar } from "@/react/rac/progress";
import { formatTaskDate, todayInZone } from "../lib/format";
import { useFocusRescue } from "../lib/route-focus";
import { compScoresPdfPath, bareCompId } from "../lib/slug";
import { isScoredTask } from "./cancelled-words";
import type { CompDetailData } from "./types";

export interface WrapUpStep {
  key: "closed" | "record";
  label: string;
  complete: boolean;
}

/** Has the comp closed? The close date is the END of that day, in the comp's
 * own zone — the same reading the submission routes take. */
export function isCompClosedForWrapUp(
  comp: Pick<CompDetailData, "close_date" | "timezone">,
  now: Date = new Date()
): boolean {
  return !!comp.close_date && todayInZone(comp.timezone ?? "UTC", now) > comp.close_date;
}

/** Pure step derivation, so it unit-tests without rendering. */
export function deriveWrapUpSteps(
  comp: Pick<CompDetailData, "close_date">,
  recordSaved: boolean
): WrapUpStep[] {
  return [
    {
      key: "closed",
      label: comp.close_date
        ? `Submissions closed on ${formatTaskDate(comp.close_date)}`
        : "Submissions closed",
      complete: true,
    },
    { key: "record", label: "Download the results record (PDF)", complete: recordSaved },
  ];
}

function storageKey(kind: "hidden" | "saved", compId: string): string {
  // The bare id, so a hidden comp's share key (which a reset changes) does
  // not make the browser forget.
  return `glidecomp:wrap-up-${kind}:${bareCompId(compId)}`;
}

function readFlag(kind: "hidden" | "saved", compId: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(storageKey(kind, compId)) != null;
  } catch {
    return false;
  }
}

function writeFlag(kind: "hidden" | "saved", compId: string): void {
  try {
    window.localStorage.setItem(storageKey(kind, compId), new Date().toISOString());
  } catch {
    // Private mode etc. — the card still updates for this visit.
  }
}

/** What this browser remembers of the wrap-up, and the ways to add to it. */
export interface WrapUpMemory {
  /** Put away, or the record was downloaded on an EARLIER visit. */
  over: boolean;
  /** The record was downloaded during this visit: the step is checked, and
   * the card and the bar's button stay where they are. */
  savedNow: boolean;
  onHide: () => void;
  onSaved: () => void;
}

/** Held by the page: the card and the bar's main button both read it, after
 * mount only. */
export function useWrapUpMemory(compId: string): WrapUpMemory {
  // By the bare id, kept with the competition it is about: the page stays
  // mounted when only the id in its URL changes.
  const id = bareCompId(compId);
  const before = useMemo(() => readFlag("hidden", id) || readFlag("saved", id), [id]);
  const [hiddenOn, setHiddenOn] = useState<string | null>(null);
  const [savedOn, setSavedOn] = useState<string | null>(null);
  return {
    over: before || hiddenOn === id,
    savedNow: savedOn === id,
    onHide: () => {
      writeFlag("hidden", id);
      setHiddenOn(id);
    },
    onSaved: () => {
      writeFlag("saved", id);
      setSavedOn(id);
    },
  };
}

/** Is keeping the results record this competition's next job? */
export function wrapUpDue(
  comp: Pick<CompDetailData, "close_date" | "timezone" | "tasks">,
  over: boolean,
  now?: Date
): boolean {
  return (
    !over &&
    isCompClosedForWrapUp(comp, now) &&
    // Nothing that counts was ever scored: there is no record to keep.
    comp.tasks.some((t) => isScoredTask(t) && !t.practice)
  );
}

export function CompWrapUp({
  compId,
  comp,
  memory,
}: {
  compId: string;
  comp: CompDetailData;
  /** From `useWrapUpMemory`, called by the page. */
  memory: WrapUpMemory;
}) {
  const headingId = useId();

  const shown = wrapUpDue(comp, memory.over);
  // Hide takes its own button away with the card.
  useFocusRescue(shown);
  if (!shown) return null;

  const steps = deriveWrapUpSteps(comp, memory.savedNow);
  const done = steps.filter((s) => s.complete).length;

  function stepControl(step: WrapUpStep) {
    if (step.key === "closed") return <span>{step.label}</span>;
    return (
      // A plain anchor, not a router link: the PDF is a file the Pages
      // Function serves, and `download` makes the browser save it.
      <a
        href={compScoresPdfPath(compId, comp.name)}
        download=""
        className={
          step.complete
            ? "underline-offset-4 hover:underline"
            : "font-medium underline underline-offset-4 hover:text-foreground"
        }
        onClick={memory.onSaved}
      >
        {step.label}
      </a>
    );
  }

  return (
    <section aria-labelledby={headingId} className="mt-6">
      <div className="rounded-xl bg-card p-4 text-sm text-card-foreground ring-1 ring-foreground/10">
        <ProgressBar
          value={Math.round((done / steps.length) * 100)}
          aria-labelledby={headingId}
          label={
            <h2 id={headingId} className="text-base font-bold">
              Keep a record of the results
            </h2>
          }
          valueText={`${done} of ${steps.length} steps`}
        />
        <p className="mt-2 text-muted-foreground">
          GlideComp re-scores competitions when the scoring rules change, so the
          scores online can move after the competition ends. Download the results
          as they stand now and keep the file with your records.
        </p>
        <ol className="mt-3 space-y-1.5">
          {steps.map((step) => (
            <li key={step.key} className="flex items-center gap-2">
              {step.complete ? (
                <Check aria-hidden className="size-4 shrink-0 text-link" />
              ) : (
                <Circle aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              )}
              <span className={step.complete ? "text-muted-foreground" : ""}>
                {step.complete ? <span className="sr-only">Completed: </span> : null}
                {stepControl(step)}
              </span>
            </li>
          ))}
        </ol>
        <div className="mt-3 flex justify-end">
          <Button variant="ghost" size="sm" onPress={memory.onHide}>
            Hide
          </Button>
        </div>
      </div>
    </section>
  );
}

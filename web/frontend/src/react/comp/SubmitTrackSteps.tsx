/**
 * The pieces the submit-track flow is assembled from: one step of the form,
 * the registration and task pickers, the help a refusal carries, and the
 * receipt for an accepted track. What comes from the chosen files (the file
 * field, a task's reason, the logger's pilot) is in SubmitTrackFiles.tsx.
 *
 * Split out of SubmitTrackForm, which carried all of them below the component
 * that uses them and ran to 1,180 lines. The flow's decisions still live in
 * submit-track.ts, DOM-free and directly tested; this is only the rendering.
 */
import { useState } from "react";
import { Button, LinkButton } from "@/react/rac/button";
import { Card } from "@/react/rac/card";
import { Alert, AlertDescription, AlertTitle } from "@/react/rac/alert";
import { Input, Label } from "@/react/rac/field";
import { useOptionalFormState } from "@/react/rac/form";
import { Loading } from "@/react/rac/progress";
import { Radio, RadioGroup } from "@/react/rac/radio-group";
import { ChoiceList, SearchableChoiceList } from "@/react/rac/choice-list";
import { useUnits } from "../lib/units";
import { pilotPath } from "../lib/slug";
import type { PilotListEntry } from "./types";
import {
  IDENTIFIER_KINDS,
  NEW_PILOT_SENTINEL,
  formatClockInZone,
  formatDuration,
  formatRetryAfter,
  formatTrackAltitude,
  formatTrackDistance,
  needsSignIn,
  unnamedClasses,
  SUBMIT_FIELD,
  type IdentifierKind,
  type OpenComp,
  type RegistrationState,
  type SubmitError,
  type SubmitTrackResult,
} from "./submit-track";
import { SUBMIT_STRINGS as S } from "./submit-strings";


/**
 * One step of the flow.
 *
 * The steps carried numbers until 5 December 2026. Only the file step is on
 * the page at first, and several files are each a card of their own, so a
 * count of steps no longer described the page (owner's decision).
 *
 * A step whose answer is already known shows the answer and a Change button
 * rather than vanishing — the pilot has to be able to see what they are about
 * to file the track against.
 *
 * `fields` are the kit-form fields that answer it: while one of them carries
 * an error, the step's border says so too.
 *
 * `note` is said under a collapsed step's answer: why the form chose it, or
 * why it may be wrong. An open step says its own (the note sits over the
 * list there), so it is not drawn twice.
 */
export function StepBox({
  title,
  children,
  answered,
  onChange,
  note,
  fields = [],
}: {
  title: string;
  children: React.ReactNode;
  answered?: string | null;
  onChange?: () => void;
  note?: React.ReactNode;
  fields?: readonly string[];
}) {
  const fieldErrors = useOptionalFormState()?.fieldErrors;
  const highlight = fields.some((f) => fieldErrors?.[f]);
  // A step is a real card: these were bordered boxes with no background, so on
  // the tinted ground they read as three holes rather than three steps.
  //
  // A highlighted step keeps the card background and states itself with the
  // border. A translucent `bg-destructive/5` would have replaced `bg-card`
  // rather than sitting on it, tinting the page through instead of the panel.
  return (
    <Card className={highlight ? "border-destructive/40" : undefined}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        {answered && onChange ? (
          <Button variant="outline" size="sm" onPress={onChange}>
            Change
          </Button>
        ) : null}
      </div>
      {answered ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm">{answered}</p>
          {note}
        </div>
      ) : (
        <div>{children}</div>
      )}
    </Card>
  );
}

/**
 * The comp/task chooser.
 *
 * A RadioGroup, not a row of buttons: this is one choice out of a small set
 * that must stay VISIBLE — seeing the date beside each task is how a pilot
 * avoids filing today's flight against yesterday's task, so a Select that
 * collapses to the chosen value would take away the thing worth reading.
 * Radio semantics also get the pilot arrow-key navigation and a screen reader
 * announcing "3 of 7" for free, neither of which a button row has.
 *
 * Tasks are grouped under their competition, and the value carries both ids
 * because a task id alone does not say which comp it belongs to.
 *
 * Deliberately NOT converted to a ChoiceList in the #638 sweep: it is already
 * a list in flow with no popover to remove, and its rows are grouped under
 * per-competition headings that a flat card of rows would flatten away.
 */
/**
 * "Which registration are you?" — asked of a signed-in pilot when the comp
 * holds registrations nobody has claimed.
 *
 * This exists because the alternative is worse than a question. An organiser
 * who typed a pilot's email wrongly used to get a SECOND roster entry for that
 * pilot, silently: their own entry empty, a self-made one carrying the track,
 * and a pilot count that feeds launch validity (S7F §10.1) counting a phantom.
 *
 * Nothing is preselected, deliberately. Preselecting the likeliest candidate
 * is exactly how somebody files a track against a stranger without noticing —
 * and the list is ORDERED by name likeness, which is a hint, never a verdict.
 */
export function RegistrationPicker({
  registration,
  chosen,
  onChoose,
  onIdentifier,
  identifierOverride,
  accountEmail,
}: {
  registration: RegistrationState | null;
  chosen: string | null;
  onChoose: (value: string) => void;
  onIdentifier: (v: { kind: IdentifierKind; value: string } | null) => void;
  identifierOverride: { kind: IdentifierKind; value: string } | null;
  accountEmail: string;
}) {
  const [showIdent, setShowIdent] = useState(false);
  const [kind, setKind] = useState<IdentifierKind>("civl_id");
  const [value, setValue] = useState("");
  const find = () => onIdentifier(value.trim() ? { kind, value: value.trim() } : null);

  // Null means "we do not know yet", which is NOT "you are new". Saying
  // nothing is the honest render.
  if (registration === null) {
    return <Loading>Checking your registration…</Loading>;
  }

  if (registration.state === "linked") {
    return (
      <p className="text-sm text-muted-foreground">
        Filing as <strong>{registration.comp_pilot.registered_pilot_name}</strong>{" "}
        ({registration.comp_pilot.pilot_class}).
      </p>
    );
  }

  if (registration.state === "new") {
    return (
      <p className="text-sm text-muted-foreground">
        {registration.may_register
          ? "You're not on the roster yet. Submitting adds you."
          : "You're not on the roster, and this competition doesn't let pilots add themselves. Ask the organiser."}
      </p>
    );
  }

  const candidates = registration.candidates;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        {registration.matched_by
          ? "That's registered here. Which entry is yours?"
          : "Which of these is you?"}
      </p>
      {/* Full-width rows, not a radio dot beside a line of text (#638). This
          is the picker that exists so a pilot's registration is never guessed
          — the one place a mis-tap files a track under somebody else's entry —
          so it is the picker that most wants a 44px target. The name leads and
          the class and masked email become its secondary line, which is the
          same three pieces of text with the identifying one given the weight.
          RAC composes the accessible name from both. */}
      <ChoiceList
        ariaLabel="Which registration are you?"
        name={SUBMIT_FIELD.registration}
        value={chosen ?? ""}
        onChange={onChoose}
        options={[
          ...candidates.map((cand) => ({
            value: cand.comp_pilot_id,
            label: cand.registered_pilot_name,
            // The entry the file's logger last flew for is first, and says
            // so. It is not chosen for them: a logger may propose, never
            // dispose (docs/track-submission.md, "Which logger is this?").
            description: [
              cand.pilot_class,
              cand.notify_email_masked,
              cand.logger_match ? S.loggerMatchedEntry : null,
            ]
              .filter(Boolean)
              .join(" · "),
          })),
          ...(registration.may_register
            ? [
                {
                  value: NEW_PILOT_SENTINEL,
                  label: "None of these — register me as a new pilot",
                },
              ]
            : []),
        ]}
      />

      {showIdent ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex flex-col gap-2 sm:w-56">
            <SearchableChoiceList
              label="Find me by"
              value={kind}
              onChange={(v) => setKind(v as IdentifierKind)}
              options={IDENTIFIER_KINDS}
              searchLabel="Find me by"
            />
          </div>
          <div className="flex flex-1 flex-col gap-2">
            <Label htmlFor="reg-ident-value">
              {IDENTIFIER_KINDS.find((k) => k.value === kind)?.label}
            </Label>
            <Input
              id="reg-ident-value"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              // Enter here finds the pilot, as Find me does. Left to the form,
              // it would submit the track.
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                find();
              }}
            />
          </div>
          <Button variant="outline" onPress={find}>
            Find me
          </Button>
        </div>
      ) : (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onPress={() => {
            setShowIdent(true);
            setValue(accountEmail && kind === "email" ? accountEmail : "");
          }}
        >
          I'm registered under a different name
        </Button>
      )}
      {identifierOverride && candidates.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing on this roster answers to that. Pick yourself from the list, or
          ask the organiser.
        </p>
      ) : null}
    </div>
  );
}

export function TaskPicker({
  comps,
  compId,
  taskId,
  onPick,
}: {
  comps: OpenComp[] | null;
  compId: string;
  taskId: string;
  onPick: (compId: string, taskId: string) => void;
}) {
  const [query, setQuery] = useState("");

  if (comps === null) return <Loading>Finding competitions flying now…</Loading>;

  if (comps.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No competitions are open for submissions right now. Open your
        competition's task page and submit from there.
      </p>
    );
  }

  const term = query.trim().toLowerCase();
  const matching =
    term.length < 2
      ? comps.slice(0, 3)
      : comps.filter((c) => c.name.toLowerCase().includes(term));

  // The chosen comp is always on screen, even when a later search or the
  // three-comp cap would have hidden it. A checked radio that is not rendered
  // is a selection the pilot cannot see, check or undo — which is the failure
  // this whole change is about.
  const chosen = compId ? comps.find((c) => c.comp_id === compId) : undefined;
  const filtered =
    chosen && !matching.includes(chosen) ? [chosen, ...matching] : matching;

  return (
    <div className="flex flex-col gap-3">
      {comps.length > 3 ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor="comp-search">Find your competition</Label>
          <Input
            id="comp-search"
            value={query}
            placeholder="Competition name"
            onChange={(e) => setQuery(e.target.value)}
            // A search box, not an answer: Enter must not submit the track.
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
            }}
          />
        </div>
      ) : null}
      <RadioGroup
        aria-label="Which task did you fly?"
        name={SUBMIT_FIELD.task}
        value={compId && taskId ? `${compId}:${taskId}` : null}
        onChange={(v) => {
          const [nextComp, nextTask] = v.split(":");
          onPick(nextComp, nextTask);
        }}
        className="gap-4"
      >
        {filtered.map((comp) => (
          <div key={comp.comp_id} className="flex flex-col gap-1.5">
            <p className="text-sm font-medium">{comp.name}</p>
            {comp.tasks.map((task) => {
              const extra = unnamedClasses(task.name, task.pilot_classes);
              return (
                <Radio
                  key={task.task_id}
                  value={`${comp.comp_id}:${task.task_id}`}
                  // The visible parts are laid out with a flex gap, which is
                  // spacing and not text — without this the name is read
                  // "Today komoopen2026-08-02". Same words, same order, so the
                  // visible label is still contained in the accessible one.
                  aria-label={[task.name, extra, task.task_date]
                    .filter(Boolean)
                    .join(", ")}
                  className="w-full items-baseline gap-2.5 rounded-md px-1 py-1"
                >
                  <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span>{task.name}</span>
                    {extra ? (
                      <span className="text-xs text-muted-foreground">{extra}</span>
                    ) : null}
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {task.task_date}
                    </span>
                  </span>
                </Radio>
              );
            })}
          </div>
        ))}
      </RadioGroup>
    </div>
  );
}

/**
 * What a pilot can do about a refusal no field of the form can fix: sign in,
 * wait, or write to the organiser. Shown under the refusal's message beside
 * Submit (the kit form's `help`).
 *
 * Where the pilot cannot fix it themselves — a duplicated roster row, a comp
 * that has closed — it names the organiser and links a real mailto, exactly as
 * the public comp page does.
 */
export function RefusalHelp({ failure }: { failure: SubmitError }) {
  const organisers = failure.organisers ?? [];
  return (
    <>
      {needsSignIn(failure.code) ? (
        <p className="mt-2">
          <LinkButton
            size="sm"
            href={`/signin?next=${encodeURIComponent(
              typeof window === "undefined" ? "/submit" : window.location.pathname
            )}`}
          >
            Sign in to submit
          </LinkButton>
        </p>
      ) : null}
      {failure.retry_after_seconds ? (
        <p className="mt-2">
          Try again {formatRetryAfter(failure.retry_after_seconds)}.
        </p>
      ) : null}
      {organisers.length > 0 ? (
        <p className="mt-2">
          {organisers.length === 1 ? "Organiser: " : "Organisers: "}
          {organisers.map((o, i) => (
            <span key={o.email}>
              {i > 0 ? ", " : ""}
              {o.name} (
              <a className="underline underline-offset-4" href={`mailto:${o.email}`}>
                {o.email}
              </a>
              )
            </span>
          ))}
        </p>
      ) : null}
    </>
  );
}

/**
 * What we received.
 *
 * The scores are a background revalidation away and depend on everyone else's
 * tracks, so this is the moment — and the only cheap one — at which a pilot
 * can notice they sent yesterday's file. Hence the times and the distance
 * rather than a bare tick.
 *
 * Several files were several submissions, and each gets its own receipt in
 * the order it was sent: a pilot checking four days wants each day's facts
 * beside that day's score card, not a count.
 *
 * There may be none yet: a track that got no answer is kept on the device
 * (SubmitOutbox.tsx says so above this), and its receipt arrives when it goes.
 */
export function TracksAccepted({
  results,
  onAnother,
}: {
  results: readonly SubmitTrackResult[];
  onAnother: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      {results.length > 1 ? (
        <h2 className="text-base font-semibold">{S.severalSubmitted(results.length)}</h2>
      ) : null}
      {results.map((result, i) =>
        results.length > 1 ? (
          <Card key={`${result.taskId}/${result.compPilotId}/${i}`}>
            <TrackReceipt result={result} />
          </Card>
        ) : (
          <TrackReceipt key="only" result={result} />
        )
      )}
      <div className="flex flex-wrap items-center gap-2">
        {/* No "Go to the task" here. The report card is the answer to "what
            did my track do", and the task page is one click on from it — a
            second, equal-looking button next to it only asks the pilot to
            choose between two things they cannot tell apart. */}
        <Button variant="outline" onPress={onAnother}>
          Submit another track
        </Button>
      </div>
      {results.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          Scores are provisional — they move as other pilots submit.
        </p>
      ) : null}
    </div>
  );
}

/** One accepted track: what it was filed as, the flight, and its score card. */
function TrackReceipt({ result }: { result: SubmitTrackResult }) {
  const s = result.flightSummary;
  const findings = result.trackQuality.findings;
  const zone = result.timezone;
  const units = useUnits();

  return (
    <div className="flex flex-col gap-4">
      <Alert>
        <AlertTitle>
          {result.duplicate
            ? S.alreadySubmitted
            : result.replaced
              ? "Track replaced"
              : "Track submitted"}
          {result.pilotName ? ` for ${result.pilotName}` : ""}
        </AlertTitle>
        <AlertDescription>
          <p>
            {result.taskName ? `${result.taskName}, ` : ""}
            {result.compName ?? "your competition"}.{" "}
            {/* A file already on file changed nothing, and says so in place of
                asking the pilot to check a flight they checked the first
                time. */}
            {result.duplicate ? S.alreadySubmittedBody : "Check this is the right flight."}
          </p>
        </AlertDescription>
      </Alert>

      {s ? (
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(7rem,100%),1fr))] gap-x-6 gap-y-2 text-sm">
          <Fact label="Date" value={s.flight_date ?? "Not stated in the file"} />
          <Fact label="Take off" value={formatClockInZone(s.takeoff_at, zone)} />
          <Fact label="Landing" value={formatClockInZone(s.landing_at, zone)} />
          <Fact label="Airborne" value={formatDuration(s.duration_seconds)} />
          <Fact
            label="Track length"
            value={formatTrackDistance(s.track_length_m, units)}
          />
          <Fact
            label="Highest point"
            value={formatTrackAltitude(s.max_altitude_m, units)}
          />
          {s.header_glider_type ? (
            <Fact label="Glider" value={s.header_glider_type} />
          ) : null}
          {s.header_pilot_name ? (
            <Fact label="Named in the file" value={s.header_pilot_name} />
          ) : null}
        </dl>
      ) : null}

      {findings.length > 0 ? (
        <Alert variant="destructive">
          <AlertTitle>
            {result.trackQuality.hard_failed
              ? "This track will not be scored as it stands"
              : "This track needs checking"}
          </AlertTitle>
          <AlertDescription>
            {findings.map((f) => (
              <p key={f.id}>{f.detail}</p>
            ))}
            <p className="mt-2">
              It&rsquo;s saved anyway. Submitting another file replaces it.
            </p>
          </AlertDescription>
        </Alert>
      ) : null}

      {/* The logger that wrote this file last flew for somebody else here. It
          is on the public log too. Said to the submitter because they are the
          one person who can tell a lent instrument from a mis-filed track. */}
      {result.loggerLastFlewFor ? (
        <p className="rounded-md border border-warning/50 bg-warning/10 p-3 text-sm">
          {S.loggerLastFlewFor(result.loggerLastFlewFor)}
        </p>
      ) : null}

      {result.notified?.emailed ? (
        <p className="text-sm text-muted-foreground">
          We emailed {result.notified.masked_to} to tell them
          {result.replaced
            ? " their track was replaced."
            : " a track was submitted for them."}
        </p>
      ) : null}
      {/* "no address" only. The other reasons — the address IS the submitter's
          own, or the file was already on file and nothing changed — need no
          line: telling somebody we did not email them about a thing they just
          did would be noise. */}
      {result.notified &&
      !result.notified.emailed &&
      result.notified.reason === "no_registered_email" ? (
        <p className="text-sm text-muted-foreground">
          We could not email a confirmation — no address is registered for this
          pilot. Tell the organiser if this was not you.
        </p>
      ) : null}

      <div>
        <LinkButton
          href={pilotPath(
            result.compId,
            result.compName,
            result.taskId,
            result.taskName,
            result.compPilotId,
            result.pilotName
          )}
        >
          View provisional score card
        </LinkButton>
      </div>
    </div>
  );
}

export function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}

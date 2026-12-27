/**
 * Putting an earlier track back (/restore-track#key): the page the email about
 * a replaced track links to.
 *
 * It shows the track on file and each one it replaced in the last 30 days, by
 * the facts a pilot knows their flight by, and restores the one they choose.
 * Opening it changes nothing: mail scanners open every link in a message.
 *
 * No sign-in. The key is the permission. It is in the fragment, which no
 * browser sends to a server, and goes to the API in a POST body
 * (competition-api's routes/track-restore.ts). It stays in the address bar, so
 * a reload shows the same page.
 *
 * Outside /comp and never server-rendered: `public/_redirects` serves the app
 * shell, as for /submit.
 */
import { ReceiptTextIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import type { RestorePageWire, RestoreTrackWire } from "../../../../workers/competition-api/src/routes/track-restore";
import { Alert, AlertDescription, AlertTitle } from "@/react/rac/alert";
import { Button } from "@/react/rac/button";
import { Card } from "@/react/rac/card";
import { ActionErrorBanner, UNREACHABLE, readRefusal, useAction } from "@/react/rac/form";
import { Page, PageBar } from "@/react/rac/page-bar";
import { Loading } from "@/react/rac/progress";
import { api } from "../../comp/api";
import { FlightFacts, RefusalHelp } from "../comp/SubmitTrackSteps";
import { submitErrorFrom } from "../comp/submit-track";
import { submittedBy } from "../comp/submitted-by";
import { formatDate, formatTaskDate } from "../lib/format";
import { fetchWithRetry } from "../lib/retry";
import { pilotPath } from "../lib/slug";
import { formatInstant } from "../lib/time";
import { useDocumentTitle } from "../lib/use-document-title";

const TITLE = "Restore your track";

type Lookup =
  | { kind: "ok"; page: RestorePageWire }
  | { kind: "refused"; message: string }
  | { kind: "unreachable" };

async function lookUp(key: string): Promise<Lookup> {
  try {
    const res = await fetchWithRetry(() =>
      api.api.comp["restore-track"].look.$post({ json: { key } })
    );
    if (res.ok) return { kind: "ok", page: (await res.json()) as RestorePageWire };
    if (res.status >= 500) return { kind: "unreachable" };
    return { kind: "refused", message: (await readRefusal(res)).message };
  } catch {
    return { kind: "unreachable" };
  }
}

export function RestoreTrackPage() {
  const key = useLocation().hash.slice(1);
  // Asked again after a dropped request, and after a refusal says that the
  // track on file has changed.
  const [asked, setAsked] = useState(0);
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [restored, setRestored] = useState<RestoreTrackWire | null>(null);
  const action = useAction();

  useDocumentTitle(TITLE);

  useEffect(() => {
    if (!key) return;
    let live = true;
    void lookUp(key).then((answer) => {
      if (live) setLookup(answer);
    });
    return () => {
      live = false;
    };
  }, [key, asked]);

  const bar = <PageBar title={TITLE} />;

  if (!key) {
    return (
      <Page bar={bar}>
        <p className="text-muted-foreground">
          This link is not complete. Open it again from the email.
        </p>
      </Page>
    );
  }
  if (!lookup) {
    return (
      <Page bar={bar}>
        <Loading>Finding your tracks…</Loading>
      </Page>
    );
  }
  if (lookup.kind === "unreachable") {
    return (
      <Page bar={bar} className="flex flex-col items-start gap-4">
        <Alert variant="destructive">
          <AlertDescription>{UNREACHABLE}</AlertDescription>
        </Alert>
        <Button
          variant="outline"
          onPress={() => {
            setLookup(null);
            setAsked((n) => n + 1);
          }}
        >
          Try again
        </Button>
      </Page>
    );
  }
  if (lookup.kind === "refused") {
    return (
      <Page bar={bar}>
        <Alert>
          <AlertDescription>{lookup.message}</AlertDescription>
        </Alert>
      </Page>
    );
  }

  const { page } = lookup;
  const { comp, task } = page;
  // Once there is nothing left to choose, what the page ends in. While there
  // is, its Restore buttons are the choice it asks for, and it has no foot.
  const scoreCard = {
    label: "See the score card",
    icon: ReceiptTextIcon,
    to: pilotPath(
      comp.comp_id,
      comp.name,
      task.task_id,
      task.name,
      page.comp_pilot_id,
      page.pilot_name
    ),
  };
  if (restored) {
    return (
      <Page bar={bar} foot={[scoreCard]}>
        <Restored page={page} track={restored} />
      </Page>
    );
  }

  async function restore(track: RestorePageWire["earlier"][number]) {
    const res = await action.run(
      () =>
        api.api.comp["restore-track"].$post({ json: { key, version_id: track.version_id } }),
      { key: track.version_id }
    );
    if (res) setRestored(track);
    else setAsked((n) => n + 1);
  }

  return (
    <Page bar={bar} foot={[page.closed && scoreCard]} className="flex flex-col gap-6">
      <p>
        {page.pilot_name}, {task.name} ({formatTaskDate(task.task_date)}), {comp.name}.
        {page.closed ? null : " If the wrong track is on file, restore the right one."}
      </p>

      {page.closed ? (
        <Alert>
          <AlertTitle>{page.closed.error}</AlertTitle>
          <AlertDescription>
            <p>Only an organiser can restore a track now.</p>
            <RefusalHelp failure={submitErrorFrom(page.closed)} />
          </AlertDescription>
        </Alert>
      ) : null}

      <ActionErrorBanner action={action} />

      <Track heading="On file now" track={page.on_file} timezone={comp.timezone} />

      {page.earlier.map((track) => {
        const submitted = instant(track.uploaded_at, comp.timezone);
        return (
          <Track
            key={track.version_id}
            heading="Earlier track"
            track={track}
            timezone={comp.timezone}
            note={`Replaced ${instant(track.replaced_at, comp.timezone)}. Kept until ${formatDate(track.kept_until, comp.timezone ?? undefined)}.`}
          >
            {page.closed ? null : (
              <Button
                className="self-start"
                onPress={() => void restore(track)}
                isPending={action.pendingKey === track.version_id}
                pendingLabel="Restoring"
                isDisabled={action.pending && action.pendingKey !== track.version_id}
                aria-label={`Restore this track, submitted ${submitted}`}
              >
                Restore this track
              </Button>
            )}
          </Track>
        );
      })}
    </Page>
  );
}

const instant = (iso: string, timezone: string | null) =>
  formatInstant(new Date(iso), timezone ?? undefined);

/** One track: who filed it and when, and the flight in it. */
function Track({
  heading,
  track,
  timezone,
  note,
  children,
}: {
  heading: string;
  track: RestoreTrackWire;
  timezone: string | null;
  note?: string;
  children?: React.ReactNode;
}) {
  const flight = track.flight_summary;
  return (
    <Card className="gap-3">
      <div>
        <h2 className="text-base font-semibold">{heading}</h2>
        <p className="text-sm text-muted-foreground">
          {submittedBy(track.uploaded_by_name)}, {instant(track.uploaded_at, timezone)}.
          {note ? ` ${note}` : ""}
        </p>
      </div>
      {flight && flight.fix_count > 0 ? (
        <FlightFacts summary={flight} timezone={timezone} />
      ) : (
        <p className="text-sm">
          {track.flight_read
            ? "We could not read a flight in this file."
            : "There are too many earlier tracks to show the flight in each one."}
        </p>
      )}
      {children}
    </Card>
  );
}

/** The receipt. It takes the page's place: the choice has been made. */
function Restored({ page, track }: { page: RestorePageWire; track: RestoreTrackWire }) {
  const { comp, task } = page;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="flex scroll-mt-20 flex-col items-start gap-4 outline-none"
    >
      <Alert>
        <AlertTitle>Track restored for {page.pilot_name}</AlertTitle>
        <AlertDescription>
          <p>
            {task.name}, {comp.name}. The scores are being worked out again. Anyone who replaces
            this track now has to sign in.
          </p>
        </AlertDescription>
      </Alert>
      <Track heading="On file now" track={track} timezone={comp.timezone} />
    </div>
  );
}

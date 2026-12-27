/**
 * Activity (audit log) section — React port of setupActivitySection().
 * Uses plain fetch (not the Hono RPC client) to keep the response shape
 * simple, with filter tabs (RAC kit) and cursor-based load-more.
 */
import { useEffect, useState } from "react";
import { Button } from "@/react/rac/button";
import { ActionErrorBanner, useAction } from "@/react/rac/form";
import { Tabs, TabList, Tab, TabPanel } from "@/react/rac/tabs";
import {
  ACTIVITY_FILTERS as FILTERS,
  activityQuery,
  type ActivityFilter,
} from "./audit";
import {
  fetchWithRetry,
  type AuditEntry,
  type AuditResponse,
} from "./types";
import { relativeTime } from "../lib/format";

// RAC tab keys can't be "" (falsy keys confuse selection) — the All filter
// rides on a sentinel key that maps back to the empty subject_type filter.
const ALL_KEY = "all";

/** The collapsed digest's length. It asks for no more than it shows; the
 * rest of the page follows from its cursor when the reader expands it. */
const DIGEST_SIZE = 3;

/** The words for a log that did not load, on the page and beside Load more. */
const NOT_LOADED = "Could not load activity";

/**
 * One page of the log, through fetchWithRetry: a blip is asked again, and a
 * 4xx is an answer. The response as it came, for the caller to read.
 */
function fetchAuditPage(
  compId: string,
  filter: ActivityFilter,
  before: number | null,
  limit?: number
): Promise<Response> {
  const params = new URLSearchParams(activityQuery(filter, before, limit));
  return fetchWithRetry(() =>
    fetch(`/api/comp/${encodeURIComponent(compId)}/audit?${params}`, {
      credentials: "include",
    })
  );
}

export function ActivitySection({
  compId,
  collapsible = false,
}: {
  compId: string;
  /**
   * Start as a 3-entry digest with a "Show all activity" control (the comp
   * hub) instead of the full filter-tabs UI. The audit log is the
   * transparency record, so it stays on the page — it just doesn't open at
   * full length between a newcomer and the content below it.
   */
  collapsible?: boolean;
}) {
  const [filter, setFilter] = useState<ActivityFilter>("");
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [expanded, setExpanded] = useState(!collapsible);
  // Load more: one press at a time, and a page that did not come says so
  // beside the button.
  const more = useAction();

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    (async () => {
      // A log that did not load says so. It used to say nothing when the
      // request failed outright: no entries, no "No activity yet", no error.
      let data: AuditResponse | null = null;
      try {
        // Collapsed, only the digest is fetched. The filter tabs exist only
        // once expanded, so a filter change always fetches a full page.
        const res = await fetchAuditPage(
          compId,
          filter,
          null,
          expanded ? undefined : DIGEST_SIZE
        );
        if (res.ok) data = (await res.json()) as AuditResponse;
      } catch {
        // Every retry dropped: shown as the error below.
      }
      if (cancelled) return;
      if (data === null) {
        setError(true);
        setEntries([]);
        setHasMore(false);
      } else {
        setError(false);
        setEntries(data.entries);
        setNextBefore(data.next_before);
        setHasMore(data.has_more);
      }
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
    // `expanded` is read, not watched: expanding continues from the digest's
    // cursor (expand() below) rather than fetching it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compId, filter]);

  function expand() {
    setExpanded(true);
    if (hasMore) void loadMore();
  }

  async function loadMore() {
    const res = await more.run(() => fetchAuditPage(compId, filter, nextBefore), {
      fallback: NOT_LOADED,
    });
    if (!res) return;
    const data = (await res.json()) as AuditResponse;
    setEntries((prev) => [...prev, ...data.entries]);
    setNextBefore(data.next_before);
    setHasMore(data.has_more);
  }

  const selectedKey = filter === "" ? ALL_KEY : filter;

  // Collapsed digest: the 3 most recent entries + the control to expand into
  // the full filterable log.
  if (!expanded) {
    const digest = entries.slice(0, DIGEST_SIZE);
    return (
      <section>
        <h2 className="text-lg font-bold">Activity</h2>
        {error ? (
          <p className="mt-2 text-muted-foreground">{NOT_LOADED}</p>
        ) : loaded && entries.length === 0 ? (
          <p className="mt-2 text-muted-foreground">No activity yet</p>
        ) : (
          <ul className="mt-2 space-y-1">
            {digest.map((entry) => (
              // A description can end in a URL (an imported comp's source),
              // which has nowhere to wrap: it breaks anywhere rather than
              // push the page sideways on a phone (WCAG 1.4.10).
              <li key={entry.audit_id} className="wrap-anywhere">
                <span className="text-muted-foreground">
                  {relativeTime(Date.parse(entry.timestamp), { dateAfterDays: 30 })}
                </span>{" "}
                <strong>{entry.actor_name}</strong> <span>{entry.description}</span>
              </li>
            ))}
          </ul>
        )}
        {/* Always offered once loaded (not only when truncated): the full
            view also carries the filter tabs. */}
        {!error && loaded ? (
          <Button
            variant="outline"
            size="sm"
            className="mt-2"
            onPress={expand}
          >
            Show all activity
          </Button>
        ) : null}
      </section>
    );
  }

  return (
    <section>
      <h2 className="text-lg font-bold">Activity</h2>
      <Tabs
        className="mt-2"
        selectedKey={selectedKey}
        onSelectionChange={(key) => setFilter(key === ALL_KEY ? "" : (String(key) as ActivityFilter))}
      >
        <TabList aria-label="Activity filter">
          {FILTERS.map((f) => (
            <Tab key={f.value} id={f.value === "" ? ALL_KEY : f.value}>
              {f.label}
            </Tab>
          ))}
        </TabList>
        {/* One shared panel: its id always matches the active tab. */}
        <TabPanel id={selectedKey}>
          {error ? (
            <p className="text-muted-foreground">{NOT_LOADED}</p>
          ) : loaded && entries.length === 0 ? (
            <p className="text-muted-foreground">No activity yet</p>
          ) : (
            <ul className="space-y-1">
              {entries.map((entry) => (
                <li key={entry.audit_id} className="wrap-anywhere">
                  <span className="text-muted-foreground">
                    {relativeTime(Date.parse(entry.timestamp), { dateAfterDays: 30 })}
                  </span>{" "}
                  <strong>{entry.actor_name}</strong> <span>{entry.description}</span>
                </li>
              ))}
            </ul>
          )}
          {hasMore ? (
            <Button
              variant="outline"
              size="sm"
              className="mt-2"
              onPress={() => void loadMore()}
            >
              Load more
            </Button>
          ) : null}
          <ActionErrorBanner action={more} className="mt-2" />
        </TabPanel>
      </Tabs>
    </section>
  );
}

/**
 * "Which of your competitions?" — the page that asks it: a signed-out reader
 * is offered the sign-in, a signed-in one the competitions they manage, most
 * recent first, with a search field when there is more than one. A row opens
 * what the page is for in that competition.
 *
 * Two pages ask: a map point's Add waypoint (pages/AddWaypointChooser.tsx)
 * and the organiser guide's links (pages/OrganiserPlacePage.tsx).
 */
import { useEffect, useState, type ReactNode } from "react";
import { useFilter } from "react-aria-components";
import { SearchField } from "@/react/rac/field";
import { Button } from "@/react/rac/button";
import { NavList, NavRow } from "@/react/rac/nav-list";
import { Page, PageBar, type Crumb } from "@/react/rac/page-bar";
import { Loading } from "@/react/rac/progress";
import { managedComps, type ManagedComp } from "../../analysis/map-add-waypoint";
import { formatTaskDate } from "../lib/format";
import { useDocumentTitle } from "../lib/use-document-title";
import { useGoToSignIn, useUser } from "../lib/user";

/**
 * The competitions the reader manages, most recent first. Undefined until
 * they are known, which for a signed-out reader is always. Null when the
 * question could not be asked, which is never the same as none.
 */
export function useManagedComps(): ManagedComp[] | null | undefined {
  const { user, loading } = useUser();
  const [comps, setComps] = useState<ManagedComp[] | null | undefined>(undefined);
  useEffect(() => {
    if (loading || !user) return;
    let live = true;
    void managedComps().then((list) => {
      if (live) setComps(list);
    });
    return () => {
      live = false;
    };
  }, [loading, user]);
  return comps;
}

/** "12 Jan 2026 – 18 Jan 2026", one date, or nothing for a comp with no tasks. */
function taskDates(c: ManagedComp): string | null {
  if (!c.first_task_date) return null;
  const first = formatTaskDate(c.first_task_date);
  if (!c.last_task_date || c.last_task_date === c.first_task_date) return first;
  return `${first} – ${formatTaskDate(c.last_task_date)}`;
}

export function ManagedCompsPage({
  title,
  fullTitle,
  trail,
  cancel,
  intro,
  comps,
  signIn,
  none,
  to,
}: {
  title: string;
  fullTitle?: string;
  /** The way out: the pages above this one, or Cancel for a step of a form. */
  trail?: Crumb[];
  cancel?: () => void;
  /** What choosing one does. */
  intro: ReactNode;
  /** From {@link useManagedComps}. */
  comps: ManagedComp[] | null | undefined;
  /** The button for a signed-out reader, and where signing in returns to. */
  signIn: { label: string; next: string };
  /** What a reader who manages no competition is told. */
  none: ReactNode;
  /** What a competition's row opens. */
  to: (comp: ManagedComp) => string;
}) {
  const { user, loading } = useUser();
  const goToSignIn = useGoToSignIn();
  const [query, setQuery] = useState("");
  const { contains } = useFilter({ sensitivity: "base" });
  useDocumentTitle(fullTitle ?? title);

  const words = query.trim().split(/\s+/).filter(Boolean);
  const shown = (comps ?? []).filter((c) => words.every((w) => contains(c.name, w)));
  const many = !!user && (comps?.length ?? 0) > 1;

  return (
    <Page
      bar={
        <PageBar
          title={title}
          fullTitle={fullTitle}
          trail={trail}
          cancel={cancel}
          below={
            many ? (
              <SearchField
                variant="floating"
                aria-label="Search competitions"
                placeholder="Search by competition name"
                value={query}
                onChange={setQuery}
              />
            ) : undefined
          }
        />
      }
    >
      <p className="text-sm text-muted-foreground">{intro}</p>
      {/* The scroll margin keeps a row reached by keyboard out from under the
          bar and the search field that sticks with it: WCAG 2.4.11. */}
      <div className="mt-6 [&_a]:scroll-mt-32">
        {loading ? (
          <Loading>Loading…</Loading>
        ) : !user ? (
          <Button type="button" variant="outline" onPress={() => goToSignIn(signIn.next)}>
            {signIn.label}
          </Button>
        ) : comps === undefined ? (
          <Loading>Loading your competitions…</Loading>
        ) : comps === null ? (
          <p className="text-muted-foreground">Could not load your competitions. Try again.</p>
        ) : comps.length === 0 ? (
          <p className="text-muted-foreground">{none}</p>
        ) : shown.length === 0 ? (
          <p role="status" className="text-muted-foreground">
            No competition matches.
          </p>
        ) : (
          <NavList label="Competitions you manage">
            {shown.map((c) => (
              <NavRow
                key={c.comp_id}
                to={to(c)}
                label={c.name}
                description={
                  [taskDates(c), c.test ? "Hidden" : null].filter(Boolean).join(" · ") ||
                  undefined
                }
              />
            ))}
          </NavList>
        )}
      </div>
    </Page>
  );
}

/**
 * The load every page of ONE COMPETITION does: the competition, the id this
 * viewer's links carry, the address bar settled on the page's canonical path
 * once the name is known, and whether the viewer sees the organisers' view.
 *
 * Twelve pages wrote this out by hand — a `useSeededResource` with the same
 * loader, the share-keyed id, a `useCanonicalPath` that must wait for the
 * competition to be the one the URL names now (#833), and `useAdminView`. It
 * is here once, as `useTaskPage` is for a task's pages: `path` is applied
 * only when the data is `current`, so no page can write the previous URL back
 * over the new one.
 *
 * The fetch goes through `useSeededResource`, so a dropped request is retried
 * rather than recorded as "no such competition" (issue #481). `seed` is the
 * SSR loader's competition for the server-rendered pages, null for the rest.
 */
import type { Dispatch, SetStateAction } from "react";
import { api } from "../../comp/api";
import type { CompDetailData } from "../comp/types";
import { compUrlId } from "./slug";
import { useCanonicalPath } from "./use-canonical-path";
import { useSeededResource } from "./use-seeded-resource";
import { useAdminView } from "./user";

export interface CompPage {
  comp: CompDetailData | null;
  /** The comp id this viewer's links carry: a hidden comp's share key rides along. */
  urlId: string;
  /** The id named nothing that resolves, or the URL named no id. */
  notFound: boolean;
  /** The competition was loaded for the id the page names now. */
  current: boolean;
  /** The organisers' view: the viewer's own role, or a super admin's preview of one. */
  isAdmin: boolean;
  /** Replace the competition after a change the page made itself. */
  setComp: Dispatch<SetStateAction<CompDetailData | null>>;
}

export function useCompPage({
  compId,
  seed = null,
  title,
  path,
  refresh,
}: {
  /** The comp id as the URL carries it. */
  compId: string;
  seed?: CompDetailData | null;
  /** Page title once the competition's name is known. */
  title?: (comp: CompDetailData) => string;
  /**
   * This page's canonical path, from the competition: the address bar is
   * settled on it once the data is the URL's own. Left out by a page whose
   * path needs more than the competition (a pilot's name), which settles its
   * own with `current`.
   */
  path?: (urlId: string, comp: CompDetailData) => string;
  /** Bumped by a save so the page re-reads what was stored. */
  refresh?: number;
}): CompPage {
  const { data: comp, notFound, current, setData } = useSeededResource<CompDetailData>({
    ids: [compId],
    seed,
    load: ([comp_id]) => api.api.comp[":comp_id"].$get({ param: { comp_id } }),
    title,
    refresh,
  });
  const urlId = compUrlId(comp, compId);
  useCanonicalPath(path && comp && current ? path(urlId, comp) : null);
  const isAdmin = useAdminView(!!comp?.is_admin);
  return { comp, urlId, notFound: notFound || !compId, current, isAdmin, setComp: setData };
}

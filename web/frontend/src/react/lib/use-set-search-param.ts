/**
 * Writes query parameters of the page's own URL in place: the parameters
 * named change, the rest stay, and the history entry is replaced, not added
 * to (a view of the page is not a place to go Back to).
 */
import { useLocation, useSearchParams } from "react-router-dom";

/** Changes to the query: a value sets the parameter, null removes it. */
export type ParamChanges = Record<string, string | null>;

/** `params` with `changes` made, as a new copy. */
export function withParams(params: URLSearchParams, changes: ParamChanges): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) next.delete(key);
    else next.set(key, value);
  }
  return next;
}

export function useSetSearchParam({
  preventScrollReset,
  keepState = false,
}: {
  /** Keep the scroll where it is. */
  preventScrollReset?: boolean;
  /** Carry the history entry's state over (a page's way back lives there). */
  keepState?: boolean;
} = {}): (changes: ParamChanges) => void {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  return (changes) =>
    setSearchParams(withParams(searchParams, changes), {
      replace: true,
      preventScrollReset,
      state: keepState ? location.state : undefined,
    });
}

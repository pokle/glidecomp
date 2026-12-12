/** Finding the replay page's elements. */
import { byId } from '../analysis/page-bar';

/**
 * An element replay.html always has. A missing one is a broken page, so this
 * says which id at once rather than leaving a null to fail somewhere later.
 * A lookup that may find nothing uses page-bar.ts's nullable byId().
 */
export const $ = <T = HTMLElement>(id: string): T => {
  const found = byId<T>(id);
  if (!found) throw new Error(`replay.html has no #${id}`);
  return found;
};

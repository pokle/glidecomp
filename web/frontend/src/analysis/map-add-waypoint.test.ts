// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addWaypointLinks,
  addWaypointSearch,
  createAddWaypointLinks,
  forgetManagedComps,
  managedComps,
  type ManagedComp,
} from './map-add-waypoint';
import { openedFromMap, readNewWaypointSeed } from '../react/comp/AddWaypointForm';

const corryong: ManagedComp = { comp_id: 'vzuq', name: 'Corryong Cup', test: false };
const draft: ManagedComp = { comp_id: 'abcd', name: 'Club Draft', test: true, share_key: '7hq2m9xk4rwd' };
const LAT = -36.181;
const LON = 147.969;
const DETAILS = { elevation: 712, placeName: 'Mt Elliot' };

function query(href: string): URLSearchParams {
  return new URLSearchParams(href.slice(href.indexOf('?')));
}

describe('addWaypointLinks', () => {
  it('offers nothing to a reader who manages no competition', () => {
    expect(addWaypointLinks(LAT, LON, DETAILS, { compId: 'vzuq' }, [])).toEqual([]);
  });

  it("goes straight to the map's own competition when the reader manages it", () => {
    const links = addWaypointLinks(LAT, LON, DETAILS, { compId: 'vzuq' }, [corryong]);
    expect(links).toHaveLength(1);
    expect(links[0].label).toBe('Add waypoint to Corryong Cup');
    expect(links[0].href.startsWith('/comp/corryong-cup-vzuq/waypoints/new?')).toBe(true);
    expect(query(links[0].href).get('from')).toBe('map');
  });

  it('matches the comp by its id, whatever share key the URL carries', () => {
    const links = addWaypointLinks(LAT, LON, undefined, { compId: 'abcd_7hq2m9xk4rwd' }, [draft]);
    expect(links[0].label).toBe('Add waypoint to Club Draft');
    // A hidden comp's link carries its key, so it opens for its admin.
    expect(links[0].href).toContain('club-draft-abcd_7hq2m9xk4rwd/waypoints/new');
  });

  it('offers another competition too when the reader manages more than one', () => {
    const links = addWaypointLinks(LAT, LON, DETAILS, { compId: 'vzuq' }, [corryong, draft]);
    expect(links.map((l) => l.label)).toEqual([
      'Add waypoint to Corryong Cup',
      'Add to another competition',
    ]);
    expect(links[1].href.startsWith('/add-waypoint?')).toBe(true);
  });

  it('inside the waypoints editor, Add comes back the way it went', () => {
    const [link] = addWaypointLinks(LAT, LON, DETAILS, { compId: 'vzuq', inEditor: true }, [corryong]);
    expect(query(link.href).get('from')).toBeNull();
  });

  it("names the one competition a reader manages, on a map that isn't in it", () => {
    const links = addWaypointLinks(LAT, LON, DETAILS, {}, [corryong]);
    expect(links).toEqual([
      expect.objectContaining({ label: 'Add waypoint to Corryong Cup' }),
    ]);
  });

  it('opens the chooser for a reader who manages several, on any other map', () => {
    const links = addWaypointLinks(LAT, LON, DETAILS, { compId: 'zzzz' }, [corryong, draft]);
    expect(links.map((l) => l.label)).toEqual(['Add waypoint to a competition']);
    const q = query(links[0].href);
    expect(q.get('at')).toBe('-36.181000, 147.969000');
    expect(JSON.parse(q.get('pick')!)).toEqual(DETAILS);
  });
});

describe('the Add waypoint page reads the link back', () => {
  it('gets the point and what the map said about it', () => {
    const seed = readNewWaypointSeed(new URLSearchParams(addWaypointSearch(LAT, LON, DETAILS, true)));
    expect(seed.coords).toBe('-36.181000, 147.969000');
    expect(seed.details).toEqual(DETAILS);
  });

  it('knows a link from a map outside the editor', () => {
    expect(openedFromMap(new URLSearchParams(addWaypointSearch(LAT, LON, DETAILS, true)))).toBe(true);
    expect(openedFromMap(new URLSearchParams(addWaypointSearch(LAT, LON, DETAILS)))).toBe(false);
  });
});

describe('managedComps', () => {
  afterEach(() => {
    forgetManagedComps();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('keeps only the comps the caller administers, and asks once', async () => {
    const fetchMock = vi.fn(async (_url: string) =>
      new Response(JSON.stringify({ comps: [{ ...corryong, is_admin: true }, { ...draft, is_admin: false }] })),
    );
    vi.stubGlobal('fetch', fetchMock);
    expect(await managedComps()).toEqual([{ ...corryong, is_admin: true }]);
    await managedComps();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/comp?admin=1');
  });

  it('a failure to ask is not "you manage nothing": it is not kept', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (_url: string) => new Response('', { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    const first = managedComps();
    await vi.runAllTimersAsync();
    expect(await first).toBeNull();
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ comps: [{ ...corryong, is_admin: true }] })));
    expect(await managedComps()).toHaveLength(1);
  });
});

describe('createAddWaypointLinks', () => {
  it('stays empty and hidden for a reader with nothing to add to', async () => {
    const box = createAddWaypointLinks(LAT, LON, DETAILS, {}, Promise.resolve([]));
    await Promise.resolve();
    await Promise.resolve();
    expect(box.hidden).toBe(true);
    expect(box.children).toHaveLength(0);
  });

  it('follows a link with the router, inside the app', async () => {
    const navigate = vi.fn();
    const filled = vi.fn();
    const box = createAddWaypointLinks(LAT, LON, DETAILS, { navigate }, Promise.resolve([corryong]), filled);
    await vi.waitFor(() => expect(filled).toHaveBeenCalled());
    const a = box.querySelector('a')!;
    expect(box.hidden).toBe(false);
    expect(a.textContent).toBe('Add waypoint to Corryong Cup');
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    expect(navigate).toHaveBeenCalledWith(a.getAttribute('href'));
  });
});

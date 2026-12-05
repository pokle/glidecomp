// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

import { describe, expect, it } from 'vitest';
import type { TaskScoreResult } from '@glidecomp/engine';
import {
  bestPublishedDistance,
  fieldScoreMode,
  localStandings,
  pairPublishedField,
  publishedEntryFor,
  publishedStandings,
  tracksInStandingOrder,
  unrankedStandings,
  type FieldTrack,
} from './field-scores';

const track = (compPilotId: string | null, pilotName: string): FieldTrack => ({
  key: `${compPilotId ?? pilotName}.igc`,
  compPilotId,
  pilotName,
});

const entry = (comp_pilot_id: string, pilot_name: string, rank: number, total_score: number, extra = {}) => ({
  comp_pilot_id,
  pilot_name,
  rank,
  total_score,
  flown_distance: total_score * 100,
  made_goal: false,
  ...extra,
});

/** A two-class GAP score body, in the shape the endpoint serves. */
const GAP = {
  scoring_format: 'gap',
  class_scores: [
    {
      pilot_class: 'open',
      pilots: [entry('aaaa', 'Ana', 1, 950), entry('bbbb', 'Sam Smith', 2, 800), entry('mmmm', 'Manual Mo', 3, 400)],
    },
    {
      pilot_class: 'sport',
      pilots: [entry('cccc', 'Sam Smith', 1, 700), entry('dddd', 'Dee', 2, 100)],
    },
  ],
};

const OPEN_DISTANCE = {
  scoring_format: 'open_distance',
  class_scores: [
    {
      pilot_class: 'open',
      pilots: [
        entry('zdpe', 'Zed', 1, 108185, { furthest_point: { latitude: -36, longitude: 147 } }),
        entry('szxg', 'Sax', 2, 0, { furthest_point: null }),
      ],
    },
  ],
};

describe('pairPublishedField', () => {
  it('pairs a result to its track by the pilot id, never by name', () => {
    // Two pilots are both "Sam Smith". Each gets their own result.
    const tracks = [track('cccc', 'Sam Smith'), track('bbbb', 'Sam Smith'), track('aaaa', 'Ana')];
    const field = pairPublishedField(GAP, tracks)!;
    expect(field.format).toBe('gap');
    expect(field.classes[0].rows.map((r) => [r.entry.comp_pilot_id, r.trackKey])).toEqual([
      ['aaaa', 'aaaa.igc'],
      ['bbbb', 'bbbb.igc'],
      ['mmmm', null],
    ]);
    expect(field.classes[1].rows[0]).toMatchObject({ trackKey: 'cccc.igc' });
    expect(publishedEntryFor(field, 'bbbb.igc')?.total_score).toBe(800);
    expect(publishedEntryFor(field, 'cccc.igc')?.total_score).toBe(700);
  });

  it('does not pair a renamed pilot by their old name, and does pair them by id', () => {
    const field = pairPublishedField(GAP, [track('aaaa', 'Ana Married-Name')])!;
    expect(field.classes[0].rows[0].trackKey).toBe('aaaa.igc');
    expect(field.unranked).toEqual([]);
  });

  it('keeps a pilot scored without a track here, such as a manual flight', () => {
    const field = pairPublishedField(GAP, [track('aaaa', 'Ana')])!;
    const manual = field.classes[0].rows.find((r) => r.entry.comp_pilot_id === 'mmmm')!;
    expect(manual.trackKey).toBeNull();
    expect(manual.entry.rank).toBe(3);
  });

  it('leaves a track with no published result unranked', () => {
    const tracks = [track('aaaa', 'Ana'), track('xxxx', 'Newcomer'), track(null, 'Dee')];
    const field = pairPublishedField(GAP, tracks)!;
    // "Dee" is in the scores under an id this track does not carry: a name
    // is not enough to give the track her result.
    expect(field.unranked.map((t) => t.pilotName)).toEqual(['Newcomer', 'Dee']);
  });

  it('leaves out an entry with no id, rank or total, and its track is unranked', () => {
    const body = {
      scoring_format: 'gap',
      class_scores: [
        {
          pilot_class: 'open',
          pilots: [
            { comp_pilot_id: 'aaaa', pilot_name: 'Ana', rank: 1 },
            { pilot_name: 'Nobody', rank: 2, total_score: 5 },
            entry('bbbb', 'Bo', 2, 500),
          ],
        },
      ],
    };
    const field = pairPublishedField(body, [track('aaaa', 'Ana'), track('bbbb', 'Bo')])!;
    expect(field.classes[0].rows.map((r) => r.entry.comp_pilot_id)).toEqual(['bbbb']);
    expect(field.unranked.map((t) => t.key)).toEqual(['aaaa.igc']);
  });

  it('reads an open-distance body as open distance', () => {
    const field = pairPublishedField(OPEN_DISTANCE, [track('zdpe', 'Zed')])!;
    expect(field.format).toBe('open_distance');
    expect(bestPublishedDistance(field)).toBe(108185);
  });

  it('is null for a body that is not a score body', () => {
    expect(pairPublishedField(null, [])).toBeNull();
    expect(pairPublishedField({ error: 'Not found' }, [])).toBeNull();
    expect(pairPublishedField('scores', [])).toBeNull();
  });
});

describe('fieldScoreMode', () => {
  it('shows the published scores of a competition task', () => {
    expect(fieldScoreMode({ compTask: true, fetched: 'ok', readable: true })).toBe('published');
  });

  it('never covers a failed fetch with a local score', () => {
    expect(fieldScoreMode({ compTask: true, fetched: 'failed', readable: false })).toBe('unavailable');
  });

  it('treats a body it could not read as unavailable, not as a local score', () => {
    expect(fieldScoreMode({ compTask: true, fetched: 'ok', readable: false })).toBe('unavailable');
  });

  it('says a task has no scores when the server said so', () => {
    expect(fieldScoreMode({ compTask: true, fetched: 'none', readable: false })).toBe('none');
  });

  it('scores a sample or the reader\'s own files here: they have no published scores', () => {
    expect(fieldScoreMode({ compTask: false, fetched: 'none', readable: false })).toBe('local');
  });
});

describe('publishedStandings', () => {
  it('orders by rank, then the better total across classes, with unranked tracks last', () => {
    const tracks = [
      track('xxxx', 'Newcomer'),
      track('dddd', 'Dee'),
      track('cccc', 'Sam Smith'),
      track('aaaa', 'Ana'),
      track('bbbb', 'Sam Smith'),
    ];
    const standings = publishedStandings(pairPublishedField(GAP, tracks)!);
    expect(standings.map((s) => [s.trackKey, s.rank])).toEqual([
      ['aaaa.igc', 1], // open rank 1, 950
      ['cccc.igc', 1], // sport rank 1, 700
      ['bbbb.igc', 2], // open rank 2, 800
      ['dddd.igc', 2], // sport rank 2, 100
      ['xxxx.igc', null],
    ]);
  });

  it('gives no standing to a published pilot with no track', () => {
    const standings = publishedStandings(pairPublishedField(GAP, [track('aaaa', 'Ana')])!);
    expect(standings).toEqual([{ trackKey: 'aaaa.igc', pilotName: 'Ana', rank: 1 }]);
  });
});

describe('localStandings and unrankedStandings', () => {
  it('reads a browser score by its track file, in the scorer\'s order', () => {
    const sss = new Date('2026-01-10T03:00:00Z');
    const result = {
      pilotScores: [
        { pilotName: 'Ana', trackFile: 'a.igc', rank: 1, turnpointResult: { sssReaching: { time: sss } } },
        { pilotName: 'Bo', trackFile: 'b.igc', rank: 2, turnpointResult: { sssReaching: null } },
      ],
    } as unknown as TaskScoreResult;
    expect(localStandings(result)).toEqual([
      { trackKey: 'a.igc', pilotName: 'Ana', rank: 1, sssTime: sss.getTime() },
      { trackKey: 'b.igc', pilotName: 'Bo', rank: 2, sssTime: null },
    ]);
  });

  it('ranks nobody when there are no scores to hand', () => {
    expect(unrankedStandings([track('aaaa', 'Ana')])).toEqual([
      { trackKey: 'aaaa.igc', pilotName: 'Ana', rank: null },
    ]);
  });
});

describe('tracksInStandingOrder', () => {
  const tracks = [{ filename: 'c.igc' }, { filename: 'a.igc' }, { filename: 'new.igc' }, { filename: 'b.igc' }];
  const standings = [
    { trackKey: 'a.igc', pilotName: 'A', rank: 1 },
    { trackKey: 'b.igc', pilotName: 'B', rank: 2 },
    { trackKey: 'c.igc', pilotName: 'C', rank: 3 },
  ];

  it('puts the tracks in standing order, with an unnamed track last', () => {
    expect(tracksInStandingOrder(tracks, standings).map((t) => t.filename)).toEqual([
      'a.igc',
      'b.igc',
      'c.igc',
      'new.igc',
    ]);
  });

  it('keeps only the tracks the reader ticked', () => {
    const shown = new Set(['c.igc', 'a.igc']);
    expect(tracksInStandingOrder(tracks, standings, shown).map((t) => t.filename)).toEqual(['a.igc', 'c.igc']);
  });
});

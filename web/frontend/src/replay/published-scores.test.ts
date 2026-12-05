// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

import { describe, expect, it } from 'vitest';
import type { TrackPilotMeta } from '@glidecomp/engine';
import {
  applyPublishedScores,
  fetchPublishedScores,
  legendOrder,
  readPublishedScores,
  resultLabel,
} from './published-scores';

const pilot = (id: string, name: string, extra: Partial<TrackPilotMeta> = {}): TrackPilotMeta => ({
  id,
  name,
  colorIdx: 0,
  vertexOffset: 0,
  vertexCount: 0,
  ...extra,
});

/** An open-distance score body, in the shape the endpoint serves. */
const OPEN_DISTANCE = {
  scoring_format: 'open_distance',
  class_scores: [
    {
      pilot_class: 'open',
      pilots: [
        { comp_pilot_id: 'zdpe', rank: 1, total_score: 108185 },
        { comp_pilot_id: 'szxg', rank: 2, total_score: 90321 },
        { comp_pilot_id: 'hklq', rank: 3, total_score: 3437 },
      ],
    },
  ],
};

const km = (m: number): string => `${(m / 1000).toFixed(1)} km`;

describe('readPublishedScores', () => {
  it('reads each pilot under the id the score endpoint gives', () => {
    const scores = readPublishedScores(OPEN_DISTANCE)!;
    expect(scores.format).toBe('open_distance');
    expect(scores.byPilot.get('zdpe')).toEqual({ rank: 1, score: 108185 });
    expect(scores.byPilot.size).toBe(3);
  });

  it('reads every class of a task', () => {
    const scores = readPublishedScores({
      scoring_format: 'gap',
      class_scores: [
        { pilots: [{ comp_pilot_id: 'a', rank: 1, total_score: 900 }] },
        { pilots: [{ comp_pilot_id: 'b', rank: 1, total_score: 700 }] },
      ],
    })!;
    expect(scores.format).toBe('gap');
    expect([...scores.byPilot.keys()]).toEqual(['a', 'b']);
  });

  it('leaves out an entry with a missing field', () => {
    const scores = readPublishedScores({
      scoring_format: 'gap',
      class_scores: [{ pilots: [{ comp_pilot_id: 'a', rank: 1 }, null] }],
    })!;
    expect(scores.byPilot.size).toBe(0);
  });

  it('answers null for a body that is not a score body', () => {
    expect(readPublishedScores(null)).toBeNull();
    expect(readPublishedScores({ error: 'Not found' })).toBeNull();
  });
});

describe('applyPublishedScores', () => {
  it('gives each pilot the published rank, not the one the bundle carried', () => {
    // The regression: the bundle ranked an open-distance field with a GAP
    // run, so every pilot carried rank 1 and a score of 0.
    const pilots = [
      pilot('hklq', 'James', { rank: 1, score: 0 }),
      pilot('zdpe', 'Vic Hare', { rank: 1, score: 0 }),
      pilot('szxg', 'Michael Free', { rank: 1, score: 0 }),
    ];
    applyPublishedScores(pilots, readPublishedScores(OPEN_DISTANCE));
    expect(pilots.map((p) => p.rank)).toEqual([3, 1, 2]);
    expect(pilots.map((p) => p.score)).toEqual([3437, 108185, 90321]);
  });

  it('removes the rank of a pilot the scores do not name', () => {
    const pilots = [pilot('nobody', 'Unscored', { rank: 1, score: 0 })];
    applyPublishedScores(pilots, readPublishedScores(OPEN_DISTANCE));
    expect(pilots[0].rank).toBeUndefined();
    expect(pilots[0].score).toBeUndefined();
  });

  it('removes every rank when there are no published scores', () => {
    const pilots = [pilot('zdpe', 'Vic Hare', { rank: 1, score: 0 })];
    applyPublishedScores(pilots, null);
    expect(pilots[0].rank).toBeUndefined();
  });
});

describe('legendOrder', () => {
  it('orders by rank, with unranked pilots last by name', () => {
    const pilots = [
      pilot('u2', 'Zed'),
      pilot('b', 'Second', { rank: 2, score: 500 }),
      pilot('u1', 'Alf'),
      pilot('a', 'First', { rank: 1, score: 900 }),
    ];
    expect(legendOrder(pilots).map((i) => pilots[i].name)).toEqual([
      'First',
      'Second',
      'Alf',
      'Zed',
    ]);
  });

  it('puts the better score first when two classes share a rank', () => {
    const pilots = [
      pilot('s', 'Sport winner', { rank: 1, score: 700 }),
      pilot('o', 'Open winner', { rank: 1, score: 950 }),
    ];
    expect(legendOrder(pilots).map((i) => pilots[i].name)).toEqual([
      'Open winner',
      'Sport winner',
    ]);
  });
});

describe('resultLabel', () => {
  it('reads an open-distance score as a distance', () => {
    expect(resultLabel(108185, 'open_distance', km, false)).toBe('108.2 km');
    expect(resultLabel(108185, 'open_distance', km, true)).toBe('108.2 km');
  });

  it('reads a GAP score as whole points', () => {
    expect(resultLabel(912.6, 'gap', km, false)).toBe('913');
    expect(resultLabel(912.6, 'gap', km, true)).toBe('913 pts');
  });

  it('is empty for a pilot with no published result', () => {
    expect(resultLabel(undefined, 'gap', km, true)).toBe('');
  });
});

describe('fetchPublishedScores', () => {
  const json = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status });

  it('asks the score endpoint, with the share key the comp id carries', async () => {
    const urls: string[] = [];
    const scores = await fetchPublishedScores('kxue_7hq2m9xk4rwd', 'kvme', async (url) => {
      urls.push(String(url));
      return json(200, OPEN_DISTANCE);
    });
    expect(urls).toEqual(['/api/comp/kxue_7hq2m9xk4rwd/task/kvme/score']);
    expect(scores?.byPilot.size).toBe(3);
  });

  it('asks again after a 5xx and after a dropped request', async () => {
    let calls = 0;
    const scores = await fetchPublishedScores(
      'kxue',
      'kvme',
      async () => {
        calls++;
        if (calls === 1) return json(503, {});
        if (calls === 2) throw new TypeError('Failed to fetch');
        return json(200, OPEN_DISTANCE);
      },
      0,
    );
    expect(calls).toBe(3);
    expect(scores?.format).toBe('open_distance');
  });

  it('takes a 4xx as the answer and does not ask again', async () => {
    let calls = 0;
    const scores = await fetchPublishedScores(
      'kxue',
      'kvme',
      async () => {
        calls++;
        return json(404, { error: 'Not found' });
      },
      0,
    );
    expect(calls).toBe(1);
    expect(scores).toBeNull();
  });
});

// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

import { describe, expect, it } from 'vitest';
import { fetchScoreBody } from './published-scores';

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status });

describe('fetchScoreBody', () => {
  it('asks the score endpoint, with the share key the comp id carries', async () => {
    const urls: string[] = [];
    const answer = await fetchScoreBody('kxue_7hq2m9xk4rwd', 'kvme', async (url) => {
      urls.push(String(url));
      return json(200, { class_scores: [] });
    });
    expect(urls).toEqual(['/api/comp/kxue_7hq2m9xk4rwd/task/kvme/score']);
    expect(answer).toEqual({ status: 'ok', body: { class_scores: [] } });
  });

  it('asks again after a 5xx and after a dropped request', async () => {
    let calls = 0;
    const answer = await fetchScoreBody(
      'kxue',
      'kvme',
      async () => {
        calls++;
        if (calls === 1) return json(503, {});
        if (calls === 2) throw new TypeError('Failed to fetch');
        return json(200, { class_scores: [] });
      },
      0,
    );
    expect(calls).toBe(3);
    expect(answer.status).toBe('ok');
  });

  it('takes a 4xx as an answer: no scores, and no second ask', async () => {
    for (const status of [404, 422]) {
      let calls = 0;
      const answer = await fetchScoreBody(
        'kxue',
        'kvme',
        async () => {
          calls++;
          return json(status, { error: 'Not found' });
        },
        0,
      );
      expect(calls).toBe(1);
      expect(answer).toEqual({ status: 'none' });
    }
  });

  it('says it failed when every try does, and never calls that "no scores"', async () => {
    let calls = 0;
    const answer = await fetchScoreBody(
      'kxue',
      'kvme',
      async () => {
        calls++;
        return json(500, {});
      },
      0,
    );
    expect(calls).toBe(3);
    expect(answer).toEqual({ status: 'failed' });
  });

  it('asks again when a 200 carries a body that is not JSON', async () => {
    let calls = 0;
    const answer = await fetchScoreBody(
      'kxue',
      'kvme',
      async () => {
        calls++;
        return calls === 1 ? new Response('<html>', { status: 200 }) : json(200, { ok: true });
      },
      0,
    );
    expect(calls).toBe(2);
    expect(answer).toEqual({ status: 'ok', body: { ok: true } });
  });
});

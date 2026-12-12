import { describe, expect, it } from 'vitest';
import { renderInto } from '../render-html';
import { formatHMS, gapSummaryBoxes, pts } from './panel-score-tables';

describe('formatHMS', () => {
  it('writes seconds as HH:MM:SS', () => {
    expect(formatHMS(0)).toBe('00:00:00');
    expect(formatHMS(3725.9)).toBe('01:02:05');
  });
});

describe('pts', () => {
  it('writes points to one place, and a dash where there are none', () => {
    expect(pts(812.345)).toBe('812.3');
    expect(pts(undefined)).toBe('—');
    expect(pts(Number.NaN)).toBe('—');
  });
});

describe('gapSummaryBoxes', () => {
  const summary = {
    params: null,
    validity: { launch: 1, distance: 0.9, time: 0.8, task: 0.72 },
    available: { distance: 500, time: 300, leading: 100, arrival: 0, total: 900 },
    weights: null,
    stats: null,
    fromTracklogs: true,
  };

  it('leaves out what a score stored before a field existed does not carry', () => {
    const box = document.createElement('div');
    renderInto(box, gapSummaryBoxes(summary));
    expect(box.textContent).toContain('Task: 72.0%');
    expect(box.textContent).toContain('Available Points (900)');
    expect(box.textContent).not.toContain('Scoring configuration');
    expect(box.textContent).not.toContain('Stats');
  });

  it('shows a stopped task its stopped factor', () => {
    const box = document.createElement('div');
    renderInto(box, gapSummaryBoxes({ ...summary, validity: { ...summary.validity, stopped: 0.5 } }));
    expect(box.textContent).toContain('Stopped: 50.0%');
  });
});

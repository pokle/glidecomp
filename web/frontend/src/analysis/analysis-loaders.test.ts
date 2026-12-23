// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

import { describe, expect, it } from 'vitest';
import { hasNoLoadParams, resolveQueryLoadPlan } from './analysis-loaders';

const SHA256 = 'a'.repeat(64);

describe('resolveQueryLoadPlan', () => {
  it('parses public-by-link username + sha256 track and lowercases task code', () => {
    expect(resolveQueryLoadPlan(`?u=pilot-1&track=${SHA256}&task=BUJE_1`)).toEqual({
      kind: 'public',
      username: 'pilot-1',
      taskCode: 'buje_1',
      trackId: SHA256,
    });
  });

  it('falls back to standard parsing when public username or ids do not match', () => {
    expect(resolveQueryLoadPlan('?u=x&track=sample.igc&task=buje')).toEqual({
      kind: 'standard',
      task: { kind: 'code', code: 'buje' },
      track: { kind: 'sample', filename: 'sample.igc' },
    });
  });

  it('prefers storedTask and storedTrack over task and track', () => {
    expect(resolveQueryLoadPlan('?storedTask=t1&task=t2&storedTrack=id1&track=s.igc')).toEqual({
      kind: 'standard',
      task: { kind: 'stored', code: 't1' },
      track: { kind: 'stored', id: 'id1' },
    });
  });

  it('rejects directory traversal and non-igc track filenames', () => {
    expect(resolveQueryLoadPlan('?track=../secret.igc')).toEqual({
      kind: 'standard',
      task: null,
      track: { kind: 'invalid', filename: '../secret.igc' },
    });
    expect(resolveQueryLoadPlan('?track=notes.txt')).toEqual({
      kind: 'standard',
      task: null,
      track: { kind: 'invalid', filename: 'notes.txt' },
    });
  });
});

describe('hasNoLoadParams', () => {
  it('returns true for an empty query string', () => {
    expect(hasNoLoadParams(new URLSearchParams(''))).toBe(true);
    expect(hasNoLoadParams(new URLSearchParams('?3d=1&speed=1'))).toBe(true);
  });

  it('returns false when any load param is present', () => {
    for (const q of [
      '?task=buje',
      '?track=sample.igc',
      '?storedTrack=1',
      '?storedTask=1',
      '?sampleComp=corryong-cup-2026-open-t1',
      '?compId=abc',
      '?shared=1',
    ]) {
      expect(hasNoLoadParams(new URLSearchParams(q)), q).toBe(false);
    }
  });
});

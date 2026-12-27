import { describe, expect, it } from 'vitest';
import { playbackKeyFor } from './playback-keys';

const press = (key: string, target: EventTarget = document.body, mods: Partial<KeyboardEvent> = {}) =>
  playbackKeyFor({ key, target, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...mods });

const el = (tag: string, type?: string): HTMLElement => {
  const e = document.createElement(tag);
  if (type) e.setAttribute('type', type);
  return e;
};

describe('playbackKeyFor', () => {
  it('maps the documented keys', () => {
    expect(press(' ')).toEqual({ kind: 'toggle' });
    expect(press('ArrowRight')).toEqual({ kind: 'seek', by: 30 });
    expect(press('ArrowLeft', document.body, { shiftKey: true })).toEqual({ kind: 'seek', by: -300 });
    expect(press('ArrowUp')).toEqual({ kind: 'speed', dir: 1 });
    expect(press('ArrowDown')).toEqual({ kind: 'speed', dir: -1 });
    expect(press('Home')).toEqual({ kind: 'start' });
    expect(press('End')).toEqual({ kind: 'end' });
    expect(press('x')).toBeNull();
  });

  it('leaves browser and system chords alone', () => {
    expect(press('ArrowLeft', document.body, { metaKey: true })).toBeNull();
    expect(press(' ', document.body, { ctrlKey: true })).toBeNull();
  });

  it('leaves a control its own keys, but Space on the scrubber plays', () => {
    expect(press('ArrowLeft', el('select'))).toBeNull();
    expect(press('ArrowLeft', el('input', 'range'))).toBeNull();
    expect(press(' ', el('input', 'range'))).toEqual({ kind: 'toggle' });
    expect(press(' ', el('button'))).toBeNull();
    expect(press('ArrowRight', el('button'))).toEqual({ kind: 'seek', by: 30 });
    expect(press(' ', el('summary'))).toBeNull();
  });
});

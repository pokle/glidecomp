import { describe, expect, it } from 'vitest';
import { GLIDE_HI, GLIDE_LO } from './flight-scene';
import { colourLegend, niceNumber, scaleBarFor } from './legend-scale';

describe('niceNumber', () => {
  it('rounds down to 1, 2 or 5 of a power of ten', () => {
    expect(niceNumber(9)).toBe(5);
    expect(niceNumber(450)).toBe(200);
    expect(niceNumber(1500)).toBe(1000);
  });
});

describe('scaleBarFor', () => {
  it('draws a round length near 90 px, in the reader\'s unit', () => {
    expect(scaleBarFor(10, 'km')).toEqual({ widthPx: 50, label: '500 m' });
    expect(scaleBarFor(50, 'km')).toEqual({ widthPx: 40, label: '2 km' });
    expect(scaleBarFor(1, 'mi')?.label).toBe('200 ft');
    expect(scaleBarFor(100, 'mi')?.label).toBe('5 mi');
    expect(scaleBarFor(100, 'nmi')?.label).toBe('2 NM');
  });

  it('draws nothing without a usable scale', () => {
    expect(scaleBarFor(0, 'km')).toBeNull();
    expect(scaleBarFor(Number.NaN, 'km')).toBeNull();
  });
});

describe('colourLegend', () => {
  const manifest = { origin: { lat0: 0, lon0: 0, alt0: 0 }, altMin: 0, altMax: 0 };

  it('needs none for pilot colours', () => {
    expect(colourLegend('pilot', manifest, false)).toBeNull();
  });

  it('marks the glide ramp at its geometric middle', () => {
    expect(colourLegend('glide', manifest, false)).toMatchObject({
      lo: `≤${GLIDE_LO}`,
      mid: String(Math.round(Math.sqrt(GLIDE_LO * GLIDE_HI))),
    });
  });

  it('greys the vario zero differently in the light theme', () => {
    expect(colourLegend('vario', manifest, true)!.background).not.toBe(colourLegend('vario', manifest, false)!.background);
  });
});

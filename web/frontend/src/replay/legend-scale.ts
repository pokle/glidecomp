/**
 * What the replay's colour legend and scale bar say: pure, so main.ts only
 * writes the result into the page, and the arithmetic has a test.
 */
import type { TrackManifest } from '@glidecomp/engine';
import type { UnitPreferences } from '../analysis/config';
import { formatAltitude, formatClimbRate, formatSpeed } from '../analysis/units-browser';
import { GLIDE_HI, GLIDE_LO, SPEED_MAX, SPEED_MIN, VARIO_MAX, type ColorMode } from './flight-scene';

// colour-scale gradients for the trail colour legend
const ALT_GRADIENT =
  'linear-gradient(to right, rgb(33,102,217), rgb(26,191,204), rgb(77,204,77), rgb(242,204,51), rgb(235,64,51))';
// vario "zero" is pale on dark, slate on light — mirrors uVarioZero in the trail shader
const VARIO_GRADIENT = 'linear-gradient(to right, rgb(51,115,242), rgb(217,217,224), rgb(242,64,51))';
const VARIO_GRADIENT_LIGHT = 'linear-gradient(to right, rgb(51,115,242), rgb(107,115,128), rgb(242,64,51))';
// mirrors glideRamp in the trail shader (red = poor glide → green = good)
const GLIDE_GRADIENT = 'linear-gradient(to right, rgb(219,61,51), rgb(242,204,51), rgb(41,173,97))';

export interface ColourLegend {
  background: string;
  lo: string;
  mid: string;
  hi: string;
}

/** The legend for a trail colour mode, in the reader's units; null for pilot colours, which need none. */
export function colourLegend(
  mode: ColorMode,
  manifest: Pick<TrackManifest, 'origin' | 'altMin' | 'altMax'>,
  light: boolean,
): ColourLegend | null {
  if (mode === 'pilot') return null;
  if (mode === 'altitude') {
    const alt0 = manifest.origin.alt0;
    return {
      background: ALT_GRADIENT,
      lo: formatAltitude(alt0 + manifest.altMin).withUnit,
      mid: '',
      hi: formatAltitude(alt0 + manifest.altMax).withUnit,
    };
  }
  if (mode === 'speed') {
    return {
      background: ALT_GRADIENT, // same sequential ramp as the shader
      lo: `≤${formatSpeed(SPEED_MIN).withUnit}`,
      mid: '',
      hi: `≥${formatSpeed(SPEED_MAX).withUnit}`,
    };
  }
  if (mode === 'glide') {
    return {
      background: GLIDE_GRADIENT,
      lo: `≤${GLIDE_LO}`,
      // log-scaled ramp: the midpoint is the geometric mean, not the average
      mid: String(Math.round(Math.sqrt(GLIDE_LO * GLIDE_HI))),
      hi: `≥${GLIDE_HI} · climb = grey`,
    };
  }
  return {
    background: light ? VARIO_GRADIENT_LIGHT : VARIO_GRADIENT,
    lo: formatClimbRate(-VARIO_MAX).withUnit,
    mid: '0',
    hi: formatClimbRate(VARIO_MAX).withUnit,
  };
}

/** Round n down to a "nice" 1/2/5×10^k value for the scale bar. */
export function niceNumber(n: number): number {
  const exp = Math.floor(Math.log10(n));
  const base = Math.pow(10, exp);
  const f = n / base;
  const nice = f >= 5 ? 5 : f >= 2 ? 2 : 1;
  return nice * base;
}

/**
 * The scale bar at `mpp` metres per pixel: about 90 px of a round length in
 * the reader's distance unit (feet under half a mile). Null when the map
 * gives no usable scale.
 */
export function scaleBarFor(
  mpp: number,
  unit: UnitPreferences['distance'],
): { widthPx: number; label: string } | null {
  if (!isFinite(mpp) || mpp <= 0) return null;
  const targetM = mpp * 90;
  let meters: number;
  let label: string;
  if (unit === 'mi') {
    const ft = targetM * 3.28084;
    if (ft < 2640) {
      const nice = niceNumber(ft);
      meters = nice / 3.28084;
      label = `${nice} ft`;
    } else {
      const nice = niceNumber(targetM / 1609.344);
      meters = nice * 1609.344;
      label = `${nice} mi`;
    }
  } else if (unit === 'nmi') {
    const nice = niceNumber(targetM / 1852);
    meters = nice * 1852;
    label = `${nice} NM`;
  } else {
    const nice = niceNumber(targetM);
    meters = nice;
    label = nice >= 1000 ? `${(nice / 1000).toFixed(nice % 1000 === 0 ? 0 : 1)} km` : `${nice} m`;
  }
  return { widthPx: meters / mpp, label };
}

/**
 * The callout's climb gauge: a static half dial from −VARIO_MAX to
 * +VARIO_MAX m/s (the vario colour ramp's range), its labels in the reader's
 * climb-rate unit, and a live needle showing near-instantaneous climb. The
 * needle is allowed to flicker: it is drawn over a phosphor trail of its last
 * ~3 s of positions, fading like traces on a radium dial, so the spread of
 * the flicker reads as a glowing variance band while the digits stay
 * averaged. The trail is a ring buffer redrawn from scratch each frame (no
 * destination-out decay, which leaves stuck ghost pixels at low alpha).
 */
import { config } from '../analysis/config';
import { formatClimbRate } from '../analysis/units-browser';
import { VARIO_MAX } from './flight-scene';
import { signedFigure } from './readout';

/**
 * The needle's angle for a climb rate (m/s), in canvas radians: π (left,
 * −VARIO_MAX) through 3π/2 (up, 0) to 2π (right, +VARIO_MAX). Beyond the
 * range it rests at the end.
 */
export function gaugeAngle(v: number): number {
  const c = Math.max(-VARIO_MAX, Math.min(VARIO_MAX, v));
  return Math.PI + ((c + VARIO_MAX) / (2 * VARIO_MAX)) * Math.PI;
}

export interface ClimbGauge {
  /** Repaint the static dial (climb-rate unit changed). */
  redrawScale(): void;
  /** Re-read the --rp-* tokens and repaint the dial (theme changed). */
  refreshTheme(): void;
  /** Wipe the trail (switching pilots). */
  reset(): void;
  /** Per-frame: record `v` (null = no reading) and repaint trail + needle. */
  tick(v: number | null): void;
}

export function createClimbGauge(scaleCanvas: HTMLCanvasElement, trailCanvas: HTMLCanvasElement): ClimbGauge {
  const W = 168;
  const H = 80;
  const CX = W / 2;
  const CY = H - 16; // needle pivot (climb readout sits below)
  const R = 46;
  const LABEL_PX = 11; // the guide's floor for painted labels (3.13)
  const HISTORY = 180; // ~3 s of needle positions at 60 fps
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const sctx = scaleCanvas.getContext('2d')!;
  const tctx = trailCanvas.getContext('2d')!;
  for (const ctx of [sctx, tctx]) {
    ctx.canvas.width = W * dpr;
    ctx.canvas.height = H * dpr;
    ctx.scale(dpr, dpr);
  }
  const angleOf = gaugeAngle;
  const ray = (ctx: CanvasRenderingContext2D, a: number, r0: number, r1: number): void => {
    ctx.beginPath();
    ctx.moveTo(CX + Math.cos(a) * r0, CY + Math.sin(a) * r0);
    ctx.lineTo(CX + Math.cos(a) * r1, CY + Math.sin(a) * r1);
    ctx.stroke();
  };

  // canvas colours come from the --rp-* theme tokens (re-read on theme change)
  const palette = { arc: '', tick: '', strong: '', label: '', pos: '', neg: '' };
  const readPalette = (): void => {
    const cs = getComputedStyle(document.documentElement);
    const v = (name: string, fallback: string): string => cs.getPropertyValue(name).trim() || fallback;
    palette.arc = v('--rp-dial-arc', 'rgba(148,163,184,0.35)');
    palette.tick = v('--rp-dial-tick', 'rgba(148,163,184,0.55)');
    palette.strong = v('--rp-dial-strong', 'rgba(226,232,240,0.9)');
    palette.label = v('--rp-dial-label', 'rgba(148,163,184,0.8)');
    palette.pos = v('--rp-climb-pos', '#a3e635');
    palette.neg = v('--rp-climb-neg', '#38bdf8');
  };
  readPalette();

  // static dial: arc, ticks each 1 m/s (major each 2), labels at −max/0/+max
  // in the user's climb-rate unit (the dial's physical range stays ±VARIO_MAX
  // m/s to match the vario colour ramp; only the labels convert).
  const dialLabel = (v: number): string => {
    const u = config.getUnits().climbRate;
    return signedFigure(formatClimbRate(v, { decimals: u === 'm/s' ? 0 : undefined }).formatted);
  };
  const drawScale = (): void => {
    sctx.clearRect(0, 0, W, H);
    sctx.strokeStyle = palette.arc;
    sctx.lineWidth = 1;
    sctx.beginPath();
    sctx.arc(CX, CY, R, Math.PI, 2 * Math.PI);
    sctx.stroke();
    sctx.textBaseline = 'middle';
    sctx.font = `${LABEL_PX}px system-ui, sans-serif`;
    for (let v = -VARIO_MAX; v <= VARIO_MAX; v++) {
      const a = angleOf(v);
      sctx.strokeStyle = v === 0 ? palette.strong : palette.tick;
      sctx.lineWidth = v === 0 ? 1.5 : 1;
      ray(sctx, a, R - (v % 2 === 0 ? 6 : 3.5), R);
    }
    // Labels sit OUTSIDE the arc — the ends beside it, zero above it — so
    // at 11px they clear the ticks and the needle's sweep.
    sctx.fillStyle = palette.label;
    sctx.textAlign = 'right';
    sctx.fillText(dialLabel(-VARIO_MAX), CX - R - 4, CY);
    sctx.textAlign = 'left';
    sctx.fillText(dialLabel(VARIO_MAX), CX + R + 4, CY);
    sctx.textAlign = 'center';
    sctx.fillText(dialLabel(0), CX, CY - R - 4 - LABEL_PX / 2);
    sctx.fillStyle = palette.strong;
    sctx.beginPath();
    sctx.arc(CX, CY, 2, 0, 2 * Math.PI);
    sctx.fill();
  };
  drawScale();

  // needle history ring buffer (NaN = no reading that frame)
  const hist = new Float32Array(HISTORY).fill(NaN);
  let head = 0;
  return {
    /** Repaint the static dial (climb-rate unit changed). */
    redrawScale: drawScale,
    /** Re-read the --rp-* tokens and repaint the dial (theme changed). */
    refreshTheme(): void {
      readPalette();
      drawScale();
    },
    /** Wipe the trail (switching pilots). */
    reset(): void {
      hist.fill(NaN);
      tctx.clearRect(0, 0, W, H);
    },
    /** Per-frame: record `v` (null = no reading) and repaint trail + needle. */
    tick(v: number | null): void {
      hist[head] = v == null ? NaN : v;
      head = (head + 1) % HISTORY;
      tctx.clearRect(0, 0, W, H);
      tctx.lineCap = 'round';
      // phosphor trail, oldest (faintest) first
      tctx.lineWidth = 1.4;
      for (let k = 1; k < HISTORY; k++) {
        const hv = hist[(head + k) % HISTORY];
        if (Number.isNaN(hv)) continue;
        tctx.globalAlpha = 0.16 * (k / HISTORY) ** 2;
        tctx.strokeStyle = hv >= 0 ? palette.pos : palette.neg;
        ray(tctx, angleOf(hv), 10, R - 8);
      }
      // the live needle, with a soft glow
      if (v != null) {
        const color = v >= 0 ? palette.pos : palette.neg;
        tctx.globalAlpha = 0.95;
        tctx.strokeStyle = color;
        tctx.shadowColor = color;
        tctx.shadowBlur = 7;
        tctx.lineWidth = 2;
        ray(tctx, angleOf(v), 6, R - 8);
        tctx.shadowBlur = 0;
      }
      tctx.globalAlpha = 1;
    },
  };
}

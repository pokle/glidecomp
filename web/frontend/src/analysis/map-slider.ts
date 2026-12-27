/**
 * The keyboard half of the map's scrubbers: the altitude strip under the 3D
 * follow camera and the multi-track strip. Both were pointer-only `<div>`s
 * (WCAG 2.1.1); this makes each a slider of the WAI-ARIA Authoring
 * Practices, driving the same code path a drag does.
 *
 * Keys (APG slider): the arrows move a step, Page Up and Page Down a page,
 * Home and End to the ends.
 */

export interface SliderRange {
  min: number;
  max: number;
  /** What an arrow key moves. */
  step: number;
  /** What Page Up and Page Down move. */
  page: number;
}

/** The value `key` moves a slider at `value` to, or null for a key that is
 * not a slider's. Clamped to the range. */
export function sliderKeyValue(key: string, value: number, range: SliderRange): number | null {
  let next: number;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp':
      next = value + range.step;
      break;
    case 'ArrowLeft':
    case 'ArrowDown':
      next = value - range.step;
      break;
    case 'PageUp':
      next = value + range.page;
      break;
    case 'PageDown':
      next = value - range.page;
      break;
    case 'Home':
      next = range.min;
      break;
    case 'End':
      next = range.max;
      break;
    default:
      return null;
  }
  return Math.max(range.min, Math.min(range.max, next));
}

export interface MapSlider {
  /** Say where the slider is now, whoever moved it. */
  update(value: number): void;
}

/**
 * Make `el` a focusable slider named `label`. `onChange` is the scrubber's
 * own move, the one a drag calls; it is handed the new value, and the slider
 * reads `valueText` for what a screen reader says.
 */
export function makeMapSlider(
  el: HTMLElement,
  {
    label,
    range,
    value,
    onChange,
    valueText,
  }: {
    label: string;
    range: SliderRange;
    value: number;
    onChange: (value: number) => void;
    valueText: (value: number) => string;
  },
): MapSlider {
  let current = value;
  el.tabIndex = 0;
  el.classList.add('map-scrubber');
  el.setAttribute('role', 'slider');
  el.setAttribute('aria-label', label);
  el.setAttribute('aria-orientation', 'horizontal');
  el.setAttribute('aria-valuemin', String(range.min));
  el.setAttribute('aria-valuemax', String(range.max));
  const update = (v: number) => {
    current = v;
    el.setAttribute('aria-valuenow', String(v));
    el.setAttribute('aria-valuetext', valueText(v));
  };
  update(value);
  el.addEventListener('keydown', (e) => {
    const next = sliderKeyValue(e.key, current, range);
    if (next === null) return;
    e.preventDefault();
    // The map takes arrow keys to pan: this one is the slider's.
    e.stopPropagation();
    if (next === current) return;
    update(next);
    onChange(next);
  });
  return { update };
}

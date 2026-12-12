/**
 * Drawing into the 3D view's Threebox scene (mapbox-provider.ts). Type-only
 * imports of threebox-plugin: the plugin itself loads on demand
 * (threebox-lazy.test.ts).
 */
import type { LineOptions, Threebox, ThreeboxLine } from 'threebox-plugin';

/**
 * Add a line drawn over the terrain, never behind it. Depth testing is off:
 * seen from straight above, a track and the ground have nearly the same
 * depth and the track flickers out (z-fighting). A drop line keeps its depth
 * test, or the far ones bleed through as the view turns, so it is added with
 * `tb.add()` instead.
 */
export function addOverlayLine(tb: Threebox, options: LineOptions): ThreeboxLine {
  const line = tb.line(options);
  line.material.depthTest = false;
  tb.add(line);
  return line;
}

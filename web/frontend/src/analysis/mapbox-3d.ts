/**
 * The 3D view's Threebox scene (mapbox-provider.ts): making it, and drawing
 * into it. Type-only imports of threebox-plugin: the plugin itself loads on
 * demand, through `import('./threebox')` (threebox-lazy.test.ts).
 */
import type * as mapboxgl from 'mapbox-gl';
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

/** A map's Threebox instance, made the first time something is drawn in 3D. */
export interface ThreeboxHost {
  /** The instance, or null until something is first drawn in 3D. */
  readonly tb: Threebox | null;
  /**
   * Run `draw` once Threebox exists. The first call imports threebox-plugin
   * and, once the map has loaded, creates the instance; `draw` runs after
   * that, so it must re-check the state it draws (the reader may have left
   * 3D mode or loaded another track while the chunk downloaded).
   */
  whenReady(draw: () => void): void;
  /**
   * After a style load, which removed Threebox's layer and may have lost and
   * restored the WebGL context: abandon the old instance and make a fresh
   * one. Never `dispose()` it: that crashes on a lost context and corrupts
   * the shared GL state, breaking the whole map. Returns whether there was
   * an instance (and so objects that are now gone).
   */
  recreate(): boolean;
  /** The map is gone: nothing waiting on the download may draw. */
  destroy(): void;
}

export function createThreeboxHost(map: mapboxgl.Map, hasLoaded: () => boolean): ThreeboxHost {
  let tb: Threebox | null = null;
  let ThreeboxCtor: typeof Threebox | null = null;
  let threeboxLoad: Promise<typeof Threebox> | null = null;
  let mapDestroyed = false;

  /**
   * Create the Threebox instance and the custom layer it renders through.
   * Mapbox GL JS v3 uses WebGL2; pass the matching context so Threebox
   * shares it rather than relying on Three.js fallback behaviour.
   */
  function createThreebox(Ctor: typeof Threebox): void {
    const gl = map.getCanvas().getContext('webgl2') || map.getCanvas().getContext('webgl');
    tb = new Ctor(map, gl, { defaultLights: true });

    map.addLayer({
      id: 'threebox-layer',
      type: 'custom',
      renderingMode: '3d',
      onAdd: function () {
        // Layer added
      },
      render: function () {
        if (!tb) return;
        try {
          tb.update();
        } catch {
          // Ignore errors during WebGL context loss transitions
        }
      },
    });
  }

  return {
    get tb() {
      return tb;
    },

    whenReady(draw) {
      if (!threeboxLoad) {
        threeboxLoad = import('./threebox').then((m) => {
          ThreeboxCtor = m.Threebox;
          return m.Threebox;
        });
        // Let a failed download (offline, or a stale deploy) be tried again.
        threeboxLoad.catch(() => { threeboxLoad = null; });
      }
      threeboxLoad.then(
        (Ctor) => {
          const run = () => {
            if (mapDestroyed) return;
            if (!tb) createThreebox(Ctor);
            draw();
          };
          if (!hasLoaded()) map.once('load', run);
          else run();
        },
        (err: unknown) => console.error('Could not load the 3D renderer', err),
      );
    },

    recreate() {
      if (!tb) return false;
      // Abandon the old instance (GC will clean it up)
      tb = null;
      if (ThreeboxCtor) createThreebox(ThreeboxCtor);
      return true;
    },

    destroy() {
      mapDestroyed = true;
    },
  };
}

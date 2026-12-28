import { expect, it, vi } from 'vitest';
import type * as mapboxgl from 'mapbox-gl';
import { MAP_COLOURS } from '../comp-map/colours';
import { addCustomLayers } from './mapbox-layers';

/** The layers in drawing order, as a map would have them. */
function layersOf(colours?: Parameters<typeof addCustomLayers>[1]) {
  const layers: mapboxgl.LayerSpecification[] = [];
  const map = {
    getLayer: () => undefined,
    getSource: () => undefined,
    addSource: vi.fn(),
    hasImage: () => true,
    addLayer(layer: mapboxgl.LayerSpecification, before?: string) {
      const at = layers.findIndex((l) => l.id === before);
      layers.splice(at < 0 ? layers.length : at, 0, layer);
    },
  };
  addCustomLayers(map as unknown as mapboxgl.Map, colours);
  return { ids: layers.map((l) => l.id), paint: (id: string) => layers.find((l) => l.id === id)!.paint as Record<string, unknown> };
}

it('draws the route, the track and the distance left in the pre-rendered map’s colours', () => {
  const colours = MAP_COLOURS.light;
  const { ids, paint } = layersOf(colours);
  expect(paint('task-cylinders-stroke')['line-color']).toBe(colours.ink);
  expect(paint('task-points')['circle-color']).toBe(colours.ink);
  expect(paint('track-line')['line-color']).toBe(colours.track);
  for (const line of ['best-progress-route-line', 'open-distance-line']) {
    expect(paint(line)['line-color']).toBe(colours.measured);
    expect(ids.indexOf(line) - ids.indexOf(`${line}-halo`), 'its halo is right under it').toBe(1);
  }
});

it('has the analysis map’s own colours without them', () => {
  const { ids, paint } = layersOf();
  expect(paint('track-line')['line-color']).toEqual(expect.arrayContaining(['interpolate']));
  expect(paint('best-progress-route-line')['line-color']).toBe('#f59e0b');
  expect(ids.filter((id) => id.endsWith('-halo'))).toEqual([]);
});

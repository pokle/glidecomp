/**
 * The replay scene's ground frame: the local tangent plane the engine's
 * track packer projects every fix into (track-packer.ts). x is metres east
 * of the origin, z metres SOUTH of it (north is −z, as three.js looks).
 * One place for both directions, so no file works the projection out again.
 */
import type { TrackManifest } from '@glidecomp/engine';

/** What a frame needs of a manifest: its origin and its metres per degree. */
export type FrameSource = Pick<TrackManifest, 'mPerDegLat' | 'mPerDegLon'> & {
  origin: { lat0: number; lon0: number };
};

export interface SceneFrame {
  /** Scene x for a longitude. */
  toX(lon: number): number;
  /** Scene z for a latitude. */
  toZ(lat: number): number;
  /** Longitude for a scene x. */
  lonOfX(x: number): number;
  /** Latitude for a scene z. */
  latOfZ(z: number): number;
}

export function sceneFrame({ origin: { lat0, lon0 }, mPerDegLat, mPerDegLon }: FrameSource): SceneFrame {
  return {
    toX: (lon) => (lon - lon0) * mPerDegLon,
    toZ: (lat) => (lat0 - lat) * mPerDegLat,
    lonOfX: (x) => lon0 + x / mPerDegLon,
    latOfZ: (z) => lat0 - z / mPerDegLat,
  };
}

import { describe, expect, it } from 'vitest';
import { CAMERA_PITCH, FOLLOW_ZOOM } from './map-camera';
import {
  MAPBOX_STYLES,
  computeCameraPresetPose,
  computeDroneCamera,
  computePresetFollowBearing,
  resolveInitialMapboxStyle,
  resolveMapboxStyleUrl,
} from './mapbox-controls';

describe('mapbox style resolution', () => {
  it('falls back to the default style when id is missing or unknown', () => {
    expect(resolveInitialMapboxStyle(undefined)).toBe(MAPBOX_STYLES[0]);
    expect(resolveInitialMapboxStyle('nonexistent')).toBe(MAPBOX_STYLES[0]);
  });

  it('finds a saved style by id', () => {
    const satellite = MAPBOX_STYLES.find(s => s.id === 'satellite');
    expect(resolveInitialMapboxStyle('satellite')).toBe(satellite);
  });

  it('uses the flat style variant only when terrain is disabled', () => {
    const outdoors = MAPBOX_STYLES[0];
    expect(resolveMapboxStyleUrl(outdoors, true)).toBe(outdoors.style);
    expect(resolveMapboxStyleUrl(outdoors, false)).toBe(outdoors.flat);

    const satellite = MAPBOX_STYLES.find(s => s.id === 'satellite')!;
    expect(resolveMapboxStyleUrl(satellite, false)).toBe(satellite.style);
  });
});

describe('3D camera helpers', () => {
  it('computes drone camera centre, pitch, and optional follow zoom', () => {
    const fix = { longitude: 147.1, latitude: -36.8 };
    expect(computeDroneCamera(fix)).toEqual({
      center: [147.1, -36.8],
      pitch: CAMERA_PITCH,
    });
    expect(computeDroneCamera(fix, true)).toEqual({
      center: [147.1, -36.8],
      pitch: CAMERA_PITCH,
      zoom: FOLLOW_ZOOM,
    });
  });

  it('computes pose for each camera preset', () => {
    expect(computeCameraPresetPose('side', 120, 45)).toEqual({ bearing: 30, pitch: CAMERA_PITCH });
    expect(computeCameraPresetPose('top', 120, 45)).toEqual({ bearing: 45, pitch: 0 });
    expect(computeCameraPresetPose('behind', 120, 45)).toEqual({ bearing: 120, pitch: CAMERA_PITCH });
    expect(computeCameraPresetPose('front', 120, 45)).toEqual({ bearing: 300, pitch: CAMERA_PITCH });
  });

  it('updates follow bearing only for behind and front presets', () => {
    expect(computePresetFollowBearing('side', 90)).toBeNull();
    expect(computePresetFollowBearing('top', 90)).toBeNull();
    expect(computePresetFollowBearing('behind', 90)).toBe(90);
    expect(computePresetFollowBearing('front', 90)).toBe(270);
  });
});

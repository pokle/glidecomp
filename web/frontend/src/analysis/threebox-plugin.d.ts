/**
 * Type declarations for threebox-plugin
 */

declare module 'threebox-plugin' {
  import type * as mapboxgl from 'mapbox-gl';
  import type { Material, Object3D } from 'three';

  export interface ThreeboxOptions {
    defaultLights?: boolean;
    enableSelectingObjects?: boolean;
    enableDraggingObjects?: boolean;
    enableRotatingObjects?: boolean;
    enableTooltips?: boolean;
  }

  export interface LineOptions {
    geometry: [number, number, number][];
    color?: string;
    width?: number;
    opacity?: number;
  }

  export interface TubeOptions {
    geometry: [number, number, number][];
    radius?: number;
    sides?: number;
    material?: string;
    color?: string;
  }

  /** What line() returns: a THREE.Line2, with its one shader material. */
  export interface ThreeboxLine extends Object3D {
    material: Material;
  }

  export class Threebox {
    constructor(
      map: mapboxgl.Map,
      glContext: WebGLRenderingContext | null,
      options?: ThreeboxOptions
    );

    update(): void;
    add(object: Object3D): void;
    remove(object: Object3D): void;
    line(options: LineOptions): ThreeboxLine;
    tube(options: TubeOptions): Object3D;
    dispose(): void;
  }
}

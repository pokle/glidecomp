/**
 * Encoding a map picture as WebP, in the Worker.
 *
 * libwebp compiled to WebAssembly (@jsquash/webp, from Google's Squoosh).
 * The package's own entry point chooses and fetches a codec at run time,
 * which workerd does not allow, so the module is imported here, compiled at
 * deploy time, and handed to the codec's own factory.
 *
 * WebP and not AVIF: at the quality a picture under a drawing needs, AVIF is
 * about an eighth smaller, and its encoder is 3.5 MB of WebAssembly against
 * 0.35 MB, and takes many times the CPU (docs/comp-map.md, "The picture").
 */
/// <reference path="./wasm.d.ts" />
import codec from "@jsquash/webp/codec/enc/webp_enc_simd.js";
import wasm from "@jsquash/webp/codec/enc/webp_enc_simd.wasm";
import { defaultOptions } from "@jsquash/webp/meta.js";
import type { Pixels } from "@glidecomp/base-map/picture";

/** Low for a photograph. The ground is soft shapes under sharp lines drawn
 * live, and past this the bytes grow and the eye sees no change. */
const QUALITY = 40;

let encoder: ReturnType<typeof codec> | undefined;

export async function encodeWebp(picture: Pixels): Promise<Uint8Array> {
  encoder ??= codec({
    noInitialRun: true,
    instantiateWasm(imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void) {
      const instance = new WebAssembly.Instance(wasm, imports);
      done(instance);
      return instance.exports;
    },
  });
  const bytes = (await encoder).encode(picture.data, picture.width, picture.height, {
    ...defaultOptions,
    quality: QUALITY,
  });
  if (!bytes) throw new Error("the WebP encoder returned nothing");
  return new Uint8Array(bytes);
}

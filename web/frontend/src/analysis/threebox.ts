/**
 * threebox-plugin, loaded on demand by mapbox-provider.ts the first time a map
 * draws in 3D. It bundles its own three.js (about 730 KB), so it must stay out
 * of every static import graph: import this module only with `import()`. It
 * exists so the chunk is named `threebox` rather than after the package's
 * `main.js`.
 */
export { Threebox } from 'threebox-plugin';

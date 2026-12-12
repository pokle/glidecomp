/**
 * `lazy()` for a module's named export: React's `lazy()` takes only a default
 * export. Write the `import()` at the call site, so the bundler still sees
 * which chunk to split off.
 */
import { lazy, type ComponentType, type LazyExoticComponent } from "react";

export function lazyNamed<
  K extends string,
  // Any props: the component is rendered with whatever its route gives it.
  M extends Record<K, ComponentType<any>>,
>(load: () => Promise<M>, name: K): LazyExoticComponent<M[K]> {
  return lazy(() => load().then((m) => ({ default: m[name] })));
}

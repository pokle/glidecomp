/**
 * `Promise.allSettled` over a list, with at most `limit` calls in flight.
 *
 * The whole-field view downloads one tracklog per pilot. Sent all at once, a
 * field of 120 is 120 requests queued in the browser behind each other and
 * against the worker at the same instant, and the first track to arrive is no
 * sooner for it. A few at a time keeps the "Loading tracks: n/N" count
 * moving and the worker's load even.
 *
 * Results come back in the order of `items`, as `allSettled`'s do.
 */
export async function settleLimited<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      try {
        results[i] = { status: "fulfilled", value: await fn(items[i]!, i) };
      } catch (reason) {
        results[i] = { status: "rejected", reason };
      }
    }
  };
  const workers = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: workers }, worker));
  return results;
}

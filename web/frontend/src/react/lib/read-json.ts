/**
 * A response body read as `T`, for the few routes whose body the API client
 * cannot type: a value the server parsed from stored JSON (a waypoint file,
 * a task's xctsk), which Hono infers as `JSONValue`, and the competition
 * record, whose inferred shape and `CompDetailData` name the same JSON two
 * ways; and a plain `fetch` to auth-api, which has no typed client.
 *
 * Everywhere else, narrow on `res.ok` and read `res.json()` as the client
 * types it: that is the route's own body, checked against the server.
 * This is the one place a cast stands in for that, so it can be found.
 */
export async function readJson<T>(res: { json(): Promise<unknown> }): Promise<T> {
  return (await res.json()) as T;
}

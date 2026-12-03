/**
 * A long press, and the point it lands on, for the maps' coordinates popup
 * (web/frontend/src/analysis/point-coordinates.ts).
 */
import type { Locator, Page } from "@playwright/test";

/** "-36.123456, 147.123456": the route editor's own format. */
export const COORDS = /^-?\d{1,2}\.\d{6}, -?\d{1,3}\.\d{6}$/;

/** Where on the page a fraction of a map's canvas sits. */
export async function canvasPoint(
  canvas: Locator,
  fx = 0.5,
  fy = 0.5
): Promise<{ x: number; y: number }> {
  const box = await canvas.boundingBox();
  if (!box) throw new Error("the map canvas has no box");
  return { x: box.x + box.width * fx, y: box.y + box.height * fy };
}

/**
 * Hold one finger on a map for `ms`, then lift it, as an iPhone does.
 *
 * The touch events are built in the page and dispatched on the element under
 * the point, the stream iOS Safari delivers, rather than sent through CDP.
 * Chrome's own touch emulation differs from a phone in the two ways that
 * matter here, and both hid a long press that failed for an unsteady finger:
 *
 * - It holds back moves inside its touch slop (about 15 px), so a press is
 *   perfectly still. A real finger WOBBLES a few pixels, and Mapbox starts
 *   panning after 3 px; the press was cancelled by that pan. These moves
 *   reach the map.
 * - It turns a long touch into a `contextmenu`, which opened the popup by a
 *   path an iPhone never takes. iOS sends none, and neither does this.
 *
 * After the lift it sends the `click` a browser may send for the touch, which
 * must not close the popup just opened.
 */
export async function longPress(
  page: Page,
  at: { x: number; y: number },
  ms: number
): Promise<void> {
  await holdFinger(page, at, ms, [
    [0, 0],
    [2, 1],
    [5, 3],
    [6, -2],
    [3, -4],
  ]);
}

/**
 * One finger down at `at`, through each offset of `path` in turn over `ms`,
 * then lifted where it ended: the same iPhone-like stream as
 * {@link longPress}, for a press that wanders further (a slow pan).
 */
export async function holdFinger(
  page: Page,
  at: { x: number; y: number },
  ms: number,
  path: number[][]
): Promise<void> {
  const send = (type: string, dx: number, dy: number) =>
    page.evaluate(
      ({ type, x, y }) => {
        const w = window as unknown as { __pressTarget?: Element };
        if (type === "touchstart") w.__pressTarget = document.elementFromPoint(x, y) ?? document.body;
        const target = w.__pressTarget!;
        const touch = new Touch({ identifier: 1, target, clientX: x, clientY: y, pageX: x, pageY: y });
        const down = type !== "touchend";
        target.dispatchEvent(
          new TouchEvent(type, {
            bubbles: true,
            cancelable: true,
            touches: down ? [touch] : [],
            targetTouches: down ? [touch] : [],
            changedTouches: [touch],
          })
        );
        if (type === "touchend") {
          target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: x, clientY: y }));
        }
      },
      { type, x: at.x + dx, y: at.y + dy }
    );
  const step = Math.floor(ms / path.length);
  const [x0, y0] = path[0];
  await send("touchstart", x0, y0);
  for (const [dx, dy] of path.slice(1)) {
    await page.waitForTimeout(step);
    await send("touchmove", dx, dy);
  }
  await page.waitForTimeout(step);
  const [xn, yn] = path[path.length - 1];
  await send("touchend", xn, yn);
}

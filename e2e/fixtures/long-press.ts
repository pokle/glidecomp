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
 * Hold one finger on the page for `ms`, then lift it. Through CDP, because
 * Playwright has taps but no long press. Needs a context with `hasTouch`.
 */
export async function longPress(
  page: Page,
  at: { x: number; y: number },
  ms: number
): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  await page.waitForTimeout(ms);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

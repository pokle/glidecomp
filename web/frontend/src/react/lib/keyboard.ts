/**
 * Whether the on-screen keyboard is up.
 *
 * An iPhone, and Chrome on Android, do not shrink the page when the keyboard
 * opens: they shrink the VISUAL viewport, the part of the page on the screen,
 * and leave the layout viewport as it was. So the page is told nothing, and
 * what sat in the lower half of the screen is under the keyboard.
 *
 * Two things ask: the page bar, which follows the screen while the keyboard
 * is up (`useKeepOnScreen` in rac/page-bar.tsx), and the form, whose commit
 * at the foot cannot be counted as on screen while a keyboard may cover it
 * (rac/form.tsx).
 */

/** Shorter than any on-screen keyboard, taller than a browser toolbar that hides and shows. */
const KEYBOARD_MIN_HEIGHT = 150;

/**
 * `innerHeight` is the layout viewport's height, `viewport` the visual one.
 * A pinch-zoom shrinks the visual viewport as a keyboard does, so a zoomed
 * page is never read as a keyboard.
 */
export function keyboardIsUp(
  viewport: { height: number; scale: number },
  innerHeight: number
): boolean {
  return viewport.scale === 1 && innerHeight - viewport.height > KEYBOARD_MIN_HEIGHT;
}

/**
 * en-GB's month and weekday names, as workerd and Chrome print them ("Sept"
 * included). Fixed here and never read from the runtime: the runtimes do not
 * agree on the words. Safari writes "Sep" where the SSR server writes "Sept",
 * so every server-rendered page that showed a September date failed to
 * hydrate in Safari (React error #418). `Intl` may supply numbers; it must
 * not supply words or punctuation to anything the server renders. See
 * docs/ssr.md, "Text the server and the browser must agree on".
 *
 * In a module of its own, with no imports: lib/time.ts needs the names, and
 * mcp-api compiles lib/time.ts without the DOM types that lib/format.ts uses.
 */
export const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];
export const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

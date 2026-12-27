/** What the server records as the uploader of a track nobody signed in to file. */
const ANONYMOUS = "anonymous submission";

/** Who filed a track, as the start of a sentence about it. */
export function submittedBy(name: string | null): string {
  if (!name) return "Submitted";
  return name === ANONYMOUS ? "Submitted without signing in" : `Submitted by ${name}`;
}

/**
 * Grouping client addresses for per-address limits.
 *
 * Here because two workers limit by address: competition-api's budgets
 * (src/rate-limit.ts) and browser-errors' per-visitor rate limit. A worker that
 * counted IPv6 by the full address would give one caller a fresh allowance per
 * request, and nothing would notice.
 */

/**
 * The client address a per-address limit is kept under.
 *
 * An IPv4 address is one allowance. An IPv6 address is not: a single
 * connection is routinely handed a whole /64, and any address in it is the
 * same caller, so an allowance per full IPv6 address is a fresh allowance per
 * request for anyone who rotates through their own /64 (and, for a budget kept
 * in D1, a fresh row each time). So an IPv6 address is counted by its /64, the same grouping Better Auth's limiter uses
 * in auth-api. An IPv4-mapped IPv6 address counts as the IPv4 address it maps.
 *
 * Anything that is not a well-formed address is returned as it came: it is
 * Cloudflare's own header, so in production that is only ever "unknown" for a
 * request that reached the Worker some other way.
 */
export function addressBucket(ip: string): string {
  const raw = ip.trim().toLowerCase();
  if (!raw.includes(":")) return raw;

  const zoneless = raw.split("%")[0];
  const mapped = /^(?:0{0,4}:){0,5}(?:0{0,4}:)?ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(
    zoneless.startsWith("::") ? zoneless.slice(2) : zoneless
  );
  if (mapped) return mapped[1];

  const halves = zoneless.split("::");
  if (halves.length > 2) return raw;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  // A trailing dotted quad is the last two groups.
  const last = tail.length > 0 ? tail : head;
  if (last.length > 0 && last[last.length - 1].includes(".")) {
    last.splice(last.length - 1, 1, "0", "0");
  }
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return raw;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return raw;

  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}

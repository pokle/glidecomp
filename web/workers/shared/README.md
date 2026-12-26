# @glidecomp/worker-kit

The few things more than one Worker must agree on.

Not a dumping ground for shared utilities — a worker's own helpers belong in
that worker. What lands here is narrower: a rule where two workers **silently
diverging would be a bug**, and where nothing would fail to tell you.

Today that is eight things, the first two previously copied byte-for-byte
between `auth-api` and `competition-api`:

- **`cors`** — the allowed-origin allowlist. It is a security boundary with
  `credentials: true`, so a domain added to one worker and not the other is a
  real difference in who may make authenticated requests, and no test covers
  the worker that was not edited.
- **`rate-limit`** — the fixed-window counter. Both workers write the SAME
  `rateLimit` table in the SAME D1 database, so they are not two
  implementations of one idea; they are two writers of one storage contract.

- **`session-cookie`** — verifying auth-api's signed `session_data` cookie
  with its public key, so a signed-in request needs no auth hop. Two callers
  (competition-api's auth middleware and the SSR Pages Function) must refuse
  exactly the same cookies; one quietly accepting what the other refuses is a
  security difference nothing would catch. See `docs/auth.md`.

- **`comp-transfer`** — which tables belong to a competition and which of
  their columns hold another row's id, plus the tracklog stream's framing.
  competition-api's export and dev-router's import must read one list: a
  table one side sends and the other does not expect is a copy that silently
  lacks it. See `docs/comp-transfer.md`.

- **`super-admin`** — who the site's super admins are. competition-api's
  admin checks, auth-api's `/me` and the SSR user must give one answer; a
  copy edited in one place and not another is a super admin with powers the
  interface does not show, or the reverse.

- **`redact`** — what a log line must never hold: a hidden comp's share key,
  and the query of any URL. competition-api and browser-errors both write
  text from outside into Workers Logs; one masking less than the other would
  leak working links to hidden comps, and nothing would notice. See
  `docs/observability.md`.

- **`address-bucket`** — the address a per-address limit counts, an IPv6
  address by its /64. competition-api's budgets and browser-errors' rate
  limit must group callers the same way; one counting full IPv6 addresses
  gives a caller a fresh allowance per request, and nothing would notice.

- **`entry-links`** — linking a roster entry to an account by the address the
  organiser entered, and what confirms a link. auth-api links at sign-in and
  competition-api on a profile save and an upload; a rule that one of them
  lacks is an entry that changes hands on one path and not on the other. See
  `docs/track-submission.md`.

The bar for adding a ninth: would a divergence be a bug, and would anything
catch it? If not, keep it in the worker that owns it.

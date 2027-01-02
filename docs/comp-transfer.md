# Copying a competition from one GlideComp instance to another

A developer who is troubleshooting a competition needs that competition on
their own machine: its settings, waypoints, tasks, routes, pilots, statuses,
penalties, tracklogs and activity log. `/dev/import-comp` on a local dev
instance copies all of it from another instance, given the address of one of
the competition's pages.

This is a **development tool**. The page and the code that writes rows exist
only on a local dev stack. Production can only be copied *from*.

Do not confuse it with [comp-copy.md](comp-copy.md), which starts a NEW
competition from an old one inside one instance.

## How to use it

1. Run `bun run dev` and sign in to the local instance.
2. On the competitions list, open ⋯ and choose **Import from another
   instance…** (`http://localhost:3000/dev/import-comp`). The row is in
   development builds only.
3. Paste the address of any page of the competition, for example
   `https://glidecomp.com/comp/big-k-2026-kxue`, and press **Load**.
4. The browser goes to the source instance. Sign in there if asked. Its
   consent page asks to "Copy everything in a competition you organise,
   including pilots' contact details and tracklogs". Press **Allow**.
5. Back on the local page, read what will be copied. If a local competition
   has the same id, the page says that it will be replaced. Press **Import**.
6. When the page says the competition is here, open it. The first read of each
   task's scores works them out.

You must be an organiser of the competition on the source. A hidden
competition needs nothing more: the copy gets in on who you are, so the
address does not need its share key.

The source must run a version of GlideComp that has the export routes, and
both instances must be on the same database migrations. The page says so if
either is not true.

## What is copied

| Copied | How |
|---|---|
| The competition, with the **same id** | A local competition with that id is deleted first |
| Organisers, waypoints, pilots, tasks and their classes, routes, tracks and penalties, pilot statuses, manual flights, weather, the activity log | Whole rows, under **new ids** |
| Tracklog files | Byte for byte, with their stored content type and encoding |
| The accounts that organisers and claimed registrations point at | Matched to a local account by email. Where there is none, an account is created with a name and an email only. A pilot's account address is copied only where the organisers entered the same address on the roster; any other becomes `…@withheld.invalid` |

Only the competition keeps its id. A task, pilot or track gets a new one, so
a link to `/comp/…/task/…` on the source does not open the same task here.
New ids mean that a copied row can never land on a row of another local
competition.

The person who runs the copy becomes an organiser of the local copy, whatever
email their local account has.

Scores marked official arrive marked, and the copy says that they have
changed since. The mark knows the scores by their pilots' ids, and the copy's
are new ([scores-mark.md](scores-mark.md)).

**Not copied**, each for a reason:

- **Scores, task analysis, per-track analysis and the search index.** All four
  are derived. The local instance works them out again from the rows that did
  arrive, with its own engine. That is the point when you are troubleshooting
  a scoring change.
- **A pilot's account profile** beyond the link to their registration. The
  phone number and emergency contact on a profile are the pilot's own, and
  are not an organiser's to copy. What the organiser entered on the roster is
  copied.
- **Which accounts an organiser unlinked** from a pilot (`comp_pilot_unlinked`).
  Those accounts are not in the copy.
- **Sessions, API keys and connected assistants.** Nobody can sign in as a
  copied account, except with the dev login.

A hidden competition keeps its share key, so its local link has the same
ending as its source link.

## Who may copy

The dev instance does not hold a password or an API key for the source. It
asks the source to identify the person, with the same OAuth provider that an
organiser's assistant uses ([mcp.md](mcp.md)):

1. The dev instance registers itself on the source as the client
   "GlideComp dev (&lt;host&gt;)". It asks for one permission, `comp:export`,
   and no refresh token.
2. The browser goes to the source's consent page. The person signs in there
   and allows the copy.
3. The dev instance gets an access token that lasts 15 minutes and uses it
   for the export routes.

The export routes need an organiser of the competition
(`requireCompAdmin`). So the answer to "may this person copy this
competition?" comes from the source, about the person signed in at the
source.

`comp:export` is a scope of its own, in `TRANSFER_SCOPES`
(`auth-api/src/auth.ts`), apart from the scopes an assistant is offered:

- The discovery documents leave it out. Some clients ask for every scope they
  are shown, and no assistant should ask an organiser for a full copy of a
  competition by accident.
- mcp-api has no tool that uses it.
- The two export routes are in the fence (`MCP_ROUTES`) under this scope only.
  A token with `comp:read` cannot reach them, and a token with `comp:export`
  can reach nothing else.

The dev instance shows under **Settings → Connected AI Assistants** on the
source, as "can copy competitions". Disconnect it there to stop it.

The source's limits apply: 60 requests a minute for one grant, and 10 client
registrations an hour from one address. The dev instance keeps its client id
in the browser's local storage for each source, so it registers once.

## How it works

```
browser (/dev/import-comp)
   │  POST /api/dev/comp-import/{connect,token,preview,tracks,rows,finish}
   ▼
dev-router (local only) ── GET /api/comp/:id/export ───────────────► source
   │                    ── GET /api/comp/:id/export/tracks/:task ──► source
   ▼
local D1 and R2
```

### The source: two read-only routes

`web/workers/competition-api/src/routes/comp-export.ts`

| Route | Answers |
|---|---|
| `GET /api/comp/:comp_id/export` | The manifest: every row of every table that belongs to the competition, each table's column list, the accounts the rows point at, and the list of tracklog batches |
| `GET /api/comp/:comp_id/export/tracks/:task_id` | One task's tracklog files as one stream of frames |

Both need an organiser, change nothing, and answer `private, no-store`. They
are reads, so they take no `audit()` call and no score bump. An organiser's
session or API key reaches them like any other organiser route; an OAuth
grant needs `comp:export`.

A row travels whole (`SELECT *`). Neither side lists a table's columns, so a
column that a later migration adds travels without a code change.

The list of tables that travel, and which of their columns hold another row's
id, is `TRANSFER_TABLES` in `web/workers/shared/src/comp-transfer.ts`. The
tables that deliberately do not travel are `NOT_TRANSFERRED` in the same file.
A test in `competition-api/test/comp-export.test.ts` reads the real schema and
fails when:

- a table names a competition, task, roster entry or track and is in neither
  list;
- a column has a foreign key that `refs` does not declare.

So a migration that adds a table to a competition cannot be forgotten here.

### The receiver: dev-router

`web/workers/dev-router/src/comp-import.ts` (the database work) and
`comp-import-routes.ts` (the steps the page calls).

dev-router is the only Worker that is never deployed. The code that writes
rows it was handed is there for that reason, and no production Worker
contains it. For this one job dev-router has the same D1, R2 and Sqids
bindings as competition-api (`test/routes.test.ts` checks that the two
`wrangler.toml` files agree).

The steps happen in this order:

1. **Preview.** Fetch the manifest. Compare each table's columns with the
   local schema and refuse if they are different. Nothing is written.
2. **Files.** Fetch each task's tracklogs and store them under
   `c/{comp}/copy-{nonce}/…`. These keys do not depend on the new ids, and no
   local row names them yet.
3. **Rows.** In ONE D1 batch, which is one transaction: delete the local
   competition that has this id, then insert every copied row with its new
   ids and rewritten references. Each `task_track` row names its file at the
   key from step 2.
4. **Finish.** Delete every file under the competition that no row names (the
   replaced competition's files, and those of an earlier copy that did not
   finish). Report each file that a row names and that is not stored.

Files go first so that a copy that fails leaves the old competition as it
was, files included. It also lets an instance copy a competition from itself,
which is what the e2e spec does: the files are read while the old rows still
name them.

New ids start after the highest id the table has ever given out
(`sqlite_sequence`), not after the highest id it holds now. An id that a
deleted row once had is not used again, so nothing that was cached for the old
row can be served for the new one.

The source address must be `https://`, or `http://` on the local machine. The
discovery documents must name endpoints on the same origin as the address.

### Limits of the local stack

- If `web/workers/competition-api/.dev.vars` overrides `SQIDS_ALPHABET`, the
  link at the end of the copy has the wrong id in it, because dev-router reads
  the alphabet from its own `wrangler.toml`. The copy itself is correct.
- The copy holds one task's tracklogs in memory one file at a time, and the
  manifest whole. A competition far larger than any we have seen (tens of
  thousands of roster rows) would need the manifest in pages.

## Tests

| What | Where |
|---|---|
| Who may export; what the manifest holds; schema coverage; a full round trip through the importer; accounts matched by email; other competitions untouched; a failed copy changes nothing; a lost file is reported | `web/workers/competition-api/test/comp-export.test.ts` |
| The fence rows | `web/workers/competition-api/test/mcp-fence.test.ts` |
| `comp:export` can be registered and is not advertised | `web/workers/auth-api/test/mcp-oauth.test.ts` |
| The import steps answer only a signed-in JSON POST; reading an address; binding parity | `web/workers/dev-router/test/routes.test.ts` |
| The whole flow in a browser, through the consent page, replacing a hidden competition | `e2e/dev-import-comp.spec.ts` |

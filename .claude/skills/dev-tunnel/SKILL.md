---
name: dev-tunnel
description: Expose the local GlideComp dev server (Vite on :3000) at a named Cloudflare Tunnel on <word>-dev.glidecomp.com (word taken from the branch name), behind Cloudflare Access, so the owner can open it from a phone or another device with sign-in and live reload (HMR) working. Use when asked for a "dev tunnel", to test on a phone/mobile, share the local dev URL, or reach localhost:3000 from another device.
---

# Dev Tunnel

Expose the running GlideComp dev server to a phone or another device at
**`https://<word>-dev.glidecomp.com`**, via a named Cloudflare Tunnel, keeping
Vite's live reload (HMR) working over the public URL.

**Use a named tunnel on a `-dev.glidecomp.com` hostname by default — the
owner's standing preference.** Fall back to a Quick Tunnel (below) only when
`~/.cloudflared/cert.pem` is missing (e.g. a cloud container with no
Cloudflare login).

## A tunnel is always behind Cloudflare Access

A dev stack is built for one person at one machine, and a tunnel puts it on
the internet. So every named tunnel sits behind Cloudflare Access, twice:

- **At Cloudflare's edge.** One Access application covers
  `*-dev.glidecomp.com`. A visitor signs in to Access before any request
  reaches the tunnel. That is why the hostname ends in `-dev`: a name outside
  that pattern is not covered.
- **At `cloudflared`.** The tunnel runs from a config file whose
  `originRequest.access` block makes `cloudflared` check the Access token on
  every request and refuse one without it. A tunnel started on a hostname
  the application does not cover therefore serves nothing.

Both need two values from the owner's Cloudflare account, kept in a file
outside the repository:

```bash
# ~/.cloudflared/glidecomp-access.env
ACCESS_TEAM=<Zero Trust team name, the part before .cloudflareaccess.com>
ACCESS_AUD=<the Access application's Application Audience (AUD) Tag>
```

**If that file is missing, stop and ask the owner for it. Never run a named
tunnel without the `access` block**, and never with `--url` on the command
line in place of the config file: that form skips the check.

## How it's wired

`bun run dev` starts Vite on **:3000** plus the Workers and Astro. The phone
only needs to reach **Vite** — all `/api/*` and Astro traffic is proxied
**server-side** (`localhost:8790` for the Workers, `localhost:4321` for Astro),
so those ports never need exposing.

Two Vite settings in [`web/frontend/vite.config.ts`](../../../web/frontend/vite.config.ts)
make the tunnel work, both **gated behind the `TUNNEL` env var** so normal
localhost dev is unaffected:

- `allowedHosts: ['.trycloudflare.com', '.glidecomp.com']` — without it Vite
  returns `Blocked request. This host … is not allowed`. The leading dot
  matches every subdomain, so no config change per tunnel name.
- `hmr: { clientPort: 443 }` — the tunnel terminates TLS at :443, so the HMR
  websocket must target that, not the raw dev port, or live reload silently
  fails. This is why it's gated: on plain localhost the client needs the real
  port.

## Pick the subdomain

Take one short, readable word from the current branch name, lowercased:
skip `claude`, random suffixes like `7eon59`, and generic words (`fix`,
`feature`, `update`). Prefer the most distinctive word of 3–10 letters.
`claude/intelligent-clarke-7eon59` → `clarke`. The hostname is
`<word>-dev.glidecomp.com`, always with the `-dev` suffix. Check first with
`dig +short <word>-dev.glidecomp.com` — if it resolves and is **not** already
a `cfargotunnel.com` CNAME of ours (`cloudflared tunnel list`), pick another
word.

Name the tunnel `glidecomp-<word>`.

## Run it

```bash
WORD=clarke   # from the branch, per above
HOST=$WORD-dev.glidecomp.com
. ~/.cloudflared/glidecomp-access.env   # ACCESS_TEAM, ACCESS_AUD — stop if missing

# one-time per word (skip each step if it already exists — `cloudflared tunnel list`)
cloudflared tunnel create glidecomp-$WORD
cloudflared tunnel route dns glidecomp-$WORD $HOST

# the tunnel's config: one hostname, the Access check on every request
TUNNEL_ID=$(cloudflared tunnel list --name glidecomp-$WORD --output json | jq -r '.[0].id')
cat > ~/.cloudflared/glidecomp-$WORD.yml <<EOF
tunnel: $TUNNEL_ID
credentials-file: $HOME/.cloudflared/$TUNNEL_ID.json
originRequest:
  access:
    required: true
    teamName: $ACCESS_TEAM
    audTag:
      - $ACCESS_AUD
ingress:
  - hostname: $HOST
    service: http://localhost:3000
  - service: http_status:404
EOF
cloudflared tunnel --config ~/.cloudflared/glidecomp-$WORD.yml ingress validate

# background 1 — dev stack with tunnel mode on
TUNNEL=1 bun run dev

# background 2 — the tunnel to the Vite port
cloudflared tunnel --config ~/.cloudflared/glidecomp-$WORD.yml \
  --disable-path-normalization=false run
```

`--disable-path-normalization=false` makes `cloudflared` tidy a request's
path before it applies the rules, which Cloudflare recommends for rules that
require Access. It needs `cloudflared` 2026.10.0 or later
(`brew upgrade cloudflared`).

If a dev server is already listening on :3000 **without** `TUNNEL=1`, it will
block the host — restart it with the flag. `TUNNEL=1` propagates down through
`bun run dev` → the frontend `dev` script → `vite`.

Then keep the branch current (background 3):

```bash
# background 3 — pull the branch as soon as its upstream moves
git-puller
```

**Always start `git-puller` with a dev tunnel — the owner's standing
preference.** A tunnel is usually open to look at a branch that a remote
session is still pushing to, and the dev server reloads on each pull. It is
the owner's own script (`~/.local/bin/git-puller`, not in this repo): it
asks GitHub for the branch's head every few seconds through `gh`, runs
`git pull` only when the head has moved, and follows a branch switch by
itself. Run it from the checkout the dev server serves. If
`command -v git-puller` finds nothing (a cloud container), skip it and say
so. If `pgrep -f git-puller` shows one already running in this checkout, do
not start a second.

Verify before reporting, in two halves:

```bash
# the stack answers on this machine
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/api/auth/me

# from outside, a visitor with no Access session is sent to sign in
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' https://$HOST/
```

The last line must print `302` and an address on
`$ACCESS_TEAM.cloudflareaccess.com` (DNS for a new record can take a minute,
so poll until it does). **If it ever prints `200`, or a redirect to anywhere
else, stop the tunnel at once and tell the owner**: the hostname is not
behind Access. You cannot open the site through the tunnel yourself, because
you have no Access session; the owner signs in to Access on the phone the
first time they open each hostname.

## Show a QR code of the tunnel URL

Finish by sending the URL as a QR code **PNG** (SendUserFile) alongside the
plain URL — utf8 block-character QR codes don't render reliably in this
environment:

```bash
bunx qrcode -o <scratchpad>/dev-tunnel-qr.png -w 400 "https://$HOST"
```

## Cleanup

Stop the tunnel when the owner is done with it. Tunnels and their CNAMEs
persist and are reusable on the next run of the same branch. To remove one:
`cloudflared tunnel delete glidecomp-<word>`, delete
`~/.cloudflared/glidecomp-<word>.yml`, and delete the `<word>-dev` CNAME in
the Cloudflare dashboard (cloudflared can't remove DNS).

Tunnels made before December 2026 used `<word>.glidecomp.com`, which the
Access application does not cover. Do not run one. Delete it and its CNAME
the same way, and make a new one under the `-dev` name.

## Quick Tunnel fallback (no Cloudflare login)

```bash
TUNNEL=1 bun run dev
cloudflared tunnel --url http://localhost:3000
```

Prints a random `https://<random>.trycloudflare.com` URL. Needs no account.
A Quick Tunnel cannot sit behind Access: anyone who has the URL reaches the
dev stack. So use one only where the local database holds the bundled sample
data and nothing copied from production (`docs/comp-transfer.md`), share the
URL with nobody but the owner, and stop it as soon as they are done.

## Notes

- **`cloudflared` must be installed** (`brew install cloudflared`), version
  2026.10.0 or later; named tunnels also need `cloudflared tunnel login` once
  (writes `cert.pem`).
- **The Access application is set up once, by the owner**, in the Cloudflare
  dashboard: a self-hosted application on `*-dev.glidecomp.com` with a policy
  that admits the owner only. Its AUD tag goes in
  `~/.cloudflared/glidecomp-access.env`.
- **Simpler LAN alternative** (same Wi-Fi, no tunnel): add `host: true` to the
  Vite `server` block and open `http://<mac-lan-ip>:3000`.
- **If HMR still won't connect** over the tunnel, also set `hmr.protocol: 'wss'`
  alongside `clientPort`.

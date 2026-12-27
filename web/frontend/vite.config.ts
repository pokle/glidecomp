import { defineConfig, searchForWorkspaceRoot, type Plugin, type Connect } from 'vite';
import { resolve } from 'path';
import { readFileSync, existsSync, cpSync } from 'fs';
import { execSync } from 'child_process';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import optimizeLocales from '@react-aria/optimize-locales-plugin';
import {
  API_PROXY_PREFIXES,
  CIVL_RANKINGS_CSV_API_PATH,
  CIVL_RANKINGS_CSV_PATH,
  MOVED_PAGES,
  SCORES_CSV_PATTERN,
  STATIC_PAGE_ROUTES,
  fillHomePage,
  HOME_TRACKS_PATH,
  localHomeMapComp,
  isSpaRoute,
  scoresCsvResponse,
} from './src/dev-routing';
import { DEV_FS_DENY } from './src/dev-fs-deny';

// Where /api/* is proxied in dev: the dev-router Worker started by
// `bun run dev:workers` (all Workers, one wrangler session — see
// web/scripts/dev-workers.sh). DEV_API_ORIGIN / DEV_API_PORT override it for a
// setup that puts the Workers somewhere else.
const DEV_API_ORIGIN =
  process.env.DEV_API_ORIGIN || `http://localhost:${process.env.DEV_API_PORT || 8790}`;

function workersCheck(): Plugin {
  return {
    name: 'workers-check',
    configureServer() {
      // Vite is ready in under a second; a cold `wrangler dev` session takes
      // ~20, so a single probe under `bun run dev` (which starts both at once)
      // would always cry wolf. Poll for a while before complaining.
      void (async () => {
        for (let i = 0; i < 40; i++) {
          try {
            // /__ready is 503 until every Worker in the session answers.
            const res = await fetch(`${DEV_API_ORIGIN}/__ready`);
            if (res.ok) {
              console.log(`\n  API Workers running at ${DEV_API_ORIGIN}\n`);
              return;
            }
            await new Promise((r) => setTimeout(r, 1000));
          } catch {
            await new Promise((r) => setTimeout(r, 1000));
          }
        }
        console.warn(
          `\n  ⚠ API Workers are not running at ${DEV_API_ORIGIN}` +
          `\n  Sign-in, competitions and AirScore features will not work. To fix:` +
          `\n    • Start them:  bun run dev:workers   (or just \`bun run dev\`)\n`
        );
      })();
    },
  };
}

/**
 * Dev stand-in for the /comp/:id/scores.csv Pages Function — see
 * scoresCsvResponse in src/dev-routing.ts, which the e2e server shares.
 */
function scoresCsvDev(): Plugin {
  return {
    name: 'scores-csv-dev',
    configureServer(server) {
      server.middlewares.use((req: Connect.IncomingMessage, res: any, next) => {
        const match = (req.url?.split('?')[0] ?? '').match(SCORES_CSV_PATTERN);
        if (!match) return next();
        void (async () => {
          const response = await scoresCsvResponse({
            apiOrigin: DEV_API_ORIGIN,
            segment: match[1],
            cookie: req.headers.cookie,
            origin: `http://${req.headers.host ?? 'localhost:3000'}`,
          });
          res.statusCode = response.status;
          response.headers.forEach((value, key) => res.setHeader(key, value));
          res.end(await response.text());
        })();
      });
    },
  };
}

/**
 * Dev stand-in for /comp/:id/scores.pdf, the results record, and
 * /comp/:id/scores.zip, its data (see src/results-record/serve.ts), and
 * /comp/:id/waypoints.pdf, the waypoints map (results-record/waypoints-map.ts).
 * The SAME handlers the Pages Function calls,
 * loaded through Vite's SSR module loader rather than imported here: it
 * pulls in the engine, which is raw workspace TypeScript the config bundle
 * cannot load. The fonts come off disk instead of the ASSETS binding.
 */
function resultsRecordDev(): Plugin {
  return {
    name: 'results-record-dev',
    configureServer(server) {
      server.middlewares.use((req: Connect.IncomingMessage, res: any, next) => {
        const path = req.url?.split('?')[0] ?? '';
        const record = /^\/comp\/[^/]+\/scores\.(pdf|zip)$/.test(path);
        // The waypoints map (src/results-record/waypoints-map.ts), the same way.
        const waypointsMap = /^\/comp\/[^/]+\/waypoints\.pdf$/.test(path);
        if (!record && !waypointsMap) return next();
        void (async () => {
          try {
            const mod = (await server.ssrLoadModule(
              '/results-record/serve.ts'
            )) as typeof import('./src/results-record/serve');
            const cookie = req.headers.cookie;
            const common = {
              fetch: (p: string, init?: RequestInit) =>
                fetch(`${DEV_API_ORIGIN}${p}`, {
                  ...init,
                  headers: { ...(init?.headers as Record<string, string>), ...(cookie ? { cookie } : {}) },
                }),
              origin: `http://${req.headers.host ?? 'localhost:3000'}`,
              loadFonts: async () => ({
                regular: new Uint8Array(readFileSync(resolve(__dirname, 'public', mod.RESULTS_RECORD_FONT_PATHS.regular.slice(1)))),
                bold: new Uint8Array(readFileSync(resolve(__dirname, 'public', mod.RESULTS_RECORD_FONT_PATHS.bold.slice(1)))),
              }),
              // Opt in to the base map under each map: a PMTiles URL for the
              // OSM layers (e.g. a Protomaps daily build). Dev has no R2
              // binding, so terrain is fetched uncached.
              baseMap: process.env.RESULTS_RECORD_BASE_MAP_PMTILES
                ? async () => {
                    const { openDataBaseMapSource } = (await server.ssrLoadModule(
                      '/results-record/base-map.ts'
                    )) as typeof import('./src/results-record/base-map');
                    return openDataBaseMapSource(process.env.RESULTS_RECORD_BASE_MAP_PMTILES!);
                  }
                : undefined,
            };
            let response: Response;
            if (waypointsMap) {
              const wm = (await server.ssrLoadModule(
                '/results-record/waypoints-map.ts'
              )) as typeof import('./src/results-record/waypoints-map');
              const [, segment] = path.match(wm.WAYPOINTS_MAP_PATTERN)!;
              // The hazards the reader hid stay off the paper (`?hide=`).
              const hiddenLayers = new URL(req.url ?? '/', 'http://dev').searchParams.getAll(wm.HIDDEN_LAYER_PARAM);
              response = await wm.serveWaypointsMap({ ...common, segment, hiddenLayers });
            } else {
              const [, segment, format] = path.match(mod.RESULTS_RECORD_PATTERN)!;
              response = await mod.serveResultsRecord({ ...common, segment, format: format as 'pdf' | 'zip' });
            }
            res.statusCode = response.status;
            response.headers.forEach((value, key) => res.setHeader(key, value));
            // Headers first, as production sends them: the PDF is built
            // while the body is read, so the browser's download starts at
            // once. A build that fails errors the stream, and destroying
            // the socket is how the browser learns the download failed.
            res.flushHeaders();
            if (!response.body) return void res.end();
            const reader = response.body.getReader();
            try {
              for (let r = await reader.read(); !r.done; r = await reader.read()) res.write(r.value);
              res.end();
            } catch (err) {
              console.error('results record (dev) build failed', err);
              res.destroy(err as Error);
            }
          } catch (err) {
            console.error(waypointsMap ? 'waypoints map (dev) failed' : 'results record (dev) failed', err);
            res.statusCode = 502;
            res.end(`API Workers not reachable at ${DEV_API_ORIGIN}\n`);
          }
        })();
      });
    },
  };
}

const SAMPLES_COMPS_DIR = resolve(__dirname, '..', 'samples', 'comps');

/** Serve sample comp files from /data/comps/ in dev */
function sampleCompFiles(): Plugin {
  return {
    name: 'sample-comp-files',
    configureServer(server) {
      server.middlewares.use((req: Connect.IncomingMessage, res, next) => {
        const match = req.url?.match(/^\/data\/comps\/([a-z0-9-]+)\/([a-zA-Z0-9_\-\.]+)$/);
        if (!match) return next();

        const [, compId, filename] = match;
        const filePath = resolve(SAMPLES_COMPS_DIR, compId, filename);

        if (!existsSync(filePath)) {
          (res as any).statusCode = 404;
          (res as any).end('Not found');
          return;
        }

        const content = readFileSync(filePath);
        const ext = filename.split('.').pop()?.toLowerCase();
        (res as any).setHeader('Content-Type', ext === 'xctsk' ? 'application/json' : 'text/plain');
        (res as any).end(content);
      });
    },
  };
}

/** Copy sample comp files to dist/data/comps/ for production */
function copySampleComps(): Plugin {
  return {
    name: 'copy-sample-comps',
    closeBundle() {
      const dest = resolve(__dirname, 'dist', 'data', 'comps');
      cpSync(SAMPLES_COMPS_DIR, dest, { recursive: true });
    },
  };
}

// GIT_SHA env wins so builds that run without the .git directory — the
// container preview stages source over a read-only mount — can still stamp the
// real commit rather than falling back to 'unknown'.
const GIT_SHA = (() => {
  if (process.env.GIT_SHA) return process.env.GIT_SHA;
  try { return execSync('git rev-parse HEAD', { encoding: 'utf-8' }).trim(); }
  catch { return 'unknown'; }
})();

// The static content pages (home, about, legal, scoring/*) are built by the
// sibling Astro app in ./static and, in production, merged into dist/ as real
// HTML. In dev they're served by `astro dev` (started alongside vite by the
// `dev` script) under a `/_static` base so Astro's own Vite asset/HMR
// namespace can't collide with this server's. We proxy both that namespace and
// the clean page URLs there so everything is seamless on one origin (:3000).
const ASTRO_ORIGIN = process.env.ASTRO_ORIGIN || 'http://localhost:4321';
const ASTRO_DEV_BASE = '/_static';
// The page list itself is STATIC_PAGE_ROUTES in src/dev-routing.ts.

// Root-level Vite dev module URLs that both this server and Astro's dev server
// emit; disambiguated by referer (see the dev middleware below).
const VITE_DEV_INTERNAL = /^\/(@vite\/|@id\/|@fs\/|@react-refresh|src\/|node_modules\/)/;

/** True when a request's referer is one of the Astro-served static pages. */
function refererIsStaticPage(referer: string | undefined): boolean {
  if (!referer) return false;
  try {
    const p = new URL(referer).pathname;
    return p === ASTRO_DEV_BASE || p.startsWith(ASTRO_DEV_BASE + '/') || STATIC_PAGE_ROUTES.has(p);
  } catch {
    return false;
  }
}

/**
 * Forward a dev request to the Astro dev server and send the reply back,
 * through `edit` for a page that a Pages Function changes in production.
 */
async function proxyToAstro(
  req: Connect.IncomingMessage,
  res: any,
  astroPath: string,
  edit?: (html: string) => Promise<string>
): Promise<void> {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (typeof v === 'string') headers[k] = v;
    else if (Array.isArray(v)) headers[k] = v.join(', ');
  }
  delete headers.host;
  try {
    const upstream = await fetch(ASTRO_ORIGIN + astroPath, {
      method: req.method,
      headers,
      redirect: 'manual',
    });
    res.statusCode = upstream.status;
    upstream.headers.forEach((value, key) => {
      const k = key.toLowerCase();
      if (k === 'content-encoding' || k === 'content-length' || k === 'transfer-encoding') return;
      res.setHeader(key, value);
    });
    res.end(edit ? await edit(await upstream.text()) : Buffer.from(await upstream.arrayBuffer()));
  } catch {
    res.statusCode = 502;
    res.end('Astro dev server not reachable at ' + ASTRO_ORIGIN + ' — is `astro dev` running?');
  }
}

export default defineConfig({
  root: 'src',
  envDir: resolve(__dirname, '../..'),
  publicDir: '../public',
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  define: {
    __GIT_SHA__: JSON.stringify(GIT_SHA),
  },
  plugins: [
    // react-aria ships its built-in control labels ("Next", "Select a
    // date", …) in 34 languages, all in the main bundle. The site is in
    // English, so keep en-US: react-aria falls back to it for every other
    // browser language. Saves ~125 KB raw. The SSR build keeps them all (the
    // plugin skips SSR), and the server renders en-US anyway.
    optimizeLocales.vite({ locales: ['en-US'] }),
    tailwindcss(),
    react(),
    workersCheck(),
    scoresCsvDev(),
    resultsRecordDev(),
    sampleCompFiles(),
    copySampleComps(),
    {
      // Emit the build's git SHA as <meta name="git-sha"> in every HTML entry
      // so the post-deploy smoke test can read the deployed version from the
      // raw HTML. The footer's data-git-sha is client-rendered by React and so
      // invisible to curl.
      name: 'inject-git-sha-meta',
      transformIndexHtml() {
        return [{ tag: 'meta', attrs: { name: 'git-sha', content: GIT_SHA }, injectTo: 'head' as const }];
      },
    },
    {
      // Preload the body face. It is declared in CSS (src/fonts.css), so
      // without a hint the browser only learns the URL once the stylesheet has
      // parsed — two serial round trips before any text can paint. The
      // filename is content-hashed, so the name is only knowable from the
      // finished bundle; hence a plugin rather than a literal in app.html.
      // Build-only: in dev there is no bundle and the unhashed path is served
      // directly, so the hint would be redundant.
      //
      // Only the `latin` upright file is preloaded. Preloading italic or
      // latin-ext would download faces most pages never use, which costs more
      // than the discovery it saves — unicode-range keeps them on demand.
      name: 'preload-body-font',
      enforce: 'post' as const,
      transformIndexHtml(_html: string, ctx: { bundle?: Record<string, unknown> }) {
        if (!ctx.bundle) return;
        const file = Object.keys(ctx.bundle).find((f) =>
          /atkinson-hyperlegible-next-latin-wght-normal-[^/]*\.woff2$/.test(f)
        );
        if (!file) return;
        return [
          {
            tag: 'link',
            attrs: {
              rel: 'preload',
              href: `/${file}`,
              as: 'font',
              type: 'font/woff2',
              crossorigin: '',
            },
            injectTo: 'head' as const,
          },
        ];
      },
    },
    {
      // Dev routing (mirrors the production _redirects + Astro/Vite split):
      //   /_static/* and the static page URLs  -> Astro dev server
      //   SPA routes                            -> the React app shell (app.html)
      //   old *.html URLs                       -> 301 to their clean URL
      // The tables are in src/dev-routing.ts, shared with the e2e suite's
      // server for the built output (web/scripts/e2e-serve-dist.ts).
      name: 'rewrite-spa-routes',
      configureServer(server) {
        server.middlewares.use((req: Connect.IncomingMessage, _res, next) => {
          const path = req.url?.split('?')[0] ?? '';
          // Old static-page URLs 301 to their clean SPA/Astro routes.
          const movedTo = MOVED_PAGES[path];
          if (movedTo) {
            _res.statusCode = 301;
            _res.setHeader('Location', movedTo);
            _res.end();
            return;
          }
          // Astro's own asset/HMR namespace (served under the /_static base).
          if (path === ASTRO_DEV_BASE || path.startsWith(ASTRO_DEV_BASE + '/')) {
            void proxyToAstro(req, _res, req.url ?? '/');
            return;
          }
          if (path === HOME_TRACKS_PATH) {
            void (async () => {
              const { homeTracksResponse } = (await server.ssrLoadModule(
                '/home-map.ts'
              )) as typeof import('./src/home-map');
              const res = await homeTracksResponse(
                (p) => fetch(DEV_API_ORIGIN + p),
                new URL(req.url!, 'http://localhost').searchParams,
                await localHomeMapComp(DEV_API_ORIGIN)
              );
              _res.statusCode = res.status;
              res.headers.forEach((v, k) => _res.setHeader(k, v));
              _res.end(await res.text());
            })().catch(next);
            return;
          }
          // Clean static page URLs -> the same page under Astro's /_static base.
          if (STATIC_PAGE_ROUTES.has(path)) {
            void proxyToAstro(
              req,
              _res,
              ASTRO_DEV_BASE + (req.url ?? '/'),
              path === '/'
                ? async (html) => {
                    const { loadHomeMap } = (await server.ssrLoadModule(
                      '/home-map.ts'
                    )) as typeof import('./src/home-map');
                    return fillHomePage(html, DEV_API_ORIGIN, loadHomeMap);
                  }
                : undefined
            );
            return;
          }
          // Astro serves some dev module URLs at the root (/@vite, /@id, /@fs,
          // /src, /node_modules/.vite) rather than under /_static — these
          // collide with this server's own Vite. A static page and the SPA are
          // never open at once, so route by the referring page: assets loaded
          // by a static page belong to Astro.
          if (VITE_DEV_INTERNAL.test(path) && refererIsStaticPage(req.headers.referer)) {
            void proxyToAstro(req, _res, req.url ?? '/');
            return;
          }
          // SPA (React) routes are served by the app shell at /app.html.
          if (isSpaRoute(path)) {
            req.url = '/app.html';
          } else if (req.url === '/replay' || req.url === '/replay/') {
            req.url = '/replay.html';
          }
          next();
        });
      },
    },
  ],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        // The React SPA shell. Served at /app.html; the static Astro Home owns
        // /index.html. Clean SPA routes rewrite here via _redirects.
        app: resolve(__dirname, 'src/app.html'),
        analysis: resolve(__dirname, 'src/analysis.html'),
        replay: resolve(__dirname, 'src/replay.html'),
      },
    },
  },
  server: {
    // Overridable so two git worktrees can run side by side. Without it the
    // second one silently reuses the first's dev server and every e2e
    // assertion is made against the wrong code. Matches DEV_API_PORT, which
    // the API origin above already honours.
    port: Number(process.env.DEV_FRONTEND_PORT) || 3000,
    // Set TUNNEL=1 when exposing the dev server via `cloudflared tunnel`:
    //  - allowedHosts: let the random *.trycloudflare.com hostname through
    //    (leading dot matches the domain and all subdomains).
    //  - hmr.clientPort 443: the tunnel terminates TLS at :443, so the HMR
    //    websocket must target that, not the raw dev port, or live reload
    //    silently fails over the tunnel.
    // Gated so normal localhost HMR (which needs the real port) is unaffected.
    ...(process.env.TUNNEL ? {
      // .glidecomp.com covers named tunnels (e.g. clarke.glidecomp.com).
      allowedHosts: ['.trycloudflare.com', '.glidecomp.com'] as string[],
      hmr: { clientPort: 443 },
    } : {}),
    fs: {
      allow: [
        searchForWorkspaceRoot(process.cwd()),
      ],
      // Local secrets and Worker state are in that workspace too; never serve
      // them (src/dev-fs-deny.ts).
      deny: DEV_FS_DENY,
    },
    // Everything that belongs to the Workers goes to the dev-router Worker,
    // which dispatches to auth-api / competition-api / airscore-api over
    // service bindings exactly as the Pages Functions in functions/ do in
    // production. The prefixes, and why each is there, are API_PROXY_PREFIXES
    // in src/dev-routing.ts; see web/scripts/dev-workers.sh for why there is
    // only one target.
    proxy: {
      ...Object.fromEntries(
        API_PROXY_PREFIXES.map((prefix) => [prefix, { target: DEV_API_ORIGIN, changeOrigin: true }])
      ),
      [CIVL_RANKINGS_CSV_PATH]: {
        target: DEV_API_ORIGIN,
        changeOrigin: true,
        rewrite: (path: string) => path.replace(CIVL_RANKINGS_CSV_PATH, CIVL_RANKINGS_CSV_API_PATH),
      },
    },
  },
});

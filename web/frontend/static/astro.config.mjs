// @ts-check
import { defineConfig } from "astro/config";
import mdx from "@astrojs/mdx";
import tailwindcss from "@tailwindcss/vite";
import { execSync } from "node:child_process";
import { DEV_FS_DENY } from "../src/dev-fs-deny.ts";

// The static content pages (home, about, legal, scoring/*) are prerendered to
// plain HTML and merged into the frontend's dist/ alongside the Vite SPA. See
// the sibling vite.config.ts for the build merge + dev proxy that stitch the
// two together.
//
// In dev the whole Astro site is served under a `/_static` base so its Vite
// asset/HMR namespace can't collide with the SPA's Vite dev server; the SPA's
// dev middleware proxies `/_static/*` (and the clean page routes) here. In the
// production build the base is `/` so pages sit at their real URLs.
const devBase = process.env.ASTRO_BASE || undefined;

// The commit this build is from, for the error reports these pages send
// (src/browser-errors.ts). The same rule as the SPA's (../vite.config.ts).
const GIT_SHA = (() => {
  if (process.env.GIT_SHA) return process.env.GIT_SHA;
  try { return execSync("git rev-parse HEAD", { encoding: "utf-8" }).trim(); }
  catch { return "unknown"; }
})();

export default defineConfig({
  output: "static",
  base: devBase,
  trailingSlash: "ignore",
  // Astro 7 defaults to "jsx", React's whitespace rules: a line break beside
  // an element is dropped, so prose wrapped across source lines lost its
  // spaces ("Subject to<a>", "Open distancefly as far…"). These pages are
  // written as HTML, so compress losslessly instead.
  compressHTML: true,
  // The dev toolbar's entrypoint loads from a root-level Vite URL that would
  // collide with the SPA's dev server when proxied; we don't need it here.
  devToolbar: { enabled: false },
  // There is no markdown content here: every page is a .astro file, and the
  // KaTeX on scoring/gap is prerendered by calling katex.renderToString() in
  // that page's frontmatter. So Astro's markdown pipeline is never entered,
  // and configuring remark/rehype plugins for it did nothing (Astro 7
  // deprecates that config outright).
  integrations: [mdx()],
  vite: {
    // Don't inherit the sibling SPA's vite.config.ts (its html rollup input
    // breaks Astro's SSR build); Astro provides its own Vite config.
    configFile: false,
    plugins: [tailwindcss()],
    define: { __GIT_SHA__: JSON.stringify(GIT_SHA) },
    // Astro inlines a bundled <script> smaller than this limit straight into
    // the HTML, which the CSP (`script-src 'self'`, public/_headers) refuses.
    // Never inline a script; leave every other asset to Vite's default.
    build: {
      assetsInlineLimit: (filePath) => (filePath.endsWith(".js") ? false : undefined),
    },
    // Browser connects the HMR socket directly to the Astro dev server so we
    // don't have to proxy websockets through the SPA's Vite server. (Vite 8
    // renamed this from `server.hmr.*`, which now warns.)
    // `fs.deny`: the same files the SPA's dev server refuses
    // (../src/dev-fs-deny.ts); requests reach this server through that one.
    server: { ws: { clientPort: 4321 }, fs: { deny: DEV_FS_DENY } },
  },
  server: { port: 4321 },
});

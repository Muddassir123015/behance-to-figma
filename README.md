# CaseStudy Importer for Behance

A free, open-source **Figma Community plugin** paired with a **zero-cost Cloudflare Workers relay** and a **1-click Companion Chrome Extension (MV3)** that imports Behance case studies—**images, animated GIFs, native videos, multi-column photo grids, text blocks, embeds, and canvas background/spacing**—into Figma in the exact same hierarchy.

## Architecture

| Component | Path | Purpose |
| --- | --- | --- |
| **Figma Plugin** | `src/plugin/`, `src/ui/`, `manifest.json` | Builds exact Auto Layout hierarchy, preserves animated GIF bytes, slices tall images >4096px, uploads native videos (paid teams) or poster fallbacks (Starter plan). |
| **Cloudflare Worker Relay** | `worker/` | Free-tier backend with zero-buffering streaming `/api/media` proxy (\$0 egress, no 4.5 MB cap), per-code SQLite Durable Object 10-minute Sync Code relay, and hosted `/privacy` policy. |
| **Companion Chrome Extension** | `extension/` | 1-click Manifest V3 extension that captures the rendered Behance tab you already have open (avoiding bot-challenge failures) and returns a 6-character Sync Code (e.g. `K7X-4M9`). |
| **Local Dev Server** | `src/server/index.ts` | Optional local companion server (`npm run server`) for offline development with `manifest.dev.json`. |

## Quick Start (Local Development)

```bash
npm install
npm run assets      # Generates Community icons/cover + Extension PNG icons
npm run typecheck
npm run build
npm test
```

## Deploy Publicly & Publish to Figma Community

See **[PUBLISHING.md](./PUBLISHING.md)** for the complete step-by-step launch guide:
1. Deploy `worker/` to your free Cloudflare account (`npx wrangler deploy`).
2. Wire your live Worker URL across the plugin, manifests, and extension (`npm run configure -- https://<your-worker>.workers.dev`).
3. Push this repo to GitHub.
4. Generate a real Plugin ID in Figma Desktop and publish `manifest.json` + assets from `assets/community/`.
5. Load or publish the Chrome Extension from `extension/`.

## Scripts

- `npm run build` — Build `dist/code.js` and self-contained `dist/ui.html`
- `npm run dev` — Watch & rebuild plugin on save
- `npm run typecheck` — Strict TypeScript check
- `npm test` — Run parser, server, worker, and builder unit tests (`node --test`)
- `npm run assets` — Generate Community PNG/SVG artwork and Chrome Extension icons
- `npm run configure -- <https-worker-url>` — Update Worker URL everywhere and rebuild
- `npm run server` — Start optional local dev server (`http://127.0.0.1:4317`)

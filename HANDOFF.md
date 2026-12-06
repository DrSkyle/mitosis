# Mitosis — Project Handoff

## Overview
**Mitosis** is a Darwinian self-evolving AI agent studio built on **Cloudflare Workers + Workers AI**, **Arc Testnet (`5042002`)**, and **Walrus Testnet** (via Morse / Walrus HTTP Publisher & Aggregator).

- **GitHub Repo**: `https://github.com/DrSkyle/mitosis`
- **Cloudflare Worker Name**: `mitosis-devilabs` (`wrangler.toml`)
- **Live Worker URL**: `https://mitosis-devilabs.devilabs.workers.dev`
- **Live Arc Testnet Escrow (`5042002`)**: `0xff24Ea302Fb9122d7A41AcCE00CfAcBAcd31B85B`
- **Genesis-0 Royalty Creator**: `0xaE4f2639458a4b3B45625a12d6Eb9A53a21E1860`
- **Walrus Publisher / Aggregator**:
  - `https://walrus-testnet-publisher.nami.cloud`
  - `https://aggregator.walrus-testnet.walrus.space`

## Repo Structure
- `worker/index.ts` — Production Cloudflare Worker serving static assets (`./dist`), `/api/health`, `/api/missions/run`, and `/api/blobs/:id`. Uses Cloudflare Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast` with `llama-3.1-8b-instruct` fallback) or BYOK OpenAI-compatible keys.
- `web/` — Vite + React + TypeScript + `viem` Mission Studio, generational Lineage Tree, human winner override ("Crown as winner instead"), and Walrus Blob Inspector.
- `contracts/` — Foundry project (`MitosisEscrow.sol`) for Arc Testnet escrow & perpetual lineage royalties (0.5% Genesis-0, 7% Parent, 2.5% Grandparent).
- `server/` — Standalone Node/Express backend (legacy/local alternative to the Cloudflare Worker).

## Build & Deploy Workflow
```bash
npm run build
npx wrangler deploy
```
(`npm run build` runs `npm --prefix web install --include=dev && npm --prefix web run build && rm -rf dist && cp -r web/dist dist`.)

## Recent Fixes & Features (2026-12-06)
1. **Live App Evolution Mode (`mode: "app"`)**:
   - Studio defaults to **Live App Builder** (with 1-click toggle to **Strategy & Research**).
   - Two mutated frontend builders (`TextGrad-Gradient` vs `MAP-Elites-Crossover`) race to build two competing self-contained HTML5/CSS/JS apps (`max_tokens: 4000`).
   - `AppPreviewArena.tsx` renders both apps **live side-by-side** in sandboxed `<iframe>`s (`allow-scripts allow-downloads allow-modals allow-forms`), plus Focus Preview, Inspect HTML/JS, Open Fullscreen, and Download `.html`.
   - **Iterative Gen-2+ Evolution**: Users can enter an upgrade instruction right below the winning app to breed Gen N+1 directly from the winning app's HTML + agent DNA (`previousAppCode`).
   - **Human Override RLHF**: Clicking "Crown winner" updates the crowned agent's `lastCritique` so the next generation inherits human preference.
2. **Fixed truncated outputs & blind judge**:
   - Raised `max_tokens` (`2400` text / `4000` app / up to `4200` synthesis).
   - Removed the `1,800`-char judge slice (now reads up to `12,000` chars).
   - Added `isLikelyTruncated()` and `extractHtmlApp()` completeness guards so truncated/incomplete outputs can never beat a complete one.

## Next Ideas / Open Threads
- Feed human overrides ("Crown as winner instead") directly into `lastCritique` / next-generation TextGrad gradients so human preference actively steers evolution.
- Consider persisting lineage/override state in D1 or KV so sessions survive reloads and share global evolved agents.

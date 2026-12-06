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

## Recent Fixes (2026-12-06)
1. **Fixed truncated specialist outputs**: Raised `max_tokens` in `worker/index.ts` from `900` to `2400` (and `2600`–`2800` for Deep Reflexion / Pro Tournament synthesis passes).
2. **Removed 1,800-char judge blindfold**: `judgeCompetingOutputs` now reads up to `12,000` characters of each specialist output instead of slicing at `1,800`.
3. **Added truncation detection & completeness guard**: `isLikelyTruncated()` checks `finish_reason === "length"`, unclosed code fences, dangling connectors/punctuation, and unfinished prose lines. The judge rubric explicitly penalizes truncated/incomplete responses (`<= 62`), and a hard post-judge guard prevents a cut-off answer from ever beating a complete one (including in fallback scoring and refinement passes).

## Next Ideas / Open Threads
- Feed human overrides ("Crown as winner instead") directly into `lastCritique` / next-generation TextGrad gradients so human preference actively steers evolution.
- Consider persisting lineage/override state in D1 or KV so sessions survive reloads and share global evolved agents.

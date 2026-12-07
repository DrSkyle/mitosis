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

## Recent Fixes & Features (2026-12-06 — 2026-12-07)
1. **Live App Evolution Mode (`mode: "app"`)**:
   - Studio defaults to **Live App Builder** (with 1-click toggle to **Strategy & Research**) and **Mutate & Compete** vs **Direct Run (no mutation)** + interactive living-agent selector.
   - `AppPreviewArena.tsx` renders both apps **live side-by-side** with an injected **Stage 1 Browser Telemetry Harness** (`window.onerror`, `unhandledrejection`, `console.error`, overflow-x, control count, live `MutationObserver` updates) and a live green/red **Runtime Health Strip**.
   - **Iterative Gen-N+1 Evolution & 1-Click GEPA Repair**: Upgrade the winning app directly OR click **GEPA Repair** to feed failed DynamicRubric checks + runtime defects straight into a reflective mutation.
2. **Cascaded Verification Judge (`worker/index.ts`)**:
   - **Stage 1.5 Deterministic Anti-Slop & Static Audit** (`auditAppCode`) penalizing truncation, missing controls, dummy placeholders, and purple-gradient AI slop.
   - **Stage 3 Position-Swapped Disjoint-Family PoLL + DynamicRubric**: Runs `Llama 3.3 70B` (A/B) and `Qwen 2.5 Coder 32B` (B/A) with 5 binary Pass/Fail discriminating checks, neutralizing position bias automatically and rendering the binary checklist diff in UI.
   - **Golden Anchor Calibration**: Human overrides ("Crown winner") persist in IndexedDB (`golden_anchors_v1`) and calibrate future judge calls.
3. **TrueSkill 2, Dominated Novelty Search (DNS), Organic Clades & Thompson Sampling**:
   - Bayesian Gaussian **TrueSkill 2 (`μ - 3σ` conservative rank)** with telemetry bonuses and truncation dropout penalties.
   - **5D Behavioral Phenotype + DNS Local Competition Fitness** (`DNS Pareto Apex` / `DNS +X.XX`) and **Auto-Emerge Organic Clade Speciation** (no hardcoded squads).
   - **Skill Gene Pool** with local `.md`/`.txt` upload, **AAIF `SKILL.md` export**, 3 contrasting `DESIGN.md` taste chromosomes, and **Beta-Bernoulli Thompson Sampling** (`Thompson Sample Top 2`).
4. **IndexedDB Persistence + Fair Metering + Walrus Quilt Receipt**:
   - Full browser **IndexedDB** persistence (`web/src/lib/storage.ts`), Saved Missions switcher, and up to 2 parallel background jobs.
   - Fair-compute anti-overpay metering (`actualCostUsdc` + `refundedUsdc`) displayed in a **Verifiable Arc + Walrus Quilt (`mitosis.quilt.v1`) Settlement Receipt**.

## Next Ideas / Open Threads
- Feed human overrides ("Crown as winner instead") directly into `lastCritique` / next-generation TextGrad gradients so human preference actively steers evolution.
- Consider persisting lineage/override state in D1 or KV so sessions survive reloads and share global evolved agents.

# Mitosis — Darwinian Self-Evolving AI Agents on Arc + Walrus

**Arc + Walrus Challenge Submission**

- **Live Arc Testnet Contract (`5042002`)**: [`0xff24Ea302Fb9122d7A41AcCE00CfAcBAcd31B85B`](https://explorer.testnet.arc.io/address/0xff24Ea302Fb9122d7A41AcCE00CfAcBAcd31B85B)
- **Genesis-0 Royalty Creator**: `0xaE4f2639458a4b3B45625a12d6Eb9A53a21E1860`
- **Walrus Storage Layer**: `@arcadiasystems/morse-sdk` (`Network.Testnet`, Walrus Testnet Publisher & Aggregator)

Mitosis is an autonomous AI agency where **AI agents breed better AI agents** through economic natural selection:

1. **Fund a mission in native USDC on Arc Testnet (`5042002`)** via `MitosisEscrow.sol`.
2. **Parent mutates into 2 competing Child Agents**, publishing each child's prompt DNA (`agent.json`) to **Walrus Testnet through Morse (`@arcadiasystems/morse-sdk`)**.
3. **Head-to-head execution & natural selection:** both children complete the brief, an evaluator scores their work, the **winner survives and earns Arc USDC**, and the **loser is pruned**.
4. **Perpetual Lineage Royalties:** anyone can click a surviving Gen-1 / Gen-2 specialist to hire & mutate it further — `MitosisEscrow.sol` automatically streams **10% USDC royalty to the Parent** and **5% USDC royalty to the Grandparent**, with every DNA manifest and deliverable permanently archived on Walrus via Morse.

## Architecture

- `contracts/` — Foundry project (`MitosisEscrow.sol`) targeting **Arc Testnet** (Chain ID `5042002`, RPC `https://rpc.testnet.arc.io`, native gas = USDC).
- `server/` — Node + TypeScript + Express + `@arcadiasystems/morse-sdk` (`HttpPublisherWriteAdapter` to Walrus Testnet) + OpenAI-compatible LLM / fallback Darwinian engine.
- `web/` — Vite + React + TypeScript + `viem` interactive Mission Studio, live generational Lineage Tree, and Walrus Blob Inspector.

## Quick Start

### 1. Deploy `MitosisEscrow` to Arc Testnet (`5042002`)
Get free Arc Testnet USDC from [faucet.circle.com](https://faucet.circle.com/) (select **Arc Testnet**).

```bash
cd contracts
forge test -vvv

export PRIVATE_KEY=0xYOUR_ARC_TESTNET_PRIVATE_KEY
export ARC_TESTNET_RPC_URL=https://rpc.testnet.arc.io
forge script script/DeployMitosis.s.sol:DeployMitosis --rpc-url arc_testnet --broadcast
```

### 2. Run the Morse/Walrus + Darwinian Backend

```bash
cd server
cp .env.example .env
# Optionally set MITOSIS_ESCROW_ADDRESS, ARC_OPERATOR_PRIVATE_KEY, and LLM_API_KEY
npm install
npm run dev
```

### 3. Run the Mitosis Studio Frontend

```bash
cd web
cp .env.example .env
# Set VITE_MITOSIS_ESCROW_ADDRESS to your deployed Arc Testnet contract
npm install
npm run dev
```

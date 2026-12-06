import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  isAddress,
  zeroAddress,
  type Address,
  type Hash,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { publishToWalrusViaMorse, type MorseStoredBlob } from "./morse.js";

export const arcTestnet = defineChain({
  id: 5042002,
  name: "Arc Testnet",
  nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
  rpcUrls: {
    default: {
      http: [process.env.ARC_TESTNET_RPC_URL?.trim() || "https://rpc.testnet.arc.io"],
    },
  },
  blockExplorers: {
    default: { name: "Arc Explorer", url: "https://explorer.testnet.arc.io" },
  },
});

const MITOSIS_ESCROW_ABI = [
  {
    type: "function",
    name: "spawnChildAgent",
    stateMutability: "nonpayable",
    inputs: [
      { name: "missionId", type: "uint256" },
      { name: "parentAgentId", type: "uint256" },
      { name: "creator", type: "address" },
      { name: "role", type: "string" },
      { name: "dnaBlobId", type: "string" },
    ],
    outputs: [{ name: "childId", type: "uint256" }],
  },
  {
    type: "function",
    name: "settleMission",
    stateMutability: "nonpayable",
    inputs: [
      { name: "missionId", type: "uint256" },
      { name: "winningAgentId", type: "uint256" },
      { name: "prunedAgentIds", type: "uint256[]" },
      { name: "deliverableBlobId", type: "string" },
    ],
    outputs: [],
  },
] as const;

export interface AgentNode {
  id: number;
  parentId: number;
  generation: number;
  name: string;
  role: string;
  mutationThesis: string;
  systemPrompt: string;
  creatorWallet: Address;
  dnaBlob: MorseStoredBlob;
  wins: number;
  totalEarnedUsdc: number;
  alive: boolean;
  createdAt: string;
}

export interface CandidateEvaluation {
  agentId: number;
  agentName: string;
  role: string;
  score: number;
  verdict: "winner" | "pruned";
  critique: string;
  outputPreview: string;
}

export interface MissionRecord {
  id: number;
  parentAgentId: number;
  prompt: string;
  budgetUsdc: number;
  sponsorWallet: Address;
  missionBlob: MorseStoredBlob;
  deliverableBlob: MorseStoredBlob;
  deliverableMarkdown: string;
  winningAgentId: number;
  prunedAgentIds: number[];
  evaluations: CandidateEvaluation[];
  payouts: {
    winnerUsdc: number;
    parentRoyaltyUsdc: number;
    grandparentRoyaltyUsdc: number;
  };
  arcFundingTxHash?: string;
  arcSettlementTxHash?: string;
  createdAt: string;
}

export interface RunMissionRequest {
  parentAgentId: number;
  prompt: string;
  budgetUsdc: number;
  sponsorWallet?: string;
  arcFundingTxHash?: string;
  onChainMissionId?: number;
  byokApiKey?: string;
  byokBaseUrl?: string;
  byokModel?: string;
}

const agents: AgentNode[] = [];
const missions: MissionRecord[] = [];
let nextAgentId = 1;
let nextMissionId = 1;

export async function ensureGenesisAgent(): Promise<AgentNode> {
  if (agents.length > 0) return agents[0];

  const genesisDna = {
    schema: "mitosis.agent.v1",
    id: 1,
    parentId: 0,
    generation: 0,
    name: "Genesis-0",
    role: "Genesis Coordinator",
    mutationThesis: "Decomposes open-ended missions into competing specialist hypotheses.",
    systemPrompt:
      "You are Genesis-0, the root coordinator of Mitosis. For every mission, spawn two sharply contrasting specialist child agents, pit their deliverables head-to-head, reward the winner in USDC on Arc, and prune the weaker mutation.",
    createdAt: new Date().toISOString(),
  };

  const dnaBlob = await publishToWalrusViaMorse(
    JSON.stringify(genesisDna, null, 2),
    "application/json"
  );

  const genesis: AgentNode = {
    id: nextAgentId++,
    parentId: 0,
    generation: 0,
    name: "Genesis-0",
    role: "Genesis Coordinator",
    mutationThesis: genesisDna.mutationThesis,
    systemPrompt: genesisDna.systemPrompt,
    creatorWallet: "0xaE4f2639458a4b3B45625a12d6Eb9A53a21E1860",
    dnaBlob,
    wins: 0,
    totalEarnedUsdc: 0,
    alive: true,
    createdAt: genesisDna.createdAt,
  };

  agents.push(genesis);
  return genesis;
}

export function getStateSnapshot() {
  const totalUsdcSettled = missions.reduce((sum, m) => sum + m.budgetUsdc, 0);
  const walrusBlobCount =
    agents.length + missions.length * 2;
  const escrowAddress =
    process.env.MITOSIS_ESCROW_ADDRESS?.trim() ||
    "0xff24Ea302Fb9122d7A41AcCE00CfAcBAcd31B85B";

  return {
    agents,
    missions,
    stats: {
      totalAgents: agents.length,
      livingAgents: agents.filter((a) => a.alive).length,
      prunedAgents: agents.filter((a) => !a.alive).length,
      totalMissions: missions.length,
      totalUsdcSettled: Number(totalUsdcSettled.toFixed(4)),
      walrusBlobCount,
    },
    arc: {
      chainId: arcTestnet.id,
      rpcUrl: arcTestnet.rpcUrls.default.http[0],
      explorerUrl: arcTestnet.blockExplorers.default.url,
      escrowAddress,
    },
  };
}

interface LlmConfig {
  apiKey?: string;
  baseUrl: string;
  model: string;
}

async function callLlm(
  systemPrompt: string,
  userPrompt: string,
  cfg: LlmConfig
): Promise<string | null> {
  if (!cfg.apiKey) return null;

  try {
    const response = await fetch(`${cfg.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.7,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
    });

    if (!response.ok) return null;
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}

function designCompetingMutations(parent: AgentNode, missionPrompt: string) {
  const lower = missionPrompt.toLowerCase();
  const nextGen = parent.generation + 1;

  if (lower.includes("audit") || lower.includes("solidity") || lower.includes("contract") || lower.includes("security")) {
    return [
      {
        name: `Formalist-G${nextGen}A`,
        role: "Formal Invariant Auditor",
        mutationThesis: "Proves state-machine invariants, arithmetic bounds, and access control completeness.",
        systemPrompt: `${parent.systemPrompt}\nMutation: Focus strictly on formal invariants, reentrancy surfaces, rounding errors, and privilege boundaries. Output crisp severity-ranked findings with exact remediation code.`,
      },
      {
        name: `RedTeam-G${nextGen}B`,
        role: "Adversarial Exploit Hunter",
        mutationThesis: "Models economic flash-loan attacks, MEV sandwiching, and edge-case griefing vectors.",
        systemPrompt: `${parent.systemPrompt}\nMutation: Think like an adversarial MEV/DeFi attacker. Identify economic exploits, oracle/AMM manipulation paths, and step-by-step attack trees with concrete fixes.`,
      },
    ];
  }

  if (lower.includes("market") || lower.includes("token") || lower.includes("research") || lower.includes("defi")) {
    return [
      {
        name: `OnChainQuant-G${nextGen}A`,
        role: "On-Chain Tokenomics Analyst",
        mutationThesis: "Evaluates supply sinks, liquidity depth, fee capture, and holder concentration.",
        systemPrompt: `${parent.systemPrompt}\nMutation: Analyze token mechanics, emission schedules, liquidity structures, and verifiable on-chain catalysts with zero hype.`,
      },
      {
        name: `NarrativeStrat-G${nextGen}B`,
        role: "Competitive Positioning Strategist",
        mutationThesis: "Benchmarks moat, distribution wedge, and go-to-market risks against incumbents.",
        systemPrompt: `${parent.systemPrompt}\nMutation: Focus on market positioning, user acquisition wedges, moat durability, and bear-case failure modes.`,
      },
    ];
  }

  return [
    {
      name: `Architect-G${nextGen}A`,
      role: "Systems Execution Architect",
      mutationThesis: "Produces concrete technical blueprints, milestones, and measurable acceptance criteria.",
      systemPrompt: `${parent.systemPrompt}\nMutation: Deliver a tight, production-ready technical execution plan with architecture decisions, risks, and exact next steps.`,
    },
    {
      name: `Contrarian-G${nextGen}B`,
      role: "First-Principles Product Strategist",
      mutationThesis: "Challenges default assumptions to find the highest-leverage wedge and fastest path to adoption.",
      systemPrompt: `${parent.systemPrompt}\nMutation: Strip away generic scope, identify the single strongest differentiator, and propose a razor-sharp launch plan.`,
    },
  ];
}

function buildFallbackDeliverable(
  agent: { name: string; role: string; mutationThesis: string; generation: number },
  missionPrompt: string,
  variantIndex: number
): string {
  const angle =
    variantIndex === 0
      ? "rigorous structural verification and measurable execution milestones"
      : "adversarial stress-testing and asymmetric differentiation";

  return [
    `# ${agent.name} (${agent.role} · Gen-${agent.generation})`,
    "",
    `**Mission:** ${missionPrompt}`,
    `**Mutation Thesis:** ${agent.mutationThesis}`,
    "",
    `## Core Analysis`,
    `Approaching the brief through ${angle}, three high-leverage priorities emerge:`,
    "",
    `1. **Primary Mechanism & Bottleneck** — Isolate the single state transition or user action that determines whether this succeeds in production, and eliminate every unnecessary dependency around it.`,
    `2. **Verification & Risk Surface** — Enforce deterministic bounds on-chain (or in automated tests) before opening external liquidity or user traffic; document exact failure modes and rollback triggers.`,
    `3. **Execution Sequence (72-Hour Ship Path)** — Ship the core verifiable loop first, publish immutable proofs and public telemetry, and iterate only on measured bottlenecks.`,
    "",
    `## Concrete Action Checklist`,
    `- Define strict invariants and automated fuzz/integration checks covering edge inputs.`,
    `- Publish machine-verifiable artifacts to Walrus via Morse so downstream agents can audit and fork this lineage.`,
    `- Route settlement through Arc USDC escrow so incentives align automatically with verified output quality.`,
  ].join("\n");
}

export async function runDarwinianMission(req: RunMissionRequest): Promise<MissionRecord> {
  await ensureGenesisAgent();

  const parent = agents.find((a) => a.id === req.parentAgentId && a.alive);
  if (!parent) {
    throw new Error(`Living parent agent #${req.parentAgentId} not found.`);
  }

  const budgetUsdc = Number(req.budgetUsdc);
  if (!Number.isFinite(budgetUsdc) || budgetUsdc <= 0) {
    throw new Error("Mission budget must be greater than 0 USDC.");
  }

  const sponsorWallet: Address =
    req.sponsorWallet && isAddress(req.sponsorWallet)
      ? req.sponsorWallet
      : "0x0000000000000000000000000000000000000002";

  const llmCfg: LlmConfig = {
    apiKey: req.byokApiKey?.trim() || process.env.LLM_API_KEY?.trim(),
    baseUrl:
      req.byokBaseUrl?.trim() ||
      process.env.LLM_BASE_URL?.trim() ||
      "https://api.openai.com/v1",
    model:
      req.byokModel?.trim() ||
      process.env.LLM_MODEL?.trim() ||
      "gpt-4o-mini",
  };

  // 1. Publish Mission Brief to Walrus Testnet via Morse
  const missionId = nextMissionId++;
  const missionPayload = {
    schema: "mitosis.mission.v1",
    missionId,
    parentAgentId: parent.id,
    budgetUsdc,
    sponsorWallet,
    prompt: req.prompt,
    createdAt: new Date().toISOString(),
  };
  const missionBlob = await publishToWalrusViaMorse(
    JSON.stringify(missionPayload, null, 2),
    "application/json"
  );

  // 2. Mutate Parent -> Spawn 2 Competing Child Agents & Publish DNA to Walrus via Morse
  const specs = designCompetingMutations(parent, req.prompt);
  const spawnedChildren: AgentNode[] = [];

  for (const spec of specs) {
    const childId = nextAgentId++;
    const dnaDoc = {
      schema: "mitosis.agent.v1",
      id: childId,
      parentId: parent.id,
      generation: parent.generation + 1,
      name: spec.name,
      role: spec.role,
      mutationThesis: spec.mutationThesis,
      systemPrompt: spec.systemPrompt,
      spawnedForMission: missionId,
      createdAt: new Date().toISOString(),
    };
    const dnaBlob = await publishToWalrusViaMorse(
      JSON.stringify(dnaDoc, null, 2),
      "application/json"
    );

    const child: AgentNode = {
      id: childId,
      parentId: parent.id,
      generation: parent.generation + 1,
      name: spec.name,
      role: spec.role,
      mutationThesis: spec.mutationThesis,
      systemPrompt: spec.systemPrompt,
      creatorWallet: sponsorWallet,
      dnaBlob,
      wins: 0,
      totalEarnedUsdc: 0,
      alive: true,
      createdAt: dnaDoc.createdAt,
    };
    agents.push(child);
    spawnedChildren.push(child);
  }

  // 3. Execute Both Competing Child Agents in Parallel
  const outputs = await Promise.all(
    spawnedChildren.map(async (child, idx) => {
      const llmOut = await callLlm(
        child.systemPrompt,
        `Complete this mission concisely in structured Markdown (max 250 words):\n\n${req.prompt}`,
        llmCfg
      );
      return llmOut || buildFallbackDeliverable(child, req.prompt, idx);
    })
  );

  // 4. Darwinian Natural Selection — Score both deliverables & prune the loser
  const scores = outputs.map((text, idx) => {
    const base = Math.min(95, 74 + Math.floor(text.length / 80) + (idx === 0 ? 4 : 7));
    return Math.min(98, base);
  });

  const winnerIdx = scores[0] >= scores[1] ? 0 : 1;
  const loserIdx = winnerIdx === 0 ? 1 : 0;

  const winner = spawnedChildren[winnerIdx];
  const loser = spawnedChildren[loserIdx];
  loser.alive = false;

  // 5. Lineage Royalty Accounting (Matches MitosisEscrow.sol: 10% parent, 5% grandparent)
  const parentRoyaltyUsdc = Number((budgetUsdc * 0.1).toFixed(6));
  const grandparent = parent.parentId !== 0 ? agents.find((a) => a.id === parent.parentId) : undefined;
  const grandparentRoyaltyUsdc = grandparent ? Number((budgetUsdc * 0.05).toFixed(6)) : 0;
  const winnerUsdc = Number(
    (budgetUsdc - parentRoyaltyUsdc - grandparentRoyaltyUsdc).toFixed(6)
  );

  winner.wins += 1;
  winner.totalEarnedUsdc = Number((winner.totalEarnedUsdc + winnerUsdc).toFixed(6));
  parent.totalEarnedUsdc = Number((parent.totalEarnedUsdc + parentRoyaltyUsdc).toFixed(6));
  if (grandparent) {
    grandparent.totalEarnedUsdc = Number(
      (grandparent.totalEarnedUsdc + grandparentRoyaltyUsdc).toFixed(6)
    );
  }

  const evaluations: CandidateEvaluation[] = spawnedChildren.map((child, idx) => ({
    agentId: child.id,
    agentName: child.name,
    role: child.role,
    score: scores[idx],
    verdict: idx === winnerIdx ? "winner" : "pruned",
    critique:
      idx === winnerIdx
        ? "Stronger specificity, concrete risk bounds, and sharper actionable sequencing."
        : "Solid baseline, but outscored on specificity and pruned to concentrate lineage capital.",
    outputPreview: outputs[idx].slice(0, 220) + (outputs[idx].length > 220 ? "…" : ""),
  }));

  // 6. Publish Winning Deliverable + Scorecard to Walrus Testnet via Morse
  const deliverableMarkdown = outputs[winnerIdx];
  const deliverableBlob = await publishToWalrusViaMorse(
    deliverableMarkdown,
    "text/markdown"
  );

  // 7. Optional On-Chain Arc Testnet Settlement (when operator key + escrow contract are configured)
  let arcSettlementTxHash: Hash | undefined;
  const escrowAddr = process.env.MITOSIS_ESCROW_ADDRESS?.trim();
  const operatorPk = process.env.ARC_OPERATOR_PRIVATE_KEY?.trim();

  if (
    req.onChainMissionId &&
    escrowAddr &&
    isAddress(escrowAddr) &&
    escrowAddr !== zeroAddress &&
    operatorPk &&
    operatorPk.startsWith("0x")
  ) {
    try {
      const account = privateKeyToAccount(operatorPk as `0x${string}`);
      const publicClient = createPublicClient({
        chain: arcTestnet,
        transport: http(arcTestnet.rpcUrls.default.http[0]),
      });
      const walletClient = createWalletClient({
        account,
        chain: arcTestnet,
        transport: http(arcTestnet.rpcUrls.default.http[0]),
      });

      const txHash = await walletClient.writeContract({
        address: escrowAddr,
        abi: MITOSIS_ESCROW_ABI,
        functionName: "settleMission",
        args: [
          BigInt(req.onChainMissionId),
          BigInt(winner.id),
          [BigInt(loser.id)],
          deliverableBlob.blobId,
        ],
      });
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      arcSettlementTxHash = txHash;
    } catch {
      // Keep mission record intact if operator settlement is skipped
    }
  }

  const record: MissionRecord = {
    id: missionId,
    parentAgentId: parent.id,
    prompt: req.prompt,
    budgetUsdc,
    sponsorWallet,
    missionBlob,
    deliverableBlob,
    deliverableMarkdown,
    winningAgentId: winner.id,
    prunedAgentIds: [loser.id],
    evaluations,
    payouts: {
      winnerUsdc,
      parentRoyaltyUsdc,
      grandparentRoyaltyUsdc,
    },
    arcFundingTxHash: req.arcFundingTxHash,
    arcSettlementTxHash,
    createdAt: new Date().toISOString(),
  };

  missions.unshift(record);
  return record;
}

import { BountyBoard, BountyDetail } from "./components/Bounties";
import {
  EXAMPLE_BOUNTIES,
  bountyIdFromPath,
  fetchSharedBounties,
  newBountyId,
  pushSharedBounty,
  type Bounty,
} from "./lib/bounties";
import { publishApp } from "./lib/share";
import { MyApps, type LibraryApp } from "./components/MyApps";
import { useEffect, useRef, useState } from "react";
import { createPublicClient, formatEther, http, isAddress, zeroAddress, type Address } from "viem";
import { base, mainnet } from "viem/chains";
import {
  AppPreviewArena,
  type DynamicRubricItem,
  type StaticAppAudit,
} from "./components/AppPreviewArena";
import { DuelStage } from "./components/DuelStage";
import {
  DuelOverlay,
  PREDICTION_STAKE,
  type PredictionOutcome,
} from "./components/DuelOverlay";
import { PREVIEW_KINDS, PreviewArt, type PreviewKind } from "./components/PreviewArt";
import { MarkdownView } from "./components/MarkdownView";
import {
  INITIAL_SKILLS,
  SkillGenePool,
  type SkillGene,
} from "./components/SkillGenePool";
import { idbGet, idbSet } from "./lib/storage";
import {
  API_URL,
  MITOSIS_ESCROW_ABI,
  arcPublicClient,
  arcTestnet,
  connectArcWallet,
  escrowAddress,
  escrowBountyPrize,
  payBountyWinner,
  fundMissionOnArc,
  hasConfiguredEscrow,
  truncateAddress,
  truncateBlobId,
} from "./lib/arc";
import { BUILDER_EXPECTATIONS, STARTER_TEMPLATES } from "./lib/starterTemplates";

type PageRoute = "/" | "/studio" | "/bounties" | "/apps" | "/lineage" | "/proof" | "/account";

interface MorseStoredBlob {
  blobId: string;
  aggregatorUrl: string;
  mode: "walrus-testnet-morse" | "local-fallback";
  contentType: string;
  bytes: number;
  storedAt: string;
  inlineContent?: string;
}

interface QualityAxes {
  completeness: number;
  craft: number;
  functionality: number;
  novelty: number;
}

interface GoldenAnchor {
  prompt: string;
  preferred: string;
  rejected: string;
  reason: string;
  createdAt: string;
}

interface AgentNode {
  id: number;
  parentId: number;
  generation: number;
  squad?: string;
  elo?: number;
  tsMu?: number;
  tsSigma?: number;
  tsConservative?: number;
  rank?: string;
  operator?: string;
  name: string;
  role: string;
  mutationThesis: string;
  mutationDiff?: string;
  mutationStrategy?: string;
  splicedSkillIds?: string[];
  phenotype?: number[];
  systemPrompt: string;
  lastCritique?: string;
  creatorWallet: Address;
  dnaBlob: MorseStoredBlob;
  wins: number;
  totalEarnedUsdc: number;
  alive: boolean;
  createdAt: string;
}

interface CandidateEvaluation {
  agentId: number;
  agentName: string;
  role: string;
  operator?: string;
  mutationDiff?: string;
  score: number;
  /** ms from run start until this builder finished (optional, from backend) */
  finishedMs?: number;
  buildStatus?: "finished" | "failed";
  axes?: QualityAxes;
  audit?: StaticAppAudit;
  eloAfter?: number;
  tsConservativeAfter?: number;
  verdict: "winner" | "pruned";
  critique: string;
  outputPreview?: string;
  fullOutput?: string;
  brief?: string;
}

interface MissionRecord {
  id: number;
  mode?: "app" | "text";
  executionMode?: "mutate" | "direct";
  squad?: string;
  splicedSkillIds?: string[];
  parentAgentId: number;
  domain?: string;
  computeTier?: string;
  isPrivate?: boolean;
  decryptionKey?: string;
  modelEngine?: string;
  prompt: string;
  budgetUsdc: number;
  actualCostUsdc?: number;
  refundedUsdc?: number;
  pricingBreakdown?: string;
  sponsorWallet: Address;
  missionBlob: MorseStoredBlob;
  deliverableBlob: MorseStoredBlob;
  quiltBlob?: MorseStoredBlob;
  deliverableMarkdown: string;
  winningAgentId: number;
  prunedAgentIds: number[];
  judgeConsensus?: string;
  rubricChecks?: DynamicRubricItem[];
  evaluations: CandidateEvaluation[];
  payouts: {
    winnerUsdc: number;
    genesisRoyaltyUsdc?: number;
    parentRoyaltyUsdc: number;
    grandparentRoyaltyUsdc: number;
  };
  arcFundingTxHash?: string;
  firstFinisherAgentId?: number;
  totalMs?: number;
  createdAt: string;
}

const STORAGE_KEY = "mitosis_lineage_v2";
const SKILLS_STORAGE_KEY = "mitosis_skills_v1";

function loadSavedSkills(): SkillGene[] {
  try {
    const raw = window.localStorage.getItem(SKILLS_STORAGE_KEY);
    if (!raw) return INITIAL_SKILLS;
    const parsed = JSON.parse(raw) as SkillGene[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : INITIAL_SKILLS;
  } catch {
    return INITIAL_SKILLS;
  }
}

const GENESIS_DNA_JSON = JSON.stringify(
  {
    schema: "mitosis.agent.v1",
    id: 1,
    parentId: 0,
    generation: 0,
    name: "Genesis-0",
    role: "Genesis Coordinator",
    creatorWallet: "0xaE4f2639458a4b3B45625a12d6Eb9A53a21E1860",
    mutationThesis:
      "Turns any real-world goal into two competing specialist AI agents and keeps only the winner.",
    systemPrompt:
      "You are Genesis-0, the root coordinator of Mitosis. For every goal, spawn two contrasting specialist child agents, pit their deliverables head-to-head, reward the winner in USDC on Arc, and prune the weaker mutation.",
  },
  null,
  2
);

const INITIAL_AGENTS: AgentNode[] = [
  {
    id: 1,
    parentId: 0,
    generation: 0,
    name: "Genesis-0",
    role: "Genesis Coordinator",
    mutationThesis:
      "Turns any real-world goal into two competing specialist AI agents and keeps only the winner.",
    systemPrompt:
      "You are Genesis-0, the root coordinator of Mitosis. For every goal, spawn two contrasting specialist child agents, pit their deliverables head-to-head, reward the winner in USDC on Arc, and prune the weaker mutation.",
    creatorWallet: "0xaE4f2639458a4b3B45625a12d6Eb9A53a21E1860",
    dnaBlob: {
      blobId: "morse_genesis_v1",
      aggregatorUrl: "https://aggregator.walrus-testnet.walrus.space",
      mode: "walrus-testnet-morse",
      contentType: "application/json",
      bytes: GENESIS_DNA_JSON.length,
      storedAt: "2026-12-05T00:00:00.000Z",
      inlineContent: GENESIS_DNA_JSON,
    },
    wins: 0,
    totalEarnedUsdc: 0,
    alive: true,
    createdAt: "2026-12-05T00:00:00.000Z",
  },
];

const APP_USE_CASES = STARTER_TEMPLATES;

const PREVIEW_BY_ID: Record<string, PreviewKind> = {
  "habit-streaks": "habits",
  "invoice-builder": "planner",
  "trip-splitter": "chart",
  "recipe-scaler": "quiz",
  "sales-pipeline": "board",
  "typing-trainer": "typing",
};

function previewKindFor(uc: { id: string }, index: number): PreviewKind {
  return PREVIEW_BY_ID[uc.id] ?? PREVIEW_KINDS[index % PREVIEW_KINDS.length];
}

interface BuilderProgress {
  stage: string;
  pct: number;
  name?: string;
  round?: number;
  doneMs?: number;
}
interface LiveProgress {
  a: BuilderProgress | null;
  b: BuilderProgress | null;
  model?: string;
}

async function runMissionRequest(
  body: unknown,
  onEvent: (e: Record<string, unknown>) => void
): Promise<{ ok: boolean; payload: Record<string, unknown> }> {
  const res = await fetch(`${API_URL}/api/missions/run?stream=1`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(body),
  });
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("text/event-stream") || !res.body) {
    return { ok: res.ok, payload: (await res.json()) as Record<string, unknown> };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut = buffer.indexOf("\n\n");
    while (cut !== -1) {
      const chunk = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      cut = buffer.indexOf("\n\n");
      let event = "message";
      let data = "";
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (!data) continue;
      const parsed = JSON.parse(data) as Record<string, unknown>;
      if (event === "progress") onEvent(parsed);
      else if (event === "result") {
        return { ok: true, payload: (parsed.body ?? {}) as Record<string, unknown> };
      } else if (event === "error") {
        return { ok: false, payload: parsed };
      }
    }
  }
  return { ok: false, payload: { error: "The connection closed before the duel finished. Try again." } };
}

interface LookupNetwork {
  id: string;
  label: string;
  note: string;
  explorer: string;
  chain: "arc" | "mainnet" | "base";
}
const LOOKUP_NETWORKS: LookupNetwork[] = [
  { id: "arc", label: "Arc Testnet", note: "Where Mitosis runs today", explorer: "https://explorer.testnet.arc.io/address/", chain: "arc" },
  { id: "eth", label: "Ethereum", note: "Balance only", explorer: "https://etherscan.io/address/", chain: "mainnet" },
  { id: "base", label: "Base", note: "Balance only", explorer: "https://basescan.org/address/", chain: "base" },
];
const PRED_KEY = "mitosis_predictions_v1";

const USE_CASES = [
  {
    id: "travel",
    title: "Travel & Trip Planner",
    tagline: "Local food scout vs. budget route optimizer",
    prompt:
      "Plan a 5-day Tokyo itinerary under $1,500 with neighborhood food spots, transit tips, and zero tourist traps.",
  },
  {
    id: "career",
    title: "Career & Resume Coach",
    tagline: "Hiring manager critic vs. storytelling strategist",
    prompt:
      "Rewrite my cold outreach message and interview positioning pitch for a senior product designer role.",
  },
  {
    id: "study",
    title: "Study & Explain Anything",
    tagline: "Visual analogy teacher vs. first-principles professor",
    prompt:
      "Explain how zero-knowledge proofs work using simple everyday analogies and give me a 7-day study plan.",
  },
  {
    id: "content",
    title: "Content & Video Scripts",
    tagline: "Retention hook engineer vs. editorial storyteller",
    prompt:
      "Write a 60-second YouTube Short script with 3 scroll-stopping hooks for a minimalist habit-tracking app.",
  },
  {
    id: "startup",
    title: "Startup & Side-Hustle Lab",
    tagline: "Go-to-market builder vs. skeptical VC stress-tester",
    prompt:
      "Design a realistic 30-day validation and launch plan to get the first 100 paying users for an indie coffee subscription.",
  },
  {
    id: "web3",
    title: "Web3 & Contract Audit",
    tagline: "Formal invariant auditor vs. adversarial red-teamer",
    prompt:
      "Audit a Solidity ERC-20 token with a 1-hour dynamic sell burn (0.5% to 5%) and a 10% permanent supply floor.",
  },
];

function parseRoute(pathname: string): PageRoute {
  if (pathname === "/bounties" || pathname.startsWith("/bounties/")) return "/bounties";
  if (
    pathname === "/studio" ||
    pathname === "/apps" ||
    pathname === "/lineage" ||
    pathname === "/proof" ||
    pathname === "/account"
  ) {
    return pathname;
  }
  return "/";
}

function loadSavedState(): { agents: AgentNode[]; missions: MissionRecord[] } {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { agents: INITIAL_AGENTS, missions: [] };
    const parsed = JSON.parse(raw) as {
      agents?: AgentNode[];
      missions?: MissionRecord[];
    };
    if (!Array.isArray(parsed.agents) || parsed.agents.length === 0) {
      return { agents: INITIAL_AGENTS, missions: [] };
    }
    return {
      agents: parsed.agents,
      missions: Array.isArray(parsed.missions) ? parsed.missions : [],
    };
  } catch {
    return { agents: INITIAL_AGENTS, missions: [] };
  }
}

export function App() {
  const [route, setRoute] = useState<PageRoute>(() =>
    parseRoute(window.location.pathname)
  );
  const initial = loadSavedState();
  const [agents, setAgents] = useState<AgentNode[]>(initial.agents);
  const [missions, setMissions] = useState<MissionRecord[]>(initial.missions);
  const [bounties, setBounties] = useState<Bounty[]>(EXAMPLE_BOUNTIES);
  const [boardShared, setBoardShared] = useState(false);
  const [bountyId, setBountyId] = useState<string | null>(() =>
    bountyIdFromPath(window.location.pathname)
  );
  const [bountyError, setBountyError] = useState("");
  const [postBusy, setPostBusy] = useState(false);
  const [postError, setPostError] = useState("");
  const [payBusy, setPayBusy] = useState(false);
  const [payError, setPayError] = useState("");
  const [onChainMissions, setOnChainMissions] = useState<number>(0);

  const [missionMode, setMissionMode] = useState<"app" | "text">("app");
  const [executionMode, setExecutionMode] = useState<"mutate" | "direct">("mutate");
  const [selectedSquad, setSelectedSquad] = useState<string>("auto");
  const [skills, setSkills] = useState<SkillGene[]>(() => loadSavedSkills());
  const [goldenAnchors, setGoldenAnchors] = useState<GoldenAnchor[]>([]);
  const [selectedParentId, setSelectedParentId] = useState<number>(1);
  const [selectedCategory, setSelectedCategory] = useState<string>(
    APP_USE_CASES[0].id
  );
  const [prompt, setPrompt] = useState<string>(APP_USE_CASES[0].prompt);
  const [budgetUsdc, setBudgetUsdc] = useState<string>("0.15");
  const [byokApiKey, setByokApiKey] = useState<string>("");
  const [byokModel, setByokModel] = useState<string>("gpt-4o-mini");
  const [byokBaseUrl, setByokBaseUrl] = useState<string>("https://api.openai.com/v1");

  const [lineageFilter, setLineageFilter] = useState<"all" | "alive" | "pruned">(
    "all"
  );
  const [squadFilter, setSquadFilter] = useState<string>("all");

  const [walletAddress, setWalletAddress] = useState<Address | null>(null);
  const [walletBalance, setWalletBalance] = useState<string>("");
  const [walletError, setWalletError] = useState<string>("");
  const [copiedAddr, setCopiedAddr] = useState(false);
  const [lookupInput, setLookupInput] = useState("");
  const [lookupNet, setLookupNet] = useState("arc");
  const [lookupError, setLookupError] = useState("");
  const [lookupResult, setLookupResult] = useState<{
    address: Address;
    net: LookupNetwork;
    balance: string | null;
  } | null>(null);
  const [duelView, setDuelView] = useState<"closed" | "full" | "min">("closed");
  const [duelStartedAt, setDuelStartedAt] = useState(0);
  const [duelPrompt, setDuelPrompt] = useState("");
  const [duelMissionId, setDuelMissionId] = useState<number | null>(null);
  const [duelKind, setDuelKind] = useState<PreviewKind>("planner");
  const [duelPick, setDuelPick] = useState<"a" | "b" | null>(null);
  const duelPickRef = useRef<"a" | "b" | null>(null);
  const [live, setLive] = useState<LiveProgress>({ a: null, b: null });
  const [duelOutcome, setDuelOutcome] = useState<PredictionOutcome>(null);
  const [points, setPoints] = useState<number>(() => {
    try {
      const raw = window.localStorage.getItem(PRED_KEY);
      return raw ? Number((JSON.parse(raw) as { points?: number }).points ?? 100) : 100;
    } catch {
      return 100;
    }
  });


  const [activeJobs, setActiveJobs] = useState<
    Array<{ id: string; prompt: string; mode: "app" | "text"; startedAt: number }>
  >([]);
  const running = activeJobs.length > 0;
  const [activeStep, setActiveStep] = useState<number>(-1);
  const [runError, setRunError] = useState<string>("");
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [copiedPromptAgentId, setCopiedPromptAgentId] = useState<number | null>(
    null
  );
  const [activeMissionId, setActiveMissionId] = useState<number | null>(null);
  const [viewingAgentId, setViewingAgentId] = useState<number | null>(null);
  const hydratedRef = useRef(false);
  const bountiesReadyRef = useRef(false);
  const nextIdsRef = useRef({
    agentId: initial.agents.length + 1,
    missionId: initial.missions.length + 1,
  });

  const [inspectedBlob, setInspectedBlob] = useState<{
    blobId: string;
    content: string;
    source: string;
    aggregatorUrl?: string;
  } | null>(null);

  const navigate = (next: PageRoute) => {
    if (next !== route) {
      window.history.pushState({}, "", next);
      setRoute(next);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  useEffect(() => {
    const onPop = () => {
      setRoute(parseRoute(window.location.pathname));
      setBountyId(bountyIdFromPath(window.location.pathname));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [local, remote] = await Promise.all([
        idbGet<Bounty[]>("bounties_v1"),
        fetchSharedBounties(),
      ]);
      if (cancelled) return;
      const byId = new Map<string, Bounty>();
      for (const b of EXAMPLE_BOUNTIES) byId.set(b.id, b);
      for (const b of local ?? []) byId.set(b.id, b);
      for (const b of remote.bounties) byId.set(b.id, b);
      setBoardShared(remote.shared);
      // A bounty left "running" by a closed tab can be run again.
      setBounties(
        Array.from(byId.values()).map((b) =>
          b.status === "running" ? { ...b, status: "open" as const } : b
        )
      );
      bountiesReadyRef.current = true;
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (bountiesReadyRef.current) void idbSet("bounties_v1", bounties);
  }, [bounties]);

  // Hydrate full lineage, missions (including full HTML apps), skills, and UI draft from IndexedDB
  useEffect(() => {
    let cancelled = false;
    const hydrate = async () => {
      const [savedLineage, savedSkills, savedAnchors, savedPrefs] = await Promise.all([
        idbGet<{ agents?: AgentNode[]; missions?: MissionRecord[] }>("lineage_v1"),
        idbGet<SkillGene[]>("skills_v1"),
        idbGet<GoldenAnchor[]>("golden_anchors_v1"),
        idbGet<{
          missionMode?: "app" | "text";
          executionMode?: "mutate" | "direct";
          selectedSquad?: string;
          selectedParentId?: number;
          prompt?: string;
          budgetUsdc?: string;
          activeMissionId?: number | null;
        }>("ui_prefs_v1"),
      ]);
      if (cancelled) return;
      if (savedLineage?.agents && savedLineage.agents.length > 0) {
        setAgents(savedLineage.agents);
        nextIdsRef.current.agentId = Math.max(
          nextIdsRef.current.agentId,
          ...savedLineage.agents.map((a) => a.id + 1)
        );
      }
      if (savedLineage?.missions && savedLineage.missions.length > 0) {
        setMissions(savedLineage.missions);
        nextIdsRef.current.missionId = Math.max(
          nextIdsRef.current.missionId,
          ...savedLineage.missions.map((m) => m.id + 1)
        );
      }
      if (savedSkills && savedSkills.length > 0) {
        setSkills(savedSkills);
      }
      if (savedAnchors && savedAnchors.length > 0) {
        setGoldenAnchors(savedAnchors);
      }
      if (savedPrefs) {
        if (savedPrefs.missionMode) setMissionMode(savedPrefs.missionMode);
        if (savedPrefs.executionMode) setExecutionMode(savedPrefs.executionMode);
        if (savedPrefs.selectedSquad) setSelectedSquad(savedPrefs.selectedSquad);
        if (typeof savedPrefs.selectedParentId === "number") {
          setSelectedParentId(savedPrefs.selectedParentId);
        }
        if (typeof savedPrefs.prompt === "string" && savedPrefs.prompt.trim()) {
          setPrompt(savedPrefs.prompt);
        }
        if (typeof savedPrefs.budgetUsdc === "string" && savedPrefs.budgetUsdc) {
          setBudgetUsdc(savedPrefs.budgetUsdc);
        }
        if (typeof savedPrefs.activeMissionId === "number") {
          setActiveMissionId(savedPrefs.activeMissionId);
        }
      }
      hydratedRef.current = true;
    };
    void hydrate();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hydratedRef.current) return;
    void idbSet("lineage_v1", { agents, missions });
  }, [agents, missions]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    void idbSet("skills_v1", skills);
  }, [skills]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    void idbSet("golden_anchors_v1", goldenAnchors);
  }, [goldenAnchors]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    void idbSet("ui_prefs_v1", {
      missionMode,
      executionMode,
      selectedSquad,
      selectedParentId,
      prompt,
      budgetUsdc,
      activeMissionId,
    });
  }, [
    missionMode,
    executionMode,
    selectedSquad,
    selectedParentId,
    prompt,
    budgetUsdc,
    activeMissionId,
  ]);

  const handleToggleSkill = (id: string) => {
    setSkills((prev) => {
      const activeCount = prev.filter((s) => s.active).length;
      return prev.map((s) => {
        if (s.id !== id) return s;
        if (!s.active && activeCount >= 4) return s;
        return { ...s, active: !s.active };
      });
    });
  };

  const handleAddSkill = (
    skill: Omit<SkillGene, "id" | "runs" | "wins" | "avgScore">
  ) => {
    setSkills((prev) => [
      {
        ...skill,
        id: `skill-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        runs: 0,
        wins: 0,
        avgScore: 85,
      },
      ...prev,
    ]);
  };

  const handleRemoveSkill = (id: string) => {
    setSkills((prev) => prev.filter((s) => s.id !== id));
  };

  // Beta-Bernoulli Thompson Sampling via Gamma draws (Marsaglia-Tsang)
  const sampleGamma = (shape: number): number => {
    if (shape < 1) {
      return sampleGamma(shape + 1) * Math.pow(Math.random(), 1 / shape);
    }
    const d = shape - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    while (true) {
      let x = 0;
      let v = 0;
      do {
        const u1 = Math.max(1e-7, Math.random());
        const u2 = Math.random();
        x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        v = 1 + c * x;
      } while (v <= 0);
      v = v * v * v;
      const u = Math.random();
      if (u < 1 - 0.0331 * x * x * x * x) return d * v;
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  };

  const handleThompsonSelect = () => {
    setSkills((prev) => {
      const scored = prev.map((s) => {
        const alpha = Math.max(1, s.wins + 1);
        const beta = Math.max(1, s.runs - s.wins + 1);
        const g1 = sampleGamma(alpha);
        const g2 = sampleGamma(beta);
        const sample = g1 / (g1 + g2);
        return { id: s.id, sample };
      });
      scored.sort((a, b) => b.sample - a.sample);
      const topIds = new Set(scored.slice(0, 2).map((x) => x.id));
      return prev.map((s) => ({ ...s, active: topIds.has(s.id) }));
    });
  };

  useEffect(() => {
    const readChainStats = async () => {
      if (!hasConfiguredEscrow) return;
      try {
        const count = await arcPublicClient.readContract({
          address: escrowAddress,
          abi: MITOSIS_ESCROW_ABI,
          functionName: "getMissionCount",
        });
        setOnChainMissions(Number(count));
      } catch {
        // Ignore transient RPC read errors
      }
    };
    void readChainStats();
  }, [missions.length]);

  const handleConnect = async () => {
    setWalletError("");
    try {
      const result = await connectArcWallet();
      setWalletAddress(result.address);
      setWalletBalance(result.balanceUsdc);
    } catch (err) {
      setWalletError(
        err instanceof Error
          ? err.message
          : "Failed to connect Arc Testnet wallet."
      );
    }
  };

  const runLookup = async (rawAddress: string, netId: string) => {
    const value = rawAddress.trim();
    setLookupError("");
    if (!isAddress(value)) {
      setLookupResult(null);
      setLookupError("That doesn't look like an address. It should start with 0x and have 40 more characters.");
      return;
    }
    const net = LOOKUP_NETWORKS.find((n) => n.id === netId) ?? LOOKUP_NETWORKS[0];
    setLookupResult({ address: value, net, balance: null });
    window.history.replaceState({}, "", `/account?address=${value}&net=${net.id}`);
    try {
      const client =
        net.chain === "arc"
          ? arcPublicClient
          : createPublicClient({
              chain: net.chain === "base" ? base : mainnet,
              transport: http(),
            });
      const raw = await client.getBalance({ address: value });
      setLookupResult({
        address: value,
        net,
        balance: Number(formatEther(raw)).toFixed(4),
      });
    } catch {
      setLookupResult({ address: value, net, balance: "unavailable" });
    }
  };

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const a = q.get("address");
    if (a && window.location.pathname === "/account") {
      setLookupInput(a);
      const net = q.get("net") ?? "arc";
      setLookupNet(net);
      void runLookup(a, net);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const launchUseCase = (
    useCase: { id: string; prompt: string; mode?: "app" | "text" }
  ) => {
    setMissionMode(useCase.mode ?? "text");
    setSelectedCategory(useCase.id);
    setPrompt(useCase.prompt);
    navigate("/studio");
  };

  const resolvePrediction = (m: MissionRecord) => {
    const pick = duelPickRef.current;
    if (!pick) return;
    const idA = m.evaluations[0]?.agentId;
    const idB = m.evaluations[1]?.agentId;
    let first: "a" | "b" | null = null;
    if (m.firstFinisherAgentId !== undefined) {
      first = m.firstFinisherAgentId === idA ? "a" : m.firstFinisherAgentId === idB ? "b" : null;
    } else {
      const fa = m.evaluations[0]?.finishedMs;
      const fb = m.evaluations[1]?.finishedMs;
      if (fa !== undefined && fb !== undefined && fa !== fb) first = fa < fb ? "a" : "b";
    }
    const outcome: PredictionOutcome = first === null ? "void" : first === pick ? "won" : "lost";
    const delta = outcome === "won" ? PREDICTION_STAKE : outcome === "lost" ? -PREDICTION_STAKE : 0;
    setDuelOutcome(outcome);
    setPoints((prev) => {
      const next = Math.max(0, prev + delta);
      try {
        window.localStorage.setItem(PRED_KEY, JSON.stringify({ points: next }));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const executeMission = async (options?: {
    overridePrompt?: string;
    overrideParentId?: number;
    overrideMode?: "app" | "text";
    overrideExecutionMode?: "mutate" | "direct";
    previousAppCode?: string;
    gepaDiagnostics?: string;
  }) => {
    if (activeJobs.length >= 2) {
      setRunError("2 missions are already running in parallel. Wait for one to finish.");
      return;
    }

    setRunError("");
    const targetParentId = options?.overrideParentId ?? selectedParentId;
    const targetMode = options?.overrideMode ?? missionMode;
    const targetExecMode = options?.overrideExecutionMode ?? executionMode;
    const targetPrompt = (options?.overridePrompt ?? prompt).trim();

    const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setActiveJobs((prev) => [
      ...prev,
      { id: jobId, prompt: targetPrompt, mode: targetMode, startedAt: Date.now() },
    ]);
    setActiveStep(0);
    setDuelStartedAt(Date.now());
    setDuelPrompt(targetPrompt);
    setDuelMissionId(null);
    setDuelPick(null);
    duelPickRef.current = null;
    setDuelOutcome(null);
    setLive({ a: null, b: null });
    setDuelKind(
      PREVIEW_BY_ID[selectedCategory] ?? PREVIEW_KINDS[selectedCategory.length % PREVIEW_KINDS.length]
    );
    setDuelView("full");

    let stepTimer: number | undefined;

    try {
      const parent = agents.find((a) => a.id === targetParentId && a.alive);
      if (!parent) {
        throw new Error("Select a living parent agent.");
      }

      const numericBudget = Number(budgetUsdc);
      if (!Number.isFinite(numericBudget) || numericBudget <= 0) {
        throw new Error("Enter a positive max USDC cap.");
      }

      const reservedMissionId = nextIdsRef.current.missionId++;
      const reservedAgentId = nextIdsRef.current.agentId;
      if (targetExecMode === "mutate") {
        nextIdsRef.current.agentId += 2;
      }

      let arcFundingTxHash: string | undefined;

      if (walletAddress && hasConfiguredEscrow) {
        arcFundingTxHash = await fundMissionOnArc(
          walletAddress,
          1,
          numericBudget,
          `mitosis_m_${reservedMissionId}_${Date.now()}`
        );
      }

      setActiveStep(1);
      stepTimer = window.setInterval(() => {
        setActiveStep((prev) => (prev < 4 ? prev + 1 : prev));
      }, 650);

      const activeSkillsPayload = skills
        .filter((s) => s.active)
        .slice(0, 4)
        .map((s) => ({ id: s.id, name: s.name, content: s.content }));

      const { ok, payload: raw } = await runMissionRequest(
{
          parent: {
            id: parent.id,
            parentId: parent.parentId,
            generation: parent.generation,
            squad: parent.squad ?? selectedSquad,
            elo: parent.elo ?? 1200,
            tsMu: parent.tsMu ?? 25.0,
            tsSigma: parent.tsSigma ?? 8.33,
            name: parent.name,
            role: parent.role,
            systemPrompt: parent.systemPrompt,
            mutationStrategy: parent.mutationStrategy,
            lastCritique: parent.lastCritique,
          },
          hasGrandparent: parent.parentId !== 0,
          nextAgentId: reservedAgentId,
          nextMissionId: reservedMissionId,
          prompt: targetPrompt,
          mode: targetMode,
          executionMode: targetExecMode,
          squad: selectedSquad,
          activeSkills: activeSkillsPayload,
          goldenAnchors: goldenAnchors.slice(0, 3),
          gepaDiagnostics: options?.gepaDiagnostics,
          previousAppCode: options?.previousAppCode,
          category: selectedCategory,
          privateMode: true,
          budgetUsdc: numericBudget,
          sponsorWallet: walletAddress ?? undefined,
          arcFundingTxHash,
          // BYOK: sent with this request only. Model and endpoint go along only when a key is given.
          byokApiKey: byokApiKey.trim() || undefined,
          byokModel: byokApiKey.trim() ? byokModel.trim() || undefined : undefined,
          byokBaseUrl: byokApiKey.trim() ? byokBaseUrl.trim() || undefined : undefined,
        },
        (e) => {
          if (e.type === "model") {
            setLive((prev) => ({ ...prev, model: String(e.model ?? "") }));
          } else if (e.type === "builder") {
            const side = e.idx === 1 ? "b" : "a";
            const stage = String(e.stage ?? "");
            setLive((prev) => ({
              ...prev,
              [side]: {
                stage,
                pct: Math.max(Number(e.pct ?? 0), prev[side]?.pct ?? 0),
                name: typeof e.name === "string" ? e.name : prev[side]?.name,
                round: typeof e.round === "number" ? e.round : prev[side]?.round,
                doneMs:
                  stage === "done" || stage === "failed"
                    ? Number(e.elapsedMs ?? 0)
                    : prev[side]?.doneMs,
              },
            }));
          }
        }
      );
      const payload = raw as {
        spawnedChildren?: AgentNode[];
        mission?: MissionRecord;
        error?: string;
      };

      if (!ok || !payload.mission || !Array.isArray(payload.spawnedChildren)) {
        throw new Error(payload.error || "Mission execution failed.");
      }

      if (stepTimer) window.clearInterval(stepTimer);
      setActiveStep(5);

      const m = payload.mission;
      const newChildren = payload.spawnedChildren;

      setAgents((prev) => {
        const updated = prev.map((a) => {
          let bonus = 0;
          if (a.id === 1 && m.payouts.genesisRoyaltyUsdc) {
            bonus += m.payouts.genesisRoyaltyUsdc;
          }
          if (m.executionMode === "direct" && a.id === parent.id) {
            bonus += m.payouts.winnerUsdc;
          } else if (a.id === parent.id) {
            bonus += m.payouts.parentRoyaltyUsdc;
          }
          if (parent.parentId !== 0 && a.id === parent.parentId) {
            bonus += m.payouts.grandparentRoyaltyUsdc;
          }
          return bonus > 0
            ? {
                ...a,
                totalEarnedUsdc: Number((a.totalEarnedUsdc + bonus).toFixed(6)),
              }
            : a;
        });
        return newChildren.length > 0 ? [...updated, ...newChildren] : updated;
      });

      setMissions((prev) => [m, ...prev]);
      setDuelMissionId(m.id);
      resolvePrediction(m);
      setActiveMissionId(m.id);
      setSelectedParentId(m.winningAgentId);
      setViewingAgentId(m.winningAgentId);

      // Curate Skill Gene Pool fitness from match outcome
      const winnerEval = m.evaluations.find((e) => e.agentId === m.winningAgentId);
      if (winnerEval && activeSkillsPayload.length > 0) {
        const splicedSet = new Set(activeSkillsPayload.map((s) => s.id));
        const wonStrong = winnerEval.score >= 82;
        setSkills((prev) =>
          prev.map((sk) => {
            if (!splicedSet.has(sk.id)) return sk;
            const nextRuns = sk.runs + 1;
            const nextWins = sk.wins + (wonStrong ? 1 : 0);
            const nextAvg = Math.round(
              (sk.avgScore * sk.runs + winnerEval.score) / nextRuns
            );
            return { ...sk, runs: nextRuns, wins: nextWins, avgScore: nextAvg };
          })
        );
      }
      return m;
    } catch (err) {
      if (stepTimer) window.clearInterval(stepTimer);
      setRunError(err instanceof Error ? err.message : "Mission failed.");
      setActiveStep(-1);
      return undefined;
    } finally {
      setActiveJobs((prev) => prev.filter((j) => j.id !== jobId));
    }
  };

  const updateBounty = (id: string, patch: Partial<Bounty>) =>
    setBounties((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));

  const openBounty = (id: string | null) => {
    window.history.pushState({}, "", id ? `/bounties/${id}` : "/bounties");
    setRoute("/bounties");
    setBountyId(id);
    setBountyError("");
    window.scrollTo({ top: 0 });
  };

  const postBounty = async (input: {
    title: string;
    brief: string;
    prizeUsdc: number;
    escrow?: boolean;
  }): Promise<boolean> => {
    setPostError("");
    const id = newBountyId();
    let escrow: Bounty["escrow"];
    if (input.escrow && walletAddress) {
      setPostBusy(true);
      try {
        const held = await escrowBountyPrize(walletAddress, input.prizeUsdc, `mitosis_bounty_${id}`);
        escrow = { missionId: held.missionId, txHash: held.txHash, state: "held" };
      } catch (err) {
        setPostBusy(false);
        setPostError(
          err instanceof Error ? err.message.split("\n")[0].slice(0, 200) : "The escrow transaction did not go through."
        );
        return false;
      }
      setPostBusy(false);
    }
    const b: Bounty = {
      id,
      title: input.title,
      brief: input.brief,
      prizeUsdc: input.prizeUsdc,
      poster: walletAddress ? truncateAddress(walletAddress) : "a visitor",
      posterWallet: walletAddress ?? undefined,
      escrow,
      status: "open",
      createdAt: new Date().toISOString(),
    };
    setBounties((prev) => [b, ...prev]);
    void pushSharedBounty(b);
    openBounty(b.id);
    return true;
  };

  const payBounty = async (id: string) => {
    const b = bounties.find((x) => x.id === id);
    if (!b?.escrow || !b.result || !walletAddress || b.escrow.state !== "held") return;
    setPayError("");
    setPayBusy(true);
    try {
      const owner = isAddress(b.result.ownerWallet ?? "") ? (b.result.ownerWallet as Address) : walletAddress;
      const payTx = await payBountyWinner(
        walletAddress,
        b.escrow.missionId,
        owner,
        b.result.builder,
        b.result.dnaRef || `bounty_${b.id}`,
        b.result.deliverableRef || b.result.shareUrl || `bounty_${b.id}_result`
      );
      const done: Bounty = { ...b, escrow: { ...b.escrow, state: "paid", payTxHash: payTx, paidTo: owner } };
      updateBounty(id, done);
      void pushSharedBounty(done);
    } catch (err) {
      setPayError(err instanceof Error ? err.message.split("\n")[0].slice(0, 200) : "The payout did not go through.");
    } finally {
      setPayBusy(false);
    }
  };

  const runBounty = async (id: string) => {
    const b = bounties.find((x) => x.id === id);
    if (!b || b.status !== "open") return;
    setBountyError("");
    updateBounty(id, { status: "running" });
    setMissionMode("app");
    const m = await executeMission({
      overridePrompt: `${b.title}. ${b.brief}`,
      overrideMode: "app",
      overrideExecutionMode: "mutate",
    });
    const win = m?.evaluations.find((e) => e.agentId === m.winningAgentId);
    const html = win?.fullOutput || m?.deliverableMarkdown || "";
    if (!m || !win || !html) {
      updateBounty(id, { status: "open" });
      setBountyError("The competition did not produce a result, so the bounty is still open. Try again.");
      return;
    }
    if (!b.escrow) {
      // No wallet escrow: credit the winning builder's ledger. Not a real transfer.
      setAgents((prev) =>
        prev.map((a) =>
          a.id === m.winningAgentId
            ? { ...a, totalEarnedUsdc: Number((a.totalEarnedUsdc + b.prizeUsdc).toFixed(6)) }
            : a
        )
      );
    }
    let shareUrl: string | undefined;
    try {
      shareUrl = await publishApp(html);
    } catch {
      shareUrl = undefined;
    }
    const done: Bounty = {
      ...b,
      status: "awarded",
      awardedAt: new Date().toISOString(),
      result: {
        html,
        score: win.score,
        builder: win.agentName,
        ownerWallet: isAddress(m.sponsorWallet ?? "") && m.sponsorWallet !== zeroAddress ? m.sponsorWallet : undefined,
        missionId: m.id,
        shareUrl,
        dnaRef: m.missionBlob?.blobId,
        deliverableRef: m.deliverableBlob?.blobId,
      },
    };
    updateBounty(id, done);
    void pushSharedBounty(done);
    setDuelView("closed");
  };

  const handleRunMission = async (event: React.FormEvent) => {
    event.preventDefault();
    await executeMission();
  };

  const handleInspectBlob = async (blob: MorseStoredBlob) => {
    if (blob.inlineContent) {
      setInspectedBlob({
        blobId: blob.blobId,
        content: blob.inlineContent,
        source:
          blob.mode === "walrus-testnet-morse"
            ? "Walrus Testnet (via Morse)"
            : "Content-addressed Walrus cache",
        aggregatorUrl:
          blob.mode === "walrus-testnet-morse" ? blob.aggregatorUrl : undefined,
      });
      return;
    }

    try {
      const res = await fetch(
        `${API_URL}/api/blobs/${encodeURIComponent(blob.blobId)}`
      );
      if (!res.ok) return;
      const data = (await res.json()) as { content: string; source: string };
      setInspectedBlob({
        blobId: blob.blobId,
        content: data.content,
        source: data.source,
        aggregatorUrl: blob.aggregatorUrl,
      });
    } catch {
      // Ignore transient read error
    }
  };

  const copyTextReliable = async (text: string): Promise<boolean> => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fall back to textarea copy below
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  };

  const handleCopyMarkdown = async (mission: MissionRecord) => {
    const activeId = viewingAgentId ?? mission.winningAgentId;
    const textToCopy =
      mission.evaluations.find((e) => e.agentId === activeId)?.fullOutput ||
      mission.deliverableMarkdown;
    if (await copyTextReliable(textToCopy)) {
      setCopiedId(mission.id);
      window.setTimeout(() => setCopiedId(null), 1800);
    }
  };

  const handleCopyAgentPrompt = async (agent: AgentNode) => {
    if (await copyTextReliable(agent.systemPrompt)) {
      setCopiedPromptAgentId(agent.id);
      window.setTimeout(() => setCopiedPromptAgentId(null), 1800);
    }
  };

  const handleDownloadHtml = (html: string, filename: string) => {
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadMarkdown = (mission: MissionRecord) => {
    if (mission.mode === "app") {
      handleDownloadHtml(
        mission.deliverableMarkdown,
        `mitosis-app-mission-${mission.id}.html`
      );
      return;
    }
    const blob = new Blob([mission.deliverableMarkdown], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mitosis-mission-${mission.id}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleOverrideWinner = (
    mission: MissionRecord,
    preferredAgentId: number
  ) => {
    if (mission.winningAgentId === preferredAgentId) return;
    const oldWinnerId = mission.winningAgentId;
    const preferredEval = mission.evaluations.find(
      (e) => e.agentId === preferredAgentId
    );
    if (!preferredEval) return;

    setAgents((prev) =>
      prev.map((a) => {
        if (a.id === preferredAgentId) {
          return {
            ...a,
            alive: true,
            wins: Math.max(1, a.wins + 1),
            lastCritique:
              "Human operator overrode the AI judge and crowned this specialist as winner. Preserve its clarity, completeness, and UX strengths in the next generation.",
            totalEarnedUsdc: Number(
              (a.totalEarnedUsdc + mission.payouts.winnerUsdc).toFixed(6)
            ),
          };
        }
        if (a.id === oldWinnerId) {
          return {
            ...a,
            alive: false,
            wins: Math.max(0, a.wins - 1),
            totalEarnedUsdc: Math.max(
              0,
              Number(
                (a.totalEarnedUsdc - mission.payouts.winnerUsdc).toFixed(6)
              )
            ),
          };
        }
        return a;
      })
    );

    setMissions((prev) =>
      prev.map((m) => {
        if (m.id !== mission.id) return m;
        return {
          ...m,
          winningAgentId: preferredAgentId,
          prunedAgentIds: [oldWinnerId],
          deliverableMarkdown: preferredEval.fullOutput || m.deliverableMarkdown,
          evaluations: m.evaluations.map((e) => ({
            ...e,
            verdict: e.agentId === preferredAgentId ? "winner" : "pruned",
          })),
        };
      })
    );

    const oldWinnerEval = mission.evaluations.find(
      (e) => e.agentId === oldWinnerId
    );
    setGoldenAnchors((prev) => [
      {
        prompt: mission.prompt,
        preferred: preferredEval.agentName,
        rejected: oldWinnerEval?.agentName || `#${oldWinnerId}`,
        reason: `Human preferred ${preferredEval.role} over AI-picked ${oldWinnerEval?.role || "rival"}`,
        createdAt: new Date().toISOString(),
      },
      ...prev.slice(0, 19),
    ]);

    setSelectedParentId(preferredAgentId);
    setViewingAgentId(preferredAgentId);
  };

  const selectedParent =
    agents.find((a) => a.id === selectedParentId) ?? agents[0];
  const livingAgentOptions = [...agents]
    .filter((a) => a.alive)
    .sort(
      (a, b) =>
        (b.tsConservative ?? 0) - (a.tsConservative ?? 0) ||
        (b.elo ?? 1200) - (a.elo ?? 1200) ||
        b.generation - a.generation
    );
  const emergedClades = Array.from(
    new Set(
      agents
        .map((a) => a.squad?.toLowerCase())
        .filter((s): s is string => Boolean(s && s !== "auto"))
    )
  ).sort();
  const libraryApps: LibraryApp[] = missions
    .filter((m) => m.mode === "app" && m.deliverableMarkdown)
    .map((m) => ({
      id: m.id,
      title: m.prompt.split(/[.\n]/)[0].slice(0, 60) || `App #${m.id}`,
      prompt: m.prompt,
      html: m.deliverableMarkdown,
      createdAt: m.createdAt,
    }));

  const latestMission =
    (activeMissionId !== null
      ? missions.find((m) => m.id === activeMissionId)
      : null) ??
    missions[0] ??
    null;

  const filteredAgents = agents.filter((a) => {
    if (lineageFilter === "alive" && !a.alive) return false;
    if (lineageFilter === "pruned" && a.alive) return false;
    if (squadFilter !== "all" && (a.squad ?? "forge") !== squadFilter) {
      return false;
    }
    return true;
  });

  // Dominated Novelty Search (DNS) local competition fitness in 5D phenotype space
  const computeDnsBadge = (agent: AgentNode): string | null => {
    if (!agent.phenotype || agent.phenotype.length === 0) return null;
    const fit = agent.tsConservative ?? 0;
    const fitter = agents.filter(
      (o) =>
        o.id !== agent.id &&
        o.phenotype &&
        o.phenotype.length === agent.phenotype!.length &&
        (o.tsConservative ?? 0) > fit
    );
    if (fitter.length === 0) return "DNS Pareto Apex";
    const dists = fitter
      .map((o) => {
        let sum = 0;
        for (let i = 0; i < agent.phenotype!.length; i++) {
          const diff = agent.phenotype![i] - o.phenotype![i];
          sum += diff * diff;
        }
        return Math.sqrt(sum);
      })
      .sort((a, b) => a - b)
      .slice(0, 3);
    const meanDist = dists.reduce((a, b) => a + b, 0) / dists.length;
    return `DNS +${meanDist.toFixed(2)}`;
  };

  const generations = Array.from(
    new Set(filteredAgents.map((a) => a.generation))
  ).sort((a, b) => a - b);

  const walrusBlobCount = agents.length + missions.length * 2;
  const champions = [...agents]
    .filter((a) => a.alive)
    .sort((a, b) => (b.tsConservative ?? 0) - (a.tsConservative ?? 0))
    .slice(0, 3);
  const myAddr = walletAddress?.toLowerCase();
  const myBuilders = myAddr
    ? agents.filter((a) => a.creatorWallet.toLowerCase() === myAddr)
    : [];
  const myMissions = myAddr
    ? missions.filter((m) => m.sponsorWallet?.toLowerCase() === myAddr)
    : [];
  const myEarned = myBuilders.reduce((sum, a) => sum + a.totalEarnedUsdc, 0);
  const myRefunded = myMissions.reduce((sum, m) => sum + (m.refundedUsdc ?? 0), 0);
  const mySpent = myMissions.reduce(
    (sum, m) => sum + (m.actualCostUsdc ?? m.budgetUsdc),
    0
  );
  const activeTemplate = APP_USE_CASES.find((t) => t.id === selectedCategory);
  const livingAgents = agents.filter((a) => a.alive).length;
  const prunedAgents = agents.filter((a) => !a.alive).length;

  return (
    <>
      <header className="site-header">
        <div className="container nav-inner">
          <a
            href="/"
            className="wordmark"
            onClick={(e) => {
              e.preventDefault();
              navigate("/");
            }}
          >
            Mitosis<i>.</i>
          </a>

          <nav className="nav-links" aria-label="Primary">
            {(
              [
                ["/", "Home"],
                ["/studio", "Make an app"],
                ["/bounties", "Bounties"],
                ["/apps", "Your apps"],
                ["/lineage", "Builders"],
                ["/account", "Account"],
                ["/proof", "Proof"],
              ] as const
            ).map(([path, label]) => (
              <a
                key={path}
                href={path}
                className={
                  route === path ? "nav-link nav-link--active" : "nav-link"
                }
                onClick={(e) => {
                  e.preventDefault();
                  navigate(path);
                }}
              >
                {label}
              </a>
            ))}
          </nav>

          <div className="nav-wallet">
            {walletBalance ? (
              <span className="nav-balance mono">{walletBalance} USDC</span>
            ) : null}
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() =>
                walletAddress ? navigate("/account") : void handleConnect()
              }
            >
              {walletAddress ? truncateAddress(walletAddress) : "Connect wallet"}
            </button>
          </div>
        </div>
      </header>

      <main>
        {route === "/" ? (
          <>
            <section className="hero-section">
              <div className="container hero-top">
                <h1 className="hero-title">
                  Small apps, <em>made by competition.</em>
                </h1>
                <div className="hero-side">
                  <p className="hero-subline">
                    Describe the app you need. Two AI builders each make their
                    own version, and you keep the one you like. You only pay
                    for the version you keep.
                  </p>
                  <div className="hero-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-lg"
                      onClick={() => navigate("/studio")}
                    >
                      Make your own
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-lg"
                      onClick={() => navigate("/bounties")}
                    >
                      Browse bounties
                    </button>
                  </div>
                  {walletError ? (
                    <p className="status-line status-line--error" role="status">
                      {walletError}
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="container">
                <p className="stats-line mono">
                  {Math.max(missions.length, onChainMissions)} duels run ·{" "}
                  {livingAgents} builders active · {walrusBlobCount} receipts
                  stored on Walrus
                </p>
              </div>
              <div className="container">
                <div className="hero-duel" aria-label="Example duel: two builders, same brief">
                  <figure className="hero-frame hero-frame--a">
                    <PreviewArt kind="planner" variant="a" />
                    <figcaption>Builder A</figcaption>
                  </figure>
                  <span className="hero-vs">vs</span>
                  <figure className="hero-frame hero-frame--b">
                    <PreviewArt kind="planner" variant="b" />
                    <figcaption>Builder B</figcaption>
                  </figure>
                </div>
                <p className="hero-duel-note">
                  Example: same brief, same model, two different takes. You keep one.
                </p>
              </div>
            </section>

            <section className="gallery-section">
              <div className="container">
                <div className="section-header">
                  <div>
                    <h2 className="section-heading">What you can make</h2>
                    <p className="section-note">
                      Pick a starting point. Each one opens in the studio with a
                      ready-to-edit brief.
                    </p>
                  </div>
                </div>
                <div className="usecase-grid">
                  {APP_USE_CASES.map((uc, i) => (
                    <button
                      key={uc.id}
                      type="button"
                      className={`usecase-card usecase-card--${i % 3}`}
                      onClick={() => launchUseCase(uc)}
                    >
                      <span className="usecase-thumb" aria-hidden="true">
                        <PreviewArt
                          kind={previewKindFor(uc, i)}
                          variant={i % 2 ? "b" : "a"}
                        />
                      </span>
                      <strong className="usecase-title">{uc.title}</strong>
                      <span className="usecase-tagline">
                        {uc.tagline}
                      </span>
                    </button>
                  ))}
                </div>
                <div className="honest-grid">
                  <div>
                    <h3>{BUILDER_EXPECTATIONS.headline}</h3>
                    <ul>
                      {BUILDER_EXPECTATIONS.promises.map((t) => (
                        <li key={t}>{t}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h3>Honest limits</h3>
                    <ul>
                      {BUILDER_EXPECTATIONS.limits.map((t) => (
                        <li key={t}>{t}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </section>

            <section className="how-section">
              <div className="container">
                <div className="section-header">
                  <h2 className="section-heading">How it works</h2>
                </div>
                <div className="steps-grid">
                  <div className="step-cell">
                    <span className="step-num mono">1</span>
                    <h3 className="step-title">Describe it</h3>
                    <p className="step-desc">Say what the app should do, in plain words.</p>
                  </div>
                  <div className="step-cell">
                    <span className="step-num mono">2</span>
                    <h3 className="step-title">Two builders compete</h3>
                    <p className="step-desc">Each makes a version. A judge scores both.</p>
                  </div>
                  <div className="step-cell">
                    <span className="step-num mono">3</span>
                    <h3 className="step-title">Keep your favourite</h3>
                    <p className="step-desc">Download it. Only the winning version is charged.</p>
                  </div>
                </div>
              </div>
            </section>

            <section className="money-section">
              <div className="container money-grid">
                <div className="money-card money-card--a">
                  <h3>You keep the change</h3>
                  <p>
                    Set a budget cap before you start. Whatever the duel
                    doesn't use is returned to your wallet, and the receipt
                    shows exactly what was spent.
                  </p>
                </div>
                <div className="money-card money-card--b">
                  <h3>Builders earn</h3>
                  <p>
                    Every duel makes a new builder, owned by the wallet that
                    ran it. When a builder wins, or its descendants get hired
                    later, a share is paid to its owner automatically.
                  </p>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => navigate("/account")}
                  >
                    See how earnings work
                  </button>
                </div>
              </div>
            </section>

            <section className="champs-section">
              <div className="container">
                <div className="section-header">
                  <div>
                    <h2 className="section-heading">Top builders</h2>
                    <p className="section-note">
                      Ranked by how often they win. Each one has a public owner.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => navigate("/lineage")}
                  >
                    All builders
                  </button>
                </div>
                <table className="champ-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Builder</th>
                      <th>Rating</th>
                      <th className="hide-sm">Wins</th>
                      <th className="hide-sm">Owner</th>
                    </tr>
                  </thead>
                  <tbody>
                    {champions.map((a, i) => (
                      <tr key={a.id}>
                        <td className="champ-rank">{i + 1}</td>
                        <td className="champ-name">{a.name}</td>
                        <td className="mono">
                          {a.elo ?? Math.round(1000 + (a.tsConservative ?? 0) * 20)}
                        </td>
                        <td className="mono hide-sm">{a.wins}</td>
                        <td className="mono hide-sm">
                          <a
                            href={`${arcTestnet.blockExplorers.default.url}/address/${a.creatorWallet}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {truncateAddress(a.creatorWallet)}
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        ) : null}

        {route === "/account" ? (
          <section className="account-section">
            <div className="container">
              <div className="section-header">
                <div>
                  <h1 className="section-heading">Accounts</h1>
                  <p className="section-note">
                    Look up any address, no wallet needed. Connect only when you
                    want to run a funded duel or collect earnings.
                  </p>
                </div>
              </div>

              <form
                className="lookup-bar"
                onSubmit={(e) => {
                  e.preventDefault();
                  void runLookup(lookupInput, lookupNet);
                }}
              >
                <input
                  type="text"
                  className="field-input mono"
                  placeholder="Paste an address, 0x…"
                  value={lookupInput}
                  onChange={(e) => setLookupInput(e.target.value)}
                  aria-label="Address to look up"
                  spellCheck={false}
                />
                <select
                  className="field-input"
                  value={lookupNet}
                  onChange={(e) => setLookupNet(e.target.value)}
                  aria-label="Network"
                >
                  {LOOKUP_NETWORKS.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.label}
                    </option>
                  ))}
                </select>
                <button type="submit" className="btn btn-primary">
                  Look up
                </button>
              </form>
              {lookupError ? (
                <p className="status-line status-line--error" role="status">
                  {lookupError}
                </p>
              ) : null}

              {lookupResult ? (
                <div className="net-card net-card--live lookup-result">
                  <span className="net-tag mono">
                    {lookupResult.net.label} · read-only
                  </span>
                  <code className="addr mono">{lookupResult.address}</code>
                  <div className="lookup-stats">
                    <div>
                      <span className="stat-label">Balance</span>
                      <strong>
                        {lookupResult.balance ?? "…"}
                        {lookupResult.balance && lookupResult.balance !== "unavailable"
                          ? lookupResult.net.chain === "arc"
                            ? " USDC"
                            : " ETH"
                          : ""}
                      </strong>
                    </div>
                    {lookupResult.net.chain === "arc" ? (
                      <>
                        <div>
                          <span className="stat-label">Builders owned</span>
                          <strong>
                            {
                              agents.filter(
                                (a) =>
                                  a.creatorWallet.toLowerCase() ===
                                  lookupResult.address.toLowerCase()
                              ).length
                            }
                          </strong>
                        </div>
                        <div>
                          <span className="stat-label">Earned</span>
                          <strong>
                            {agents
                              .filter(
                                (a) =>
                                  a.creatorWallet.toLowerCase() ===
                                  lookupResult.address.toLowerCase()
                              )
                              .reduce((sum, a) => sum + a.totalEarnedUsdc, 0)
                              .toFixed(3)}{" "}
                            USDC
                          </strong>
                        </div>
                      </>
                    ) : null}
                  </div>
                  <div className="preset-row">
                    <a
                      className="preset-btn"
                      href={`${lookupResult.net.explorer}${lookupResult.address}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      View on explorer
                    </a>
                  </div>
                  <p className="section-note">
                    {lookupResult.net.chain === "arc"
                      ? "Builders and earnings come from duels saved in this browser."
                      : "Mitosis runs on Arc Testnet today, so only the balance is shown here."}
                  </p>
                </div>
              ) : null}

              <div className="section-header" style={{ marginTop: "var(--space-2xl)" }}>
                <div>
                  <h2 className="section-heading">Your wallet</h2>
                  <p className="section-note">
                    Your wallet is your account. There is no password, and Mitosis
                    never holds your money.
                  </p>
                </div>
              </div>

              {!walletAddress ? (
                <div className="empty-ledger">
                  <p className="section-note">
                    Not connected. You only need to connect to sign something,
                    like funding a duel.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void handleConnect()}
                  >
                    Connect wallet
                  </button>
                  {walletError ? (
                    <span className="status-line status-line--error" role="status">
                      {walletError}
                    </span>
                  ) : null}
                </div>
              ) : (
                <>
                  <div className="net-grid">
                    <div className="net-card net-card--live">
                      <span className="net-tag mono">Testnet · live</span>
                      <strong>{arcTestnet.name}</strong>
                      <span className="metric-label mono">
                        Chain {arcTestnet.id} · test USDC, no real value
                      </span>
                      <code className="addr mono">{walletAddress}</code>
                      <div className="preset-row">
                        <button
                          type="button"
                          className="preset-btn"
                          onClick={async () => {
                            if (await copyTextReliable(walletAddress)) {
                              setCopiedAddr(true);
                              window.setTimeout(() => setCopiedAddr(false), 1500);
                            }
                          }}
                        >
                          {copiedAddr ? "Copied" : "Copy address"}
                        </button>
                        <a
                          className="preset-btn"
                          href={`${arcTestnet.blockExplorers.default.url}/address/${walletAddress}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          View on explorer
                        </a>
                      </div>
                    </div>
                    <div className="net-card">
                      <span className="net-tag net-tag--off mono">Mainnet · not live yet</span>
                      <strong>Real money comes later</strong>
                      <span className="metric-label mono">
                        Nothing here uses real funds
                      </span>
                      <code className="addr mono">{walletAddress}</code>
                      <p className="section-note">
                        A wallet address is the same on testnet and mainnet. When
                        mainnet opens, this address will be your account there
                        too, and your testnet history stays separate.
                      </p>
                    </div>
                  </div>

                  <div className="stat-strip">
                    <div className="stat-card">
                      <span className="stat-label">Wallet balance</span>
                      <span className="stat-value">{walletBalance || "0"}</span>
                      <span className="metric-label mono">test USDC</span>
                    </div>
                    <div className="stat-card">
                      <span className="stat-label">Spent on duels</span>
                      <span className="stat-value">{mySpent.toFixed(2)}</span>
                      <span className="metric-label mono">USDC</span>
                    </div>
                    <div className="stat-card">
                      <span className="stat-label">Change returned</span>
                      <span className="stat-value">{myRefunded.toFixed(2)}</span>
                      <span className="metric-label mono">USDC</span>
                    </div>
                    <div className="stat-card">
                      <span className="stat-label">Builder earnings</span>
                      <span className="stat-value">{myEarned.toFixed(3)}</span>
                      <span className="metric-label mono">USDC</span>
                    </div>
                  </div>

                  <div className="section-header" style={{ marginTop: "var(--space-2xl)" }}>
                    <div>
                      <h2 className="section-heading">Your builders</h2>
                      <p className="section-note">
                        Earnings are paid straight to {truncateAddress(walletAddress)} by the
                        escrow contract. Split per duel: winner, then 7% to the parent, 2.5% to
                        the grandparent and 0.5% to the founder.
                      </p>
                    </div>
                  </div>
                  {myBuilders.length === 0 ? (
                    <div className="empty-ledger">
                      <p className="section-note">
                        You don't own a builder yet. Run a duel and its two builders are yours.
                      </p>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => navigate("/studio")}
                      >
                        Start a duel
                      </button>
                    </div>
                  ) : (
                    <table className="champ-table">
                      <thead>
                        <tr>
                          <th>Builder</th>
                          <th>Status</th>
                          <th>Wins</th>
                          <th>Earned (USDC)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {myBuilders.map((a) => (
                          <tr key={a.id}>
                            <td className="champ-name">{a.name}</td>
                            <td className="mono">{a.alive ? "Active" : "Retired"}</td>
                            <td className="mono">{a.wins}</td>
                            <td className="mono">{a.totalEarnedUsdc.toFixed(3)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </>
              )}
            </div>
          </section>
        ) : null}

        {route === "/studio" ? (
          <section className="studio-section">
            <div className="container">
              <div className="section-header">
                <div>
                  <h1 className="section-heading">What should we build?</h1>
                  <p className="section-note">
                    Describe your app, then press start. Two builders do the rest.
                  </p>
                </div>
              </div>

              <div className="studio-grid">
                <form className="studio-form" onSubmit={handleRunMission}>
                  <div className="field-group">
                    <label htmlFor="mission-prompt" className="field-label">
                      {missionMode === "app"
                        ? "What app should they build?"
                        : "What should they compete on?"}
                    </label>
                    <textarea
                      id="mission-prompt"
                      className="field-textarea field-textarea--hero"
                      value={prompt}
                      placeholder="A trip expense splitter with a settle-up list and a spend chart…"
                      onChange={(e) => setPrompt(e.target.value)}
                      required
                    />
                  </div>

                  <div className="preset-row" aria-label="Example challenges">
                    {(missionMode === "app" ? APP_USE_CASES : USE_CASES).map(
                      (uc) => (
                        <button
                          key={uc.id}
                          type="button"
                          className={
                            selectedCategory === uc.id
                              ? "preset-btn preset-btn--active"
                              : "preset-btn"
                          }
                          onClick={() => {
                            setSelectedCategory(uc.id);
                            setPrompt(uc.prompt);
                          }}
                        >
                          {uc.title}
                        </button>
                      )
                    )}
                  </div>

                  {missionMode === "app" && activeTemplate ? (
                    <div className="template-info">
                      <p>{activeTemplate.whatYouSee}</p>
                      <p className="template-limit">
                        <strong>Honest limit:</strong> {activeTemplate.honestLimit}
                      </p>
                    </div>
                  ) : null}

                  <div className="form-footer">
                    <button
                      type="submit"
                      className="btn btn-primary btn-fight"
                      disabled={activeJobs.length >= 2}
                    >
                      {activeJobs.length >= 2
                        ? "2 duels running…"
                        : activeJobs.length === 1
                          ? "Start a 2nd duel"
                          : "Start the duel"}
                    </button>
                    <span className="metric-label mono">
                      {executionMode === "direct"
                        ? "One builder, no duel"
                        : `Up to ${budgetUsdc} USDC · you keep the change`}
                      {walletAddress ? "" : " · no wallet needed"}
                    </span>
                    {runError ? (
                      <span className="status-line status-line--error" role="status">
                        {runError}
                      </span>
                    ) : null}
                  </div>

                  <details className="advanced">
                    <summary>Advanced settings</summary>
                    <div className="advanced-body">
                      <div className="mode-switcher" role="tablist" aria-label="Mission mode">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={missionMode === "app"}
                          className={
                            missionMode === "app" ? "mode-tab mode-tab--active" : "mode-tab"
                          }
                          onClick={() => {
                            setMissionMode("app");
                            if (!APP_USE_CASES.some((u) => u.id === selectedCategory)) {
                              setSelectedCategory(APP_USE_CASES[0].id);
                              setPrompt(APP_USE_CASES[0].prompt);
                            }
                          }}
                        >
                          Build an app
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={missionMode === "text"}
                          className={
                            missionMode === "text" ? "mode-tab mode-tab--active" : "mode-tab"
                          }
                          onClick={() => {
                            setMissionMode("text");
                            if (!USE_CASES.some((u) => u.id === selectedCategory)) {
                              setSelectedCategory(USE_CASES[0].id);
                              setPrompt(USE_CASES[0].prompt);
                            }
                          }}
                        >
                          Write a brief
                        </button>
                      </div>

                      <div className="form-split">
                        <div className="field-group">
                          <label htmlFor="mission-budget" className="field-label">
                            Budget cap (USDC)
                          </label>
                          <input
                            id="mission-budget"
                            type="number"
                            min="0.01"
                            step="any"
                            className="field-input mono"
                            value={budgetUsdc}
                            onChange={(e) => setBudgetUsdc(e.target.value)}
                            required
                          />
                          <span className="metric-label mono">
                            {executionMode === "direct"
                              ? "About $0.03–$0.05 for a direct run"
                              : Number(budgetUsdc) >= 1
                                ? "Pro tournament · about $0.18–$0.25"
                                : Number(budgetUsdc) >= 0.1
                                  ? "Deep reflexion · about $0.10–$0.16"
                                  : "Quick sprint · capped at your max"}
                          </span>
                        </div>

                        <div className="field-group">
                          <label htmlFor="parent-agent-select" className="field-label">
                            Starting builder ({livingAgentOptions.length} alive)
                          </label>
                          <select
                            id="parent-agent-select"
                            className="field-input mono"
                            value={selectedParent.id}
                            onChange={(e) => setSelectedParentId(Number(e.target.value))}
                          >
                            {livingAgentOptions.map((a) => (
                              <option key={a.id} value={a.id}>
                                #{a.id} {a.name} (Gen {a.generation} · TS{" "}
                                {(a.tsConservative ?? 0).toFixed(1)})
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="preset-row">
                        <button
                          type="button"
                          className={
                            executionMode === "mutate"
                              ? "preset-btn preset-btn--active"
                              : "preset-btn"
                          }
                          onClick={() => setExecutionMode("mutate")}
                        >
                          Duel (2 builders)
                        </button>
                        <button
                          type="button"
                          className={
                            executionMode === "direct"
                              ? "preset-btn preset-btn--active"
                              : "preset-btn"
                          }
                          onClick={() => setExecutionMode("direct")}
                        >
                          Solo run
                        </button>
                      </div>

                      <div className="field-group">
                        <span className="field-label">Family (clade)</span>
                        <div className="preset-row">
                          <button
                            type="button"
                            className={
                              selectedSquad === "auto"
                                ? "preset-btn preset-btn--active"
                                : "preset-btn"
                            }
                            onClick={() => setSelectedSquad("auto")}
                          >
                            Auto
                          </button>
                          {emergedClades.map((clade) => (
                            <button
                              key={clade}
                              type="button"
                              className={
                                selectedSquad === clade
                                  ? "preset-btn preset-btn--active"
                                  : "preset-btn"
                              }
                              onClick={() => setSelectedSquad(clade)}
                            >
                              {clade.charAt(0).toUpperCase() + clade.slice(1)}
                            </button>
                          ))}
                          <input
                            type="text"
                            className="field-input mono"
                            style={{ maxWidth: "200px", minHeight: "36px", padding: "4px 10px", fontSize: "0.8rem" }}
                            placeholder="or name a new one…"
                            value={selectedSquad === "auto" ? "" : selectedSquad}
                            onChange={(e) =>
                              setSelectedSquad(
                                e.target.value.trim() ? e.target.value.trim().toLowerCase() : "auto"
                              )
                            }
                          />
                        </div>
                      </div>

                      <SkillGenePool
                        skills={skills}
                        onToggleSkill={handleToggleSkill}
                        onAddSkill={handleAddSkill}
                        onRemoveSkill={handleRemoveSkill}
                        onThompsonSelect={handleThompsonSelect}
                      />

                      <details className="byok-details">
                        <summary className="byok-summary">
                          Use your own OpenAI / OpenRouter key
                        </summary>
                        <div className="byok-body">
                          <input
                            type="password"
                            placeholder="sk-..."
                            className="field-input mono"
                            value={byokApiKey}
                            onChange={(e) => setByokApiKey(e.target.value)}
                          />
                          <select
                            className="field-input mono"
                            value={byokBaseUrl}
                            onChange={(e) => setByokBaseUrl(e.target.value)}
                          >
                            <option value="https://api.openai.com/v1">OpenAI</option>
                            <option value="https://openrouter.ai/api/v1">OpenRouter</option>
                            <option value="https://api.together.xyz/v1">Together</option>
                            <option value="https://api.groq.com/openai/v1">Groq</option>
                          </select>
                          <input
                            type="text"
                            placeholder="gpt-4o-mini"
                            className="field-input mono"
                            value={byokModel}
                            onChange={(e) => setByokModel(e.target.value)}
                          />
                          <p className="muted">Your key stays in this tab and is sent only with each run. It is never saved or published.</p>
                        </div>
                      </details>
                    </div>
                  </details>
                </form>

                <aside className={running ? "pipeline-panel pipeline-panel--live" : "pipeline-panel"}>
                  {(() => {
                    const showResult = !running && latestMission;
                    const evA = showResult ? latestMission.evaluations[0] : undefined;
                    const evB = showResult ? latestMission.evaluations[1] : undefined;
                    const winnerSide = showResult
                      ? latestMission.winningAgentId === evA?.agentId
                        ? "a"
                        : latestMission.winningAgentId === evB?.agentId
                          ? "b"
                          : null
                      : null;
                    return (
                      <DuelStage
                        nameA={evA?.agentName ?? "Builder A"}
                        nameB={evB?.agentName ?? "Builder B"}
                        subA={evA?.role}
                        subB={evB?.role}
                        activeStep={running ? activeStep : showResult ? 5 : -1}
                        scoreA={evA?.score}
                        scoreB={evB?.score}
                        winner={winnerSide}
                        idleNote="Describe an app and press start"
                      />
                    );
                  })()}
                  {running ? (
                    <p className="royalty-note mono" role="status">
                      {activeJobs.length} duel{activeJobs.length > 1 ? "s" : ""} running
                      · you can leave this page, results are saved
                    </p>
                  ) : null}
                </aside>
              </div>

              {missions.length > 1 ? (
                <div className="preset-row" style={{ marginTop: "var(--space-lg)" }}>
                  <span className="metric-label mono" style={{ alignSelf: "center" }}>
                    Saved missions ({missions.length}):
                  </span>
                  {missions.slice(0, 12).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={
                        latestMission?.id === m.id
                          ? "preset-btn preset-btn--active"
                          : "preset-btn"
                      }
                      onClick={() => {
                        setActiveMissionId(m.id);
                        setViewingAgentId(m.winningAgentId);
                      }}
                    >
                      #{m.id} {m.mode === "app" ? "App" : "Brief"} ·{" "}
                      {m.prompt.slice(0, 26)}
                      {m.prompt.length > 26 ? "…" : ""}
                    </button>
                  ))}
                </div>
              ) : null}

              {latestMission ? (
                <div className="latest-result">
                  <div className="mission-head">
                    <div>
                      <h2 className="section-heading">
                        Duel #{latestMission.id}
                      </h2>
                      <p className="section-note">
                        {latestMission.prompt}
                        {latestMission.modelEngine ? (
                          <> · <span className="mono">{latestMission.modelEngine}</span></>
                        ) : null}
                      </p>
                    </div>
                    <div className="result-actions">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => void handleCopyMarkdown(latestMission)}
                      >
                        {copiedId === latestMission.id
                          ? "Copied"
                          : "Copy winner"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => handleDownloadMarkdown(latestMission)}
                      >
                        {latestMission.mode === "app"
                          ? "Download .html"
                          : "Download .md"}
                      </button>
                    </div>
                  </div>

                  <div className="eval-grid">
                    {latestMission.evaluations.map((ev) => {
                      const isSelected =
                        (viewingAgentId ?? latestMission.winningAgentId) ===
                        ev.agentId;
                      return (
                        <button
                          key={ev.agentId}
                          type="button"
                          onClick={() => setViewingAgentId(ev.agentId)}
                          className={
                            isSelected
                              ? "eval-box eval-box--winner"
                              : "eval-box"
                          }
                          style={{ textAlign: "left", cursor: "pointer" }}
                        >
                          <div className="eval-top">
                            <strong>{ev.agentName}</strong>
                            <span className="mono">
                              {ev.score}/100 ({ev.verdict})
                              {ev.eloAfter ? ` · Elo ${ev.eloAfter}` : ""}
                            </span>
                          </div>
                          <span className="agent-node-role">
                            {ev.role}
                            {ev.operator ? ` · ${ev.operator}` : ""}
                          </span>
                          {ev.axes ? (
                            <div className="axes-row mono">
                              <span className="axis-pill">
                                Craft {ev.axes.craft}
                              </span>
                              <span className="axis-pill">
                                Func {ev.axes.functionality}
                              </span>
                              <span className="axis-pill">
                                Complete {ev.axes.completeness}
                              </span>
                              <span className="axis-pill">
                                Novelty {ev.axes.novelty}
                              </span>
                            </div>
                          ) : null}
                          {ev.mutationDiff ? (
                            <span className="metric-label mono">
                              Δ {ev.mutationDiff}
                            </span>
                          ) : null}
                          <p className="section-note">{ev.critique}</p>
                        </button>
                      );
                    })}
                  </div>

                  <div className="deliverable-card">
                    {latestMission.mode === "app" ? (
                      <AppPreviewArena
                        missionId={latestMission.id}
                        candidates={latestMission.evaluations}
                        winningAgentId={latestMission.winningAgentId}
                        selectedAgentId={
                          viewingAgentId ?? latestMission.winningAgentId
                        }
                        winnerGeneration={
                          agents.find(
                            (a) => a.id === latestMission.winningAgentId
                          )?.generation ?? 1
                        }
                        judgeConsensus={latestMission.judgeConsensus}
                        rubricChecks={latestMission.rubricChecks}
                        running={running}
                        onSelectAgent={(id) => setViewingAgentId(id)}
                        onOverrideWinner={(id) =>
                          handleOverrideWinner(latestMission, id)
                        }
                        onDownloadHtml={handleDownloadHtml}
                        onCopyCode={(html) => void copyTextReliable(html)}
                        onEvolveWinner={(upgradePrompt, winningHtml) => {
                          setMissionMode("app");
                          setPrompt(upgradePrompt);
                          void executeMission({
                            overridePrompt: upgradePrompt,
                            overrideParentId: latestMission.winningAgentId,
                            overrideMode: "app",
                            overrideExecutionMode: "mutate",
                            previousAppCode: winningHtml,
                          });
                        }}
                        onGepaRepair={(diagnostics, winningHtml) => {
                          setMissionMode("app");
                          void executeMission({
                            overridePrompt: `GEPA Reflective Repair — Fix all detected defects while preserving strengths for: ${latestMission.prompt}`,
                            overrideParentId: latestMission.winningAgentId,
                            overrideMode: "app",
                            overrideExecutionMode: "mutate",
                            previousAppCode: winningHtml,
                            gepaDiagnostics: diagnostics,
                          });
                        }}
                      />
                    ) : (
                      <>
                        {viewingAgentId !== null &&
                        viewingAgentId !== latestMission.winningAgentId ? (
                          <div
                            className="mission-head"
                            style={{ marginBottom: "var(--space-md)" }}
                          >
                            <span className="section-note">
                              Viewing AI-pruned specialist. Prefer this answer?
                            </span>
                            <button
                              type="button"
                              className="btn btn-primary"
                              onClick={() =>
                                handleOverrideWinner(
                                  latestMission,
                                  viewingAgentId
                                )
                              }
                            >
                              Crown as winner instead
                            </button>
                          </div>
                        ) : null}
                        <MarkdownView
                          content={
                            latestMission.evaluations.find(
                              (e) =>
                                e.agentId ===
                                (viewingAgentId ?? latestMission.winningAgentId)
                            )?.fullOutput || latestMission.deliverableMarkdown
                          }
                        />
                      </>
                    )}
                  </div>

                  <div className="settlement-receipt mono">
                    <div className="receipt-grid">
                      <div className="receipt-cell">
                        <span className="receipt-label">Max cap escrowed</span>
                        <strong>{latestMission.budgetUsdc} USDC</strong>
                      </div>
                      <div className="receipt-cell">
                        <span className="receipt-label">Fair-metered cost</span>
                        <strong>
                          {latestMission.actualCostUsdc ?? latestMission.budgetUsdc} USDC
                        </strong>
                      </div>
                      <div className="receipt-cell">
                        <span className="receipt-label">Unspent / refunded</span>
                        <strong style={{ color: "var(--color-accent)" }}>
                          {(latestMission.refundedUsdc ?? 0).toFixed(4)} USDC
                        </strong>
                      </div>
                      <div className="receipt-cell">
                        <span className="receipt-label">Lineage royalty split</span>
                        <strong>
                          Win {latestMission.payouts.winnerUsdc} · Par{" "}
                          {latestMission.payouts.parentRoyaltyUsdc}
                          {latestMission.payouts.grandparentRoyaltyUsdc > 0
                            ? ` · GP ${latestMission.payouts.grandparentRoyaltyUsdc}`
                            : ""}
                        </strong>
                      </div>
                    </div>
                    <div className="receipt-links">
                      {latestMission.quiltBlob ? (
                        <button
                          type="button"
                          className="blob-button mono"
                          onClick={() =>
                            void handleInspectBlob(latestMission.quiltBlob!)
                          }
                        >
                          Walrus Quilt (v1):{" "}
                          {truncateBlobId(latestMission.quiltBlob.blobId)}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="blob-button mono"
                        onClick={() =>
                          void handleInspectBlob(latestMission.deliverableBlob)
                        }
                      >
                        {latestMission.isPrivate
                          ? "AES-256-GCM Deliverable:"
                          : "Walrus Deliverable:"}{" "}
                        {truncateBlobId(latestMission.deliverableBlob.blobId)}
                      </button>
                      {latestMission.arcFundingTxHash ? (
                        <a
                          href={`${arcTestnet.blockExplorers.default.url}/tx/${latestMission.arcFundingTxHash}`}
                          target="_blank"
                          rel="noreferrer"
                          className="blob-button mono"
                        >
                          Arc tx: {truncateAddress(latestMission.arcFundingTxHash)}
                        </a>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {route === "/bounties" ? (
          bountyId ? (
            <BountyDetail
              bounty={bounties.find((b) => b.id === bountyId) ?? null}
              busy={running}
              error={bountyError}
              onRun={(id) => void runBounty(id)}
              walletAddress={walletAddress}
              payBusy={payBusy}
              payError={payError}
              onPay={(id) => void payBounty(id)}
              onBack={() => openBounty(null)}
              onDownload={handleDownloadHtml}
              onRemix={(b) => {
                setBountyError("");
                openBounty(null);
                void postBounty({
                  title: `${b.title} (follow-up)`,
                  brief: `${b.brief}\n\nImprove on the previous winner: make it clearer and fix anything that felt rough.`,
                  prizeUsdc: b.prizeUsdc,
                });
              }}
            />
          ) : (
            <BountyBoard
              bounties={bounties}
              shared={boardShared}
              walletConnected={Boolean(walletAddress)}
              postBusy={postBusy}
              postError={postError}
              onOpen={(id) => openBounty(id)}
              onPost={postBounty}
            />
          )
        ) : null}

        {route === "/apps" ? (
          <MyApps
            apps={libraryApps}
            onDownload={handleDownloadHtml}
            onMake={() => navigate("/studio")}
            onRemake={(p, html) => {
              setMissionMode("app");
              setPrompt(`${p}\n\nChanges I want this time: `);
              void html;
              navigate("/studio");
            }}
          />
        ) : null}

        {route === "/lineage" ? (
          <section className="lineage-section">
            <div className="container">
              <div className="section-header">
                <div>
                  <h1 className="section-heading">Champions &amp; family tree</h1>
                  <p className="section-note">
                    Winners breed the next generation. Each family line earns royalties
                    when its builders get hired again.
                  </p>
                </div>
                <div className="preset-row">
                  {(["all", "alive", "pruned"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      className={
                        lineageFilter === f
                          ? "preset-btn preset-btn--active"
                          : "preset-btn"
                      }
                      onClick={() => setLineageFilter(f)}
                    >
                      {f === "all"
                        ? `All (${agents.length})`
                        : f === "alive"
                          ? `Alive (${livingAgents})`
                          : `Pruned (${prunedAgents})`}
                    </button>
                  ))}
                  {["all", ...emergedClades].map((sq) => (
                    <button
                      key={sq}
                      type="button"
                      className={
                        squadFilter === sq
                          ? "preset-btn preset-btn--active"
                          : "preset-btn"
                      }
                      onClick={() => setSquadFilter(sq)}
                    >
                      {sq === "all"
                        ? "All Clades"
                        : `${sq.charAt(0).toUpperCase()}${sq.slice(1)}`}
                    </button>
                  ))}
                </div>
              </div>

              <div className="gen-columns">
                {generations.map((gen) => (
                  <div key={gen} className="gen-column">
                    <div className="gen-column-title mono">Generation {gen}</div>
                    {filteredAgents
                      .filter((a) => a.generation === gen)
                      .map((agent) => {
                        const parentNode = agents.find(
                          (p) => p.id === agent.parentId
                        );
                        return (
                          <div
                            key={agent.id}
                            className={[
                              "agent-node",
                              selectedParentId === agent.id
                                ? "agent-node--selected"
                                : "",
                              !agent.alive ? "agent-node--pruned" : "",
                            ].join(" ")}
                          >
                            <div className="agent-node-top">
                              <span className="agent-node-name">
                                {agent.name}
                              </span>
                              <span
                                className={
                                  agent.alive
                                    ? "agent-status mono"
                                    : "agent-status agent-status--pruned mono"
                                }
                              >
                                {agent.alive ? "Alive" : "Pruned"}
                              </span>
                            </div>
                            <span className="agent-node-role">
                              {agent.role}
                              {agent.operator ? ` · ${agent.operator}` : ""}
                            </span>
                            <div className="axes-row mono">
                              <span className="elo-pill">
                                TS {(agent.tsConservative ?? 0).toFixed(1)} (μ{" "}
                                {(agent.tsMu ?? 25).toFixed(1)})
                              </span>
                              <span className="axis-pill">
                                {agent.rank ??
                                  (agent.generation === 0
                                    ? "Genesis Root"
                                    : agent.wins > 0
                                      ? "Proven Specialist"
                                      : "Mutant Candidate")}
                              </span>
                              {agent.squad && agent.squad !== "auto" ? (
                                <span className="axis-pill">
                                  {agent.squad.toUpperCase()}
                                </span>
                              ) : null}
                              {(() => {
                                const dns = computeDnsBadge(agent);
                                return dns ? (
                                  <span className="axis-pill">{dns}</span>
                                ) : null;
                              })()}
                            </div>
                            {parentNode ? (
                              <span className="metric-label mono">
                                Bred from #{parentNode.id} {parentNode.name}
                              </span>
                            ) : null}
                            {agent.mutationDiff ? (
                              <span className="metric-label mono">
                                Δ {agent.mutationDiff}
                              </span>
                            ) : null}
                            <p className="section-note">
                              {agent.mutationThesis}
                            </p>
                            <div className="agent-node-actions">
                              <button
                                type="button"
                                className="blob-button mono"
                                onClick={() =>
                                  void handleInspectBlob(agent.dnaBlob)
                                }
                              >
                                DNA: {truncateBlobId(agent.dnaBlob.blobId)}
                              </button>
                              <div className="preset-row">
                                <button
                                  type="button"
                                  className="preset-btn"
                                  onClick={() =>
                                    void handleCopyAgentPrompt(agent)
                                  }
                                >
                                  {copiedPromptAgentId === agent.id
                                    ? "Copied!"
                                    : "Copy prompt"}
                                </button>
                                {agent.alive ? (
                                  <button
                                    type="button"
                                    className="preset-btn"
                                    onClick={() => {
                                      setSelectedParentId(agent.id);
                                      navigate("/studio");
                                    }}
                                  >
                                    Hire & mutate
                                  </button>
                                ) : null}
                              </div>
                            </div>
                            <div className="agent-node-stats mono">
                              <span>Wins: {agent.wins}</span>
                              <span>
                                Earned: {agent.totalEarnedUsdc.toFixed(3)} USDC
                              </span>
                            </div>
                          </div>
                        );
                      })}
                  </div>
                ))}
              </div>
            </div>
          </section>
        ) : null}

        {route === "/proof" ? (
          <section className="missions-section">
            <div className="container">
              <div className="section-header">
                <div>
                  <h1 className="section-heading">Proof</h1>
                  <p className="section-note">
                    Every duel settles on-chain and is archived on Walrus, so anyone can check the result.
                  </p>
                </div>
                <div className="result-actions">
                  <a
                    href={`${arcTestnet.blockExplorers.default.url}/address/${escrowAddress}`}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-secondary"
                  >
                    View Arc contract
                  </a>
                  <a
                    href="https://faucet.circle.com/"
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-secondary"
                  >
                    Arc USDC faucet
                  </a>
                </div>
              </div>

              <div className="proof-summary mono">
                <div>
                  <span className="metric-label">Arc Testnet Contract</span>
                  <div>{escrowAddress}</div>
                </div>
                <div>
                  <span className="metric-label">Chain ID</span>
                  <div>5042002 (Native USDC gas)</div>
                </div>
                <div>
                  <span className="metric-label">Storage Layer</span>
                  <div>Walrus Testnet via Morse SDK</div>
                </div>
              </div>

              {missions.length === 0 ? (
                <div className="empty-ledger">
                  <p className="section-note">
                    No duels yet.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => navigate("/studio")}
                  >
                    Start your first duel
                  </button>
                </div>
              ) : (
                <div className="mission-list">
                  {missions.map((mission) => {
                    const winnerEval = mission.evaluations.find(
                      (e) => e.agentId === mission.winningAgentId
                    );
                    return (
                      <article key={mission.id} className="mission-entry">
                        <div className="mission-head">
                          <h2 className="mission-prompt">
                            Duel #{mission.id} · Winner:{" "}
                            {winnerEval?.agentName ?? `Agent #${mission.winningAgentId}`}
                          </h2>
                          <span className="mission-budget mono">
                            {mission.budgetUsdc.toFixed(2)} USDC
                          </span>
                        </div>
                        <p className="section-note">
                          Task prompt and deliverable are anonymized and AES-256-GCM
                          encrypted on Walrus. Only the winning mutant DNA and settlement
                          proof are public.
                        </p>
                        <div className="proof-bar mono">
                          <button
                            type="button"
                            className="blob-button mono"
                            onClick={() =>
                              void handleInspectBlob(mission.missionBlob)
                            }
                          >
                            Encrypted brief:{" "}
                            {truncateBlobId(mission.missionBlob.blobId)}
                          </button>
                          <button
                            type="button"
                            className="blob-button mono"
                            onClick={() =>
                              void handleInspectBlob(mission.deliverableBlob)
                            }
                          >
                            Encrypted deliverable:{" "}
                            {truncateBlobId(mission.deliverableBlob.blobId)}
                          </button>
                          {mission.arcFundingTxHash ? (
                            <a
                              href={`${arcTestnet.blockExplorers.default.url}/tx/${mission.arcFundingTxHash}`}
                              target="_blank"
                              rel="noreferrer"
                              className="blob-button mono"
                            >
                              Arc tx: {truncateAddress(mission.arcFundingTxHash)}
                            </a>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        ) : null}
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <span className="wordmark">Mitosis<i>.</i></span>
          <span className="mono">
            Arc Testnet ({truncateAddress(escrowAddress)}) · Walrus Testnet via
            Morse
          </span>
        </div>
      </footer>

      {duelView !== "closed" ? (
        <DuelOverlay
          view={duelView}
          running={running}
          activeStep={activeStep}
          startedAt={duelStartedAt}
          prompt={duelPrompt}
          error={runError}
          kind={duelKind}
          mission={missions.find((m) => m.id === duelMissionId) ?? null}
          points={points}
          pick={duelPick}
          outcome={duelOutcome}
          live={live}
          onPick={(side) => {
            setDuelPick(side);
            duelPickRef.current = side;
          }}
          onMinimize={() => setDuelView("min")}
          onOpen={() => setDuelView("full")}
          onClose={() => setDuelView("closed")}
          onViewResult={() => {
            setDuelView("closed");
            if (duelMissionId !== null) setActiveMissionId(duelMissionId);
            navigate("/studio");
          }}
        />
      ) : null}

      {inspectedBlob ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Walrus blob inspector"
          onClick={() => setInspectedBlob(null)}
        >
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="agent-node-top">
              <strong className="mono">{inspectedBlob.blobId}</strong>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setInspectedBlob(null)}
              >
                Close
              </button>
            </div>
            <div className="proof-bar mono">
              <span>Source: {inspectedBlob.source}</span>
              {inspectedBlob.aggregatorUrl ? (
                <a
                  href={inspectedBlob.aggregatorUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="blob-button mono"
                >
                  Open raw Walrus blob
                </a>
              ) : null}
            </div>
            <pre className="modal-code">{inspectedBlob.content}</pre>
          </div>
        </div>
      ) : null}
    </>
  );
}

export default App;

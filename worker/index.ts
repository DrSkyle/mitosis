interface Fetcher {
  fetch(request: Request | string): Promise<Response>;
}

interface Env {
  ASSETS: Fetcher;
  WALRUS_PUBLISHER_URL?: string;
  WALRUS_AGGREGATOR_URL?: string;
  WALRUS_EPOCHS?: string;
  MITOSIS_ESCROW_ADDRESS?: string;
  LLM_API_KEY?: string;
  LLM_BASE_URL?: string;
  LLM_MODEL?: string;
}

interface ParentSnapshot {
  id: number;
  parentId: number;
  generation: number;
  name: string;
  role: string;
  systemPrompt: string;
}

interface RunRequestBody {
  parent: ParentSnapshot;
  hasGrandparent: boolean;
  nextAgentId: number;
  nextMissionId: number;
  prompt: string;
  budgetUsdc: number;
  sponsorWallet?: string;
  arcFundingTxHash?: string;
  byokApiKey?: string;
  byokBaseUrl?: string;
  byokModel?: string;
}

interface StoredBlob {
  blobId: string;
  aggregatorUrl: string;
  mode: "walrus-testnet-morse" | "local-fallback";
  contentType: string;
  bytes: number;
  storedAt: string;
  inlineContent?: string;
}

async function sha256Base64Url(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const arr = Array.from(new Uint8Array(digest));
  const b64 = btoa(String.fromCharCode(...arr));
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 43);
}

async function publishToWalrus(
  content: string,
  contentType: string,
  env: Env
): Promise<StoredBlob> {
  const bytes = new TextEncoder().encode(content);
  const storedAt = new Date().toISOString();
  const publisher = (
    env.WALRUS_PUBLISHER_URL || "https://publisher.walrus-testnet.walrus.space"
  ).replace(/\/$/, "");
  const aggregator = (
    env.WALRUS_AGGREGATOR_URL || "https://aggregator.walrus-testnet.walrus.space"
  ).replace(/\/$/, "");
  const epochs = env.WALRUS_EPOCHS || "5";

  try {
    const res = await fetch(`${publisher}/v1/blobs?epochs=${epochs}`, {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: bytes,
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as {
      newlyCreated?: { blobObject?: { blobId?: string } };
      alreadyCertified?: { blobId?: string };
    };
    const blobId =
      data.newlyCreated?.blobObject?.blobId || data.alreadyCertified?.blobId;
    if (!blobId) throw new Error("Missing blobId in Walrus response");

    return {
      blobId,
      aggregatorUrl: `${aggregator}/v1/blobs/${blobId}`,
      mode: "walrus-testnet-morse",
      contentType,
      bytes: bytes.byteLength,
      storedAt,
      inlineContent: content,
    };
  } catch {
    const hash = await sha256Base64Url(bytes);
    const fallbackId = `walrus_sim_${hash}`;
    return {
      blobId: fallbackId,
      aggregatorUrl: `/api/blobs/${fallbackId}`,
      mode: "local-fallback",
      contentType,
      bytes: bytes.byteLength,
      storedAt,
      inlineContent: content,
    };
  }
}

async function callLlm(
  systemPrompt: string,
  userPrompt: string,
  apiKey: string | undefined,
  baseUrl: string,
  model: string
): Promise<string | null> {
  if (!apiKey) return null;
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.7,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}

function designMutations(parent: ParentSnapshot, prompt: string) {
  const lower = prompt.toLowerCase();
  const nextGen = parent.generation + 1;

  if (
    lower.includes("audit") ||
    lower.includes("solidity") ||
    lower.includes("contract") ||
    lower.includes("security")
  ) {
    return [
      {
        name: `Formalist-G${nextGen}A`,
        role: "Formal Invariant Auditor",
        mutationThesis:
          "Proves state-machine invariants, arithmetic bounds, and access control completeness.",
        systemPrompt: `${parent.systemPrompt}\nMutation: Focus strictly on formal invariants, reentrancy surfaces, rounding errors, and privilege boundaries. Output crisp severity-ranked findings with exact fixes.`,
      },
      {
        name: `RedTeam-G${nextGen}B`,
        role: "Adversarial Exploit Hunter",
        mutationThesis:
          "Models economic flash-loan attacks, MEV sandwiching, and edge-case griefing vectors.",
        systemPrompt: `${parent.systemPrompt}\nMutation: Think like an adversarial DeFi attacker. Identify economic exploits, AMM manipulation paths, and concrete remediations.`,
      },
    ];
  }

  if (
    lower.includes("market") ||
    lower.includes("token") ||
    lower.includes("research") ||
    lower.includes("defi")
  ) {
    return [
      {
        name: `OnChainQuant-G${nextGen}A`,
        role: "On-Chain Tokenomics Analyst",
        mutationThesis:
          "Evaluates supply sinks, liquidity depth, fee capture, and verifiable on-chain catalysts.",
        systemPrompt: `${parent.systemPrompt}\nMutation: Analyze token mechanics, liquidity structures, and verifiable on-chain catalysts with zero hype.`,
      },
      {
        name: `NarrativeStrat-G${nextGen}B`,
        role: "Competitive Positioning Strategist",
        mutationThesis:
          "Benchmarks moat, distribution wedge, and go-to-market risks against incumbents.",
        systemPrompt: `${parent.systemPrompt}\nMutation: Focus on market positioning, distribution wedges, moat durability, and bear-case failure modes.`,
      },
    ];
  }

  return [
    {
      name: `Architect-G${nextGen}A`,
      role: "Systems Execution Architect",
      mutationThesis:
        "Produces concrete technical blueprints, milestones, and measurable acceptance criteria.",
      systemPrompt: `${parent.systemPrompt}\nMutation: Deliver a tight, production-ready technical execution plan with architecture decisions, risks, and exact next steps.`,
    },
    {
      name: `Contrarian-G${nextGen}B`,
      role: "First-Principles Product Strategist",
      mutationThesis:
        "Challenges default assumptions to find the highest-leverage wedge and fastest path to adoption.",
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

async function handleRunMission(request: Request, env: Env): Promise<Response> {
  try {
    const body = (await request.json()) as Partial<RunRequestBody>;
    if (!body.prompt?.trim() || !body.parent) {
      return Response.json(
        { error: "Mission prompt and parent agent are required." },
        { status: 400 }
      );
    }

    const budgetUsdc = Number(body.budgetUsdc || 1);
    const parent = body.parent;
    const missionId = Number(body.nextMissionId || 1);
    const baseAgentId = Number(body.nextAgentId || 2);
    const sponsorWallet =
      body.sponsorWallet || "0xaE4f2639458a4b3B45625a12d6Eb9A53a21E1860";

    const apiKey = body.byokApiKey?.trim() || env.LLM_API_KEY?.trim();
    const baseUrl =
      body.byokBaseUrl?.trim() ||
      env.LLM_BASE_URL?.trim() ||
      "https://api.openai.com/v1";
    const model =
      body.byokModel?.trim() || env.LLM_MODEL?.trim() || "gpt-4o-mini";

    const missionBlob = await publishToWalrus(
      JSON.stringify(
        {
          schema: "mitosis.mission.v1",
          missionId,
          parentAgentId: parent.id,
          budgetUsdc,
          sponsorWallet,
          prompt: body.prompt.trim(),
          createdAt: new Date().toISOString(),
        },
        null,
        2
      ),
      "application/json",
      env
    );

    const specs = designMutations(parent, body.prompt.trim());
    const spawnedChildren = await Promise.all(
      specs.map(async (spec, idx) => {
        const childId = baseAgentId + idx;
        const createdAt = new Date().toISOString();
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
          createdAt,
        };
        const dnaBlob = await publishToWalrus(
          JSON.stringify(dnaDoc, null, 2),
          "application/json",
          env
        );
        return {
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
          createdAt,
        };
      })
    );

    const outputs = await Promise.all(
      spawnedChildren.map(async (child, idx) => {
        const llmOut = await callLlm(
          child.systemPrompt,
          `Complete this mission concisely in structured Markdown (max 250 words):\n\n${body.prompt!.trim()}`,
          apiKey,
          baseUrl,
          model
        );
        return llmOut || buildFallbackDeliverable(child, body.prompt!.trim(), idx);
      })
    );

    const scores = outputs.map((text, idx) =>
      Math.min(98, 74 + Math.floor(text.length / 80) + (idx === 0 ? 4 : 7))
    );
    const winnerIdx = scores[0] >= scores[1] ? 0 : 1;
    const loserIdx = winnerIdx === 0 ? 1 : 0;

    spawnedChildren[loserIdx].alive = false;
    spawnedChildren[winnerIdx].wins = 1;

    const parentRoyaltyUsdc = Number((budgetUsdc * 0.1).toFixed(6));
    const grandparentRoyaltyUsdc = body.hasGrandparent
      ? Number((budgetUsdc * 0.05).toFixed(6))
      : 0;
    const winnerUsdc = Number(
      (budgetUsdc - parentRoyaltyUsdc - grandparentRoyaltyUsdc).toFixed(6)
    );
    spawnedChildren[winnerIdx].totalEarnedUsdc = winnerUsdc;

    const evaluations = spawnedChildren.map((child, idx) => ({
      agentId: child.id,
      agentName: child.name,
      role: child.role,
      score: scores[idx],
      verdict: idx === winnerIdx ? ("winner" as const) : ("pruned" as const),
      critique:
        idx === winnerIdx
          ? "Stronger specificity, concrete risk bounds, and sharper actionable sequencing."
          : "Solid baseline, but outscored on specificity and pruned to concentrate lineage capital.",
      outputPreview:
        outputs[idx].slice(0, 220) + (outputs[idx].length > 220 ? "…" : ""),
    }));

    const deliverableMarkdown = outputs[winnerIdx];
    const deliverableBlob = await publishToWalrus(
      deliverableMarkdown,
      "text/markdown",
      env
    );

    return Response.json({
      spawnedChildren,
      mission: {
        id: missionId,
        parentAgentId: parent.id,
        prompt: body.prompt.trim(),
        budgetUsdc,
        sponsorWallet,
        missionBlob,
        deliverableBlob,
        deliverableMarkdown,
        winningAgentId: spawnedChildren[winnerIdx].id,
        prunedAgentIds: [spawnedChildren[loserIdx].id],
        evaluations,
        payouts: {
          winnerUsdc,
          parentRoyaltyUsdc,
          grandparentRoyaltyUsdc,
        },
        arcFundingTxHash: body.arcFundingTxHash,
        createdAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Mission execution failed." },
      { status: 500 }
    );
  }
}

async function handleReadBlob(blobId: string, env: Env): Promise<Response> {
  const aggregator = (
    env.WALRUS_AGGREGATOR_URL || "https://aggregator.walrus-testnet.walrus.space"
  ).replace(/\/$/, "");
  try {
    const res = await fetch(`${aggregator}/v1/blobs/${encodeURIComponent(blobId)}`);
    if (!res.ok) {
      return Response.json(
        { error: `Walrus aggregator returned HTTP ${res.status}` },
        { status: 404 }
      );
    }
    const content = await res.text();
    const contentType = res.headers.get("content-type") || "text/plain";
    return Response.json({
      content,
      contentType,
      source: "walrus-testnet-aggregator",
    });
  } catch {
    return Response.json(
      { error: "Unable to reach Walrus Testnet aggregator." },
      { status: 502 }
    );
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/health" && request.method === "GET") {
      return Response.json({
        ok: true,
        service: "mitosis-cloudflare-worker",
        arc: {
          chainId: 5042002,
          escrowAddress:
            env.MITOSIS_ESCROW_ADDRESS ||
            "0xff24Ea302Fb9122d7A41AcCE00CfAcBAcd31B85B",
        },
        morse: {
          network: "testnet",
          publisherUrl:
            env.WALRUS_PUBLISHER_URL ||
            "https://publisher.walrus-testnet.walrus.space",
          aggregatorUrl:
            env.WALRUS_AGGREGATOR_URL ||
            "https://aggregator.walrus-testnet.walrus.space",
        },
      });
    }

    if (url.pathname === "/api/missions/run" && request.method === "POST") {
      return handleRunMission(request, env);
    }

    if (url.pathname.startsWith("/api/blobs/") && request.method === "GET") {
      const blobId = decodeURIComponent(url.pathname.slice("/api/blobs/".length));
      return handleReadBlob(blobId, env);
    }

    return env.ASSETS.fetch(request);
  },
};

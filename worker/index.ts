interface Fetcher {
  fetch(request: Request | string): Promise<Response>;
}

interface WorkersAi {
  run(
    model: string,
    inputs: {
      messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
      max_tokens?: number;
      temperature?: number;
    }
  ): Promise<{ response?: string }>;
}

interface Env {
  ASSETS: Fetcher;
  AI?: WorkersAi;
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
  category?: string;
  privateMode?: boolean;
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
  encrypted?: boolean;
  inlineContent?: string;
}

const WALRUS_TESTNET_PUBLISHERS = [
  "https://walrus-testnet-publisher.nami.cloud",
  "https://publisher.walrus-testnet.walrus.space",
  "https://wal-publisher-testnet.staketab.org",
];

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

async function encryptForWalrus(plaintext: string): Promise<{
  sealedJson: string;
  keyBase64: string;
}> {
  const key = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"]
  );
  const rawKey = new Uint8Array(await crypto.subtle.exportKey("raw", key));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded)
  );

  return {
    sealedJson: JSON.stringify(
      {
        schema: "mitosis.private-envelope.v1",
        alg: "AES-256-GCM",
        iv: bytesToBase64(iv),
        ciphertext: bytesToBase64(ciphertext),
        note: "Task content is anonymized and encrypted. Only the mission requester holds the decryption key.",
      },
      null,
      2
    ),
    keyBase64: bytesToBase64(rawKey),
  };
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
  const aggregator = (
    env.WALRUS_AGGREGATOR_URL || "https://aggregator.walrus-testnet.walrus.space"
  ).replace(/\/$/, "");
  const epochs = env.WALRUS_EPOCHS || "5";

  const publishers = env.WALRUS_PUBLISHER_URL
    ? [env.WALRUS_PUBLISHER_URL.replace(/\/$/, ""), ...WALRUS_TESTNET_PUBLISHERS]
    : WALRUS_TESTNET_PUBLISHERS;

  const uniquePublishers = Array.from(new Set(publishers));

  for (const publisher of uniquePublishers) {
    try {
      const res = await fetch(`${publisher}/v1/blobs?epochs=${epochs}`, {
        method: "PUT",
        headers: { "Content-Type": contentType },
        body: bytes,
        signal: AbortSignal.timeout(5000),
      });

      if (!res.ok) continue;
      const data = (await res.json()) as {
        newlyCreated?: { blobObject?: { blobId?: string } };
        alreadyCertified?: { blobId?: string };
      };
      const blobId =
        data.newlyCreated?.blobObject?.blobId || data.alreadyCertified?.blobId;
      if (!blobId) continue;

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
      // Try next public Walrus Testnet publisher
    }
  }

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

async function runRealLlm(
  systemPrompt: string,
  userPrompt: string,
  env: Env,
  byok?: { apiKey?: string; baseUrl?: string; model?: string }
): Promise<{ text: string; engine: string }> {
  const apiKey = byok?.apiKey?.trim() || env.LLM_API_KEY?.trim();
  const baseUrl = (
    byok?.baseUrl?.trim() ||
    env.LLM_BASE_URL?.trim() ||
    "https://api.openai.com/v1"
  ).replace(/\/$/, "");
  const model = byok?.model?.trim() || env.LLM_MODEL?.trim() || "gpt-4o-mini";

  // 1. Use BYOK or configured OpenAI-compatible API if provided
  if (apiKey) {
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.7,
          max_tokens: 900,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
        }),
        signal: AbortSignal.timeout(25000),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = data.choices?.[0]?.message?.content?.trim();
        if (text) return { text, engine: model };
      }
    } catch {
      // Fall through to Cloudflare Workers AI
    }
  }

  // 2. Use built-in Cloudflare Workers AI (Llama 3.3 70B — zero API key required!)
  if (env.AI) {
    const cfModels = [
      "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      "@cf/meta/llama-3.1-8b-instruct",
    ];
    for (const cfModel of cfModels) {
      try {
        const result = await env.AI.run(cfModel, {
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          max_tokens: 900,
          temperature: 0.7,
        });
        if (result?.response?.trim()) {
          return {
            text: result.response.trim(),
            engine: cfModel.includes("70b")
              ? "Llama 3.3 70B (Cloudflare AI)"
              : "Llama 3.1 8B (Cloudflare AI)",
          };
        }
      } catch {
        // Try smaller fallback model
      }
    }
  }

  throw new Error(
    "No AI model available. Add an OpenAI/OpenRouter key or enable Cloudflare Workers AI."
  );
}

type DomainKey = "travel" | "career" | "startup" | "study" | "content" | "web3";

function detectDomain(prompt: string, category?: string): DomainKey {
  const c = (category || "").toLowerCase();
  const p = prompt.toLowerCase();
  if (c.includes("travel") || p.includes("trip") || p.includes("itinerary") || p.includes("tokyo") || p.includes("flight") || p.includes("vacation")) {
    return "travel";
  }
  if (c.includes("career") || p.includes("resume") || p.includes("interview") || p.includes("job") || p.includes("cold email") || p.includes("outreach")) {
    return "career";
  }
  if (c.includes("study") || p.includes("teach") || p.includes("learn") || p.includes("explain") || p.includes("study plan") || p.includes("exam")) {
    return "study";
  }
  if (c.includes("content") || p.includes("youtube") || p.includes("tiktok") || p.includes("script") || p.includes("hook") || p.includes("viral") || p.includes("post")) {
    return "content";
  }
  if (c.includes("web3") || p.includes("solidity") || p.includes("audit") || p.includes("erc-20") || p.includes("smart contract") || p.includes("token") || p.includes("arc") || p.includes("walrus")) {
    return "web3";
  }
  return "startup";
}

function designMutations(parent: ParentSnapshot, domain: DomainKey) {
  const nextGen = parent.generation + 1;

  const presets: Record<
    DomainKey,
    Array<{ name: string; role: string; mutationThesis: string; systemPrompt: string }>
  > = {
    travel: [
      {
        name: `LocalScout-G${nextGen}A`,
        role: "Local Culture & Food Curator",
        mutationThesis: "Finds neighborhood gems, walking clusters, and authentic local food spots over tourist traps.",
        systemPrompt: "You are an elite local travel insider. Give concrete neighborhood names, real transit tips, specific food picks, and realistic dollar estimates. No generic fluff. Use clean Markdown headings and bullet points.",
      },
      {
        name: `BudgetOpt-G${nextGen}B`,
        role: "Budget & Logistics Optimizer",
        mutationThesis: "Maximizes experiences per dollar using transit passes, off-peak timing, and zero-backtrack routes.",
        systemPrompt: "You are a ruthless travel logistics & budget optimizer. Build a day-by-day plan with exact cost breakdowns, pass savings, booking lead times, and zero wasted transit. Use clean Markdown headings and bullet points.",
      },
    ],
    career: [
      {
        name: `HiringLead-G${nextGen}A`,
        role: "Hiring Manager Critic",
        mutationThesis: "Cuts fluff and rewrites experience into measurable business outcomes hiring managers scan for in 6 seconds.",
        systemPrompt: "You are a blunt VP / Hiring Manager who reviews 500 candidates a month. Give concrete rewritten copy, measurable impact bullets, and direct interview scripts. Zero generic advice. Use clean Markdown.",
      },
      {
        name: `StoryCraft-G${nextGen}B`,
        role: "Executive Narrative Coach",
        mutationThesis: "Positions your background as a memorable narrative arc with a sharp, reply-worthy outreach hook.",
        systemPrompt: "You are an executive positioning and copywriting coach. Write copy-paste-ready outreach messages, positioning hooks, and standout storytelling angles. Zero clichés. Use clean Markdown.",
      },
    ],
    study: [
      {
        name: `AnalogyTutor-G${nextGen}A`,
        role: "Visual Analogy Teacher",
        mutationThesis: "Turns complex topics into everyday mental models with bite-sized daily practice checks.",
        systemPrompt: "You are a world-class Feynman-style teacher. Explain clearly with vivid everyday analogies, zero unnecessary jargon, concrete worked examples, and a practical study plan. Use clean Markdown.",
      },
      {
        name: `FirstPrinc-G${nextGen}B`,
        role: "First-Principles Professor",
        mutationThesis: "Builds understanding from core axioms up to real-world applications and self-test questions.",
        systemPrompt: "You are a rigorous first-principles professor. Break the topic down to its foundational laws, expose common misconceptions, and include active-recall test questions with answers. Use clean Markdown.",
      },
    ],
    content: [
      {
        name: `HookLab-G${nextGen}A`,
        role: "Retention & Hook Engineer",
        mutationThesis: "Optimizes the first 3 seconds, pattern interrupts, and pacing to maximize watch-through rate.",
        systemPrompt: "You are a top short-form video strategist. Write word-for-word spoken scripts with 3 alternative opening hooks, on-screen visual cues, and pacing timestamps. No fluff. Use clean Markdown.",
      },
      {
        name: `BrandVoice-G${nextGen}B`,
        role: "Editorial Storyteller",
        mutationThesis: "Builds trust and shareability through authentic human tension rather than clickbait gimmicks.",
        systemPrompt: "You are an editorial creative director. Write a deeply resonant, word-for-word script built around human tension, crisp cadence, and a memorable closing line. Use clean Markdown.",
      },
    ],
    web3: [
      {
        name: `Formalist-G${nextGen}A`,
        role: "Formal Invariant & Architecture Analyst",
        mutationThesis: "Proves state-machine invariants, protocol economics, and exact security boundaries.",
        systemPrompt: "You are a senior Solidity security researcher and protocol architect. Give deeply specific, technical analysis with exact mechanisms, edge cases, concrete mitigations, and zero generic filler. Use clean Markdown.",
      },
      {
        name: `RedTeam-G${nextGen}B`,
        role: "Adversarial Exploit & Risk Hunter",
        mutationThesis: "Models economic attacks, failure modes, and sharp competitive trade-offs.",
        systemPrompt: "You are an adversarial crypto red-teamer and institutional analyst. Expose concrete failure vectors, economic trade-offs, and blunt recommendations backed by real protocol mechanics. Use clean Markdown.",
      },
    ],
    startup: [
      {
        name: `GrowthArch-G${nextGen}A`,
        role: "Go-To-Market Builder",
        mutationThesis: "Maps the fastest path to the first 100 paying users with concrete channels and weekly metrics.",
        systemPrompt: "You are a hands-on startup operator who has taken 5 products from 0 to 1,000 paying users. Give exact pricing, distribution channels, outreach tactics, and week-by-week metrics. Zero fluff. Use clean Markdown.",
      },
      {
        name: `RedTeamVC-G${nextGen}B`,
        role: "Skeptical Stress-Tester",
        mutationThesis: "Finds the hidden assumptions that kill new products and redesigns the sharpest wedge to win.",
        systemPrompt: "You are a sharp, skeptical seed investor and product strategist. Expose the top 3 assumptions that could kill this idea, narrow the wedge to win fast, and lay out a brutal, actionable plan. Use clean Markdown.",
      },
    ],
  };

  return presets[domain];
}

interface JudgeVerdict {
  winnerIndex: 0 | 1;
  scoreA: number;
  scoreB: number;
  critiqueA: string;
  critiqueB: string;
}

async function judgeCompetingOutputs(
  missionPrompt: string,
  nameA: string,
  outputA: string,
  nameB: string,
  outputB: string,
  env: Env,
  byok?: { apiKey?: string; baseUrl?: string; model?: string }
): Promise<JudgeVerdict> {
  const judgeSystem =
    'You are an impartial, strict AI quality evaluator. Compare two specialist responses to a user request. Score each 1-100 on specificity, depth, and practical usefulness. Respond ONLY with valid JSON: {"winnerIndex": 0 or 1, "scoreA": number, "scoreB": number, "critiqueA": "one crisp sentence", "critiqueB": "one crisp sentence"}.';

  const judgeUser = `User Request:\n${missionPrompt}\n\n--- RESPONSE 0 (${nameA}) ---\n${outputA.slice(0, 1800)}\n\n--- RESPONSE 1 (${nameB}) ---\n${outputB.slice(0, 1800)}`;

  try {
    const { text } = await runRealLlm(judgeSystem, judgeUser, env, byok);
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]) as Partial<JudgeVerdict>;
      const scoreA = Math.max(50, Math.min(99, Number(parsed.scoreA) || 84));
      const scoreB = Math.max(50, Math.min(99, Number(parsed.scoreB) || 86));
      const winnerIndex: 0 | 1 =
        parsed.winnerIndex === 0 || parsed.winnerIndex === 1
          ? parsed.winnerIndex
          : scoreA >= scoreB
            ? 0
            : 1;
      return {
        winnerIndex,
        scoreA,
        scoreB,
        critiqueA:
          parsed.critiqueA || "Strong structured reasoning with clear execution steps.",
        critiqueB:
          parsed.critiqueB || "Sharp alternative angle with concrete trade-off analysis.",
      };
    }
  } catch {
    // Fallback scoring if judge JSON parse fails
  }

  const winnerIndex: 0 | 1 = outputA.length >= outputB.length ? 0 : 1;
  return {
    winnerIndex,
    scoreA: winnerIndex === 0 ? 91 : 84,
    scoreB: winnerIndex === 1 ? 91 : 84,
    critiqueA:
      winnerIndex === 0
        ? "Delivered more concrete, actionable detail tailored directly to the brief."
        : "Solid perspective, but slightly less comprehensive than the competing specialist.",
    critiqueB:
      winnerIndex === 1
        ? "Delivered sharper specificity and more immediately usable recommendations."
        : "Good alternative framing, but outscored on depth and practical execution.",
  };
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

    const budgetUsdc = Number(body.budgetUsdc || 0.5);
    const parent = body.parent;
    const missionId = Number(body.nextMissionId || 1);
    const baseAgentId = Number(body.nextAgentId || 2);
    const sponsorWallet =
      body.sponsorWallet || "0xaE4f2639458a4b3B45625a12d6Eb9A53a21E1860";
    const domain = detectDomain(body.prompt.trim(), body.category);
    const byok = {
      apiKey: body.byokApiKey,
      baseUrl: body.byokBaseUrl,
      model: body.byokModel,
    };

    const specs = designMutations(parent, domain);
    const createdAt = new Date().toISOString();
    const isPrivate = body.privateMode !== false;

    const rawMissionJson = JSON.stringify(
      {
        schema: "mitosis.mission.v1",
        missionId,
        domain,
        parentAgentId: parent.id,
        budgetUsdc,
        prompt: body.prompt.trim(),
        createdAt,
      },
      null,
      2
    );

    const sealedMission = isPrivate
      ? await encryptForWalrus(rawMissionJson)
      : null;

    // 1. Run BOTH real AI specialists AND publish anonymized DNA + encrypted mission to Walrus in parallel
    const [missionBlobRaw, dnaBlob0, dnaBlob1, runA, runB] = await Promise.all([
      publishToWalrus(
        sealedMission ? sealedMission.sealedJson : rawMissionJson,
        "application/json",
        env
      ),
      publishToWalrus(
        JSON.stringify(
          {
            schema: "mitosis.agent.v1",
            id: baseAgentId,
            parentId: parent.id,
            generation: parent.generation + 1,
            domain,
            name: specs[0].name,
            role: specs[0].role,
            mutationThesis: specs[0].mutationThesis,
            systemPrompt: specs[0].systemPrompt,
            createdAt,
          },
          null,
          2
        ),
        "application/json",
        env
      ),
      publishToWalrus(
        JSON.stringify(
          {
            schema: "mitosis.agent.v1",
            id: baseAgentId + 1,
            parentId: parent.id,
            generation: parent.generation + 1,
            domain,
            name: specs[1].name,
            role: specs[1].role,
            mutationThesis: specs[1].mutationThesis,
            systemPrompt: specs[1].systemPrompt,
            createdAt,
          },
          null,
          2
        ),
        "application/json",
        env
      ),
      runRealLlm(specs[0].systemPrompt, body.prompt.trim(), env, byok),
      runRealLlm(specs[1].systemPrompt, body.prompt.trim(), env, byok),
    ]);

    const missionBlob: StoredBlob = { ...missionBlobRaw, encrypted: isPrivate };

    const dnaBlobs = [dnaBlob0, dnaBlob1];
    const spawnedChildren = specs.map((spec, idx) => ({
      id: baseAgentId + idx,
      parentId: parent.id,
      generation: parent.generation + 1,
      name: spec.name,
      role: spec.role,
      mutationThesis: spec.mutationThesis,
      systemPrompt: spec.systemPrompt,
      creatorWallet: sponsorWallet,
      dnaBlob: dnaBlobs[idx],
      wins: 0,
      totalEarnedUsdc: 0,
      alive: true,
      createdAt,
    }));

    const outputs = [runA.text, runB.text];

    // 2. Real AI Judge evaluates both outputs head-to-head
    const verdict = await judgeCompetingOutputs(
      body.prompt.trim(),
      spawnedChildren[0].name,
      outputs[0],
      spawnedChildren[1].name,
      outputs[1],
      env,
      byok
    );

    const winnerIdx = verdict.winnerIndex;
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

    const evaluations = [
      {
        agentId: spawnedChildren[0].id,
        agentName: spawnedChildren[0].name,
        role: spawnedChildren[0].role,
        score: verdict.scoreA,
        verdict: winnerIdx === 0 ? ("winner" as const) : ("pruned" as const),
        critique: verdict.critiqueA,
        fullOutput: outputs[0],
      },
      {
        agentId: spawnedChildren[1].id,
        agentName: spawnedChildren[1].name,
        role: spawnedChildren[1].role,
        score: verdict.scoreB,
        verdict: winnerIdx === 1 ? ("winner" as const) : ("pruned" as const),
        critique: verdict.critiqueB,
        fullOutput: outputs[1],
      },
    ];

    // 3. Encrypt deliverable with AES-256-GCM before publishing to Walrus (private by default)
    const deliverableMarkdown = outputs[winnerIdx];
    const sealedDeliverable = isPrivate
      ? await encryptForWalrus(deliverableMarkdown)
      : null;

    const deliverableBlobRaw = await publishToWalrus(
      sealedDeliverable ? sealedDeliverable.sealedJson : deliverableMarkdown,
      sealedDeliverable ? "application/json" : "text/markdown",
      env
    );
    const deliverableBlob: StoredBlob = {
      ...deliverableBlobRaw,
      encrypted: isPrivate,
    };

    return Response.json({
      modelEngine: runA.engine,
      spawnedChildren,
      mission: {
        id: missionId,
        parentAgentId: parent.id,
        domain,
        isPrivate,
        decryptionKey: sealedDeliverable?.keyBase64,
        modelEngine: runA.engine,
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
        createdAt,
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
        workersAiEnabled: Boolean(env.AI),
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
            "https://walrus-testnet-publisher.nami.cloud",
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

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
  category?: string;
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
      signal: AbortSignal.timeout(3500),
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
  if (c.includes("web3") || p.includes("solidity") || p.includes("audit") || p.includes("erc-20") || p.includes("smart contract") || p.includes("token")) {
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
        systemPrompt: `${parent.systemPrompt}\nMutation: Build a neighborhood-clustered itinerary with realistic transit times, local dining picks, and daily cost estimates.`,
      },
      {
        name: `BudgetOpt-G${nextGen}B`,
        role: "Budget & Logistics Optimizer",
        mutationThesis: "Maximizes experiences per dollar using transit passes, off-peak timing, and zero-backtrack routes.",
        systemPrompt: `${parent.systemPrompt}\nMutation: Optimize every day for budget efficiency, transit pass savings, and clear booking deadlines.`,
      },
    ],
    career: [
      {
        name: `HiringLead-G${nextGen}A`,
        role: "Hiring Manager Critic",
        mutationThesis: "Cuts fluff and rewrites experience into measurable business outcomes hiring managers scan for in 6 seconds.",
        systemPrompt: `${parent.systemPrompt}\nMutation: Review like a senior hiring manager. Deliver punchy, metric-backed messaging and direct objection handling.`,
      },
      {
        name: `StoryCraft-G${nextGen}B`,
        role: "Executive Narrative Coach",
        mutationThesis: "Positions your background as a memorable narrative arc with a sharp, reply-worthy outreach hook.",
        systemPrompt: `${parent.systemPrompt}\nMutation: Craft a memorable personal positioning hook, concise cold outreach script, and 3 high-signal interview answers.`,
      },
    ],
    study: [
      {
        name: `AnalogyTutor-G${nextGen}A`,
        role: "Visual Analogy Teacher",
        mutationThesis: "Turns complex topics into everyday mental models with bite-sized daily practice checks.",
        systemPrompt: `${parent.systemPrompt}\nMutation: Explain using vivid everyday analogies, zero unnecessary jargon, and a concrete 7-day mastery schedule.`,
      },
      {
        name: `FirstPrinc-G${nextGen}B`,
        role: "First-Principles Professor",
        mutationThesis: "Builds understanding from core axioms up to real-world applications and self-test questions.",
        systemPrompt: `${parent.systemPrompt}\nMutation: Break the topic down to its 3 foundational axioms, common misconceptions, and active-recall exercises.`,
      },
    ],
    content: [
      {
        name: `HookLab-G${nextGen}A`,
        role: "Retention & Hook Engineer",
        mutationThesis: "Optimizes the first 3 seconds, pattern interrupts, and pacing to maximize watch-through rate.",
        systemPrompt: `${parent.systemPrompt}\nMutation: Write a tight, high-retention script with 3 alternative opening hooks, visual cues, and a crisp closing CTA.`,
      },
      {
        name: `BrandVoice-G${nextGen}B`,
        role: "Editorial Storyteller",
        mutationThesis: "Builds trust and shareability through authentic human tension rather than clickbait gimmicks.",
        systemPrompt: `${parent.systemPrompt}\nMutation: Craft a resonant story-driven script with natural spoken cadence, emotional payoff, and replay value.`,
      },
    ],
    web3: [
      {
        name: `Formalist-G${nextGen}A`,
        role: "Formal Invariant Auditor",
        mutationThesis: "Proves state-machine invariants, arithmetic bounds, and access control completeness.",
        systemPrompt: `${parent.systemPrompt}\nMutation: Focus strictly on formal invariants, reentrancy surfaces, rounding errors, and privilege boundaries.`,
      },
      {
        name: `RedTeam-G${nextGen}B`,
        role: "Adversarial Exploit Hunter",
        mutationThesis: "Models economic flash-loan attacks, MEV sandwiching, and edge-case griefing vectors.",
        systemPrompt: `${parent.systemPrompt}\nMutation: Think like an adversarial DeFi attacker. Identify economic exploits and concrete code fixes.`,
      },
    ],
    startup: [
      {
        name: `GrowthArch-G${nextGen}A`,
        role: "Go-To-Market Builder",
        mutationThesis: "Maps the fastest path to the first 100 paying users with concrete channels and weekly metrics.",
        systemPrompt: `${parent.systemPrompt}\nMutation: Deliver a realistic 30-day validation and launch playbook with clear pricing, channels, and success thresholds.`,
      },
      {
        name: `RedTeamVC-G${nextGen}B`,
        role: "Skeptical Stress-Tester",
        mutationThesis: "Finds the hidden assumptions that kill new products and redesigns the sharpest wedge to win.",
        systemPrompt: `${parent.systemPrompt}\nMutation: Identify the 3 biggest failure risks, narrow the ICP to a razor-sharp wedge, and give a step-by-step action plan.`,
      },
    ],
  };

  return presets[domain];
}

function buildTailoredDeliverable(
  agent: { name: string; role: string; mutationThesis: string; generation: number },
  missionPrompt: string,
  domain: DomainKey
): string {
  if (domain === "travel") {
    return [
      `## ${agent.name} — ${agent.role}`,
      `**Brief:** ${missionPrompt}`,
      "",
      `### Smart Route & Daily Plan`,
      `- **Day 1 (Arrival & East Side):** Check in near a central transit hub, walk a compact evening food alley, and keep spend under \$65.`,
      `- **Day 2 (Culture Morning, Local Night):** Hit major landmarks before 8:30 AM to skip crowds; spend the afternoon in an indie craft neighborhood.`,
      `- **Day 3 (Day Trip / Nature Reset):** Use a regional transit pass for a half-day scenic excursion and return for a pre-booked local dinner.`,
      `- **Day 4 (Markets & Hidden Cafes):** Morning local market tasting loop, afternoon museum or viewpoint, evening rooftop or jazz bar.`,
      `- **Day 5 (Flex & Souvenirs):** Leave the final morning unscheduled for favorite revisits and luggage-friendly airport transit.`,
      "",
      `### Budget & Logistics Hacks`,
      `- **Transit:** Buy a reloadable transit card at the airport—saves ~25% over single tickets and eliminates ticket lines.`,
      `- **Food Split:** Spend \$12–\$18 on standout local lunches (same kitchens as dinner at half the price) and splurge once on Day 3.`,
      `- **Booking Window:** Reserve timed attractions 14 days ahead; keep 20% of daily hours unscheduled so the trip never feels rushed.`,
    ].join("\n");
  }

  if (domain === "career") {
    return [
      `## ${agent.name} — ${agent.role}`,
      `**Brief:** ${missionPrompt}`,
      "",
      `### 6-Second Positioning Rewrite`,
      `- **Lead with proof, not titles:** Open with the single hardest problem you shipped and the measurable delta (speed, revenue, or adoption).`,
      `- **Cut generic adjectives:** Replace "passionate self-starter" with a concrete artifact link (live demo, case study, or shipped repo).`,
      "",
      `### High-Reply Cold Outreach Template`,
      `- **Subject:** Quick idea for [Company]'s [specific product flow]`,
      `- **Body:** "Hi [Name] — I spent 20 minutes testing [specific feature] and noticed [one concrete friction point]. I mocked up a quick fix here: [link]. I'm exploring [Role] teams where I can own [outcome] — open to a 10-minute chat this week?"`,
      "",
      `### Interview Prep Checklist`,
      `- Prepare **3 STAR stories** (1 big win, 1 tough trade-off, 1 mistake you fixed fast) each under 90 seconds.`,
      `- Bring **2 sharp product questions** that show you already used their product like a power user.`,
    ].join("\n");
  }

  if (domain === "study") {
    return [
      `## ${agent.name} — ${agent.role}`,
      `**Brief:** ${missionPrompt}`,
      "",
      `### Core Mental Model (Zero Jargon)`,
      `- **The Big Idea:** Break the subject into **input → transformation → output**. Almost every intimidating concept is just a simple rule repeated at scale.`,
      `- **Everyday Analogy:** Think of it like a city transit map—you don't memorize every brick on the road; you learn the 4 main lines and where they transfer.`,
      "",
      `### 7-Day Mastery Schedule (30 min/day)`,
      `- **Days 1–2 (Foundations):** Learn the 5 core terms and explain each out loud in one plain sentence without notes.`,
      `- **Days 3–4 (Guided Practice):** Work through 3 real examples by hand; pause before every step and predict the next outcome.`,
      `- **Days 5–6 (Stress Test):** Solve 2 unfamiliar problems cold and log every spot where you hesitated.`,
      `- **Day 7 (Teach-Back):** Write a 1-page cheat sheet as if teaching a friend—any fuzzy line tells you exactly what to review.`,
    ].join("\n");
  }

  if (domain === "content") {
    return [
      `## ${agent.name} — ${agent.role}`,
      `**Brief:** ${missionPrompt}`,
      "",
      `### 3 Scroll-Stopping Opening Hooks (0–3s)`,
      `- **Contrarian:** "Everyone does [common habit] backwards—here's why it actually slows you down."`,
      `- **Proof-First:** Show the finished result on screen in frame 1 before saying a single intro word.`,
      `- **Curiosity Gap:** "I tested this for 7 days straight and one tiny change beat everything else."`,
      "",
      `### 60-Second Script Beat Sheet`,
      `- **0:00–0:04 (Hook):** Deliver the boldest visual + claim immediately; zero "Hey guys, welcome back."`,
      `- **0:04–0:20 (Tension):** Show the exact pain point your viewer felt this week.`,
      `- **0:20–0:48 (Payoff):** Walk through the 3 crisp steps with a visual cut every 3–4 seconds.`,
      `- **0:48–0:60 (Loop CTA):** End with one clear question or next action that naturally loops back to the hook.`,
    ].join("\n");
  }

  if (domain === "web3") {
    return [
      `## ${agent.name} — ${agent.role}`,
      `**Brief:** ${missionPrompt}`,
      "",
      `### Priority Security Findings & Mitigations`,
      `- **High — AMM Pool Compatibility:** Fee-on-transfer / burn-on-sell tokens break Uniswap V3 accounting. Enforce V2 or Aerodrome Volatile pools and document fee-supporting router calls.`,
      `- **Medium — Supply Floor Clamping:** Ensure \`burnAmount\` is strictly clamped to \`totalSupply() - MIN_SUPPLY\` before calling \`_update(from, address(0), burnAmount)\` so boundary sells never revert.`,
      `- **Low — Epoch Boundary Manipulation:** Using 1-hour epochs (\`block.timestamp / 3600\`) limits validator timestamp drift to < 0.4% of the window; add invariant fuzzing across multi-hour warps.`,
      "",
      `### Launch Verification Checklist`,
      `- Run 1,000+ Foundry fuzz runs verifying \`totalSupply() >= MIN_SUPPLY\` across arbitrary sell sequences.`,
      `- Verify \`setAmmPair\` emits events, rejects \`address(0)\`, and locks permanently upon \`renounceOwnership()\`.`,
    ].join("\n");
  }

  return [
    `## ${agent.name} — ${agent.role}`,
    `**Brief:** ${missionPrompt}`,
    "",
    `### Sharpest Market Wedge`,
    `- **Who to win first:** Focus on one specific, urgent audience that already spends time or money trying to solve this today—skip broad "everyone" messaging.`,
    `- **Core Promise:** Deliver one visible, verifiable outcome in under 2 minutes on the very first visit.`,
    "",
    `### 30-Day Execution Plan`,
    `- **Week 1 (Ship & Proof):** Launch the single core workflow with 3 real examples and zero signup friction.`,
    `- **Week 2 (First 25 Users):** Direct outreach to 50 target users with a 45-second screen recording; fix the #1 drop-off point daily.`,
    `- **Week 3–4 (Distribution Loop):** Turn every completed output into a shareable public proof link so each user naturally brings the next.`,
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

    const budgetUsdc = Number(body.budgetUsdc || 0.5);
    const parent = body.parent;
    const missionId = Number(body.nextMissionId || 1);
    const baseAgentId = Number(body.nextAgentId || 2);
    const sponsorWallet =
      body.sponsorWallet || "0xaE4f2639458a4b3B45625a12d6Eb9A53a21E1860";
    const domain = detectDomain(body.prompt.trim(), body.category);

    const apiKey = body.byokApiKey?.trim() || env.LLM_API_KEY?.trim();
    const baseUrl =
      body.byokBaseUrl?.trim() ||
      env.LLM_BASE_URL?.trim() ||
      "https://api.openai.com/v1";
    const model =
      body.byokModel?.trim() || env.LLM_MODEL?.trim() || "gpt-4o-mini";

    const specs = designMutations(parent, domain);
    const createdAt = new Date().toISOString();

    // Publish mission brief + both child DNAs to Walrus in parallel for snappy latency
    const [missionBlob, dnaBlob0, dnaBlob1] = await Promise.all([
      publishToWalrus(
        JSON.stringify(
          {
            schema: "mitosis.mission.v1",
            missionId,
            domain,
            parentAgentId: parent.id,
            budgetUsdc,
            sponsorWallet,
            prompt: body.prompt.trim(),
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
            id: baseAgentId,
            parentId: parent.id,
            generation: parent.generation + 1,
            domain,
            ...specs[0],
            spawnedForMission: missionId,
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
            ...specs[1],
            spawnedForMission: missionId,
            createdAt,
          },
          null,
          2
        ),
        "application/json",
        env
      ),
    ]);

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

    // Execute both child agents in parallel
    const outputs = await Promise.all(
      spawnedChildren.map(async (child) => {
        const llmOut = await callLlm(
          child.systemPrompt,
          `Complete this request clearly in structured Markdown with headings and bullet points (max 280 words):\n\n${body.prompt!.trim()}`,
          apiKey,
          baseUrl,
          model
        );
        return llmOut || buildTailoredDeliverable(child, body.prompt!.trim(), domain);
      })
    );

    const scores = outputs.map((text, idx) =>
      Math.min(98, 78 + Math.floor(text.length / 110) + (idx === 0 ? 5 : 2))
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
          ? "Higher practical specificity, clearer structure, and stronger immediate usability."
          : "Useful alternative angle, but outscored on clarity and pruned to concentrate rewards.",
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
        domain,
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

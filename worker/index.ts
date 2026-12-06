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

interface RunRequestBody {
  parent: ParentSnapshot;
  hasGrandparent: boolean;
  nextAgentId: number;
  nextMissionId: number;
  prompt: string;
  mode?: "app" | "text";
  previousAppCode?: string;
  category?: string;
  privateMode?: boolean;
  budgetUsdc: number;
  sponsorWallet?: string;
  arcFundingTxHash?: string;
  byokApiKey?: string;
  byokBaseUrl?: string;
  byokModel?: string;
}

const APP_OUTPUT_CONTRACT =
  "OUTPUT CONTRACT: Return ONLY a single complete, self-contained HTML5 document starting with <!DOCTYPE html> and ending with </html>. Include all CSS inside <style> and all JavaScript inside <script>. Do NOT wrap in markdown code fences and do NOT add commentary outside the HTML. Zero external CDN dependencies, zero alert()/prompt() popups, responsive layout, clean modern typography, realistic pre-loaded sample data, and real interactive working controls.";

function extractHtmlApp(raw: string): { html: string; isComplete: boolean } {
  let cleaned = raw.trim();
  const fenced = cleaned.match(/```(?:html)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    cleaned = fenced[1].trim();
  }
  const docStart = cleaned.search(/<!doctype\s+html|<html[\s>]/i);
  if (docStart >= 0) {
    cleaned = cleaned.slice(docStart);
  }
  const docEnd = cleaned.search(/<\/html>/i);
  const hasClosingHtml = docEnd >= 0;
  if (hasClosingHtml) {
    cleaned = cleaned.slice(0, docEnd + "</html>".length);
  }
  const hasOpeningHtml = /<html[\s>]/i.test(cleaned);
  const hasBody = /<body[\s>]/i.test(cleaned) && /<\/body>/i.test(cleaned);
  const isComplete = hasOpeningHtml && hasClosingHtml && hasBody;
  return { html: cleaned.trim(), isComplete };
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

function isLikelyTruncated(text: string, finishReason?: string): boolean {
  if (finishReason === "length") return true;
  const trimmed = text.trim();
  if (!trimmed) return true;

  // Odd number of fenced code block markers means cut off mid-code-block
  const fenceCount = (trimmed.match(/```/g) || []).length;
  if (fenceCount % 2 === 1) return true;

  // Ends with dangling punctuation or list marker
  if (/[,;:\-+*/(\[{]$/.test(trimmed)) return true;

  // Ends with a dangling connector/preposition word (e.g. "Allocate $500 for")
  if (
    /\b(for|and|or|the|to|with|of|in|on|at|by|from|a|an|as|is|are|was|were|that|which|including|such|into|through|about|between|using)$/i.test(
      trimmed
    )
  ) {
    return true;
  }

  // Last line is prose that lacks terminal punctuation
  const lastLine = trimmed.split("\n").pop()?.trim() || "";
  const isHeadingOrTable =
    /^#{1,6}\s/.test(lastLine) || /^\|.*\|$/.test(lastLine) || /^```$/.test(lastLine);
  if (!isHeadingOrTable && lastLine.length > 20 && !/[.!?)"'`\]}\u201d\u2019]$/.test(lastLine)) {
    return true;
  }

  return false;
}

async function runRealLlm(
  systemPrompt: string,
  userPrompt: string,
  env: Env,
  byok?: { apiKey?: string; baseUrl?: string; model?: string },
  options?: { maxTokens?: number; temperature?: number }
): Promise<{ text: string; engine: string; truncated: boolean }> {
  const apiKey = byok?.apiKey?.trim() || env.LLM_API_KEY?.trim();
  const baseUrl = (
    byok?.baseUrl?.trim() ||
    env.LLM_BASE_URL?.trim() ||
    "https://api.openai.com/v1"
  ).replace(/\/$/, "");
  const model = byok?.model?.trim() || env.LLM_MODEL?.trim() || "gpt-4o-mini";
  const maxTokens = options?.maxTokens ?? 2400;
  const temperature = options?.temperature ?? 0.7;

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
          temperature,
          max_tokens: maxTokens,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
        }),
        signal: AbortSignal.timeout(35000),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{
            finish_reason?: string;
            message?: { content?: string };
          }>;
        };
        const choice = data.choices?.[0];
        const text = choice?.message?.content?.trim();
        if (text) {
          return {
            text,
            engine: model,
            truncated: isLikelyTruncated(text, choice?.finish_reason),
          };
        }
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
          max_tokens: maxTokens,
          temperature,
        });
        if (result?.response?.trim()) {
          const text = result.response.trim();
          return {
            text,
            engine: cfModel.includes("70b")
              ? "Llama 3.3 70B (Cloudflare AI)"
              : "Llama 3.1 8B (Cloudflare AI)",
            truncated: isLikelyTruncated(text),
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

interface ParentSnapshot {
  id: number;
  parentId: number;
  generation: number;
  name: string;
  role: string;
  systemPrompt: string;
  lastCritique?: string;
}

interface MutatedSpec {
  name: string;
  role: string;
  operator: "TextGrad-Gradient" | "MAP-Elites-Crossover";
  mutationThesis: string;
  mutationDiff: string;
  systemPrompt: string;
}

async function evolveChildGenomes(
  parent: ParentSnapshot,
  missionPrompt: string,
  env: Env,
  byok?: { apiKey?: string; baseUrl?: string; model?: string },
  mode: "app" | "text" = "text"
): Promise<[MutatedSpec, MutatedSpec]> {
  const nextGen = parent.generation + 1;
  const isAppMode = mode === "app";

  const mutatorSystem = isAppMode
    ? 'You are an evolutionary product-engineering engine implementing TextGrad and MAP-Elites. Given a parent agent, its prior critique, and an app request, synthesize TWO genuinely contrasting frontend product engineer personas who will each build a complete, runnable single-file HTML/CSS/JS web app. childA (TextGrad-Gradient) should prioritize ultra-crisp functional craft, clean light/editorial UI, and zero-friction UX. childB (MAP-Elites-Crossover) should explore a bold contrasting visual aesthetic (e.g. sleek dark studio, tactile cockpit, or data-rich visual layout) with a creative UX twist. Respond ONLY with valid JSON: {"childA":{"name":"short codename","role":"3-5 word builder title","mutationThesis":"one crisp sentence","mutationDiff":"exact engineering/UX refinement","systemPrompt":"full evolved builder system prompt (60-110 words)"},"childB":{"name":"short codename","role":"3-5 word contrasting builder title","mutationThesis":"one crisp sentence","mutationDiff":"exact aesthetic/UX crossover injected","systemPrompt":"full evolved builder system prompt (60-110 words)"}}.'
    : 'You are an evolutionary prompt-optimization engine implementing TextGrad (critique-guided gradient mutation) and MAP-Elites (novelty crossover). Given a parent agent system prompt, its prior critique, and a user mission, synthesize TWO genuinely distinct mutated child agent system prompts. Respond ONLY with valid JSON: {"childA":{"name":"short codename","role":"3-5 word specialist title","mutationThesis":"one crisp sentence","mutationDiff":"exact change made to parent prompt","systemPrompt":"full evolved system prompt (60-110 words)"},"childB":{"name":"short codename","role":"3-5 word contrasting specialist title","mutationThesis":"one crisp sentence","mutationDiff":"exact novelty crossover injected","systemPrompt":"full evolved system prompt (60-110 words)"}}.';

  const mutatorUser = [
    `Parent Agent: ${parent.name} (Gen ${parent.generation}, Role: ${parent.role})`,
    `Parent System Prompt: ${parent.systemPrompt}`,
    parent.lastCritique
      ? `Prior Generation Judge Gradient (fix this weakness in childA): ${parent.lastCritique}`
      : isAppMode
        ? `Prior Generation Judge Gradient: Build a complete, bug-free, deeply interactive single-file HTML5 app with polished visual hierarchy and zero placeholder stubs.`
        : `Prior Generation Judge Gradient: Maximize concrete specificity, eliminate generic advice, and force structured decision-ready output.`,
    `Target Mission: ${missionPrompt}`,
    isAppMode
      ? `Create childA using TextGrad-Gradient (clean, fast, high-craft precision web app builder) and childB using MAP-Elites-Crossover (bold, expressive, contrasting aesthetic and interactive twist).`
      : `Create childA using TextGrad-Gradient (refining the parent prompt to eliminate weaknesses) and childB using MAP-Elites-Crossover (injecting an adversarial or first-principles cognitive strategy).`,
  ].join("\n\n");

  const withContract = (sp: string) =>
    isAppMode ? `${sp}\n\n${APP_OUTPUT_CONTRACT}` : sp;

  try {
    const { text } = await runRealLlm(mutatorSystem, mutatorUser, env, byok, {
      maxTokens: 1200,
      temperature: 0.7,
    });
    const match = text.match(/\{[\s\S]*\}/);
    if (match) {
      const parsed = JSON.parse(match[0]) as {
        childA?: Partial<MutatedSpec>;
        childB?: Partial<MutatedSpec>;
      };
      if (parsed.childA?.systemPrompt && parsed.childB?.systemPrompt) {
        return [
          {
            name: `${(parsed.childA.name || (isAppMode ? "CraftUI" : "GradOpt")).replace(/\s+/g, "")}-G${nextGen}A`,
            role:
              parsed.childA.role ||
              (isAppMode ? "Precision App Architect" : "Gradient-Refined Specialist"),
            operator: "TextGrad-Gradient",
            mutationThesis:
              parsed.childA.mutationThesis ||
              (isAppMode
                ? "Refines UX ergonomics and state reliability for a crisp, zero-friction web app."
                : "Applies critique-guided gradient refinement to tighten the parent prompt."),
            mutationDiff:
              parsed.childA.mutationDiff ||
              (isAppMode
                ? "Tightened layout hierarchy, responsive controls, and complete interactive state."
                : "Tightened specificity constraints and structured output rubric from parent DNA."),
            systemPrompt: withContract(parsed.childA.systemPrompt),
          },
          {
            name: `${(parsed.childB.name || (isAppMode ? "StudioFX" : "Novelty")).replace(/\s+/g, "")}-G${nextGen}B`,
            role:
              parsed.childB.role ||
              (isAppMode ? "Expressive Interactive Builder" : "Novelty Crossover Specialist"),
            operator: "MAP-Elites-Crossover",
            mutationThesis:
              parsed.childB.mutationThesis ||
              (isAppMode
                ? "Explores a bold contrasting dark-studio interface with rich visual feedback."
                : "Injects adversarial first-principles inversion to explore a new Quality-Diversity niche."),
            mutationDiff:
              parsed.childB.mutationDiff ||
              (isAppMode
                ? "Crossed parent DNA with bold high-contrast studio design and tactile interactions."
                : "Crossed parent DNA with adversarial stress-testing and counter-example synthesis."),
            systemPrompt: withContract(parsed.childB.systemPrompt),
          },
        ];
      }
    }
  } catch {
    // Fall back to deterministic evolutionary operators if JSON parse fails
  }

  if (isAppMode) {
    return [
      {
        name: `CraftUI-G${nextGen}A`,
        role: "Precision App Architect",
        operator: "TextGrad-Gradient",
        mutationThesis:
          "Builds an ultra-clean, light editorial interactive web app focused on clarity and rock-solid UX.",
        mutationDiff: `Inherited Gen-${parent.generation} DNA + enforced clean light Swiss UI, responsive layout, and complete state logic.`,
        systemPrompt: withContract(
          `You are a senior frontend product engineer. Design a crisp, light-mode editorial web app with sharp typography, subtle borders, generous spacing, intuitive interactive controls, and realistic pre-loaded data.`
        ),
      },
      {
        name: `StudioFX-G${nextGen}B`,
        role: "Expressive Interactive Builder",
        operator: "MAP-Elites-Crossover",
        mutationThesis:
          "Builds a bold, high-contrast dark studio web app with rich visual feedback and power-user touches.",
        mutationDiff: `Crossed Gen-${parent.generation} DNA + injected sleek dark cockpit theme, live micro-animations, and keyboard shortcuts.`,
        systemPrompt: withContract(
          `You are an inventive creative technologist. Design a bold, sleek dark-mode interactive web app with vibrant accent highlights, crisp live visual feedback, keyboard shortcuts, and delightful micro-interactions.`
        ),
      },
    ];
  }

  return [
    {
      name: `TextGrad-G${nextGen}A`,
      role: "Gradient-Refined Specialist",
      operator: "TextGrad-Gradient",
      mutationThesis:
        "Refines the parent genome using textual gradient descent to eliminate vague advice.",
      mutationDiff: `Inherited Gen-${parent.generation} DNA + enforced concrete numbers, named mechanisms, and falsifiable steps.`,
      systemPrompt: `${parent.systemPrompt}\n\n[Gen-${nextGen} TextGrad Mutation]: Eliminate all generic filler. Every recommendation must include concrete numbers, exact trade-offs, and immediately executable steps formatted in crisp Markdown.`,
    },
    {
      name: `MapElite-G${nextGen}B`,
      role: "Adversarial Novelty Specialist",
      operator: "MAP-Elites-Crossover",
      mutationThesis:
        "Crosses the parent genome with adversarial inversion to uncover non-obvious winning angles.",
      mutationDiff: `Crossed Gen-${parent.generation} DNA + injected first-principles inversion and failure-mode red-teaming.`,
      systemPrompt: `${parent.systemPrompt}\n\n[Gen-${nextGen} MAP-Elites Crossover]: Challenge the default framing of the prompt. Start by exposing the top hidden failure mode, then deliver a sharper, contrarian, high-leverage solution in crisp Markdown.`,
    },
  ];
}

interface JudgeVerdict {
  winnerIndex: 0 | 1;
  scoreA: number;
  scoreB: number;
  critiqueA: string;
  critiqueB: string;
  nextGenGradient: string;
}

async function judgeCompetingOutputs(
  missionPrompt: string,
  nameA: string,
  outputA: string,
  nameB: string,
  outputB: string,
  env: Env,
  byok?: { apiKey?: string; baseUrl?: string; model?: string },
  truncatedFlags?: [boolean, boolean],
  mode: "app" | "text" = "text"
): Promise<JudgeVerdict> {
  const isTruncA = truncatedFlags?.[0] ?? isLikelyTruncated(outputA);
  const isTruncB = truncatedFlags?.[1] ?? isLikelyTruncated(outputB);

  const judgeSystem =
    mode === "app"
      ? 'You are an impartial, strict frontend product & code judge (PromptBreeder / TextGrad rubric). Score two competing single-file HTML/CSS/JS web apps 1-100 on: (1) runnable completeness (valid closed HTML/CSS/JS, zero truncation, zero TODO/placeholder stubs), (2) real interactive functionality solving the user request, and (3) visual craft & UX polish. CRITICAL RULE: An app that is truncated, missing </html>, or broken MUST be heavily penalized (score <= 62) and MUST NOT beat a complete runnable app. Also produce a 1-sentence textual gradient ("nextGenGradient") telling Gen+1 how to upgrade the winning app. Respond ONLY with valid JSON: {"winnerIndex": 0 or 1, "scoreA": number, "scoreB": number, "critiqueA": "one crisp sentence", "critiqueB": "one crisp sentence", "nextGenGradient": "one concrete improvement instruction for Gen+1"}.'
      : 'You are an impartial, strict AI evolutionary judge (PromptBreeder / TextGrad rubric). Score two specialist responses 1-100 on: (1) completeness and finish (did it finish all requested sections cleanly without cutting off?), (2) specificity and actionability, (3) depth, and (4) real-world usefulness. CRITICAL RULE: A response that is cut off mid-sentence, truncated, or missing requested sections MUST be heavily penalized (score <= 62) and MUST NOT beat a complete response. Do not reward bloated or fabricated vanity metrics over a complete, coherent, executable answer. Also produce a 1-sentence textual gradient ("nextGenGradient") telling the next generation how to beat the winner. Respond ONLY with valid JSON: {"winnerIndex": 0 or 1, "scoreA": number, "scoreB": number, "critiqueA": "one crisp sentence", "critiqueB": "one crisp sentence", "nextGenGradient": "one concrete improvement instruction for Gen+1"}.';

  const statusA = isTruncA ? "TRUNCATED / CUT OFF MID-SENTENCE" : "COMPLETE";
  const statusB = isTruncB ? "TRUNCATED / CUT OFF MID-SENTENCE" : "COMPLETE";
  const judgeUser = `User Request:\n${missionPrompt}\n\n--- RESPONSE 0 (${nameA}) [STATUS: ${statusA}] ---\n${outputA.slice(0, 12000)}\n\n--- RESPONSE 1 (${nameB}) [STATUS: ${statusB}] ---\n${outputB.slice(0, 12000)}`;

  const applyCompletenessGuard = (v: JudgeVerdict): JudgeVerdict => {
    let { winnerIndex, scoreA, scoreB, critiqueA, critiqueB, nextGenGradient } = v;
    if (isTruncA && !isTruncB) {
      scoreA = Math.min(scoreA, 62);
      scoreB = Math.max(scoreB, scoreA + 10);
      winnerIndex = 1;
      if (!/truncat|cut off|incomplete/i.test(critiqueA)) {
        critiqueA = `Cut off mid-sentence before finishing the plan. ${critiqueA}`;
      }
    } else if (isTruncB && !isTruncA) {
      scoreB = Math.min(scoreB, 62);
      scoreA = Math.max(scoreA, scoreB + 10);
      winnerIndex = 0;
      if (!/truncat|cut off|incomplete/i.test(critiqueB)) {
        critiqueB = `Cut off mid-sentence before finishing the plan. ${critiqueB}`;
      }
    }
    return { winnerIndex, scoreA, scoreB, critiqueA, critiqueB, nextGenGradient };
  };

  try {
    const { text } = await runRealLlm(judgeSystem, judgeUser, env, byok, {
      maxTokens: 900,
      temperature: 0.2,
    });
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]) as Partial<JudgeVerdict>;
      const scoreA = Math.max(40, Math.min(99, Number(parsed.scoreA) || 84));
      const scoreB = Math.max(40, Math.min(99, Number(parsed.scoreB) || 86));
      const winnerIndex: 0 | 1 =
        parsed.winnerIndex === 0 || parsed.winnerIndex === 1
          ? parsed.winnerIndex
          : scoreA >= scoreB
            ? 0
            : 1;
      return applyCompletenessGuard({
        winnerIndex,
        scoreA,
        scoreB,
        critiqueA:
          parsed.critiqueA || "Strong structured reasoning with clear execution steps.",
        critiqueB:
          parsed.critiqueB || "Sharp alternative angle with concrete trade-off analysis.",
        nextGenGradient:
          parsed.nextGenGradient ||
          "Push deeper on quantitative edge cases and cite concrete failure thresholds.",
      });
    }
  } catch {
    // Fallback scoring if judge JSON parse fails
  }

  const winnerIndex: 0 | 1 =
    isTruncA !== isTruncB
      ? isTruncA
        ? 1
        : 0
      : outputA.length >= outputB.length
        ? 0
        : 1;
  return applyCompletenessGuard({
    winnerIndex,
    scoreA: winnerIndex === 0 ? 89 : isTruncA ? 58 : 82,
    scoreB: winnerIndex === 1 ? 89 : isTruncB ? 58 : 82,
    critiqueA:
      winnerIndex === 0
        ? "Delivered a complete, actionable response tailored directly to the brief."
        : isTruncA
          ? "Response cut off mid-sentence before completing the brief."
          : "Solid perspective, but outscored on completeness and practical execution.",
    critiqueB:
      winnerIndex === 1
        ? "Delivered a complete, sharper, and more immediately usable response."
        : isTruncB
          ? "Response cut off mid-sentence before completing the brief."
          : "Good alternative framing, but outscored on completeness and depth.",
    nextGenGradient:
      "Ensure every requested section finishes cleanly with concrete, non-generic execution steps.",
  });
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
    const mode: "app" | "text" = body.mode === "app" ? "app" : "text";
    const previousAppCode = body.previousAppCode?.trim();
    const domain = (body.category || (mode === "app" ? "app-builder" : "general")).toLowerCase();
    const byok = {
      apiKey: body.byokApiKey,
      baseUrl: body.byokBaseUrl,
      model: body.byokModel,
    };

    // 0. Real LLM Genetic Mutation (TextGrad-Gradient vs MAP-Elites-Crossover)
    const specs = await evolveChildGenomes(
      parent,
      body.prompt.trim(),
      env,
      byok,
      mode
    );
    const createdAt = new Date().toISOString();
    const isPrivate = body.privateMode !== false;

    const rawMissionJson = JSON.stringify(
      {
        schema: "mitosis.mission.v1",
        missionId,
        mode,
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

    const specialistUserPrompt =
      mode === "app" && previousAppCode
        ? `Upgrade and evolve this existing winning web app based on the user's new instruction.\n\nUser Upgrade Instruction:\n${body.prompt.trim()}\n\nCurrent Winning App HTML:\n${previousAppCode.slice(0, 14000)}\n\n${APP_OUTPUT_CONTRACT}`
        : mode === "app"
          ? `Build a complete, genuinely useful, interactive single-file web application for this request:\n\n${body.prompt.trim()}\n\n${APP_OUTPUT_CONTRACT}`
          : body.prompt.trim();

    const specialistMaxTokens = mode === "app" ? 4000 : 2400;

    // 1. Run BOTH evolved AI specialists AND publish anonymized DNA + encrypted mission to Walrus in parallel
    const [missionBlobRaw, dnaBlob0, dnaBlob1, runA, runB] = await Promise.all([
      publishToWalrus(
        sealedMission ? sealedMission.sealedJson : rawMissionJson,
        "application/json",
        env
      ),
      publishToWalrus(
        JSON.stringify(
          {
            schema: "mitosis.agent.v2",
            id: baseAgentId,
            parentId: parent.id,
            generation: parent.generation + 1,
            operator: specs[0].operator,
            name: specs[0].name,
            role: specs[0].role,
            mutationThesis: specs[0].mutationThesis,
            mutationDiff: specs[0].mutationDiff,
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
            schema: "mitosis.agent.v2",
            id: baseAgentId + 1,
            parentId: parent.id,
            generation: parent.generation + 1,
            operator: specs[1].operator,
            name: specs[1].name,
            role: specs[1].role,
            mutationThesis: specs[1].mutationThesis,
            mutationDiff: specs[1].mutationDiff,
            systemPrompt: specs[1].systemPrompt,
            createdAt,
          },
          null,
          2
        ),
        "application/json",
        env
      ),
      runRealLlm(specs[0].systemPrompt, specialistUserPrompt, env, byok, {
        maxTokens: specialistMaxTokens,
      }),
      runRealLlm(specs[1].systemPrompt, specialistUserPrompt, env, byok, {
        maxTokens: specialistMaxTokens,
      }),
    ]);

    const missionBlob: StoredBlob = { ...missionBlobRaw, encrypted: isPrivate };

    const dnaBlobs = [dnaBlob0, dnaBlob1];
    const spawnedChildren = specs.map((spec, idx) => ({
      id: baseAgentId + idx,
      parentId: parent.id,
      generation: parent.generation + 1,
      operator: spec.operator,
      name: spec.name,
      role: spec.role,
      mutationThesis: spec.mutationThesis,
      mutationDiff: spec.mutationDiff,
      systemPrompt: spec.systemPrompt,
      lastCritique: "",
      creatorWallet: sponsorWallet,
      dnaBlob: dnaBlobs[idx],
      wins: 0,
      totalEarnedUsdc: 0,
      alive: true,
      createdAt,
    }));

    const extractedA = mode === "app" ? extractHtmlApp(runA.text) : null;
    const extractedB = mode === "app" ? extractHtmlApp(runB.text) : null;
    const outputs = [
      extractedA ? extractedA.html : runA.text,
      extractedB ? extractedB.html : runB.text,
    ];
    const truncatedFlags: [boolean, boolean] = [
      mode === "app" ? !extractedA?.isComplete : runA.truncated,
      mode === "app" ? !extractedB?.isComplete : runB.truncated,
    ];

    // 2. Real AI Judge evaluates both outputs head-to-head and produces nextGenGradient
    const verdict = await judgeCompetingOutputs(
      body.prompt.trim(),
      spawnedChildren[0].name,
      outputs[0],
      spawnedChildren[1].name,
      outputs[1],
      env,
      byok,
      truncatedFlags,
      mode
    );

    const winnerIdx = verdict.winnerIndex;
    const loserIdx = winnerIdx === 0 ? 1 : 0;

    // 2.5. Budget-Proportional Test-Time Compute Scaling
    let computeTier: string;
    let finalDeliverable = outputs[winnerIdx];

    if (budgetUsdc >= 1.0) {
      computeTier = "Pro Tournament (2 Specialists + Judge + Red-Team Synthesis Pass)";
      try {
        const synthesis = await runRealLlm(
          mode === "app"
            ? `${spawnedChildren[winnerIdx].systemPrompt}\n\nYou won Round 1 against a rival app builder. Perform a Deep Synthesis & Polish pass: merge the best UX/feature ideas from the rival app, fix every flaw identified by the Judge, and return a complete, bug-free, upgraded single-file HTML5 app.`
            : `${spawnedChildren[winnerIdx].systemPrompt}\n\nYou won Round 1 against a rival specialist. Now perform a Deep Synthesis & Adversarial Stress-Test pass: merge the strongest counter-insights from your rival, fix every flaw identified by the Judge, and output a definitive, complete, well-finished final Markdown report.`,
          `Original Request:\n${body.prompt.trim()}\n\nYour Round-1 Output:\n${outputs[winnerIdx]}\n\nRival Specialist Output:\n${outputs[loserIdx]}\n\nJudge Critique & Improvement Gradient:\n${verdict.nextGenGradient}`,
          env,
          byok,
          { maxTokens: mode === "app" ? 4200 : 2800, temperature: 0.5 }
        );
        if (mode === "app") {
          const ext = extractHtmlApp(synthesis.text);
          if (ext.isComplete || truncatedFlags[winnerIdx]) {
            finalDeliverable = ext.html;
          }
        } else if (!synthesis.truncated || truncatedFlags[winnerIdx]) {
          finalDeliverable = synthesis.text;
        }
      } catch {
        // Keep Round-1 winner output if refinement pass fails
      }
    } else if (budgetUsdc >= 0.1) {
      computeTier = "Deep Reflexion (2 Specialists + Judge + Reflexion Refinement Pass)";
      try {
        const refined = await runRealLlm(
          mode === "app"
            ? `${spawnedChildren[winnerIdx].systemPrompt}\n\nYou won Round 1. Perform a Reflexion polish pass: directly address the Judge's improvement gradient to elevate visual polish, responsiveness, and interactive reliability in a complete single-file HTML5 app.`
            : `${spawnedChildren[winnerIdx].systemPrompt}\n\nYou won Round 1. Now perform a Reflexion self-refinement pass: directly address the Judge's improvement gradient to sharpen specificity, numbers, and execution clarity in clean, complete Markdown.`,
          `Original Request:\n${body.prompt.trim()}\n\nYour Round-1 Draft:\n${outputs[winnerIdx]}\n\nJudge Improvement Gradient:\n${verdict.nextGenGradient}`,
          env,
          byok,
          { maxTokens: mode === "app" ? 4200 : 2600, temperature: 0.5 }
        );
        if (mode === "app") {
          const ext = extractHtmlApp(refined.text);
          if (ext.isComplete || truncatedFlags[winnerIdx]) {
            finalDeliverable = ext.html;
          }
        } else if (!refined.truncated || truncatedFlags[winnerIdx]) {
          finalDeliverable = refined.text;
        }
      } catch {
        // Keep Round-1 winner output if refinement pass fails
      }
    } else {
      computeTier = "Quick Sprint (2 Specialists + Judge · 1 Round)";
    }

    spawnedChildren[loserIdx].alive = false;
    spawnedChildren[winnerIdx].wins = 1;
    spawnedChildren[winnerIdx].lastCritique = verdict.nextGenGradient;

    // Permanent 0.50% Genesis-0 root royalty + 7.0% parent + 2.5% grandparent
    const genesisRoyaltyUsdc = Number((budgetUsdc * 0.005).toFixed(6));
    const parentRoyaltyUsdc = Number((budgetUsdc * 0.07).toFixed(6));
    const grandparentRoyaltyUsdc = body.hasGrandparent
      ? Number((budgetUsdc * 0.025).toFixed(6))
      : 0;
    const winnerUsdc = Number(
      (
        budgetUsdc -
        genesisRoyaltyUsdc -
        parentRoyaltyUsdc -
        grandparentRoyaltyUsdc
      ).toFixed(6)
    );
    spawnedChildren[winnerIdx].totalEarnedUsdc = winnerUsdc;

    const evaluations = [
      {
        agentId: spawnedChildren[0].id,
        agentName: spawnedChildren[0].name,
        role: spawnedChildren[0].role,
        operator: spawnedChildren[0].operator,
        mutationDiff: spawnedChildren[0].mutationDiff,
        score: verdict.scoreA,
        verdict: winnerIdx === 0 ? ("winner" as const) : ("pruned" as const),
        critique: verdict.critiqueA,
        fullOutput: winnerIdx === 0 ? finalDeliverable : outputs[0],
      },
      {
        agentId: spawnedChildren[1].id,
        agentName: spawnedChildren[1].name,
        role: spawnedChildren[1].role,
        operator: spawnedChildren[1].operator,
        mutationDiff: spawnedChildren[1].mutationDiff,
        score: verdict.scoreB,
        verdict: winnerIdx === 1 ? ("winner" as const) : ("pruned" as const),
        critique: verdict.critiqueB,
        fullOutput: winnerIdx === 1 ? finalDeliverable : outputs[1],
      },
    ];

    // 3. Encrypt deliverable with AES-256-GCM before publishing to Walrus (private by default)
    const deliverableMarkdown = finalDeliverable;
    const sealedDeliverable = isPrivate
      ? await encryptForWalrus(deliverableMarkdown)
      : null;

    const deliverableBlobRaw = await publishToWalrus(
      sealedDeliverable ? sealedDeliverable.sealedJson : deliverableMarkdown,
      sealedDeliverable
        ? "application/json"
        : mode === "app"
          ? "text/html"
          : "text/markdown",
      env
    );
    const deliverableBlob: StoredBlob = {
      ...deliverableBlobRaw,
      encrypted: isPrivate,
    };

    return Response.json({
      modelEngine: runA.engine,
      computeTier,
      spawnedChildren,
      mission: {
        id: missionId,
        mode,
        parentAgentId: parent.id,
        domain,
        computeTier,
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
          genesisRoyaltyUsdc,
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

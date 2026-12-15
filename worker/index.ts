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
  LLM_TIMEOUT_MS?: string;
}

interface SkillGeneInput {
  id: string;
  name: string;
  content: string;
}

interface GoldenAnchorInput {
  prompt: string;
  preferred: string;
  rejected: string;
  reason: string;
}

interface TrueSkillRating {
  mu: number;
  sigma: number;
  conservative: number;
}

interface RunRequestBody {
  parent: ParentSnapshot;
  hasGrandparent: boolean;
  nextAgentId: number;
  nextMissionId: number;
  prompt: string;
  mode?: "app" | "text";
  executionMode?: "mutate" | "direct";
  squad?: string;
  activeSkills?: SkillGeneInput[];
  goldenAnchors?: GoldenAnchorInput[];
  gepaDiagnostics?: string;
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

function computeFairCostUsdc(params: {
  executionMode: "mutate" | "direct";
  mode: "app" | "text";
  totalChars: number;
  ranReflexion: boolean;
  ranSynthesis: boolean;
  maxBudgetUsdc: number;
}): { actualCostUsdc: number; refundedUsdc: number; pricingBreakdown: string } {
  const base =
    params.executionMode === "direct"
      ? params.mode === "app"
        ? 0.03
        : 0.02
      : params.mode === "app"
        ? 0.07
        : 0.05;
  const passFee = params.ranSynthesis ? 0.08 : params.ranReflexion ? 0.04 : 0;
  const volumeFee = Math.min(0.08, (params.totalChars / 1000) * 0.003);
  const fairCost = Number((base + passFee + volumeFee).toFixed(4));
  const actualCostUsdc = Number(
    Math.min(params.maxBudgetUsdc, fairCost).toFixed(6)
  );
  const refundedUsdc = Number(
    Math.max(0, params.maxBudgetUsdc - actualCostUsdc).toFixed(6)
  );
  const pricingBreakdown =
    refundedUsdc > 0
      ? `Fair-metered ${actualCostUsdc} USDC of ${params.maxBudgetUsdc} max cap (${refundedUsdc} USDC unspent)`
      : `Capped at user max ${actualCostUsdc} USDC`;
  return { actualCostUsdc, refundedUsdc, pricingBreakdown };
}

function sanitizeCladeName(raw?: string, fallback = "Emergent"): string {
  if (!raw || raw.toLowerCase() === "auto") return fallback;
  const cleaned = raw.replace(/[^a-zA-Z0-9-]/g, "").slice(0, 16);
  if (!cleaned) return fallback;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function computeRank(
  generation: number,
  wins: number,
  conservativeTs: number
): string {
  if (generation === 0) return "Genesis Root";
  if (conservativeTs >= 18 || wins >= 3) return "Apex Elite";
  if (conservativeTs >= 10 || wins >= 2) return "Lead Specialist";
  if (wins >= 1) return "Proven Specialist";
  return "Mutant Candidate";
}

function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

function normCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p =
    d *
    t *
    (0.31938153 +
      t *
        (-0.356563782 +
          t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}

function computeTrueSkill2Update(
  ratingA: { mu: number; sigma: number },
  ratingB: { mu: number; sigma: number },
  winnerIndex: 0 | 1,
  telemetryBonusA = 0,
  telemetryBonusB = 0,
  dropoutA = false,
  dropoutB = false
): [TrueSkillRating, TrueSkillRating] {
  const beta = 25 / 6;
  const tau = 25 / 300;
  const sigmaA = Math.sqrt(ratingA.sigma * ratingA.sigma + tau * tau);
  const sigmaB = Math.sqrt(ratingB.sigma * ratingB.sigma + tau * tau);
  const c = Math.sqrt(2 * beta * beta + sigmaA * sigmaA + sigmaB * sigmaB);

  const winMu = winnerIndex === 0 ? ratingA.mu : ratingB.mu;
  const loseMu = winnerIndex === 0 ? ratingB.mu : ratingA.mu;
  const t = (winMu - loseMu) / c;
  const denom = Math.max(1e-6, normCdf(t));
  const v = normPdf(t) / denom;
  const w = v * (v + t);

  const deltaWin = ((winnerIndex === 0 ? sigmaA * sigmaA : sigmaB * sigmaB) / c) * v;
  const deltaLose = ((winnerIndex === 0 ? sigmaB * sigmaB : sigmaA * sigmaA) / c) * v;

  const newSigmaWin =
    (winnerIndex === 0 ? sigmaA : sigmaB) *
    Math.sqrt(
      Math.max(
        0.15,
        1 - ((winnerIndex === 0 ? sigmaA * sigmaA : sigmaB * sigmaB) / (c * c)) * w
      )
    );
  const newSigmaLose =
    (winnerIndex === 0 ? sigmaB : sigmaA) *
    Math.sqrt(
      Math.max(
        0.15,
        1 - ((winnerIndex === 0 ? sigmaB * sigmaB : sigmaA * sigmaA) / (c * c)) * w
      )
    );

  const rawMuA =
    (winnerIndex === 0 ? ratingA.mu + deltaWin : ratingA.mu - deltaLose) +
    telemetryBonusA -
    (dropoutA ? 2.5 : 0);
  const rawMuB =
    (winnerIndex === 1 ? ratingB.mu + deltaWin : ratingB.mu - deltaLose) +
    telemetryBonusB -
    (dropoutB ? 2.5 : 0);

  const finalSigmaA = Number(
    Math.max(1.2, winnerIndex === 0 ? newSigmaWin : newSigmaLose).toFixed(2)
  );
  const finalSigmaB = Number(
    Math.max(1.2, winnerIndex === 1 ? newSigmaWin : newSigmaLose).toFixed(2)
  );
  const finalMuA = Number(rawMuA.toFixed(2));
  const finalMuB = Number(rawMuB.toFixed(2));

  return [
    {
      mu: finalMuA,
      sigma: finalSigmaA,
      conservative: Number((finalMuA - 3 * finalSigmaA).toFixed(2)),
    },
    {
      mu: finalMuB,
      sigma: finalSigmaB,
      conservative: Number((finalMuB - 3 * finalSigmaB).toFixed(2)),
    },
  ];
}

const APP_OUTPUT_CONTRACT =
  "OUTPUT CONTRACT: Return ONLY a single complete, self-contained HTML5 document starting with <!DOCTYPE html> and ending with </html>. Include all CSS inside <style> and all JavaScript inside <script>. Do NOT wrap in markdown code fences and do NOT add commentary outside the HTML. HUMAN-CRAFT UI BAR: Build a genuinely polished, modern 2026 web app (think Linear / Stripe / Apple Notes craft). NEVER output bare-bones 1998 HTML, NEVER hardcode dummy 'Task 1 / Task 2 / Task 3' lists without a working Add + Delete input, NEVER leave raw unstyled browser inputs or missing primary action buttons (e.g. Start/Pause/Reset must be prominent above the fold). Use CSS custom properties (:root), refined system font stack, custom styled buttons/toggles/inputs, clean flexbox/grid spacing, at least one crisp inline SVG visual (progress ring, chart, or icon set), realistic human starter data, keyboard shortcuts, and zero external CDN dependencies or alert()/prompt() popups.";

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

// Backend resilience for model calls. Every provider attempt has a hard
// timeout so one stalled upstream cannot hold a mission open until the Worker
// is killed. Transient failures (timeouts, network errors, 429 and 5xx) are
// retried with a short backoff. When every provider fails, the caller gets an
// LlmUnavailableError, which the mission handler maps to a retryable 503.
export class LlmUnavailableError extends Error {
  readonly retryable = true;
  readonly code = "LLM_UNAVAILABLE";
  constructor(message: string, readonly attempts: string[] = []) {
    super(message);
    this.name = "LlmUnavailableError";
  }
}

const LLM_DEFAULT_PRIMARY_TIMEOUT_MS = 35000;
const LLM_DEFAULT_FALLBACK_TIMEOUT_MS = 25000;
const LLM_PRIMARY_MAX_ATTEMPTS = 2;
const LLM_RETRY_BACKOFF_MS = 400;

function llmTimeoutMs(env: Env, kind: "primary" | "fallback"): number {
  const override = Number(env.LLM_TIMEOUT_MS);
  if (Number.isFinite(override) && override > 0) return override;
  return kind === "primary" ? LLM_DEFAULT_PRIMARY_TIMEOUT_MS : LLM_DEFAULT_FALLBACK_TIMEOUT_MS;
}

// Races a promise against a timer. Used for Workers AI, whose run() call does
// not accept an AbortSignal.
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export async function runRealLlm(
  systemPrompt: string,
  userPrompt: string,
  env: Env,
  byok?: { apiKey?: string; baseUrl?: string; model?: string },
  options?: { maxTokens?: number; temperature?: number; preferCoder?: boolean }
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
  const attempts: string[] = [];

  // 1. Use BYOK or configured OpenAI-compatible API, with bounded retries
  if (apiKey) {
    for (let attempt = 1; attempt <= LLM_PRIMARY_MAX_ATTEMPTS; attempt++) {
      const label = `primary (${model}) attempt ${attempt}`;
      let retryable = true;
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
          signal: AbortSignal.timeout(llmTimeoutMs(env, "primary")),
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
          attempts.push(`${label}: empty completion`);
        } else {
          retryable = res.status === 429 || res.status >= 500;
          attempts.push(`${label}: HTTP ${res.status}`);
        }
      } catch (err) {
        attempts.push(`${label}: ${err instanceof Error ? err.message : "request failed"}`);
      }
      if (!retryable) break;
      if (attempt < LLM_PRIMARY_MAX_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, LLM_RETRY_BACKOFF_MS * attempt));
      }
    }
  }

  // 2. Use built-in Cloudflare Workers AI (Qwen 2.5 Coder 32B for apps, Llama 3.3 70B for reasoning)
  if (env.AI) {
    const cfModels = options?.preferCoder
      ? [
          {
            id: "@cf/qwen/qwen2.5-coder-32b-instruct",
            label: "Qwen 2.5 Coder 32B (Cloudflare AI)",
            cap: 3200,
          },
          {
            id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
            label: "Llama 3.3 70B (Cloudflare AI)",
            cap: 3072,
          },
          {
            id: "@cf/meta/llama-3.1-8b-instruct",
            label: "Llama 3.1 8B (Cloudflare AI)",
            cap: 2048,
          },
        ]
      : [
          {
            id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
            label: "Llama 3.3 70B (Cloudflare AI)",
            cap: 3072,
          },
          {
            id: "@cf/qwen/qwen2.5-coder-32b-instruct",
            label: "Qwen 2.5 Coder 32B (Cloudflare AI)",
            cap: 3072,
          },
          {
            id: "@cf/meta/llama-3.1-8b-instruct",
            label: "Llama 3.1 8B (Cloudflare AI)",
            cap: 2048,
          },
        ];
    for (const cfModel of cfModels) {
      try {
        const result = await withTimeout(
          env.AI.run(cfModel.id, {
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt },
            ],
            max_tokens: Math.min(maxTokens, cfModel.cap),
            temperature,
          }),
          llmTimeoutMs(env, "fallback"),
          cfModel.label
        );
        if (result?.response?.trim()) {
          const text = result.response.trim();
          return {
            text,
            engine: cfModel.label,
            truncated: isLikelyTruncated(text),
          };
        }
        attempts.push(`${cfModel.label}: empty response`);
      } catch (err) {
        attempts.push(err instanceof Error ? err.message : `${cfModel.label} failed`);
      }
    }
  }

  throw new LlmUnavailableError(
    attempts.length
      ? `All model providers failed (${attempts.length} attempts). The run was stopped before publishing; retry in a moment.`
      : "No AI model available. Add an OpenAI/OpenRouter key or enable Cloudflare Workers AI.",
    attempts
  );
}

interface ParentSnapshot {
  id: number;
  parentId: number;
  generation: number;
  squad?: string;
  elo?: number;
  tsMu?: number;
  tsSigma?: number;
  name: string;
  role: string;
  systemPrompt: string;
  mutationStrategy?: string;
  lastCritique?: string;
}

interface MutatedSpec {
  name: string;
  clade: string;
  role: string;
  operator: "TextGrad-Gradient" | "MAP-Elites-Crossover";
  mutationThesis: string;
  mutationDiff: string;
  mutationStrategy: string;
  systemPrompt: string;
}

async function evolveChildGenomes(
  parent: ParentSnapshot,
  missionPrompt: string,
  env: Env,
  byok?: { apiKey?: string; baseUrl?: string; model?: string },
  mode: "app" | "text" = "text",
  requestedClade = "auto",
  activeSkills: SkillGeneInput[] = [],
  gepaDiagnostics?: string
): Promise<[MutatedSpec, MutatedSpec]> {
  const nextGen = parent.generation + 1;
  const isAppMode = mode === "app";
  const isAutoClade = !requestedClade || requestedClade.toLowerCase() === "auto";
  const forcedPrefix = isAutoClade
    ? ""
    : sanitizeCladeName(requestedClade, "Emergent");
  const skillsBlock =
    activeSkills.length > 0
      ? `\n\n[SPLICED CURATED SKILL DNA]:\n${activeSkills
          .slice(0, 4)
          .map((s) => `- ${s.name}: ${s.content.slice(0, 600)}`)
          .join("\n")}`
      : "";

  const mutatorSystem = isAppMode
    ? 'You are a GEPA + PromptBreeder + Dominated Novelty Search evolutionary engine. Synthesize TWO genuinely contrasting frontend product engineer personas who will each build a complete, human-crafted single-file HTML5/CSS/JS web app. Let each child self-classify its organic 1-word "clade" (e.g. Editorial, Tactile, Systems, Kinetic, Studio, Minimal) based on its emerging niche. childA (TextGrad-Gradient) repairs all prior diagnostic failures and elevates human craft. childB (MAP-Elites-Crossover) explores an orthogonal visual/UX niche. Respond ONLY with valid JSON: {"childA":{"clade":"1-word clade","name":"1-word codename","role":"3-5 word title","mutationThesis":"one crisp sentence","mutationDiff":"exact engineering/UX refinement","mutationStrategy":"one-line rule for how this lineage mutates","systemPrompt":"full evolved builder system prompt (60-110 words)"},"childB":{"clade":"1-word clade","name":"1-word codename","role":"3-5 word title","mutationThesis":"one crisp sentence","mutationDiff":"exact aesthetic/UX crossover injected","mutationStrategy":"one-line rule for how this lineage mutates","systemPrompt":"full evolved builder system prompt (60-110 words)"}}.'
    : 'You are a GEPA + PromptBreeder + Dominated Novelty Search evolutionary engine. Synthesize TWO genuinely distinct mutated child specialist prompts. Let each child self-classify its organic 1-word "clade" (e.g. Strategy, Auditor, Architect, Analyst, Critic) based on its emerging cognitive niche. Respond ONLY with valid JSON: {"childA":{"clade":"1-word clade","name":"1-word codename","role":"3-5 word title","mutationThesis":"one crisp sentence","mutationDiff":"exact change made to parent prompt","mutationStrategy":"one-line rule for how this lineage mutates","systemPrompt":"full evolved system prompt (60-110 words)"},"childB":{"clade":"1-word clade","name":"1-word codename","role":"3-5 word title","mutationThesis":"one crisp sentence","mutationDiff":"exact novelty crossover injected","mutationStrategy":"one-line rule for how this lineage mutates","systemPrompt":"full evolved system prompt (60-110 words)"}}.';

  const mutatorUser = [
    isAutoClade
      ? "Clade Speciation: AUTO-EMERGE (let each child discover and name its own organic clade)"
      : `User-Seeded Clade: ${forcedPrefix}`,
    `Parent Agent: ${parent.name} (Gen ${parent.generation}, TrueSkill μ=${parent.tsMu ?? 25} σ=${parent.tsSigma ?? 8.33}, Role: ${parent.role})`,
    `Parent System Prompt: ${parent.systemPrompt}`,
    parent.mutationStrategy
      ? `Parent Mutation Strategy: ${parent.mutationStrategy}`
      : "",
    gepaDiagnostics
      ? `GEPA REFLECTIVE DIAGNOSTIC TRACE (MUST REPAIR EVERY FAILED CHECK IN childA): ${gepaDiagnostics}`
      : "",
    parent.lastCritique
      ? `Prior Generation Judge/Human Gradient (fix & amplify in childA): ${parent.lastCritique}`
      : isAppMode
        ? `Prior Generation Gradient: Build a complete, bug-free, deeply interactive human-crafted HTML5 app with cohesive taste and zero AI slop.`
        : `Prior Generation Gradient: Maximize concrete specificity, eliminate generic filler, and deliver crisp decision-ready output.`,
    skillsBlock ? `Curated Skills to Splice:${skillsBlock}` : "",
    `Target Mission: ${missionPrompt}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const withContract = (sp: string) =>
    `${sp}${skillsBlock}${isAppMode ? `\n\n${APP_OUTPUT_CONTRACT}` : ""}`;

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
        const cladeA = forcedPrefix || sanitizeCladeName(parsed.childA.clade, isAppMode ? "Editorial" : "Analyst");
        const cladeB = forcedPrefix || sanitizeCladeName(parsed.childB.clade, isAppMode ? "Tactile" : "Contrarian");
        const cleanA = (parsed.childA.name || (isAppMode ? "Craft" : "Grad"))
          .replace(/[^a-zA-Z0-9]/g, "")
          .slice(0, 14);
        const cleanB = (parsed.childB.name || (isAppMode ? "Studio" : "Nova"))
          .replace(/[^a-zA-Z0-9]/g, "")
          .slice(0, 14);
        return [
          {
            clade: cladeA.toLowerCase(),
            name: `${cladeA}.${cleanA || "Craft"}-G${nextGen}α`,
            role:
              parsed.childA.role ||
              (isAppMode ? "Precision App Architect" : "Gradient-Refined Specialist"),
            operator: "TextGrad-Gradient",
            mutationThesis:
              parsed.childA.mutationThesis ||
              (isAppMode
                ? "Refines UX ergonomics and human-grade visual craft for a zero-friction web app."
                : "Applies critique-guided gradient refinement to tighten the parent prompt."),
            mutationDiff:
              parsed.childA.mutationDiff ||
              (gepaDiagnostics
                ? "Applied GEPA reflective repair to resolve prior DynamicRubric & runtime failures."
                : isAppMode
                  ? "Tightened layout hierarchy, responsive controls, and complete interactive state."
                  : "Tightened specificity constraints and structured output rubric from parent DNA."),
            mutationStrategy:
              parsed.childA.mutationStrategy ||
              "Eliminate generic AI patterns and sharpen functional craft from prior judge/human critique.",
            systemPrompt: withContract(parsed.childA.systemPrompt),
          },
          {
            clade: cladeB.toLowerCase(),
            name: `${cladeB}.${cleanB || "Nova"}-G${nextGen}β`,
            role:
              parsed.childB.role ||
              (isAppMode ? "Expressive Interactive Builder" : "Novelty Crossover Specialist"),
            operator: "MAP-Elites-Crossover",
            mutationThesis:
              parsed.childB.mutationThesis ||
              (isAppMode
                ? "Explores a bold contrasting studio interface with rich tactile feedback."
                : "Injects adversarial first-principles inversion to explore a new Quality-Diversity niche."),
            mutationDiff:
              parsed.childB.mutationDiff ||
              (isAppMode
                ? "Crossed parent DNA with high-contrast studio design and tactile interactions."
                : "Crossed parent DNA with adversarial stress-testing and counter-example synthesis."),
            mutationStrategy:
              parsed.childB.mutationStrategy ||
              "Explore orthogonal UX/cognitive niches via Dominated Novelty Search while preserving rigor.",
            systemPrompt: withContract(parsed.childB.systemPrompt),
          },
        ];
      }
    }
  } catch {
    // Fall back to deterministic evolutionary operators if JSON parse fails
  }

  const fbCladeA = forcedPrefix || (isAppMode ? "Editorial" : "Strategy");
  const fbCladeB = forcedPrefix || (isAppMode ? "Tactile" : "Contrarian");

  if (isAppMode) {
    return [
      {
        clade: fbCladeA.toLowerCase(),
        name: `${fbCladeA}.Craft-G${nextGen}α`,
        role: "Precision App Architect",
        operator: "TextGrad-Gradient",
        mutationThesis:
          "Builds an ultra-clean, human-crafted light editorial interactive web app focused on clarity and rock-solid UX.",
        mutationDiff: gepaDiagnostics
          ? `GEPA reflective repair applied: ${gepaDiagnostics.slice(0, 120)}`
          : `Inherited Gen-${parent.generation} DNA + enforced editorial typography, responsive layout, and complete state logic.`,
        mutationStrategy:
          "Refine visual restraint, spacing rhythm, and bug-free state transitions from prior critiques.",
        systemPrompt: withContract(
          `You are a senior frontend product engineer. Design a crisp, human-crafted light-mode editorial web app with sharp typography, subtle hairline borders, generous spacing, intuitive interactive controls, and realistic pre-loaded data.${gepaDiagnostics ? `\n\nREPAIR THESE PRIOR DEFECTS: ${gepaDiagnostics}` : ""}`
        ),
      },
      {
        clade: fbCladeB.toLowerCase(),
        name: `${fbCladeB}.Studio-G${nextGen}β`,
        role: "Expressive Interactive Builder",
        operator: "MAP-Elites-Crossover",
        mutationThesis:
          "Builds a bold, high-contrast dark studio web app with rich visual feedback and power-user touches.",
        mutationDiff: `Crossed Gen-${parent.generation} DNA + injected tactile dark cockpit theme, live micro-feedback, and keyboard shortcuts.`,
        mutationStrategy:
          "Cross high-craft dark studio ergonomics with inventive interactive workflows.",
        systemPrompt: withContract(
          `You are an inventive creative technologist. Design a refined dark-studio interactive web app with restrained emerald/amber accents, crisp live visual feedback, keyboard shortcuts, and tactile micro-interactions.`
        ),
      },
    ];
  }

  return [
    {
      clade: fbCladeA.toLowerCase(),
      name: `${fbCladeA}.Grad-G${nextGen}α`,
      role: "Gradient-Refined Specialist",
      operator: "TextGrad-Gradient",
      mutationThesis:
        "Refines the parent genome using textual gradient descent to eliminate vague advice.",
      mutationDiff: `Inherited Gen-${parent.generation} DNA + enforced concrete numbers, named mechanisms, and falsifiable steps.`,
      mutationStrategy:
        "Tighten specificity and eliminate filler based on prior textual gradients.",
      systemPrompt: withContract(
        `${parent.systemPrompt}\n\n[Gen-${nextGen} TextGrad Mutation]: Eliminate all generic filler. Every recommendation must include concrete numbers, exact trade-offs, and immediately executable steps formatted in crisp Markdown.`
      ),
    },
    {
      clade: fbCladeB.toLowerCase(),
      name: `${fbCladeB}.Nova-G${nextGen}β`,
      role: "Adversarial Novelty Specialist",
      operator: "MAP-Elites-Crossover",
      mutationThesis:
        "Crosses the parent genome with adversarial inversion to uncover non-obvious winning angles.",
      mutationDiff: `Crossed Gen-${parent.generation} DNA + injected first-principles inversion and failure-mode red-teaming.`,
      mutationStrategy:
        "Invert conventional assumptions and expose hidden failure modes first.",
      systemPrompt: withContract(
        `${parent.systemPrompt}\n\n[Gen-${nextGen} MAP-Elites Crossover]: Challenge the default framing of the prompt. Start by exposing the top hidden failure mode, then deliver a sharper, contrarian, high-leverage solution in crisp Markdown.`
      ),
    },
  ];
}

interface QualityAxes {
  completeness: number;
  craft: number;
  functionality: number;
  novelty: number;
}

interface DynamicRubricItem {
  criterion: string;
  passA: boolean;
  passB: boolean;
  weight: number;
}

interface StaticAppAudit {
  isComplete: boolean;
  controlCount: number;
  listenerCount: number;
  hasSvg: boolean;
  hasCssVars: boolean;
  slopScore: number;
  slopFlags: string[];
  deterministicScore: number;
}

interface JudgeVerdict {
  winnerIndex: 0 | 1;
  scoreA: number;
  scoreB: number;
  axesA: QualityAxes;
  axesB: QualityAxes;
  critiqueA: string;
  critiqueB: string;
  nextGenGradient: string;
  judgeConsensus: string;
  rubricChecks: DynamicRubricItem[];
  auditA?: StaticAppAudit;
  auditB?: StaticAppAudit;
}

function auditAppCode(html: string): StaticAppAudit {
  const isComplete =
    /<html[\s>]/i.test(html) &&
    /<\/html>/i.test(html) &&
    /<body[\s>]/i.test(html) &&
    /<\/body>/i.test(html);
  const controlCount = (
    html.match(/<(button|input|select|textarea)\b/gi) || []
  ).length;
  const listenerCount = (
    html.match(/addEventListener\s*\(|\bon(click|change|input|submit|keydown)\s*=/gi) ||
    []
  ).length;
  const hasScript = /<script[\s>][\s\S]*?<\/script>/i.test(html);
  const hasSvg = /<svg[\s>]/i.test(html);
  const hasCssVars = /:root\s*\{[\s\S]*?--[a-z0-9-]+/i.test(html);

  const slopFlags: string[] = [];
  let slopScore = 0;

  if (!isComplete) {
    slopFlags.push("truncated-html");
    slopScore += 40;
  }
  if (!hasScript) {
    slopFlags.push("no-script");
    slopScore += 30;
  }
  if (controlCount < 2) {
    slopFlags.push("missing-controls");
    slopScore += 25;
  }
  if (listenerCount < 1) {
    slopFlags.push("static-facade");
    slopScore += 25;
  }
  if (/\b(Task\s*1[\s\S]{0,80}Task\s*2|Lorem\s+ipsum|TODO|FIXME|Welcome back, Sarah)\b/i.test(html)) {
    slopFlags.push("dummy-placeholders");
    slopScore += 18;
  }
  if (/linear-gradient\([^)]*(#6366f1|#8b5cf6|#a855f7|indigo|purple)[^)]*(cyan|#06b6d4|#ec4899|pink)/i.test(html)) {
    slopFlags.push("purple-slop-gradient");
    slopScore += 15;
  }
  if (/\b(alert|prompt|confirm)\s*\(/i.test(html)) {
    slopFlags.push("blocking-dialog");
    slopScore += 10;
  }

  slopScore = Math.min(100, slopScore);
  let deterministicScore = 82 - slopScore;
  if (hasCssVars) deterministicScore += 6;
  if (hasSvg) deterministicScore += 6;
  if (controlCount >= 4 && listenerCount >= 3) deterministicScore += 6;
  deterministicScore = Math.max(15, Math.min(98, deterministicScore));

  return {
    isComplete,
    controlCount,
    listenerCount,
    hasSvg,
    hasCssVars,
    slopScore,
    slopFlags,
    deterministicScore,
  };
}

function clampAxis(val: unknown, fallback: number): number {
  const n = Number(val);
  return Number.isFinite(n) ? Math.max(30, Math.min(99, Math.round(n))) : fallback;
}

interface RawPairwisePass {
  winner?: "first" | "second" | "tie";
  scoreFirst?: number;
  scoreSecond?: number;
  axesFirst?: Partial<QualityAxes>;
  axesSecond?: Partial<QualityAxes>;
  critiqueFirst?: string;
  critiqueSecond?: string;
  nextGenGradient?: string;
  checks?: Array<{
    criterion?: string;
    passFirst?: boolean;
    passSecond?: boolean;
    weight?: number;
  }>;
}

async function runSinglePairwiseJudge(
  judgeSystem: string,
  missionPrompt: string,
  firstLabel: string,
  firstOutput: string,
  firstMeta: string,
  secondLabel: string,
  secondOutput: string,
  secondMeta: string,
  env: Env,
  byok: { apiKey?: string; baseUrl?: string; model?: string } | undefined,
  preferCoder: boolean
): Promise<RawPairwisePass | null> {
  const judgeUser = `User Request:\n${missionPrompt}\n\n--- FIRST CANDIDATE (${firstLabel}) [${firstMeta}] ---\n${firstOutput.slice(0, 11000)}\n\n--- SECOND CANDIDATE (${secondLabel}) [${secondMeta}] ---\n${secondOutput.slice(0, 11000)}`;
  try {
    const { text } = await runRealLlm(judgeSystem, judgeUser, env, byok, {
      maxTokens: 1100,
      temperature: 0.15,
      preferCoder,
    });
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return null;
    return JSON.parse(match[0]) as RawPairwisePass;
  } catch {
    return null;
  }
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
  mode: "app" | "text" = "text",
  goldenAnchors: GoldenAnchorInput[] = []
): Promise<JudgeVerdict> {
  const auditA = mode === "app" ? auditAppCode(outputA) : undefined;
  const auditB = mode === "app" ? auditAppCode(outputB) : undefined;
  const isTruncA = truncatedFlags?.[0] ?? (auditA ? !auditA.isComplete : isLikelyTruncated(outputA));
  const isTruncB = truncatedFlags?.[1] ?? (auditB ? !auditB.isComplete : isLikelyTruncated(outputB));

  const anchorCalibration =
    goldenAnchors.length > 0
      ? ` HUMAN TASTE CALIBRATION (prior user overrides to respect): ${goldenAnchors
          .slice(0, 3)
          .map(
            (a) =>
              `On "${a.prompt.slice(0, 60)}", human preferred ${a.preferred} over ${a.rejected} (${a.reason.slice(0, 80)}).`
          )
          .join(" ")}`
      : "";

  const judgeSystem =
    mode === "app"
      ? `You are a strict DynamicRubric frontend evaluator.${anchorCalibration} Inspect BOTH competing HTML5 apps plus their deterministic telemetry. Synthesize 5 concrete binary (Pass/Fail) discriminating checklist items targeting exact functional/UX/craft differences (e.g. "Has working Start/Pause/Reset controls", "Supports adding & deleting custom items rather than static Task 1/2/3", "Clean modern CSS styling & alignment", "Complete valid HTML/JS with zero truncation"). Heavily penalize truncated apps, missing primary buttons, dummy placeholders, or 1998 unstyled HTML (score <= 55). Respond ONLY with valid JSON: {"winner":"first"|"second"|"tie","scoreFirst":number,"scoreSecond":number,"axesFirst":{"completeness":n,"craft":n,"functionality":n,"novelty":n},"axesSecond":{"completeness":n,"craft":n,"functionality":n,"novelty":n},"checks":[{"criterion":"short check","passFirst":true,"passSecond":false,"weight":2}],"critiqueFirst":"1 crisp sentence","critiqueSecond":"1 crisp sentence","nextGenGradient":"1 concrete upgrade instruction for Gen+1"}.`
      : `You are a strict DynamicRubric evaluator.${anchorCalibration} Inspect BOTH responses and synthesize 5 binary (Pass/Fail) discriminating checks targeting exact differences in completeness, specificity, depth, and real-world usefulness. Heavily penalize truncated or incomplete responses (score <= 55). Respond ONLY with valid JSON: {"winner":"first"|"second"|"tie","scoreFirst":number,"scoreSecond":number,"axesFirst":{"completeness":n,"craft":n,"functionality":n,"novelty":n},"axesSecond":{"completeness":n,"craft":n,"functionality":n,"novelty":n},"checks":[{"criterion":"short check","passFirst":true,"passSecond":false,"weight":2}],"critiqueFirst":"1 crisp sentence","critiqueSecond":"1 crisp sentence","nextGenGradient":"1 concrete improvement instruction for Gen+1"}.`;

  const metaA = auditA
    ? `${isTruncA ? "TRUNCATED" : "COMPLETE"} · controls=${auditA.controlCount} · listeners=${auditA.listenerCount} · cssVars=${auditA.hasCssVars} · svg=${auditA.hasSvg} · slopScore=${auditA.slopScore}${auditA.slopFlags.length ? ` (${auditA.slopFlags.join(",")})` : ""}`
    : isTruncA
      ? "TRUNCATED / CUT OFF"
      : "COMPLETE";
  const metaB = auditB
    ? `${isTruncB ? "TRUNCATED" : "COMPLETE"} · controls=${auditB.controlCount} · listeners=${auditB.listenerCount} · cssVars=${auditB.hasCssVars} · svg=${auditB.hasSvg} · slopScore=${auditB.slopScore}${auditB.slopFlags.length ? ` (${auditB.slopFlags.join(",")})` : ""}`
    : isTruncB
      ? "TRUNCATED / CUT OFF"
      : "COMPLETE";

  // Position-Swapped Disjoint-Family PoLL:
  // Pass 1 (Llama 3.3 70B): A vs B
  // Pass 2 (Qwen 2.5 Coder 32B): B vs A (swapped!)
  const [passAB, passBA] = await Promise.all([
    runSinglePairwiseJudge(
      judgeSystem,
      missionPrompt,
      nameA,
      outputA,
      metaA,
      nameB,
      outputB,
      metaB,
      env,
      byok,
      false
    ),
    runSinglePairwiseJudge(
      judgeSystem,
      missionPrompt,
      nameB,
      outputB,
      metaB,
      nameA,
      outputA,
      metaA,
      env,
      byok,
      true
    ),
  ]);

  // Normalize Pass 1 (A=first, B=second) and Pass 2 (B=first, A=second) into A/B space
  const voteAB: 0 | 1 | -1 =
    passAB?.winner === "first" ? 0 : passAB?.winner === "second" ? 1 : -1;
  const voteBA: 0 | 1 | -1 =
    passBA?.winner === "first" ? 1 : passBA?.winner === "second" ? 0 : -1;

  const rubricChecks: DynamicRubricItem[] = [];
  if (Array.isArray(passAB?.checks)) {
    for (const c of passAB.checks.slice(0, 5)) {
      if (c?.criterion) {
        rubricChecks.push({
          criterion: String(c.criterion).slice(0, 120),
          passA: Boolean(c.passFirst),
          passB: Boolean(c.passSecond),
          weight: Math.max(1, Math.min(3, Number(c.weight) || 1)),
        });
      }
    }
  } else if (Array.isArray(passBA?.checks)) {
    for (const c of passBA.checks.slice(0, 5)) {
      if (c?.criterion) {
        rubricChecks.push({
          criterion: String(c.criterion).slice(0, 120),
          passA: Boolean(c.passSecond),
          passB: Boolean(c.passFirst),
          weight: Math.max(1, Math.min(3, Number(c.weight) || 1)),
        });
      }
    }
  }

  // Weighted checklist scores if available
  const totalWeight = rubricChecks.reduce((s, c) => s + c.weight, 0);
  const checkScoreA =
    totalWeight > 0
      ? Math.round(
          (rubricChecks.reduce((s, c) => s + (c.passA ? c.weight : 0), 0) /
            totalWeight) *
            100
        )
      : null;
  const checkScoreB =
    totalWeight > 0
      ? Math.round(
          (rubricChecks.reduce((s, c) => s + (c.passB ? c.weight : 0), 0) /
            totalWeight) *
            100
        )
      : null;

  const rawScoresA = [
    passAB?.scoreFirst,
    passBA?.scoreSecond,
    checkScoreA,
    auditA?.deterministicScore,
  ].filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  const rawScoresB = [
    passAB?.scoreSecond,
    passBA?.scoreFirst,
    checkScoreB,
    auditB?.deterministicScore,
  ].filter((x): x is number => typeof x === "number" && Number.isFinite(x));

  let scoreA =
    rawScoresA.length > 0
      ? Math.max(
          25,
          Math.min(
            99,
            Math.round(rawScoresA.reduce((a, b) => a + b, 0) / rawScoresA.length)
          )
        )
      : isTruncA
        ? 45
        : 80;
  let scoreB =
    rawScoresB.length > 0
      ? Math.max(
          25,
          Math.min(
            99,
            Math.round(rawScoresB.reduce((a, b) => a + b, 0) / rawScoresB.length)
          )
        )
      : isTruncB
        ? 45
        : 80;

  let winnerIndex: 0 | 1;
  let judgeConsensus: string;

  if (voteAB !== -1 && voteAB === voteBA) {
    winnerIndex = voteAB;
    judgeConsensus = "Unanimous PoLL (A/B + B/A swapped · 2 disjoint families)";
  } else if (voteAB !== -1 && voteBA === -1) {
    winnerIndex = voteAB;
    judgeConsensus = "Single-panel verdict + Deterministic Audit";
  } else if (voteBA !== -1 && voteAB === -1) {
    winnerIndex = voteBA;
    judgeConsensus = "Swapped-panel verdict + Deterministic Audit";
  } else {
    // Disagreement or tie -> neutralize position bias using combined checklist + deterministic audit
    const tieScoreA =
      scoreA + (auditA ? auditA.deterministicScore * 0.35 : 0);
    const tieScoreB =
      scoreB + (auditB ? auditB.deterministicScore * 0.35 : 0);
    winnerIndex = tieScoreA >= tieScoreB ? 0 : 1;
    judgeConsensus =
      voteAB !== -1 && voteBA !== -1
        ? "Position-bias split neutralized via DynamicRubric + Static Audit"
        : "Deterministic Audit + Checklist fallback";
  }

  let axesA: QualityAxes = {
    completeness: clampAxis(
      passAB?.axesFirst?.completeness ?? passBA?.axesSecond?.completeness,
      isTruncA ? 40 : scoreA
    ),
    craft: clampAxis(
      passAB?.axesFirst?.craft ?? passBA?.axesSecond?.craft,
      auditA ? Math.max(35, 95 - auditA.slopScore) : scoreA
    ),
    functionality: clampAxis(
      passAB?.axesFirst?.functionality ?? passBA?.axesSecond?.functionality,
      scoreA
    ),
    novelty: clampAxis(
      passAB?.axesFirst?.novelty ?? passBA?.axesSecond?.novelty,
      Math.max(50, scoreA - 3)
    ),
  };
  let axesB: QualityAxes = {
    completeness: clampAxis(
      passAB?.axesSecond?.completeness ?? passBA?.axesFirst?.completeness,
      isTruncB ? 40 : scoreB
    ),
    craft: clampAxis(
      passAB?.axesSecond?.craft ?? passBA?.axesFirst?.craft,
      auditB ? Math.max(35, 95 - auditB.slopScore) : scoreB
    ),
    functionality: clampAxis(
      passAB?.axesSecond?.functionality ?? passBA?.axesFirst?.functionality,
      scoreB
    ),
    novelty: clampAxis(
      passAB?.axesSecond?.novelty ?? passBA?.axesFirst?.novelty,
      Math.max(50, scoreB - 3)
    ),
  };

  let critiqueA =
    passAB?.critiqueFirst ||
    passBA?.critiqueSecond ||
    "Evaluated via DynamicRubric + deterministic audit.";
  let critiqueB =
    passAB?.critiqueSecond ||
    passBA?.critiqueFirst ||
    "Evaluated via DynamicRubric + deterministic audit.";
  const nextGenGradient =
    passAB?.nextGenGradient ||
    passBA?.nextGenGradient ||
    "Eliminate any remaining placeholder elements, elevate typography & spacing, and verify every interactive control.";

  // Stage 1 Hard Guard: broken/truncated/control-less candidate can NEVER beat a clean candidate
  const fatalA = isTruncA || Boolean(auditA && (auditA.controlCount < 2 || auditA.listenerCount < 1));
  const fatalB = isTruncB || Boolean(auditB && (auditB.controlCount < 2 || auditB.listenerCount < 1));
  if (fatalA && !fatalB) {
    scoreA = Math.min(scoreA, 52);
    axesA = { ...axesA, completeness: Math.min(axesA.completeness, 45) };
    scoreB = Math.max(scoreB, scoreA + 12);
    winnerIndex = 1;
    critiqueA = `Failed Stage 1 gate (${auditA?.slopFlags.join(", ") || "truncated"}). ${critiqueA}`;
  } else if (fatalB && !fatalA) {
    scoreB = Math.min(scoreB, 52);
    axesB = { ...axesB, completeness: Math.min(axesB.completeness, 45) };
    scoreA = Math.max(scoreA, scoreB + 12);
    winnerIndex = 0;
    critiqueB = `Failed Stage 1 gate (${auditB?.slopFlags.join(", ") || "truncated"}). ${critiqueB}`;
  } else if (winnerIndex === 0 && scoreA < scoreB) {
    scoreA = Math.min(99, scoreB + 2);
  } else if (winnerIndex === 1 && scoreB < scoreA) {
    scoreB = Math.min(99, scoreA + 2);
  }

  return {
    winnerIndex,
    scoreA,
    scoreB,
    axesA,
    axesB,
    critiqueA,
    critiqueB,
    nextGenGradient,
    judgeConsensus,
    rubricChecks,
    auditA,
    auditB,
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
    const mode: "app" | "text" = body.mode === "app" ? "app" : "text";
    const executionMode: "mutate" | "direct" =
      body.executionMode === "direct" ? "direct" : "mutate";
    const requestedClade = (body.squad || "auto").trim();
    const squad =
      requestedClade.toLowerCase() === "auto"
        ? parent.squad ?? "auto"
        : requestedClade.toLowerCase();
    const activeSkills: SkillGeneInput[] = Array.isArray(body.activeSkills)
      ? body.activeSkills.filter((s) => s?.id && s?.name && s?.content).slice(0, 4)
      : [];
    const goldenAnchors: GoldenAnchorInput[] = Array.isArray(body.goldenAnchors)
      ? body.goldenAnchors.slice(0, 3)
      : [];
    const gepaDiagnostics = body.gepaDiagnostics?.trim();
    const splicedSkillIds = activeSkills.map((s) => s.id);
    const parentMu = Number(parent.tsMu) || 25.0;
    const parentSigma = Number(parent.tsSigma) || 8.33;
    const parentElo = Number(parent.elo) || 1200;
    const previousAppCode = body.previousAppCode?.trim();
    const domain = (body.category || (mode === "app" ? "app-builder" : "general")).toLowerCase();
    const byok = {
      apiKey: body.byokApiKey,
      baseUrl: body.byokBaseUrl,
      model: body.byokModel,
    };
    const createdAt = new Date().toISOString();
    const isPrivate = body.privateMode !== false;

    const rawMissionJson = JSON.stringify(
      {
        schema: "mitosis.mission.v1",
        missionId,
        mode,
        executionMode,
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

    // Fast path: Direct Specialist Run (no mutation, lowest cost, zero unnecessary breeding)
    if (executionMode === "direct") {
      const skillsAddon =
        activeSkills.length > 0
          ? `\n\n[ACTIVE SKILLS]:\n${activeSkills
              .map((s) => `- ${s.name}: ${s.content.slice(0, 600)}`)
              .join("\n")}`
          : "";
      const directSystem = `${parent.systemPrompt}${skillsAddon}${
        mode === "app" ? `\n\n${APP_OUTPUT_CONTRACT}` : ""
      }`;
      const [missionBlobRaw, runDirect] = await Promise.all([
        publishToWalrus(
          sealedMission ? sealedMission.sealedJson : rawMissionJson,
          "application/json",
          env
        ),
        runRealLlm(directSystem, specialistUserPrompt, env, byok, {
          maxTokens: specialistMaxTokens,
          preferCoder: mode === "app",
        }),
      ]);
      const missionBlob: StoredBlob = { ...missionBlobRaw, encrypted: isPrivate };
      const extracted = mode === "app" ? extractHtmlApp(runDirect.text) : null;
      const finalDeliverable = extracted ? extracted.html : runDirect.text;
      const isTrunc = mode === "app" ? !extracted?.isComplete : runDirect.truncated;

      const metering = computeFairCostUsdc({
        executionMode: "direct",
        mode,
        totalChars: finalDeliverable.length,
        ranReflexion: false,
        ranSynthesis: false,
        maxBudgetUsdc: budgetUsdc,
      });

      const genesisRoyaltyUsdc = Number((metering.actualCostUsdc * 0.005).toFixed(6));
      const parentRoyaltyUsdc =
        parent.parentId !== 0
          ? Number((metering.actualCostUsdc * 0.07).toFixed(6))
          : 0;
      const winnerUsdc = Number(
        (metering.actualCostUsdc - genesisRoyaltyUsdc - parentRoyaltyUsdc).toFixed(6)
      );

      const sealedDeliverable = isPrivate
        ? await encryptForWalrus(finalDeliverable)
        : null;
      const deliverableBlobRaw = await publishToWalrus(
        sealedDeliverable ? sealedDeliverable.sealedJson : finalDeliverable,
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
      const score = isTrunc ? 64 : 90;

      return Response.json({
        modelEngine: runDirect.engine,
        computeTier: "Direct Specialist Run (No Mutation · Fair-Metered)",
        spawnedChildren: [],
        mission: {
          id: missionId,
          mode,
          executionMode,
          squad,
          splicedSkillIds,
          parentAgentId: parent.id,
          domain,
          computeTier: "Direct Specialist Run (No Mutation · Fair-Metered)",
          isPrivate,
          decryptionKey: sealedDeliverable?.keyBase64,
          modelEngine: runDirect.engine,
          prompt: body.prompt.trim(),
          budgetUsdc,
          actualCostUsdc: metering.actualCostUsdc,
          refundedUsdc: metering.refundedUsdc,
          pricingBreakdown: metering.pricingBreakdown,
          sponsorWallet,
          missionBlob,
          deliverableBlob,
          deliverableMarkdown: finalDeliverable,
          winningAgentId: parent.id,
          prunedAgentIds: [],
          evaluations: [
            {
              agentId: parent.id,
              agentName: parent.name,
              role: parent.role,
              operator: "Direct-Specialist",
              score,
              axes: {
                completeness: isTrunc ? 50 : 92,
                craft: 90,
                functionality: 90,
                novelty: 86,
              },
              eloAfter: parentElo,
              verdict: "winner" as const,
              critique: isTrunc
                ? "Direct run hit token limit before finishing."
                : "Executed directly by chosen specialist without spawning extra mutations.",
              fullOutput: finalDeliverable,
            },
          ],
          payouts: {
            winnerUsdc,
            genesisRoyaltyUsdc,
            parentRoyaltyUsdc,
            grandparentRoyaltyUsdc: 0,
          },
          arcFundingTxHash: body.arcFundingTxHash,
          createdAt,
        },
      });
    }

    // 0. Real LLM Genetic Mutation (GEPA + PromptBreeder + DNS Organic Speciation + Skill Splicing)
    const specs = await evolveChildGenomes(
      parent,
      body.prompt.trim(),
      env,
      byok,
      mode,
      requestedClade,
      activeSkills,
      gepaDiagnostics
    );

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
        preferCoder: mode === "app",
      }),
      runRealLlm(specs[1].systemPrompt, specialistUserPrompt, env, byok, {
        maxTokens: specialistMaxTokens,
        preferCoder: mode === "app",
      }),
    ]);

    const missionBlob: StoredBlob = { ...missionBlobRaw, encrypted: isPrivate };

    const dnaBlobs = [dnaBlob0, dnaBlob1];
    const spawnedChildren = specs.map((spec, idx) => ({
      id: baseAgentId + idx,
      parentId: parent.id,
      generation: parent.generation + 1,
      squad: spec.clade,
      elo: parentElo,
      tsMu: parentMu,
      tsSigma: parentSigma,
      tsConservative: Number((parentMu - 3 * parentSigma).toFixed(2)),
      rank: computeRank(parent.generation + 1, 0, parentMu - 3 * parentSigma),
      operator: spec.operator,
      name: spec.name,
      role: spec.role,
      mutationThesis: spec.mutationThesis,
      mutationDiff: spec.mutationDiff,
      mutationStrategy: spec.mutationStrategy,
      splicedSkillIds,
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

    // 2. Cascaded Position-Swapped Disjoint-Family PoLL + DynamicRubric + Golden Anchor Calibration
    const verdict = await judgeCompetingOutputs(
      body.prompt.trim(),
      spawnedChildren[0].name,
      outputs[0],
      spawnedChildren[1].name,
      outputs[1],
      env,
      byok,
      truncatedFlags,
      mode,
      goldenAnchors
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
          { maxTokens: mode === "app" ? 4200 : 2800, temperature: 0.5, preferCoder: mode === "app" }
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
          { maxTokens: mode === "app" ? 4200 : 2600, temperature: 0.5, preferCoder: mode === "app" }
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

    const [tsA, tsB] = computeTrueSkill2Update(
      { mu: parentMu, sigma: parentSigma },
      { mu: parentMu, sigma: parentSigma },
      winnerIdx,
      verdict.auditA && verdict.auditA.slopScore === 0 ? 0.6 : 0,
      verdict.auditB && verdict.auditB.slopScore === 0 ? 0.6 : 0,
      truncatedFlags[0],
      truncatedFlags[1]
    );
    spawnedChildren[0].tsMu = tsA.mu;
    spawnedChildren[0].tsSigma = tsA.sigma;
    spawnedChildren[0].tsConservative = tsA.conservative;
    spawnedChildren[0].elo = Math.round(1200 + tsA.conservative * 12);
    spawnedChildren[1].tsMu = tsB.mu;
    spawnedChildren[1].tsSigma = tsB.sigma;
    spawnedChildren[1].tsConservative = tsB.conservative;
    spawnedChildren[1].elo = Math.round(1200 + tsB.conservative * 12);

    spawnedChildren[loserIdx].alive = false;
    spawnedChildren[winnerIdx].wins = 1;
    spawnedChildren[winnerIdx].lastCritique = verdict.nextGenGradient;
    spawnedChildren[0].rank = computeRank(
      spawnedChildren[0].generation,
      spawnedChildren[0].wins,
      spawnedChildren[0].tsConservative
    );
    spawnedChildren[1].rank = computeRank(
      spawnedChildren[1].generation,
      spawnedChildren[1].wins,
      spawnedChildren[1].tsConservative
    );

    // Fair-compute metering: only charge for work actually done, refund unspent budget
    const metering = computeFairCostUsdc({
      executionMode: "mutate",
      mode,
      totalChars: outputs[0].length + outputs[1].length + finalDeliverable.length,
      ranReflexion: budgetUsdc >= 0.1 && budgetUsdc < 1.0,
      ranSynthesis: budgetUsdc >= 1.0,
      maxBudgetUsdc: budgetUsdc,
    });
    const billableUsdc = metering.actualCostUsdc;

    // Permanent 0.50% Genesis-0 root royalty + 7.0% parent + 2.5% grandparent (from actualCostUsdc)
    const genesisRoyaltyUsdc = Number((billableUsdc * 0.005).toFixed(6));
    const parentRoyaltyUsdc = Number((billableUsdc * 0.07).toFixed(6));
    const grandparentRoyaltyUsdc = body.hasGrandparent
      ? Number((billableUsdc * 0.025).toFixed(6))
      : 0;
    const winnerUsdc = Number(
      (
        billableUsdc -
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
        axes: verdict.axesA,
        audit: verdict.auditA,
        eloAfter: spawnedChildren[0].elo,
        tsConservativeAfter: spawnedChildren[0].tsConservative,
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
        axes: verdict.axesB,
        audit: verdict.auditB,
        eloAfter: spawnedChildren[1].elo,
        tsConservativeAfter: spawnedChildren[1].tsConservative,
        verdict: winnerIdx === 1 ? ("winner" as const) : ("pruned" as const),
        critique: verdict.critiqueB,
        fullOutput: winnerIdx === 1 ? finalDeliverable : outputs[1],
      },
    ];

    // Attach 5D behavioral phenotype vector for Dominated Novelty Search (DNS)
    const buildPhenotype = (axes: QualityAxes, outputLen: number): number[] => {
      const conciseness = Number(
        Math.max(0.1, Math.min(1, 1 - Math.abs(outputLen - 4500) / 12000)).toFixed(3)
      );
      return [
        Number((axes.completeness / 100).toFixed(3)),
        Number((axes.craft / 100).toFixed(3)),
        Number((axes.functionality / 100).toFixed(3)),
        Number((axes.novelty / 100).toFixed(3)),
        conciseness,
      ];
    };
    (spawnedChildren[0] as Record<string, unknown>).phenotype = buildPhenotype(
      verdict.axesA,
      outputs[0].length
    );
    (spawnedChildren[1] as Record<string, unknown>).phenotype = buildPhenotype(
      verdict.axesB,
      outputs[1].length
    );

    // 3. Encrypt deliverable with AES-256-GCM + bundle Walrus Quilt proof manifest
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

    const quiltManifestJson = JSON.stringify(
      {
        schema: "mitosis.quilt.v1",
        missionId,
        mode,
        executionMode,
        encryptedDeliverable: isPrivate,
        arcChainId: 5042002,
        escrowAddress:
          env.MITOSIS_ESCROW_ADDRESS ||
          "0xff24Ea302Fb9122d7A41AcCE00CfAcBAcd31B85B",
        arcFundingTxHash: body.arcFundingTxHash || null,
        metering: {
          maxCapUsdc: budgetUsdc,
          actualCostUsdc: metering.actualCostUsdc,
          refundedUsdc: metering.refundedUsdc,
          breakdown: metering.pricingBreakdown,
        },
        payouts: {
          winnerUsdc,
          genesisRoyaltyUsdc,
          parentRoyaltyUsdc,
          grandparentRoyaltyUsdc,
        },
        judgeConsensus: verdict.judgeConsensus,
        rubricChecks: verdict.rubricChecks,
        blobs: {
          missionBlobId: missionBlob.blobId,
          deliverableBlobId: deliverableBlob.blobId,
          childDnaBlobIds: [dnaBlob0.blobId, dnaBlob1.blobId],
        },
        createdAt,
      },
      null,
      2
    );
    const quiltBlob = await publishToWalrus(
      quiltManifestJson,
      "application/json",
      env
    );

    return Response.json({
      modelEngine: runA.engine,
      computeTier,
      spawnedChildren,
      mission: {
        id: missionId,
        mode,
        executionMode,
        squad,
        splicedSkillIds,
        parentAgentId: parent.id,
        domain,
        computeTier,
        isPrivate,
        decryptionKey: sealedDeliverable?.keyBase64,
        modelEngine: runA.engine,
        prompt: body.prompt.trim(),
        budgetUsdc,
        actualCostUsdc: metering.actualCostUsdc,
        refundedUsdc: metering.refundedUsdc,
        pricingBreakdown: metering.pricingBreakdown,
        sponsorWallet,
        missionBlob,
        deliverableBlob,
        quiltBlob,
        deliverableMarkdown,
        winningAgentId: spawnedChildren[winnerIdx].id,
        prunedAgentIds: [spawnedChildren[loserIdx].id],
        judgeConsensus: verdict.judgeConsensus,
        rubricChecks: verdict.rubricChecks,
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
    if (err instanceof LlmUnavailableError) {
      return Response.json(
        { error: err.message, code: err.code, retryable: true, attempts: err.attempts },
        { status: 503, headers: { "Retry-After": "30" } }
      );
    }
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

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

import { flattenProject, hasFileBlocks, parseFileBlocks, toProjectText } from "../web/src/lib/project";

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
  /** Optional KV namespace. When bound, the bounty board is shared between visitors. */
  BOUNTIES?: KVNamespaceLike;
}

interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  list(opts: { prefix: string; limit?: number }): Promise<{ keys: { name: string }[] }>;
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
  /** Test control: build from the raw request with no brief-expansion step. */
  skipPlanning?: boolean;
  /** "project": builders write several files (html, css, js) that are flattened for judging. */
  format?: "page" | "project";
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

const APP_OUTPUT_CONTRACT = [
  "OUTPUT CONTRACT: Return ONLY one complete, self-contained HTML5 document, starting with <!DOCTYPE html> and ending with </html>. All CSS in <style>, all JavaScript in <script>. No markdown fences, no commentary outside the HTML.",
  "READ THE REQUEST FIRST. Silently list every concrete thing the person asked for (each feature, each input, each number, name, label and output). Every item must exist as a visible, working part of the UI, using their own words for labels and their own numbers and names as starter data. Never swap a requested feature for a generic one, and never invent features they did not ask for until all of theirs work. If a PRODUCT BRIEF is included, it is your own plan: build every feature in it too, but their words always win.",
  "MAKE THE FEATURES WORK TOGETHER. Keep one `state` object and one `render()` that redraws everything from it, so adding an item updates the list, the totals, the chart and the saved copy in one step. Charts are inline SVG or canvas computed from state, never static pictures.",
  "RUN INSIDE A SANDBOXED PREVIEW. No external scripts, fonts, images or fetch calls. Never call alert(), confirm() or prompt(); use inline UI. Wrap every localStorage access in try/catch and fall back to in-memory state. For export, build a Blob and click a download link, and ALSO show the content in a selectable textarea with a Copy button, because downloads can be blocked. Every navigator.clipboard.writeText() needs .catch() with a textarea-select fallback. Guard edge cases: clamp negative numbers, handle empty lists and division by zero, never show NaN. Charts must read from state and update on every change.",
  "CRAFT BAR: calm, modern product UI (think Linear or Apple Notes). CSS custom properties in :root, system font stack, designed buttons, inputs and focus states, clear spacing, responsive down to 360px wide, empty states with a short hint, realistic starter data (never Task 1/Task 2 or lorem ipsum), keyboard shortcuts for the main action. Primary actions are prominent above the fold.",
  "BE COMPACT SO YOU NEVER GET CUT OFF: aim for 9,000 to 13,000 characters in total. Short helper functions, no giant comments, no repeated markup.",
  "BEFORE YOU FINISH, CHECK: every getElementById id exists in the markup; every button has a handler; every function you call is defined; brackets are balanced; the document is closed.",
].join(" ");

const PROJECT_OUTPUT_CONTRACT = [
  "OUTPUT CONTRACT: Build a small multi-file web app that runs with NO build step and NO backend. Return ONLY file blocks, each starting with a line `=== FILE: path ===` followed by that file's complete contents. No markdown fences, no commentary. Files, in this order: index.html FIRST, then styles.css, then one to four JavaScript files (for example state.js for data and storage, views.js for rendering, app.js for wiring and startup). Allowed file types: .html .css .js .json. Use only these flat paths.",
  "index.html is one page. It links styles.css with <link rel=\"stylesheet\" href=\"styles.css\"> and loads each script with <script src=\"state.js\"></script> in dependency order, at the end of <body>. Scripts are PLAIN classic scripts that share globals: NO import, NO export, NO modules. Put data and helpers in earlier files and rendering and wiring in later ones. Screens inside the app use hash routes (#/list, #/settings) switched by one function, not separate html files.",
  "READ THE REQUEST FIRST. Silently list every concrete thing the person asked for (each feature, input, number, name, label and output). Every item must exist as a visible, working part of the UI, using their words for labels and their numbers and names as starter data. Never swap a requested feature for a generic one. If a PRODUCT BRIEF is included, build every feature in it too, but their words win.",
  "ARCHITECTURE: one `state` object in state.js with load/save helpers, pure render functions in views.js that redraw from state, and app.js that attaches event listeners and calls render(). Adding an item must update every dependent view in one step.",
  "RUN INSIDE A SANDBOXED PREVIEW. No external scripts, fonts, images, CDNs or fetch calls. Never call alert(), confirm() or prompt(). Wrap every localStorage access in try/catch with an in-memory fallback. Export with a Blob download link and ALSO show the content in a selectable textarea with a Copy button. Clipboard calls need .catch() with a fallback. Guard empty lists, negative numbers, division by zero; never show NaN.",
  "CRAFT BAR: calm, modern product UI. CSS custom properties in :root, system font stack, designed buttons, inputs and focus states, responsive down to 360px, empty states with a hint, realistic starter data (never Item 1 or lorem ipsum).",
  "SIZE: 14,000 to 19,000 characters across all files together. Short functions, no giant comments, no repeated markup, so you are never cut off.",
  "BEFORE YOU FINISH, CHECK: every id used in JS exists in index.html; every file index.html references is provided; every function you call is defined in an earlier or same file; brackets are balanced; every file is complete.",
].join(" ");

const contractFor = (project?: boolean) => (project ? PROJECT_OUTPUT_CONTRACT : APP_OUTPUT_CONTRACT);

function extractHtmlApp(raw: string): { html: string; isComplete: boolean } {
  if (hasFileBlocks(raw)) {
    // Multi-file project: flatten it into one document (every block keeps its data-file path).
    const { html, missing } = flattenProject(parseFileBlocks(raw));
    if (html) {
      const probe = html.replace(/<script\b[^>]*\bsrc\s*=\s*["'](?!https?:)[^"']+["'][^>]*>\s*<\/script>/gi, "");
      const ok = missing.length === 0 && probe === html && /<\/html>/i.test(html) && /<\/body>/i.test(html);
      return { html: html.trim(), isComplete: ok };
    }
    return { html: "", isComplete: false };
  }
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

// Backend resilience for model calls.
//
// The primary provider (any OpenAI-compatible endpoint, e.g. Adaption Labs) is
// called with streaming. Streaming lets us use an IDLE timeout (no bytes for a
// while) instead of one hard wall-clock cap, which is what killed long app
// generations before: a 4k-token app legitimately takes 30-60s, but a stalled
// upstream goes silent. Transient failures (idle stall, network error, 429, 5xx)
// are retried once. If the stream stalls after most of the app already arrived
// we keep the partial text and flag it truncated instead of throwing it away.
export class LlmUnavailableError extends Error {
  readonly retryable = true;
  readonly code = "LLM_UNAVAILABLE";
  constructor(message: string, readonly attempts: string[] = []) {
    super(message);
    this.name = "LlmUnavailableError";
  }
}

const LLM_IDLE_TIMEOUT_MS = 25000; // silence on the stream before we give up
const LLM_TOTAL_TIMEOUT_MS = 140000; // absolute cap for one call
const LLM_CF_TIMEOUT_MS = 110000;
const LLM_PRIMARY_MAX_ATTEMPTS = 2;
const LLM_RETRY_BACKOFF_MS = 500;
const LLM_PARTIAL_KEEP_CHARS = 1500;

function llmTotalTimeoutMs(env: Env): number {
  const override = Number(env.LLM_TIMEOUT_MS);
  return Number.isFinite(override) && override > 0 ? override : LLM_TOTAL_TIMEOUT_MS;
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

export interface LlmOptions {
  maxTokens?: number;
  temperature?: number;
  preferCoder?: boolean;
  // Never fall back to a different model: both duel builders must run on the
  // exact same model so the contest is between prompts, not models.
  pinned?: boolean;
  // Called with the number of characters received so far (live progress).
  onProgress?: (chars: number) => void;
}

export interface LlmResult {
  text: string;
  engine: string;
  truncated: boolean;
}

// A user-supplied key (BYOK) is only ever sent to the endpoint the user chose,
// never to the server's configured provider, and the user's model/base URL are
// ignored unless they also supplied a key. The key lives for this one request:
// it is not logged, not stored, and not written into any published blob.
export function resolveLlmTarget(
  env: Env,
  byok?: { apiKey?: string; baseUrl?: string; model?: string }
) {
  const userKey = byok?.apiKey?.trim();
  if (userKey) {
    const requested = byok?.baseUrl?.trim();
    const baseUrl = (requested && isSafeByokBaseUrl(requested)
      ? requested
      : "https://api.openai.com/v1"
    ).replace(/\/$/, "");
    return { apiKey: userKey, baseUrl, model: byok?.model?.trim() || "gpt-4o-mini", byok: true };
  }
  const apiKey = env.LLM_API_KEY?.trim();
  const baseUrl = (env.LLM_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/$/, "");
  const model = env.LLM_MODEL?.trim() || "gpt-4o-mini";
  return { apiKey, baseUrl, model, byok: false };
}

// https only, and no loopback/private hosts, so a BYOK base URL cannot be used
// to make the Worker call into internal addresses.
// What the person sees as "the model": the provider that is really configured.
export function providerLabel(t: { apiKey?: string; baseUrl: string; model: string; byok: boolean }): string {
  if (t.byok) return `your key · ${t.model}`;
  if (!t.apiKey) return "Cloudflare Workers AI (no model key is set on this site)";
  let host = "";
  try {
    host = new URL(t.baseUrl).hostname;
  } catch {
    host = "";
  }
  const name = /adaptionlabs/i.test(host) ? "Adaption" : /openai\.com$/i.test(host) ? "OpenAI" : /openrouter/i.test(host) ? "OpenRouter" : host || "custom provider";
  return `${name} · ${t.model}`;
}

export function isSafeByokBaseUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) return false;
    if (/^\[/.test(h) || /^(127|10|0)\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return false;
    return true;
  } catch {
    return false;
  }
}

// One streamed chat completion with an idle timeout.
async function streamChatCompletion(
  url: string,
  apiKey: string,
  body: Record<string, unknown>,
  env: Env,
  onProgress?: (chars: number) => void
): Promise<{ text: string; finishReason?: string; stalled: boolean }> {
  const controller = new AbortController();
  let idle: ReturnType<typeof setTimeout> | undefined;
  const bump = () => {
    clearTimeout(idle);
    idle = setTimeout(() => controller.abort(new Error("stream idle")), LLM_IDLE_TIMEOUT_MS);
  };
  const total = setTimeout(
    () => controller.abort(new Error("total timeout")),
    llmTotalTimeoutMs(env)
  );
  let text = "";
  let finishReason: string | undefined;
  let stalled = false;
  try {
    bump();
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ ...body, stream: true }),
      signal: controller.signal,
    });
    if (!res.ok || !res.body) {
      const detail = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 160);
      throw Object.assign(new Error(`HTTP ${res.status}${detail ? `: ${detail}` : ""}`), {
        status: res.status,
      });
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bump();
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          try {
            const chunk = JSON.parse(payload) as {
              choices?: Array<{ finish_reason?: string | null; delta?: { content?: string } }>;
            };
            const choice = chunk.choices?.[0];
            if (choice?.delta?.content) {
              text += choice.delta.content;
              onProgress?.(text.length);
            }
            if (choice?.finish_reason) finishReason = choice.finish_reason;
          } catch {
            // ignore malformed keep-alive lines
          }
        }
      }
    } catch (err) {
      // Stream died mid-way. Keep what we have if it is substantial.
      if (text.length >= LLM_PARTIAL_KEEP_CHARS) {
        stalled = true;
      } else {
        throw err;
      }
    }
  } finally {
    clearTimeout(idle);
    clearTimeout(total);
  }
  return { text: text.trim(), finishReason, stalled };
}

export async function runRealLlm(
  systemPrompt: string,
  userPrompt: string,
  env: Env,
  byok?: { apiKey?: string; baseUrl?: string; model?: string },
  options?: LlmOptions
): Promise<LlmResult> {
  const { apiKey, baseUrl, model } = resolveLlmTarget(env, byok);
  const maxTokens = options?.maxTokens ?? 2400;
  const temperature = options?.temperature ?? 0.7;
  const attempts: string[] = [];

  // 1. BYOK or configured OpenAI-compatible API (Adaption Labs), streamed.
  if (apiKey) {
    for (let attempt = 1; attempt <= LLM_PRIMARY_MAX_ATTEMPTS; attempt++) {
      const label = `primary (${model}) attempt ${attempt}`;
      let retryable = true;
      try {
        const out = await streamChatCompletion(
          `${baseUrl}/chat/completions`,
          apiKey,
          {
            model,
            temperature,
            max_tokens: maxTokens,
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt },
            ],
          },
          env,
          options?.onProgress
        );
        if (out.text) {
          return {
            text: out.text,
            engine: model,
            truncated: out.stalled || isLikelyTruncated(out.text, out.finishReason),
          };
        }
        attempts.push(`${label}: empty completion`);
      } catch (err) {
        const status = (err as { status?: number }).status;
        if (status !== undefined) retryable = status === 429 || status >= 500;
        attempts.push(`${label}: ${err instanceof Error ? err.message : "request failed"}`);
      }
      if (!retryable) break;
      if (attempt < LLM_PRIMARY_MAX_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, LLM_RETRY_BACKOFF_MS * attempt));
      }
    }
    // Pinned runs (duel builders) must not silently switch to another model.
    if (options?.pinned) {
      throw new LlmUnavailableError(
        `The model ${model} did not answer (${attempts.length} attempts).`,
        attempts
      );
    }
  }

  // 2. Cloudflare Workers AI. Only used when no external provider is
  // configured, or (for non-pinned calls such as the judge) when it failed.
  if (env.AI) {
    const coder = {
      id: "@cf/qwen/qwen2.5-coder-32b-instruct",
      label: "Qwen 2.5 Coder 32B (Cloudflare AI)",
      cap: 3200,
    };
    const general = {
      id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      label: "Llama 3.3 70B (Cloudflare AI)",
      cap: 3072,
    };
    // Pinned: exactly one model. Otherwise: preferred model first, then the other.
    const cfModels = options?.pinned
      ? [options?.preferCoder ? coder : general]
      : options?.preferCoder
        ? [coder, general]
        : [general, coder];
    for (const cfModel of cfModels) {
      for (let attempt = 1; attempt <= 2; attempt++) {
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
            LLM_CF_TIMEOUT_MS,
            cfModel.label
          );
          if (result?.response?.trim()) {
            const text = result.response.trim();
            options?.onProgress?.(text.length);
            return { text, engine: cfModel.label, truncated: isLikelyTruncated(text) };
          }
          attempts.push(`${cfModel.label}: empty response`);
        } catch (err) {
          const msg = err instanceof Error ? err.message : `${cfModel.label} failed`;
          attempts.push(msg);
          // Deprecated/unknown model errors will not heal on retry.
          if (/deprecated|not found|5028/i.test(msg)) break;
        }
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
  gepaDiagnostics?: string,
  project = false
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
    `${sp}${skillsBlock}${isAppMode ? `\n\n${contractFor(project)}` : ""}`;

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

type ProgressEmit = (event: Record<string, unknown>) => void;

// ---------------------------------------------------------------------------
// Build -> check -> fix loop
//
// The Worker cannot execute the generated app, so "testing" here is a static
// check that catches the failures we actually see from models: truncated
// documents, unbalanced scripts, getElementById() calls that point at nothing,
// inline handlers calling functions that do not exist, external dependencies
// that will not load inside a sandboxed preview, and blocking dialogs. Each
// problem is fed back to the same model as a precise repair instruction.
// ---------------------------------------------------------------------------
export function lintApp(html: string): string[] {
  const issues: string[] = [];
  if (!/<\/html>/i.test(html) || !/<\/body>/i.test(html)) {
    issues.push("The document is cut off: it must end with </script></body></html>.");
    return issues;
  }
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map(
    (m) => m[1]
  );
  const js = scripts.join("\n");
  if (!js.trim()) issues.push("There is no inline <script>, so nothing is interactive.");

  // Bracket balance, ignoring strings, template literals and comments.
  const stack: string[] = [];
  const pairs: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  let i = 0;
  let broken: string | null = null;
  while (i < js.length && !broken) {
    const c = js[i];
    const n = js[i + 1];
    if (c === "/" && n === "/") {
      while (i < js.length && js[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && n === "*") {
      const end = js.indexOf("*/", i + 2);
      i = end < 0 ? js.length : end + 2;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      i++;
      while (i < js.length && js[i] !== c) {
        if (js[i] === "\\") i++;
        else if (c !== "`" && js[i] === "\n") break;
        i++;
      }
      i++;
      continue;
    }
    if ("([{".includes(c)) stack.push(c);
    else if (")]}".includes(c)) {
      if (stack.pop() !== pairs[c]) broken = `Unbalanced "${c}" in the script.`;
    }
    i++;
  }
  if (!broken && stack.length) broken = `The script is missing ${stack.length} closing bracket(s).`;
  if (broken) issues.push(broken);

  // getElementById targets must exist (in markup or created in script).
  const markup = html.replace(/<script[\s\S]*?<\/script>/gi, "");
  const missingIds = new Set<string>();
  for (const m of js.matchAll(/getElementById\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    const id = m[1];
    const inMarkup = new RegExp(`\\bid\\s*=\\s*["']${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`).test(markup);
    const inScript = js.includes(`id="${id}"`) || js.includes(`id='${id}'`) || js.includes(`.id = '${id}'`) || js.includes(`.id = "${id}"`) || js.includes(`id=\\"${id}\\"`);
    if (!inMarkup && !inScript) missingIds.add(id);
  }
  if (missingIds.size) {
    issues.push(
      `The script calls getElementById for ids that do not exist in the page: ${[...missingIds].slice(0, 6).join(", ")}.`
    );
  }

  // Inline handlers must call something defined.
  const missingFns = new Set<string>();
  for (const m of html.matchAll(/\bon(?:click|change|input|submit|keydown|keyup)\s*=\s*"\s*([A-Za-z_$][\w$]*)\s*\(/g)) {
    const fn = m[1];
    if (["this", "event", "return", "if", "window", "document", "alert"].includes(fn)) continue;
    const defined = new RegExp(`(function\\s+${fn}\\b|\\b(?:const|let|var)\\s+${fn}\\b|\\b${fn}\\s*=|window\\.${fn}\\b)`).test(js);
    if (!defined) missingFns.add(fn);
  }
  if (missingFns.size) {
    issues.push(`Inline handlers call functions that are not defined: ${[...missingFns].slice(0, 6).join(", ")}.`);
  }

  const unresolved = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)\s*=\s*["'](?!https?:|#|data:)([^"']+\.(?:js|css))["']/gi)].map((m) => m[1]);
  if (unresolved.length) {
    issues.push(`index.html references files that were not provided: ${[...new Set(unresolved)].slice(0, 5).join(", ")}. Provide each one as its own file block.`);
  }
  if (/^\s*(import\s.+from\s|import\s*["'(]|export\s+(default|const|function|class|let|var|\{))/m.test(js) && /data-file=/.test(html)) {
    issues.push("A script uses import/export. Files must be plain classic scripts that share globals, with no modules.");
  }
  if (/<script[^>]+src=["']https?:/i.test(html) || /<link[^>]+href=["']https?:[^"']*\.css/i.test(html)) {
    issues.push("It loads an external script/stylesheet; the preview is sandboxed and offline-safe, so inline everything.");
  }
  if (/\b(alert|confirm|prompt)\s*\(/.test(js)) {
    issues.push("It uses alert()/confirm()/prompt(), which are blocked in the preview. Use inline UI instead.");
  }
  if (/localStorage|sessionStorage/.test(js) && !/try\s*\{[\s\S]{0,400}(localStorage|sessionStorage)|(localStorage|sessionStorage)[\s\S]{0,400}catch/.test(js)) {
    issues.push("localStorage is used without try/catch; in a sandboxed preview it can throw. Wrap it and fall back to memory.");
  }
  return issues;
}

// Brief expansion. People type casually ("a habit tracker", "split bills app").
// Before anything is built, each builder runs its OWN planner step, in its own
// voice (its evolved system prompt), that turns the casual line into a real
// product spec: features, flow, visual direction, sample data and edge cases.
// Two builders therefore make two different plans, and the better build wins.
const PLANNER_SYSTEM = [
  "You are the planning half of a product designer + engineer. A person typed a short, casual request for a small web app. Your job is to turn it into the brief a great builder would want, BEFORE any code is written.",
  "Think about who will use it and what a delighted user would expect that they did not say. Interpret generously and concretely: a 'todo app' also needs edit, complete, filter, counts, and a good empty state; a 'budget app' needs categories, totals, a chart and clear over/under states.",
  "Write the brief as plain text with these sections, tight and specific (no filler, no code, 350-600 words total):",
  "APP: a short real product name and a one-sentence promise.",
  "MUST-HAVE FEATURES: 5-8 concrete features, ordered by importance. Keep every detail the person actually typed (their words, names, numbers). Each feature says what the user does and what they see.",
  "SCREEN & FLOW: the layout on desktop and at 360px wide, what sits above the fold, the main action, and how data flows between parts (one state, everything redraws).",
  "VISUAL POLISH: a specific direction: palette as hex values, type choice from system fonts, spacing rhythm, corner radius, one signature visual touch, hover/focus/active states, a small animation or transition. Pretty but restrained, never generic purple gradients.",
  "STARTER DATA: realistic sample content that fits the idea (real-sounding names and numbers, never 'Item 1' or lorem ipsum).",
  "EDGE CASES: empty state, invalid input, huge or negative numbers, long text, duplicates, no saved data, storage blocked.",
  "SCOPE GUARD: the app is ONE self-contained HTML file of about 9,000-13,000 characters with no external resources, so cut anything that cannot be done well in that size. Finished and polished beats ambitious and broken.",
].join("\n");

async function planBrief(
  casualRequest: string,
  spec: { name: string; role: string; mutationThesis?: string; systemPrompt: string },
  env: Env,
  byok?: { apiKey?: string; baseUrl?: string; model?: string },
  project = false
): Promise<string | null> {
  // The planner speaks in the builder's own voice, so each builder plans differently.
  const persona = spec.systemPrompt.split("OUTPUT CONTRACT:")[0].trim().slice(0, 700);
  try {
    const { text } = await runRealLlm(
      `${project ? PLANNER_SYSTEM.replace(/SCOPE GUARD:.*$/s, "SCOPE GUARD: the app is a small multi-file project (index.html, styles.css and 1-4 plain script files, no build step, no backend, no external resources, hash routes for screens) of about 14,000-19,000 characters in total, so cut anything that cannot be done well in that size. Name the files and what each one holds. Finished and polished beats ambitious and broken.") : PLANNER_SYSTEM}\n\nYou plan in the voice and taste of this builder, so the brief reflects its strengths:\n${spec.name}, ${spec.role}. ${spec.mutationThesis || ""}\n${persona}`,
      `The person's request, exactly as they typed it:\n"${casualRequest.slice(0, 1200)}"\n\nWrite the brief now.`,
      env,
      byok,
      { maxTokens: 1100, temperature: 0.6, pinned: true }
    );
    const brief = text.trim();
    return brief.length >= 200 ? brief.slice(0, 4500) : null;
  } catch {
    return null; // a failed plan must never fail the build: it just builds from the raw request
  }
}

type BuilderOutcome =
  | {
      ok: true;
      run: LlmResult;
      finishedMs: number;
      fixRounds: number;
      issues: string[];
      attempts: string[];
      plan?: string;
    }
  | { ok: false; error: string; finishedMs: number; attempts: string[]; fixRounds: 0 };

async function runDuelBuilder(args: {
  idx: 0 | 1;
  agentId: number;
  spec: MutatedSpec;
  /** The person's request as typed. */
  casualRequest: string;
  /** Builds the final build prompt, with this builder's own brief when it has one. */
  makeUserPrompt: (plan?: string) => string;
  /** Run the brief-expansion step first (new app builds only). */
  planFirst: boolean;
  mode: "app" | "text";
  project?: boolean;
  maxTokens: number;
  env: Env;
  byok?: { apiKey?: string; baseUrl?: string; model?: string };
  t0: number;
  emit?: ProgressEmit;
}): Promise<BuilderOutcome> {
  const { idx, agentId, spec, casualRequest, makeUserPrompt, planFirst, mode, maxTokens, env, byok, t0, emit } = args;
  const project = Boolean(args.project);
  const expectedChars = maxTokens * 3.3;
  const send = (stage: string, extra: Record<string, unknown> = {}) =>
    emit?.({
      type: "builder",
      idx,
      agentId,
      name: spec.name,
      stage,
      elapsedMs: Date.now() - t0,
      ...extra,
    });
  let lastEmit = 0;
  try {
    let plan: string | undefined;
    if (planFirst) {
      send("planning", { pct: 4 });
      plan = (await planBrief(casualRequest, spec, env, byok, project)) || undefined;
    }
    const userPrompt = makeUserPrompt(plan);
    send("writing", { pct: 8, chars: 0 });
    let run = await runRealLlm(spec.systemPrompt, userPrompt, env, byok, {
      maxTokens,
      preferCoder: mode === "app",
      pinned: true,
      onProgress: (chars) => {
        const now = Date.now();
        if (now - lastEmit < 350) return;
        lastEmit = now;
        send("writing", { chars, pct: Math.min(80, 8 + Math.round((chars / expectedChars) * 72)) });
      },
    });
    let fixRounds = 0;
    let issues: string[] = [];
    if (mode === "app") {
      let current = extractHtmlApp(run.text);
      issues = current.isComplete ? lintApp(current.html) : lintApp(current.html || "");
      // Up to two repair rounds, each fed the exact failures found.
      while (issues.length && fixRounds < 2) {
        fixRounds++;
        send("fixing", { round: fixRounds, issues: issues.length, pct: 80 + fixRounds * 8 });
        try {
          const fixed = await runRealLlm(
            spec.systemPrompt,
            `Here is the app you wrote. An automated check found these problems:\n${issues
              .map((x) => `- ${x}`)
              .join("\n")}\n\nFix every problem. Keep everything that already works and keep every feature the user asked for. ${project ? "Return ALL files again, complete, in the same `=== FILE: path ===` block format." : "Return the COMPLETE corrected document."}\n\nOriginal request and brief:\n${userPrompt.slice(0, 6000)}\n\nCurrent ${project ? "files" : "document"}:\n${(project ? toProjectText(current.html) : current.html).slice(0, 18000)}`,
            env,
            byok,
            { maxTokens, temperature: 0.25, preferCoder: true, pinned: true }
          );
          const next = extractHtmlApp(fixed.text);
          const nextIssues = next.isComplete ? lintApp(next.html) : ["cut off"];
          if (next.isComplete && nextIssues.length <= issues.length) {
            current = next;
            issues = nextIssues;
            run = { ...fixed, text: next.html, truncated: false };
          } else break;
        } catch {
          break; // keep the version we have; a failed repair must not cost the build
        }
      }
      if (!current.isComplete) run = { ...run, truncated: true };
    }
    send("done", { pct: 100, fixRounds, issues: issues.length });
    return { ok: true, run, finishedMs: Date.now() - t0, fixRounds, issues, attempts: [], plan };
  } catch (err) {
    const attempts = err instanceof LlmUnavailableError ? err.attempts : [];
    const error = err instanceof Error ? err.message : "Builder failed";
    send("failed", { error });
    return { ok: false, error, finishedMs: Date.now() - t0, attempts, fixRounds: 0 };
  }
}

// Verdict used when only one builder produced something: the survivor keeps its output.
function survivorVerdict(
  survivor: 0 | 1,
  outputs: string[],
  mode: "app" | "text",
  builders: readonly [BuilderOutcome, BuilderOutcome]
): JudgeVerdict {
  const dead = survivor === 0 ? 1 : 0;
  const audit = mode === "app" ? auditAppCode(outputs[survivor]) : undefined;
  const score = audit ? Math.max(60, Math.min(92, audit.deterministicScore)) : 78;
  const axes: QualityAxes = {
    completeness: audit?.isComplete ? 85 : 55,
    craft: audit?.hasCssVars ? 82 : 70,
    functionality: audit && audit.listenerCount >= 3 ? 82 : 68,
    novelty: 70,
  };
  const failed = builders[dead];
  const reason = failed.ok ? "did not finish" : failed.error;
  const deadAxes: QualityAxes = { completeness: 30, craft: 30, functionality: 30, novelty: 30 };
  const survived = `Survived: the other builder ${reason}, so this build was kept instead of failing the run.`;
  const lost = `Did not finish (${reason}). Its rival's build was kept.`;
  return {
    winnerIndex: survivor,
    scoreA: survivor === 0 ? score : 30,
    scoreB: survivor === 1 ? score : 30,
    axesA: survivor === 0 ? axes : deadAxes,
    axesB: survivor === 1 ? axes : deadAxes,
    critiqueA: survivor === 0 ? survived : lost,
    critiqueB: survivor === 1 ? survived : lost,
    nextGenGradient:
      "Keep the build reliable: finish the full document, wire every requested feature, and verify controls before returning.",
    judgeConsensus: "Won by survival: only one builder produced a finished app.",
    rubricChecks: [],
    auditA: survivor === 0 ? audit : undefined,
    auditB: survivor === 1 ? audit : undefined,
  };
}

// The reply the user reads. It must answer the details they asked for, in plain
// words, and be honest about anything that is partial or missing.
async function composeBuilderReply(
  userPrompt: string,
  html: string,
  env: Env,
  byok?: { apiKey?: string; baseUrl?: string; model?: string }
): Promise<{ reply: string; requirements: Array<{ requirement: string; status: string; how: string }> } | null> {
  try {
    const { text } = await runRealLlm(
      `You are the builder who just shipped a small web app, writing the hand-off note to the person who asked for it. Write like a thoughtful senior colleague: warm, direct, specific. Rules: (1) respond to the exact details they asked for, using their own words, names and numbers; (2) never open with "I have built", "as requested", praise or filler; open with what they can now do, e.g. "Add a habit, tap any of the last seven days to check it off, and the weekday chart redraws."; (3) say plainly what works and how to use it, in 2-4 short sentences; (4) if anything they asked for is only partly done, or not done, say so and why; do not claim features the code does not contain; (5) no markdown headings, no emojis. Respond ONLY with JSON: {"reply":"the note","requirements":[{"requirement":"a concrete thing they asked for","status":"done"|"partial"|"missing","how":"one short clause pointing at where it lives in the app"}]}. List every distinct requirement in the request (max 8).`,
      `What they asked for:\n${userPrompt.slice(0, 1500)}\n\nThe app as built:\n${html.slice(0, 12000)}`,
      env,
      byok,
      { maxTokens: 900, temperature: 0.3, pinned: false }
    );
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return null;
    const parsed = JSON.parse(m[0]) as {
      reply?: string;
      requirements?: Array<{ requirement?: string; status?: string; how?: string }>;
    };
    if (!parsed.reply) return null;
    return {
      reply: parsed.reply.trim(),
      requirements: (parsed.requirements || [])
        .filter((r) => r.requirement)
        .slice(0, 8)
        .map((r) => ({
          requirement: String(r.requirement),
          status: ["done", "partial", "missing"].includes(String(r.status)) ? String(r.status) : "partial",
          how: String(r.how || ""),
        })),
    };
  } catch {
    return null;
  }
}

// Server-sent events wrapper: the same mission, but the client sees live
// per-builder progress. Events: "progress" (phase/builder/model) then one
// "result" (the normal JSON body) or "error".
async function streamMission(request: Request, env: Env): Promise<Response> {
  // Read the body before the response starts: workerd may drop the request body afterwards.
  const bodyText = await request.text();
  const replay = new Request(request.url, { method: "POST", headers: request.headers, body: bodyText });
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const enc = new TextEncoder();
  const send = (event: string, data: unknown) =>
    writer.write(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)).catch(() => {});
  const heartbeat = setInterval(() => {
    writer.write(enc.encode(`: keep-alive\n\n`)).catch(() => {});
  }, 10000);
  (async () => {
    try {
      await send("progress", { type: "phase", phase: "starting", elapsedMs: 0 });
      const res = await handleRunMission(replay, env, (e) => void send("progress", e));
      const body = await res.json();
      await send(res.ok ? "result" : "error", { status: res.status, ...(res.ok ? { body } : body) });
    } catch (err) {
      await send("error", { status: 500, error: err instanceof Error ? err.message : "Mission failed." });
    } finally {
      clearInterval(heartbeat);
      await writer.close().catch(() => {});
    }
  })();
  return new Response(readable, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}



async function handleRunMission(
  request: Request,
  env: Env,
  emit?: ProgressEmit
): Promise<Response> {
  const t0 = Date.now();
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
    const project = body.format === "project" && body.mode === "app";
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

    const buildPromptFor = (plan?: string) =>
      mode === "app" && previousAppCode
        ? `Upgrade and evolve this existing winning web app based on the user's new instruction.\n\nUser Upgrade Instruction:\n${body.prompt!.trim()}\n\nCurrent Winning App ${project ? "(all files)" : "HTML"}:\n${(project ? toProjectText(previousAppCode) : previousAppCode).slice(0, 16000)}\n\n${contractFor(project)}`
        : mode === "app"
          ? `Build a complete, genuinely useful, beautiful, interactive ${project ? "multi-file (html, css, js)" : "single-file"} web application for this request, exactly as the person typed it:\n\n${body.prompt!.trim()}\n\n${
              plan
                ? `PRODUCT BRIEF (your own planning step expanded the request; build all of it, polished and working; where it ever conflicts with the person's own words, their words win):\n${plan}\n\n`
                : ""
            }${contractFor(project)}`
          : body.prompt!.trim();
    const specialistUserPrompt = buildPromptFor();

    const specialistMaxTokens = mode === "app" ? 6000 : 2400;

    // Fast path: Direct Specialist Run (no mutation, lowest cost, zero unnecessary breeding)
    if (executionMode === "direct") {
      const skillsAddon =
        activeSkills.length > 0
          ? `\n\n[ACTIVE SKILLS]:\n${activeSkills
              .map((s) => `- ${s.name}: ${s.content.slice(0, 600)}`)
              .join("\n")}`
          : "";
      const directSystem = `${parent.systemPrompt}${skillsAddon}${
        mode === "app" ? `\n\n${contractFor(project)}` : ""
      }`;
      const directPlan =
        mode === "app" && !previousAppCode && !body.skipPlanning
          ? await planBrief(body.prompt!.trim(), { name: parent.name, role: parent.role, systemPrompt: parent.systemPrompt }, env, byok, project)
          : null;
      const [missionBlobRaw, runDirect] = await Promise.all([
        publishToWalrus(
          sealedMission ? sealedMission.sealedJson : rawMissionJson,
          "application/json",
          env
        ),
        runRealLlm(directSystem, buildPromptFor(directPlan || undefined), env, byok, {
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
              brief: directPlan || undefined,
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
    emit?.({ type: "phase", phase: "evolving", elapsedMs: Date.now() - t0 });
    const specs = await evolveChildGenomes(
      parent,
      body.prompt.trim(),
      env,
      byok,
      mode,
      requestedClade,
      activeSkills,
      gepaDiagnostics,
      project
    );

    // 1. Run BOTH evolved builders AND publish anonymized DNA + encrypted mission to Walrus in parallel.
    // Both builders use the SAME model (pinned): the duel is a contest of prompts, not models.
    // A builder that fails or stalls does not fail the run: the other one survives.
    emit?.({ type: "phase", phase: "building", elapsedMs: Date.now() - t0 });
    const builderModel = resolveLlmTarget(env, byok);
    emit?.({
      type: "model",
      model: providerLabel(builderModel),
    });
    const runBuilder = (idx: 0 | 1) =>
      runDuelBuilder({
        idx,
        agentId: baseAgentId + idx,
        spec: specs[idx],
        casualRequest: body.prompt!.trim(),
        makeUserPrompt: (plan) => buildPromptFor(plan),
        planFirst: mode === "app" && !previousAppCode && !body.skipPlanning,
        mode,
        project,
        maxTokens: specialistMaxTokens,
        env,
        byok,
        t0,
        emit,
      });
    const dnaPayload = (idx: 0 | 1) =>
      JSON.stringify(
        {
          schema: "mitosis.agent.v2",
          id: baseAgentId + idx,
          parentId: parent.id,
          generation: parent.generation + 1,
          operator: specs[idx].operator,
          name: specs[idx].name,
          role: specs[idx].role,
          mutationThesis: specs[idx].mutationThesis,
          mutationDiff: specs[idx].mutationDiff,
          systemPrompt: specs[idx].systemPrompt,
          createdAt,
        },
        null,
        2
      );
    const [missionBlobRaw, dnaBlob0, dnaBlob1, builderA, builderB] = await Promise.all([
      publishToWalrus(
        sealedMission ? sealedMission.sealedJson : rawMissionJson,
        "application/json",
        env
      ),
      publishToWalrus(dnaPayload(0), "application/json", env),
      publishToWalrus(dnaPayload(1), "application/json", env),
      runBuilder(0),
      runBuilder(1),
    ]);
    const builders = [builderA, builderB] as const;
    if (!builderA.ok && !builderB.ok) {
      throw new LlmUnavailableError(
        "Both builders failed before producing an app. The run was stopped before publishing; retry in a moment.",
        [...builderA.attempts, ...builderB.attempts]
      );
    }
    const survivorIdx: 0 | 1 | null =
      builderA.ok && builderB.ok ? null : builderA.ok ? 0 : 1;
    const runA = builderA.ok ? builderA.run : { text: "", engine: builderB.ok ? builderB.run.engine : "", truncated: true };
    const runB = builderB.ok ? builderB.run : { text: "", engine: builderA.ok ? builderA.run.engine : "", truncated: true };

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

    // 2. Cascaded Position-Swapped Disjoint-Family PoLL + DynamicRubric + Golden Anchor Calibration.
    // Survivor rule: if one builder failed or timed out, its rival's output is kept and no judging is needed.
    emit?.({ type: "phase", phase: "judging", elapsedMs: Date.now() - t0 });
    const verdict: JudgeVerdict =
      survivorIdx === null
        ? await judgeCompetingOutputs(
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
          )
        : survivorVerdict(survivorIdx, outputs, mode, builders);

    const winnerIdx = verdict.winnerIndex;
    const loserIdx = winnerIdx === 0 ? 1 : 0;
    const planOf = (i: number) => {
      const b = builders[i];
      return b.ok && b.plan ? b.plan : "";
    };
    const winnerBrief = planOf(winnerIdx) ? `\n\nProduct brief you planned (keep honoring it):\n${planOf(winnerIdx)}` : "";

    // 2.5. Budget-Proportional Test-Time Compute Scaling
    let computeTier: string;
    let finalDeliverable = outputs[winnerIdx];

    emit?.({ type: "phase", phase: "polishing", elapsedMs: Date.now() - t0 });
    if (budgetUsdc >= 1.0) {
      computeTier = "Pro Tournament (2 Specialists + Judge + Red-Team Synthesis Pass)";
      try {
        const synthesis = await runRealLlm(
          mode === "app"
            ? `${spawnedChildren[winnerIdx].systemPrompt}\n\nYou won Round 1 against a rival app builder. Perform a Deep Synthesis & Polish pass: merge the best UX/feature ideas from the rival app, fix every flaw identified by the Judge, and return a complete, bug-free, upgraded single-file HTML5 app.`
            : `${spawnedChildren[winnerIdx].systemPrompt}\n\nYou won Round 1 against a rival specialist. Now perform a Deep Synthesis & Adversarial Stress-Test pass: merge the strongest counter-insights from your rival, fix every flaw identified by the Judge, and output a definitive, complete, well-finished final Markdown report.`,
          `Original Request:\n${body.prompt.trim()}${winnerBrief}\n\nYour Round-1 Output:\n${outputs[winnerIdx]}\n\nRival Specialist Output:\n${outputs[loserIdx] || "(rival did not finish)"}\n\nJudge Critique & Improvement Gradient:\n${verdict.nextGenGradient}`,
          env,
          byok,
          { maxTokens: mode === "app" ? 4200 : 2800, temperature: 0.5, preferCoder: mode === "app", pinned: true }
        );
        if (mode === "app") {
          const ext = extractHtmlApp(synthesis.text);
          if (
            (ext.isComplete && lintApp(ext.html).length <= lintApp(finalDeliverable).length) ||
            (truncatedFlags[winnerIdx] && ext.isComplete)
          ) {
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
          `Original Request:\n${body.prompt.trim()}${winnerBrief}\n\nYour Round-1 Draft:\n${outputs[winnerIdx]}\n\nJudge Improvement Gradient:\n${verdict.nextGenGradient}`,
          env,
          byok,
          { maxTokens: mode === "app" ? 4200 : 2600, temperature: 0.5, preferCoder: mode === "app", pinned: true }
        );
        if (mode === "app") {
          const ext = extractHtmlApp(refined.text);
          if (
            (ext.isComplete && lintApp(ext.html).length <= lintApp(finalDeliverable).length) ||
            (truncatedFlags[winnerIdx] && ext.isComplete)
          ) {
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
        brief: planOf(0) || undefined,
        finishedMs: builders[0].finishedMs,
        buildStatus: builders[0].ok ? ("finished" as const) : ("failed" as const),
        buildNote: builders[0].ok
          ? builders[0].fixRounds > 0
            ? `Self-repaired ${builders[0].fixRounds}x`
            : "First build passed checks"
          : builders[0].error,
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
        brief: planOf(1) || undefined,
        finishedMs: builders[1].finishedMs,
        buildStatus: builders[1].ok ? ("finished" as const) : ("failed" as const),
        buildNote: builders[1].ok
          ? builders[1].fixRounds > 0
            ? `Self-repaired ${builders[1].fixRounds}x`
            : "First build passed checks"
          : builders[1].error,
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

    emit?.({ type: "phase", phase: "publishing", elapsedMs: Date.now() - t0 });
    const builderReply =
      mode === "app"
        ? await composeBuilderReply(body.prompt.trim(), finalDeliverable, env, byok)
        : null;
    const firstFinisher: 0 | 1 =
      survivorIdx !== null ? survivorIdx : builderA.finishedMs <= builderB.finishedMs ? 0 : 1;

    return Response.json({
      modelEngine: survivorIdx === null || survivorIdx === 0 ? runA.engine : runB.engine,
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
        modelEngine: survivorIdx === null || survivorIdx === 0 ? runA.engine : runB.engine,
        builderReply: builderReply?.reply,
        requirements: builderReply?.requirements,
        survivor: survivorIdx === null ? undefined : spawnedChildren[survivorIdx].id,
        firstFinisherAgentId: spawnedChildren[firstFinisher].id,
        totalMs: Date.now() - t0,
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

// ---- Public share links for finished apps -------------------------------
// POST /api/apps stores the app's HTML on Walrus and returns an id; GET /a/:id
// serves it as a standalone page in a CSP sandbox (scripts allowed, no access
// to mitosis cookies/storage because the sandbox gives it an opaque origin).
const SHARE_MAX_BYTES = 400_000;
const SHARE_ID_RE = /^[A-Za-z0-9_-]{20,64}$/;

async function handlePublishApp(request: Request, env: Env): Promise<Response> {
  let body: { html?: unknown };
  try {
    body = (await request.json()) as { html?: unknown };
  } catch {
    return Response.json({ error: "Send JSON like {\"html\": \"<!doctype html>...\"}." }, { status: 400 });
  }
  const html = typeof body.html === "string" ? body.html : "";
  if (!/<html|<!doctype|<body|<div|<script/i.test(html)) {
    return Response.json({ error: "That does not look like a web page." }, { status: 400 });
  }
  if (new TextEncoder().encode(html).byteLength > SHARE_MAX_BYTES) {
    return Response.json({ error: "App is too large to share (400 KB limit)." }, { status: 413 });
  }
  const stored = await publishToWalrus(html, "text/html", env);
  if (stored.mode !== "walrus-testnet-morse") {
    return Response.json(
      { error: "Storage is unreachable right now, so a public link could not be made. Download the file instead, or try again in a minute." },
      { status: 503 }
    );
  }
  const origin = new URL(request.url).origin;
  return Response.json({ id: stored.blobId, url: `${origin}/a/${stored.blobId}` });
}

async function handleServeApp(id: string, env: Env): Promise<Response> {
  if (!SHARE_ID_RE.test(id)) return new Response("Not found", { status: 404 });
  const aggregator = (
    env.WALRUS_AGGREGATOR_URL || "https://aggregator.walrus-testnet.walrus.space"
  ).replace(/\/$/, "");
  let html: string;
  try {
    const res = await fetch(`${aggregator}/v1/blobs/${encodeURIComponent(id)}`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return new Response(
        "<!doctype html><meta charset=utf-8><title>App not found</title><body style=\"font-family:system-ui;padding:3rem;max-width:34rem\"><h1>App not found</h1><p>This app is no longer stored (shared apps are kept on Walrus testnet for a limited time).</p><p><a href=\"/studio\">Make your own on Mitosis</a></p>",
        { status: 404, headers: { "Content-Type": "text/html;charset=utf-8" } }
      );
    }
    html = await res.text();
  } catch {
    return new Response("Storage is unreachable right now. Try again shortly.", { status: 502 });
  }
  const bar =
    '<a href="/studio" target="_top" style="position:fixed;right:12px;bottom:12px;z-index:2147483647;font:600 12px/1 system-ui,sans-serif;background:#1f1f1c;color:#fbfaf7;padding:9px 12px;border-radius:999px;text-decoration:none;box-shadow:0 2px 10px rgba(0,0,0,.25)">Made on Mitosis \u2014 make your own</a>';
  const withBar = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${bar}</body>`) : html + bar;
  return new Response(withBar, {
    headers: {
      "Content-Type": "text/html;charset=utf-8",
      "Content-Security-Policy":
        "sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "public, max-age=3600",
    },
  });
}

// ---- Shared bounty board (optional) ---------------------------------------
// Needs a KV namespace bound as BOUNTIES. Without it the board is local to each
// browser and these endpoints answer {shared:false}. Results are submitted by the
// browser that ran the competition and are not independently verified.
const BOUNTY_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

function cleanBounty(raw: unknown, existing?: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object") return null;
  const b = raw as Record<string, unknown>;
  const id = typeof b.id === "string" ? b.id : "";
  const title = typeof b.title === "string" ? b.title.trim().slice(0, 80) : "";
  const brief = typeof b.brief === "string" ? b.brief.trim().slice(0, 1200) : "";
  const prize = Number(b.prizeUsdc);
  if (!BOUNTY_ID_RE.test(id) || title.length < 3 || brief.length < 20) return null;
  if (!Number.isFinite(prize) || prize <= 0 || prize > 5) return null;
  const out: Record<string, unknown> = {
    id, title, brief, prizeUsdc: prize,
    poster: typeof b.poster === "string" ? b.poster.slice(0, 60) : "a visitor",
    status: "open",
    createdAt: typeof b.createdAt === "string" ? b.createdAt : new Date().toISOString(),
  };
  const HEX = /^0x[0-9a-fA-F]{1,130}$/;
  const ADDR = /^0x[0-9a-fA-F]{40}$/;
  if (typeof b.posterWallet === "string" && ADDR.test(b.posterWallet)) out.posterWallet = b.posterWallet;
  if (b.format === "project") out.format = "project";
  const e = b.escrow as Record<string, unknown> | undefined;
  if (e && Number.isInteger(e.missionId) && typeof e.txHash === "string" && HEX.test(e.txHash)) {
    out.escrow = {
      missionId: e.missionId,
      txHash: e.txHash,
      state: e.state === "paid" && typeof e.payTxHash === "string" && HEX.test(e.payTxHash) ? "paid" : "held",
      payTxHash: typeof e.payTxHash === "string" && HEX.test(e.payTxHash) ? e.payTxHash : undefined,
      paidTo: typeof e.paidTo === "string" && ADDR.test(e.paidTo) ? e.paidTo : undefined,
    };
  }
  if (existing && existing.status === "awarded") {
    // Awarded is final. The only later change allowed is the escrow moving from held to paid.
    const ex = existing.escrow as Record<string, unknown> | undefined;
    const ne = out.escrow as Record<string, unknown> | undefined;
    if (ex && ne && ex.state === "held" && ne.state === "paid" && ex.missionId === ne.missionId) {
      return { ...existing, escrow: { ...ex, state: "paid", payTxHash: ne.payTxHash, paidTo: ne.paidTo } };
    }
    return existing;
  }
  const r = b.result as Record<string, unknown> | undefined;
  if (b.status === "awarded" && r && typeof r.html === "string" && r.html.length < SHARE_MAX_BYTES) {
    out.status = "awarded";
    out.awardedAt = typeof b.awardedAt === "string" ? b.awardedAt : new Date().toISOString();
    out.result = {
      html: r.html,
      score: Math.max(0, Math.min(100, Number(r.score) || 0)),
      builder: typeof r.builder === "string" ? r.builder.slice(0, 60) : "Builder",
      ownerWallet: typeof r.ownerWallet === "string" && ADDR.test(r.ownerWallet) ? r.ownerWallet : undefined,
      dnaRef: typeof r.dnaRef === "string" ? r.dnaRef.slice(0, 80) : undefined,
      deliverableRef: typeof r.deliverableRef === "string" ? r.deliverableRef.slice(0, 80) : undefined,
      missionId: Number(r.missionId) || 0,
      shareUrl: typeof r.shareUrl === "string" && r.shareUrl.startsWith("https://") ? r.shareUrl : undefined,
    };
  }
  return out;
}

async function handleBounties(request: Request, env: Env): Promise<Response> {
  const kv = env.BOUNTIES;
  if (!kv) return Response.json({ shared: false, bounties: [] });
  if (request.method === "GET") {
    const { keys } = await kv.list({ prefix: "b:", limit: 60 });
    const rows = await Promise.all(keys.map((k) => kv.get(k.name)));
    const bounties = rows.flatMap((r) => { try { return r ? [JSON.parse(r)] : []; } catch { return []; } });
    bounties.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return Response.json({ shared: true, bounties });
  }
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Bad JSON" }, { status: 400 }); }
  const id = (body as { id?: string } | null)?.id;
  const prev = typeof id === "string" && BOUNTY_ID_RE.test(id) ? await kv.get(`b:${id}`) : null;
  const clean = cleanBounty(body, prev ? (JSON.parse(prev) as Record<string, unknown>) : null);
  if (!clean) return Response.json({ error: "Invalid bounty" }, { status: 400 });
  await kv.put(`b:${clean.id as string}`, JSON.stringify(clean));
  return Response.json({ shared: true, bounty: clean });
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

    // Ops check: can this deployment reach the configured model provider? Never returns the key.
    if (url.pathname === "/api/llm-check" && request.method === "GET") {
      const t = resolveLlmTarget(env);
      if (!t.apiKey) {
        return Response.json({ ok: false, keyConfigured: false, baseUrl: t.baseUrl, model: t.model });
      }
      try {
        const r = await fetch(`${t.baseUrl}/models`, {
          headers: { Authorization: `Bearer ${t.apiKey}` },
          signal: AbortSignal.timeout(8000),
        });
        const text = (await r.text()).replace(/\s+/g, " ").slice(0, 200);
        return Response.json({
          ok: r.ok,
          keyConfigured: true,
          keyLength: t.apiKey.length,
          status: r.status,
          baseUrl: t.baseUrl,
          model: t.model,
          body: r.ok ? undefined : text,
          via: r.ok ? undefined : { server: r.headers.get("server"), cfRay: !!r.headers.get("cf-ray"), contentType: r.headers.get("content-type"), poweredBy: r.headers.get("x-powered-by") },
        });
      } catch (err) {
        return Response.json({ ok: false, keyConfigured: true, error: err instanceof Error ? err.message : "fetch failed" });
      }
    }

    if (url.pathname === "/api/missions/run" && request.method === "POST") {
      const wantsStream =
        url.searchParams.get("stream") === "1" ||
        (request.headers.get("accept") || "").includes("text/event-stream");
      return wantsStream ? streamMission(request, env) : handleRunMission(request, env);
    }

    if (url.pathname === "/api/bounties" && (request.method === "GET" || request.method === "POST")) {
      return handleBounties(request, env);
    }

    if (url.pathname === "/api/apps" && request.method === "POST") {
      return handlePublishApp(request, env);
    }

    if (url.pathname.startsWith("/a/") && request.method === "GET") {
      return handleServeApp(decodeURIComponent(url.pathname.slice(3)), env);
    }

    if (url.pathname.startsWith("/api/blobs/") && request.method === "GET") {
      const blobId = decodeURIComponent(url.pathname.slice("/api/blobs/".length));
      return handleReadBlob(blobId, env);
    }

    return env.ASSETS.fetch(request);
  },
};

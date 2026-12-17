import { ShareButton } from "./ShareButton";
import { injectSmokeTest, type SmokeResult } from "../lib/smoke";
import { downloadProjectZip, isProject, splitProject } from "../lib/project";
import { useEffect, useState } from "react";
import { CellMark } from "./CellMark";

export interface StaticAppAudit {
  isComplete: boolean;
  controlCount: number;
  listenerCount: number;
  hasSvg: boolean;
  hasCssVars: boolean;
  slopScore: number;
  slopFlags: string[];
  deterministicScore: number;
}

export interface DynamicRubricItem {
  criterion: string;
  passA: boolean;
  passB: boolean;
  weight: number;
}

export interface AppArenaCandidate {
  agentId: number;
  agentName: string;
  role: string;
  operator?: string;
  score: number;
  verdict: "winner" | "pruned";
  critique: string;
  audit?: StaticAppAudit;
  fullOutput?: string;
}

interface RuntimeTelemetry {
  agentId: number;
  errors: string[];
  controls: number;
  overflowX: boolean;
  emptyBody: boolean;
  mutations: number;
}

interface AppPreviewArenaProps {
  missionId: number;
  candidates: AppArenaCandidate[];
  winningAgentId: number;
  selectedAgentId: number;
  winnerGeneration: number;
  judgeConsensus?: string;
  rubricChecks?: DynamicRubricItem[];
  running: boolean;
  onSelectAgent: (agentId: number) => void;
  onOverrideWinner: (agentId: number) => void;
  onDownloadHtml: (html: string, filename: string) => void;
  onCopyCode: (html: string) => void;
  onEvolveWinner: (upgradePrompt: string, winningHtml: string) => void;
  onGepaRepair?: (diagnostics: string, winningHtml: string) => void;
}

function openHtmlInNewTab(html: string) {
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank", "noopener,noreferrer");
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function injectTelemetryHarness(html: string, agentId: number): string {
  const harness = `<script>(function(){try{var id=${agentId};var errs=[];var muts=0;var send=function(){try{var controls=document.querySelectorAll("button,a,input,select,textarea,[role='button']").length;var overflowX=document.documentElement.scrollWidth>window.innerWidth+4;var emptyBody=(document.body&&document.body.innerText?document.body.innerText.trim().length:0)<4;window.parent.postMessage({__mitosisTelemetry:true,agentId:id,errors:errs.slice(0,5),controls:controls,overflowX:overflowX,emptyBody:emptyBody,mutations:muts},"*");}catch(_){}};window.addEventListener("error",function(e){errs.push(String(e.message||"Runtime error"));send();});window.addEventListener("unhandledrejection",function(e){errs.push(String((e.reason&&e.reason.message)||e.reason||"Unhandled rejection"));send();});var origErr=console.error;console.error=function(){errs.push(Array.prototype.slice.call(arguments).join(" ").slice(0,120));send();return origErr.apply(console,arguments);};window.addEventListener("load",function(){try{var obs=new MutationObserver(function(){muts++;send();});if(document.body)obs.observe(document.body,{childList:true,subtree:true,attributes:true});}catch(_){}setTimeout(send,150);setTimeout(send,700);});}catch(_){}})();</script>`;
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${harness}</body>`);
  }
  return `${html}${harness}`;
}

export function AppPreviewArena({
  missionId,
  candidates,
  winningAgentId,
  selectedAgentId,
  winnerGeneration,
  judgeConsensus,
  rubricChecks,
  running,
  onSelectAgent,
  onOverrideWinner,
  onDownloadHtml,
  onCopyCode,
  onEvolveWinner,
  onGepaRepair,
}: AppPreviewArenaProps) {
  const [viewMode, setViewMode] = useState<"split" | "focus" | "code">("split");
  const [upgradePrompt, setUpgradePrompt] = useState("");
  const [copiedCode, setCopiedCode] = useState(false);
  const [telemetryMap, setTelemetryMap] = useState<
    Record<number, RuntimeTelemetry>
  >({});

  const [smokeMap, setSmokeMap] = useState<Record<number, SmokeResult>>({});
  useEffect(() => {
    const onSmoke = (event: MessageEvent) => {
      const d = event.data as ({ __mitosisSmoke?: boolean } & Partial<SmokeResult>) | null;
      if (!d || !d.__mitosisSmoke || typeof d.agentId !== "number") return;
      setSmokeMap((prev) => ({
        ...prev,
        [d.agentId!]: {
          agentId: d.agentId!,
          clicked: Number(d.clicked) || 0,
          filled: Number(d.filled) || 0,
          errors: Array.isArray(d.errors) ? d.errors.map(String) : [],
          dead: Array.isArray(d.dead) ? d.dead.map(String) : [],
        },
      }));
    };
    window.addEventListener("message", onSmoke);
    return () => window.removeEventListener("message", onSmoke);
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as
        | ({ __mitosisTelemetry?: boolean } & Partial<RuntimeTelemetry>)
        | null;
      if (!data || !data.__mitosisTelemetry || typeof data.agentId !== "number") {
        return;
      }
      setTelemetryMap((prev) => ({
        ...prev,
        [data.agentId!]: {
          agentId: data.agentId!,
          errors: Array.isArray(data.errors) ? data.errors : [],
          controls: Number(data.controls) || 0,
          overflowX: Boolean(data.overflowX),
          emptyBody: Boolean(data.emptyBody),
          mutations: Number(data.mutations) || 0,
        },
      }));
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const selected =
    candidates.find((c) => c.agentId === selectedAgentId) ?? candidates[0];
  const winner =
    candidates.find((c) => c.agentId === winningAgentId) ?? candidates[0];

  const handleCopy = (html: string) => {
    onCopyCode(html);
    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 1600);
  };

  const handleEvolveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = upgradePrompt.trim();
    if (!trimmed || !winner?.fullOutput || running) return;
    onEvolveWinner(trimmed, winner.fullOutput);
    setUpgradePrompt("");
  };

  const renderHealthStrip = (cand: AppArenaCandidate) => {
    const t = telemetryMap[cand.agentId];
    const errCount = t?.errors.length ?? 0;
    const controls = t?.controls ?? cand.audit?.controlCount ?? 0;
    const slop = cand.audit?.slopScore ?? 0;
    const hasDefect =
      errCount > 0 || t?.emptyBody || t?.overflowX || slop >= 25;
    return (
      <div
        className={
          hasDefect
            ? "health-strip health-strip--warn mono"
            : "health-strip health-strip--ok mono"
        }
      >
        <span>{errCount === 0 ? "No JS errors" : `${errCount} JS error${errCount > 1 ? "s" : ""}`}</span>
        <span>· {controls} controls</span>
        <span>· {t?.overflowX ? "Sideways overflow" : "Fits the viewport"}</span>
        <span>· slop {slop}%</span>
        {t && t.mutations > 0 ? <span>· {t.mutations} live DOM updates</span> : null}
        {(() => {
          const sm = smokeMap[cand.agentId];
          if (!sm) return <span>· testing every button…</span>;
          return (
            <span>
              · clicked {sm.clicked} control{sm.clicked === 1 ? "" : "s"}, {sm.errors.length === 0 ? "no errors" : `${sm.errors.length} error${sm.errors.length > 1 ? "s" : ""}`}
              {sm.dead.length ? `, ${sm.dead.length} did nothing` : ""}
            </span>
          );
        })()}
      </div>
    );
  };

  const winnerSmoke = smokeMap[winner?.agentId ?? -1];
  const winnerProblems = [
    ...(winnerSmoke?.errors ?? []).map((e) => `Error when using the app: ${e}`),
    ...(winnerSmoke?.dead ?? []).map((d) => `The "${d}" control did nothing when clicked`),
    ...(telemetryMap[winner?.agentId ?? -1]?.errors ?? []).map((e) => `JS runtime error: ${e}`),
  ];

  return (
    <div className="app-arena">
      <div className="smoke-host" aria-hidden="true">
        {candidates.map((c) =>
          c.fullOutput ? (
            <iframe
              key={`${missionId}-${c.agentId}`}
              title={`smoke test ${c.agentName}`}
              sandbox="allow-scripts"
              srcDoc={injectSmokeTest(c.fullOutput, c.agentId)}
              tabIndex={-1}
            />
          ) : null
        )}
      </div>
      {winner?.fullOutput && winnerSmoke && winnerProblems.length > 0 && onGepaRepair ? (
        <div className="smoke-banner" role="status">
          <div>
            <strong>The automatic check found {winnerProblems.length} problem{winnerProblems.length > 1 ? "s" : ""} in the winner</strong>
            <ul>
              {winnerProblems.slice(0, 4).map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={running}
            onClick={() => onGepaRepair(winnerProblems.join("; "), winner.fullOutput || "")}
          >
            Fix these automatically
          </button>
        </div>
      ) : winner?.fullOutput && winnerSmoke ? (
        <p className="smoke-ok" role="status">
          Checked automatically: clicked {winnerSmoke.clicked} control{winnerSmoke.clicked === 1 ? "" : "s"} in the winner and nothing broke.
        </p>
      ) : null}
      <div className="app-arena-toolbar">
        <p className="app-arena-intro">
          Both builders got the same brief. Compare the two live previews, then
          breed the winner into the next generation.
        </p>
        <div className="preset-row">
          <button
            type="button"
            className={
              viewMode === "split" ? "preset-btn preset-btn--active" : "preset-btn"
            }
            onClick={() => setViewMode("split")}
          >
            Side-by-Side Live
          </button>
          <button
            type="button"
            className={
              viewMode === "focus" ? "preset-btn preset-btn--active" : "preset-btn"
            }
            onClick={() => setViewMode("focus")}
          >
            Focus Preview ({selected?.agentName})
          </button>
          <button
            type="button"
            className={
              viewMode === "code" ? "preset-btn preset-btn--active" : "preset-btn"
            }
            onClick={() => setViewMode("code")}
          >
            Inspect code
          </button>
        </div>

        {selected?.fullOutput ? (
          <div className="preset-row">
            <button
              type="button"
              className="preset-btn"
              onClick={() => openHtmlInNewTab(selected.fullOutput || "")}
            >
              Open fullscreen
            </button>
            <button
              type="button"
              className="preset-btn"
              onClick={() => handleCopy(selected.fullOutput || "")}
            >
              {copiedCode ? "Copied HTML" : "Copy HTML"}
            </button>
            <button
              type="button"
              className="preset-btn"
              onClick={() =>
                onDownloadHtml(
                  selected.fullOutput || "",
                  `mitosis-app-m${missionId}-${selected.agentName.toLowerCase()}.html`
                )
              }
            >
              Download .html
            </button>
            {isProject(selected.fullOutput || "") ? (
              <button
                type="button"
                className="preset-btn"
                onClick={() =>
                  downloadProjectZip(selected.fullOutput || "", `mitosis-app-m${missionId}-${selected.agentName.toLowerCase()}`)
                }
              >
                Download project (.zip)
              </button>
            ) : null}
            <ShareButton html={selected.fullOutput || ""} />
          </div>
        ) : null}
      </div>

      {viewMode === "split" ? (
        <div className="app-split-grid">
          {candidates.map((cand) => {
            const isWinner = cand.agentId === winningAgentId;
            const html = cand.fullOutput || "";
            return (
              <div
                key={cand.agentId}
                className={isWinner ? "app-pane app-pane--winner" : "app-pane"}
              >
                <div className="app-pane-head">
                  <div className="app-pane-id">
                    <CellMark variant={isWinner ? "winner" : "pruned"} size={34} />
                    <strong className="app-pane-title">{cand.agentName}</strong>
                    <span className={isWinner ? "app-tag app-tag--win" : "app-tag"}>
                      {isWinner ? "Winner" : "Pruned"}
                    </span>
                    <span className="app-pane-meta mono">
                      {" "}
                      · {cand.score}/100
                    </span>
                  </div>
                  <div className="app-pane-actions">
                    <button
                      type="button"
                      className="blob-button mono"
                      onClick={() => {
                        onSelectAgent(cand.agentId);
                        setViewMode("focus");
                      }}
                    >
                      Expand
                    </button>
                    <button
                      type="button"
                      className="blob-button mono"
                      onClick={() => openHtmlInNewTab(html)}
                    >
                      Open in tab
                    </button>
                    {!isWinner ? (
                      <button
                        type="button"
                        className="btn btn-primary app-crown-btn"
                        onClick={() => onOverrideWinner(cand.agentId)}
                      >
                        Crown winner
                      </button>
                    ) : null}
                  </div>
                </div>
                {renderHealthStrip(cand)}
                <div className="app-iframe-shell">
                  <iframe
                    title={`Live preview — ${cand.agentName}`}
                    className="app-iframe"
                    sandbox="allow-scripts allow-downloads allow-modals allow-forms"
                    srcDoc={injectTelemetryHarness(html, cand.agentId)}
                  />
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {viewMode === "focus" && selected ? (
        <div className="app-pane app-pane--winner">
          <div className="app-pane-head">
            <div>
              <strong className="app-pane-title">{selected.agentName}</strong>
              <span className="app-pane-meta mono">
                {" "}
                · {selected.role} · {selected.score}/100 ({selected.verdict})
              </span>
            </div>
            <div className="app-pane-actions">
              {selected.agentId !== winningAgentId ? (
                <button
                  type="button"
                  className="btn btn-primary app-crown-btn"
                  onClick={() => onOverrideWinner(selected.agentId)}
                >
                  Crown as winner instead
                </button>
              ) : null}
            </div>
          </div>
          {renderHealthStrip(selected)}
          <div className="app-iframe-shell app-iframe-shell--tall">
            <iframe
              title={`Full preview — ${selected.agentName}`}
              className="app-iframe"
              sandbox="allow-scripts allow-downloads allow-modals allow-forms"
              srcDoc={injectTelemetryHarness(
                selected.fullOutput || "",
                selected.agentId
              )}
            />
          </div>
        </div>
      ) : null}

      {viewMode === "code" && selected ? (
        isProject(selected.fullOutput || "") ? (
          <>
            <div className="file-list" aria-label="Project files">
              {splitProject(selected.fullOutput || "").map((f) => (
                <span key={f.path} className="file-chip">{f.path}</span>
              ))}
            </div>
            <pre className="app-code-view mono">
              <code>
                {splitProject(selected.fullOutput || "")
                  .map((f) => `/* ===== ${f.path} ===== */\n${f.content}`)
                  .join("\n\n")}
              </code>
            </pre>
          </>
        ) : (
          <pre className="app-code-view mono">
            <code>{selected.fullOutput || ""}</code>
          </pre>
        )
      ) : null}

      {rubricChecks && rubricChecks.length > 0 && candidates.length >= 2 ? (
        <div className="rubric-diff-box">
          <div className="rubric-diff-head">
            <strong>DynamicRubric Binary Verification</strong>
            <div className="preset-row">
              {judgeConsensus ? (
                <span className="elo-pill mono">{judgeConsensus}</span>
              ) : null}
              {onGepaRepair && winner?.fullOutput ? (
                <button
                  type="button"
                  className="btn btn-secondary app-crown-btn"
                  disabled={running}
                  onClick={() => {
                    const winnerIsA = winner.agentId === candidates[0].agentId;
                    const failed = rubricChecks
                      .filter((c) => !(winnerIsA ? c.passA : c.passB))
                      .map((c) => c.criterion);
                    const t = telemetryMap[winner.agentId];
                    const runtimeIssues = [
                      ...(t?.errors || []).map((e) => `JS runtime error: ${e}`),
                      ...(t?.overflowX ? ["Horizontal viewport overflow"] : []),
                      ...(winner.audit?.slopFlags || []).map(
                        (f) => `Audit flag: ${f}`
                      ),
                    ];
                    const diag =
                      [...failed, ...runtimeIssues].join("; ") ||
                      "Tighten visual craft, interactivity, and responsiveness across all checks.";
                    onGepaRepair(diag, winner.fullOutput || "");
                  }}
                >
                  GEPA Repair → Gen {winnerGeneration + 1}
                </button>
              ) : null}
            </div>
          </div>
          <div className="rubric-diff-list mono">
            {rubricChecks.map((item, idx) => (
              <div key={idx} className="rubric-diff-row">
                <span className="rubric-criterion">{item.criterion}</span>
                <span className={item.passA ? "rubric-pass" : "rubric-fail"}>
                  {candidates[0].agentName}: {item.passA ? "PASS" : "FAIL"}
                </span>
                <span className={item.passB ? "rubric-pass" : "rubric-fail"}>
                  {candidates[1].agentName}: {item.passB ? "PASS" : "FAIL"}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <form className="app-evolve-bar" onSubmit={handleEvolveSubmit}>
        <div className="app-evolve-copy">
          <strong className="app-evolve-label">
            Evolve {winner?.agentName} → Gen {winnerGeneration + 1}
          </strong>
          <span className="section-note">
            Two new mutated builders will inherit this winning app&apos;s code +
            DNA and compete to implement your upgrade.
          </span>
        </div>
        <div className="app-evolve-controls">
          <input
            type="text"
            className="field-input"
            placeholder="e.g. Add dark mode toggle, keyboard shortcuts, and export to CSV…"
            value={upgradePrompt}
            onChange={(e) => setUpgradePrompt(e.target.value)}
            disabled={running}
          />
          <button
            type="submit"
            className="btn btn-primary"
            disabled={running || !upgradePrompt.trim()}
          >
            {running ? "Evolving…" : `Breed Gen ${winnerGeneration + 1}`}
          </button>
        </div>
      </form>
    </div>
  );
}

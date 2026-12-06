import { useState } from "react";

export interface AppArenaCandidate {
  agentId: number;
  agentName: string;
  role: string;
  operator?: string;
  score: number;
  verdict: "winner" | "pruned";
  critique: string;
  fullOutput?: string;
}

interface AppPreviewArenaProps {
  missionId: number;
  candidates: AppArenaCandidate[];
  winningAgentId: number;
  selectedAgentId: number;
  winnerGeneration: number;
  running: boolean;
  onSelectAgent: (agentId: number) => void;
  onOverrideWinner: (agentId: number) => void;
  onDownloadHtml: (html: string, filename: string) => void;
  onCopyCode: (html: string) => void;
  onEvolveWinner: (upgradePrompt: string, winningHtml: string) => void;
}

function openHtmlInNewTab(html: string) {
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank", "noopener,noreferrer");
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function AppPreviewArena({
  missionId,
  candidates,
  winningAgentId,
  selectedAgentId,
  winnerGeneration,
  running,
  onSelectAgent,
  onOverrideWinner,
  onDownloadHtml,
  onCopyCode,
  onEvolveWinner,
}: AppPreviewArenaProps) {
  const [viewMode, setViewMode] = useState<"split" | "focus" | "code">("split");
  const [upgradePrompt, setUpgradePrompt] = useState("");
  const [copiedCode, setCopiedCode] = useState(false);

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

  return (
    <div className="app-arena">
      <div className="app-arena-toolbar">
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
            Inspect HTML/JS
          </button>
        </div>

        {selected?.fullOutput ? (
          <div className="preset-row">
            <button
              type="button"
              className="preset-btn"
              onClick={() => openHtmlInNewTab(selected.fullOutput || "")}
            >
              Open Fullscreen ↗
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
                className={
                  isWinner
                    ? "app-pane app-pane--winner"
                    : "app-pane"
                }
              >
                <div className="app-pane-head">
                  <div>
                    <strong className="app-pane-title">{cand.agentName}</strong>
                    <span className="app-pane-meta mono">
                      {" "}
                      · {cand.score}/100 ({isWinner ? "winner" : "pruned"})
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
                      New tab ↗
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
                <div className="app-iframe-shell">
                  <iframe
                    title={`Live preview — ${cand.agentName}`}
                    className="app-iframe"
                    sandbox="allow-scripts allow-downloads allow-modals allow-forms"
                    srcDoc={html}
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
          <div className="app-iframe-shell app-iframe-shell--tall">
            <iframe
              title={`Full preview — ${selected.agentName}`}
              className="app-iframe"
              sandbox="allow-scripts allow-downloads allow-modals allow-forms"
              srcDoc={selected.fullOutput || ""}
            />
          </div>
        </div>
      ) : null}

      {viewMode === "code" && selected ? (
        <pre className="app-code-view mono">
          <code>{selected.fullOutput || ""}</code>
        </pre>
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
            {running
              ? "Evolving…"
              : `Breed Gen ${winnerGeneration + 1}`}
          </button>
        </div>
      </form>
    </div>
  );
}

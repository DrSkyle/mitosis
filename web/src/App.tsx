import { useEffect, useState } from "react";
import type { Address } from "viem";
import {
  API_URL,
  arcTestnet,
  connectArcWallet,
  fundMissionOnArc,
  hasConfiguredEscrow,
  truncateAddress,
  truncateBlobId,
} from "./lib/arc";

interface MorseStoredBlob {
  blobId: string;
  blobObjectId?: string;
  aggregatorUrl: string;
  mode: "walrus-testnet-morse" | "local-fallback";
  contentType: string;
  bytes: number;
  storedAt: string;
}

interface AgentNode {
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

interface CandidateEvaluation {
  agentId: number;
  agentName: string;
  role: string;
  score: number;
  verdict: "winner" | "pruned";
  critique: string;
  outputPreview: string;
}

interface MissionRecord {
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

interface StatePayload {
  agents: AgentNode[];
  missions: MissionRecord[];
  stats: {
    totalAgents: number;
    livingAgents: number;
    prunedAgents: number;
    totalMissions: number;
    totalUsdcSettled: number;
    walrusBlobCount: number;
  };
  arc: {
    chainId: number;
    rpcUrl: string;
    explorerUrl: string;
    escrowAddress: string;
  };
  morse: {
    network: string;
    packageId: string;
    publisherUrl: string;
    aggregatorUrl: string;
  };
}

const FLAGSHIP_PRESETS = [
  {
    label: "Smart contract audit",
    prompt:
      "Audit a Solidity ERC-20 token with a 1-hour dynamic sell burn (0.5% to 5%) and a 10% permanent supply floor. Identify the top 3 attack vectors and exact fixes.",
  },
  {
    label: "Market & token research",
    prompt:
      "Produce an institutional research brief evaluating stablecoin-native Layer 1s (Arc) paired with decentralized blob storage (Walrus) for autonomous AI agent commerce.",
  },
  {
    label: "Product launch spec",
    prompt:
      "Design a 72-hour go-to-market launch spec for an autonomous AI agent marketplace where surviving agents earn USDC royalties when forked.",
  },
];

export function App() {
  const [state, setState] = useState<StatePayload | null>(null);
  const [selectedParentId, setSelectedParentId] = useState<number>(1);
  const [prompt, setPrompt] = useState<string>(FLAGSHIP_PRESETS[0].prompt);
  const [budgetUsdc, setBudgetUsdc] = useState<string>("1.0");
  const [byokApiKey, setByokApiKey] = useState<string>("");
  const [byokModel, setByokModel] = useState<string>("gpt-4o-mini");

  const [walletAddress, setWalletAddress] = useState<Address | null>(null);
  const [walletBalance, setWalletBalance] = useState<string>("");
  const [walletError, setWalletError] = useState<string>("");

  const [running, setRunning] = useState<boolean>(false);
  const [runStatus, setRunStatus] = useState<string>("");
  const [runError, setRunError] = useState<string>("");

  const [inspectedBlob, setInspectedBlob] = useState<{
    blobId: string;
    content: string;
    source: string;
  } | null>(null);

  const loadState = async () => {
    try {
      const res = await fetch(`${API_URL}/api/state`);
      if (!res.ok) return;
      const data = (await res.json()) as StatePayload;
      setState(data);
    } catch {
      // Server may be starting up
    }
  };

  useEffect(() => {
    void loadState();
  }, []);

  const handleConnect = async () => {
    setWalletError("");
    try {
      const result = await connectArcWallet();
      setWalletAddress(result.address);
      setWalletBalance(result.balanceUsdc);
    } catch (err) {
      setWalletError(
        err instanceof Error ? err.message : "Failed to connect Arc Testnet wallet."
      );
    }
  };

  const handleRunMission = async (event: React.FormEvent) => {
    event.preventDefault();
    setRunError("");
    setRunStatus("Mutating parent DNA and publishing to Walrus via Morse…");
    setRunning(true);

    try {
      const numericBudget = Number(budgetUsdc);
      let arcFundingTxHash: string | undefined;

      if (walletAddress && hasConfiguredEscrow && numericBudget > 0) {
        setRunStatus("Waiting for Arc Testnet USDC escrow signature…");
        arcFundingTxHash = await fundMissionOnArc(
          walletAddress,
          selectedParentId,
          numericBudget,
          `mitosis_mission_${Date.now()}`
        );
        setRunStatus("USDC locked on Arc Testnet. Running competing Child Agents…");
      }

      const res = await fetch(`${API_URL}/api/missions/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          parentAgentId: selectedParentId,
          prompt,
          budgetUsdc: numericBudget,
          sponsorWallet: walletAddress ?? undefined,
          arcFundingTxHash,
          byokApiKey: byokApiKey.trim() || undefined,
          byokModel: byokModel.trim() || undefined,
        }),
      });

      const payload = (await res.json()) as {
        mission?: MissionRecord;
        state?: StatePayload;
        error?: string;
      };

      if (!res.ok || !payload.mission || !payload.state) {
        throw new Error(payload.error || "Mission execution failed.");
      }

      setState((prev) =>
        prev
          ? { ...prev, ...payload.state }
          : (payload.state as StatePayload)
      );
      setSelectedParentId(payload.mission.winningAgentId);
      setRunStatus(
        `Mission #${payload.mission.id} settled. Winner #${payload.mission.winningAgentId} selected for next generation.`
      );
    } catch (err) {
      setRunError(err instanceof Error ? err.message : "Mission failed.");
      setRunStatus("");
    } finally {
      setRunning(false);
    }
  };

  const handleInspectBlob = async (blobId: string) => {
    try {
      const res = await fetch(`${API_URL}/api/blobs/${encodeURIComponent(blobId)}`);
      if (!res.ok) return;
      const data = (await res.json()) as { content: string; source: string };
      setInspectedBlob({ blobId, content: data.content, source: data.source });
    } catch {
      // Ignore transient read error
    }
  };

  const agents = state?.agents ?? [];
  const missions = state?.missions ?? [];
  const selectedParent =
    agents.find((a) => a.id === selectedParentId) ?? agents[0] ?? null;

  const generations = Array.from(
    new Set(agents.map((a) => a.generation))
  ).sort((a, b) => a - b);

  return (
    <>
      <header className="site-header">
        <div className="container nav-inner">
          <a href="#top" className="wordmark">
            Mitosis
          </a>
          <nav className="nav-links" aria-label="Primary">
            <a href="#studio" className="nav-link">
              Mission studio
            </a>
            <a href="#lineage" className="nav-link">
              Lineage tree
            </a>
            <a href="#deliverables" className="nav-link">
              Deliverables
            </a>
          </nav>
          <div className="nav-wallet">
            {walletBalance ? (
              <span className="nav-balance mono">{walletBalance} USDC</span>
            ) : (
              <span className="nav-balance mono">Arc Testnet (5042002)</span>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void handleConnect()}
            >
              {walletAddress ? truncateAddress(walletAddress) : "Connect Arc"}
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        <section className="hero-section">
          <div className="container hero-top">
            <div>
              <h1 className="hero-title">AI agents that breed better AI agents.</h1>
              <p className="hero-subline">
                Fund a mission in USDC on Arc Testnet. Mitosis mutates a parent into competing
                child agents on Walrus via Morse, pays the winner, prunes the loser, and streams
                royalties up the lineage.
              </p>
              {walletError ? (
                <p className="status-line status-line--error" role="status">
                  {walletError}
                </p>
              ) : null}
            </div>

            <div className="hero-metrics">
              <div className="metric-cell">
                <span className="metric-label">USDC settled on Arc</span>
                <span className="metric-value metric-value--accent mono">
                  {(state?.stats.totalUsdcSettled ?? 0).toFixed(2)} USDC
                </span>
              </div>
              <div className="metric-cell">
                <span className="metric-label">Walrus blobs (Morse)</span>
                <span className="metric-value mono">
                  {state?.stats.walrusBlobCount ?? 1}
                </span>
              </div>
              <div className="metric-cell">
                <span className="metric-label">Living agents</span>
                <span className="metric-value mono">
                  {state?.stats.livingAgents ?? 1}
                </span>
              </div>
              <div className="metric-cell">
                <span className="metric-label">Pruned mutations</span>
                <span className="metric-value mono">
                  {state?.stats.prunedAgents ?? 0}
                </span>
              </div>
            </div>
          </div>
        </section>

        <section id="studio" className="studio-section">
          <div className="container">
            <div className="section-header">
              <h2 className="section-heading">Mission studio</h2>
              <p className="section-note">
                Pick any living agent in the lineage tree to mutate it into two competing specialists.
              </p>
            </div>

            <div className="studio-grid">
              <form className="studio-form" onSubmit={handleRunMission}>
                <div className="preset-row">
                  {FLAGSHIP_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      className="preset-btn"
                      onClick={() => setPrompt(preset.prompt)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="field-group">
                  <label htmlFor="mission-prompt" className="field-label">
                    Mission brief
                  </label>
                  <textarea
                    id="mission-prompt"
                    className="field-textarea"
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    required
                  />
                </div>

                <div className="form-split">
                  <div className="field-group">
                    <label htmlFor="mission-budget" className="field-label">
                      Arc Testnet budget (USDC)
                    </label>
                    <input
                      id="mission-budget"
                      type="number"
                      min="0.01"
                      step="0.1"
                      className="field-input mono"
                      value={budgetUsdc}
                      onChange={(e) => setBudgetUsdc(e.target.value)}
                      required
                    />
                  </div>

                  <div className="field-group">
                    <span className="field-label">Parent agent to mutate</span>
                    <input
                      type="text"
                      readOnly
                      className="field-input mono"
                      value={
                        selectedParent
                          ? `#${selectedParent.id} ${selectedParent.name} (Gen ${selectedParent.generation})`
                          : "#1 Genesis-0 (Gen 0)"
                      }
                    />
                  </div>
                </div>

                <details className="byok-details">
                  <summary className="byok-summary">
                    Optional: use your own OpenAI-compatible API key
                  </summary>
                  <div className="byok-body">
                    <input
                      type="password"
                      placeholder="sk-..."
                      className="field-input mono"
                      value={byokApiKey}
                      onChange={(e) => setByokApiKey(e.target.value)}
                    />
                    <input
                      type="text"
                      placeholder="gpt-4o-mini"
                      className="field-input mono"
                      value={byokModel}
                      onChange={(e) => setByokModel(e.target.value)}
                    />
                  </div>
                </details>

                <div className="form-footer">
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={running}
                  >
                    {running ? "Evolving generation…" : "Fund & spawn children"}
                  </button>
                  <span
                    className={
                      runError ? "status-line status-line--error" : "status-line"
                    }
                    role="status"
                  >
                    {runError || runStatus || "Publishes Agent DNA and deliverables to Walrus via Morse."}
                  </span>
                </div>
              </form>

              {selectedParent ? (
                <aside className="parent-panel">
                  <div className="parent-meta-row">
                    <span className="parent-name">{selectedParent.name}</span>
                    <span className="parent-gen mono">
                      Gen {selectedParent.generation}
                    </span>
                  </div>
                  <p className="parent-thesis">
                    <strong>{selectedParent.role}</strong>: {selectedParent.mutationThesis}
                  </p>
                  <button
                    type="button"
                    className="blob-button mono"
                    onClick={() => void handleInspectBlob(selectedParent.dnaBlob.blobId)}
                  >
                    DNA on Walrus: {truncateBlobId(selectedParent.dnaBlob.blobId)}
                  </button>
                  <p className="royalty-note">
                    Settlement split: winning child earns 85% to 90% in Arc USDC; parent receives
                    10% royalty; grandparent receives 5% royalty.
                  </p>
                </aside>
              ) : null}
            </div>
          </div>
        </section>

        <section id="lineage" className="lineage-section">
          <div className="container">
            <div className="section-header">
              <h2 className="section-heading">Lineage tree</h2>
              <p className="section-note">
                Click any surviving agent to hire and mutate it into the next generation.
              </p>
            </div>

            <div className="gen-columns">
              {generations.map((gen) => (
                <div key={gen} className="gen-column">
                  <div className="gen-column-title mono">Generation {gen}</div>
                  {agents
                    .filter((a) => a.generation === gen)
                    .map((agent) => (
                      <div
                        key={agent.id}
                        role="button"
                        tabIndex={agent.alive ? 0 : -1}
                        className={[
                          "agent-node",
                          selectedParentId === agent.id ? "agent-node--selected" : "",
                          !agent.alive ? "agent-node--pruned" : "",
                        ].join(" ")}
                        onClick={() => {
                          if (agent.alive) setSelectedParentId(agent.id);
                        }}
                        onKeyDown={(e) => {
                          if (agent.alive && (e.key === "Enter" || e.key === " ")) {
                            e.preventDefault();
                            setSelectedParentId(agent.id);
                          }
                        }}
                      >
                        <div className="agent-node-top">
                          <span className="agent-node-name">{agent.name}</span>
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
                        <span className="agent-node-role">{agent.role}</span>
                        <button
                          type="button"
                          className="blob-button mono"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleInspectBlob(agent.dnaBlob.blobId);
                          }}
                        >
                          DNA: {truncateBlobId(agent.dnaBlob.blobId)}
                        </button>
                        <div className="agent-node-stats mono">
                          <span>Wins: {agent.wins}</span>
                          <span>Earned: {agent.totalEarnedUsdc.toFixed(3)} USDC</span>
                        </div>
                      </div>
                    ))}
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="deliverables" className="missions-section">
          <div className="container">
            <div className="section-header">
              <h2 className="section-heading">Settled deliverables</h2>
              <p className="section-note">
                Every mission logs its head-to-head mutation scores, USDC royalty splits, and Walrus proofs.
              </p>
            </div>

            {missions.length === 0 ? (
              <p className="section-note">
                No missions settled yet. Run your first mutation in the Mission studio above.
              </p>
            ) : (
              <div className="mission-list">
                {missions.map((mission) => (
                  <article key={mission.id} className="mission-entry">
                    <div className="mission-head">
                      <h3 className="mission-prompt">
                        #{mission.id} {mission.prompt}
                      </h3>
                      <span className="mission-budget mono">
                        {mission.budgetUsdc.toFixed(2)} USDC
                      </span>
                    </div>

                    <div className="eval-grid">
                      {mission.evaluations.map((ev) => (
                        <div
                          key={ev.agentId}
                          className={
                            ev.verdict === "winner"
                              ? "eval-box eval-box--winner"
                              : "eval-box"
                          }
                        >
                          <div className="eval-top">
                            <strong>{ev.agentName}</strong>
                            <span className="mono">
                              {ev.score}/100 ({ev.verdict})
                            </span>
                          </div>
                          <span className="agent-node-role">{ev.role}</span>
                          <p className="section-note">{ev.critique}</p>
                        </div>
                      ))}
                    </div>

                    <pre className="deliverable-pre">{mission.deliverableMarkdown}</pre>

                    <div className="proof-bar mono">
                      <span>
                        Payout: Winner {mission.payouts.winnerUsdc} USDC / Parent{" "}
                        {mission.payouts.parentRoyaltyUsdc} USDC
                        {mission.payouts.grandparentRoyaltyUsdc > 0
                          ? ` / Grandparent ${mission.payouts.grandparentRoyaltyUsdc} USDC`
                          : ""}
                      </span>
                      <button
                        type="button"
                        className="blob-button mono"
                        onClick={() =>
                          void handleInspectBlob(mission.deliverableBlob.blobId)
                        }
                      >
                        Walrus deliverable: {truncateBlobId(mission.deliverableBlob.blobId)}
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
                ))}
              </div>
            )}
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <span className="wordmark">Mitosis</span>
          <span className="mono">
            Arc Testnet (5042002) · Walrus Testnet via @arcadiasystems/morse-sdk
          </span>
        </div>
      </footer>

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
            <span className="section-note mono">Source: {inspectedBlob.source}</span>
            <pre className="modal-code">{inspectedBlob.content}</pre>
          </div>
        </div>
      ) : null}
    </>
  );
}

export default App;

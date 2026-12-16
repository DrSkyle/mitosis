import { useEffect, useState } from "react";
import type { PreviewKind } from "./PreviewArt";

export interface OverlayEval {
  agentId: number;
  agentName: string;
  role: string;
  score: number;
  finishedMs?: number;
  buildStatus?: "finished" | "failed";
  fullOutput?: string;
}

export interface OverlayMission {
  winningAgentId: number;
  modelEngine?: string;
  firstFinisherAgentId?: number;
  evaluations: OverlayEval[];
}

export interface LaneProgress {
  stage: string;
  pct: number;
  round?: number;
  doneMs?: number;
}
export interface OverlayLive {
  a: LaneProgress | null;
  b: LaneProgress | null;
  model?: string;
}

function stageText(p: LaneProgress | null): string {
  if (!p) return "Starting…";
  if (p.stage === "planning") return "Planning the app";
  if (p.stage === "writing") return "Writing the app";
  if (p.stage === "fixing") return `Checking and fixing${p.round ? ` · round ${p.round}` : ""}`;
  if (p.stage === "done") return "Finished";
  if (p.stage === "failed") return "Stopped";
  return p.stage;
}

export type PredictionOutcome = "won" | "lost" | "void" | null;

interface DuelOverlayProps {
  view: "full" | "min";
  running: boolean;
  activeStep: number;
  startedAt: number;
  prompt: string;
  error: string;
  kind: PreviewKind;
  mission: OverlayMission | null;
  points: number;
  pick: "a" | "b" | null;
  outcome: PredictionOutcome;
  live: OverlayLive;
  onPick: (side: "a" | "b") => void;
  onMinimize: () => void;
  onOpen: () => void;
  onClose: () => void;
  onRetry: () => void;
  onViewResult: () => void;
}

const STAKE = 10;
export const PREDICTION_STAKE = STAKE;

function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function DuelOverlay(props: DuelOverlayProps) {
  const {
    view, running, startedAt, prompt, error, mission,
    points, pick, outcome, live,
  } = props;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [running]);

  const done = !running && mission !== null;
  const failed = !running && !!error && !mission;
  const elapsed = running ? now - startedAt : 0;

  if (view === "min") {
    return (
      <button type="button" className="duel-pill" onClick={props.onOpen}>
        <span className={`duel-dot ${running ? "duel-dot--live" : ""}`} />
        <strong>
          {running ? `Duel running · ${clock(elapsed)}` : failed ? "Duel stopped" : "Duel finished"}
        </strong>
        <span className="duel-pill-open">Open</span>
      </button>
    );
  }

  const evalA = mission?.evaluations[0];
  const evalB = mission?.evaluations[1];
  let firstSide: "a" | "b" | null = null;
  if (mission?.firstFinisherAgentId !== undefined) {
    firstSide =
      mission.firstFinisherAgentId === evalA?.agentId
        ? "a"
        : mission.firstFinisherAgentId === evalB?.agentId
          ? "b"
          : null;
  } else if (evalA?.finishedMs !== undefined && evalB?.finishedMs !== undefined) {
    firstSide = evalA.finishedMs <= evalB.finishedMs ? "a" : "b";
  }
  // While running: who is ahead, and who has finished first so far.
  const doneA = live.a?.doneMs;
  const doneB = live.b?.doneMs;
  const liveFirst: "a" | "b" | null =
    doneA !== undefined && (doneB === undefined || doneA <= doneB)
      ? "a"
      : doneB !== undefined
        ? "b"
        : null;
  const anyFinished = doneA !== undefined || doneB !== undefined;
  const pctA = live.a?.pct ?? 0;
  const pctB = live.b?.pct ?? 0;
  const ahead: "a" | "b" | null =
    running && !anyFinished && Math.abs(pctA - pctB) >= 4 ? (pctA > pctB ? "a" : "b") : null;
  const winnerSide: "a" | "b" | null = mission
    ? mission.winningAgentId === evalA?.agentId
      ? "a"
      : mission.winningAgentId === evalB?.agentId
        ? "b"
        : null
    : null;

  const lane = (side: "a" | "b") => {
    const ev = side === "a" ? evalA : evalB;
    const p = side === "a" ? live.a : live.b;
    const pct = done ? 100 : Math.min(100, Math.max(0, p?.pct ?? 0));
    const hasLive = p !== null;
    return (
      <div className={`lane lane--${side} ${done && winnerSide === side ? "lane--win" : ""}`}>
        <div className="lane-head">
          <span className="lane-tag">Builder {side.toUpperCase()}</span>
          <strong className="lane-name">{ev?.agentName ?? (side === "a" ? "Builder A" : "Builder B")}</strong>
        </div>
        <div className={`lane-screen ${running && !done ? "lane-screen--live" : ""}`}>
          {done && ev?.fullOutput && ev.buildStatus !== "failed" ? (
            <iframe title={`Builder ${side.toUpperCase()} result`} sandbox="allow-scripts" srcDoc={ev.fullOutput} tabIndex={-1} />
          ) : done ? (
            <span className="lane-empty">Nothing was built</span>
          ) : (
            <div className="lane-skeleton" aria-hidden="true">
              <i /><i /><i /><i />
            </div>
          )}
          {running && !done ? <span className="lane-scan" /> : null}
        </div>
        <div className="lane-bar" aria-hidden="true">
          <i style={{ width: `${hasLive || done ? pct : 0}%` }} />
        </div>
        <div className="lane-foot">
          {done && ev ? (
            <>
              <span className="lane-score">{ev.score}</span>
              <span className="lane-badges">
                {firstSide === side && ev.buildStatus !== "failed" ? <span className="badge badge--fast">Finished first</span> : null}
                {winnerSide === side ? <span className="badge badge--win">Best build</span> : null}
                {ev.buildStatus === "failed" ? <span className="lane-time">Didn't finish, other build kept</span> : null}
                {ev.finishedMs !== undefined ? <span className="lane-time">{clock(ev.finishedMs)}</span> : null}
              </span>
            </>
          ) : (
            <>
              <span className="lane-building">{running ? stageText(p) : failed ? "Stopped" : "Waiting"}</span>
              <span className="lane-badges">
                {running && liveFirst === side ? <span className="badge badge--fast">Finished first</span> : null}
                {ahead === side ? <span className="badge badge--ahead">Ahead</span> : null}
                {hasLive ? <span className="lane-time">{Math.round(pct)}%</span> : null}
              </span>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="duel-overlay" role="dialog" aria-modal="true" aria-label="Live duel">
      <div className="duel-overlay-bar">
        <div className="duel-overlay-title">
          <span className={`duel-dot ${running ? "duel-dot--live" : ""}`} />
          <strong>{running ? "Duel live" : failed ? "Duel stopped" : "Duel finished"}</strong>
          <span className="mono">{running ? clock(elapsed) : null}</span>
        </div>
        <div className="duel-overlay-actions">
          {running ? (
            <button type="button" className="btn btn-secondary" onClick={props.onMinimize}>
              Minimize
            </button>
          ) : (
            <button type="button" className="btn btn-secondary" onClick={props.onClose}>
              Close
            </button>
          )}
        </div>
      </div>

      <div className="duel-overlay-body">
        <p className="duel-brief">“{prompt.length > 160 ? `${prompt.slice(0, 160)}…` : prompt}”</p>
        <p className="duel-same">
          {mission?.modelEngine || live.model
            ? `Model: ${mission?.modelEngine || live.model}. Both builders use the same model, only their prompts differ.`
            : "Both builders use the same model. Only their prompts differ."}
        </p>

        {failed ? (
          <div className="duel-error" role="alert">
            <strong>The duel did not finish</strong>
            <p>{error}</p>
            <div className="preset-row">
              <button type="button" className="btn btn-primary" onClick={props.onRetry}>Try again</button>
              <button type="button" className="btn btn-secondary" onClick={props.onClose}>Close</button>
            </div>
          </div>
        ) : null}
        {running && elapsed > 150_000 ? (
          <p className="duel-slow" role="status">
            This is taking longer than usual. The model may be slow right now. You can keep waiting, or close this and try again.
          </p>
        ) : null}

        <div className="lanes">
          {lane("a")}
          <span className="lanes-vs">vs</span>
          {lane("b")}
        </div>

        <div className="predict">
          <div className="predict-head">
            <strong>Who finishes first?</strong>
            <span className="metric-label">
              Free play-points, no money · {points} pts
            </span>
          </div>
          {outcome ? (
            <p className="predict-result">
              {outcome === "won"
                ? `You called it. +${STAKE} points.`
                : outcome === "lost"
                  ? `Not this time. −${STAKE} points.`
                  : "No finish times for this duel, so your points are returned."}
              <span className="metric-label"> Finishing first is separate from winning.</span>
            </p>
          ) : (
            <div className="preset-row">
              {(["a", "b"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  disabled={!running || pick !== null || anyFinished}
                  className={pick === s ? "preset-btn preset-btn--active" : "preset-btn"}
                  onClick={() => props.onPick(s)}
                >
                  Builder {s.toUpperCase()} · {STAKE} pts
                </button>
              ))}
              {pick && running ? <span className="metric-label">Locked in: Builder {pick.toUpperCase()}</span> : null}
              {pick && !running ? <span className="metric-label">No result for this duel, so your points are returned.</span> : null}
              {running && !pick && !anyFinished ? <span className="metric-label">Picks close when the first builder finishes.</span> : null}
              {!running && !pick && !failed ? <span className="metric-label">Picks are made while a duel is running.</span> : null}
            </div>
          )}
        </div>

        {done ? (
          <div className="duel-overlay-cta">
            <button type="button" className="btn btn-primary btn-lg" onClick={props.onViewResult}>
              See both apps
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

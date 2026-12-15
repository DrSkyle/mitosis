import { useEffect, useState } from "react";
import { PreviewArt, type PreviewKind } from "./PreviewArt";
import { STAGE_LABELS } from "./DuelStage";

export interface OverlayEval {
  agentId: number;
  agentName: string;
  role: string;
  score: number;
  finishedMs?: number;
}

export interface OverlayMission {
  winningAgentId: number;
  modelEngine?: string;
  evaluations: OverlayEval[];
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
  onPick: (side: "a" | "b") => void;
  onMinimize: () => void;
  onOpen: () => void;
  onClose: () => void;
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
    view, running, activeStep, startedAt, prompt, error, kind, mission,
    points, pick, outcome,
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
  const timed =
    evalA?.finishedMs !== undefined && evalB?.finishedMs !== undefined;
  const firstSide: "a" | "b" | null = timed
    ? (evalA!.finishedMs as number) <= (evalB!.finishedMs as number)
      ? "a"
      : "b"
    : null;
  const winnerSide: "a" | "b" | null = mission
    ? mission.winningAgentId === evalA?.agentId
      ? "a"
      : mission.winningAgentId === evalB?.agentId
        ? "b"
        : null
    : null;

  const lane = (side: "a" | "b") => {
    const ev = side === "a" ? evalA : evalB;
    return (
      <div className={`lane lane--${side} ${done && winnerSide === side ? "lane--win" : ""}`}>
        <div className="lane-head">
          <span className="lane-tag">Builder {side.toUpperCase()}</span>
          <strong className="lane-name">{ev?.agentName ?? (side === "a" ? "Builder A" : "Builder B")}</strong>
        </div>
        <div className={`lane-screen ${running ? "lane-screen--live" : ""}`}>
          <PreviewArt kind={kind} variant={side} />
          {running ? <span className="lane-scan" /> : null}
        </div>
        <ol className="lane-steps">
          {STAGE_LABELS.map((label, i) => {
            const state = done || activeStep > i ? "done" : activeStep === i ? "active" : "";
            return (
              <li key={label} className={`lane-step ${state ? `lane-step--${state}` : ""}`}>
                <span />
                <em>{label}</em>
              </li>
            );
          })}
        </ol>
        <div className="lane-foot">
          {done && ev ? (
            <>
              <span className="lane-score">{ev.score}</span>
              <span className="lane-badges">
                {firstSide === side ? <span className="badge badge--fast">Finished first</span> : null}
                {winnerSide === side ? <span className="badge badge--win">Best build</span> : null}
                {ev.finishedMs !== undefined ? (
                  <span className="lane-time">{clock(ev.finishedMs)}</span>
                ) : null}
              </span>
            </>
          ) : (
            <span className="lane-building">{running ? "Building…" : "Waiting"}</span>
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
          Both builders use the same model{mission?.modelEngine ? ` (${mission.modelEngine})` : ""}. Only
          their prompts differ.
        </p>

        {failed ? <p className="status-line status-line--error">{error}</p> : null}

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
                  disabled={!running || pick !== null}
                  className={pick === s ? "preset-btn preset-btn--active" : "preset-btn"}
                  onClick={() => props.onPick(s)}
                >
                  Builder {s.toUpperCase()} · {STAKE} pts
                </button>
              ))}
              {pick ? <span className="metric-label">Locked in: Builder {pick.toUpperCase()}</span> : null}
              {!running && !pick ? <span className="metric-label">Pick while the duel is running.</span> : null}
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

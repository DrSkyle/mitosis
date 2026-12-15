export const STAGE_LABELS = ["Lock budget", "Split", "Save DNA", "Duel", "Judge"];
const STAGE_STATUS = [
  "Locking the budget",
  "Splitting into two builders",
  "Saving both builders",
  "Both builders are building",
  "Judge is scoring",
];

interface DuelStageProps {
  nameA: string;
  nameB: string;
  subA?: string;
  subB?: string;
  /** -1 idle, 0-4 running stage, 5 finished */
  activeStep: number;
  scoreA?: number;
  scoreB?: number;
  winner?: "a" | "b" | null;
  idleNote?: string;
  className?: string;
}

/** The scoreboard: two corners, a VS badge, and a stage tracker. */
export function DuelStage({
  nameA,
  nameB,
  subA,
  subB,
  activeStep,
  scoreA,
  scoreB,
  winner = null,
  idleNote = "Waiting for a challenge",
  className,
}: DuelStageProps) {
  const done = activeStep >= 5;
  const live = activeStep >= 0 && !done;
  const pct = done ? 100 : live ? Math.max(8, ((activeStep + 1) / 5) * 100) : 0;
  const status = done
    ? "Winner crowned"
    : live
      ? STAGE_STATUS[Math.min(activeStep, 4)]
      : idleNote;

  const corner = (side: "a" | "b") => {
    const isA = side === "a";
    const score = isA ? scoreA : scoreB;
    const state = done && winner ? (winner === side ? "win" : "lose") : "";
    return (
      <div className={`corner corner--${side} ${state ? `corner--${state}` : ""}`}>
        <span className="corner-tag mono">
          Builder {isA ? "A" : "B"}
          {state === "win" ? " · Winner" : ""}
        </span>
        <strong className="corner-name">{isA ? nameA : nameB}</strong>
        <span className="corner-sub">{isA ? subA : subB}</span>
        {done && score !== undefined ? (
          <span className="corner-score">{score}</span>
        ) : (
          <span className="corner-score corner-score--empty">–</span>
        )}
        <div className={`corner-bar ${live ? "corner-bar--live" : ""}`}>
          <i style={{ width: `${pct}%` }} />
        </div>
      </div>
    );
  };

  return (
    <div className={`duel-stage ${className ?? ""}`}>
      <div className="duel-status" role="status" aria-live="polite">
        <span className={`duel-dot ${live ? "duel-dot--live" : ""}`} />
        <span className="mono">{live ? "Live" : done ? "Final" : "Ready"}</span>
        <span className="duel-status-text">{status}</span>
      </div>
      <div className="duel-corners">
        {corner("a")}
        <div className="duel-vs" aria-hidden="true">
          VS
        </div>
        {corner("b")}
      </div>
      <ol className="stage-track">
        {STAGE_LABELS.map((label, i) => {
          const cls =
            activeStep > i
              ? "stage-step stage-step--done"
              : activeStep === i
                ? "stage-step stage-step--active"
                : "stage-step";
          return (
            <li key={label} className={cls}>
              <span className="stage-pip" />
              <span className="stage-label mono">{label}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

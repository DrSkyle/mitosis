/**
 * Illustrated app previews. They show what each kind of app does (columns you
 * can drag, a timer you can start, a quiz you can answer) so the gallery has
 * something real to look at. Pure SVG, colours come from CSS variables.
 */
export type PreviewKind =
  | "board"
  | "chart"
  | "timer"
  | "quiz"
  | "planner"
  | "game"
  | "habits"
  | "typing";

export const PREVIEW_KINDS: PreviewKind[] = [
  "timer",
  "chart",
  "board",
  "quiz",
  "planner",
  "game",
  "habits",
  "typing",
];

const INK = "#222220";
const SOFT = "#e8e5dd";

interface PreviewArtProps {
  kind: PreviewKind;
  variant?: "a" | "b";
  className?: string;
  style?: React.CSSProperties;
}

export function PreviewArt({ kind, variant = "a", className, style }: PreviewArtProps) {
  const c1 = variant === "a" ? "var(--color-a)" : "var(--color-b)";
  const c2 = variant === "a" ? "#9bb39a" : "#e0b595";
  return (
    <svg
      className={`preview-art ${className ?? ""}`}
      style={style}
      viewBox="0 0 320 210"
      role="img"
      aria-hidden="true"
      preserveAspectRatio="xMidYMid slice"
    >
      <rect width="320" height="210" fill="#fff" />
      <rect width="320" height="22" fill={INK} opacity="0.04" />
      <circle cx="12" cy="11" r="3" fill={INK} opacity="0.18" />
      <circle cx="23" cy="11" r="3" fill={INK} opacity="0.18" />
      <circle cx="34" cy="11" r="3" fill={INK} opacity="0.18" />
      {kind === "board" ? <Board c1={c1} c2={c2} /> : null}
      {kind === "chart" ? <Chart c1={c1} c2={c2} /> : null}
      {kind === "timer" ? <Timer c1={c1} c2={c2} /> : null}
      {kind === "quiz" ? <Quiz c1={c1} c2={c2} /> : null}
      {kind === "planner" ? <Planner c1={c1} c2={c2} variant={variant} /> : null}
      {kind === "game" ? <Game c1={c1} c2={c2} /> : null}
      {kind === "habits" ? <Habits c1={c1} c2={c2} /> : null}
      {kind === "typing" ? <Typing c1={c1} c2={c2} /> : null}
    </svg>
  );
}

interface P {
  c1: string;
  c2: string;
}

function Board({ c1, c2 }: P) {
  const cols = [
    { x: 14, label: 50, cards: [0, 1, 2] },
    { x: 116, label: 70, cards: [0, 1] },
    { x: 218, label: 40, cards: [0] },
  ];
  return (
    <g>
      <rect x="14" y="32" width="90" height="9" rx="4" fill={INK} />
      <rect x="240" y="32" width="66" height="9" rx="4" fill={SOFT} />
      {cols.map((col, ci) => (
        <g key={ci}>
          <rect x={col.x} y="52" width="88" height="148" rx="8" fill="#f6f4ee" />
          <rect x={col.x + 8} y="60" width={col.label} height="7" rx="3" fill={INK} opacity="0.7" />
          {col.cards.map((i) => (
            <g key={i}>
              <rect x={col.x + 8} y={76 + i * 40} width="72" height="34" rx="6" fill="#fff" stroke="#e0dcd0" />
              <rect x={col.x + 14} y={83 + i * 40} width="46" height="5" rx="2" fill={SOFT} />
              <rect x={col.x + 14} y={94 + i * 40} width="22" height="8" rx="4" fill={i % 2 ? c2 : c1} />
            </g>
          ))}
        </g>
      ))}
      <g transform="rotate(5 160 120)">
        <rect x="124" y="116" width="72" height="34" rx="6" fill="#fff" stroke={c1} strokeWidth="2" />
        <rect x="130" y="124" width="44" height="5" rx="2" fill={SOFT} />
        <rect x="130" y="135" width="22" height="8" rx="4" fill={c1} />
      </g>
    </g>
  );
}

function Chart({ c1, c2 }: P) {
  return (
    <g>
      <rect x="14" y="32" width="70" height="9" rx="4" fill={INK} />
      {[0, 1, 2].map((i) => (
        <g key={i}>
          <rect x="14" y={62 + i * 38} width="86" height="5" rx="2.5" fill={SOFT} />
          <rect x="14" y={62 + i * 38} width={30 + i * 22} height="5" rx="2.5" fill={c1} />
          <circle cx={14 + 30 + i * 22} cy={64.5 + i * 38} r="7" fill="#fff" stroke={c1} strokeWidth="2.5" />
          <rect x="14" y={48 + i * 38} width="40" height="5" rx="2" fill={INK} opacity="0.35" />
        </g>
      ))}
      <rect x="116" y="50" width="190" height="150" rx="8" fill="#f6f4ee" />
      <path d="M128 176 L160 150 L192 158 L226 118 L262 96 L296 72 L296 188 L128 188 Z" fill={c2} opacity="0.45" />
      <path d="M128 176 L160 150 L192 158 L226 118 L262 96 L296 72" fill="none" stroke={c1} strokeWidth="3" strokeLinejoin="round" />
      <circle cx="296" cy="72" r="5" fill={c1} />
      <text x="128" y="72" fontSize="15" fontWeight="600" fill={INK}>14 mo</text>
      <rect x="128" y="78" width="46" height="4" rx="2" fill={INK} opacity="0.25" />
      <rect x="236" y="60" width="62" height="14" rx="7" fill="#fff" stroke="#e0dcd0" />
      <rect x="244" y="65" width="30" height="4" rx="2" fill={INK} opacity="0.35" />
    </g>
  );
}

function Timer({ c1, c2 }: P) {
  const r = 52;
  const circ = 2 * Math.PI * r;
  return (
    <g>
      <circle cx="92" cy="118" r={r} fill="none" stroke={SOFT} strokeWidth="11" />
      <circle
        cx="92" cy="118" r={r} fill="none" stroke={c1} strokeWidth="11" strokeLinecap="round"
        strokeDasharray={`${circ * 0.68} ${circ}`} transform="rotate(-90 92 118)"
      />
      <text x="92" y="124" textAnchor="middle" fontSize="22" fontWeight="600" fill={INK}>17:42</text>
      <rect x="54" y="184" width="76" height="16" rx="8" fill={INK} />
      <rect x="72" y="190" width="40" height="4" rx="2" fill="#fff" opacity="0.8" />
      <rect x="172" y="36" width="70" height="9" rx="4" fill={INK} />
      {[0, 1, 2, 3].map((i) => (
        <g key={i}>
          <rect x="172" y={58 + i * 32} width="136" height="26" rx="7" fill="#f6f4ee" />
          <rect x="180" y={65 + i * 32} width="12" height="12" rx="3" fill={i < 2 ? c1 : "#fff"} stroke={i < 2 ? c1 : "#cfc9ba"} />
          {i < 2 ? <path d={`M183 ${71 + i * 32} l3 3 l5 -6`} stroke="#fff" strokeWidth="1.8" fill="none" /> : null}
          <rect x="200" y={69 + i * 32} width={72 - i * 10} height="5" rx="2" fill={INK} opacity={i < 2 ? 0.25 : 0.6} />
        </g>
      ))}
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <circle key={i} cx={178 + i * 14} cy="196" r="4" fill={i < 4 ? c2 : SOFT} />
      ))}
    </g>
  );
}

function Quiz({ c1, c2 }: P) {
  return (
    <g>
      <rect x="14" y="34" width="292" height="6" rx="3" fill={SOFT} />
      <rect x="14" y="34" width="170" height="6" rx="3" fill={c1} />
      <rect x="14" y="54" width="200" height="10" rx="4" fill={INK} />
      <rect x="14" y="72" width="140" height="7" rx="3" fill={INK} opacity="0.3" />
      {[0, 1, 2, 3].map((i) => (
        <g key={i}>
          <rect x="14" y={92 + i * 26} width="292" height="21" rx="8" fill={i === 1 ? c2 : "#f6f4ee"} opacity={i === 1 ? 0.55 : 1} stroke={i === 1 ? c1 : "#e0dcd0"} strokeWidth={i === 1 ? 2 : 1} />
          <circle cx="28" cy={102.5 + i * 26} r="5" fill={i === 1 ? c1 : "#fff"} stroke={i === 1 ? c1 : "#cfc9ba"} />
          <rect x="42" y={100 + i * 26} width={110 + ((i * 37) % 70)} height="5" rx="2" fill={INK} opacity="0.45" />
        </g>
      ))}
      <rect x="244" y="188" width="62" height="16" rx="8" fill={INK} />
    </g>
  );
}

function Planner({ c1, c2, variant }: P & { variant: "a" | "b" }) {
  return (
    <g>
      <rect x="14" y="32" width="84" height="9" rx="4" fill={INK} />
      {[0, 1, 2].map((i) => (
        <g key={i}>
          <rect x="14" y={52 + i * 36} width="42" height="5" rx="2" fill={INK} opacity="0.35" />
          <rect x="14" y={62 + i * 36} width="118" height="20" rx="7" fill="#f6f4ee" stroke="#e0dcd0" />
          <rect x="22" y={69 + i * 36} width={40 + i * 14} height="6" rx="3" fill={INK} opacity="0.55" />
        </g>
      ))}
      <rect x="14" y="166" width="118" height="26" rx="13" fill={c1} />
      <rect x="148" y="48" width="158" height="146" rx="10" fill="#f6f4ee" />
      <text x="160" y="80" fontSize="11" fill={INK} opacity="0.5">Each pays</text>
      <text x="160" y="108" fontSize="26" fontWeight="600" fill={INK}>$842</text>
      {variant === "a" ? (
        <g>
          {[0, 1, 2, 3].map((i) => (
            <g key={i}>
              <rect x="160" y={124 + i * 16} width="130" height="9" rx="4.5" fill="#fff" />
              <rect x="160" y={124 + i * 16} width={118 - i * 20} height="9" rx="4.5" fill={i % 2 ? c2 : c1} />
            </g>
          ))}
        </g>
      ) : (
        <g>
          <circle cx="228" cy="152" r="30" fill="none" stroke={c2} strokeWidth="14" />
          <circle cx="228" cy="152" r="30" fill="none" stroke={c1} strokeWidth="14" strokeDasharray="100 190" transform="rotate(-90 228 152)" />
        </g>
      )}
    </g>
  );
}

function Game({ c1, c2 }: P) {
  const rows = [c1, c2, "#3d6f8a", c1];
  return (
    <g>
      <rect y="22" width="320" height="188" fill="#1f1e1b" />
      {rows.map((col, r) =>
        Array.from({ length: 8 }).map((_, i) => (
          <rect
            key={`${r}-${i}`}
            x={12 + i * 37}
            y={36 + r * 18}
            width="33"
            height="13"
            rx="3"
            fill={col}
            opacity={(r === 3 && i % 3 === 0) || (r === 0 && i === 5) ? 0.12 : 1}
          />
        ))
      )}
      <circle cx="176" cy="150" r="6" fill="#fff" />
      <path d="M168 166 L176 150" stroke="#fff" strokeOpacity="0.3" strokeWidth="3" strokeLinecap="round" />
      <rect x="128" y="190" width="70" height="8" rx="4" fill="#f1eee6" />
      <text x="14" y="206" fontSize="10" fill="#f1eee6" opacity="0.7">x3 combo</text>
      <text x="262" y="206" fontSize="10" fill="#f1eee6" opacity="0.7">2480</text>
    </g>
  );
}

function Habits({ c1, c2 }: P) {
  const rows = [
    [1, 1, 1, 1, 0, 1, 1],
    [1, 0, 1, 1, 1, 0, 0],
    [1, 1, 0, 1, 1, 1, 1],
  ];
  return (
    <g>
      <rect x="14" y="32" width="80" height="9" rx="4" fill={INK} />
      {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
        <text key={i} x={118 + i * 26} y="58" fontSize="9" fill={INK} opacity="0.5" textAnchor="middle">
          {d}
        </text>
      ))}
      {rows.map((row, r) => (
        <g key={r}>
          <rect x="14" y={66 + r * 34} width="64" height="6" rx="3" fill={INK} opacity="0.6" />
          <rect x="14" y={77 + r * 34} width="30" height="14" rx="7" fill={c2} opacity="0.7" />
          {row.map((on, i) => (
            <circle key={i} cx={118 + i * 26} cy={78 + r * 34} r="9" fill={on ? c1 : "#f1eee6"} stroke={on ? c1 : "#e0dcd0"} />
          ))}
        </g>
      ))}
      <rect x="14" y="172" width="292" height="28" rx="8" fill="#f6f4ee" />
      {[10, 18, 14, 22, 20, 12, 16].map((h, i) => (
        <rect key={i} x={26 + i * 40} y={196 - h} width="18" height={h} rx="3" fill={i % 2 ? c2 : c1} />
      ))}
    </g>
  );
}

function Typing({ c1, c2 }: P) {
  return (
    <g>
      <rect x="14" y="32" width="70" height="9" rx="4" fill={INK} />
      <rect x="236" y="30" width="70" height="14" rx="7" fill={c2} opacity="0.6" />
      <rect x="14" y="54" width="292" height="62" rx="9" fill="#f6f4ee" />
      <text x="26" y="80" fontSize="13" fill={c1} fontWeight="600">the quick brown fox jum</text>
      <text x="26" y="100" fontSize="13" fill={INK} opacity="0.35">ps over the lazy dog and</text>
      <rect x="198" y="84" width="2" height="16" fill={INK} />
      {[["WPM", "64"], ["Accuracy", "97%"], ["Best", "71"]].map(([k, v], i) => (
        <g key={k}>
          <rect x={14 + i * 100} y="126" width="92" height="30" rx="8" fill="#fff" stroke="#e0dcd0" />
          <text x={22 + i * 100} y="138" fontSize="8" fill={INK} opacity="0.5">{k}</text>
          <text x={22 + i * 100} y="151" fontSize="13" fontWeight="600" fill={INK}>{v}</text>
        </g>
      ))}
      <path d="M14 196 L60 186 L106 190 L152 176 L198 180 L244 166 L306 160" fill="none" stroke={c1} strokeWidth="2.5" strokeLinejoin="round" />
      {[[60, 186], [152, 176], [244, 166], [306, 160]].map(([x, y]) => (
        <circle key={x} cx={x} cy={y} r="3.5" fill={c1} />
      ))}
    </g>
  );
}

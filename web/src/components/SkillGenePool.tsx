import { useRef, useState } from "react";

export type SquadClade = "forge" | "atelier" | "oracle" | "sentinel";

export interface SkillGene {
  id: string;
  name: string;
  squad: SquadClade | "all";
  content: string;
  active: boolean;
  runs: number;
  wins: number;
  avgScore: number;
  source: "curated" | "user" | "local-file";
}

export const INITIAL_SKILLS: SkillGene[] = [
  {
    id: "skill-swiss-editorial",
    name: "DESIGN.md · Swiss Editorial Brutalist",
    squad: "atelier",
    content:
      "Three-tier CSS tokens: warm off-white canvas (#f7f6f2), deep ink (#141514), 1px hairline rules, strict 4px spacing grid, single forest/vermilion accent, tabular-nums for all metrics, zero purple gradients, zero shadows or emoji icons.",
    active: true,
    runs: 4,
    wins: 4,
    avgScore: 94,
    source: "curated",
  },
  {
    id: "skill-zero-bug-js",
    name: "Zero-Bug Interactive JS + Real CRUD",
    squad: "forge",
    content:
      "Centralized JS state, working Add/Edit/Delete controls (never hardcoded static Task 1/2/3 lists), keyboard shortcuts, Web Audio or SVG feedback where relevant, defensive error handling, and zero alert()/prompt() popups.",
    active: true,
    runs: 4,
    wins: 3,
    avgScore: 92,
    source: "curated",
  },
  {
    id: "skill-warm-tactile",
    name: "DESIGN.md · Warm Tactile Studio",
    squad: "atelier",
    content:
      "Warm stone/paper surfaces (#faf7f2 / #f0ebe1), deep espresso ink, amber/terracotta accent, subtle tactile button press states, mathematical nested radii (r_inner = r_outer - pad), and generous human breathing room.",
    active: false,
    runs: 3,
    wins: 3,
    avgScore: 91,
    source: "curated",
  },
  {
    id: "skill-dense-terminal",
    name: "DESIGN.md · Dense Terminal Pro",
    squad: "forge",
    content:
      "High-contrast obsidian workspace (#0d1012), hairline slate borders (#232a30), crisp emerald/cyan status indicators, monospace numeric readouts, keyboard-first command bar, and zero glowing neon AI slop.",
    active: false,
    runs: 3,
    wins: 2,
    avgScore: 90,
    source: "curated",
  },
  {
    id: "skill-first-principles",
    name: "First-Principles Rigor",
    squad: "oracle",
    content:
      "Reason from concrete bottlenecks and verifiable constraints. Eliminate vague buzzwords, expose the top failure mode early, and structure output for immediate execution.",
    active: false,
    runs: 2,
    wins: 2,
    avgScore: 90,
    source: "curated",
  },
];

interface SkillGenePoolProps {
  skills: SkillGene[];
  onToggleSkill: (id: string) => void;
  onAddSkill: (skill: Omit<SkillGene, "id" | "runs" | "wins" | "avgScore">) => void;
  onRemoveSkill: (id: string) => void;
  onThompsonSelect?: () => void;
}

function downloadAaifSkillMd(skill: SkillGene) {
  const slug = skill.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  const md = `---\nname: ${slug || "mitosis-skill"}\ndescription: ${skill.content.replace(/\n+/g, " ").slice(0, 180)}\n---\n\n# ${skill.name}\n\n${skill.content}\n`;
  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${slug || "skill"}-SKILL.md`;
  a.click();
  URL.revokeObjectURL(url);
}

export function SkillGenePool({
  skills,
  onToggleSkill,
  onAddSkill,
  onRemoveSkill,
  onThompsonSelect,
}: SkillGenePoolProps) {
  const [openAdd, setOpenAdd] = useState(false);
  const [name, setName] = useState("");
  const [content, setContent] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeCount = skills.filter((s) => s.active).length;

  const sortedSkills = [...skills].sort((a, b) => {
    const rateA = a.runs > 0 ? a.wins / a.runs : 0.5;
    const rateB = b.runs > 0 ? b.wins / b.runs : 0.5;
    if (b.avgScore !== a.avgScore) return b.avgScore - a.avgScore;
    return rateB - rateA;
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !content.trim()) return;
    onAddSkill({
      name: name.trim(),
      squad: "all",
      content: content.trim(),
      active: activeCount < 4,
      source: "user",
    });
    setName("");
    setContent("");
    setOpenAdd(false);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const baseName = file.name.replace(/\.(md|txt|prompt)$/i, "");
      onAddSkill({
        name: baseName || "Uploaded Skill",
        squad: "all",
        content: text.slice(0, 1200).trim(),
        active: activeCount < 4,
        source: "local-file",
      });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  return (
    <details className="byok-details skill-pool-details">
      <summary className="byok-summary">
        Skill Gene Pool · {activeCount} spliced into next mutation ({skills.length} curated)
      </summary>
      <div className="skill-pool-body">
        <div className="skill-pool-actions">
          <span className="section-note">
            Feed skills, design rules, or <code>SKILL.md</code> files. Mitosis tracks
            which skills actually win matches and curates the top performers.
          </span>
          <div className="preset-row">
            {onThompsonSelect ? (
              <button
                type="button"
                className="preset-btn preset-btn--active"
                onClick={onThompsonSelect}
              >
                Thompson Sample Top 2
              </button>
            ) : null}
            <button
              type="button"
              className="preset-btn"
              onClick={() => setOpenAdd((v) => !v)}
            >
              {openAdd ? "Cancel" : "+ Feed skill / prompt"}
            </button>
            <button
              type="button"
              className="preset-btn"
              onClick={() => fileInputRef.current?.click()}
            >
              Upload .md / .txt from PC
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".md,.txt,.prompt,.json"
              style={{ display: "none" }}
              onChange={(e) => void handleFileUpload(e)}
            />
          </div>
        </div>

        {openAdd ? (
          <form className="skill-add-form" onSubmit={handleSubmit}>
            <input
              type="text"
              className="field-input"
              placeholder="Skill name (e.g. Stripe-Grade Minimal UI, Clean Rust Architecture)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
            <textarea
              className="field-textarea"
              style={{ minHeight: "84px" }}
              placeholder="Paste the skill instructions, coding standards, or design taste rules to splice into offspring…"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              required
            />
            <button type="submit" className="btn btn-primary" style={{ width: "fit-content" }}>
              Add to Gene Pool
            </button>
          </form>
        ) : null}

        <div className="skill-list">
          {sortedSkills.map((skill) => {
            const winRate =
              skill.runs > 0 ? Math.round((skill.wins / skill.runs) * 100) : null;
            return (
              <div
                key={skill.id}
                className={
                  skill.active
                    ? "skill-chip skill-chip--active"
                    : "skill-chip"
                }
              >
                <div className="skill-chip-top">
                  <label className="skill-check-label">
                    <input
                      type="checkbox"
                      checked={skill.active}
                      onChange={() => onToggleSkill(skill.id)}
                    />
                    <strong>{skill.name}</strong>
                  </label>
                  <div className="skill-chip-meta mono">
                    {winRate !== null ? (
                      <span>
                        {winRate}% win · avg {skill.avgScore} · β({skill.wins + 1},{Math.max(1, skill.runs - skill.wins + 1)})
                      </span>
                    ) : (
                      <span>New gene · β(1,1)</span>
                    )}
                    <button
                      type="button"
                      className="blob-button mono"
                      onClick={() => downloadAaifSkillMd(skill)}
                    >
                      SKILL.md ↓
                    </button>
                    {skill.source !== "curated" ? (
                      <button
                        type="button"
                        className="blob-button mono"
                        onClick={() => onRemoveSkill(skill.id)}
                      >
                        ×
                      </button>
                    ) : null}
                  </div>
                </div>
                <p className="skill-chip-desc">{skill.content}</p>
              </div>
            );
          })}
        </div>
      </div>
    </details>
  );
}

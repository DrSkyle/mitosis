type CellVariant = "divide" | "single" | "winner" | "pruned";

interface CellMarkProps {
  variant?: CellVariant;
  size?: number;
  label?: string;
  className?: string;
}

/**
 * Small decorative cell illustrations. Pure SVG, no emoji, colours come from
 * the design tokens so they follow the palette.
 */
export function CellMark({
  variant = "divide",
  size = 120,
  label,
  className,
}: CellMarkProps) {
  const decorative = !label;
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 120 120",
    className: `cell-mark cell-mark--${variant}${className ? ` ${className}` : ""}`,
    role: decorative ? undefined : "img",
    "aria-label": label,
    "aria-hidden": decorative ? true : undefined,
  };

  if (variant === "single") {
    return (
      <svg {...common}>
        <circle cx="60" cy="60" r="44" fill="var(--color-cell-a)" stroke="var(--color-cell-ink)" strokeWidth="3" />
        <circle cx="60" cy="58" r="14" fill="var(--color-paper)" stroke="var(--color-cell-ink)" strokeWidth="3" />
        <circle cx="60" cy="58" r="5" fill="var(--color-cell-ink)" />
        <circle cx="86" cy="42" r="4" fill="var(--color-cell-ink)" />
        <circle cx="38" cy="82" r="3" fill="var(--color-cell-ink)" />
      </svg>
    );
  }

  if (variant === "winner") {
    return (
      <svg {...common}>
        <circle cx="60" cy="60" r="52" fill="none" stroke="var(--color-accent)" strokeWidth="8" strokeDasharray="4 10" strokeLinecap="round" />
        <circle cx="60" cy="60" r="36" fill="var(--color-cell-b)" stroke="var(--color-cell-ink)" strokeWidth="3" />
        <circle cx="60" cy="58" r="11" fill="var(--color-paper)" stroke="var(--color-cell-ink)" strokeWidth="3" />
        <circle cx="60" cy="58" r="4" fill="var(--color-cell-ink)" />
      </svg>
    );
  }

  if (variant === "pruned") {
    return (
      <svg {...common}>
        <circle cx="60" cy="60" r="40" fill="var(--color-paper-3)" stroke="var(--color-muted)" strokeWidth="3" strokeDasharray="6 6" />
        <circle cx="60" cy="60" r="11" fill="none" stroke="var(--color-muted)" strokeWidth="3" />
      </svg>
    );
  }

  // divide: one cell splitting into two rival specialists
  return (
    <svg {...common}>
      <circle cx="42" cy="62" r="28" fill="var(--color-cell-a)" stroke="var(--color-cell-ink)" strokeWidth="3" />
      <circle cx="80" cy="58" r="28" fill="var(--color-cell-b)" stroke="var(--color-cell-ink)" strokeWidth="3" />
      <circle cx="40" cy="60" r="9" fill="var(--color-paper)" stroke="var(--color-cell-ink)" strokeWidth="3" />
      <circle cx="82" cy="56" r="9" fill="var(--color-paper)" stroke="var(--color-cell-ink)" strokeWidth="3" />
      <circle cx="26" cy="46" r="3.5" fill="var(--color-cell-ink)" />
      <circle cx="58" cy="84" r="3.5" fill="var(--color-cell-ink)" />
      <circle cx="96" cy="78" r="3.5" fill="var(--color-cell-ink)" />
      <circle cx="66" cy="32" r="3.5" fill="var(--color-cell-ink)" />
    </svg>
  );
}

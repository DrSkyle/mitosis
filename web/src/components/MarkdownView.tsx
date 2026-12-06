import type { ReactNode } from "react";

interface MarkdownViewProps {
  content: string;
}

function renderInline(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code key={idx} className="md-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

export function MarkdownView({ content }: MarkdownViewProps) {
  const lines = content.split("\n");
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (keyPrefix: string) => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={`${keyPrefix}-list`} className="md-list">
        {listItems.map((item, i) => (
          <li key={i}>{renderInline(item)}</li>
        ))}
      </ul>
    );
    listItems = [];
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(`b-${idx}`);
      return;
    }

    if (line.startsWith("### ")) {
      flushList(`h3-${idx}`);
      blocks.push(
        <h4 key={idx} className="md-h4">
          {renderInline(line.slice(4))}
        </h4>
      );
      return;
    }

    if (line.startsWith("## ") || line.startsWith("# ")) {
      flushList(`h2-${idx}`);
      const text = line.startsWith("## ") ? line.slice(3) : line.slice(2);
      blocks.push(
        <h3 key={idx} className="md-h3">
          {renderInline(text)}
        </h3>
      );
      return;
    }

    if (line.startsWith("- ") || line.startsWith("* ")) {
      listItems.push(line.slice(2));
      return;
    }

    flushList(`p-${idx}`);
    blocks.push(
      <p key={idx} className="md-p">
        {renderInline(line)}
      </p>
    );
  });

  flushList("end");

  return <div className="md-doc">{blocks}</div>;
}

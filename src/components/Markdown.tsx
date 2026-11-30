import { Fragment, ReactNode } from 'react';

function renderInline(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx} className="font-semibold text-fg">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={idx}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={idx} className="rounded bg-white/[0.08] px-1 py-px font-mono text-[12px] text-fg">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

/**
 * Small markdown subset used by model and local-engine output:
 * ## headings, - bullets, 1. numbered items, --- rules, **bold**, *italic*, `code`.
 */
export default function Markdown({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  return (
    <div className="space-y-1.5 text-[13.5px] leading-[1.65] text-fg/90">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) return <div key={idx} className="h-1" />;
        if (/^---+$/.test(line)) {
          return <hr key={idx} className="border-line" />;
        }
        const heading = line.match(/^(#{2,4})\s+(.+)$/);
        if (heading) {
          return (
            <h4 key={idx} className="pt-2 text-[13.5px] font-semibold text-fg first:pt-0">
              {renderInline(heading[2])}
            </h4>
          );
        }
        const bullet = line.match(/^(?:[-*•])\s+(.+)$/);
        if (bullet) {
          return (
            <div key={idx} className="flex items-start gap-2.5">
              <span className="mt-[0.7em] h-1 w-1 shrink-0 rounded-full bg-fg-subtle" />
              <div className="min-w-0 flex-1">{renderInline(bullet[1])}</div>
            </div>
          );
        }
        const numbered = line.match(/^(\d+)\.\s+(.+)$/);
        if (numbered) {
          return (
            <div key={idx} className="flex items-start gap-2.5">
              <span className="w-4 shrink-0 text-right tabular-nums text-fg-subtle">{numbered[1]}.</span>
              <div className="min-w-0 flex-1">{renderInline(numbered[2])}</div>
            </div>
          );
        }
        return <p key={idx}>{renderInline(line)}</p>;
      })}
    </div>
  );
}

import type { SemanticChangeCard } from "../../semantic-engine";
import { cn } from "../../lib/cn";

export function ChangeCard({ card, selected, onSelect }: { readonly card: SemanticChangeCard; readonly selected: boolean; readonly onSelect: () => void }) {
  const status = card.status === "automatic" ? "Automatic" : card.status === "resolved" ? "Resolved" : "Needs you";
  return (
    <button
      type="button"
      className={cn(
        "change-entity",
        selected && "change-entity-selected",
      )}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span className="change-entity-main">
        <span className={cn("status-dot", `status-dot-${card.status}`)} aria-hidden="true" />
        <span className="change-entity-copy">
          <strong>{card.summary}</strong>
          <span className="font-mono">{card.objectIds.join(" · ")}</span>
        </span>
        <span className={cn("badge", `badge-${card.status}`)}>
          {status}
        </span>
      </span>
    </button>
  );
}

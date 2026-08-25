import type { SemanticChangeCard } from "../../semantic-engine";
import { cn } from "../../lib/cn";

export function ChangeCard({ card, selected, onSelect }: { readonly card: SemanticChangeCard; readonly selected: boolean; readonly onSelect: () => void }) {
  const status = card.status === "automatic" ? "Automatic" : card.status === "resolved" ? "Resolved" : "Needs you";
  return (
    <button
      type="button"
      className={cn(
        "w-full border-b border-slate-200 px-4 py-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600",
        selected ? "bg-blue-50" : "bg-white hover:bg-slate-50",
      )}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span className="flex items-center justify-between gap-3">
        <span className="text-pretty text-sm font-medium text-slate-950">{card.summary}</span>
        <span className={cn("shrink-0 text-xs font-semibold", card.status === "unresolved" ? "text-amber-800" : "text-slate-500")}>
          {status}
        </span>
      </span>
    </button>
  );
}

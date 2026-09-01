import { blockerSentence, type RevisionBlocker } from "../../project-workspace/working-buffer";

interface RevisionBarProps {
  readonly changeCount: number;
  readonly validationLabel: "Schema valid" | "Needs attention";
  readonly message: string;
  readonly onMessageChange: (message: string) => void;
  readonly onCreateRevision: () => void;
  readonly analysisBlockers: readonly Exclude<
    RevisionBlocker,
    { kind: "empty-revision-message" }
  >[];
  readonly creatingRevision: boolean;
  readonly pending: boolean;
}

export function RevisionBar({
  changeCount,
  validationLabel,
  message,
  onMessageChange,
  onCreateRevision,
  analysisBlockers,
  creatingRevision,
  pending,
}: RevisionBarProps) {
  const blockers: readonly RevisionBlocker[] =
    analysisBlockers.length > 0
      ? analysisBlockers
      : message.trim().length === 0
        ? [{ kind: "empty-revision-message" }]
        : [];
  const blocker = blockers[0];
  const disabled = creatingRevision || pending || blockers.length > 0;

  return (
    <footer
      className="workbench-revision-bar"
      role="contentinfo"
      aria-label="Revision bar"
      aria-busy={creatingRevision}
    >
      <div className="workbench-revision-meta">
        <span>
          {changeCount} working change{changeCount === 1 ? "" : "s"}
        </span>
        <span>{validationLabel}</span>
        {blocker ? (
          <span className="workbench-blocker-copy">{blockerSentence(blocker)}</span>
        ) : null}
      </div>
      <div className="workbench-revision-action-group">
        <label className="workbench-revision-message">
          <span className="sr-only">Revision message</span>
          <input
            className="field"
            placeholder="Revision message"
            aria-label="Revision message"
            value={message}
            onChange={(event) => onMessageChange(event.target.value)}
            disabled={creatingRevision}
          />
        </label>
        <button
          type="button"
          className="primary-button"
          disabled={disabled}
          onClick={onCreateRevision}
        >
          {creatingRevision ? "Creating revision" : "Create revision"}
        </button>
      </div>
    </footer>
  );
}

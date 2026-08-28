import type {
  ConsumerEvidence as ConsumerEvidenceModel,
  ConsumerSource,
} from "../../consumer-impact/model";
import type { ObjectId } from "../../semantic-engine/ids";

function sourceLabel(source: ConsumerSource): string {
  switch (source.kind) {
    case "service-manifest":
      return `Service manifest · ${source.label}`;
    case "owner-declaration":
      return `Owner declaration · ${source.label}`;
    default: {
      const exhaustiveSource: never = source;
      return exhaustiveSource;
    }
  }
}

interface ConsumerEvidenceProps {
  readonly evidence: ConsumerEvidenceModel;
  readonly proofObjectIds: readonly ObjectId[];
}

export function ConsumerEvidence({
  evidence,
  proofObjectIds,
}: ConsumerEvidenceProps) {
  const matchingConsumers = evidence.kind === "declared"
    ? evidence.consumers.filter((consumer) =>
        consumer.targetObjectIds.some((targetId) =>
          proofObjectIds.includes(targetId),
        ),
      )
    : [];

  return (
    <aside className="evidence-card consumer-evidence" aria-label="Application evidence">
      <div className="evidence-card-header">
        <div>
          <p className="section-label">Application evidence, not Merge Proof</p>
          <h3>Declared consumers</h3>
        </div>
        {evidence.kind === "declared" ? (
          <span className="badge badge-neutral tabular-nums">
            {matchingConsumers.length} matched
          </span>
        ) : null}
      </div>

      {evidence.kind === "unavailable" ? (
        <p className="evidence-empty">
          No inventory source is connected. Doppler has no application declarations to compare with this proof.
        </p>
      ) : (
        <>
          <p className="coverage-warning">
            <strong>Coverage is incomplete.</strong> Declarations may be stale, and consumer evidence never changes merge readiness.
          </p>
          {matchingConsumers.length > 0 ? (
            <ul className="consumer-list" aria-label="Declared application consumers">
              {matchingConsumers.map((consumer) => {
                const matchingTargets = consumer.targetObjectIds.filter((targetId) =>
                  proofObjectIds.includes(targetId),
                );
                return (
                  <li className="consumer-row" key={consumer.id}>
                    <div className="consumer-row-main">
                      <strong>{consumer.displayName}</strong>
                      <span>{sourceLabel(consumer.source)}</span>
                    </div>
                    <div className="consumer-row-meta">
                      <span className="consumer-targets font-mono">
                        {matchingTargets.join(", ")}
                      </span>
                      <time dateTime={consumer.lastVerifiedAt}>
                        Verified {consumer.lastVerifiedAt.slice(0, 10)}
                      </time>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="evidence-empty">
              No declaration matches this proof. Absence of a declaration does not prove absence of a consumer.
            </p>
          )}
        </>
      )}
    </aside>
  );
}

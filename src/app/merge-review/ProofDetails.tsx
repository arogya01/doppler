import { useState } from "react";
import type { MergeProof } from "../../semantic-engine";

function FactList({ title, facts }: { readonly title: string; readonly facts: MergeProof["baseFacts"] }) {
  return (
    <section className="proof-fact-group">
      <h4>{title}</h4>
      {facts.length > 0 ? (
        <ul>
          {facts.map((fact) => (
            <li key={`${fact.code}-${fact.summary}`}>{fact.summary}</li>
          ))}
        </ul>
      ) : (
        <p>No change recorded.</p>
      )}
    </section>
  );
}

export function ProofDetails({ proof, leftName, rightName }: { readonly proof: MergeProof; readonly leftName: string; readonly rightName: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <section className="evidence-card proof-evidence" aria-labelledby="proof-heading">
      <div className="evidence-card-header">
        <div>
          <p className="section-label">Deterministic evidence</p>
          <h3 id="proof-heading">Merge Proof</h3>
        </div>
        <span className="badge badge-blue">Pinned</span>
      </div>
      <p className="proof-rule">Rule: {proof.rule.summary}</p>
      <button type="button" className="proof-toggle" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
        {expanded ? "Hide proof details" : proof.status === "unresolved" ? "Why is this blocked?" : "Show proof details"}
      </button>
      {expanded ? (
        <div className="proof-details-body">
          <FactList title="Base facts" facts={proof.baseFacts} />
          <FactList title={`${leftName} intention`} facts={proof.leftIntent} />
          <FactList title={`${rightName} intention`} facts={proof.rightIntent} />
          {proof.dependencyPath && proof.dependencyPath.length > 0 ? (
            <section className="proof-fact-group">
              <h4>Dependency path</h4>
              <p className="font-mono proof-path">
                {proof.dependencyPath.join(" depends on ")}
              </p>
            </section>
          ) : null}
          <section className="proof-fact-group">
            <h4>Validation</h4>
            <ul>
              {proof.validation.map((validation) => (
                <li key={validation.code}>
                  <span className={validation.ok ? "validation-passed" : "validation-failed"}>
                    {validation.ok ? "Passed" : "Failed"}
                  </span>
                  {" · "}{validation.code}
                </li>
              ))}
            </ul>
          </section>
          <details className="technical-evidence">
            <summary>Technical evidence</summary>
            <p>Engine Left is the {leftName} snapshot.</p>
            <p>Engine Right is the {rightName} snapshot.</p>
          </details>
        </div>
      ) : null}
    </section>
  );
}

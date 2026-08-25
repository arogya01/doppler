import { useState } from "react";
import type { MergeProof } from "../../semantic-engine";

function FactList({ title, facts }: { readonly title: string; readonly facts: MergeProof["baseFacts"] }) {
  return (
    <section>
      <h4 className="text-sm font-semibold text-slate-950">{title}</h4>
      {facts.length > 0 ? <ul className="mt-2 list-disc space-y-1 pl-5 text-pretty text-sm text-slate-600">{facts.map((fact) => <li key={`${fact.code}-${fact.summary}`}>{fact.summary}</li>)}</ul> : <p className="mt-2 text-pretty text-sm text-slate-500">No change recorded.</p>}
    </section>
  );
}

export function ProofDetails({ proof, leftName, rightName }: { readonly proof: MergeProof; readonly leftName: string; readonly rightName: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <section aria-labelledby="proof-heading">
      <p className="text-sm font-semibold text-blue-700">Merge proof</p>
      <h3 id="proof-heading" className="mt-2 text-balance text-2xl font-semibold">{proof.conclusion}</h3>
      <p className="mt-3 text-pretty text-sm text-slate-600">Rule: {proof.rule.summary}</p>
      <button type="button" className="secondary-button mt-5" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
        {expanded ? "Hide proof details" : proof.status === "unresolved" ? "Why is this blocked?" : "Show proof details"}
      </button>
      {expanded ? (
        <div className="mt-6 space-y-6 border-t border-slate-200 pt-6">
          <FactList title="Base facts" facts={proof.baseFacts} />
          <FactList title={`${leftName} intention`} facts={proof.leftIntent} />
          <FactList title={`${rightName} intention`} facts={proof.rightIntent} />
          {proof.dependencyPath && proof.dependencyPath.length > 0 ? (
            <section>
              <h4 className="text-sm font-semibold text-slate-950">Dependency path</h4>
              <p className="mt-2 break-words text-pretty text-sm text-slate-600">
                {proof.dependencyPath.join(" depends on ")}
              </p>
            </section>
          ) : null}
          <section>
            <h4 className="text-sm font-semibold text-slate-950">Validation</h4>
            <ul className="mt-2 space-y-1 text-pretty text-sm text-slate-600">
              {proof.validation.map((validation) => <li key={validation.code}>{validation.ok ? "Passed" : "Failed"}: {validation.code}</li>)}
            </ul>
          </section>
        </div>
      ) : null}
    </section>
  );
}

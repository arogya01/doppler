import {
  handlerFor,
  identityCandidateEvidence,
  objectKindRegistry,
} from "../object-kinds/registry";
import type { IdentityCandidateEvidence } from "../object-kinds/handlers";
import { pairObjectIdentity } from "../semantic-engine";
import type {
  DatabaseObject,
  ObjectId,
  SchemaSnapshot,
  SemanticResult,
  ValidatedSchemaSnapshot,
} from "../semantic-engine";
import { objectOwnerId } from "../semantic-engine/model";
import type {
  IdentityDecision,
  IdentityPairRef,
} from "../semantic-engine/identity-decision";

export interface ReconcileCandidateInput {
  readonly base: ValidatedSchemaSnapshot;
  readonly candidate: SchemaSnapshot;
  readonly decisions: readonly IdentityDecision[];
}

export interface IdentityQuestion extends IdentityPairRef {
  readonly evidence: IdentityCandidateEvidence;
}

export interface ReconciledCandidate {
  readonly snapshot: SchemaSnapshot;
  readonly questions: readonly IdentityQuestion[];
}

function ownObject(
  snapshot: SchemaSnapshot,
  id: ObjectId,
): DatabaseObject | undefined {
  return Object.prototype.hasOwnProperty.call(snapshot.objects, id)
    ? snapshot.objects[id]
    : undefined;
}

function addressOf(
  snapshot: SchemaSnapshot,
  object: DatabaseObject,
): readonly string[] | undefined {
  const ownerId = objectOwnerId(object);
  if (ownerId === undefined) {
    return [object.namespace, object.name];
  }
  const owner = ownObject(snapshot, ownerId);
  if (!owner || objectOwnerId(owner) !== undefined) {
    return undefined;
  }
  return [owner.namespace, owner.name, object.name];
}

function addressKey(
  kind: DatabaseObject["kind"],
  address: readonly string[],
): string {
  return JSON.stringify([kind, ...address]);
}

function addressesEqual(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return (
    left.length === right.length &&
    left.every((part, index) => part === right[index])
  );
}

function remapSnapshotIdentity(
  snapshot: SchemaSnapshot,
  fromObjectId: ObjectId,
  toObjectId: ObjectId,
): SchemaSnapshot {
  if (fromObjectId === toObjectId) {
    return snapshot;
  }
  const objects = Object.create(null) as Record<ObjectId, DatabaseObject>;
  for (const object of Object.values(snapshot.objects)) {
    const remapped = handlerFor(objectKindRegistry, object).remapIdentity(
      object,
      fromObjectId,
      toObjectId,
    );
    objects[remapped.id] = remapped;
  }
  return { formatVersion: 1, objects };
}

function indexByAddress(
  snapshot: SchemaSnapshot,
): Map<string, DatabaseObject> {
  const index = new Map<string, DatabaseObject>();
  for (const object of Object.values(snapshot.objects)) {
    const address = addressOf(snapshot, object);
    if (!address) continue;
    const key = addressKey(object.kind, address);
    if (!index.has(key)) {
      index.set(key, object);
    }
  }
  return index;
}

export function remapMatchingAddresses(
  base: SchemaSnapshot,
  candidate: SchemaSnapshot,
): SchemaSnapshot {
  const baseByAddress = indexByAddress(base);
  const remaps: { readonly from: ObjectId; readonly to: ObjectId }[] = [];
  for (const object of Object.values(candidate.objects)) {
    const address = addressOf(candidate, object);
    if (!address) continue;
    const established = baseByAddress.get(addressKey(object.kind, address));
    if (!established || established.id === object.id) continue;
    remaps.push({ from: object.id, to: established.id });
  }
  return applyRemaps(candidate, remaps);
}

function applyRemaps(
  snapshot: SchemaSnapshot,
  remaps: readonly { readonly from: ObjectId; readonly to: ObjectId }[],
): SchemaSnapshot {
  let current = snapshot;
  for (const remap of remaps) {
    if (!ownObject(current, remap.from)) continue;
    if (ownObject(current, remap.to)) continue;
    current = remapSnapshotIdentity(current, remap.from, remap.to);
  }
  return current;
}

function findByAddress(
  snapshot: SchemaSnapshot,
  kind: DatabaseObject["kind"],
  address: readonly string[],
): DatabaseObject | undefined {
  return Object.values(snapshot.objects).find((object) => {
    if (object.kind !== kind) return false;
    const objectAddress = addressOf(snapshot, object);
    return objectAddress !== undefined && addressesEqual(objectAddress, address);
  });
}

function decisionCovers(
  decision: IdentityDecision,
  establishedObjectId: ObjectId,
  candidateAddress: readonly string[],
): boolean {
  return (
    decision.establishedObjectId === establishedObjectId &&
    addressesEqual(decision.candidateAddress, candidateAddress)
  );
}

function isStaleDecision(
  snapshot: SchemaSnapshot,
  decision: IdentityDecision,
): boolean {
  if (ownObject(snapshot, decision.establishedObjectId)) {
    return true;
  }
  return (
    findByAddress(snapshot, decision.objectKind, decision.candidateAddress) ===
    undefined
  );
}

function applyPairDecisions(
  base: ValidatedSchemaSnapshot,
  snapshot: SchemaSnapshot,
  decisions: readonly IdentityDecision[],
): SemanticResult<SchemaSnapshot> {
  let current = snapshot;
  for (const decision of decisions) {
    if (decision.kind !== "pair-as-rename") continue;
    if (isStaleDecision(current, decision)) continue;
    const candidate = findByAddress(
      current,
      decision.objectKind,
      decision.candidateAddress,
    );
    if (!candidate) continue;
    const established = ownObject(base, decision.establishedObjectId);
    if (!established) {
      return {
        ok: false,
        problems: [
          { kind: "missing-object", objectId: decision.establishedObjectId },
        ],
      };
    }
    if (candidate.kind !== established.kind) {
      return {
        ok: false,
        problems: [
          {
            kind: "object-identity-kind-mismatch",
            objectId: decision.establishedObjectId,
            baseKind: established.kind,
            targetKind: candidate.kind,
          },
        ],
      };
    }
    if (
      candidate.id !== established.id &&
      ownObject(current, established.id)
    ) {
      return {
        ok: false,
        problems: [
          {
            kind: "duplicate-object-identity",
            objectId: established.id,
          },
        ],
      };
    }
    const paired = pairObjectIdentity(objectKindRegistry, {
      snapshot: current,
      candidateObjectId: candidate.id,
      establishedObjectId: established.id,
    });
    if (!paired.ok) {
      return paired;
    }
    current = paired.value;
  }
  return { ok: true, value: current };
}

function rematchOwnedByParentAndName(
  base: SchemaSnapshot,
  snapshot: SchemaSnapshot,
): SchemaSnapshot {
  const unmatchedBase = new Map<string, DatabaseObject>();
  for (const object of Object.values(base.objects)) {
    const parentId = objectOwnerId(object);
    if (parentId === undefined) continue;
    if (ownObject(snapshot, object.id)) continue;
    unmatchedBase.set(JSON.stringify([parentId, object.name, object.kind]), object);
  }
  const remaps: { readonly from: ObjectId; readonly to: ObjectId }[] = [];
  for (const object of Object.values(snapshot.objects)) {
    const parentId = objectOwnerId(object);
    if (parentId === undefined) continue;
    if (ownObject(base, object.id)) continue;
    const established = unmatchedBase.get(
      JSON.stringify([parentId, object.name, object.kind]),
    );
    if (!established || established.id === object.id) continue;
    remaps.push({ from: object.id, to: established.id });
  }
  return applyRemaps(snapshot, remaps);
}

function unmatchedOfKind(
  objects: readonly DatabaseObject[],
  kind: DatabaseObject["kind"],
): number {
  return objects.filter((object) => object.kind === kind).length;
}

function shouldOfferIdentityQuestion(
  evidence: IdentityCandidateEvidence | undefined,
  established: DatabaseObject,
  removed: readonly DatabaseObject[],
  added: readonly DatabaseObject[],
): evidence is IdentityCandidateEvidence {
  if (!evidence) return false;
  if (evidence.eligible) return true;
  // Table renames often share no name tokens. Offer a question for a 1:1
  // structurally compatible table pair; never auto-pair it.
  return (
    established.kind === "table" &&
    evidence.codes.includes("compatible-structural-signature") &&
    unmatchedOfKind(removed, "table") === 1 &&
    unmatchedOfKind(added, "table") === 1
  );
}

function identityQuestions(
  base: ValidatedSchemaSnapshot,
  snapshot: SchemaSnapshot,
  decisions: readonly IdentityDecision[],
): readonly IdentityQuestion[] {
  const removed = Object.values(base.objects).filter(
    (object) => !ownObject(snapshot, object.id),
  );
  const added = Object.values(snapshot.objects).filter(
    (object) => !ownObject(base, object.id),
  );
  const questions: IdentityQuestion[] = [];
  for (const established of removed) {
    for (const candidate of added) {
      if (established.kind !== candidate.kind) continue;
      const evidence = identityCandidateEvidence(
        objectKindRegistry,
        established,
        candidate,
        base,
        snapshot,
      );
      if (!shouldOfferIdentityQuestion(evidence, established, removed, added)) {
        continue;
      }
      const establishedAddress = addressOf(base, established);
      const candidateAddress = addressOf(snapshot, candidate);
      if (!establishedAddress || !candidateAddress) continue;
      const covered = decisions.some((decision) =>
        decisionCovers(decision, established.id, candidateAddress),
      );
      if (covered) continue;
      questions.push({
        establishedObjectId: established.id,
        establishedAddress,
        candidateAddress,
        objectKind: established.kind,
        evidence,
      });
    }
  }
  return questions.sort((left, right) => {
    const idOrder =
      left.establishedObjectId < right.establishedObjectId
        ? -1
        : left.establishedObjectId > right.establishedObjectId
          ? 1
          : 0;
    if (idOrder !== 0) return idOrder;
    const leftAddress = left.candidateAddress.join("\0");
    const rightAddress = right.candidateAddress.join("\0");
    return leftAddress < rightAddress ? -1 : leftAddress > rightAddress ? 1 : 0;
  });
}

export function reconcileCandidateSnapshot(
  input: ReconcileCandidateInput,
): SemanticResult<ReconciledCandidate> {
  const addressed = remapMatchingAddresses(input.base, input.candidate);
  const paired = applyPairDecisions(input.base, addressed, input.decisions);
  if (!paired.ok) {
    return paired;
  }
  const snapshot = rematchOwnedByParentAndName(input.base, paired.value);
  return {
    ok: true,
    value: {
      snapshot,
      questions: identityQuestions(input.base, snapshot, input.decisions),
    },
  };
}

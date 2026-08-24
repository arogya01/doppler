import type { ConflictId, ObjectId } from "./ids";
import type { DatabaseObject } from "./model";

export interface MissingObjectProblem {
  readonly kind: "missing-object";
  readonly objectId: ObjectId;
}

export type InvalidAddressReason =
  | "registry-key-mismatch"
  | "ownership-cycle"
  | "namespace-mismatch"
  | "direct-owner-not-table"
  | "duplicate-table-column"
  | "listed-column-missing"
  | "listed-child-not-column"
  | "listed-column-parent-mismatch"
  | "column-not-listed"
  | "column-position-mismatch"
  | "empty-column-reference-list"
  | "duplicate-column-reference"
  | "empty-referenced-column-list"
  | "duplicate-referenced-column-reference"
  | "foreign-key-column-count-mismatch"
  | "duplicate-object-address";

export interface InvalidAddressProblem {
  readonly kind: "invalid-address";
  readonly objectId: ObjectId;
  readonly reason: InvalidAddressReason;
}

export interface InvalidReferenceProblem {
  readonly kind: "invalid-reference";
  readonly objectId: ObjectId;
  readonly referencedId: ObjectId;
}

export interface DuplicateObjectIdentityProblem {
  readonly kind: "duplicate-object-identity";
  readonly objectId: ObjectId;
}

export interface ObjectIdentityKindMismatchProblem {
  readonly kind: "object-identity-kind-mismatch";
  readonly objectId: ObjectId;
  readonly baseKind: DatabaseObject["kind"];
  readonly targetKind: DatabaseObject["kind"];
}

export interface UnsupportedObjectKindProblem {
  readonly kind: "unsupported-object-kind";
  readonly objectId: ObjectId;
}

export type BuiltInSchemaInvariantRule =
  | "relation-name-collision"
  | "constraint-name-collision"
  | "multiple-primary-keys"
  | "foreign-key-target-not-unique"
  | "foreign-key-type-mismatch";

export type InvalidSchemaInvariantRule =
  | BuiltInSchemaInvariantRule
  | (string & {});

export interface InvalidSchemaInvariantProblem {
  readonly kind: "invalid-schema-invariant";
  readonly rule: InvalidSchemaInvariantRule;
  readonly objectIds: readonly ObjectId[];
}

export type InvalidSchemaOperationReason =
  | "handler-not-applicable"
  | "wrong-target-kind"
  | "owner-mismatch";

export interface InvalidSchemaOperationProblem {
  readonly kind: "invalid-schema-operation";
  readonly objectId: ObjectId;
  readonly reason: InvalidSchemaOperationReason;
}

export interface DependencyCycleProblem {
  readonly kind: "dependency-cycle";
  readonly objectIds: readonly ObjectId[];
}

export type InvalidDependencyDeclarationReason =
  | "missing-object"
  | "not-direct-child"
  | "missing-declaration"
  | "duplicate-declaration";

export interface InvalidDependencyDeclarationProblem {
  readonly kind: "invalid-dependency-declaration";
  readonly objectId: ObjectId;
  readonly dependencyId: ObjectId;
  readonly dependencyKind: "ownership" | "reference";
  readonly reason: InvalidDependencyDeclarationReason;
}

export type SchemaShapeReason =
  | "missing-field"
  | "inherited-field"
  | "wrong-type"
  | "unsupported-version"
  | "unsupported-value"
  | "unknown-field"
  | "sparse-array-element"
  | "uninspectable-value";

export interface InvalidSchemaShapeProblem {
  readonly kind: "invalid-schema-shape";
  readonly path: readonly (string | number)[];
  readonly reason: SchemaShapeReason;
}

export interface InvalidObjectShapeProblem {
  readonly kind: "invalid-object-shape";
  readonly objectId: ObjectId;
  readonly path: readonly (string | number)[];
  readonly reason: SchemaShapeReason;
}

export interface InvalidConflictResolutionProblem {
  readonly kind: "invalid-conflict-resolution";
  readonly conflictId?: ConflictId;
  readonly path?: readonly (string | number)[];
  readonly reason:
    | "stale-conflict"
    | "duplicate-resolution"
    | "malformed-resolution-list"
    | "malformed-resolution"
    | "unknown-resolution-kind"
    | "malformed-conflict-id"
    | "invalid-guided-operation"
    | "empty-guided-resolution"
    | "no-op-guided-resolution"
    | "irrelevant-guided-resolution";
}

export type SemanticProblem =
  | MissingObjectProblem
  | InvalidAddressProblem
  | InvalidReferenceProblem
  | DuplicateObjectIdentityProblem
  | ObjectIdentityKindMismatchProblem
  | UnsupportedObjectKindProblem
  | InvalidSchemaInvariantProblem
  | InvalidSchemaOperationProblem
  | DependencyCycleProblem
  | InvalidDependencyDeclarationProblem
  | InvalidSchemaShapeProblem
  | InvalidObjectShapeProblem
  | InvalidConflictResolutionProblem;

export type SemanticResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problems: readonly SemanticProblem[] };

import type {
  InvalidSchemaInvariantRule,
  SupportedDataType,
} from "../semantic-engine";
import type { ParsedPostgresDocument } from "./parser";

export interface UnsupportedConstructProblem {
  readonly kind: "unsupported-construct";
  readonly path: string;
  readonly construct: string;
}

export interface NormalizedColumn {
  readonly name: string;
  readonly dataType: SupportedDataType;
  readonly nullable: boolean;
}

export type NormalizedConstraint =
  | {
      readonly kind: "primary-key" | "unique-constraint";
      readonly name: string;
      readonly columnNames: readonly string[];
    }
  | {
      readonly kind: "foreign-key";
      readonly name: string;
      readonly columnNames: readonly string[];
      readonly referencedNamespace: string;
      readonly referencedTableName: string;
      readonly referencedColumnNames: readonly string[];
    };

export interface NormalizedTable {
  readonly kind: "table";
  readonly namespace: string;
  readonly name: string;
  readonly columns: readonly NormalizedColumn[];
  readonly constraints: readonly NormalizedConstraint[];
}

export interface NormalizedIndex {
  readonly kind: "index";
  readonly namespace: string;
  readonly name: string;
  readonly tableName: string;
  readonly columnNames: readonly string[];
  readonly unique: boolean;
}

export interface EligiblePostgresSchema {
  readonly statements: readonly (NormalizedTable | NormalizedIndex)[];
  readonly invariants: readonly NormalizedSchemaInvariant[];
  readonly referencedColumnNames: ReadonlyMap<
    NormalizedConstraint,
    readonly string[]
  >;
}

interface NormalizedAlterForeignKey {
  readonly kind: "alter-foreign-key";
  readonly namespace: string;
  readonly tableName: string;
  readonly constraint: Extract<
    NormalizedConstraint,
    { readonly kind: "foreign-key" }
  >;
  readonly path: string;
}

export type NormalizedSchemaObject =
  | NormalizedTable
  | NormalizedConstraint
  | NormalizedIndex;

export interface NormalizedSchemaInvariant {
  readonly rule: InvalidSchemaInvariantRule;
  readonly objects: readonly NormalizedSchemaObject[];
}

type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}

function array(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function string(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function wrapped(value: unknown, key: string): JsonObject | undefined {
  return object(object(value)?.[key]);
}

function unsupported(
  problems: UnsupportedConstructProblem[],
  path: string,
  construct: string,
): void {
  problems.push({ kind: "unsupported-construct", path, construct });
}

function present(value: unknown): boolean {
  return value !== undefined && value !== null;
}

function validateRangeVar(
  value: unknown,
  path: string,
  problems: UnsupportedConstructProblem[],
): void {
  const relation = object(value);
  if (string(relation?.catalogname) !== "") {
    unsupported(problems, `${path}.catalogname`, "catalog-qualified relation");
  }
  if (string(relation?.relpersistence) !== "p") {
    unsupported(problems, `${path}.relpersistence`, "non-permanent table");
  }
  if (present(relation?.alias)) {
    unsupported(problems, `${path}.alias`, "relation alias");
  }
  if (relation?.inh === false) {
    unsupported(problems, `${path}.inh`, "ONLY relation");
  }
}

function rangeVar(value: unknown): {
  readonly namespace: string;
  readonly name: string;
} {
  const relation = object(value);
  return {
    namespace: string(relation?.schemaname) || "public",
    name: string(relation?.relname),
  };
}

function stringNodes(value: unknown): readonly string[] {
  return array(value).map((node) => string(wrapped(node, "String")?.sval));
}

function normalizeType(typeNameValue: unknown): SupportedDataType | undefined {
  const typeName = object(typeNameValue);
  const names = stringNodes(typeName?.names);
  const qualifiedName = names.join(".");
  const aliases: Readonly<Record<string, SupportedDataType>> = {
    "pg_catalog.int4": "integer",
    int4: "integer",
    integer: "integer",
    "pg_catalog.int8": "bigint",
    int8: "bigint",
    bigint: "bigint",
    text: "text",
    "pg_catalog.text": "text",
    bool: "boolean",
    boolean: "boolean",
    "pg_catalog.bool": "boolean",
    uuid: "uuid",
    "pg_catalog.uuid": "uuid",
    date: "date",
    "pg_catalog.date": "date",
    timestamp: "timestamp",
    "pg_catalog.timestamp": "timestamp",
    "timestamp without time zone": "timestamp",
    timestamptz: "timestamptz",
    "pg_catalog.timestamptz": "timestamptz",
    "timestamp with time zone": "timestamptz",
  };
  return aliases[qualifiedName];
}

function validateTypeOptions(
  value: unknown,
  path: string,
  problems: UnsupportedConstructProblem[],
): void {
  const typeName = object(value);
  if (typeName?.setof === true) {
    unsupported(problems, `${path}.setof`, "set-returning data type");
  }
  if (typeName?.pct_type === true) {
    unsupported(problems, `${path}.pct_type`, "%TYPE reference");
  }
  if (typeof typeName?.typeOid === "number" && typeName.typeOid !== 0) {
    unsupported(problems, `${path}.typeOid`, "resolved type OID");
  }
  if (array(typeName?.typmods).length > 0) {
    unsupported(problems, `${path}.typmods`, "data type modifiers");
  }
  if (typeof typeName?.typemod === "number" && typeName.typemod !== -1) {
    unsupported(problems, `${path}.typemod`, "resolved data type modifier");
  }
  if (array(typeName?.arrayBounds).length > 0) {
    unsupported(problems, `${path}.arrayBounds`, "array data type");
  }
}

function validateConstraintOptions(
  value: JsonObject,
  path: string,
  problems: UnsupportedConstructProblem[],
): void {
  if (value.deferrable === true) {
    unsupported(problems, `${path}.deferrable`, "deferrable constraint");
  }
  if (value.initdeferred === true) {
    unsupported(problems, `${path}.initdeferred`, "initially deferred constraint");
  }
  if (value.skip_validation === true) {
    unsupported(problems, `${path}.skip_validation`, "NOT VALID constraint");
  }
  if (value.is_no_inherit === true) {
    unsupported(problems, `${path}.is_no_inherit`, "NO INHERIT constraint");
  }
  if (value.nulls_not_distinct === true) {
    unsupported(problems, `${path}.nulls_not_distinct`, "NULLS NOT DISTINCT");
  }
  if (string(value.indexname) !== "") {
    unsupported(problems, `${path}.indexname`, "existing index constraint");
  }
  if (string(value.indexspace) !== "") {
    unsupported(problems, `${path}.indexspace`, "constraint tablespace");
  }
  if (string(value.access_method) !== "") {
    unsupported(problems, `${path}.access_method`, "constraint access method");
  }
  if (array(value.options).length > 0) {
    unsupported(problems, `${path}.options`, "constraint storage parameters");
  }
  if (array(value.including).length > 0) {
    unsupported(problems, `${path}.including`, "constraint include columns");
  }
  if (array(value.exclusions).length > 0) {
    unsupported(problems, `${path}.exclusions`, "exclusion constraint");
  }
  if (present(value.where_clause)) {
    unsupported(problems, `${path}.where_clause`, "constraint predicate");
  }
  if (value.reset_default_tblspc === true) {
    unsupported(
      problems,
      `${path}.reset_default_tblspc`,
      "constraint tablespace reset",
    );
  }
  if (string(value.cooked_expr) !== "") {
    unsupported(problems, `${path}.cooked_expr`, "cooked constraint expression");
  }
  if (string(value.generated_when) !== "") {
    unsupported(problems, `${path}.generated_when`, "generated constraint");
  }
  if (typeof value.inhcount === "number" && value.inhcount !== 0) {
    unsupported(problems, `${path}.inhcount`, "inherited constraint");
  }

  if (string(value.contype) === "CONSTR_FOREIGN") {
    validateRangeVar(value.pktable, `${path}.pktable`, problems);
    if (string(value.fk_matchtype) !== "s") {
      unsupported(problems, `${path}.fk_matchtype`, "foreign-key match mode");
    }
    if (string(value.fk_upd_action) !== "a") {
      unsupported(
        problems,
        `${path}.fk_upd_action`,
        "foreign-key update action",
      );
    }
    if (string(value.fk_del_action) !== "a") {
      unsupported(
        problems,
        `${path}.fk_del_action`,
        "foreign-key delete action",
      );
    }
    if (array(value.fk_del_set_cols).length > 0) {
      unsupported(
        problems,
        `${path}.fk_del_set_cols`,
        "foreign-key SET columns",
      );
    }
    if (array(value.old_conpfeqop).length > 0) {
      unsupported(
        problems,
        `${path}.old_conpfeqop`,
        "resolved foreign-key operators",
      );
    }
    if (
      typeof value.old_pktable_oid === "number" &&
      value.old_pktable_oid !== 0
    ) {
      unsupported(
        problems,
        `${path}.old_pktable_oid`,
        "resolved foreign-key table OID",
      );
    }
  }
}

function validateColumnOptions(
  value: JsonObject,
  path: string,
  problems: UnsupportedConstructProblem[],
): void {
  validateTypeOptions(value.typeName, `${path}.typeName`, problems);
  if (string(value.compression) !== "") {
    unsupported(problems, `${path}.compression`, "column compression");
  }
  if (string(value.storage) !== "") {
    unsupported(problems, `${path}.storage`, "column storage");
  }
  if (string(value.storage_name) !== "") {
    unsupported(problems, `${path}.storage_name`, "column storage name");
  }
  if (string(value.identity) !== "") {
    unsupported(problems, `${path}.identity`, "identity column");
  }
  if (string(value.generated) !== "") {
    unsupported(problems, `${path}.generated`, "generated column");
  }
  if (present(value.collClause)) {
    unsupported(problems, `${path}.collClause`, "column collation");
  }
  if (array(value.fdwoptions).length > 0) {
    unsupported(problems, `${path}.fdwoptions`, "foreign column options");
  }
  if (value.is_from_type === true) {
    unsupported(problems, `${path}.is_from_type`, "typed-table column");
  }
  if (present(value.raw_default)) {
    unsupported(problems, `${path}.raw_default`, "column default expression");
  }
  if (present(value.cooked_default)) {
    unsupported(
      problems,
      `${path}.cooked_default`,
      "cooked column default expression",
    );
  }
  if (present(value.identitySequence)) {
    unsupported(problems, `${path}.identitySequence`, "identity sequence");
  }
  if (typeof value.inhcount === "number" && value.inhcount !== 0) {
    unsupported(problems, `${path}.inhcount`, "inherited column");
  }
  if (value.is_local === false) {
    unsupported(problems, `${path}.is_local`, "non-local column");
  }
  if (typeof value.collOid === "number" && value.collOid !== 0) {
    unsupported(problems, `${path}.collOid`, "resolved column collation");
  }
}

function normalizeConstraint(
  value: JsonObject,
  implicitColumnName?: string,
): NormalizedConstraint | undefined {
  const contype = string(value.contype);
  const explicitColumnNames = stringNodes(value.keys);
  const columnNames =
    explicitColumnNames.length > 0
      ? explicitColumnNames
      : implicitColumnName
        ? [implicitColumnName]
        : [];

  if (contype === "CONSTR_PRIMARY") {
    return {
      kind: "primary-key",
      name: string(value.conname),
      columnNames,
    };
  }

  if (contype === "CONSTR_UNIQUE") {
    return {
      kind: "unique-constraint",
      name: string(value.conname),
      columnNames,
    };
  }

  if (contype === "CONSTR_FOREIGN") {
    const referencedTable = rangeVar(value.pktable);
    const explicitForeignColumns = stringNodes(value.fk_attrs);
    const foreignColumns =
      explicitForeignColumns.length > 0
        ? explicitForeignColumns
        : implicitColumnName
          ? [implicitColumnName]
          : [];
    return {
      kind: "foreign-key",
      name: string(value.conname),
      columnNames: foreignColumns,
      referencedNamespace: referencedTable.namespace,
      referencedTableName: referencedTable.name,
      referencedColumnNames: stringNodes(value.pk_attrs),
    };
  }

  return undefined;
}

function normalizeCreateTable(
  value: JsonObject,
  statementPath: string,
  problems: UnsupportedConstructProblem[],
): NormalizedTable {
  const table = rangeVar(value.relation);
  const columns: NormalizedColumn[] = [];
  const constraints: NormalizedConstraint[] = [];

  validateRangeVar(value.relation, `${statementPath}.relation`, problems);
  if (value.if_not_exists === true) {
    unsupported(problems, `${statementPath}.if_not_exists`, "IF NOT EXISTS");
  }
  if (array(value.inhRelations).length > 0) {
    unsupported(problems, `${statementPath}.inhRelations`, "table inheritance");
  }
  if (present(value.partspec)) {
    unsupported(problems, `${statementPath}.partspec`, "table partitioning");
  }
  if (present(value.partbound)) {
    unsupported(problems, `${statementPath}.partbound`, "table partition bound");
  }
  if (present(value.ofTypename)) {
    unsupported(problems, `${statementPath}.ofTypename`, "typed table");
  }
  if (array(value.constraints).length > 0) {
    unsupported(
      problems,
      `${statementPath}.constraints`,
      "transformed table constraints",
    );
  }
  if (array(value.options).length > 0) {
    unsupported(
      problems,
      `${statementPath}.options`,
      "table storage parameters",
    );
  }
  if (string(value.oncommit) !== "ONCOMMIT_NOOP") {
    unsupported(problems, `${statementPath}.oncommit`, "ON COMMIT behavior");
  }
  if (string(value.tablespacename) !== "") {
    unsupported(problems, `${statementPath}.tablespacename`, "table tablespace");
  }
  if (string(value.accessMethod) !== "") {
    unsupported(problems, `${statementPath}.accessMethod`, "table access method");
  }

  for (const [elementIndex, element] of array(value.tableElts).entries()) {
    const elementPath = `${statementPath}.tableElts[${elementIndex}]`;
    const column = wrapped(element, "ColumnDef");

    if (column) {
      const columnPath = `${elementPath}.ColumnDef`;
      validateColumnOptions(column, columnPath, problems);
      const dataType = normalizeType(column.typeName);
      if (!dataType) {
        problems.push({
          kind: "unsupported-construct",
          path: `${elementPath}.ColumnDef.typeName`,
          construct: "non-built-in data type",
        });
      }

      let nullable = column.is_not_null !== true;
      for (const [constraintIndex, constraintNode] of array(
        column.constraints,
      ).entries()) {
        const constraint = wrapped(constraintNode, "Constraint");
        const constraintType = string(constraint?.contype);
        if (constraintType === "CONSTR_NOTNULL") {
          if (string(constraint?.conname) !== "") {
            unsupported(
              problems,
              `${elementPath}.ColumnDef.constraints[${constraintIndex}].Constraint.conname`,
              "named nullability constraint",
            );
          }
          nullable = false;
        } else if (constraintType === "CONSTR_NULL") {
          if (string(constraint?.conname) !== "") {
            unsupported(
              problems,
              `${elementPath}.ColumnDef.constraints[${constraintIndex}].Constraint.conname`,
              "named nullability constraint",
            );
          }
          nullable = true;
        } else {
          const constraintPath = `${elementPath}.ColumnDef.constraints[${constraintIndex}].Constraint`;
          const normalized = constraint
            ? normalizeConstraint(constraint, string(column.colname))
            : undefined;
          if (normalized && constraint) {
            validateConstraintOptions(constraint, constraintPath, problems);
            constraints.push(normalized);
          } else {
            problems.push({
              kind: "unsupported-construct",
              path: constraintPath,
              construct: constraintType || "column constraint",
            });
          }
        }
      }

      if (dataType) {
        columns.push({
          name: string(column.colname),
          dataType,
          nullable,
        });
      }
      continue;
    }

    const constraint = wrapped(element, "Constraint");
    const normalized = constraint
      ? normalizeConstraint(constraint)
      : undefined;
    if (normalized && constraint) {
      validateConstraintOptions(
        constraint,
        `${elementPath}.Constraint`,
        problems,
      );
      constraints.push(normalized);
    } else {
      problems.push({
        kind: "unsupported-construct",
        path: constraint
          ? `${elementPath}.Constraint`
          : elementPath,
        construct: constraint
          ? string(constraint.contype) || "table constraint"
          : Object.keys(object(element) ?? {})[0] || "table element",
      });
    }
  }

  const primaryKeyColumns = new Set(
    constraints
      .filter((constraint) => constraint.kind === "primary-key")
      .flatMap((constraint) => constraint.columnNames),
  );

  return {
    kind: "table",
    ...table,
    columns: columns.map((column) =>
      primaryKeyColumns.has(column.name)
        ? { ...column, nullable: false }
        : column,
    ),
    constraints,
  };
}

function normalizeCreateIndex(
  value: JsonObject,
  statementPath: string,
  problems: UnsupportedConstructProblem[],
): NormalizedIndex {
  const table = rangeVar(value.relation);
  validateRangeVar(value.relation, `${statementPath}.relation`, problems);
  if (string(value.accessMethod) !== "btree") {
    unsupported(
      problems,
      `${statementPath}.accessMethod`,
      "non-btree index access method",
    );
  }
  if (string(value.tableSpace) !== "") {
    unsupported(problems, `${statementPath}.tableSpace`, "index tablespace");
  }
  if (value.whereClause !== undefined) {
    problems.push({
      kind: "unsupported-construct",
      path: `${statementPath}.whereClause`,
      construct: "partial index",
    });
  }
  if (array(value.indexIncludingParams).length > 0) {
    problems.push({
      kind: "unsupported-construct",
      path: `${statementPath}.indexIncludingParams`,
      construct: "include columns",
    });
  }
  if (array(value.options).length > 0) {
    problems.push({
      kind: "unsupported-construct",
      path: `${statementPath}.options`,
      construct: "index storage parameters",
    });
  }
  if (value.nulls_not_distinct === true) {
    unsupported(problems, `${statementPath}.nulls_not_distinct`, "NULLS NOT DISTINCT");
  }
  if (value.concurrent === true) {
    unsupported(problems, `${statementPath}.concurrent`, "CONCURRENTLY");
  }
  if (value.if_not_exists === true) {
    unsupported(problems, `${statementPath}.if_not_exists`, "IF NOT EXISTS");
  }
  if (array(value.excludeOpNames).length > 0) {
    unsupported(problems, `${statementPath}.excludeOpNames`, "exclusion index");
  }
  if (string(value.idxcomment) !== "") {
    unsupported(problems, `${statementPath}.idxcomment`, "index comment");
  }
  for (const field of [
    "indexOid",
    "oldNumber",
    "oldCreateSubid",
    "oldFirstRelfilelocatorSubid",
  ] as const) {
    if (typeof value[field] === "number" && value[field] !== 0) {
      unsupported(problems, `${statementPath}.${field}`, "resolved index metadata");
    }
  }
  if (value.reset_default_tblspc === true) {
    unsupported(
      problems,
      `${statementPath}.reset_default_tblspc`,
      "index tablespace reset",
    );
  }
  if (
    value.primary === true ||
    value.isconstraint === true ||
    value.deferrable === true ||
    value.initdeferred === true ||
    value.transformed === true
  ) {
    unsupported(problems, statementPath, "non-ordinary index");
  }

  const columnNames = array(value.indexParams).map((element, index) => {
    const indexElement = wrapped(element, "IndexElem");
    if (indexElement?.expr !== undefined) {
      problems.push({
        kind: "unsupported-construct",
        path: `${statementPath}.indexParams[${index}].IndexElem.expr`,
        construct: "expression index",
      });
    }
    if (array(indexElement?.collation).length > 0) {
      unsupported(
        problems,
        `${statementPath}.indexParams[${index}].IndexElem.collation`,
        "index collation",
      );
    }
    if (array(indexElement?.opclass).length > 0) {
      unsupported(
        problems,
        `${statementPath}.indexParams[${index}].IndexElem.opclass`,
        "index operator class",
      );
    }
    if (string(indexElement?.ordering) !== "SORTBY_DEFAULT") {
      unsupported(
        problems,
        `${statementPath}.indexParams[${index}].IndexElem.ordering`,
        "index column ordering",
      );
    }
    if (
      string(indexElement?.nulls_ordering) !== "SORTBY_NULLS_DEFAULT"
    ) {
      unsupported(
        problems,
        `${statementPath}.indexParams[${index}].IndexElem.nulls_ordering`,
        "index NULLS ordering",
      );
    }
    if (array(indexElement?.opclassopts).length > 0) {
      unsupported(
        problems,
        `${statementPath}.indexParams[${index}].IndexElem.opclassopts`,
        "index operator-class options",
      );
    }
    return string(indexElement?.name);
  });

  return {
    kind: "index",
    namespace: table.namespace,
    name: string(value.idxname),
    tableName: table.name,
    columnNames,
    unique: value.unique === true,
  };
}

function normalizeAlterForeignKey(
  value: JsonObject,
  statementPath: string,
  problems: UnsupportedConstructProblem[],
): NormalizedAlterForeignKey | undefined {
  const relation = rangeVar(value.relation);
  validateRangeVar(value.relation, `${statementPath}.relation`, problems);
  if (string(value.objtype) !== "OBJECT_TABLE") {
    unsupported(problems, `${statementPath}.objtype`, "non-table ALTER target");
  }
  if (value.missing_ok === true) {
    unsupported(problems, `${statementPath}.missing_ok`, "ALTER TABLE IF EXISTS");
  }
  const commands = array(value.cmds);
  if (commands.length !== 1) {
    unsupported(
      problems,
      `${statementPath}.cmds`,
      "multiple ALTER TABLE commands",
    );
    return undefined;
  }
  const commandPath = `${statementPath}.cmds[0].AlterTableCmd`;
  const command = wrapped(commands[0], "AlterTableCmd");
  if (!command || string(command.subtype) !== "AT_AddConstraint") {
    unsupported(
      problems,
      commandPath,
      string(command?.subtype) || "ALTER TABLE command",
    );
    return undefined;
  }
  if (
    string(command.name) !== "" ||
    command.missing_ok === true ||
    command.recurse === true ||
    string(command.behavior) !== "DROP_RESTRICT"
  ) {
    unsupported(problems, commandPath, "non-canonical ADD CONSTRAINT options");
  }
  const constraintPath = `${commandPath}.def.Constraint`;
  const constraint = wrapped(command.def, "Constraint");
  const normalized = constraint ? normalizeConstraint(constraint) : undefined;
  if (!constraint || normalized?.kind !== "foreign-key") {
    unsupported(
      problems,
      constraintPath,
      "ALTER TABLE constraint other than foreign key",
    );
    return undefined;
  }
  validateConstraintOptions(constraint, constraintPath, problems);
  return {
    kind: "alter-foreign-key",
    namespace: relation.namespace,
    tableName: relation.name,
    constraint: normalized,
    path: statementPath,
  };
}

function schemaNameKey(namespace: string, name: string): string {
  return JSON.stringify([namespace, name]);
}

const maxPostgresIdentifierBytes = 63;
const utf8Encoder = new TextEncoder();

function utf8Length(value: string): number {
  return utf8Encoder.encode(value).length;
}

function clipUtf8(value: string, byteLimit: number): string {
  let bytes = 0;
  let clipped = "";

  for (const character of value) {
    const characterBytes = utf8Length(character);
    if (bytes + characterBytes > byteLimit) {
      break;
    }
    clipped += character;
    bytes += characterBytes;
  }

  return clipped;
}

function makePostgresObjectName(
  name1: string,
  name2: string | undefined,
  label: string,
): string {
  const separatorBytes = name2 === undefined ? 1 : 2;
  const availableBytes = maxPostgresIdentifierBytes - separatorBytes;
  let name1Bytes = utf8Length(name1);
  let name2Bytes = name2 === undefined ? 0 : utf8Length(name2);
  const labelBytes = utf8Length(label);

  while (name1Bytes + name2Bytes + labelBytes > availableBytes) {
    if (name2 === undefined || name1Bytes > name2Bytes) {
      name1Bytes -= 1;
    } else {
      name2Bytes -= 1;
    }
  }

  const clippedName1 = clipUtf8(name1, name1Bytes);
  return name2 === undefined
    ? `${clippedName1}_${label}`
    : `${clippedName1}_${clipUtf8(name2, name2Bytes)}_${label}`;
}

function choosePostgresName(
  name1: string,
  name2: string | undefined,
  baseLabel: string,
  available: (name: string) => boolean,
): string {
  let collision = 0;

  while (true) {
    const label = collision === 0 ? baseLabel : `${baseLabel}${collision}`;
    const candidate = makePostgresObjectName(name1, name2, label);
    if (available(candidate)) {
      return candidate;
    }
    collision += 1;
  }
}

function sameNameSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }

  const leftNames = new Set(left);
  const rightNames = new Set(right);
  return (
    leftNames.size === left.length &&
    rightNames.size === right.length &&
    left.every((name) => rightNames.has(name))
  );
}

function applyPostgresNamingPolicy(
  statements: readonly (NormalizedTable | NormalizedIndex)[],
): EligiblePostgresSchema {
  const relationNames = new Map<string, NormalizedSchemaObject>();
  const invariants: NormalizedSchemaInvariant[] = [];
  const namedStatements: (NormalizedTable | NormalizedIndex)[] = [];

  const registerRelationName = (
    namespace: string,
    name: string,
    subject: NormalizedSchemaObject,
  ): void => {
    const key = schemaNameKey(namespace, name);
    const existing = relationNames.get(key);
    if (existing) {
      invariants.push({
        rule: "relation-name-collision",
        objects: [existing, subject],
      });
      return;
    }
    relationNames.set(key, subject);
  };

  for (const statement of statements) {
    if (statement.kind === "index") {
      const name =
        statement.name !== ""
          ? statement.name
          : choosePostgresName(
              statement.tableName,
              statement.columnNames.join("_"),
              "idx",
              (candidate) =>
                !relationNames.has(
                  schemaNameKey(statement.namespace, candidate),
                ),
            );
      const namedIndex = { ...statement, name };
      registerRelationName(statement.namespace, name, namedIndex);
      namedStatements.push(namedIndex);
      continue;
    }

    const namedConstraints: NormalizedConstraint[] = [];
    const namedTable: NormalizedTable = {
      ...statement,
      constraints: namedConstraints,
    };
    const tableConstraintNames = new Map<string, NormalizedConstraint>();
    registerRelationName(statement.namespace, statement.name, namedTable);

    for (const constraint of statement.constraints) {
      const hasBackingIndex =
        constraint.kind === "primary-key" ||
        constraint.kind === "unique-constraint";
      const label =
        constraint.kind === "primary-key"
          ? "pkey"
          : constraint.kind === "unique-constraint"
            ? "key"
            : "fkey";
      const name2 =
        constraint.kind === "primary-key"
          ? undefined
          : constraint.columnNames.join("_");
      const name =
        constraint.name !== ""
          ? constraint.name
          : choosePostgresName(
              statement.name,
              name2,
              label,
              (candidate) =>
                !tableConstraintNames.has(candidate) &&
                (!hasBackingIndex ||
                  !relationNames.has(
                    schemaNameKey(statement.namespace, candidate),
                  )),
            );
      const namedConstraint = { ...constraint, name };
      const existingConstraint = tableConstraintNames.get(name);
      if (existingConstraint) {
        invariants.push({
          rule: "constraint-name-collision",
          objects: [existingConstraint, namedConstraint],
        });
      } else {
        tableConstraintNames.set(name, namedConstraint);
      }
      if (hasBackingIndex) {
        registerRelationName(
          statement.namespace,
          name,
          namedConstraint,
        );
      }
      namedConstraints.push(namedConstraint);
    }
    namedStatements.push(namedTable);
  }

  const tables = namedStatements.filter(
    (statement): statement is NormalizedTable => statement.kind === "table",
  );
  const tablesByName = new Map<string, NormalizedTable>();
  for (const table of tables) {
    const key = schemaNameKey(table.namespace, table.name);
    if (!tablesByName.has(key)) {
      tablesByName.set(key, table);
    }
    const primaryKeys = table.constraints.filter(
      (constraint) => constraint.kind === "primary-key",
    );
    if (primaryKeys.length > 1) {
      invariants.push({
        rule: "multiple-primary-keys",
        objects: [table, ...primaryKeys],
      });
    }
  }

  const uniqueIndexesByTable = new Map<string, NormalizedIndex[]>();
  for (const statement of namedStatements) {
    if (statement.kind !== "index" || !statement.unique) {
      continue;
    }
    const key = schemaNameKey(statement.namespace, statement.tableName);
    const indexes = uniqueIndexesByTable.get(key) ?? [];
    indexes.push(statement);
    uniqueIndexesByTable.set(key, indexes);
  }

  const referencedColumnNames = new Map<
    NormalizedConstraint,
    readonly string[]
  >();
  for (const table of tables) {
    for (const constraint of table.constraints) {
      if (constraint.kind !== "foreign-key") {
        continue;
      }
      const targetKey = schemaNameKey(
        constraint.referencedNamespace,
        constraint.referencedTableName,
      );
      const targetTable = tablesByName.get(targetKey);
      if (!targetTable) {
        referencedColumnNames.set(
          constraint,
          constraint.referencedColumnNames,
        );
        continue;
      }

      let targetColumns = constraint.referencedColumnNames;
      if (targetColumns.length === 0) {
        const primaryKeys = targetTable.constraints.filter(
          (candidate) => candidate.kind === "primary-key",
        );
        if (primaryKeys.length !== 1) {
          invariants.push({
            rule: "foreign-key-target-not-unique",
            objects: [constraint, targetTable],
          });
          referencedColumnNames.set(constraint, []);
          continue;
        }
        targetColumns = primaryKeys[0]!.columnNames;
      }

      referencedColumnNames.set(constraint, targetColumns);
      const targetTableColumnNames = new Set(
        targetTable.columns.map((column) => column.name),
      );
      if (!targetColumns.every((name) => targetTableColumnNames.has(name))) {
        continue;
      }

      const constraintMatches = targetTable.constraints.some(
        (candidate) =>
          (candidate.kind === "primary-key" ||
            candidate.kind === "unique-constraint") &&
          sameNameSet(candidate.columnNames, targetColumns),
      );
      const indexMatches = (uniqueIndexesByTable.get(targetKey) ?? []).some(
        (index) => sameNameSet(index.columnNames, targetColumns),
      );
      if (!constraintMatches && !indexMatches) {
        invariants.push({
          rule: "foreign-key-target-not-unique",
          objects: [constraint, targetTable],
        });
      }
    }
  }

  return {
    statements: namedStatements,
    invariants,
    referencedColumnNames,
  };
}

export function evaluatePostgresEligibility(
  document: ParsedPostgresDocument,
):
  | { readonly ok: true; readonly value: EligiblePostgresSchema }
  | {
      readonly ok: false;
      readonly problems: readonly UnsupportedConstructProblem[];
    } {
  const problems: UnsupportedConstructProblem[] = [];
  const statements: (
    | NormalizedTable
    | NormalizedIndex
    | NormalizedAlterForeignKey
  )[] = [];
  const root = object(document);

  for (const [statementIndex, rawStatementValue] of array(root?.stmts).entries()) {
    const statementPath = `stmts[${statementIndex}].stmt`;
    const statement = object(object(rawStatementValue)?.stmt);
    const createTable = object(statement?.CreateStmt);
    const createIndex = object(statement?.IndexStmt);
    const alterTable = object(statement?.AlterTableStmt);

    if (createTable) {
      statements.push(
        normalizeCreateTable(createTable, `${statementPath}.CreateStmt`, problems),
      );
    } else if (createIndex) {
      statements.push(
        normalizeCreateIndex(createIndex, `${statementPath}.IndexStmt`, problems),
      );
    } else if (alterTable) {
      const normalized = normalizeAlterForeignKey(
        alterTable,
        `${statementPath}.AlterTableStmt`,
        problems,
      );
      if (normalized) statements.push(normalized);
    } else {
      const construct = Object.keys(statement ?? {})[0] || "unknown statement";
      problems.push({
        kind: "unsupported-construct",
        path: `${statementPath}.${construct}`,
        construct,
      });
    }
  }

  const alters = statements.filter(
    (statement): statement is NormalizedAlterForeignKey =>
      statement.kind === "alter-foreign-key",
  );
  const createStatements = statements.filter(
    (statement): statement is NormalizedTable | NormalizedIndex =>
      statement.kind !== "alter-foreign-key",
  );
  const tablesByKey = new Map(
    createStatements
      .filter(
        (statement): statement is NormalizedTable => statement.kind === "table",
      )
      .map((table) => [schemaNameKey(table.namespace, table.name), table]),
  );
  const constraintsByTable = new Map<NormalizedTable, NormalizedConstraint[]>();
  for (const alter of alters) {
    const owner = tablesByKey.get(
      schemaNameKey(alter.namespace, alter.tableName),
    );
    if (!owner) {
      unsupported(
        problems,
        `${alter.path}.relation`,
        "ALTER TABLE target outside imported schema",
      );
      continue;
    }
    const constraints = constraintsByTable.get(owner) ?? [...owner.constraints];
    constraints.push(alter.constraint);
    constraintsByTable.set(owner, constraints);
  }
  const foldedStatements = createStatements.map((statement) =>
    statement.kind === "table" && constraintsByTable.has(statement)
      ? { ...statement, constraints: constraintsByTable.get(statement)! }
      : statement,
  );

  return problems.length > 0
    ? { ok: false, problems }
    : {
        ok: true,
        value: applyPostgresNamingPolicy(foldedStatements),
      };
}

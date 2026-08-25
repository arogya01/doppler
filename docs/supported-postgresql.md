# Supported PostgreSQL in Doppler V1

Doppler V1 deliberately accepts a small PostgreSQL schema language that it can import, model, merge, validate, and render without guessing. The browser parser runs PostgreSQL 17 grammar through `@supabase/pg-parser`; using that parser does not mean every PostgreSQL 17 feature is supported.

Import is all-or-nothing. A file containing any unsupported statement or option produces no partial Project Document. Syntax failures include a source position. Unsupported syntax includes a stable AST path. SQL that uses only supported syntax but violates schema semantics returns structured validation problems.

## Statements

| Form | Supported boundary |
| --- | --- |
| `CREATE TABLE` | Permanent, ordinary tables. Unqualified names enter `public`; explicit schemas and quoted identifiers are accepted. |
| `CREATE [UNIQUE] INDEX` | Ordinary btree indexes over one or more simple named columns. Both named and deterministic generated index names are supported. |
| `ALTER TABLE … ADD CONSTRAINT … FOREIGN KEY` | A foreign-key constraint on an imported table. Each supported `ALTER TABLE` statement contains exactly one `ADD CONSTRAINT` command. This form is emitted when needed for deterministic renderer round-trips. |

All other statement kinds are rejected, including views, DML, `CREATE SCHEMA`, user-defined types, sequences, functions, and triggers.

## Data types

Imports normalize aliases to the following canonical types:

| Canonical type | Accepted spellings |
| --- | --- |
| `integer` | `integer`, `int4`, `pg_catalog.int4` |
| `bigint` | `bigint`, `int8`, `pg_catalog.int8` |
| `text` | `text`, `pg_catalog.text` |
| `boolean` | `boolean`, `bool`, `pg_catalog.bool` |
| `uuid` | `uuid`, `pg_catalog.uuid` |
| `date` | `date`, `pg_catalog.date` |
| `timestamp` | `timestamp`, `timestamp without time zone`, `pg_catalog.timestamp` |
| `timestamptz` | `timestamptz`, `timestamp with time zone`, `pg_catalog.timestamptz` |

Type modifiers, arrays, collations, custom/domain/enum types, and types outside this table are rejected. Notable exclusions include `smallint`, `varchar`, `char`, `numeric`, `real`, `double precision`, `json`, `jsonb`, `bytea`, `time`, `interval`, and serial pseudo-types. Defaults, generated columns, and identity columns are also outside V1.

## Columns and constraints

| Feature | Supported boundary |
| --- | --- |
| Nullability | Implicit nullable, `NULL`, and `NOT NULL`. Primary-key columns become non-null. Named `NULL` or `NOT NULL` constraints are not supported. |
| Primary keys | Named or deterministically named; inline or table-level; single or composite. |
| Unique constraints | Named or deterministically named; inline or table-level; single or composite. |
| Foreign keys | Named or deterministically named; inline or table-level; single or composite; self and forward references. |
| Omitted referenced columns | Accepted only when the target has exactly one primary key whose tuple can be selected unambiguously. |
| Referenced tuple | Must be backed by a primary key, unique constraint, or unique index with matching arity, order, and data types. A forward-declared unique index may provide that backing. |
| Foreign-key behavior | Default PostgreSQL behavior only: `MATCH SIMPLE`, `NO ACTION`, non-deferrable, and validated. |

Generated constraint and index names are deterministic. Collisions receive stable suffixes, and names are clipped safely at PostgreSQL's 63-byte UTF-8 identifier boundary.

The following constraint forms are excluded: `CHECK`, exclusion constraints, deferrable constraints, `NOT VALID`, `NO INHERIT`, `NULLS NOT DISTINCT`, non-default foreign-key match or action clauses, predicates, include columns, storage options, and constraints attached with an existing index.

## Indexes

V1 supports ordinary unique and non-unique btree indexes with simple named columns in a deterministic single- or multi-column order. Expression indexes, partial indexes, `INCLUDE`, sort order, collations, operator classes, storage parameters, tablespaces, `CONCURRENTLY`, `IF NOT EXISTS`, index-level `NULLS NOT DISTINCT`, and hash/GiST/GIN methods are rejected.

## Table forms outside V1

The importer rejects temporary and unlogged tables, `IF NOT EXISTS`, catalog-qualified creation, `ONLY`, inheritance, partitions, typed tables, access-method/`USING` forms, storage parameters, tablespaces, and `ON COMMIT` behavior. This explicit boundary keeps the canonical model smaller than PostgreSQL itself and prevents a successful import from implying semantics that Doppler cannot preserve.

## Canonical output

Schema SQL is regenerated from the validated canonical snapshot. It is deterministic and semantically equivalent within this supported subset; it is not a formatting-preserving copy of the input. Internal object identities are deliberately not encoded in SQL, so renderer round-trips compare semantic addresses rather than expecting generated IDs to survive SQL text.

Project JSON is different: it is the portable recovery artifact and retains exact object identities, immutable revision history, branches, and merge proposals. It contains schema metadata but no database rows.

## How this boundary is verified

The importer and renderer suites pin the public contract:

- [`src/postgres-schema/importer.test.ts`](../src/postgres-schema/importer.test.ts): `imports supported tables, keys, foreign keys, and indexes`; `normalizes every supported built-in type and timestamp spelling`; `supports inline constraints, unique indexes, and forward references`; `resolves an omitted foreign-key target column list from a forward primary key`.
- The same importer suite parameterizes `fully consumes and rejects $label`, `rejects $label at its exact AST path`, and verifies `collects every unsupported construct in stable AST traversal order`.
- [`src/postgres-schema/renderer.test.ts`](../src/postgres-schema/renderer.test.ts): `round-trips canonical SQL by semantic address without preserving IDs`.
- [`e2e/evaluator-journey.spec.ts`](../e2e/evaluator-journey.spec.ts): `production PostgreSQL 17 WASM imports a supported table @desktop` proves the parser's WebAssembly loader works inside the built browser bundle; `unsupported SQL leaves the local project list empty @desktop` proves the visible all-or-nothing path.

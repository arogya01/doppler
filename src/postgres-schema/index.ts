import { importSql } from "./importer";
import {
  objectKindRegistry,
  type ObjectKindRegistry,
} from "../object-kinds/registry";
import { renderMigration } from "./migration-renderer";
import { renderSnapshot } from "./renderer";

export function createPostgresSchemaAdapter(registry: ObjectKindRegistry) {
  return {
    importSql,
    renderMigration: (diff: Parameters<typeof renderMigration>[0]) =>
      renderMigration(diff, registry),
    renderSnapshot: (snapshot: Parameters<typeof renderSnapshot>[0]) =>
      renderSnapshot(snapshot, registry),
  } as const;
}

export const postgresSchema = createPostgresSchemaAdapter(objectKindRegistry);

export {
  importSql,
  type ImportedPostgresSchema,
  type ImportSqlInput,
  type ImportSqlProblem,
  type ImportSqlResult,
} from "./importer";
export {
  renderMigration,
  type MigrationRenderingProblem,
  type RenderMigrationResult,
} from "./migration-renderer";
export {
  renderSnapshot,
  type RenderSnapshotProblem,
  type RenderSnapshotResult,
  type UnsupportedRenderingProblem,
} from "./renderer";

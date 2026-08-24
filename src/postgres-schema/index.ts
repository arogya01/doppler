import { importSql } from "./importer";
import { renderMigration } from "./migration-renderer";
import { renderSnapshot } from "./renderer";

export const postgresSchema = {
  importSql,
  renderMigration,
  renderSnapshot,
} as const;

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

import { importSql } from "./importer";

export const postgresSchema = { importSql } as const;

export {
  importSql,
  type ImportedPostgresSchema,
  type ImportSqlInput,
  type ImportSqlProblem,
  type ImportSqlResult,
} from "./importer";

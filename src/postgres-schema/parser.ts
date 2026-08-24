import { ParseError, PgParser } from "@supabase/pg-parser";

export interface SqlSyntaxProblem {
  readonly kind: "sql-syntax";
  readonly message: string;
  readonly position: number;
}

export type ParsedPostgresDocument = unknown;

let parser: PgParser<17> | undefined;

function postgres17Parser(): PgParser<17> {
  parser ??= new PgParser({ version: 17 });
  return parser;
}

export async function parsePostgresSql(
  sql: string,
): Promise<
  | { readonly ok: true; readonly value: ParsedPostgresDocument }
  | { readonly ok: false; readonly problem: SqlSyntaxProblem }
> {
  try {
    const result = await postgres17Parser().parse(sql);

    if (result.error) {
      return {
        ok: false,
        problem: {
          kind: "sql-syntax",
          message: result.error.message,
          position: result.error.position,
        },
      };
    }

    return { ok: true, value: result.tree };
  } catch (error) {
    if (error instanceof ParseError) {
      return {
        ok: false,
        problem: {
          kind: "sql-syntax",
          message: error.message,
          position: error.position,
        },
      };
    }

    throw error;
  }
}

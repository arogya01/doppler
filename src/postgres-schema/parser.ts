import {
  ParseError,
  PgParser,
  type ParseResult,
} from "@supabase/pg-parser";

export interface SqlSyntaxProblem {
  readonly kind: "sql-syntax";
  readonly message: string;
  readonly position: number;
}

type ParseResult17 = ParseResult<17>;

export type ParsedPostgresDocument = ParseResult17;

let parser: PgParser<17> | undefined;

function firstNulPosition(sql: string): number | undefined {
  const position = sql.indexOf("\0");
  return position === -1 ? undefined : position;
}

function utf16PositionFromCodePointOffset(
  sql: string,
  codePointOffset: number,
): number {
  const target = Math.max(0, Math.trunc(codePointOffset));
  let codePoints = 0;
  let utf16Position = 0;
  for (const character of sql) {
    if (codePoints >= target) break;
    codePoints += 1;
    utf16Position += character.length;
  }
  return utf16Position;
}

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
  const nulPosition = firstNulPosition(sql);
  if (nulPosition !== undefined) {
    return {
      ok: false,
      problem: {
        kind: "sql-syntax",
        message: "SQL contains an embedded NUL byte",
        position: nulPosition,
      },
    };
  }

  try {
    const result = await postgres17Parser().parse(sql);

    if (result.error) {
      return {
        ok: false,
        problem: {
          kind: "sql-syntax",
          message: result.error.message,
          position: utf16PositionFromCodePointOffset(
            sql,
            result.error.position,
          ),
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
          position: utf16PositionFromCodePointOffset(sql, error.position),
        },
      };
    }

    throw error;
  }
}

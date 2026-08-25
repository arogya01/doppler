export interface SafeDiagnostic {
  readonly appVersion: "0.1.0";
  readonly projectFormatVersion: 1;
  readonly stage: string;
  readonly codes: readonly string[];
  readonly proofFacts: readonly [];
}

export function safeDiagnosticFromError(
  _error: unknown,
  stage: string,
  code = "workspace-execution-threw",
): SafeDiagnostic {
  return {
    appVersion: "0.1.0",
    projectFormatVersion: 1,
    stage,
    codes: [code],
    proofFacts: [],
  };
}

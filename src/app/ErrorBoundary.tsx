import { Component, type ErrorInfo, type ReactNode } from "react";
import {
  safeDiagnosticFromError,
  type SafeDiagnostic,
} from "./diagnostic";

interface ErrorBoundaryState {
  readonly diagnostic: SafeDiagnostic | null;
}

function downloadDiagnostic(diagnostic: SafeDiagnostic) {
  const json = JSON.stringify(diagnostic, null, 2);
  const url = URL.createObjectURL(
    new Blob([json], { type: "application/json" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "doppler-redacted-diagnostic.json";
  anchor.click();
  URL.revokeObjectURL(url);
}

export function FatalRecovery({
  diagnostic,
}: {
  readonly diagnostic: SafeDiagnostic;
}) {
  return (
    <section
      aria-labelledby="crash-heading"
      className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-white p-6 sm:p-10"
    >
      <p className="text-sm font-semibold text-red-700">
        Local interface error
      </p>
      <h1
        id="crash-heading"
        className="mt-3 text-balance text-3xl font-semibold"
      >
        The review workspace stopped
      </h1>
      <p className="mt-4 text-pretty text-slate-600">
        Your saved project remains in local storage. Reload the page, or
        download a small diagnostic that excludes project data, object names,
        SQL, error messages, and stack traces.
      </p>
      <button
        type="button"
        className="secondary-button mt-6"
        onClick={() => downloadDiagnostic(diagnostic)}
      >
        Download redacted diagnostic
      </button>
    </section>
  );
}

export class ErrorBoundary extends Component<{ readonly children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { diagnostic: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      diagnostic: safeDiagnosticFromError(error, "render", "render-failure"),
    };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Rendering the recovery surface is the intentional local failure boundary.
  }

  render() {
    if (!this.state.diagnostic) return this.props.children;
    return (
      <main className="min-h-dvh bg-stone-50 px-4 py-16 text-slate-950 sm:px-8">
        <FatalRecovery diagnostic={this.state.diagnostic} />
      </main>
    );
  }
}

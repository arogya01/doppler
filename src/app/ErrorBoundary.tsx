import { Component, type ErrorInfo, type ReactNode } from "react";

function redact(value: string): string {
  return value
    .replace(/(password|token|secret|authorization)\s*[=:]\s*[^;\s]+/gi, "$1=[redacted]")
    .slice(0, 2_000);
}

interface ErrorBoundaryState {
  readonly error: Error | null;
}

export class ErrorBoundary extends Component<{ readonly children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Rendering the recovery surface is the intentional local failure boundary.
  }

  private downloadDiagnostic = () => {
    const error = this.state.error;
    if (!error) return;
    const diagnostic = JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        error: { name: error.name, message: redact(error.message) },
        note: "Project data and stack traces are deliberately excluded.",
      },
      null,
      2,
    );
    const url = URL.createObjectURL(new Blob([diagnostic], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "doppler-redacted-diagnostic.json";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="min-h-dvh bg-stone-50 px-4 py-16 text-slate-950 sm:px-8">
        <section aria-labelledby="crash-heading" className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-white p-6 sm:p-10">
          <p className="text-sm font-semibold text-red-700">Local interface error</p>
          <h1 id="crash-heading" className="mt-3 text-balance text-3xl font-semibold">The review workspace stopped</h1>
          <p className="mt-4 text-pretty text-slate-600">Your saved project remains in local storage. Reload the page, or download a small diagnostic that excludes project data and stack traces.</p>
          <button type="button" className="secondary-button mt-6" onClick={this.downloadDiagnostic}>Download redacted diagnostic</button>
        </section>
      </main>
    );
  }
}

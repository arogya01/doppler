import { cn } from "../lib/cn";

export function App() {
  return (
    <main
      className={cn(
        "flex min-h-dvh items-center bg-slate-50 px-6 py-16 text-slate-950",
        "sm:px-10 sm:py-20 lg:px-16",
      )}
    >
      <div className="mx-auto w-full max-w-5xl">
        <section aria-labelledby="doppler-heading" className="max-w-3xl">
          <p className="text-pretty text-sm font-semibold text-blue-700">
            Doppler
          </p>
          <h1
            id="doppler-heading"
            className="mt-4 max-w-3xl text-balance text-4xl leading-tight font-semibold sm:text-6xl"
          >
            Review schema changes with proof
          </h1>
          <p className="mt-6 max-w-2xl text-pretty text-lg leading-8 text-slate-600">
            Import a PostgreSQL schema, compare two branches, and resolve only
            what needs a human.
          </p>
          <button
            type="button"
            className="mt-8 rounded-lg bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            Load demo project
          </button>
        </section>
      </div>
    </main>
  );
}

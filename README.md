# Doppler

Doppler is a local-first web app for semantic version control of a focused PostgreSQL schema subset. It lets a reviewer import a schema, create branches, apply guided changes, inspect a proof-based three-way merge, resolve conflicts, and export deterministic SQL.

The project is currently moving from accepted architecture into implementation.

## Start here

- [`docs/design/system-design.md`](docs/design/system-design.md) — accepted architecture and completion gates
- [`decisions.md`](decisions.md) — product and technical decisions
- [`CONTEXT.md`](CONTEXT.md) — shared domain language
- [`docs/adr/`](docs/adr/) — architectural decision records
- [`docs/superpowers/plans/`](docs/superpowers/plans/) — executable implementation plans

## Version-one boundary

Doppler is a static, single-user browser application. It has no backend, accounts, live database connection, row data, collaboration, or arbitrary PostgreSQL support. Unsupported or ambiguous input is reported explicitly rather than guessed or silently ignored.

Setup, test, and build commands will be added with the application scaffold in the first implementation task.

---
status: accepted
---

# Keep semantic truth in a pure engine

Doppler will isolate identity, operations, diffing, merge rules, dependency analysis, validation, and Merge Proofs in a deterministic engine that accepts and returns versioned plain data. PostgreSQL translation, project workflow, local persistence, and browser rendering remain adapters or orchestration around that core and may not recreate semantic decisions. This adds explicit boundary mapping, but keeps the hardest behavior independently testable and prevents UI, storage, or parser choices from defining what a merge means.

---
status: accepted
---

# Require proof for every automatic schema merge

Doppler will automatically combine branch changes only when identity is known, an explicit object-kind rule proves both intentions coexist, and the resulting Schema Snapshot passes dependency and structural validation. Every outcome carries a Base/Left/Right explanation; incompatible property changes, drop-versus-change, address collisions, ambiguous identity, unsupported behavior, and invalid results become Merge Conflicts. This conservative policy creates more human review than heuristic or branch-precedence strategies, but it makes automatic behavior deterministic, testable, and safe to extend.

---
status: accepted
---

# Model ownership and reference dependencies explicitly

Doppler's registered object-kind handlers will declare identity-based Ownership Dependencies and Reference Dependencies for a deterministic in-memory graph. Explicit owner removal includes owned descendants, while external references are never silently cascaded away; broken references become explained Merge Conflicts. The graph also validates snapshots, orders creation and deletion, and produces concise Dependency Paths. This makes complete edge declarations a handler obligation, but preserves branch intentions and prevents rendering or merge logic from hiding invalid structure.

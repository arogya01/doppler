---
status: accepted
---

# Retain database-object identity through project lineage

Doppler will assign project-scoped immutable identities to imported Database Objects, copy them through branches, preserve them through guided operations, and target dependencies by identity rather than current SQL address. Explicit Schema Operations explain renames; when imported SQL has lost lineage, structural similarity may produce a Rename Candidate but only a Merge Reviewer's Identity Pairing can establish continuity. This adds internal metadata and means plain SQL re-import begins new lineage, but it makes three-way merge deterministic and avoids unsafe name-, shape-, or PostgreSQL-OID-based identity guesses.

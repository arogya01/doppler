---
status: accepted
---

# Store history as an immutable hybrid revision graph

Doppler will represent each Branch as a movable pointer to an immutable Schema Revision containing a materialized Schema Snapshot, parent links, and semantic operation or merge-decision evidence. Imports have no parent, ordinary revisions have one, and finalized merges have two; merge analysis uses the unique nearest shared ancestor and refuses ambiguous multiple bases. This duplicates small local snapshots, but combines simple deterministic reads with the lineage and intention evidence required for trustworthy three-way merge.

---
status: accepted
---

# Review a merge proposal before finalizing history

Doppler's three-way analysis will create a reversible Merge Proposal containing a Proposed Snapshot, automatic and reviewer decisions, explanations, unresolved conflicts, and validation issues without mutating either input branch. Only an explicit Merge Finalization with zero unresolved conflicts and a fully valid Proposed Snapshot creates the new Schema Snapshot and enables SQL export. This requires durable or reproducible draft state, but prevents incomplete analysis from masquerading as finalized history and lets reviewers reconsider decisions safely.

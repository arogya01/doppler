---
status: accepted
---

# Resolve merge conflicts through supported semantic choices

Doppler will resolve each Merge Conflict by explicitly keeping Base, using Left, using Right, or applying a Guided Resolution composed of supported Schema Operations; every choice is recorded and revalidates the complete Merge Proposal. Conflict review will not accept raw SQL or direct internal-model edits, so an outcome outside the supported operation set remains unresolved and must be reformulated on a branch. This limits escape hatches but preserves semantic intent, deterministic replay, validation, and trustworthy SQL generation.

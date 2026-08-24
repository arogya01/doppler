---
status: accepted
---

# Treat merge proofs as first-class engine output

Doppler's semantic engine will return a structured, deterministic Merge Proof for every Automatic Merge and Merge Conflict, rather than leaving the interface to infer explanations from outcomes or logs. The proof binds identities, branch intentions, the applied object-kind rule, dependency evidence, validation, and outcome; it is shared by review cards, fixtures, and redacted diagnostics. This increases every merge rule's evidence obligation, but makes the safety boundary inspectable and prevents UI prose, tests, and troubleshooting from drifting apart.

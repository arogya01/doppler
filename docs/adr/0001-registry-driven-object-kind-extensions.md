---
status: accepted
---

# Extend the schema engine through registered object-kind handlers

Doppler will keep its merge coordinator independent of individual Database Object kinds. Each supported kind provides a registered handler for canonical representation, PostgreSQL input/output, semantic comparison, merge and dependency behavior, validation, and fixtures. This costs more ceremony than central switch statements, but it makes the promised extension path testable and keeps PostgreSQL-specific syntax outside the canonical merge orchestration; runtime plugins and additional SQL dialects remain out of scope for version one.

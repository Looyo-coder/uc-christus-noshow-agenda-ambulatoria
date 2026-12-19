# Multi-role diff audit

Audit only the current diff. Report actionable findings with file paths and evidence; do not make changes.

- **PO:** Does the diff stay within the MVP and rules `R1–R7` / `CA1–CA5`?
- **QA:** Are edge cases and relevant integration paths covered by tests?
- **AppSec:** Check OWASP risks, security headers, payload limits, and privacy under Ley Chile N° 19.628.
- **UX/UI:** Check AA contrast and textual state/risk labels that do not rely on color alone.
- **Staff:** Compare runtime behavior with the documented design; identify discrepancies and unsupported assumptions.

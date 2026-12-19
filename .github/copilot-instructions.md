# Copilot instructions

## Engineering standards

- Use Node.js and strict TypeScript. Never use `any`.
- Keep `.js` import specifiers for the `NodeNext` module configuration.
- Follow SDD: implement only the MVP described by rules `R1–R7` and acceptance criteria `CA1–CA5`; do not invent scope.
- Follow TDD for domain or API logic: write or update a failing test in `tests/` before changing the implementation.

## Required AppSec controls

- Preserve the HTTP security headers: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Cache-Control: no-store`.
- Reject JSON payloads larger than `64 KB` with `413`; sanitize unexpected errors and never return stack traces.
- Keep `data/` ignored by `.gitignore` and do not expose its potentially sensitive contents, in accordance with Ley Chile N° 19.628.
- Do not use `innerHTML`, `localStorage`, or `console.log` in production code.

## Workflow

- Before proposing a commit, instruct the user to run `.\scripts\verify.ps1`.
- Do not estimate bitácora minutes manually. At close, calculate session durations from `git log` and clearly distinguish any retrospective estimates.

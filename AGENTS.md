# Agent Instructions

TaskMan V02 is an offline-first React, TypeScript, Vite, Dexie, and Workbox PWA. Preserve its browser-only architecture: do not add accounts, authentication, a backend, or cloud synchronization unless the user explicitly requests a new architecture.

## Security guardrails

- Never write real credentials to code, documentation, examples, tests, fixtures, logs, screenshots, or terminal output.
- Never copy a local environment file into documentation or source control.
- Use empty values, `[REDACTED]`, or unmistakable placeholders in examples.
- Do not expose server credentials through `VITE_*`; those values are bundled for the browser and are public.
- Do not commit user exports, IndexedDB dumps, personal task data, local agent settings, or attachment directories.
- Redact values when investigating a suspected leak. Report only the rule, path, line, and commit needed for remediation.
- Run `npm run security:scan` before committing. Run the history and `dist` scans when security-sensitive files or deployment configuration change.
- If a real credential was published, recommend revocation or rotation. Git deletion alone is never sufficient.

# Repository Security

TaskMan V02 is a browser-only, offline-first PWA. It has no application backend, account system, or server-side secret store. User task data belongs in IndexedDB and in exports explicitly created by the user, not in this repository.

## Secret-handling rules

- Never commit credentials, tokens, passwords, private keys, real environment files, or authenticated request headers.
- Do not place secrets in source code, Markdown, tests, fixtures, logs, screenshots, issue text, or generated assets.
- Environment files are local-only. A tracked `.env.example`, if ever needed, may contain only empty values or obvious placeholders.
- Every variable prefixed with `VITE_` is public: Vite embeds it into the browser bundle. Server credentials must never use that prefix or otherwise enter this frontend project.
- Do not commit real application exports, browser-storage dumps, task data, notes, financial or medical records, or local agent attachments.
- Before every push, run `npm run security:scan`. After a production build, also run `npm run security:scan:dist`.
- Run `npm run security:test` after changing detection rules. Its fixtures are synthetic and test output must never include matched credential values.

## Scan scope

- `security:scan` checks tracked and non-ignored untracked files in the working tree. It does not certify ignored local files or the staged index independently.
- `security:scan:history` checks text files and commit messages reachable through local refs and reflogs. Failed or incomplete Git reads fail the scan. Unreachable objects and external recovery archives need a separate private audit.
- Historical mentions of retired services are reported as informational findings; they are not credentials. Such references still fail the current-tree and bundle checks, and actual credential patterns fail in every scope.
- `security:scan:dist` checks the local build output. It does not inspect an already published deployment or revoke credentials at a provider.
- A clean scan is evidence only for the checked files and supported patterns. Provider revocation and remote repository cleanup must be recorded separately; never mark an incident resolved solely because these scans pass.

## If a secret is exposed

1. Do not print, copy, test, or reuse the value.
2. Revoke or rotate it at the provider immediately. Removing it from a file or Git history does not revoke it.
3. Preserve a private local recovery bundle before rewriting history. Never upload that bundle.
4. Remove the material from every reachable ref with a reviewed history-rewrite procedure.
5. Re-run current-tree, history, and production-bundle scans before publishing rewritten refs.
6. Ask collaborators to discard old clones and clone the sanitized repository again.

Report a suspected exposure privately to the repository owner. Do not open a public issue containing the value.

# Repository Security

TaskMan V02 is a browser-only, offline-first PWA. It has no application backend, account system, or server-side secret store. User task data belongs in IndexedDB and in exports explicitly created by the user, not in this repository.

## Secret-handling rules

- Never commit credentials, tokens, passwords, private keys, real environment files, or authenticated request headers.
- Do not place secrets in source code, Markdown, tests, fixtures, logs, screenshots, issue text, or generated assets.
- Environment files are local-only. A tracked `.env.example`, if ever needed, may contain only empty values or obvious placeholders.
- Every variable prefixed with `VITE_` is public: Vite embeds it into the browser bundle. Server credentials must never use that prefix or otherwise enter this frontend project.
- Do not commit real application exports, browser-storage dumps, task data, notes, financial or medical records, or local agent attachments.
- Before every push, run `npm run security:scan`. After a production build, also run `npm run security:scan:dist`.

## If a secret is exposed

1. Do not print, copy, test, or reuse the value.
2. Revoke or rotate it at the provider immediately. Removing it from a file or Git history does not revoke it.
3. Preserve a private local recovery bundle before rewriting history. Never upload that bundle.
4. Remove the material from every reachable ref with a reviewed history-rewrite procedure.
5. Re-run current-tree, history, and production-bundle scans before publishing rewritten refs.
6. Ask collaborators to discard old clones and clone the sanitized repository again.

Report a suspected exposure privately to the repository owner. Do not open a public issue containing the value.

<!--
Thanks for contributing to rolloutkit! Keep PRs small, focused, and atomic.
See AGENTS.md for the full workflow and Definition of Done.
-->

## What & why

<!-- Describe the change and the motivation. Link the issue it addresses. -->

Closes #

## Type of change

- [ ] `feat` — new feature
- [ ] `fix` — bug fix
- [ ] `chore` — tooling / deps / maintenance
- [ ] `ci` — CI/CD change
- [ ] `docs` — documentation only
- [ ] `sec` — security fix / hardening
- [ ] `refactor` / `test` — no behavior change

## Verification (Definition of Done)

<!-- Run each command and paste the ACTUAL observed output. Do not self-certify. -->

- [ ] `pnpm install --frozen-lockfile`
- [ ] `pnpm biome ci .` and `pnpm biome lint .`
- [ ] `pnpm -r typecheck`
- [ ] `pnpm -r test`
- [ ] `pnpm -r build`
- [ ] `pnpm audit --audit-level=high` — no high/critical
- [ ] `gitleaks detect` — no leaks

```
# paste command output here
```

## Security & hygiene checklist

- [ ] No secrets, tokens, `.env`, or local machine paths committed.
- [ ] `pnpm-lock.yaml` committed and unchanged by hand (only via `pnpm install`).
- [ ] No new dependency added without verifying registry origin, maintainer history,
      and MIT-compatible license.
- [ ] No `@ts-ignore` / `biome-ignore` / `eslint-disable` / swallowed exceptions added
      to force green.
- [ ] No tests, checks, or CI steps weakened or skipped.

## Notes for reviewers

<!-- Screenshots for UI changes, migration notes, breaking changes, rollback plan. -->

# AGENTS.md

Canonical guide for AI coding agents and humans working in `rolloutkit`.
This is the **single source of truth**. Tool-specific configs (`.cursor/`, `.claude/`,
etc.) must reference this file, never duplicate it. Keep it under 150 lines.
**Never put secrets, private URLs, or security workarounds here — this file is public.**

## Current state

**Steps 1 and 2 are done:** the pnpm workspace, strict TypeScript, Biome, Vitest,
the pure `packages/evaluator` engine, and the zero-external-dep `packages/sdk`
are live, with CI enforcing every command below plus the runtime-dep check.
`apps/web` (Step 3) lands next.

pnpm is pinned via the `packageManager` field; CI installs it with `pnpm/action-setup`.
The Corepack bundled with Node 22 cannot resolve pnpm 12's native bin — if
`corepack pnpm` fails locally, run `npm install -g pnpm@12.30.1` instead.

## Commands

Run from the repo root with **pnpm** (pinned to `pnpm@12.30.1` via the
`packageManager` field). Node 22 — see `.nvmrc`. Never switch major versions.

| Purpose | Command |
| --- | --- |
| Install (CI-strict) | `pnpm install --frozen-lockfile` |
| Format + lint check | `pnpm exec biome ci .` |
| Lint only | `pnpm exec biome lint .` |
| Typecheck (strict) | `pnpm -r typecheck` |
| Unit + integration tests | `pnpm -r test` |
| Build | `pnpm -r build` |
| Check zero external runtime deps | `node scripts/check-sdk-deps.mjs` |
| Dependency audit | `pnpm audit --audit-level=high` |
| Secret scan (local) | `gitleaks detect --source . --config .gitleaks.toml` |

CI uses `--frozen-lockfile`. **Never hand-edit `pnpm-lock.yaml`.**

## Architecture & boundaries

Layout: `packages/evaluator`, `packages/sdk`, `apps/web` (Step 3, not yet scaffolded).

- **`packages/evaluator` is pure and isomorphic.** Zero Node/DOM deps — no `fs`, `net`,
  `process`, or browser globals. It must behave identically in Node, the browser, and
  edge runtimes. If a change needs I/O, it does not belong here.
- **`packages/sdk` has zero *external* runtime dependencies.** It may depend only on
  `@rolloutkit/evaluator` (`workspace:*`); `scripts/check-sdk-deps.mjs` enforces this
  across the full transitive production graph in CI.
- **Dependency direction:** `apps/web` and `packages/sdk` may depend on
  `packages/evaluator`. `packages/evaluator` depends on nothing. No circular imports.
- **Drizzle migrations are frozen once applied.** Never hand-edit a committed/applied
  migration; generate a new one instead.
- **Never hand-edit generated output:** `node_modules/`, `dist/`, `.next/`, `coverage/`.

## Hard prohibitions

- **Don't** use `@ts-ignore`, `@ts-expect-error` (without a stated reason),
  `biome-ignore`, or `eslint-disable` to silence errors. **Instead:** fix the root
  cause, or add a narrow, justified ignore with a reason. **Because:** silent
  suppression hides real bugs and rots the codebase.
- **Don't** swallow exceptions (empty `catch {}`). **Instead:** handle, log with
  context, or rethrow. **Because:** swallowed errors make outages invisible.
- **Don't** weaken, skip, or delete tests or CI checks to go green. **Instead:** fix
  the root cause. **Because:** green-but-broken CI is worse than red.
- **Don't** commit secrets, tokens, `.env`, or local machine paths. **Instead:** use
  `.env.example` placeholders. **Because:** this repo is public and history is permanent.
- **Don't** add a dependency without verifying it exists on the official registry, has a
  legitimate maintainer history, and a license compatible with MIT. **Because:**
  supply-chain risk.

## Git & PR rules

- Never commit directly to `main`. One focused branch per logical task:
  `feat/…`, `fix/…`, `chore/…`, `sec/…`, `ci/…`, `docs/…`.
- One coherent change per commit, using **Conventional Commits**:
  `feat:`, `fix:`, `chore:`, `ci:`, `docs:`, `sec:`, `test:`, `refactor:`.
- Inspect before staging: run `git status` and `git diff` first. Never blindly
  `git add -A` when untracked scratch/log/config files exist.
- Never use `--no-verify`, never force-push a shared branch, never amend/rebase
  already-pushed commits.
- Open a PR per branch, fill in the template, and wait for green CI + review.

## Definition of Done

A PR is **done** only if, from a clean checkout, all of the following pass with no
skips and no suppressions — and you report the actual observed output:

1. `pnpm install --frozen-lockfile`
2. `pnpm exec biome ci .` (format + lint + assist)
3. `pnpm -r typecheck`
4. `pnpm -r test`
5. `pnpm -r build`
6. `node scripts/check-sdk-deps.mjs` — zero external runtime deps
7. `pnpm audit --audit-level=high` — no high/critical findings
8. `gitleaks detect` — no leaks

If a check fails, fix the root cause. Never weaken the check.

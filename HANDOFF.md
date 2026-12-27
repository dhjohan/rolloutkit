# HANDOFF.md

State-of-the-project snapshot for whoever (or whatever) picks up `rolloutkit` next.
**Last updated: 2026-12-27** against `main` @ `d6169a7`.

Rules, commands, and the Definition of Done live in **`AGENTS.md` — read it first; it
is the single source of truth.** This file only tracks *state*, *next steps*, and
handoff-specific gotchas, so it never drifts into duplicating AGENTS.md.

## What this is

`rolloutkit` is a real-time feature-flag and rollout platform (MIT, solo maintainer
@dhjohan, public repo, GitHub issues disabled — track work via PRs).

## Current state (verified 2026-12-27)

- **Step 1 (toolchain bootstrap) is DONE and merged.** PR #2 (`feat/step1-toolchain`,
  rebase-merged 2026-12-26T20:23Z); the remote branch was deleted after merge. There
  are **no open PRs**.
- `main` tip: `d6169a7` — *chore: enforce LF line endings via .gitattributes*.
- **CI is green on `main`**: CI (lint/typecheck/test/build/audit) and Secret Scan
  (gitleaks) both passed on the latest push to `main` (2026-12-26).
- Local checkout synced on 2026-12-27: `main` fast-forwarded to `d6169a7`, and this
  doc landed via the `docs/handoff` branch. **Always start from an up-to-date `main`:**
  `git checkout main && git pull --ff-only`, then branch.

## What exists today

### Monorepo & toolchain

- pnpm workspaces (`packages/*`, `apps/*` — `apps/` not created yet).
  pnpm pinned to **12.30.1** via `packageManager`; Node **22** (`.nvmrc`).
- TypeScript **7.1.2**, strict + `noUncheckedIndexedAccess`, ES2022/ESNext,
  `moduleResolution: Bundler` (`tsconfig.base.json`).
- Biome **2.6.12** for format/lint/assist (2-space, 100 cols, double quotes;
  `*.md` excluded). Vitest **5.1.2** for tests.
- Root scripts are Biome helpers only (`lint`, `format`, `check`, …); per-package
  scripts are `build` / `typecheck` / `test`.

### `packages/evaluator` (`@rolloutkit/evaluator`, private, ESM, zero runtime deps)

Pure, isomorphic feature-flag bucketing — no Node/DOM APIs, no I/O
(only `TextEncoder` + `Math.imul`), so it behaves identically in Node, browsers,
and edge runtimes. Public API (`src/index.ts`):

- `murmur3_32(input, seed = 0)` — unsigned 32-bit MurmurHash3 (x86_32) of a UTF-8 string.
- `bucketFor(flagKey, salt, targetingKey)` — deterministic bucket in
  `[0, BUCKET_COUNT)`; per-flag salt prevents cross-flag correlation.
- `BUCKET_COUNT = 10_000` — 0.01% granularity; bucketing is monotonic, so raising a
  rollout percentage only ever ADDS users (never flicks already-enabled users off).

7 Vitest tests cover determinism, range, salt sensitivity, and a ±0.5% uniformity
check over 100k users (deterministic — cannot flake). Design rationale is in the
header comment of `src/hash.ts`.

### CI & supply chain (`.github/workflows/`)

- `ci.yml` — Biome `ci`, `pnpm -r typecheck`, `pnpm -r test`, `pnpm -r build`,
  `pnpm audit --audit-level=high`. Runs on PRs + pushes to `main`.
- `secret-scan.yml` — gitleaks **8.30.1**, pinned by SHA + checksum-verified binary,
  full-history scan (`fetch-depth: 0`), `--redact`.
- All actions SHA-pinned; least-privilege `permissions: contents: read`;
  `concurrency` cancels in-progress runs. pnpm is installed via `pnpm/action-setup`
  (reads `packageManager`) — **Corepack is deliberately not used** (see gotchas).
- Dependabot (`.github/dependabot.yml`): npm + github-actions, weekly, **7-day
  cooldown**; minor/patch updates grouped, majors separate; Actions pins are bumped
  together with their version comments.

### Governance & guardrails

- `AGENTS.md` — canonical agent/human guide (commands, boundaries, prohibitions,
  DoD). `SECURITY.md` — private vulnerability reporting via GitHub advisories.
  `CODEOWNERS` — @dhjohan owns everything. PR template present.
- `.pre-commit-config.yaml` — **opt-in** local gitleaks hook
  (`pip install pre-commit && pre-commit install`); the default hook needs Go on
  PATH (alternatives: `gitleaks-docker`, `gitleaks-system`). CI + GitHub push
  protection are the authoritative enforcement.
- `.gitattributes` — `* text=auto eol=lf` (keeps Windows checkouts LF so Biome
  doesn't flag CRLF locally).
- `.env.example` — placeholders only; previews the intended web-app stack (see
  Next steps).

## Next steps (per AGENTS.md target layout)

1. **Step 2 — `packages/sdk`**: zero *runtime* dependencies, enforced in CI (a
   transitive dep is a build failure). May depend on `packages/evaluator`; the
   evaluator must keep depending on nothing.
2. **Step 3 — `apps/web`**: not scaffolded yet. `.env.example` anticipates:
   Neon Postgres with two URLs — a **direct** `DATABASE_URL` for LISTEN/NOTIFY
   (SSE hub; transaction-mode poolers break LISTEN/NOTIFY) plus a pooled
   `DATABASE_URL_POOLED` for queries — `SESSION_SECRET` (32-byte hex), `PORT=3000`.
   AGENTS.md anticipates Next.js (`.next/`) and Drizzle (migrations frozen once
   applied). Nothing here is committed code yet — treat as direction, not fact.

## Gotchas & watch items

- **Corepack + Node 22 cannot resolve pnpm 12's native bin.** If `corepack pnpm`
  fails locally, run `npm install -g pnpm@12.30.1` (also noted in AGENTS.md and a
  comment in `ci.yml`).
- **Never hand-edit `pnpm-lock.yaml`**; CI installs with `--frozen-lockfile`.
- Dependabot's one failed run (2026-12-23, "/package.json not found") happened
  because the manifest wasn't on `main` yet at that moment — resolved by the Step 1
  merge. If the next weekly run stays green, ignore the red X in the history.
- Windows checkouts: `.gitattributes` forces LF; don't fight it with
  `core.autocrlf` overrides.

## Verification log (2026-12-27, local, Windows)

Re-ran on the `docs/handoff` branch (tree identical to `origin/main` plus this doc,
which Biome ignores):

| Check | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` | exit 0 — lockfile up to date |
| `pnpm exec biome ci .` | exit 0 — 14 files checked, no fixes |
| `pnpm -r typecheck` | exit 0 |
| `pnpm -r test` | exit 0 — 7/7 tests passed (Vitest 5.1.2) |
| `pnpm -r build` | exit 0 |
| `pnpm audit --audit-level=high` | exit 0 — "No known vulnerabilities found" |
| CI + Secret Scan on `main` (GitHub) | success, 2026-12-26 |

`gitleaks detect` is not installed on the local machine; it is enforced in CI
(Secret Scan workflow, full history) and green there and on every PR.
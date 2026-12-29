# ARCHITECTURE.md

How `rolloutkit` is structured, and why. This file covers **structure and design
decisions**. Commands, rules, and the Definition of Done live in **`AGENTS.md`** —
the single source of truth. This file deliberately does not restate them; where a
boundary rule appears below, it is explained, not re-declared.

## What rolloutkit is

A real-time feature-flag and rollout platform (MIT). Flag definitions live in a
Postgres database; changes propagate to connected clients over SSE; and the
enabled/disabled decision for any user is made by one deterministic engine that
runs identically on the server, in the browser, and at the edge — so a user's
state never depends on *where* it was evaluated.

## Repository layout

```
rolloutkit/
├── packages/
│   └── evaluator/               # @rolloutkit/evaluator — shipped
│       ├── src/                 #   hash.ts + index.ts (the public API)
│       ├── test/                #   Vitest suites
│       ├── tsconfig.json        #   typecheck config (src + test, noEmit)
│       └── tsconfig.build.json  #   emit config (src → dist, .d.ts + maps)
├── apps/                        # (planned) web app — not scaffolded yet
├── .github/
│   ├── workflows/               # ci.yml, secret-scan.yml
│   ├── CODEOWNERS
│   ├── dependabot.yml
│   └── PULL_REQUEST_TEMPLATE.md
├── AGENTS.md                    # canonical rules, commands, DoD — read first
├── SECURITY.md                  # private vulnerability reporting
├── .env.example                 # placeholders only; never commit real values
├── biome.json                   # format + lint + assist config
├── tsconfig.base.json           # strict TypeScript baseline
├── pnpm-workspace.yaml          # packages/* and apps/*
└── package.json                 # workspace root; pnpm pinned via packageManager
```

## The three layers

| Layer | Home | Responsibility | Status |
| --- | --- | --- | --- |
| Evaluation engine | `packages/evaluator` | Pure, isomorphic, deterministic flag bucketing | **Shipped** |
| Client/server SDK | `packages/sdk` | Typed client API for consuming flags | Planned (Step 2) |
| Control plane + UI | `apps/web` | Auth, flag CRUD, SSE fan-out, dashboard | Planned (Step 3) |

## Dependency rules

`AGENTS.md` states the allowed directions; this is how they show up in the graph
and why they exist:

```mermaid
flowchart TD
    web["apps/web (planned)"] --> sdk["packages/sdk (planned)"]
    web --> evaluator["packages/evaluator (shipped)"]
    sdk --> evaluator
```

- **The evaluator depends on nothing.** The core stays auditable and portable;
  anything that needs I/O would drag a runtime assumption into code that must run
  everywhere.
- **The SDK has zero *runtime* dependencies**, enforced in CI — a transitive dep
  is a build failure. This limits supply-chain blast radius and bundle size for
  every consumer of the SDK.
- **No circular imports, ever.** Arrows point one way: web → sdk → evaluator.

## `packages/evaluator` (shipped)

Pure feature-flag bucketing with no I/O. It relies only on `TextEncoder` and
`Math.imul`, which behave identically in Node, browsers, and edge runtimes —
that is the **isomorphism contract**: if a change needs I/O or a platform API,
it does not belong here (see `AGENTS.md`).

Public API (`src/index.ts`):

| Export | Purpose |
| --- | --- |
| `murmur3_32(input, seed?)` | Unsigned 32-bit MurmurHash3 (x86_32) of a UTF-8 string |
| `bucketFor(flagKey, salt, targetingKey)` | Deterministic bucket in `[0, BUCKET_COUNT)` |
| `BUCKET_COUNT` | `10_000` — bucket granularity |

Design decisions and their rationale:

1. **MurmurHash3 for bucketing.** Dependency-free, fast, and stable across
   processes and runtimes — unlike hash randomization or iteration-order
   dependence, the same input always yields the same bucket everywhere.
2. **Per-flag salt.** The hash input is `flagKey:salt:targetingKey`. Without the
   salt, two flags at the same percentage would select the *same* users; the
   salt decorrelates independent rollouts. A test asserts salt sensitivity.
3. **Monotonic ramp.** A user is enabled when `bucket < threshold`. Raising a
   rollout percentage only ever *adds* users at the top of the range —
   already-enabled users are never flicked off. This product guarantee falls
   directly out of pure bucketing; it is not a separate mechanism.
4. **`BUCKET_COUNT = 10_000`.** 0.01% granularity — fine enough for careful
   rollouts, small enough for integer math and human-readable percentages.

Tests (`test/hash.test.ts`) cover determinism, range, salt sensitivity, and a
uniformity check over 100k users. All statistical assertions use fixed inputs,
so they are deterministic and cannot flake.

## `packages/sdk` (planned — Step 2)

Zero runtime dependencies (enforced in CI, transitive included). May depend on
`packages/evaluator`; the evaluator must keep depending on nothing. Will expose
the typed client surface for fetching flag snapshots and evaluating flags
locally with the evaluator engine.

## `apps/web` (planned — Step 3)

Not scaffolded yet. `.env.example` and `AGENTS.md` anticipate the shape — treat
as direction, not fact:

- **Next.js** web app with Drizzle ORM over **Neon Postgres**; Drizzle migrations
  are frozen once applied (generate a new migration instead of editing).
- **Two database connections on purpose:**
  - a **direct** (non-pooled) URL for `LISTEN/NOTIFY` — transaction-mode poolers
    break `LISTEN/NOTIFY`, so the SSE hub must hold a direct connection;
  - a **pooled** URL for ordinary queries, where PgBouncer transaction mode is fine.
- **Session cookies** signed with `SESSION_SECRET` (32-byte hex).

Real-time flow this enables (planned):

1. An operator changes a flag in the UI; the API writes it via the pooled connection.
2. Postgres fires `NOTIFY`; the SSE hub (direct connection) receives it.
3. The hub pushes the new flag snapshot to connected browsers over SSE.
4. The SDK re-evaluates locally using the evaluator — deterministic bucketing
   means percentage rollouts need no per-user server round-trip.

## Cross-cutting conventions

- **Toolchain pinning.** pnpm via the `packageManager` field; Node 22 (`.nvmrc`).
  Never switch major versions. CI installs with `--frozen-lockfile`; the lockfile
  is never hand-edited.
- **Strict TypeScript.** `tsconfig.base.json`: `strict`, `noUncheckedIndexedAccess`,
  `noImplicitOverride`, `isolatedModules`, ES2022, `moduleResolution: Bundler`.
- **Two-tsconfig pattern per package.** `tsconfig.json` typechecks `src` + `test`
  with `noEmit`; `tsconfig.build.json` emits `dist/` (JS + declarations + source
  maps) from `src` only. New packages should follow this split.
- **Package shape.** ESM-only (`"type": "module"`), `sideEffects: false`, an
  `exports` map with a `types` condition, `files: ["dist"]`.
- **Biome** for format/lint/assist (2-space indent, 100 cols, double quotes);
  `*.md` files are excluded.
- **Vitest** per package, tests under `test/`.
- **LF everywhere.** `.gitattributes` forces `eol=lf` so Windows checkouts don't
  trip Biome's CRLF detection.

## Supply-chain posture

- All GitHub Actions are SHA-pinned; workflows run least-privilege
  (`contents: read`) with `concurrency` cancel-in-progress.
- `secret-scan.yml` runs gitleaks over **full history**, with a pinned version
  and checksum-verified binary.
- Dependabot runs weekly with a **7-day cooldown**; minor/patch updates are
  grouped, majors stay separate for review.
- `pnpm audit --audit-level=high` gates every CI run.

## Where new code belongs

| If it… | Goes in |
| --- | --- |
| Must run in browser/edge and does no I/O | `packages/evaluator` |
| Needs Node/DOM APIs, I/O, or platform services | `apps/web` (or a future package) — **never** the evaluator |
| Is a consumer-facing API with zero runtime deps | `packages/sdk` |
| Touches the database, auth, or UI | `apps/web` |

When in doubt: the evaluator is the innermost, most constrained layer. Code can
always move outward as it gains dependencies; it can never move inward.

## Related documents

- **`AGENTS.md`** — commands, boundaries, prohibitions, Definition of Done. Read first.
- **`SECURITY.md`** — how to report vulnerabilities privately.
- **`.env.example`** — the intended environment surface (placeholders only).
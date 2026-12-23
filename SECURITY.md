# Security Policy

`rolloutkit` is a real-time feature-flag and rollout platform. We take security — and
the security of anyone deploying it — seriously.

## Reporting a vulnerability

**Please do NOT report security vulnerabilities through public GitHub issues, pull
requests, or discussions.** Public disclosure before a fix puts every downstream user
at risk.

Instead, report privately through GitHub's **private vulnerability reporting**:

1. Open the repository's **Security** tab.
2. Click **"Report a vulnerability"**. This opens a private draft security advisory
   visible only to you and the maintainers.
   Direct link: <https://github.com/dhjohan/rolloutkit/security/advisories/new>

If private vulnerability reporting is not yet enabled for this repository, email the
maintainer via their GitHub profile (<https://github.com/dhjohan>) and reference this
policy — do not file a public issue.

### What to include

- A clear description of the vulnerability and its impact.
- Detailed steps to reproduce (a proof-of-concept is very helpful).
- The affected version / commit SHA and deployment configuration.
- Any known workaround.

### What to expect

- **Acknowledgement:** within 72 hours.
- **Triage & severity assessment:** within 7 days.
- **Fix or mitigation timeline:** agreed during triage; critical issues are prioritized.
- We may ask you to confirm the fix before public disclosure. We'll credit you in the
  advisory unless you prefer to remain anonymous.

## Scope

**In scope:** the `rolloutkit` application, its SDK, evaluation/bucketing logic,
authentication & session handling, RBAC, the snapshot/SSE APIs, and dependency
supply-chain issues affecting this repo.

**Out of scope:** vulnerabilities in third-party services this project deploys to
(e.g. hosting or database providers) — report those to the vendor. Reports from
automated scanners without a reproducer may be deprioritized.

## Supported versions

| Version | Supported |
| --- | --- |
| `main` (pre-release) | ✅ |
| Tagged releases | ✅ (latest only) |

This project is pre-1.0; only the latest state of `main` and the most recent tagged
release receive security fixes.

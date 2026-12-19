# Security Audit — v3.0.0-rc.1 (2026-12-19)

Scope: full repository audit before implementation (Phase 1), then hardening (Phase 2).

## Findings and fixes
- Provider URL accepted any HTTPS host including cloud metadata/private ranges → SSRF validation added, private/metadata hosts blocked, credentials in URL rejected.
- AI prompts embedded contributor content directly → untrusted-content wrapping + prompt-injection pattern detection added.
- Secret redaction missed JWTs, cloud/npm/PyPI/payment tokens and basic-auth URLs → patterns added with tests.
- Sensitive paths missed .envrc, *.tfvars, service-account JSON, .git/config, auth.json → added.
- Privileged workflow: verified no contributor checkout/execution; actions SHA-pinned; least-privilege permissions kept.
- AI findings: exact added-line validation, schema validation, adjudication votes, speculative findings never publishable.
- Logging: structured logs drop secret/diff/body fields and redact values.

## Residual risks / NOT TESTED
- Live AI provider behaviour depends on the maintainer-configured provider; not tested with production keys in this RC.
- DNS-rebinding TOCTOU on provider hostnames cannot be fully prevented at URL-validation layer; use reputable provider hosts.
- Node 20/22 verified via CI matrix on the PR, local run was Node 24.

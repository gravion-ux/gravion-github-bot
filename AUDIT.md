# Gravion Bot v2 — Debug & Readiness Audit

**Audit date:** 19 December 2026  
**Audited artifact:** local `gravionbot-v2` release-candidate source tree and ZIP  
**Verdict:** **Release candidate / staging pilot ready; not yet proven production-ready.**

## Checks completed

| Check | Result |
|---|---|
| JavaScript syntax (`node --check` for all 7 source modules) | PASS |
| Automated Node test suite | PASS — 30/30 |
| Workflow/action YAML parsing | PASS |
| JSON configuration/package parsing | PASS |
| Release ZIP integrity | PASS |
| No runtime npm dependencies declared | PASS |
| Privileged workflow does not checkout or execute contributor PR code | PASS — static inspection |
| PR inline findings constrained to added lines | PASS — unit/integration test |
| PR review anchored to analyzed head SHA | PASS — added and tested in this audit |
| Issue/merge/CI user-controlled text sanitized before comments | PASS — added and tested in this audit |
| Sensitive cloud/SSH/container credential paths excluded from AI diff context | PASS — added and tested in this audit |
| Configurable sweep/review limits hard-capped | PASS — added and tested in this audit |

## Findings fixed during this audit

1. Inline PR reviews were not explicitly anchored to the head SHA used for analysis. `commit_id: pr.head.sha` is now sent with the review.
2. GitHub issue titles and CI workflow/job/step names could contain user-controlled mentions or raw HTML. These values are now neutralized before comments.
3. Additional secret-bearing paths (`.aws`, `.ssh`, `.kube`, `.docker`, Terraform state and more private-key formats) are now excluded from AI review context.
4. Model confidence values outside `0..1` are now rejected; review categories are constrained before publication.
5. Repository configuration could raise sweep and inline-review limits excessively. Hard caps now bound stale reminders, sweep items, review files and inline findings.

## Not verified in this environment

- No live GitHub Actions runner execution was available. YAML parsing and static inspection do not prove runner-level behaviour or actual GitHub permissions.
- No live GitHub API smoke test was performed against a staging repository.
- No live compatible provider was called. Model quality, provider compatibility, latency, costs and retention behaviour remain unverified.
- The action has not been merged/published as a reviewed release tag. The sample caller currently references `@main`; change this to a reviewed release tag or, preferably, the full commit SHA after publishing.
- The verifier uses the primary model when `GRAVION_AI_VERIFIER_MODEL` is not configured. Configure a genuinely separate verifier model for stronger independent review.
- `actionlint` was not installed in the local validation environment; YAML was parsed, but GitHub-specific workflow schema validation was not run.

## Deployment decision

Do **not** enable this across production repositories yet. First publish the bundle through a reviewed PR, pin the public action reference to the resulting commit SHA, and run a low-risk staging smoke test covering issue opened, PR opened/synchronize, CI workflow completion, scheduled sweep, and AI-provider timeout/failure behaviour. Keep AI disabled until the provider's data-sharing terms are approved.

The existing repository `main` branch was not modified by this audit. This report describes the local release-candidate bundle only.

## v2.1.0 production-readiness audit (19 December 2026)

Branch `fix/production-readiness-v2-1`, prepared as a pull request; not merged, no release published.

| Check | Result |
|---|---|
| Full repository inspection (README/AUDIT/UPGRADE_NOTES/action.yml/src/workflows/tests/package) | Done before editing |
| Sweep feature-toggle bug | Confirmed and fixed: sweep ignored `features.welcomes`/`features.labels`; regression tests added |
| `pull_request_target` opened/reopened/synchronize/closed | Added to live + example workflows; contributor code never checked out/executed |
| Checkout hardening | Full-SHA pin (verified against upstream tag), default branch only, `persist-credentials: false`, `fetch-depth: 1`, `uses: ./` |
| AI failure handling | 429 + `Retry-After`, timeout, 5xx, invalid/malformed JSON, keyword fallback, key never in errors — unit tested with mocks |
| Duplicate AI review | Marker check moved before any provider call — regression tested |
| Tests | 42/42 pass locally (`npm ci` + `npm test` + syntax checks) |
| YAML/JSON validation | Parsed locally; workflow schema not validated by actionlint (not installed) |
| Dependency audit | `npm audit`: 0 vulnerabilities (no runtime dependencies) |
| Hardcoded credentials | None found by pattern scan of the tree |

### Honest limitations

- `pull_request_target` was observed blocked/failing at startup on some public repositories in December 2026. The scheduled sweep remains as fallback; instant PR greetings are therefore not guaranteed everywhere.
- No live AI provider was called for v2.1.0. Provider behaviour is mock-tested only; do not treat any provider as production-ready without a staging smoke test.
- Live GitHub Actions behaviour of the new event triggers is proven only after this PR's CI and a post-merge smoke test on a low-risk repository.

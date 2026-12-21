# Changelog

## v3.7.1 — 2026-12-21

- Changelog now records the v3.7.0 release, which shipped without an entry.
- Added `CODE_OF_CONDUCT.md`.

## v3.7.0 — 2026-12-20

- Path labels, CODEOWNERS reviewer suggestions, stale-audience detection, type-risk checks, and `init`/`doctor` commands.
- 361 tests.

## v3.6.0 — 2026-12-20

- Semantic signature index (`src/signatures.js`): function signatures with
  parameters/defaults/rest/types/return type, plain-call graph, and
  import-linked arity-risk detection with exact evidence. Wired into the
  repo index, PR review context/risk and the local CLI.
- Real-repo precision fixes from measuring own-repo diffs: sample/docs/
  data paths keep only the secret rule, regex-literal stripping so rule
  definitions do not self-match, SQL rule requires SELECT..FROM /
  UPDATE..SET shape, fixture-secret and secret-scan-workflow guards.
  Measured corpus: 39 false positives → 0, benchmark recall unchanged.
- Editor extension 0.2.0 publish-ready pack: manifest metadata, icon,
  license, changelog, reproducible `.vsix` builder
  (`npm run package:extension`, Node built-ins only).
- 350 tests (14 new semantic/precision tests), benchmark 52 cases.

## v3.5.0 — 2026-12-20

- Large-PR limits: risk-prioritization before the file cap (default 300,
  max 1000), adaptive per-file diff budget, character+file AI chunking
  (`limits.maxAiChunks` default 12, max 24), per-chunk repo context.
- Severity-first findings cap with honest overflow summary by severity in
  PR comments and CLI; caps configurable (`maxInlineFindings` to 100,
  new `maxScanFindings` default 50 to 200, CLI `--max-findings`).
- Skipped files listed in a collapsible PR-comment section with reasons.
- GitHub API retries honour `Retry-After` (capped at 10s).
- 336 tests (8 new production regression tests).

## v3.4.0 — 2026-12-20

- Full repo index on the PR review path (bounded tree/contents fetch,
  blast radius + callers, `features.repoIndex`).
- Scan expanded 18 → 26 rule classes with false-positive guards and
  inline `gravion-ignore` suppression; benchmark fixture 50 cases,
  precision/recall 1.0 on the fixture.
- Weekly maintainer digest issue (`features.weeklyDigest`, idempotent).
- CLI SARIF output (`--format sarif`).
- Security: numeric-IP SSRF forms blocked, wider secret redaction,
  Windows drive paths rejected.
- Guide, FAQ and comparison docs.

## v3.3.0 — 2026-12-20

- Bounded repo index (symbols, import graph, callers) with transitive
  blast-radius reporting in the local CLI review.
- Custom review rules from `.gravion.json` (`review.customRules`), validated
  with ReDoS-shape rejection and bounded counts; wired into PR review scan
  and the local CLI (`features.customRules`).
- Editor extension skeleton in editors/vscode: runs the local CLI on the
  working-tree diff, findings as diagnostics; mapping unit-tested.
- Live provider smoke test verified against a real provider endpoint.

## v3.2.0 — 2026-12-20

- Repo-context review: imports, defined symbols, callers via code search and
  recent per-file history join the review and verification prompts
  (`features.repoContext`, bounded, degrades to diff-only on API failure).
- One-click suggested fixes on deterministic findings (TLS verification,
  debug mode, weak hash, innerHTML sink) as GitHub suggestion blocks;
  secret-bearing or judgement-call lines never get a guessed fix
  (`features.suggestedFixes`).
- Local CLI: `gravion review` reviews a unified diff from stdin or a file
  with scan, risk, local caller context and suggested fixes; text/JSON
  output, `--fail-on` exit codes. No GitHub or network needed.
- action.yml inputs/env indentation repaired and Marketplace branding
  added; listing pack in docs/marketplace-listing.md.
- README badges, 30-second local demo, package metadata (bin, keywords).


## v3.1.0 — 2026-12-20

- Review profiles now change runtime behaviour: confidence threshold, diff
  budget, chunk size, verifier and adjudication passes, security-only filter.
- Verification is genuine: local predictions are never auto-approved; only
  deterministic scan corroboration on the same line verifies them. Deep and
  security profiles run a second independent verification pass.
- Large PRs: risk-based file prioritisation, chunked provider calls, explicit
  skipped-file list and incomplete-coverage reporting.
- Findings carry evidence, impact and recommendation; duplicate detection
  merges reworded same-line and near-line duplicates.
- Provider: fallback model, token/latency/cost tracking, response size cap,
  redirect blocking, bounded concurrency.
- Dashboard: review profile is preserved and selectable; generated workflow
  includes the discussion trigger and `discussions: write` permission only
  when the feature is on; default ref updated to v3; workflow YAML validator.
- Discussions welcome is idempotent (marker check before posting).
- Security: markdown link/image injection neutralised in bot comments,
  dependency summary versions sanitised, private-host false positive fixed,
  repository path validation for diff files.
- Benchmark: `npm run benchmark` (deterministic scan + local classifier).

- Gravion local provider added in learning/shadow mode by default: scores diffs and records aggregate `gravion_shadow_score` metadata for training, never posts findings; hosted provider does the real review. Local posting requires explicit `GRAVION_LOCAL_MODE=active` opt-in.
- Useful-only audit: dead modules wired into runtime or removed.

## v3.0.0 — 2026-12-19

- Security: SSRF provider-URL validation, prompt-injection detection, untrusted-content wrapping, expanded secret redaction and sensitive paths.
- Review: profiles, adjudication, scoring, finding classification, exact added-line validation helpers.
- Automation, providers, GitHub API reliability, observability modules added (backward compatible).
- Dashboard repository overview; config validation; new feature toggles (all bounded, opt-in where noisy).
- Tests 152 → 291; CI Node 20/22/24 matrix.
- Migration: see UPGRADE_NOTES.md. No breaking config changes; existing .gravion.json keeps working.

## v2.2.0 — 2026-12-19

- Deterministic added-line security scan (no AI needed): dynamic eval, shell/SQL
  string building, XSS sinks, disabled TLS verification, weak crypto, insecure
  randomness, wildcard CORS, possible hardcoded secrets (category only, values
  never echoed), SSRF-prone fetches, sensitive-path changes. 0-100 score,
  inline findings on real added lines, one summary per head SHA.
  Toggle with `features.securityScan`.
- Dry-run mode (`"dryRun": true`): intended comments/labels are reported,
  nothing is posted. Safe first run on a new repository.
- Sweep comment cap `limits.maxCommentsPerRun` (default 10, hard cap 50).
- Tests 42 -> 51.
- Maintainer slash commands (`/gravion scan|sweep|summary|stale|help`) via
  `issue_comment`, restricted to OWNER/MEMBER/COLLABORATOR associations.
  Toggle with `features.commands`.
- Config dashboard (`docs/dashboard.html`): standalone config builder +
  workflow generator; `src/dashboard.js` builds validated config/workflow.
- Fixes found by new tests: `credentials.json`/`secrets.json` now count as
  sensitive paths; missing `Retry-After` header no longer means 0ms wait.
- Tests 51 -> 152.


## 2.1.0 — Production Readiness

- Automatic PR events: `pull_request_target` opened/reopened/synchronize/closed in the live and example caller workflows, with the scheduled sweep kept as fallback (some public repositories see `pull_request_target` blocked at startup — observed December 2026).
- Fixed sweep feature toggles: `features.labels` controls size labels and `features.welcomes` controls PR welcomes and merged thank-you comments in the sweep and on the closed event; disabled features make no related GitHub API calls.
- Secure live workflow: `actions/checkout` pinned to a verified full commit SHA, trusted default branch only, `persist-credentials: false`, `fetch-depth: 1`, local composite action via `uses: ./`. Contributor code is never checked out or executed.
- AI hardening: rate-limit handling honoring `Retry-After`, timeout and invalid/malformed response handling, safe error messages that never include the API key, keyword fallback, and duplicate-review prevention before any provider call.
- Tests expanded 30 → 42 with regression coverage for PR events, toggles, duplicates, AI failures, missing credentials, invalid config, GitHub API errors, and owner/bot exclusions.
- `package-lock.json` added so `npm ci` works; package version 2.1.0.

## 2.0.0 — Gravion Intelligence Upgrade

- Added optional compatible AI provider support with secure HTTPS transport, request timeouts, bounded retries, and structured JSON responses.
- Added AI issue triage with existing-label allow-listing, summary, priority hint, and missing-information questions.
- Added PR risk scoring and bounded diff analysis via GitHub APIs.
- Added two-pass AI review with optional separate verifier model, confidence thresholds, and strict added-line/path validation for inline comments.
- Added CI failure reports based on workflow/job/step metadata, with clearly labelled AI hypotheses and no fabricated log analysis.
- Added secret-path exclusion and token/private-key redaction before model requests.
- Added per-repository `.gravion.json` configuration and operational limits.
- Packaged Gravion Bot as a public composite GitHub Action; consumer repositories can call it directly without a cross-repository checkout or PAT.
- Hardened Actions workflows with explicit least-privilege permissions, concurrency, timeouts, and full-SHA action pins.
- Preserved deterministic community welcomes, size labels, merge thanks, related issue hints, and rate-limited stale reminders.
- Added modular tests for AI, configuration, triage, CI, review validation, and secret handling.

## 1.x — Community Helper

- Contributor welcomes, keyword label suggestions, first-contribution greetings, merge thank-you comments, stale reminders, PR size labels, duplicate issue hints, and CI summaries.

## v3.1.0 — 2026-12-20

- Review profiles now change runtime behaviour: confidence threshold, diff
  budget, chunk size, verifier and adjudication passes, security-only filter.
- Verification is genuine: local predictions are never auto-approved; only
  deterministic scan corroboration on the same line verifies them. Deep and
  security profiles run a second independent verification pass.
- Large PRs: risk-based file prioritisation, chunked provider calls, explicit
  skipped-file list and incomplete-coverage reporting.
- Findings carry evidence, impact and recommendation; duplicate detection
  merges reworded same-line and near-line duplicates.
- Provider: fallback model, token/latency/cost tracking, response size cap,
  redirect blocking, bounded concurrency.
- Dashboard: review profile is preserved and selectable; generated workflow
  includes the discussion trigger and `discussions: write` permission only
  when the feature is on; default ref updated to v3; workflow YAML validator.
- Discussions welcome is idempotent (marker check before posting).
- Security: markdown link/image injection neutralised in bot comments,
  dependency summary versions sanitised, private-host false positive fixed,
  repository path validation for diff files.
- Benchmark: `npm run benchmark` (deterministic scan + local classifier).

- Useful-only audit (see PR): dead code removed, useful modules wired into runtime.

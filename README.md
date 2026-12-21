# Gravion Bot v3.7

**An agent you can trust with your repository.** Most review bots ask you to
believe their comments. Gravion Bot shows its evidence instead: every finding
carries file/line proof, every claim is gated by import evidence, duplicates
are guarded by markers, and anything past the findings cap is reported as an
honest overflow count — never silently hidden.

**A safety-first GitHub automation system with optional AI issue triage, two-pass pull-request review, and CI failure diagnosis.** Runs inside GitHub Actions; no always-on server is required. It runs in production across the author's own 68 repositories, with 361 tests and a 52-case benchmark at precision/recall 1.0 on the fixture.

[![CI](https://github.com/gravion-ux/gravionbot/actions/workflows/ci.yml/badge.svg)](https://github.com/gravion-ux/gravionbot/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/gravion-ux/gravionbot)](https://github.com/gravion-ux/gravionbot/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-20%20%7C%2022%20%7C%2024-brightgreen.svg)](package.json)

## What is new in v3.7

- **Path-based PR labels:** changed paths map to `documentation` / `tests` / `ci` / `dependencies` / `security` labels — only labels that already exist in your repo are applied, never new clutter. Toggle `features.pathLabels` (on by default).
- **CODEOWNERS reviewer suggestions:** owners of the touched paths (last matching pattern wins, author and bots excluded) are named in the welcome comment and, with `features.reviewerSuggestions` on, requested as reviewers idempotently.
- **Stale PR nudges go to the right audience:** a PR waiting on requested reviewers nudges the reviewers, not the author; drafts never nudge. Monthly marker keeps it to one nudge per month.
- **Type-aware review step:** literal arguments that contradict a declared parameter type (`greet(42)` where `name: string`) are reported as type risks with file/line evidence — same import-evidence precision gate as arity risks; union/`any` types never claim.
- **Easier setup:** `gravion init` writes a starter `.gravion.json` (never overwrites without `--force`); `gravion doctor` checks config validity, caller workflow, CODEOWNERS and Node version in one pass. CLI text output now opens with a severity summary.
- **Bigger real-repo precision corpus:** last-commit diffs across 67 sibling repositories (187 files) produced 5 findings, all true `innerHTML` sinks, 0 false positives after one fixture-secret guard fix.
- 361 tests, benchmark fixture 52 cases, precision/recall 1.0 on the fixture.

## What was new in v3.6

- **Semantic signature index:** the repo index now extracts function signatures (parameters, defaults, rest, types, return type) and a plain-call graph. Calls whose argument count cannot satisfy the single known definition are reported as arity risks with exact file/line evidence — only when the caller actually imports the defining file, so same-named builtins elsewhere never produce a claim. Signatures and arity risks reach the PR review context, the risk score and the local CLI.
- **Real-repo precision pass:** measured on this project's own recent diffs plus sibling repositories, every false positive was traced and fixed — benchmark/sample/docs/data paths keep only the secret rule, rule-definition lines no longer match their own patterns (regex literals are stripped before scanning), the SQL rule requires a real SQL shape, sequential fixture secrets and secret-scan workflow filenames no longer flag. Corpus findings went 39 → 0 with benchmark recall unchanged.
- **Editor extension publish-ready:** manifest metadata, icon, license, changelog and a reproducible `.vsix` builder with no extra dependencies (`npm run package:extension`). Marketplace publishing remains an owner step.
- 350 tests, benchmark fixture 52 cases, precision/recall 1.0 on the fixture.

## What was new in v3.5

- **Large-PR production limits fixed:** files are risk-prioritized *before* the review file cap (default 300, configurable to 1000), the diff budget is spread adaptively across files, and AI review chunks by characters + file count (`limits.maxAiChunks`, default 12) with per-chunk repo context.
- **Findings cap is severity-first and honest:** critical/high findings are shown first; anything past the cap is reported as an overflow count by severity in the comment — never silently hidden. Raise `limits.maxInlineFindings` (AI, to 100) or `limits.maxScanFindings` (scan/CLI, default 50, to 200); CLI also takes `--max-findings <n>`.
- **Skipped files are listed in the PR comment** in a collapsible section with reasons (budget, cap, binary, sensitive), not only in the run log.
- **Rate-limit retries honour `Retry-After`** (capped), on top of idempotent-only retry and duplicate-review markers.

## What was new in v3.4

- **Full repo index on PR reviews:** hosted reviews now build the bounded symbol/import index from the GitHub API (tree + contents, hard budgets, sensitive paths never fetched) and report blast radius plus true callers — not just code-search hits. Toggle `features.repoIndex`; any failure degrades to context-only review.
- **Scan 18 → 26 rule classes** (VM execution, shell:true spawns, Python shell/SQL f-strings, deprecated ciphers, insecure cookie flags, user-path file writes, ReDoS shapes) with false-positive guards for mitigated lines and explicit inline suppression: `// gravion-ignore:<rule-id>`.
- **Benchmark fixture 26 → 50 cases** (26 risky, 24 safe counterparts): precision 1.0, recall 1.0 on the fixture (`npm run benchmark`).
- **Weekly maintainer digest:** one idempotent digest issue per ISO week — health score, stale items, review coverage (`features.weeklyDigest`, off by default).
- **SARIF output:** `gravion review --format sarif` for code-scanning dashboards.
- **Security:** numeric-IP SSRF disguises blocked, more token shapes redacted, Windows drive paths rejected as repo paths.
- Docs: [guide](docs/guide.md), [FAQ](docs/faq.md), [comparison](docs/comparison.md).

## What was new in v3.3

- **Repo index + blast radius:** the local CLI now indexes symbols, the import graph and callers across the repository (bounded) and reports which dependent files a change may affect, transitively — not just the changed file.
- **Custom review rules:** define your own added-line rules in `.gravion.json` under `review.customRules` (id, pattern, severity, title, advice, optional path filter). Rules are validated hard — bounded count, ReDoS shapes rejected, invalid rules dropped with a warning. They run in PR review and in the local CLI; toggle `features.customRules`.
- **Editor extension:** [`editors/vscode`](editors/vscode) runs the local CLI review on your working-tree diff and shows findings as editor diagnostics. Working skeleton, not yet on any marketplace.
- Live provider smoke test passed against a real provider endpoint (review prompt in, schema-valid findings JSON out).

## What was new in v3.2

- **Repo-context review:** reviews now see each changed file's imports, defined symbols, known callers (code search) and recent commit history, so blast radius is judged, not just the diff. Bounded and best-effort; toggle `features.repoContext`.
- **One-click suggested fixes:** where a deterministic rewrite exists (TLS verification back on, debug mode off, weak hash upgraded, `innerHTML` to `textContent`), findings carry a GitHub suggestion block a maintainer can apply in one click. Judgement calls never get a guessed fix; toggle `features.suggestedFixes`.
- **Local CLI review:** `git diff | gravion review` runs the deterministic scan, change-risk and repo-context (local caller search) on your machine — no GitHub, no account, no network. `--format json` and `--fail-on high` for scripts and pre-push hooks.
- Marketplace-ready action metadata (branding, validated inputs) and a listing pack in [`docs/marketplace-listing.md`](docs/marketplace-listing.md).

## See it work (30 seconds, no account)

```bash
git clone https://github.com/gravion-ux/gravionbot && cd gravionbot
printf 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1,2 @@\n const x=1;\n+const h = createHash("sha1");\n' | node bin/gravion.js review
```

```text
Gravion local review v3.7.1
Files: 1 (+1/-0) · risk LOW (0/100) · scan score 15/100

MEDIUM a.js:2 — Weak hash algorithm used
  Use SHA-256+ for integrity and a password KDF (bcrypt/argon2/scrypt) for passwords.
  Suggested fix: const h = createHash('sha256');
```

## What was new in v3.1

- Security hardening: SSRF protection for provider URLs (private/metadata hosts blocked), prompt-injection detection and untrusted-content wrapping, expanded secret redaction (JWT, cloud/npm/PyPI/payment tokens, basic-auth URLs) and sensitive-path exclusions.
- Review profiles (fast / balanced / deep / security), primary + verifier adjudication with optional third pass, confidence/severity scoring, confirmed vs potential-risk vs speculative vs style classification — speculative findings are never published as confirmed.
- Automation: dependency PR summaries, merge-conflict notices, duplicate-issue similarity, Discussions welcome, stale decisions (pinned/security exempt), CI failure classification — all wired into the runtime, no dead features.
- Provider infrastructure: exponential backoff with Retry-After, response-schema validation, safe fallback, token/cost accounting, provider health diagnostics.
- GitHub API reliability: bounded pagination, idempotent-only retries, concurrency limits, duplicate-event guard, partial-failure recovery.
- Structured redacted observability logs and metrics; dashboard repository overview.
- 296 automated tests at v3.1; CI matrix Node 20/22/24.
- Deterministic scan covers 26 rule classes (eval, shell/SQL building, XSS sinks, TLS, weak crypto, insecure randomness, wildcard CORS, hardcoded secrets, SSRF, path traversal, unsafe deserialization, unverified JWT, open redirect, XXE, timing-unsafe secret compare, prototype-pollution merge, debug mode) with a reproducible benchmark fixture (`npm run benchmark`).

## What makes it different

| Capability | Behaviour |
|---|---|
| AI pull-request review | Reads bounded GitHub API diffs; produces a risk summary and precise inline findings. |
| Two-pass verification | A second AI pass challenges proposed findings; only verified findings above the confidence threshold are published. |
| Changed-line validation | An inline comment is accepted only when its path and line exist in the added lines of the diff. |
| Change-risk assessment | Deterministic risk signals for auth, security, payment, migrations, infrastructure, dependencies, CI files, and large changes. |
| Deterministic security scan | Added-line pattern scan (dynamic eval, shell/SQL string building, XSS sinks, disabled TLS verification, weak crypto, insecure randomness, wildcard CORS, possible hardcoded secrets, SSRF-prone fetches) with a 0-100 score and inline findings. Works with no AI service; secret values are never echoed. Toggle: `features.securityScan`. |
| Dry-run mode | Set `"dryRun": true` in `.gravion.json` to log intended comments/labels without posting anything — safe first run on a new repository. Sweep comments are capped by `limits.maxCommentsPerRun`. |
| AI issue triage | Suggests labels from the repository's existing labels, summarises the report, and asks for missing reproduction details. |
| CI failure diagnosis | Reports failed jobs/steps and, when configured, gives clearly labelled hypotheses and next checks. It does not pretend to read logs it has not received. |
| Community automation | Contributor welcomes, first-contribution greetings, size labels, related issue hints, merge thanks, and rate-limited stale reminders. |
| Provider flexibility | Optional compatible API endpoint; the repository owner chooses the provider and model. |
| Maintainer slash commands | `/gravion scan`, `/gravion sweep`, `/gravion summary`, `/gravion stale`, `/gravion help` in any issue/PR comment. Only OWNER/MEMBER/COLLABORATOR associations can run them; toggle `features.commands`. |
| Config dashboard | [`docs/dashboard.html`](docs/dashboard.html) is a standalone config builder: pick features/limits, copy `.gravion.json` and the caller workflow. Nothing leaves the page. |
| Safe fallback | Without AI credentials, deterministic labels, welcomes, size labels, merge thanks, and stale reminders still work. |

## Trust and safety model

Gravion Bot is deliberately **assistive, not autonomous with write access to source code**.

- It never checks out, installs dependencies from, or executes contributor pull-request code in the privileged bot workflow.
- PR diffs are read through the GitHub API. Secret-like paths such as `.env`, private keys, and credential files are excluded; common token formats and secret assignments are redacted before AI requests.
- AI suggestions are treated as untrusted. File paths, changed line numbers, severity, confidence, and response shape are validated before publishing.
- The verification pass challenges uncertain findings. Reviews are anchored to the analyzed PR head SHA and post `COMMENT` events only; the bot never approves, requests changes, merges, closes, assigns, or edits source code.
- AI is not called unless both `GRAVION_AI_API_KEY` and `GRAVION_AI_MODEL` are configured by a repository administrator.
- The bot uses least-privilege workflow permissions and pins third-party GitHub Actions to full commit SHAs.

`pull_request_target` is a privileged event (opened/reopened/synchronize/closed). This workflow uses it only to run trusted default-branch bot code and call GitHub APIs. **Do not add a checkout of `github.event.pull_request.head.sha`, nor run build/test scripts from the contributor's branch in this job.**

**Required setup (since 2 December 2026):** GitHub blocks `pull_request_target` in public repositories by default, so bot runs end in `startup_failure` with zero jobs unless an Actions event policy allows the event for the caller workflow file. Create the scoped policy from INSTALL.md once per repository. The caller workflow also keeps a 30-minute scheduled sweep as a fallback: welcomes, size labels and merge thanks still happen, just delayed, instead of the bot silently doing nothing. Duplicate-comment markers make the event path and the sweep safe to run together.

## Install in another repository

1. Copy [`examples/gravion-bot-caller.yml`](examples/gravion-bot-caller.yml) to `.github/workflows/gravion-bot.yml` in the target repository.
2. Add `.gravion.json` at the repository root using [`config/gravion.example.json`](config/gravion.example.json), or keep the built-in defaults.
3. In the target repository's **Settings → Secrets and variables → Actions**, add the optional AI settings below.
4. Make sure the repository's CI workflow is named `CI`, or change the `workflows: ["CI"]` entry in the caller file to the exact workflow name.

The workflow invokes Gravion Bot as a **public composite GitHub Action** (`uses: gravion-ux/gravionbot@main`). GitHub loads the trusted action bundle directly, so no cross-repository checkout, personal access token, persistent server, or contributor-code execution is required. For production, pin to an **immutable full commit SHA** of a reviewed release (`uses: gravion-ux/gravionbot@<40-char-commit-sha>`). A tag or `@main` can move; a full SHA cannot.

### Optional AI provider settings

| Setting | Type | Meaning |
|---|---|---|
| `GRAVION_AI_API_KEY` | Secret | API key for an compatible provider. |
| `GRAVION_AI_MODEL` | Actions variable | Main analysis model identifier. |
| `GRAVION_AI_VERIFIER_MODEL` | Actions variable | Recommended separate model for the verification pass; if omitted, the primary model is reused for the second pass. |
| `GRAVION_AI_API_BASE_URL` | Actions variable | Optional API base URL. No default; set it explicitly to enable the optional provider. |

The API key is passed to the composite Action as a secret input and is never written into issue/PR comments or logs. Model calls are skipped when the key or model is absent. **When enabled, bounded and redacted PR diff snippets and issue text are sent to the provider configured by the repository administrator.** Review your provider's data handling terms before enabling it.

For a compatible endpoint, use its base URL ending in `/v1` (the client appends `/chat/completions`). Provider support varies; test a low-risk repository before enabling it broadly. A separate verifier model is recommended because using the same model twice is not independent verification.

## Repository configuration

`.gravion.json` is read from the target repository's default branch. Unknown keys are ignored and numeric limits are clamped.

```json
{
  "version": 1,
  "features": {
    "welcomes": true,
    "labels": true,
    "staleReminders": true,
    "aiIssueTriage": true,
    "aiPullRequestReview": true,
    "ciDiagnosis": true,
    "securityScan": true,
    "commands": true
  },
  "limits": {
    "staleDays": 21,
    "maxStaleRemindersPerSweep": 3,
    "maxSweepItems": 20,
    "maxReviewFiles": 300,
    "maxDiffChars": 60000,
    "maxInlineFindings": 8,
    "maxScanFindings": 50,
    "maxAiChunks": 12
  },
  "review": {
    "minimumConfidence": 0.78,
    "verifyFindings": true,
    "includeLowSeverity": false
  }
}
```

Set any feature to `false` to disable it. Raise `minimumConfidence` to make inline review comments more conservative. `verifyFindings` should remain enabled for production repositories.

## Validation status

The v3.1 upgrade branch passes the automated test suite (`npm run check`; see the changelog for the exact count at release time), JavaScript syntax checks, and workflow YAML validation in the local validation environment. CI runs Node 20, 22 and 24. This is not a substitute for a live GitHub Actions run or a real AI-provider smoke test. Before production rollout, publish a reviewed release, pin consumers to its full commit SHA, and validate permissions/events in a low-risk repository. See [`AUDIT.md`](AUDIT.md) for the current verification boundary.

## Local development

Requirements: Node.js 20 or later (CI matrix: Node 20, 22 and 24). There are no runtime npm dependencies.

```bash
npm test
npm run check
```

For local AI integration tests, set the environment variables in your shell. Never commit API keys or `.env` files.

## Operational boundaries and known limits

- Review coverage is bounded by `maxReviewFiles`, `maxDiffChars` and `maxAiChunks`; very large PRs are risk-prioritized and sampled rather than sent wholesale to a model, and skipped files plus findings overflow are reported in the comment itself.
- Binary, removed, patchless, and secret-like files are not included in the AI review context.
- The model can still miss bugs or make mistakes. A high-confidence result is not a guarantee; human review and CI remain required.
- CI diagnosis receives workflow/job/step metadata, not raw logs. It reports hypotheses, not confirmed root causes.
- AI provider cost, rate limits, latency, retention, and availability depend on the configured provider.
- Scheduled sweeps inspect only the most recently updated configured number of PRs/issues per run. Stale reminders are capped to avoid notification spam.
- Bot comments appear under the GitHub Actions bot identity. A custom bot account/avatar would require a separately hosted GitHub App.

## Disable

Disable the workflow in the repository's Actions tab or delete `.github/workflows/gravion-bot.yml`. Remove the AI secret/variables to disable AI while retaining deterministic community automation.

## License

MIT. Maintained by Priyanshu Kumar Thakur ([gravion-ux](https://github.com/gravion-ux)).

## Permissions

The caller workflow requests only: `contents: read`, `issues: write`, `pull-requests: write`, `actions: read`. No `contents: write`, no admin, no PAT. The bot's own live workflow additionally checks out only the trusted default branch with `persist-credentials: false` and `fetch-depth: 1`, with `actions/checkout` pinned to a full commit SHA.

## Feature toggles

In `.gravion.json`, set any of `welcomes`, `labels`, `staleReminders`, `aiIssueTriage`, `aiPullRequestReview`, `ciDiagnosis` to `false` to disable it. Toggles apply everywhere, including the scheduled sweep: disabled welcomes post no greetings or merge thanks, disabled labels make no size-label calls, and disabled features spend no GitHub API calls on that work.

## AI provider behaviour and failures

AI is optional and generic: any compatible HTTPS endpoint the repository administrator configures (key + model + base URL). No provider is bundled or endorsed, and no live provider is claimed production-ready without your own smoke test. On rate limits (HTTP 429, honoring `Retry-After`), timeouts, provider 5xx, or invalid/malformed JSON, the bot retries at most once, then falls back safely: keyword triage for issues, no review comment for PRs. Error messages never include the API key. Duplicate AI reviews for the same head SHA are prevented before any provider call, so repeated synchronize events do not spend quota.

## Troubleshooting

- **No PR welcome appears:** check whether the `pull_request_target` run was blocked at startup (missing Actions event policy, see required setup above); the 30-minute sweep should still greet. Check `features.welcomes` is not `false`, and that the author is not the repository owner or a bot (both are skipped by design; `allow-owner` exists for smoke tests only).
- **No size label:** check `features.labels`; labels are created on first use.
- **AI does nothing:** all three of key, model and HTTPS base URL must be set; check the workflow log for a safe `AI request failed safely` warning (it never prints the key).
- **Duplicate comments:** markers prevent repeats; if you see one, file an issue with the comment links.

## Safe upgrade

Upgrade by reviewing the changelog, testing on a low-risk repository with AI disabled first, then pinning the caller workflow to the new release's full commit SHA. Roll back by restoring the previous SHA pin. Configuration (`.gravion.json`) is backward compatible.

## Gravion local provider — learning/shadow mode (default)

The bundled Gravion review model runs in **learning/shadow mode by default**:
on every AI review it scores the diff locally and records only aggregate
metadata in the workflow log (`gravion_shadow_score`: finding count,
categories, average confidence, weights metadata — no code, no diff). Its
findings are **never posted**. The hosted provider configured by the
maintainer does the real review work, and the
shadow scores feed the training lane so the local model keeps learning.

It is trained on verified bot findings plus teacher-labelled patterns
(341 training rows in the bundled weights, 95.35% held-out accuracy recorded in the weights metadata, 5/5 planted benchmark); weights are
~5 KB and inference is local, no API key or network. Posting findings from
the local model is an explicit opt-in only:
`GRAVION_AI_PROVIDER=gravion-local` together with `GRAVION_LOCAL_MODE=active`
(and even then a configured hosted provider takes precedence).

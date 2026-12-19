# Architecture and execution model

Gravion Bot is a serverless GitHub Actions application. GitHub delivers events and the workflow receives a short-lived `GITHUB_TOKEN`. The bot uses Octokit through `actions/github-script` and needs no persistent database or web server.

## Event flow

```mermaid
flowchart TD
  A[GitHub event] --> B[Trusted Actions workflow]
  B --> C[Load .gravion.json from base repository]
  C --> D{Event type}
  D -->|Issue opened| E[Keyword + optional AI triage]
  E --> F[Existing-label allow-list]
  F --> G[Idempotent welcome / triage comment]
  D -->|PR opened or updated| H[Read PR metadata and diff via GitHub API]
  H --> I[Deterministic risk assessment]
  I --> J[Optional AI reviewer]
  J --> K[Validate paths, changed lines, severity, confidence]
  K --> L[Adversarial verifier pass]
  L --> M[COMMENT-only review]
  D -->|Workflow completed| N[Read failed job and step metadata]
  N --> O[Optional AI hypotheses]
  O --> P[Idempotent CI report]
  D -->|Scheduled / manual| Q[Contributor and stale-item sweep]
```

## Module boundaries

- `src/bot.js`: event routing, existing community automation, size labels, idempotency, and sweep limits.
- `src/config.js`: strict allow-list merge of repository configuration and safe numeric limits.
- `src/ai.js`: compatible transport, HTTPS validation, timeouts, bounded retries, JSON parsing, and secret-safe errors.
- `src/triage.js`: conservative issue classification; labels are intersected with labels that already exist in the repository.
- `src/review.js`: diff collection, secret-file filtering, changed-line map, risk score, AI review, adversarial verification, and inline comment validation.
- `src/ci.js`: workflow-run metadata diagnosis and duplicate-safe PR comments.
- `src/security.js`: sensitive-path detection and credential redaction.

## Trust boundaries

The bot workflow may have `issues: write` and `pull-requests: write`. The caller invokes the public Gravion Bot composite Action directly; GitHub loads the action implementation by the selected tag/ref, so a separate cross-repository `actions/checkout` and PAT are not needed. The `pull_request_target` event runs only this trusted action and does not check out or execute the pull-request head. PR content enters the system only as bounded text from GitHub's diff API and is treated as hostile input. Pin the action to a reviewed release tag or full commit SHA in production.

AI provider calls are an explicit opt-in. The provider receives only bounded, redacted issue text or diff snippets. AI findings cannot invoke tools, change permissions, run commands, approve reviews, merge PRs, or edit repository files. The second pass is a verifier, not a proof of correctness; human review and CI remain required.

## Idempotency

Bot comments and reviews carry hidden markers. Before publishing, the bot checks existing comments/reviews for that marker. CI reports are keyed to workflow run IDs; PR reviews are keyed to the commit SHA. A new head SHA can receive a fresh review without duplicating the previous commit's review.


## v3 modules
- `src/security.js` — redaction, sensitive paths, SSRF validation, injection detection, untrusted wrapping.
- `src/verify.js` — review profiles, adjudication, scoring, classification.
- `src/providers.js` — backoff, schema validation, fallback, usage accounting, health.
- `src/github-api.js` — pagination, idempotent retries, concurrency, event dedupe.
- `src/automation.js` — dependency/conflict/health/duplicate/stale/CI/coverage helpers, wired into `src/bot.js`/`src/ci.js`.
- `src/observability.js` — structured redacted logs, error categories, metrics.
- `src/<area>/index.js` re-export entry points mirror the module layout without breaking existing requires.

# Gravion Bot — Guide

## 1. Install (2 minutes)

Copy `examples/gravion-bot-caller.yml` to
`.github/workflows/gravion-bot.yml` in your repository. That is the whole
install for the deterministic features. Optionally add
`.gravion.json` (generate it with `docs/dashboard.html`).

## 2. Optional hosted review

Add your own provider key as the `GRAVION_AI_API_KEY` secret and set the
`GRAVION_AI_MODEL` variable. Reviews then run with repo context: imports,
defined symbols, callers, recent commits, and a bounded full-repo index
that reports blast radius. Findings are verified by a second pass before
posting; unverified leads are labelled as such, never as confirmed.

Review profiles change real behaviour:
- `fast` — small budget, no verifier, findings labelled unverified leads
- `balanced` — default, one verification pass
- `deep` — larger budget, two independent verification passes
- `security` — security findings only, two verification passes

## 3. Local review and CI

```bash
git diff main...HEAD | gravion review
git diff main...HEAD | gravion review --format sarif > gravion.sarif
git diff main...HEAD | gravion review --fail-on high
```

SARIF output plugs into code-scanning dashboards. Exit code is 1 when a
finding at or above `--fail-on` exists.

## 4. Custom rules

```json
{
  "review": {
    "customRules": [
      { "id": "no-console-log", "pattern": "console\\.log\\(",
        "severity": "low", "title": "Debug logging left in",
        "advice": "Use the project logger instead." }
    ]
  }
}
```

## 5. Weekly digest

Set `features.weeklyDigest: true` and keep the schedule trigger in the
workflow. One digest issue per ISO week summarises open work, stale
items, review coverage and repo health. Redelivery never duplicates it.

## 6. Safety model

- Contributor code is never executed.
- Secrets are redacted before any provider call; sensitive paths excluded.
- Provider URLs are validated (HTTPS, no credentials, no private hosts).
- Least-privilege workflow permissions; comments only, never merges.
- Duplicate-event guards on every posted comment and review.

Built by Priyanshu Kumar Thakur.


## v3.7 additions

- `features.pathLabels` (default on): path-based PR labels, existing labels only.
- `features.reviewerSuggestions` (default off): CODEOWNERS reviewer suggestions + idempotent review requests.
- Stale PR nudges target requested reviewers when a PR is waiting on review; drafts never nudge.
- Type risks: literal arguments contradicting declared parameter types, import-evidence gated.
- Setup helpers: `gravion init` and `gravion doctor`.

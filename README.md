# Gravion Bot v2

**A safety-first GitHub automation system with optional AI issue triage, two-pass pull-request review, and CI failure diagnosis.** Runs inside GitHub Actions; no always-on server is required.

[![CI](https://github.com/gravion-ux/gravionbot/actions/workflows/ci.yml/badge.svg)](https://github.com/gravion-ux/gravionbot/actions/workflows/ci.yml)

## What makes v2 different

| Capability | Behaviour |
|---|---|
| AI pull-request review | Reads bounded GitHub API diffs; produces a risk summary and precise inline findings. |
| Two-pass verification | A second AI pass challenges proposed findings; only verified findings above the confidence threshold are published. |
| Changed-line validation | An inline comment is accepted only when its path and line exist in the added lines of the diff. |
| Change-risk assessment | Deterministic risk signals for auth, security, payment, migrations, infrastructure, dependencies, CI files, and large changes. |
| AI issue triage | Suggests labels from the repository's existing labels, summarises the report, and asks for missing reproduction details. |
| CI failure diagnosis | Reports failed jobs/steps and, when configured, gives clearly labelled hypotheses and next checks. It does not pretend to read logs it has not received. |
| Community automation | Contributor welcomes, first-contribution greetings, size labels, related issue hints, merge thanks, and rate-limited stale reminders. |
| Provider flexibility | Optional compatible API endpoint; the repository owner chooses the provider and model. |
| Safe fallback | Without AI credentials, deterministic labels, welcomes, size labels, merge thanks, and stale reminders still work. |

## Trust and safety model

Gravion Bot is deliberately **assistive, not autonomous with write access to source code**.

- It never checks out, installs dependencies from, or executes contributor pull-request code in the privileged bot workflow.
- PR diffs are read through the GitHub API. Secret-like paths such as `.env`, private keys, and credential files are excluded; common token formats and secret assignments are redacted before AI requests.
- AI suggestions are treated as untrusted. File paths, changed line numbers, severity, confidence, and response shape are validated before publishing.
- The verification pass challenges uncertain findings. Reviews are anchored to the analyzed PR head SHA and post `COMMENT` events only; the bot never approves, requests changes, merges, closes, assigns, or edits source code.
- AI is not called unless both `GRAVION_AI_API_KEY` and `GRAVION_AI_MODEL` are configured by a repository administrator.
- The bot uses least-privilege workflow permissions and pins third-party GitHub Actions to full commit SHAs.

`pull_request_target` is a privileged event. This workflow uses it only to run trusted default-branch bot code and call GitHub APIs. **Do not add a checkout of `github.event.pull_request.head.sha`, nor run build/test scripts from the contributor's branch in this job.**

## Install in another repository

1. Copy [`examples/gravion-bot-caller.yml`](examples/gravion-bot-caller.yml) to `.github/workflows/gravion-bot.yml` in the target repository.
2. Add `.gravion.json` at the repository root using [`config/gravion.example.json`](config/gravion.example.json), or keep the built-in defaults.
3. In the target repository's **Settings → Secrets and variables → Actions**, add the optional AI settings below.
4. Make sure the repository's CI workflow is named `CI`, or change the `workflows: ["CI"]` entry in the caller file to the exact workflow name.

The workflow invokes Gravion Bot as a **public composite GitHub Action** (`uses: gravion-ux/gravionbot@main`). GitHub loads the trusted action bundle directly, so no cross-repository checkout, personal access token, persistent server, or contributor-code execution is required. For production, replace `@main` with a reviewed release tag or full commit SHA after you publish the release.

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
    "ciDiagnosis": true
  },
  "limits": {
    "staleDays": 21,
    "maxStaleRemindersPerSweep": 3,
    "maxSweepItems": 20,
    "maxReviewFiles": 30,
    "maxDiffChars": 28000,
    "maxInlineFindings": 8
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

The current release-candidate bundle passes **30 automated tests**, JavaScript syntax checks, YAML/JSON parsing, and ZIP integrity checks in the local validation environment. This is not a substitute for a live GitHub Actions run or a real AI-provider smoke test. Before production rollout, publish a reviewed release, pin consumers to its full commit SHA, and validate permissions/events in a low-risk repository. See [`AUDIT.md`](AUDIT.md) for the current verification boundary.

## Local development

Requirements: Node.js 20 or later (CI uses Node 24). There are no runtime npm dependencies.

```bash
npm test
npm run check
```

For local AI integration tests, set the environment variables in your shell. Never commit API keys or `.env` files.

## Operational boundaries and known limits

- Review coverage is bounded by `maxReviewFiles` and `maxDiffChars`; very large PRs are intentionally sampled rather than sent wholesale to a model.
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

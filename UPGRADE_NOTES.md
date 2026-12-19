# Gravion Bot v2 upgrade notes

This is a replacement source snapshot based on the existing `gravion-ux/gravionbot` project. It preserves its community-helper behaviour and adds optional AI capabilities behind explicit repository-admin configuration.

## Preserved behaviour

- Contributor welcomes for issues and pull requests.
- First-contribution greeting, PR size labels, merge thanks, related issue hints, and good-first-issue suggestions.
- Security-report private-disclosure guidance.
- Rate-limited stale reminders and duplicate-comment markers.
- CI completion summaries and an owner/bot skip policy.

## New capabilities

- AI-assisted issue triage with a strict existing-label allow-list, summary, missing-information questions, and conservative priority hint.
- PR risk scoring and bounded diff review through the GitHub API.
- Two-pass AI review with a separate verifier model option, confidence thresholds, and inline findings restricted to added diff lines.
- CI failure diagnosis from actual failed job/step metadata; it explicitly does not pretend it has inspected logs.
- Per-repository `.gravion.json` controls and safety limits.
- Optional compatible provider, HTTPS validation, timeouts, bounded retries, secret redaction, and no-AI fallback.
- Public composite GitHub Action installation; no central server, cross-repository checkout, or PAT is needed.

## Apply safely

1. Extract this ZIP into a separate working copy or feature branch of `gravion-ux/gravionbot`; do not overwrite a production checkout without reviewing the diff.
2. Run `npm run check` on Node.js 20 or newer.
3. Open a pull request and inspect the workflow permissions and AI data-sharing policy.
4. After merging, publish a reviewed v2 release tag. Pin consumer workflows to that release tag or full commit SHA rather than `@main`.
5. Test on a low-risk repository with AI disabled first. Configure the provider key only after approving the provider's data-handling terms.

The archive is tested locally with 29 automated tests and YAML/JSON syntax checks. It has not been pushed to GitHub or run against a live AI provider from this environment.

## v2.1.0 upgrade (from v2.0.0)

Backward compatible: `.gravion.json` format, action inputs, markers and comment formats are unchanged.

1. Review the v2.1.0 changelog and this PR diff; do not merge without checking workflow permissions.
2. Test on a low-risk repository with AI disabled first: PR opened/reopened/synchronize/closed, issue opened, scheduled sweep, and feature toggles off/on.
3. After merge and a reviewed release, pin consumer workflows to the release's **full commit SHA** (immutable), not `@main` or a movable tag.
4. Enable AI only after approving the provider's data-handling terms; set key (secret), model and HTTPS base URL (variables). No provider is bundled or claimed production-ready.
5. Rollback: restore the previous SHA pin in the caller workflow. No data migration is involved.

Note: some public repositories see `pull_request_target` runs blocked at startup (observed December 2026). Keep the scheduled sweep in the caller workflow as the fallback.


## Migrating v2.2.0 → v3.0.0

1. Update the caller workflow ref to the v3 tag/SHA when released (RC: use the PR branch only for testing).
2. Existing `.gravion.json` is fully backward compatible. New optional keys: `review.profile` (fast|balanced|deep|security), `review.adjudication`, and feature toggles `dependencySummaries`, `mergeConflictNotices`, `changelog`, `repoHealth`, `duplicateIssueHints`, `discussions`, `reviewCoverage`.
3. Provider URLs pointing at private/metadata hosts are now rejected (SSRF protection); localhost HTTP remains allowed only for local testing.
4. No database, server or hosted dashboard is required. The bot never auto-merges PRs or closes security reports.

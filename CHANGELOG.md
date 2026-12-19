# Changelog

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

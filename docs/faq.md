# Gravion Bot — FAQ

**Do I need an AI key?**
No. The deterministic security scan (26 rule classes), local CLI review,
welcomes, labels, stale reminders, size labels, dependency summaries and
the weekly digest all work with no provider key. An AI key only unlocks
the hosted pull-request review and issue triage.

**Does it execute contributor code?**
Never. Diffs, files and comments are read as text through the GitHub API.
Nothing from a pull request is run, installed or evaluated.

**What data leaves my repository?**
With no AI key: nothing. With an AI key: the redacted diff (secrets are
stripped first), changed-file imports/symbols, caller paths and recent
commit subjects go to the provider *you* configured with *your* key.
Sensitive paths (`.env`, keys, credentials) are excluded before that.

**How do I silence one finding?**
Add an explicit inline comment on the line:
`// gravion-ignore:dynamic-code-eval` silences one rule,
`// gravion-ignore` silences every rule on that line. Suppression is
greppable in review, never hidden configuration.

**Can I add my own rules?**
Yes — `review.customRules` in `.gravion.json` (id, pattern, severity,
title, advice, optional path filter). Rules are validated, capped at 50,
and ReDoS-shaped patterns are rejected.

**What is the blast radius?**
A bounded index of your repo's symbols and import graph. When a file
changes, Gravion reports which other files depend on it (transitively,
depth-capped) so reviewers see what else a defect could break.

**Can I run it outside GitHub?**
Yes: `git diff | gravion review` locally, with `--format json` or
`--format sarif` for CI tooling and `--fail-on high` for exit codes.

**Does it approve or merge pull requests?**
No. It comments only. Humans decide.

**How do I turn features off?**
Every feature is a boolean in `.gravion.json` under `features`. Use the
config builder in `docs/dashboard.html` to generate the file.

Built by Priyanshu Kumar Thakur.


## v3.7 additions

- `features.pathLabels` (default on): path-based PR labels, existing labels only.
- `features.reviewerSuggestions` (default off): CODEOWNERS reviewer suggestions + idempotent review requests.
- Stale PR nudges target requested reviewers when a PR is waiting on review; drafts never nudge.
- Type risks: literal arguments contradicting declared parameter types, import-evidence gated.
- Setup helpers: `gravion init` and `gravion doctor`.

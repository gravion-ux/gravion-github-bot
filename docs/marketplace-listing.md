# Marketplace listing pack — Gravion Bot

Everything needed to publish Gravion Bot on the GitHub Marketplace.
The final publish click is the repository owner's (Marketplace requires
the owner to accept the developer agreement and confirm the listing).

## Listing fields

- **Name:** Gravion Bot
- **Short description:** Safety-first GitHub automation: verified PR
  review with repo context, one-click suggested fixes, deterministic
  security scan, community welcomes, and CI failure diagnosis. Runs in
  GitHub Actions; no server, no contributor-code execution.
- **Primary category:** Code quality
- **Secondary category:** Security
- **Branding:** icon `shield`, color `purple` (in `action.yml`)
- **Pricing:** Free (bring your own optional provider key)

## Why maintainers install it

- Two-pass verified review: findings must survive an adversarial second
  pass and anchor to exact added lines; speculative findings are never
  published as confirmed.
- Repo-context awareness: imports, defined symbols, callers and recent
  history inform blast-radius judgement.
- One-click suggested fixes for deterministic issues.
- Deterministic 26-class security scan that works with no provider key.
- Community automation: welcomes, size labels, duplicate hints, stale
  reminders, Discussions welcome, slash commands.
- Least-privilege permissions, pinned actions, secret redaction,
  prompt-injection resistance, dry-run mode for safe first runs.
- Local CLI (`gravion review`) for pre-push diff review without GitHub.

## Owner publish checklist

1. Confirm `action.yml` name is unique on the Marketplace and branding
   renders (icon/color above).
2. Draft a release (e.g. v3.4.0) and tick **Publish this Action to the
   GitHub Marketplace** on the release form.
3. Accept the Marketplace developer agreement if prompted.
4. Pick categories above, add the short description, publish.
5. Verify the listing page renders README, inputs and branding, then
   pin the caller example to the release commit SHA.

## Honest limits to keep in the listing

- Review quality depends on the optional provider the maintainer
  configures; the deterministic scan and automation work without one.
- Large PRs are sampled within configured budgets with explicit
  incomplete-coverage reporting.
- Bot comments use the GitHub Actions identity, not a custom avatar.


## v3.7 additions

- `features.pathLabels` (default on): path-based PR labels, existing labels only.
- `features.reviewerSuggestions` (default off): CODEOWNERS reviewer suggestions + idempotent review requests.
- Stale PR nudges target requested reviewers when a PR is waiting on review; drafts never nudge.
- Type risks: literal arguments contradicting declared parameter types, import-evidence gated.
- Setup helpers: `gravion init` and `gravion doctor`.

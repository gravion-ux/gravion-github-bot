# Gravion Bot (`gravionbot`)

Gravion Bot is the automated community helper for repositories maintained by
**Priyanshu Kumar Thakur** ([gravion-ux](https://github.com/gravion-ux)).
It is a bot, not a person, and it says so in every message.

It runs entirely on GitHub Actions — no server, no hosting cost.

## What it does

- **Pull request opened** — posts one welcome/thanks comment with a review
  checklist, a special greeting for a first-time contributor, and a size
  label (`size/XS` to `size/XL`) based on changed lines.
- **Issue opened** — posts one welcome comment, applies suggested labels
  (`bug`, `enhancement`, `documentation`, `question`, `security`) only when
  those labels already exist in the repository, and points at possibly
  related earlier issues so duplicates are easy to spot.
- **Security issue** — directs the reporter to private disclosure
  (`security/advisories/new`) and asks them not to post exploit details or
  other users' data in public.
- **Pull request merged** — posts one thank-you/credit comment and suggests
  open `good first issue` items as a next contribution.
- **Stale items** — after 21 quiet days, one gentle reminder per item per
  month (at most 3 per sweep; owner and bot items are never nudged).
- **CI finished on a pull request** — posts one checks summary per commit.

## What it never does

- It never comments twice: every message carries a hidden marker and the bot
  checks existing comments before posting.
- It stays quiet on the repository owner's own issues and pull requests
  (except in this repository, where owner greeting is enabled for live tests).
- It never checks out or executes contributor code. Only this repository's
  own bot code runs.
- It never merges, closes, or edits anyone's work.

## Install in a repository

Copy [`examples/gravion-bot-caller.yml`](examples/gravion-bot-caller.yml) to
`.github/workflows/gravion-bot.yml` in the target repository. That is the
whole install — the bot logic lives in this repository and updates centrally; only this small caller file lives in each repository.

If the repository's CI workflow is not named `CI`, change the `workflows:`
line in the caller file to match, or remove the `workflow_run` block.

## Turn it off

Delete `.github/workflows/gravion-bot.yml` from the repository, or disable
the workflow in the repository's Actions tab. Nothing else to clean up.

## How pull requests are greeted

GitHub blocks the `pull_request_target` event by default in public
repositories (December 2026), and fork `pull_request` tokens are read-only.
So pull-request welcomes and merge thanks run as a scheduled sweep every
30 minutes on the default branch, checking the 20 most recently updated
pull requests and commenting only where the bot has not commented before.
Issue welcomes and CI summaries are immediate.

## Honest limits

- Pull-request greetings can lag up to about 30 minutes (the sweep interval).

- Comments appear as `github-actions[bot]`, the standard identity for
  Actions-based bots. A custom bot name/avatar would need a GitHub App,
  which needs a server or a hosted endpoint.
- Label suggestions are simple keyword matches, not judgement.
- The CI summary only fires for pull requests from branches in the same
  repository; fork pull requests are not attached to workflow runs.
- First-contribution detection uses GitHub search and can occasionally be
  wrong for very new accounts.

## Tests

```bash
node --test tests/bot.test.js
```

MIT licensed. Built and maintained by Priyanshu Kumar Thakur.

Live-tested on 19 Dec 2026: issue welcome, label suggestion, PR welcome and merge thanks verified in this repository.

# Upgrade installation

This bundle is a replacement snapshot for the Gravion Bot repository.

1. Download and extract the ZIP into a clean working copy of `gravion-ux/gravionbot` (keep the existing `.git` directory).
2. Review the changes and run `npm run check` with Node 20+.
3. Commit to a feature branch and open a pull request to `main`.
4. After merge, publish a reviewed `v2` release tag, then copy `examples/gravion-bot-caller.yml` into any repository that should use Gravion Bot. In that caller file, replace `@main` with `@v2` or a full commit SHA.
5. Add `.gravion.json` and optional AI Actions secrets/variables in each target repository. The composite Action loads the public Gravion Bot implementation directly; no PAT or cross-repository checkout is required.
6. Allow the `pull_request_target` trigger for the caller file. Since 2 Dec 2026 GitHub blocks that event in public repositories by default, so runs end in `startup_failure` with zero jobs. Create one Actions event policy per repository, scoped to the caller file only (repository admin token required):

   ```bash
   cat > policy.json <<'EOF'
   {
     "name": "Allow Gravion Bot events for gravion-bot.yml",
     "enforcement": "active",
     "conditions": { "workflow_path": { "include": [".github/workflows/gravion-bot.yml"], "exclude": [] } },
     "rules": [{ "type": "restrict_action_events", "parameters": { "allowed_events": ["issues", "pull_request_target", "workflow_run", "schedule", "workflow_dispatch"] } }]
   }
   EOF
   gh api -X POST repos/OWNER/REPO/actions/policies \
     -H "X-GitHub-Api-Version: 2026-03-10" --input policy.json
   ```

   List every event the caller file uses in `allowed_events`; the policy is an allowlist for that file, so an event left out will be blocked for it. Other workflow files stay under GitHub's default policy.
7. Run the `Gravion Bot` workflow manually against a test issue/PR before enabling it across production repositories, and confirm a `pull_request_target` run completes instead of ending in `startup_failure`.

Do not enable AI until the data-sharing implications in `README.md` are understood and the selected provider is approved for the repository's code and issue content.

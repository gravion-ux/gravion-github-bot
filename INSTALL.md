# Upgrade installation

This bundle is a replacement snapshot for the Gravion Bot repository.

1. Download and extract the ZIP into a clean working copy of `gravion-ux/gravionbot` (keep the existing `.git` directory).
2. Review the changes and run `npm run check` with Node 20+.
3. Commit to a feature branch and open a pull request to `main`.
4. After merge, publish a reviewed `v2` release tag, then copy `examples/gravion-bot-caller.yml` into any repository that should use Gravion Bot. In that caller file, replace `@main` with `@v2` or a full commit SHA.
5. Add `.gravion.json` and optional AI Actions secrets/variables in each target repository. The composite Action loads the public Gravion Bot implementation directly; no PAT or cross-repository checkout is required.
6. Run the `Gravion Bot` workflow manually against a test issue/PR before enabling it across production repositories.

Do not enable AI until the data-sharing implications in `README.md` are understood and the selected provider is approved for the repository's code and issue content.

# Gravion Bot Review — editor extension

Local deterministic diff review inside your editor. No account, no network:
the extension runs `git diff` and pipes it to the Gravion CLI
(`gravion review --format json`), then shows findings as diagnostics,
including custom rules from `.gravion.json` and the blast radius of
dependent files.

## Use

1. Install the CLI: clone the gravionbot repository and put `bin/gravion.js`
   on your PATH as `gravion`, or set `gravion.cliPath` to its full path.
2. Load this folder as an extension (Run Extension from this directory, or
   package it with your editor's extension packager).
3. Run **Gravion: Review Working Tree Diff** from the command palette.

Settings: `gravion.cliPath`, `gravion.baseRef` (default `HEAD`).

Status: working skeleton, not yet published to any marketplace. The
findings-to-diagnostics mapping is covered by the main test suite; the
editor glue itself needs a manual check in a real editor session.

By Priyanshu Kumar Thakur. MIT licensed.

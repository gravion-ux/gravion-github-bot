# Security Policy

Please do not publish exploit details, credentials, access tokens, private keys, or other users' data in a public issue.

Use the repository's private vulnerability reporting feature when available: **Security → Report a vulnerability**.

Gravion Bot follows a strict trust boundary:

- Privileged workflows use trusted default-branch bot code only.
- Contributor pull-request code is not checked out or executed by the bot workflow.
- AI review receives bounded, redacted patch text only; secret-like files are excluded.
- AI output is treated as untrusted, validated against the changed-line diff, and cannot approve, merge, close, or modify source code.
- AI features remain disabled unless an administrator configures a provider key and model.

To report a vulnerability in Gravion Bot itself, use the private reporting option on the GitHub repository.

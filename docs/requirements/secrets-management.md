# Secret management and leak prevention

- Real credentials, tokens, signing keys, database URLs, and provider keys come from a deployment secret manager; never commit or log them.
- `.env.example` files contain placeholders only. Production startup fails closed for missing, weak, default, or insecure values.
- Pull requests and pushes run Gitleaks via `.github/workflows/ci.yml`; developers can install the staged-file hook with `pre-commit install`.
- If a secret is detected, stop deployment, revoke/rotate it, invalidate affected sessions or signing keys, inspect audit logs, and remove it from Git history using the approved process.

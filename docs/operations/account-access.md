# Account email, institution sign-in and administrator MFA

Use the existing Render deployment workflow; do not create an unrelated hosting
stack for this phase. Keep PostgreSQL and Qdrant private and in an appropriate
region. Provider setup and delivery/IdP smoke tests need deployment credentials;
the repository does not contain them and none should be pasted into chat.

## Account email

Set `RESEND_API_KEY` and a verified `EMAIL_FROM` sender in deployment secrets.
The user approved Resend for account addresses and password-reset, verification
and invitation links. No biometric images, embeddings or recognition logs are
sent. Text-only requests go to `https://api.resend.com/emails` with a five-second
timeout. Operational delivery errors are fixed messages without tokens/bodies.
Dispatch is asynchronous to avoid tying the public response time to delivery.
There is no durable delivery queue in this phase; alert on delivery failures.

Use `/forgot-password`, `/reset-password` and `/verify-email`. Successful password
reset revokes existing sessions. Recovery never activates pending/suspended
institution access. First-time users still require existing approval/provisioning;
an invitation is not a replacement for the platform's approval gate. Invitation
acceptance requires the invited account's verified-email session.

Enable `REQUIRE_EMAIL_VERIFICATION=true` after testing delivery and verifying
existing approved users. Do not enable it with an unconfigured sender.

## Institution OIDC

Google Workspace and tenant-specific Microsoft 365 OIDC integration was explicitly
approved. The operator must confirm domain ownership with the institution before
adding configuration: static providers are treated as trusted by Better Auth.
Do not infer ownership from a user-provided email address.

Set `INSTITUTION_SSO_JSON` in the secret manager as an array of:

```json
[
  {
    "providerId": "example-university",
    "domain": "example.edu",
    "organizationId": "existing-organization-id",
    "issuer": "https://accounts.google.com",
    "clientId": "replace-with-institution-client-id",
    "clientSecret": "replace-with-institution-client-secret"
  }
]
```

For Microsoft use `https://login.microsoftonline.com/<tenant-uuid>/v2.0`.
Register Better Auth's `/api/auth/sso/callback/<providerId>` HTTPS callback with
the IdP, verify the installed plugin's callback contract, and test both valid
and rejected issuers/domains. Do not use Microsoft `common` or arbitrary discovery
hosts. PKCE is enabled; provider mutation APIs are disabled. The resolver accepts
only configured-provider identities, the exact issuer and domain, and an existing
non-banned account with recorded membership in that provider's university.
Google's verified token must assert `email_verified=true`. No accounts, roles or
memberships are created from an email-domain match. SAML is outside this phase.

## Administrator two-factor rollout

1. Apply Better Auth schema migrations before starting updated services. They
   own the `twoFactor` table and user enrollment fields; application migration 134
   must run after the auth schema migration.
2. Administrators open **Home > Account security**, confirm their password where
   applicable, add the private setup key to an authenticator, verify a code and
   securely save the one-time backup codes. Secrets stay in component memory,
   not browser storage or telemetry. Enabling does not skip code confirmation.
3. The setup UI revokes other sessions after verification. Before enforcing MFA,
   revoke old administrative sessions through Better Auth's administrative
   session controls; include sessions that predate this rollout. Do not assume
   `twoFactorEnabled` alone proves that an old session passed a new challenge.
4. Set `REQUIRE_ADMIN_MFA=true`. Management mutations and API token issuance deny
   un-enrolled admins; the backend revalidates enrollment for existing tokens.
   `/context` and account-security setup remain reachable for enrollment.
5. Password sign-in then uses Better Auth's TOTP/backup-code challenge. OIDC does
   not run this local password challenge: enforced admin SSO additionally needs
   a cryptographically verified ID-token `amr` array containing `mfa`. If the IdP
   does not emit that assurance (often Google configurations), admin SSO is denied;
   use password plus TOTP until the institution configures a supported assertion.
6. Test correct/incorrect/replayed/expired codes, recovery codes, reset session
   revocation, denied un-enrolled admin operations and an ordinary teacher login.

Live email delivery, IdP redirect/callback and authenticator challenge tests are
deployment checks. Local transport/resolver tests use synthetic identities and
never contact the email provider or IdPs.

References: [Better Auth email](https://better-auth.com/docs/concepts/email),
[SSO](https://better-auth.com/docs/plugins/sso),
[two-factor authentication](https://better-auth.com/docs/plugins/2fa).

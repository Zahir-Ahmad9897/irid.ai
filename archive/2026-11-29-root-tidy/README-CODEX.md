# irid.ai Codex Configuration Pack

## Place these files in your repository

```text
irid.ai/
├── AGENTS.md
├── backend/
│   └── AGENTS.md
├── frontend/
│   └── AGENTS.md
├── auth-service/
│   └── AGENTS.md
└── docs/
    ├── CODEX_WORKFLOW.md
    ├── UI_UX_MASTER_TASK.md
    └── FORMAL_VERIFICATION_GUIDE.md
```

`auth-service/AGENTS.md` is based on the documented Better Auth/JWT/JWKS service contract. Review it against the actual auth-service implementation because the auth-service source was not included in the uploaded archives used to generate this pack.

## Codex user configuration

`.codex/config.toml.example` is a reference for the user-level Codex config, not a file that must be committed as active runtime configuration.

On Windows, the active config is normally under:

```text
%USERPROFILE%\.codex\config.toml
```

Keep repository behavior in `AGENTS.md`; keep personal execution/sandbox/tool preferences in the user config.

## Recommended operating profile

- high reasoning for architecture/security/full-stack changes
- medium reasoning for small isolated edits
- workspace-write sandbox
- on-request approval
- hosted web search for current official docs
- GitHub connection for repository/PR context
- browser automation for UI verification
- Deep Research only for genuinely research-heavy questions

## Important local-data note

Do not commit local `.env`, database files, generated FAISS indexes/name mappings, model weights, caches, or biometric images. Treat them as runtime artifacts.

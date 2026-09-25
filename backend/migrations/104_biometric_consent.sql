CREATE TABLE IF NOT EXISTS biometric_consents (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL,
    person_id UUID NOT NULL,
    purpose TEXT NOT NULL CHECK (length(trim(purpose)) > 0),
    legal_basis TEXT NOT NULL CHECK (legal_basis IN ('consent', 'legitimate_interest', 'legal_obligation', 'contract')),
    policy_version TEXT NOT NULL CHECK (length(trim(policy_version)) > 0),
    consent_status TEXT NOT NULL CHECK (consent_status IN ('granted', 'withdrawn', 'expired')),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    withdrawn_at TIMESTAMPTZ,
    recorded_by_user_id TEXT NOT NULL,
    evidence_reference TEXT,
    UNIQUE (organization_id, person_id, purpose, policy_version)
);
CREATE INDEX IF NOT EXISTS biometric_consents_active_idx ON biometric_consents (organization_id, person_id, consent_status);

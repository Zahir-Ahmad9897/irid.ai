const FORBIDDEN_SECRET_PARTS = ['development', 'change-me', 'dev-only', 'replace-with'];

export function isProductionRuntime(environment = process.env) {
  return environment.NODE_ENV === 'production' || environment.ENVIRONMENT === 'production';
}

function strongSecret(value) {
  const normalized = String(value || '');
  return normalized.length >= 32
    && !FORBIDDEN_SECRET_PARTS.some((part) => normalized.toLowerCase().includes(part));
}

export function assertProductionSecurityConfig(environment) {
  if (environment.REQUIRE_EMAIL_VERIFICATION === 'true' && (!environment.RESEND_API_KEY || !environment.EMAIL_FROM)) {
    throw new Error('Email verification requires a configured account email sender.');
  }
  if (!isProductionRuntime(environment)) return;

  const problems = [];
  if (!strongSecret(environment.BETTER_AUTH_SECRET)) {
    problems.push('BETTER_AUTH_SECRET must be a unique secret of at least 32 characters');
  }
  if (!strongSecret(environment.OBE_AGENT_SHARED_SECRET)) {
    problems.push('OBE_AGENT_SHARED_SECRET must be a unique secret of at least 32 characters');
  }
  if (!strongSecret(environment.CAMERA_CREDENTIAL_KEY)) {
    problems.push('CAMERA_CREDENTIAL_KEY must be a unique key of at least 32 characters');
  }
  if (!String(environment.DATABASE_URL || '') || /(?:change-me|dev-only|replace-with)@/i.test(String(environment.DATABASE_URL || ''))) {
    problems.push('DATABASE_URL must contain a non-default production credential');
  }
  if (String(environment.DATABASE_URL || '').includes('iridai-dev-only')) {
    problems.push('DATABASE_URL cannot contain the development database password');
  }
  if (!String(environment.BETTER_AUTH_URL || '').startsWith('https://')) {
    problems.push('BETTER_AUTH_URL must use HTTPS');
  }

  const origins = String(environment.TRUSTED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (!origins.length || origins.some((origin) => !origin.startsWith('https://') || /localhost|127\.0\.0\.1/.test(origin))) {
    problems.push('TRUSTED_ORIGINS must contain only explicit HTTPS production origins');
  }

  if (problems.length) {
    throw new Error(`Unsafe production configuration: ${problems.join('; ')}.`);
  }
}

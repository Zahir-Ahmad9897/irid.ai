import test from 'node:test';
import assert from 'node:assert/strict';
import { assertProductionSecurityConfig } from '../src/runtime-config.js';

const secure = {
  NODE_ENV: 'production',
  BETTER_AUTH_SECRET: 'a'.repeat(40),
  OBE_AGENT_SHARED_SECRET: 'b'.repeat(40),
  CAMERA_CREDENTIAL_KEY: 'c'.repeat(40),
  DATABASE_URL: 'postgresql://iridai:unique-password@postgres/iridai',
  BETTER_AUTH_URL: 'https://irid.example.edu.pk',
  TRUSTED_ORIGINS: 'https://irid.example.edu.pk',
};

test('development configuration remains convenient', () => {
  assert.doesNotThrow(() => assertProductionSecurityConfig({ NODE_ENV: 'development' }));
});

test('email verification cannot be enabled without a working sender configuration', () => {
  assert.throws(() => assertProductionSecurityConfig({ REQUIRE_EMAIL_VERIFICATION: 'true' }), /configured account email sender/);
});

test('unified production mode cannot be bypassed by NODE_ENV=development', () => {
  assert.throws(() => assertProductionSecurityConfig({ ENVIRONMENT: 'production', NODE_ENV: 'development' }), /Unsafe production configuration/);
});

test('secure production configuration is accepted', () => {
  assert.doesNotThrow(() => assertProductionSecurityConfig(secure));
});

test('production rejects defaults, missing keys, HTTP and localhost origins', () => {
  assert.throws(
    () => assertProductionSecurityConfig({
      ...secure,
      BETTER_AUTH_SECRET: 'development-secret-change-before-production',
      OBE_AGENT_SHARED_SECRET: '',
      CAMERA_CREDENTIAL_KEY: '',
      DATABASE_URL: 'postgresql://iridai:iridai-dev-only@postgres/iridai',
      BETTER_AUTH_URL: 'http://localhost:3000',
      TRUSTED_ORIGINS: 'http://localhost:3000',
    }),
    (error) => {
      assert.match(error.message, /BETTER_AUTH_SECRET/);
      assert.match(error.message, /OBE_AGENT_SHARED_SECRET/);
      assert.match(error.message, /CAMERA_CREDENTIAL_KEY/);
      assert.match(error.message, /DATABASE_URL/);
      assert.match(error.message, /BETTER_AUTH_URL/);
      assert.match(error.message, /TRUSTED_ORIGINS/);
      return true;
    },
  );
});

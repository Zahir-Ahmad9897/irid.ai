import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

process.env.CAMERA_CREDENTIAL_KEY = randomBytes(32).toString('base64');
const { decryptCameraSecret, encryptCameraSecret } = await import('../src/camera-secrets.js');

test('camera credentials round-trip through AES-256-GCM', () => {
  const secret = { username: 'cam-user', password: 'synthetic-password' };
  const sealed = encryptCameraSecret(secret);
  assert.doesNotMatch(sealed.toString('latin1'), /synthetic-password/);
  assert.deepEqual(decryptCameraSecret(sealed), secret);
  assert.equal(encryptCameraSecret(null), null);
});

test('tampered, truncated or short-tag credentials are rejected', () => {
  const sealed = encryptCameraSecret({ password: 'synthetic-password' });
  const tampered = Buffer.from(sealed);
  tampered[tampered.length - 1] ^= 0x01;
  assert.throws(() => decryptCameraSecret(tampered));
  assert.throws(() => decryptCameraSecret(sealed.subarray(0, 20)), /Unsupported/);
  const shortTag = Buffer.concat([sealed.subarray(0, 13), sealed.subarray(13, 17)]); // 4-byte tag, no ciphertext
  assert.throws(() => decryptCameraSecret(shortTag));
});

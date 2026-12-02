import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

function key() {
  const configured = process.env.CAMERA_CREDENTIAL_KEY;
  if (configured) {
    const decoded = Buffer.from(configured, 'base64');
    if (decoded.length !== 32) throw new Error('CAMERA_CREDENTIAL_KEY must be a base64-encoded 32-byte key.');
    return decoded;
  }
  if (process.env.NODE_ENV === 'production') throw new Error('CAMERA_CREDENTIAL_KEY is required in production.');
  return createHash('sha256').update(`${process.env.BETTER_AUTH_SECRET}:camera-credentials`).digest();
}

export function encryptCameraSecret(value) {
  if (!value) return null;
  const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), ciphertext]);
}

export function decryptCameraSecret(value) {
  if (!value) return null;
  const payload = Buffer.from(value); if (payload[0] !== 1) throw new Error('Unsupported camera credential format.');
  if (payload.length < 30) throw new Error('Unsupported camera credential format.');
  // Pin the GCM tag to 16 bytes so a truncated tag can never authenticate.
  const decipher = createDecipheriv('aes-256-gcm', key(), payload.subarray(1,13), { authTagLength: 16 }); decipher.setAuthTag(payload.subarray(13,29));
  return JSON.parse(Buffer.concat([decipher.update(payload.subarray(29)), decipher.final()]).toString('utf8'));
}

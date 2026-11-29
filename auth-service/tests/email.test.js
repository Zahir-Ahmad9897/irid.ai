import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccountEmail } from '../src/email.js';

const env = { RESEND_API_KEY: 'synthetic-test-key', EMAIL_FROM: 'Accounts <accounts@example.com>', BETTER_AUTH_URL: 'https://irid.example.com' };

test('email transport is bounded, approved-provider-only, and sends text messages', async () => {
  let captured;
  const mail = createAccountEmail(env, async (url, options) => { captured = { url, options }; return { ok: true }; });
  await mail.send('user@example.com', 'Account link', 'synthetic link');
  assert.equal(captured.url, 'https://api.resend.com/emails');
  assert.equal(captured.options.method, 'POST');
  assert.ok(captured.options.signal instanceof AbortSignal);
  assert.deepEqual(JSON.parse(captured.options.body), { from: env.EMAIL_FROM, to: ['user@example.com'], subject: 'Account link', text: 'synthetic link' });
});

test('missing configuration and provider failure never reveal secrets or pretend success', async () => {
  await assert.rejects(createAccountEmail({}, () => assert.fail('must not send')).send('x', 'x', 'x'), /not configured/);
  for (const fetcher of [async () => ({ ok: false }), async () => { throw new Error('private token'); }]) {
    await assert.rejects(createAccountEmail(env, fetcher).send('x', 'x', 'x'), { message: 'Account email delivery failed.' });
  }
});

test('Better Auth callbacks create recovery, verification and encoded invitation links', async () => {
  const messages = [];
  const mail = createAccountEmail(env, async (_url, options) => { messages.push(JSON.parse(options.body)); return { ok: true }; });
  const user = { email: 'user@example.com' };
  await mail.sendResetPassword({ user, url: 'https://irid.example.com/reset?token=synthetic' });
  await mail.sendVerificationEmail({ user, url: 'https://irid.example.com/verify?token=synthetic' });
  await mail.sendInvitationEmail({ email: user.email, id: 'a&b' });
  assert.equal(messages.length, 3);
  assert.match(messages[0].text, /reset\?token=synthetic/);
  assert.match(messages[2].text, /accept-invitation\?id=a%26b/);
});

// Account addresses and action links only; biometric data must never be sent.
export function createAccountEmail(environment = process.env, fetcher = fetch) {
  const configured = Boolean(environment.RESEND_API_KEY && environment.EMAIL_FROM);
  async function send(to, subject, text) {
    if (!configured) throw new Error('Account email delivery is not configured.');
    try {
      const response = await fetcher('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${environment.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'User-Agent': 'irid.ai-auth' },
        body: JSON.stringify({ from: environment.EMAIL_FROM, to: [to], subject, text }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error('Provider rejected delivery');
    } catch {
      throw new Error('Account email delivery failed.');
    }
  }
  // Background dispatch avoids delivery latency disclosing account existence.
  function dispatch(to, subject, text) {
    if (!configured) throw new Error('Account email delivery is not configured.');
    void send(to, subject, text).catch(() => console.error('Account email delivery failed.'));
  }
  return {
    configured,
    send,
    async sendResetPassword({ user, url }) {
      dispatch(user.email, 'Reset your irid.ai password', `Reset your password using this link:\n${url}\n\nIf you did not request this, ignore this email.`);
    },
    async sendVerificationEmail({ user, url }) {
      dispatch(user.email, 'Verify your irid.ai email', `Verify your email using this link:\n${url}`);
    },
    async sendInvitationEmail({ email, id }) {
      const url = new URL('/accept-invitation', environment.BETTER_AUTH_URL);
      url.searchParams.set('id', id);
      dispatch(email, 'Your irid.ai institution invitation', `Sign in with this email address, then open this invitation:\n${url}`);
    },
  };
}

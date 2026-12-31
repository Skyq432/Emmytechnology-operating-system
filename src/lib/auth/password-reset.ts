// The pure parts of "Forgot password" (safe in node:test). The sending is in
// src/app/api/auth/forgot-password/route.ts.

export const MIN_PASSWORD_LENGTH = 8;
/** One email a minute per person, so nobody can flood a colleague's inbox. */
export const RESET_WAIT_MS = 60_000;

/**
 * The address people open the OS on. Never taken from the request: a forged Host
 * header would otherwise put someone else's website in a genuine EmmyTech email.
 */
export function osUrl(env: Record<string, string | undefined> = process.env): string {
  if (env.NODE_ENV !== 'production') return `http://localhost:${env.PORT || 3000}`;
  return (env.URL?.startsWith('https://') ? env.URL : 'https://emmytechnolocrm.netlify.app').replace(/\/+$/, '');
}

/** The code sits after the #, which browsers never send to a server, so it stays out of logs. */
export function resetLink(base: string, tokenHash: string): string {
  return `${base}/auth/reset-password#code=${encodeURIComponent(tokenHash)}`;
}

export function readResetCode(hash: string): string | null {
  return new URLSearchParams(hash.replace(/^#/, '')).get('code')?.trim() || null;
}

export function sentTooRecently(lastSentAt: string | null | undefined, now = Date.now()): boolean {
  const last = lastSentAt ? Date.parse(lastSentAt) : Number.NaN;
  return Number.isFinite(last) && now - last < RESET_WAIT_MS;
}

export function passwordProblem(password: string, again: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password !== again) return 'The two passwords are not the same.';
  return null;
}

export function resetEmailText(name: string | null | undefined, link: string): string {
  const first = name?.trim().split(/\s+/)[0];
  return [
    `Hello${first ? ` ${first}` : ''},`,
    '',
    'Someone asked to reset the password for your EmmyTech OS account.',
    'Open this link to choose a new password:',
    '',
    link,
    '',
    'The link works once and stops working after a short time.',
    'If you did not ask for this, ignore this email. Your password stays the same.',
    '',
    'EmmyTech OS',
  ].join('\r\n');
}

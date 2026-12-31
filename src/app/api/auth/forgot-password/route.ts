import { NextResponse } from 'next/server';
import { isInternalRole } from '@/lib/auth/roles';
import { osUrl, resetEmailText, resetLink, sentTooRecently } from '@/lib/auth/password-reset';
import { encodeSubject, openSmtp, readSmtpConfig, sanitizeMailHeader, standardHeaders, type SmtpConfig } from '@/lib/sales/documents/smtp';
import { getSupabaseAdmin } from '@/lib/supabase-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// "Forgot password" for staff. The OS makes the reset code itself and sends it from the
// EmmyTech mailbox, because Supabase's own reset email is set up for the ambassador site
// and only works in the browser that asked for it.
//
// The answer is the same whether or not the email belongs to a staff account, so this
// page can't be used to find out who works here.

const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const SAME_ANSWER_MS = 1500;

async function sendReset(email: string, mailbox: SmtpConfig) {
  const admin = getSupabaseAdmin();
  const { data: person, error } = await admin.from('users').select('id,name,role').ilike('email', email.replace(/[\\%_]/g, '\\$&')).limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  if (!person || !isInternalRole(person.role)) return;

  const { data: account } = await admin.auth.admin.getUserById(person.id);
  if (!account.user?.email || sentTooRecently(account.user.recovery_sent_at)) return;

  const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: 'recovery', email: account.user.email });
  if (linkError || !link.properties?.hashed_token) throw new Error(linkError?.message || 'No reset code was made');

  const to = sanitizeMailHeader(account.user.email);
  const message = [
    `From: ${sanitizeMailHeader(mailbox.fromName)} <${sanitizeMailHeader(mailbox.fromEmail)}>`,
    `To: ${to}`,
    `Subject: ${encodeSubject('Reset your EmmyTech OS password')}`,
    ...standardHeaders(mailbox.fromEmail),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    resetEmailText(person.name, resetLink(osUrl(), link.properties.hashed_token)),
    '',
  ].join('\r\n');

  const smtp = await openSmtp(mailbox);
  try {
    await smtp.send(to, message);
  } finally {
    await smtp.close();
  }
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { email?: unknown } | null;
  const email = String(body?.email ?? '').trim();
  if (email.length > 254 || !EMAIL.test(email)) return NextResponse.json({ error: 'Enter your email address.' }, { status: 400 });

  const mailbox = readSmtpConfig('SALES_SMTP');
  if (!mailbox) return NextResponse.json({ error: 'The OS mailbox is not set up, so no email can be sent. Tell your Administrator.' }, { status: 503 });

  const pause = new Promise((resolve) => setTimeout(resolve, SAME_ANSWER_MS));
  try {
    await Promise.all([sendReset(email, mailbox), pause]);
  } catch (error) {
    console.error('Password reset email failed:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'The email could not be sent. Try again in a few minutes.' }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}

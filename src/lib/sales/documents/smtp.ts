import { randomUUID } from 'node:crypto';
import tls from 'node:tls';

// The OS mail sender: receipts (PDF attached) and Marketing > Email both go through openSmtp().

export function sanitizeMailHeader(value: string): string {
  return String(value || '').replace(/[\r\n]+/g, ' ').trim();
}

/** Subjects with ₦, emoji or accents must be encoded, or some inboxes show question marks. */
export function encodeSubject(value: string): string {
  const subject = sanitizeMailHeader(value);
  if (/^[\x20-\x7e]*$/.test(subject)) return subject;
  const parts: string[] = [];
  let part = '';
  for (const char of subject) {
    if (Buffer.byteLength(part + char) > 42) {
      parts.push(part);
      part = '';
    }
    part += char;
  }
  return [...parts, part].map((p) => `=?UTF-8?B?${Buffer.from(p).toString('base64')}?=`).join('\r\n ');
}

/** Date and Message-ID: mail without them is more likely to land in spam. */
export function standardHeaders(fromEmail: string): string[] {
  return [`Date: ${new Date().toUTCString().replace('GMT', '+0000')}`, `Message-ID: <${randomUUID()}@${fromEmail.split('@')[1] || 'emmytechnology.com'}>`];
}

export function wrapBase64(value: Buffer): string {
  return value.toString('base64').replace(/(.{76})/g, '$1\r\n');
}

export function buildMimeMessage(input: {
  fromName: string;
  fromEmail: string;
  to: string;
  subject: string;
  text: string;
  filename: string;
  pdf: Buffer;
}): string {
  const boundary = `emmytech-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const fromName = sanitizeMailHeader(input.fromName);
  const fromEmail = sanitizeMailHeader(input.fromEmail);
  const to = sanitizeMailHeader(input.to);
  const subject = encodeSubject(input.subject);
  const filename = sanitizeMailHeader(input.filename).replace(/["\\]/g, '_');

  return [
    `From: ${fromName} <${fromEmail}>`,
    `To: ${to}`,
    `Subject: ${subject}`,
    ...standardHeaders(fromEmail),
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    input.text,
    '',
    `--${boundary}`,
    `Content-Type: application/pdf; name="${filename}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${filename}"`,
    '',
    wrapBase64(input.pdf),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

function readResponse(socket: tls.TLSSocket): Promise<{ code: number; text: string }> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const cleanup = () => {
      socket.off('data', onData);
      socket.off('error', onError);
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/).filter(Boolean);
      if (!lines.length) return;
      const last = lines[lines.length - 1];
      const match = last.match(/^(\d{3})\s/);
      if (!match) return;
      cleanup();
      resolve({ code: Number(match[1]), text: buffer.trim() });
    };
    socket.on('data', onData);
    socket.on('error', onError);
  });
}

/** `code` is the mail server's answer: 5xx means this address or message was refused for good. */
export class SmtpError extends Error {
  code: number;
  constructor(message: string, code: number) {
    super(message);
    this.code = code;
  }
}

// `label` replaces the line in error messages: the sign-in lines carry the password.
async function command(socket: tls.TLSSocket, line: string, expected: number | number[], label = line.split(' ')[0]) {
  socket.write(`${line}\r\n`);
  const response = await readResponse(socket);
  const codes = Array.isArray(expected) ? expected : [expected];
  if (!codes.includes(response.code)) throw new SmtpError(`SMTP ${label} failed: ${response.text}`, response.code);
  return response;
}

export type SmtpConfig = { host: string; port: number; user: string; pass: string; fromEmail: string; fromName: string };

/** SALES_SMTP_* is the shop mailbox. MARKETING_SMTP_* is the email sending company. Null when not set up. */
export function readSmtpConfig(prefix: 'SALES_SMTP' | 'MARKETING_SMTP'): SmtpConfig | null {
  const read = (name: string) => process.env[`${prefix}_${name}`]?.trim() || '';
  const host = read('HOST');
  const user = read('USER');
  const pass = process.env[`${prefix}_PASS`] || '';
  const fromEmail = read('FROM_EMAIL') || (user.includes('@') ? user : '');
  if (!host || !user || !pass || !fromEmail) return null;
  return { host, port: Number(read('PORT') || 465), user, pass, fromEmail, fromName: read('FROM_NAME') || 'Emmy Technology' };
}

/** Signs in once; send() can then be called many times. Always close(). */
export async function openSmtp(config: SmtpConfig) {
  if (!Number.isFinite(config.port) || config.port <= 0) throw new Error('Invalid SMTP port');
  const socket = tls.connect({ host: config.host, port: config.port, servername: config.host, rejectUnauthorized: true });
  socket.setTimeout(20000, () => socket.destroy(new Error('SMTP connection timed out')));
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('secureConnect', resolve);
      socket.once('error', reject);
    });
    const greeting = await readResponse(socket);
    if (greeting.code !== 220) throw new SmtpError(`SMTP greeting failed: ${greeting.text}`, greeting.code);
    await command(socket, `EHLO ${process.env.SALES_SMTP_HELO || 'emmytechnology.com'}`, 250);
    await command(socket, 'AUTH LOGIN', 334);
    await command(socket, Buffer.from(config.user).toString('base64'), 334, 'sign-in');
    await command(socket, Buffer.from(config.pass).toString('base64'), 235, 'sign-in');
  } catch (error) {
    socket.destroy();
    throw error;
  }

  return {
    async send(to: string, message: string) {
      try {
        await command(socket, `MAIL FROM:<${sanitizeMailHeader(config.fromEmail)}>`, 250);
        await command(socket, `RCPT TO:<${sanitizeMailHeader(to)}>`, [250, 251]);
        await command(socket, 'DATA', 354);
        socket.write(`${message.replace(/^\./gm, '..')}\r\n.\r\n`);
        const response = await readResponse(socket);
        if (response.code !== 250) throw new SmtpError(`SMTP DATA failed: ${response.text}`, response.code);
      } catch (error) {
        // A refused address must not spoil the next one on the same connection.
        if (error instanceof SmtpError) await command(socket, 'RSET', 250).catch(() => undefined);
        throw error;
      }
    },
    async close() {
      if (!socket.destroyed) await command(socket, 'QUIT', 221).catch(() => undefined);
      socket.end();
    },
  };
}

export async function sendSalesEmail(input: {
  to: string;
  subject: string;
  text: string;
  filename: string;
  pdf: Buffer;
}) {
  const config = readSmtpConfig('SALES_SMTP');
  if (!config) throw new Error('Sales SMTP is not configured');
  const to = sanitizeMailHeader(input.to);
  if (!to || !to.includes('@')) throw new Error('Invalid recipient email');

  const mailbox = await openSmtp(config);
  try {
    await mailbox.send(to, buildMimeMessage({ ...input, to, fromName: config.fromName, fromEmail: config.fromEmail }));
    return { success: true as const };
  } finally {
    await mailbox.close();
  }
}

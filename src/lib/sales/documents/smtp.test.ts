// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMimeMessage, encodeSubject, sanitizeMailHeader } from './smtp.ts';

test('sanitizeMailHeader strips CRLF header injection', () => {
  assert.equal(sanitizeMailHeader('Receipt\r\nBcc: attacker@example.com'), 'Receipt Bcc: attacker@example.com');
});

test('buildMimeMessage creates a PDF attachment without exposing raw binary', () => {
  const message = buildMimeMessage({
    fromName: 'Emmy Technology', fromEmail: 'support@emmytechnology.com', to: 'customer@example.com',
    subject: 'Payment Receipt RCT-P-1', text: 'Attached is your receipt.', filename: 'RCT-P-1.pdf', pdf: Buffer.from('%PDF-test'),
  });
  assert.match(message, /Content-Type: multipart\/mixed/);
  assert.match(message, /Content-Type: application\/pdf/);
  assert.match(message, /Content-Disposition: attachment; filename="RCT-P-1.pdf"/);
  assert.match(message, /JVBERi10ZXN0/);
  assert.doesNotMatch(message, /%PDF-test/);
});

test('subjects stay plain when they can, and ₦ or emoji survive when they cannot', () => {
  assert.equal(encodeSubject('Payment Receipt RCT-P-1'), 'Payment Receipt RCT-P-1');
  const subject = 'Laptops from ₦150,000 this Christmas 🎄 at Sango and UI, come and see';
  const encoded = encodeSubject(subject);
  assert.ok(encoded.split('\r\n ').every((line) => line.length <= 75));
  assert.equal(encoded.split('\r\n ').map((p) => Buffer.from(p.slice(10, -2), 'base64').toString()).join(''), subject);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { osUrl, passwordProblem, readResetCode, resetEmailText, resetLink, sentTooRecently } from './password-reset.ts';

test('the link always points at the OS and its code can be read back', () => {
  assert.equal(osUrl({ NODE_ENV: 'production', URL: 'https://os.example.com/' }), 'https://os.example.com');
  assert.equal(osUrl({ NODE_ENV: 'production', URL: 'http://not-secure.example' }), 'https://emmytechnolocrm.netlify.app');
  const link = resetLink('https://os.example.com', 'pkce_a+b/c=');
  assert.equal(new URL(link).search, '', 'the code must not be in the part servers see');
  assert.equal(readResetCode(new URL(link).hash), 'pkce_a+b/c=');
  assert.equal(readResetCode(''), null);
});

test('password rules', () => {
  assert.match(passwordProblem('short', 'short') ?? '', /at least 8/);
  assert.match(passwordProblem('long enough', 'long enougH') ?? '', /not the same/);
  assert.equal(passwordProblem('long enough', 'long enough'), null);
});

test('one email a minute', () => {
  const now = Date.parse('2026-12-30T12:00:00Z');
  assert.equal(sentTooRecently('2026-12-30T11:59:30Z', now), true);
  assert.equal(sentTooRecently('2026-12-30T11:58:00Z', now), false);
  assert.equal(sentTooRecently(null, now), false);
});

test('the email greets by first name and carries the link', () => {
  const text = resetEmailText('Ada Obi', 'https://os.example.com/x');
  assert.match(text, /^Hello Ada,/);
  assert.match(text, /https:\/\/os\.example\.com\/x/);
  assert.match(resetEmailText(null, 'x'), /^Hello,/);
});

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { apiModuleDenial } from './roles.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const apiDir = path.join(root, 'src/app/api');
const routes = (readdirSync(apiDir, { recursive: true }) as string[])
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => file.endsWith('route.ts'));
const source = (file: string) => readFileSync(path.join(apiDir, file), 'utf8');

test('CRM API: no login is refused, and so is a login without CRM access', () => {
  assert.equal(apiModuleDenial(false, null, 'crm')?.status, 401);
  for (const role of ['ambassador', 'front_desk', 'technician', null, undefined, 'made_up']) {
    assert.equal(apiModuleDenial(true, role, 'crm')?.status, 403, String(role));
  }
});

test('CRM API: every role that can open the CRM can still use it', () => {
  for (const role of ['super_admin', 'admin', 'growth_lead', 'marketing_manager', 'operations_lead', 'sales_analyst']) {
    assert.equal(apiModuleDenial(true, role, 'crm'), null, role);
  }
});

test('CRM routes check access before they touch any data', () => {
  for (const file of ['crm/identities/route.ts', 'crm/action/route.ts']) {
    const handler = source(file).split(/export async function (?:GET|POST)\(/)[1];
    const check = handler.indexOf('denyModuleApiAccess("crm")');
    assert.ok(check > -1, `${file} has no access check`);
    for (const work of ['request.json()', 'process.env', 'fetch(', 'requestRows(']) {
      const at = handler.indexOf(work);
      assert.ok(at === -1 || at > check, `${file} runs ${work} before the access check`);
    }
  }
});

// These two are meant for people without a staff login: resetting a password, and guests
// answering on their phones in Read the Room.
const PUBLIC_ROUTES = ['auth/forgot-password/route.ts', 'rtr/play/route.ts'];

test('any API route holding the database master key checks who is calling', () => {
  const unguarded = routes.filter((file) => {
    const text = source(file);
    const hasMasterKey = /SUPABASE_SECRET_KEY|getSupabaseAdmin/.test(text);
    const checksCaller = /denyModuleApiAccess\(|auth\.getUser\(/.test(text);
    return hasMasterKey && !checksCaller && !PUBLIC_ROUTES.includes(file);
  });
  assert.deepEqual(unguarded, []);
});

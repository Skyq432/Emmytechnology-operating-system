import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const route = readFileSync(path.join(root, 'src/app/api/marketing/spin-wheel/route.ts'), 'utf8');

test('Spin Wheel admin API uses centralized Marketing RBAC instead of legacy admin literal', () => {
  assert.match(route, /canAccessModule\(/);
  assert.match(route, /isInternalRole\(/);
  assert.doesNotMatch(route, /profile\?\.role\s*===\s*["']admin["']/);
});

const gameRoute = readFileSync(path.join(root, 'src/app/api/marketing/game/route.ts'), 'utf8');

test('EmmyTechooooo! game API uses centralized Marketing RBAC and no shared host password', () => {
  assert.match(gameRoute, /canAccessModule\(profile\.role, "marketing"\)/);
  assert.match(gameRoute, /isInternalRole\(/);
  assert.doesNotMatch(gameRoute, /QUIZ_HOST_PIN|x-quiz-host-pin/);
});

test('EmmyTechooooo! sales and stock actions run as the signed-in staff member', () => {
  for (const action of ['stand-sale', 'move-stock', 'end-event']) {
    assert.match(gameRoute, new RegExp(`"${action}": \{[^}]*as: "staff"`));
  }
  assert.doesNotMatch(gameRoute, /"claim-action"[^\n]*p_amount/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callsThatCameTrue, cleanQuestion, kahootPoints, makePin, percentOf, picksAllowed, rankRows, speakerTitle } from './logic.ts';

test('Kahoot points: right answers score 500-1000, faster scores more, wrong scores 0', () => {
  assert.equal(kahootPoints(true, 0), 1000);
  assert.equal(kahootPoints(true, 10_000), 750);
  assert.equal(kahootPoints(true, 20_000), 500);
  assert.equal(kahootPoints(true, 99_000), 500);
  assert.equal(kahootPoints(false, 0), 0);
});

test('the speaker picks 3, but never everyone in the room', () => {
  assert.equal(picksAllowed(3, 8), 3);
  assert.equal(picksAllowed(3, 3), 2);
  assert.equal(picksAllowed(3, 2), 1);
  assert.equal(picksAllowed(3, 1), 1);
  assert.equal(picksAllowed(3, 0), 0);
});

test('speaker titles match the approved plan and are all compliments', () => {
  assert.equal(speakerTitle(82).title, 'Mind Reader');
  assert.equal(speakerTitle(80).title, 'Mind Reader');
  assert.equal(speakerTitle(79).title, 'Sharp Eye');
  assert.equal(speakerTitle(50).title, 'Sharp Eye');
  assert.equal(speakerTitle(49).title, 'Still Learning Us');
  assert.equal(percentOf(0, 0), 0);
  assert.equal(percentOf(25, 30), 83);
});

test('leaderboard: equal scores share a place', () => {
  const rows = rankRows([
    { player_id: 'a', name: 'Bayo', avatar_url: null, score: 900, correct: 1, answered: 2 },
    { player_id: 'b', name: 'Ada', avatar_url: null, score: 900, correct: 1, answered: 1 },
    { player_id: 'c', name: 'Chidi', avatar_url: null, score: 1500, correct: 2, answered: 2 },
    { player_id: 'd', name: 'Dami', avatar_url: null, score: 0, correct: 0, answered: 3 },
  ]);
  assert.deepEqual(rows.map((r) => [r.name, r.rank]), [
    ['Chidi', 1],
    ['Ada', 2],
    ['Bayo', 2],
    ['Dami', 4],
  ]);
  // Speaker picked Ada, Dami and Chidi for the top 3: Ada (tied 2nd) and Chidi came true.
  assert.deepEqual(callsThatCameTrue(['b', 'd', 'c'], rows, 3), ['b', 'c']);
});

test('question form: blanks dropped, right answer kept, mistakes explained', () => {
  const ok = cleanQuestion({ prompt: ' What comes first? ', options: ['Listen', '', 'Discount', ''], correct: 2 }, 1);
  assert.deepEqual(ok, { ok: true, value: { prompt: 'What comes first?', options: ['Listen', 'Discount'], correct: 1 } });
  assert.equal(cleanQuestion({ prompt: 'Q', options: ['A', 'B'], correct: -1 }, 3).ok, false);
  assert.equal(cleanQuestion({ prompt: '', options: ['A', 'B'], correct: 0 }, 1).ok, false);
  assert.equal(cleanQuestion({ prompt: 'Q', options: ['A', 'a'], correct: 0 }, 1).ok, false);
  assert.equal(cleanQuestion({ prompt: 'Q', options: ['A', '', '', ''], correct: 0 }, 1).ok, false);
});

test('game codes have 6 numbers', () => {
  assert.match(makePin(() => 0), /^[0-9]{6}$/);
  assert.match(makePin(() => 0.999999), /^[0-9]{6}$/);
});

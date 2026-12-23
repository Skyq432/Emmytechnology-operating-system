import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanQuestion, cleanTypedName, isHiddenAccount, tidyName, fastestRight, hitPlaces, kahootPoints, makePin, nextStep, percentOf, pickPlace, rankRows, speakerTitle } from './logic.ts';

test('Kahoot points over 10 seconds: right scores 500-1000, faster scores more, wrong scores 0', () => {
  assert.equal(kahootPoints(true, 0), 1000);
  assert.equal(kahootPoints(true, 5_000), 750);
  assert.equal(kahootPoints(true, 10_000), 500);
  assert.equal(kahootPoints(true, 99_000), 500);
  assert.equal(kahootPoints(false, 0), 0);
});

test('a call counts in the top 3 of a full room, never more than a third of the room', () => {
  assert.equal(hitPlaces(20), 3);
  assert.equal(hitPlaces(9), 3);
  assert.equal(hitPlaces(8), 2);
  assert.equal(hitPlaces(6), 2);
  assert.equal(hitPlaces(5), 1);
  assert.equal(hitPlaces(2), 1);
});

test("the speaker's pick: place among the right answers, wrong or no answer is a miss", () => {
  const answers = [
    { player_id: 'ada', correct: true, ms: 3200 },
    { player_id: 'bayo', correct: false, ms: 900 },
    { player_id: 'chidi', correct: true, ms: 1500 },
    { player_id: 'dami', correct: true, ms: 6000 },
  ];
  assert.deepEqual(fastestRight(answers).map((a) => a.player_id), ['chidi', 'ada', 'dami']);
  assert.equal(pickPlace('ada', answers), 2);
  assert.equal(pickPlace('bayo', answers), null);
  assert.equal(pickPlace('eze', answers), null);
  assert.equal(pickPlace(null, answers), null);
});

test('speaker titles are all compliments', () => {
  assert.equal(speakerTitle(100).title, 'Mind Reader');
  assert.equal(speakerTitle(60).title, 'Mind Reader');
  assert.equal(speakerTitle(59).title, 'Sharp Eye');
  assert.equal(speakerTitle(30).title, 'Sharp Eye');
  assert.equal(speakerTitle(29).title, 'Still Learning Us');
  assert.equal(speakerTitle(0).title, 'Still Learning Us');
  assert.equal(percentOf(0, 0), 0);
  assert.equal(percentOf(7, 20), 35);
});

test('two rounds: a break between them, the board after the last question', () => {
  const rounds = [1, 1, 1, 2, 2];
  assert.deepEqual(nextStep(rounds, 0), { kind: 'question', index: 1 });
  assert.deepEqual(nextStep(rounds, 2), { kind: 'break', index: 3 });
  assert.deepEqual(nextStep(rounds, 3), { kind: 'question', index: 4 });
  assert.deepEqual(nextStep(rounds, 4), { kind: 'board' });
  // Only one round filled in: no break at all.
  assert.deepEqual(nextStep([2, 2], 0), { kind: 'question', index: 1 });
  assert.deepEqual(nextStep([2, 2], 1), { kind: 'board' });
});

test('leaderboard: equal scores share a place', () => {
  const rows = rankRows([
    { player_id: 'a', name: 'Bayo', score: 900, correct: 1, answered: 2 },
    { player_id: 'b', name: 'Ada', score: 900, correct: 1, answered: 1 },
    { player_id: 'c', name: 'Chidi', score: 1500, correct: 2, answered: 2 },
    { player_id: 'd', name: 'Dami', score: 0, correct: 0, answered: 3 },
  ]);
  assert.deepEqual(rows.map((r) => [r.name, r.rank]), [
    ['Chidi', 1],
    ['Ada', 2],
    ['Bayo', 2],
    ['Dami', 4],
  ]);
});

test('question form: blanks dropped, right answer and round kept, mistakes explained', () => {
  const ok = cleanQuestion({ prompt: ' What comes first? ', options: ['Listen', '', 'Discount', ''], correct: 2, round: 2 }, 'Round 2, question 1');
  assert.deepEqual(ok, { ok: true, value: { prompt: 'What comes first?', options: ['Listen', 'Discount'], correct: 1, round: 2 } });
  assert.equal(cleanQuestion({ prompt: 'Q', options: ['A', 'B'], correct: -1, round: 1 }, 'Q3').ok, false);
  assert.equal(cleanQuestion({ prompt: '', options: ['A', 'B'], correct: 0, round: 1 }, 'Q1').ok, false);
  assert.equal(cleanQuestion({ prompt: 'Q', options: ['A', 'a'], correct: 0, round: 1 }, 'Q1').ok, false);
  assert.equal(cleanQuestion({ prompt: 'Q', options: ['A', '', '', ''], correct: 0, round: 1 }, 'Q1').ok, false);
});

test('game codes have 6 numbers', () => {
  assert.match(makePin(() => 0), /^[0-9]{6}$/);
  assert.match(makePin(() => 0.999999), /^[0-9]{6}$/);
});

test('join list: test, shared and admin accounts hidden; names tidied; typed names checked', () => {
  for (const n of ['testing', 'testing@123', 'Emmy Tech Admin', 'Event Stand', '  ']) assert.equal(isHiddenAccount(n), true, n);
  for (const n of ['Grace Kayode', 'MUDASHIRU IBRAHIM', 'Oluwadamife Sobowale ', 'sulaimonabdulquddus']) assert.equal(isHiddenAccount(n), false, n);
  assert.equal(tidyName('MUDASHIRU  IBRAHIM'), 'Mudashiru Ibrahim');
  assert.equal(tidyName('grace kayode'), 'Grace Kayode');
  assert.equal(tidyName('Oluwadamife Sobowale '), 'Oluwadamife Sobowale');
  assert.equal(tidyName("o'neil ade-bayo"), "O'Neil Ade-Bayo");
  assert.deepEqual(cleanTypedName('  bola   ADE '), { ok: true, name: 'Bola Ade' });
  assert.equal(cleanTypedName('b').ok, false);
  assert.equal(cleanTypedName('<b>hi</b>').ok, false);
});

test('up to 3 picks a question, saved at question + slot * 1000', async () => {
  const { MAX_PICKS, pickPosition, pickQuestion } = await import('./logic.ts');
  assert.equal(MAX_PICKS, 3);
  assert.equal(pickPosition(7, 0), 7);
  assert.equal(pickPosition(7, 2), 2007);
  assert.equal(pickQuestion(2007), 7);
  assert.equal(pickQuestion(24), 24);
});

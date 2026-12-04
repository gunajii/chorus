import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyGuess, buildSnapshot, offBoard, isClose, suggestionToPrompt, dayNumber, isAcceptableAnswer, isOver, nextStreak, resolveKey, scoreOf, shareGrid, type Prompt } from '../src/shared/chorus.ts';
import { PROMPTS } from '../src/shared/prompts.ts';

const pizza: Prompt = PROMPTS[0]!; // pepperoni 30, cheese 22, mushroom 16, chicken 14, onion 9, pineapple 9
const none = { counts: {}, labels: {}, voters: 0 };

test('100 questions, every answer one word and keys unique', () => {
  assert.equal(PROMPTS.length, 100);
  for (const p of PROMPTS) assert.equal(new Set(p.o.map((o) => o.k)).size, p.o.length, p.q);
});

test('resolveKey: aliases, plurals, one typo on long words, new answers', () => {
  const cats = PROMPTS[1]!;
  assert.equal(resolveKey(cats, 'Dog'), 'dogs');
  assert.equal(resolveKey(pizza, 'Pepperonis'), 'pepperoni');
  assert.equal(resolveKey(pizza, 'peperoni'), 'pepperoni');
  assert.equal(resolveKey(pizza, 'olive'), 'olive');
  assert.equal(resolveKey(pizza, 'olives', { olive: 'Olive' }), 'olive');
  assert.equal(resolveKey(pizza, '  '), '');
});

test('day one: the seed decides the top 5', () => {
  const s = buildSnapshot(pizza, none);
  assert.deepEqual(s.ranked.map((r) => r.k), ['pepperoni', 'cheese', 'mushroom', 'chicken', 'onion']);
  assert.equal(s.budget, 7);
});

test('the subreddit takes over as votes come in', () => {
  const t = { counts: { pineapple: 30, cheese: 10 }, labels: {}, voters: 40 };
  const s = buildSnapshot(pizza, t);
  assert.equal(s.ranked[0]!.k, 'pineapple');
});

test('a new answer needs 3 voters to enter, and keeps its typed label', () => {
  const two = buildSnapshot(pizza, { counts: { olive: 2 }, labels: { olive: 'Olive' }, voters: 2 });
  assert.ok(!two.ranked.some((r) => r.k === 'olive'));
  const many = buildSnapshot(pizza, { counts: { olive: 25 }, labels: { olive: 'Olive' }, voters: 30 });
  assert.equal(many.ranked[0]!.l, 'Olive');
});

test('guessing, scoring and the end of a game', () => {
  const s = buildSnapshot(pizza, none);
  let g = applyGuess(s, [], 'pepperoni', 'Pepperoni')!;
  assert.equal(applyGuess(s, g, 'pepperoni', 'Pepperoni'), null);
  g = applyGuess(s, g, 'olive', 'Olive')!;
  assert.equal(scoreOf(s, g), 100);
  assert.equal(shareGrid(s, g), '🟪⬛⬛⬛⬛');
  for (const k of ['a', 'b', 'c', 'd']) g = applyGuess(s, g, k, k)!;
  assert.ok(!isOver(s, g));
  g = applyGuess(s, g, 'e', 'e')!;
  assert.ok(isOver(s, g)); // 7 guesses used
});

test('answers shown to the subreddit are filtered', () => {
  assert.ok(isAcceptableAnswer('Pineapple'));
  assert.ok(isAcceptableAnswer('ice cream'));
  assert.ok(!isAcceptableAnswer('this is a sentence'));
  assert.ok(!isAcceptableAnswer('a'.repeat(25)));
  assert.ok(!isAcceptableAnswer('shitpost'));
});

test('days and streaks', () => {
  assert.equal(dayNumber('2026-12-04', '2026-12-06'), 2);
  const a = nextStreak(null, '2026-12-04');
  const b = nextStreak(a, '2026-12-05');
  assert.equal(b.cur, 2);
  const c = nextStreak(b, '2026-12-07');
  assert.deepEqual([c.cur, c.best], [1, 2]);
});

test('near misses are "close" without naming the answer', () => {
  const s = buildSnapshot(pizza, none);
  assert.ok(isClose(s, [], 'peperonni')); // two letters off
  assert.ok(isClose(s, [], 'mush')); // start of "mushroom"
  assert.ok(!isClose(s, [], 'olive'));
  assert.ok(!isClose(s, [], 'ham')); // too short to judge
  const found = applyGuess(s, [], 'mushroom', 'Mushroom')!;
  assert.ok(!isClose(s, found, 'mush')); // already found: no hint
});

test('player-suggested questions are checked', () => {
  const ok = suggestionToPrompt('  Best   snack at the movies?', ['Popcorn', 'Nachos', 'popcorn', 'Candy']);
  assert.ok(typeof ok !== 'string');
  assert.equal(ok.q, 'Best snack at the movies?');
  assert.deepEqual(ok.o.map((o) => [o.k, o.w]), [['popcorn', 3], ['nachos', 2], ['candy', 1]]);
  assert.equal(typeof suggestionToPrompt('Best snack at the movies', ['a1', 'b2', 'c3']), 'string'); // no "?"
  assert.equal(typeof suggestionToPrompt('Best snack at the movies?', ['Popcorn', 'Nachos']), 'string'); // too few
  assert.equal(typeof suggestionToPrompt('Best snack at the movies?', ['Popcorn', 'Nachos', 'shit']), 'string');
});

test('a miss just off the board says where it ranked', () => {
  const s = buildSnapshot(pizza, none);
  assert.deepEqual(offBoard(s, 'pineapple'), { rank: 5, pct: 9 }); // shown as #6
  assert.equal(offBoard(s, 'olive'), null);
  assert.equal(offBoard({ ...s, rest: undefined }, 'pineapple'), null); // snapshots saved before this change
});

test('a planted answer needs 5 % of all voters, not just 3 friends', () => {
  const counts: Record<string, number> = { banana: 3, pepperoni: 97 };
  const big = buildSnapshot(pizza, { counts, labels: { banana: 'Banana' }, voters: 100 });
  assert.ok(!big.ranked.some((r) => r.k === 'banana') && !(big.rest ?? []).some((r) => r.k === 'banana'));
  const small = buildSnapshot(pizza, { counts: { banana: 3, cheese: 7 }, labels: { banana: 'Banana' }, voters: 10 });
  assert.ok([...small.ranked, ...(small.rest ?? [])].some((r) => r.k === 'banana'));
});

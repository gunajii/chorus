import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyGuess,
  buildSnapshot,
  dayNumber,
  isAcceptableAnswer,
  isClose,
  isOver,
  nextStreak,
  norm,
  offBoard,
  resolveKey,
  scoreOf,
  shareGrid,
  suggestionToPrompt,
  fastScore,
  isDailyWorthy,
  pickFastQuestions,
  type Prompt,
} from '../src/shared/chorus.ts';
import { DAILY, SURVEY } from '../src/shared/survey.ts';

// A fixture shaped like a survey question: 100 respondents.
const pizza: Prompt = {
  q: 'Name a pizza topping.',
  n: 100,
  src: 'survey',
  o: [
    { l: 'Pepperoni', k: 'pepperoni', w: 30 },
    { l: 'Cheese', k: 'cheese', w: 22 },
    { l: 'Mushroom', k: 'mushroom', w: 16 },
    { l: 'Chicken', k: 'chicken', w: 14 },
    { l: 'Onion', k: 'onion', w: 9 },
    { l: 'Pineapple', k: 'pineapple', w: 9 },
  ],
};
const none = { counts: {}, labels: {}, voters: 0 };

test('survey data: 36 questions, sound counts, unique keys and aliases', () => {
  assert.equal(SURVEY.length, 36);
  for (const p of SURVEY) {
    assert.equal(p.src, 'survey');
    assert.ok(p.o.length >= 4, p.q);
    assert.ok(p.o.reduce((s, o) => s + o.w, 0) <= p.n!, p.q);
    assert.ok(p.o.every((o, i) => i === 0 || o.w <= p.o[i - 1]!.w), `${p.q}: counts in order`);
    const keys = new Set(p.o.map((o) => o.k));
    assert.equal(keys.size, p.o.length, p.q);
    const aliases = p.o.flatMap((o) => o.a ?? []);
    assert.equal(new Set(aliases).size, aliases.length, `${p.q}: an alias in two groups`);
    for (const a of aliases) assert.ok(!keys.has(a) && a === norm(a), `${p.q}: alias ${a}`);
  }
});

test('resolveKey: labels, the survey’s own wordings, plurals, one typo, new answers', () => {
  const night = SURVEY.find((p) => p.id === 'r2q8')!;
  assert.equal(resolveKey(night, 'Security Guard'), 'securityguard');
  assert.equal(resolveKey(night, 'watchman'), 'securityguard'); // a survey answer inside that group
  assert.equal(resolveKey(night, 'nurse'), 'doctor');
  assert.equal(resolveKey(pizza, 'Pepperonis'), 'pepperoni');
  assert.equal(resolveKey(pizza, 'peperoni'), 'pepperoni');
  assert.equal(resolveKey(pizza, 'olive'), 'olive');
  assert.equal(resolveKey(pizza, 'olives', { olive: 'Olive' }), 'olive');
  assert.equal(resolveKey(pizza, '  '), '');
});

test('day one: the survey decides; percentages are shares of real people', () => {
  const s = buildSnapshot(pizza, none);
  assert.deepEqual(s.ranked.map((r) => [r.k, r.pct]), [['pepperoni', 30], ['cheese', 22], ['mushroom', 16], ['chicken', 14], ['onion', 9]]);
  assert.equal(s.respondents, 100);
  assert.equal(s.budget, 7);
});

test('the subreddit’s answers are added to the survey’s', () => {
  const s = buildSnapshot(pizza, { counts: { pineapple: 30, cheese: 10 }, labels: {}, voters: 40 });
  assert.deepEqual(s.ranked.slice(0, 2).map((r) => [r.k, r.pct]), [['pineapple', 28], ['cheese', 23]]); // 39/140, 32/140
});

test('a new answer needs 3 voters, keeps its typed label, and a small group can’t plant one', () => {
  assert.ok(!buildSnapshot(pizza, { counts: { olive: 2 }, labels: {}, voters: 2 }).ranked.some((r) => r.k === 'olive'));
  const many = buildSnapshot(pizza, { counts: { olive: 25 }, labels: { olive: 'Olive' }, voters: 30 });
  assert.equal(many.ranked.find((r) => r.k === 'olive')!.l, 'Olive');
  const big = buildSnapshot(pizza, { counts: { banana: 3, pepperoni: 97 }, labels: {}, voters: 100 });
  assert.ok(![...big.ranked, ...(big.rest ?? [])].some((r) => r.k === 'banana')); // 3 of 100 < 5 %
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

test('near misses are "close" without naming the answer', () => {
  const s = buildSnapshot(pizza, none);
  assert.ok(isClose(s, [], 'peperonni'));
  assert.ok(isClose(s, [], 'mush'));
  assert.ok(!isClose(s, [], 'olive'));
  assert.ok(!isClose(s, [], 'ham'));
  assert.ok(!isClose(s, applyGuess(s, [], 'mushroom', 'Mushroom')!, 'mush'));
  const school = SURVEY.find((p) => p.id === 'r1q2')!;
  const ss = buildSnapshot(school, none);
  assert.ok(!isClose(ss, [], 'sicc')); // without the wordings, only the key "sickorhurt" is known…
  assert.ok(isClose(ss, [], 'sicc', school)); // …with them, "sick" is one letter away
});

test('a miss just off the board says where it ranked', () => {
  const s = buildSnapshot(pizza, none);
  assert.deepEqual(offBoard(s, 'pineapple'), { rank: 5, pct: 9 }); // shown as #6
  assert.equal(offBoard(s, 'olive'), null);
  assert.equal(offBoard({ ...s, rest: undefined }, 'pineapple'), null); // snapshots saved before #6–#10 existed
});

test('answers shown to the subreddit are filtered', () => {
  assert.ok(isAcceptableAnswer('Pineapple'));
  assert.ok(isAcceptableAnswer('ice cream'));
  assert.ok(!isAcceptableAnswer('this is a sentence'));
  assert.ok(!isAcceptableAnswer('a'.repeat(25)));
  assert.ok(!isAcceptableAnswer('shitpost'));
});

test('player-suggested questions: checked, and each example counts as one answer', () => {
  const ok = suggestionToPrompt('  Best   snack at the movies?', ['Popcorn', 'Nachos', 'popcorn', 'Candy']);
  assert.ok(typeof ok !== 'string');
  assert.equal(ok.q, 'Best snack at the movies?');
  assert.equal(ok.src, 'player');
  assert.deepEqual(ok.o.map((o) => [o.k, o.w]), [['popcorn', 1], ['nachos', 1], ['candy', 1]]);
  const snap = buildSnapshot(ok, { counts: { nachos: 2 }, labels: {}, voters: 2 });
  assert.deepEqual(snap.ranked.map((r) => [r.k, r.pct]), [['nachos', 60], ['popcorn', 20], ['candy', 20]]); // 3/5, 1/5, 1/5
  assert.equal(typeof suggestionToPrompt('Best snack at the movies', ['a1', 'b2', 'c3']), 'string'); // no "?"
  assert.equal(typeof suggestionToPrompt('Best snack at the movies?', ['Popcorn', 'Nachos']), 'string'); // too few
  assert.equal(typeof suggestionToPrompt('Best snack at the movies?', ['Popcorn', 'Nachos', 'shit']), 'string');
});

test('days and streaks', () => {
  assert.equal(dayNumber('2026-12-04', '2026-12-06'), 2);
  const a = nextStreak(null, '2026-12-04');
  const b = nextStreak(a, '2026-12-05');
  assert.equal(b.cur, 2);
  const c = nextStreak(b, '2026-12-07');
  assert.deepEqual([c.cur, c.best], [1, 2]);
});

test('Fast Money: an answer scores the number of survey people who gave it', () => {
  assert.deepEqual(fastScore(pizza, 'pepperonis'), { key: 'pepperoni', label: 'Pepperoni', points: 30 });
  assert.equal(fastScore(pizza, 'olive').points, 0);
  const night = SURVEY.find((p) => p.id === 'r2q8')!;
  assert.equal(fastScore(night, 'watchman').points, night.o[0]!.w);
});

test('daily puzzles need 7+ answer groups and no answer above 45 %; the easy ones are Fast Money only', () => {
  assert.equal(DAILY.length, 27);
  assert.ok(DAILY.every(isDailyWorthy));
  assert.equal(DAILY[0]!.q, 'Name something that jumps.');
  const cake = SURVEY.find((p) => p.id === 'r1q6')!; // Cake 75 %, 4 groups
  assert.ok(!isDailyWorthy(cake) && !DAILY.includes(cake));
});

test('Fast Money questions: easy survey questions and earlier days, the same for everyone, never a daily to come', () => {
  const easy = SURVEY.filter((p) => !isDailyWorthy(p));
  const day0 = pickFastQuestions([], SURVEY, 0);
  assert.equal(day0.length, 5);
  assert.ok(day0.every((p) => easy.includes(p)));
  assert.deepEqual(day0, pickFastQuestions([], SURVEY, 0));
  const later = pickFastQuestions(DAILY.slice(0, 20), SURVEY, 20);
  assert.ok(later.every((p) => easy.includes(p) || DAILY.slice(0, 20).includes(p)));
  assert.equal(new Set(later.map((p) => p.q)).size, 5);
  const player = { q: 'Best snack?', o: [], src: 'player' as const };
  assert.ok(!pickFastQuestions([player], SURVEY, 7).includes(player)); // survey questions only
});

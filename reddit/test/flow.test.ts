// The whole daily loop against the real game code, with Redis and Reddit faked in memory (test/fake).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { context, fake } from './fake/devvit-server';
import { advanceDay, buildState, ensureTodayPost, guess, ideas, leaderboard, removeIdea, suggest, upvote, vote } from '../src/server/core/game';
import { PROMPTS } from '../src/shared/prompts';

const DAY = 86_400_000;
let now = Date.parse('2026-12-05T10:00:00Z');
Date.now = () => now;
const as = (id: string, name: string) => { context.userId = id; fake.users.set(id, name); };

test('day 1: seed answers, guessing, close calls, voting for tomorrow', async () => {
  as('t2_a', 'alice');
  const post = await ensureTodayPost();
  assert.equal(post.created, true);
  assert.equal((await ensureTodayPost()).created, false); // once a day
  assert.match(fake.posts[0]!.title, /^Chorus #1: The best pizza topping\?/);

  let s = await buildState('t2_a', 'alice');
  assert.equal(s.number, 1);
  assert.equal(s.isSeedOnly, true);
  assert.ok(s.slots.every((x) => !x.revealed && x.label === undefined)); // no answers leak

  assert.equal((await guess('t2_a', 'alice', 'Pepperoni')).hit, true);
  const close = await guess('t2_a', 'alice', 'mushrom');
  assert.equal(close.hit, true); // one typo is accepted outright
  const near = await guess('t2_a', 'alice', 'chickn');
  assert.equal(near.hit, true);
  const c2 = await guess('t2_a', 'alice', 'oni');
  assert.equal(c2.close, false); // too short to call close
  s = await buildState('t2_a', 'alice');
  assert.equal(s.guessesUsed, 4);

  assert.equal(await vote('t2_a', 'Dogs'), null);
  assert.match((await vote('t2_a', 'Cats'))!, /already/);
  for (const [i, a] of ['Dog', 'dogs', 'Cats', 'Hamster', 'hamsters', 'Hamster', 'Hamster'].entries()) {
    as(`t2_v${i}`, `voter${i}`);
    assert.equal(await vote(`t2_v${i}`, a), null);
  }
  assert.match((await vote('t2_v9', 'this is a sentence'))!, /One word/);
  s = await buildState('t2_a', 'alice');
  assert.equal(s.vote.voters, 8);
  assert.equal(s.vote.mine, 'Dogs');
});

test('finishing: score, leaderboard, streak, comment', async () => {
  as('t2_a', 'alice');
  for (const g of ['onion', 'cheese']) await guess('t2_a', 'alice', g);
  const s = await buildState('t2_a', 'alice');
  assert.equal(s.over, true);
  assert.equal(s.result!.found, 5);
  assert.equal(s.result!.score, 300);
  assert.equal(s.result!.place, 1);
  assert.equal(s.streak.cur, 1);
  assert.ok(s.slots.every((x) => x.revealed));
  const lb = await leaderboard('t2_a');
  assert.equal(lb.rows[0]!.username, 'alice');
  assert.equal(lb.rows[0]!.score, 300);
  assert.equal((await guess('t2_a', 'alice', 'ham')).hit, false); // no guesses after the end
});

test('ideas: suggest, upvote, remove, and the top one is scheduled', async () => {
  as('t2_b', 'bob');
  assert.equal(await suggest('t2_b', 'bob', 'Best snack at the movies?', ['Popcorn', 'Nachos', 'Candy']), null);
  assert.match((await suggest('t2_b', 'bob', 'Best drink at the movies?', ['Soda', 'Water', 'Juice']))!, /one question a day/);
  as('t2_c', 'carol');
  assert.equal(await suggest('t2_c', 'carol', 'Worst board game ever made?', ['Monopoly', 'Risk', 'Sorry']), null);
  let list = await ideas('t2_c', 'carol');
  assert.equal(list.rows.length, 2);
  const snack = list.rows.find((r) => r.question.startsWith('Best snack'))!;
  const board = list.rows.find((r) => r.question.startsWith('Worst board'))!;
  assert.equal(await upvote('t2_c', snack.id), null);
  assert.match((await upvote('t2_c', snack.id))!, /already/);
  as('t2_d', 'dave');
  assert.equal(await upvote('t2_d', snack.id), null);
  assert.match((await removeIdea('dave', board.id))!, /moderators/);
  fake.mods.add('dave');
  assert.equal(await removeIdea('dave', board.id), null);
  list = await ideas('t2_d', 'dave');
  assert.deepEqual(list.rows.map((r) => [r.question, r.upvotes]), [['Best snack at the movies?', 3]]);
  assert.equal(list.isMod, true);
});

test('day 2: the subreddit’s answers make the puzzle; the suggestion becomes day 3', async () => {
  now += DAY;
  as('t2_a', 'alice');
  const s = await buildState('t2_a', 'alice');
  assert.equal(s.number, 2);
  assert.equal(s.question, PROMPTS[1]!.q); // Cats or dogs?
  assert.equal(s.isSeedOnly, false);
  assert.equal(s.voters, 8);
  // the suggestion (3 upvotes) takes the next open day: day 3, which is answered today
  assert.equal(s.vote.question, 'Best snack at the movies?');
  assert.equal(s.vote.by, 'bob');
  assert.equal((await ideas('t2_a', 'alice')).rows.length, 0);
  // Hamster: 4 voters (not in the seed) enters the top answers
  for (const g of ['Hamster', 'Dogs', 'Cats']) assert.equal((await guess('t2_a', 'alice', g)).hit, true, g);
  assert.equal((await buildState('t2_a', 'alice')).streak.cur, 1); // not finished yet today
});

test('moderator testing aid: start the next day now', async () => {
  as('t2_a', 'alice');
  assert.equal(await advanceDay(), 3);
  const s = await buildState('t2_a', 'alice');
  assert.equal(s.number, 3);
  assert.equal(s.question, 'Best snack at the movies?');
  assert.equal(s.questionBy, 'bob');
});

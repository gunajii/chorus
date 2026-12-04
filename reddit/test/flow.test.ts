// The whole daily loop against the real game code, with Redis and Reddit faked in memory (test/fake).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { context, fake } from './fake/devvit-server';
import { advanceDay, buildState, ensureTodayPost, guess, ideas, leaderboard, removeIdea, suggest, upvote, vote } from '../src/server/core/game';
import { SURVEY } from '../src/shared/survey';

const DAY = 86_400_000;
let now = Date.parse('2026-12-05T10:00:00Z');
Date.now = () => now;
const as = (id: string, name: string) => {
  context.userId = id;
  fake.users.set(id, name);
};

test('day 1: a survey question, guessing, close calls, answering tomorrow’s question', async () => {
  as('t2_a', 'alice');
  const post = await ensureTodayPost();
  assert.equal(post.created, true);
  assert.equal((await ensureTodayPost()).created, false); // once a day
  assert.equal(fake.posts[0]!.title.startsWith(`Chorus #1: ${SURVEY[0]!.q}`), true);

  let s = await buildState('t2_a', 'alice');
  assert.equal(s.number, 1);
  assert.equal(s.source, 'survey');
  assert.equal(s.respondents, 100);
  assert.equal(s.voters, 0);
  assert.ok(s.slots.every((x) => !x.revealed && x.label === undefined)); // no answers leak

  assert.equal((await guess('t2_a', 'alice', 'misbehavior')).hit, true); // a survey wording of "Misbehaving"
  assert.equal((await guess('t2_a', 'alice', 'fights')).hit, true);
  const close = await guess('t2_a', 'alice', 'sicc');
  assert.equal(close.close, true); // one letter from "sick", a survey wording of "Sick or hurt"
  s = await buildState('t2_a', 'alice');
  assert.equal(s.guessesUsed, 2); // the close call cost nothing

  // tomorrow's question is the next survey question; answers are added to its count
  assert.equal(s.vote.question, SURVEY[1]!.q);
  assert.equal(await vote('t2_a', 'Shower'), null);
  assert.match((await vote('t2_a', 'Pray'))!, /already/);
  for (const [i, a] of ['pray', 'Pray', 'pray', 'praying', 'pray', 'pray', 'pray', 'breakfast'].entries()) {
    as(`t2_v${i}`, `voter${i}`);
    assert.equal(await vote(`t2_v${i}`, a), null);
  }
  assert.match((await vote('t2_v9', 'this is a sentence'))!, /One word/);
  s = await buildState('t2_a', 'alice');
  assert.equal(s.vote.voters, 9);
  assert.equal(s.vote.mine, 'Shower');
});

test('finishing: score, leaderboard, streak', async () => {
  as('t2_a', 'alice');
  for (const g of ['bad grades', 'skipping class', 'sick', 'zzz1', 'zzz2']) await guess('t2_a', 'alice', g);
  const s = await buildState('t2_a', 'alice');
  assert.equal(s.over, true);
  assert.equal(s.result!.found, 5);
  assert.equal(s.result!.score, 300);
  assert.equal(s.result!.place, 1);
  assert.equal(s.streak.cur, 1);
  assert.ok(s.slots.every((x) => x.revealed));
  const lb = await leaderboard('t2_a');
  assert.deepEqual([lb.rows[0]!.username, lb.rows[0]!.score], ['alice', 300]);
  assert.equal((await guess('t2_a', 'alice', 'party')).hit, false); // no guesses after the end
});

test('ideas: suggest, upvote, remove', async () => {
  as('t2_b', 'bob');
  assert.equal(await suggest('t2_b', 'bob', 'Best snack at the movies?', ['Popcorn', 'Nachos', 'Candy']), null);
  assert.match((await suggest('t2_b', 'bob', 'Best drink at the movies?', ['Soda', 'Water', 'Juice']))!, /one question a day/);
  as('t2_c', 'carol');
  assert.equal(await suggest('t2_c', 'carol', 'Worst board game ever made?', ['Monopoly', 'Risk', 'Sorry']), null);
  let list = await ideas('t2_c', 'carol');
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

test('day 2: survey + the subreddit’s answers; the suggestion becomes day 3', async () => {
  now += DAY;
  as('t2_a', 'alice');
  const s = await buildState('t2_a', 'alice');
  assert.equal(s.number, 2);
  assert.equal(s.question, SURVEY[1]!.q);
  assert.equal(s.voters, 9);
  assert.equal(s.respondents, 100);
  assert.equal(s.vote.question, 'Best snack at the movies?'); // 3 upvotes: takes the next open day
  assert.equal(s.vote.by, 'bob');
  assert.equal((await ideas('t2_a', 'alice')).rows.length, 0);
  // "Pray" was not on the survey board (one person said it); 6 subreddit answers ("praying" counts separately) beat
  // "Brush hair" (5 survey answers) and put it on the board as #5
  for (const g of ['shower', 'breakfast', 'pray']) assert.equal((await guess('t2_a', 'alice', g)).hit, true, g);
  const after = await buildState('t2_a', 'alice');
  const pray = after.slots.find((x) => x.label === 'Pray')!;
  assert.deepEqual([pray.rank, pray.votes, pray.pct], [4, 6, 6]); // 6 of 109 people
});

test('moderator testing aid: start the next day now', async () => {
  as('t2_a', 'alice');
  assert.equal(await advanceDay(), 3);
  const s = await buildState('t2_a', 'alice');
  assert.equal(s.number, 3);
  assert.equal(s.question, 'Best snack at the movies?');
  assert.equal(s.questionBy, 'bob');
  assert.equal(s.source, 'player');
  assert.equal(s.respondents, 0);
});

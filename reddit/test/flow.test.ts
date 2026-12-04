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

test('practice: an earlier day can be played, and never counts', async () => {
  as('t2_e', 'erin');
  const { archive } = await import('../src/server/core/game');
  const list = await archive('t2_e');
  assert.deepEqual(list.days.map((d) => d.number), [2, 1]);
  assert.equal(list.days[1]!.played, null);
  const day0 = list.days[1]!.n;
  let s = await buildState('t2_e', 'erin', day0);
  assert.equal(s.practice, true);
  assert.equal(s.number, 1);
  assert.equal(s.question, SURVEY[0]!.q);
  for (const g of ['misbehaving', 'fight', 'sick', 'bad grades', 'skipping class']) await guess('t2_e', 'erin', g, day0);
  s = await buildState('t2_e', 'erin', day0);
  assert.equal(s.over, true);
  assert.equal(s.result!.score, 300);
  const lb = await leaderboard('t2_e');
  assert.equal(lb.stats!.played, 0); // practice doesn't count
  assert.ok(!lb.allTime.some((r) => r.username === 'erin'));
  assert.equal((await buildState('t2_e', 'erin', 99)).practice, false); // a future day falls back to today
});

test('stats and the all-time board', async () => {
  const lb = await leaderboard('t2_a');
  assert.deepEqual(lb.allTime[0], { place: 1, username: 'alice', score: 300, timeMs: 0 });
  assert.deepEqual(lb.stats, { played: 1, total: 300, best: 300, perfect: 1, average: 300, bestStreak: 1 });
});

test('each new post gets a pinned comment with yesterday’s results', async () => {
  now += DAY;
  as('t2_a', 'alice');
  const before = fake.comments.length;
  assert.equal((await ensureTodayPost()).created, true);
  assert.equal(fake.comments.length, before + 1);
  assert.equal(fake.pinned.at(-1), true);
  const text = fake.comments.at(-1)!;
  assert.match(text, /Yesterday's Chorus #3: Best snack at the movies\?/);
  assert.match(text, /u\/bob's examples/);
});

test('moderators can schedule a question; it takes the next open day', async () => {
  const { queueQuestion, promptFor, today } = await import('../src/server/core/game');
  assert.match((await queueQuestion('alice', 'Best season of the year?', ['Summer', 'Winter', 'Spring']))!, /Only moderators/);
  assert.equal(await queueQuestion('dave', 'Best season of the year?', ['Summer', 'Winter', 'Spring']), null);
  const { n } = await today();
  const next = await promptFor(n + 2); // n+1 was fixed when today's state was built
  assert.equal(next.q, 'Best season of the year?');
});

test('Fast Money: five survey questions, 25 seconds, matched against another player', async () => {
  const { fastStart, fastFinish, fastState } = await import('../src/server/core/fast');
  as('t2_a', 'alice');
  let st = await fastStart('t2_a');
  assert.equal(st.status, 'playing');
  assert.equal(st.questions!.length, 5);
  const { today, promptFor } = await import('../src/server/core/game');
  const { n } = await today();
  assert.ok(!st.questions!.includes((await promptFor(n)).q)); // never today's puzzle
  assert.ok(!st.questions!.includes((await promptFor(n + 1)).q)); // or tomorrow's
  const restart = await fastStart('t2_a');
  assert.equal(restart.endsAt, st.endsAt); // the clock never restarts

  now += 10_000;
  const first = await fastFinish('t2_a', 'alice', ['xxxx', '', '', '', '']);
  assert.ok(typeof first !== 'string');
  assert.equal(first.result!.total, 0);
  assert.equal(first.result!.outcome, null); // first finisher: nobody to face yet

  as('t2_b', 'bob');
  st = await fastStart('t2_b');
  const qs = st.questions!;
  const { SURVEY: bank } = await import('../src/shared/survey');
  const tops = qs.map((q) => bank.find((p) => p.q === q)!.o[0]!.l); // the most common survey answers
  now += 12_000;
  const r = await fastFinish('t2_b', 'bob', tops);
  assert.ok(typeof r !== 'string');
  const expected = qs.reduce((s, q) => s + bank.find((p) => p.q === q)!.o[0]!.w, 0);
  assert.equal(r.result!.total, expected);
  assert.equal(r.result!.outcome, 'win');
  assert.equal(r.result!.opponent!.username, 'alice');
  assert.deepEqual(r.result!.record, { w: 1, l: 0, t: 0 });
  assert.equal(r.result!.together, expected >= 200);
  assert.equal((await fastState('t2_b')).status, 'done');

  // too late: the answers don't count
  as('t2_c', 'carol');
  await fastStart('t2_c');
  now += 31_000;
  const late = await fastFinish('t2_c', 'carol', tops);
  assert.ok(typeof late !== 'string');
  assert.equal(late.result!.late, true);
  assert.equal(late.result!.total, 0);
});

// Fast Money: five survey questions, 30 seconds, each answer worth as many points as people who gave it in the survey.
// Then you're matched against another player's run from the same day, Family Feud style, and see both side by side.
//
//   fast:q:<n>               the day's five questions (JSON), fixed the first time they are needed
//   fast:run:<n>:<userId>    { startedAt, answers?, finishedAt?, total? } (JSON)
//   fast:lb:<n>              sorted set: userId → total
//   fast:rec                 hash: userId → { w, l, t } (JSON), wins/losses/ties against other players
import { redis } from '@devvit/web/server';
import { FAST_GRACE_MS, FAST_QUESTIONS, FAST_SECONDS, FAST_TARGET, fastScore, pickFastQuestions, type Prompt } from '../../shared/chorus';
import { SURVEY } from '../../shared/survey';
import type { FastAnswer, FastResult, FastState } from '../../shared/api';
import { promptFor, today } from './game';

const KEEP_S = 60 * 60 * 24 * 45;
type Run = { startedAt: number; answers?: string[]; finishedAt?: number; total?: number; late?: boolean };
type Rec = { w: number; l: number; t: number };

async function questions(n: number): Promise<Prompt[]> {
  const saved = await redis.get(`fast:q:${n}`);
  if (saved) return JSON.parse(saved) as Prompt[];
  const earlier: Prompt[] = [];
  for (let d = 0; d < n; d++) {
    const q = await redis.hGet('questions', String(d));
    if (q) earlier.push(JSON.parse(q) as Prompt);
  }
  // keep today's and tomorrow's daily questions out, so Fast Money never reveals them
  const daily = new Set([(await promptFor(n)).q, (await promptFor(n + 1)).q]);
  const pick = pickFastQuestions(earlier.filter((p) => !daily.has(p.q)), SURVEY.filter((p) => !daily.has(p.q)), n);
  await redis.set(`fast:q:${n}`, JSON.stringify(pick));
  await redis.expire(`fast:q:${n}`, KEEP_S);
  return pick;
}

async function loadRun(n: number, userId: string): Promise<Run | null> {
  const r = await redis.get(`fast:run:${n}:${userId}`);
  return r ? (JSON.parse(r) as Run) : null;
}

async function readRec(userId: string): Promise<Rec> {
  const r = await redis.hGet('fast:rec', userId);
  return r ? (JSON.parse(r) as Rec) : { w: 0, l: 0, t: 0 };
}

function scoreRun(qs: Prompt[], answers: string[]): FastAnswer[] {
  return qs.map((p, i) => {
    const s = fastScore(p, answers[i] ?? '');
    const top = p.o[0]!;
    return { question: p.q, answer: (answers[i] ?? '').trim() ? s.label : '', points: (answers[i] ?? '').trim() ? s.points : 0, top: top.l, topPoints: top.w };
  });
}

async function result(n: number, userId: string, run: Run, qs: Prompt[]): Promise<FastResult> {
  const mine = scoreRun(qs, run.answers ?? []);
  const opponentId = await redis.get(`fast:opp:${n}:${userId}`);
  let opponent: FastResult['opponent'] = null;
  if (opponentId) {
    const other = await loadRun(n, opponentId);
    const name = (await redis.hGet('names', opponentId)) ?? 'someone';
    if (other?.answers) opponent = { username: name, answers: scoreRun(qs, other.answers), total: other.total ?? 0 };
  }
  const total = run.total ?? 0;
  const outcome = opponent ? (total > opponent.total ? 'win' : total < opponent.total ? 'loss' : 'tie') : null;
  return {
    answers: mine,
    total,
    late: !!run.late,
    opponent,
    outcome,
    together: opponent ? total + opponent.total >= FAST_TARGET : false,
    record: await readRec(userId),
    players: await redis.zCard(`fast:lb:${n}`),
  };
}

export async function fastState(userId: string | undefined): Promise<FastState> {
  const { n } = await today();
  const qs = await questions(n);
  const run = userId ? await loadRun(n, userId) : null;
  const players = await redis.zCard(`fast:lb:${n}`);
  if (!userId || !run) return { type: 'fast', status: 'ready', seconds: FAST_SECONDS, count: qs.length, players, questions: null, endsAt: null, now: Date.now(), result: null };
  if (run.finishedAt !== undefined) return { type: 'fast', status: 'done', seconds: FAST_SECONDS, count: qs.length, players, questions: null, endsAt: null, now: Date.now(), result: await result(n, userId, run, qs) };
  return { type: 'fast', status: 'playing', seconds: FAST_SECONDS, count: qs.length, players, questions: qs.map((p) => p.q), endsAt: run.startedAt + FAST_SECONDS * 1000, now: Date.now(), result: null };
}

/** Start (or resume) today's run. The clock starts on the first call and never restarts. */
export async function fastStart(userId: string): Promise<FastState> {
  const { n } = await today();
  await questions(n);
  const fresh: Run = { startedAt: Date.now() };
  if (await redis.hSetNX(`fast:started:${n}`, userId, '1')) {
    await redis.set(`fast:run:${n}:${userId}`, JSON.stringify(fresh));
    await redis.expire(`fast:run:${n}:${userId}`, KEEP_S);
    await redis.expire(`fast:started:${n}`, KEEP_S);
  }
  return fastState(userId);
}

/** Finish: score the answers, then match against another player who already finished today. */
export async function fastFinish(userId: string, username: string, answers: string[]): Promise<FastState | string> {
  const { n } = await today();
  const run = await loadRun(n, userId);
  if (!run) return 'Start Fast Money first.';
  if (run.finishedAt !== undefined) return fastState(userId);
  const qs = await questions(n);
  const now = Date.now();
  const late = now > run.startedAt + FAST_SECONDS * 1000 + FAST_GRACE_MS;
  run.answers = late ? [] : answers.slice(0, FAST_QUESTIONS).map((a) => String(a ?? '').slice(0, 40));
  run.total = scoreRun(qs, run.answers).reduce((s, a) => s + a.points, 0);
  run.finishedAt = now;
  run.late = late;
  await redis.hSet('names', { [userId]: username });

  // opponent: a random earlier finisher today (not yourself)
  const others = (await redis.zRange(`fast:lb:${n}`, 0, -1, { by: 'rank' })).filter((m) => m.member !== userId);
  if (others.length) {
    const pick = others[Math.floor(Math.random() * others.length)]!;
    await redis.set(`fast:opp:${n}:${userId}`, pick.member);
    await redis.expire(`fast:opp:${n}:${userId}`, KEEP_S);
    const rec = await readRec(userId);
    if (run.total > pick.score) rec.w++;
    else if (run.total < pick.score) rec.l++;
    else rec.t++;
    await redis.hSet('fast:rec', { [userId]: JSON.stringify(rec) });
  }
  await redis.set(`fast:run:${n}:${userId}`, JSON.stringify(run));
  await redis.zAdd(`fast:lb:${n}`, { member: userId, score: run.total });
  await redis.expire(`fast:lb:${n}`, KEEP_S);
  return fastState(userId);
}

export async function fastLeaderboard(): Promise<{ username: string; total: number }[]> {
  const { n } = await today();
  const top = await redis.zRange(`fast:lb:${n}`, 0, 4, { by: 'rank', reverse: true });
  const names = top.length ? await redis.hMGet('names', top.map((t) => t.member)) : [];
  return top.map((t, i) => ({ username: names[i] ?? 'someone', total: t.score }));
}

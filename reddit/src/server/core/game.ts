// Chorus on Reddit: storage and game flow. Redis is per installation, so every key below belongs to one subreddit.
//
//   meta                     hash: start (first day, YYYY-MM-DD), post:<day> (that day's post id)
//   votes:<n>                hash: answer key → voters, for the question of puzzle n (collected the day before)
//   labels:<n>               hash: answer key → label as first typed (for answers the seed doesn't know)
//   voted:<n>                hash: userId → answer key (one vote per person)
//   snap:<n>                 the frozen answer key for puzzle n (JSON), built when day n first starts
//   game:<n>:<userId>        that player's guesses (JSON)
//   lb:<n>                   sorted set: userId → score × 1e7 − seconds (higher is better)
//   names                    hash: userId → username
//   streak                   hash: userId → { last, cur, best } (JSON)
import { context, redis, reddit } from '@devvit/web/server';
import {
  applyGuess,
  buildSnapshot,
  dayKey,
  dayNumber,
  isAcceptableAnswer,
  isOver,
  msToNextDay,
  nextStreak,
  promptAt,
  resolveKey,
  scoreOf,
  shareGrid,
  titleCase,
  type Guess,
  type Prompt,
  type Snapshot,
  type VoteTally,
} from '../../shared/chorus';
import { PROMPTS } from '../../shared/prompts';
import type { LeaderboardResponse, LeaderboardRow, Result, Slot, StateResponse } from '../../shared/api';

const KEEP_S = 60 * 60 * 24 * 45; // per-day keys expire after 45 days

type Game = { guesses: Guess[]; startedAt: number; finishedAt?: number };
type Streak = { last: string; cur: number; best: number };

export async function startDay(): Promise<string> {
  const today = dayKey(Date.now());
  await redis.hSetNX('meta', 'start', today);
  return (await redis.hGet('meta', 'start')) ?? today;
}

export async function today(): Promise<{ day: string; n: number }> {
  const start = await startDay();
  const day = dayKey(Date.now());
  return { day, n: Math.max(0, dayNumber(start, day)) };
}

const promptFor = (n: number): Prompt => promptAt(PROMPTS, n);

async function tally(n: number): Promise<VoteTally> {
  const [raw, labels, voters] = await Promise.all([redis.hGetAll(`votes:${n}`), redis.hGetAll(`labels:${n}`), redis.hLen(`voted:${n}`)]);
  const counts: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) counts[k] = Number(v) || 0;
  return { counts, labels, voters };
}

/** The answer key for puzzle n, frozen the first time it is needed so it is the same for everyone all day. */
export async function snapshot(n: number): Promise<Snapshot> {
  const saved = await redis.get(`snap:${n}`);
  if (saved) return JSON.parse(saved) as Snapshot;
  const snap = buildSnapshot(promptFor(n), await tally(n));
  await redis.set(`snap:${n}`, JSON.stringify(snap));
  await redis.expire(`snap:${n}`, KEEP_S);
  return snap;
}

async function loadGame(n: number, userId: string): Promise<Game | null> {
  const g = await redis.get(`game:${n}:${userId}`);
  return g ? (JSON.parse(g) as Game) : null;
}

async function saveGame(n: number, userId: string, g: Game) {
  await redis.set(`game:${n}:${userId}`, JSON.stringify(g));
  await redis.expire(`game:${n}:${userId}`, KEEP_S);
}

async function readStreak(userId: string): Promise<Streak | null> {
  const s = await redis.hGet('streak', userId);
  return s ? (JSON.parse(s) as Streak) : null;
}

function slotsFor(snap: Snapshot, game: Game | null, over: boolean): Slot[] {
  const found = new Set((game?.guesses ?? []).filter((g) => g.hit).map((g) => g.key));
  return snap.ranked.map((r) =>
    found.has(r.k) || over
      ? { rank: r.rank, revealed: true, found: found.has(r.k), label: r.l, pct: r.pct, votes: r.votes }
      : { rank: r.rank, revealed: false, found: false }
  );
}

async function placeOf(n: number, userId: string): Promise<{ place: number; players: number }> {
  const [rank, players] = await Promise.all([redis.zRank(`lb:${n}`, userId), redis.zCard(`lb:${n}`)]);
  // zRank is ascending; the best score is the highest
  return { place: rank === undefined ? 0 : players - rank, players };
}

export async function buildState(userId: string | undefined, username: string | null): Promise<StateResponse> {
  const { day, n } = await today();
  const snap = await snapshot(n);
  const game = userId ? await loadGame(n, userId) : null;
  const guesses = game?.guesses ?? [];
  const over = isOver(snap, guesses);
  const [streak, players, myVote, voteVoters] = await Promise.all([
    userId ? readStreak(userId) : Promise.resolve(null),
    redis.zCard(`lb:${n}`),
    userId ? redis.hGet(`voted:${n + 1}`, userId) : Promise.resolve(undefined),
    redis.hLen(`voted:${n + 1}`),
  ]);

  let result: Result | null = null;
  if (over && game && userId) {
    const { place, players: total } = await placeOf(n, userId);
    result = {
      score: scoreOf(snap, guesses),
      found: guesses.filter((g) => g.hit).length,
      guesses: guesses.length,
      timeMs: Math.max(0, (game.finishedAt ?? Date.now()) - game.startedAt),
      place,
      players: total,
      grid: shareGrid(snap, guesses),
    };
  }

  const votePrompt = promptFor(n + 1);
  let mine: string | null = null;
  if (myVote) mine = (await redis.hGet(`labels:${n + 1}`, myVote)) ?? votePrompt.o.find((o) => o.k === myVote)?.l ?? titleCase(myVote);

  // an older day's post: point to today's
  let stale: StateResponse['stale'] = null;
  const postDay = typeof context.postData?.day === 'string' ? context.postData.day : null;
  if (postDay && postDay !== day) stale = { todayPostId: (await redis.hGet('meta', `post:${day}`)) ?? null };

  const s = streak && (streak.last === day || streak.last === dayKey(Date.now() - 86_400_000)) ? streak : null;
  return {
    type: 'state',
    subreddit: context.subredditName ?? 'this subreddit',
    username,
    number: n + 1,
    question: promptFor(n).q,
    isSeedOnly: snap.voters === 0,
    voters: snap.voters,
    target: snap.target,
    budget: snap.budget,
    slots: slotsFor(snap, game, over),
    misses: guesses.filter((g) => !g.hit).map((g) => g.label),
    guessesUsed: guesses.length,
    over,
    result,
    players,
    streak: { cur: s?.cur ?? 0, best: streak?.best ?? 0 },
    vote: { question: votePrompt.q, mine, voters: voteVoters },
    nextResetMs: msToNextDay(Date.now()),
    stale,
  };
}

export async function guess(userId: string, username: string, raw: string) {
  const { day, n } = await today();
  const snap = await snapshot(n);
  const extra = Object.fromEntries(snap.ranked.map((r) => [r.k, r.l]));
  const key = resolveKey(promptFor(n), raw.slice(0, 40), extra);
  const label = titleCase(raw.slice(0, 40));
  const game: Game = (await loadGame(n, userId)) ?? { guesses: [], startedAt: Date.now() };
  if (isOver(snap, game.guesses)) return { label, hit: false, rank: null, duplicate: false };

  const next = applyGuess(snap, game.guesses, key, label);
  if (!next) {
    const prev = game.guesses.find((g) => g.key === key);
    return { label: prev?.label ?? label, hit: prev?.hit ?? false, rank: prev?.rank ?? null, duplicate: true };
  }
  game.guesses = next;
  const last = next[next.length - 1]!;
  if (isOver(snap, next)) {
    game.finishedAt = Date.now();
    const secs = Math.round((game.finishedAt - game.startedAt) / 1000);
    await redis.zAdd(`lb:${n}`, { member: userId, score: scoreOf(snap, next) * 1e7 - Math.min(secs, 9_999_999) });
    await redis.expire(`lb:${n}`, KEEP_S);
    await redis.hSet('names', { [userId]: username });
    await redis.hSet('streak', { [userId]: JSON.stringify(nextStreak(await readStreak(userId), day)) });
  }
  await saveGame(n, userId, game);
  return { label: last.label, hit: last.hit, rank: last.rank, duplicate: false };
}

/** One answer per person for tomorrow's question. Returns an error message, or null when saved. */
export async function vote(userId: string, raw: string): Promise<string | null> {
  if (!isAcceptableAnswer(raw)) return 'One word, please (no more than 20 letters).';
  const { n } = await today();
  const target = n + 1;
  const prompt = promptFor(target);
  const key = resolveKey(prompt, raw, await redis.hGetAll(`labels:${target}`));
  if (!key) return 'One word, please.';
  const first = await redis.hSetNX(`voted:${target}`, userId, key);
  if (!first) return 'You already answered tomorrow’s question.';
  await redis.hIncrBy(`votes:${target}`, key, 1);
  if (!prompt.o.some((o) => o.k === key)) await redis.hSetNX(`labels:${target}`, key, titleCase(raw));
  for (const k of [`voted:${target}`, `votes:${target}`, `labels:${target}`]) await redis.expire(k, KEEP_S);
  return null;
}

export async function leaderboard(userId: string | undefined): Promise<LeaderboardResponse> {
  const { n } = await today();
  const players = await redis.zCard(`lb:${n}`);
  const top = await redis.zRange(`lb:${n}`, 0, 9, { by: 'rank', reverse: true });
  const names = top.length ? await redis.hMGet('names', top.map((t) => t.member)) : [];
  const row = (score: number, place: number, name: string | null): LeaderboardRow => {
    const pts = Math.round(score / 1e7);
    return { place, username: name ?? 'someone', score: pts, timeMs: Math.round((pts * 1e7 - score) * 1000) };
  };
  const rows = top.map((t, i) => row(t.score, i + 1, names[i] ?? null));
  let me: LeaderboardRow | null = null;
  if (userId) {
    const sc = await redis.zScore(`lb:${n}`, userId);
    if (sc !== undefined) {
      const { place } = await placeOf(n, userId);
      me = row(sc, place, (await redis.hGet('names', userId)) ?? null);
    }
  }
  return { type: 'leaderboard', rows, players, me };
}

/** Create today's post once (the daily scheduler, the install trigger and the moderator menu all call this). */
export async function ensureTodayPost(): Promise<{ id: string; created: boolean }> {
  const { day, n } = await today();
  const existing = await redis.hGet('meta', `post:${day}`);
  if (existing) return { id: existing, created: false };
  const post = await reddit.submitCustomPost({
    title: `Chorus #${n + 1}: ${promptFor(n).q} Guess what r/${context.subredditName} said`,
    postData: { day },
    textFallback: { text: `Chorus #${n + 1}: ${promptFor(n).q} Open this post on the Reddit app or new Reddit to play.` },
  });
  await redis.hSet('meta', { [`post:${day}`]: post.id });
  return { id: post.id, created: true };
}

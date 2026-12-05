// Chorus on Reddit: storage and game flow. Redis is per installation, so every key below belongs to one subreddit.
//
//   meta                     hash: start (first day, YYYY-MM-DD), post:<day> (that day's post id)
//   votes:<n>                hash: answer key → voters, for the question of puzzle n (collected the day before)
//   labels:<n>               hash: answer key → label as first typed (for answers the survey doesn't have)
//   voted:<n>                hash: userId → answer key (one vote per person)
//   snap:<n>                 the frozen answer key for puzzle n (JSON), built when day n first starts
//   game:<n>:<userId>        that player's guesses (JSON)
//   lb:<n>                   sorted set: userId → score × 1e7 − seconds (higher is better)
//   names                    hash: userId → username
//   streak                   hash: userId → { last, cur, best } (JSON)
//   questions                hash: n → the question used on day n (JSON), fixed the first time it is needed
//   ideas                    hash: id → a player-suggested question (JSON); ideas:rank sorted set id → upvotes
//   idea-up:<id>             hash: userId → 1 (one upvote each); suggested:<day> hash: userId → id (one a day)
//   queue                    sorted set: id → time; queued hash: id → a question a moderator scheduled (JSON)
//   stats                    hash: userId → { played, total, best, perfect } (JSON), daily puzzles only
//   alltime                  sorted set: userId → total daily points
import { context, redis, reddit } from '@devvit/web/server';
import {
  applyGuess,
  buildSnapshot,
  dayKey,
  dayNumber,
  isAcceptableAnswer,
  isClose,
  offBoard,
  suggestionToPrompt,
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
import { DAILY } from '../../shared/survey';
import type { ArchiveDay, ArchiveResponse, IdeaRow, IdeasResponse, LeaderboardResponse, LeaderboardRow, Result, Slot, StateResponse } from '../../shared/api';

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

type StoredPrompt = Prompt & { by?: string };
type Idea = { id: string; q: string; o: Prompt['o']; by: string; at: number };

export const IDEA_MIN_UPVOTES = 3; // a suggestion needs 3 upvotes (its author's included) to be scheduled

/**
 * The question for day n. The first time it is needed (the day before, when the subreddit starts answering it), the
 * first question a moderator queued takes the slot, then the most-upvoted player suggestion with at least
 * IDEA_MIN_UPVOTES, otherwise the next daily survey question.
 */
export async function promptFor(n: number): Promise<StoredPrompt> {
  const saved = await redis.hGet('questions', String(n));
  if (saved) return JSON.parse(saved) as StoredPrompt;
  let pick: StoredPrompt = promptAt(DAILY, n);
  let ideaId: string | null = null;
  let queuedId: string | null = null;
  const queued = await redis.zRange('queue', 0, 0, { by: 'rank' });
  const top = await redis.zRange('ideas:rank', 0, 0, { by: 'rank', reverse: true });
  const q0 = queued[0] ? await redis.hGet('queued', queued[0].member) : undefined;
  if (queued[0] && q0) {
    pick = JSON.parse(q0) as StoredPrompt;
    queuedId = queued[0].member;
  } else if (top[0] && top[0].score >= IDEA_MIN_UPVOTES) {
    const raw = await redis.hGet('ideas', top[0].member);
    if (raw) {
      const idea = JSON.parse(raw) as Idea;
      pick = { q: idea.q, o: idea.o, by: idea.by, src: 'player' };
      ideaId = idea.id;
    }
  }
  if (await redis.hSetNX('questions', String(n), JSON.stringify(pick))) {
    if (ideaId) {
      await redis.zRem('ideas:rank', [ideaId]);
      await redis.hDel('ideas', [ideaId]);
    }
    if (queuedId) {
      await redis.zRem('queue', [queuedId]);
      await redis.hDel('queued', [queuedId]);
    }
    return pick;
  }
  return JSON.parse((await redis.hGet('questions', String(n)))!) as StoredPrompt;
}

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
  const snap = buildSnapshot(await promptFor(n), await tally(n));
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

type Stats = { played: number; total: number; best: number; perfect: number };
async function readStats(userId: string): Promise<Stats> {
  const s = await redis.hGet('stats', userId);
  return s ? (JSON.parse(s) as Stats) : { played: 0, total: 0, best: 0, perfect: 0 };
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

/** The puzzle to play: today's, or an earlier day's in practice mode (which never counts for leaderboards or streaks). */
async function pickDay(practiceDay?: number): Promise<{ day: string; n: number; today: number; practice: boolean }> {
  const t = await today();
  if (practiceDay !== undefined && Number.isInteger(practiceDay) && practiceDay >= 0 && practiceDay < t.n) {
    return { day: t.day, n: practiceDay, today: t.n, practice: true };
  }
  return { ...t, today: t.n, practice: false };
}

export async function buildState(userId: string | undefined, username: string | null, practiceDay?: number): Promise<StateResponse> {
  const { day, n, today: tn, practice } = await pickDay(practiceDay);
  const snap = await snapshot(n);
  const game = userId ? await loadGame(n, userId) : null;
  const guesses = game?.guesses ?? [];
  const over = isOver(snap, guesses);
  const [streak, players, myVote, voteVoters] = await Promise.all([
    userId ? readStreak(userId) : Promise.resolve(null),
    redis.zCard(`lb:${n}`),
    userId ? redis.hGet(`voted:${tn + 1}`, userId) : Promise.resolve(undefined),
    redis.hLen(`voted:${tn + 1}`),
  ]);

  let result: Result | null = null;
  if (over && game && userId) {
    const { place, players: total } = practice ? { place: 0, players: 0 } : await placeOf(n, userId);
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

  const [prompt, votePrompt] = await Promise.all([promptFor(n), promptFor(tn + 1)]);
  let mine: string | null = null;
  if (myVote) mine = (await redis.hGet(`labels:${tn + 1}`, myVote)) ?? votePrompt.o.find((o) => o.k === myVote)?.l ?? titleCase(myVote);

  // an older day's post: point to today's
  let stale: StateResponse['stale'] = null;
  const postDay = typeof context.postData?.day === 'string' ? context.postData.day : null;
  if (!practice && postDay && postDay !== day) stale = { todayPostId: (await redis.hGet('meta', `post:${day}`)) ?? null };

  const s = streak && (streak.last === day || streak.last === dayKey(Date.now() - 86_400_000)) ? streak : null;
  return {
    type: 'state',
    subreddit: context.subredditName ?? 'this subreddit',
    username,
    number: n + 1,
    question: prompt.q,
    questionBy: prompt.by ?? null,
    source: prompt.src === 'player' ? 'player' : 'survey',
    respondents: prompt.src === 'player' ? 0 : (snap.respondents ?? prompt.n ?? 0),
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
    vote: { question: votePrompt.q, by: votePrompt.by ?? null, mine, voters: voteVoters },
    nextResetMs: msToNextDay(Date.now()),
    stale,
    practice,
  };
}

export async function guess(userId: string, username: string, raw: string, practiceDay?: number) {
  const { day, n, practice } = await pickDay(practiceDay);
  const snap = await snapshot(n);
  const extra = Object.fromEntries(snap.ranked.map((r) => [r.k, r.l]));
  const prompt = await promptFor(n);
  const key = resolveKey(prompt, raw.slice(0, 40), extra);
  const label = titleCase(raw.slice(0, 40));
  const game: Game = (await loadGame(n, userId)) ?? { guesses: [], startedAt: Date.now() };
  if (isOver(snap, game.guesses)) return { label, hit: false, rank: null, duplicate: false, close: false, near: null };

  const next = applyGuess(snap, game.guesses, key, label);
  if (!next) {
    const prev = game.guesses.find((g) => g.key === key);
    return { label: prev?.label ?? label, hit: prev?.hit ?? false, rank: prev?.rank ?? null, duplicate: true, close: false, near: null };
  }
  // a near miss costs nothing, once per guess word
  if (!next[next.length - 1]!.hit && isClose(snap, game.guesses, key, prompt)) {
    const seen = await redis.hSetNX(`close:${n}:${userId}`, key, '1');
    await redis.expire(`close:${n}:${userId}`, KEEP_S);
    if (seen) return { label, hit: false, rank: null, duplicate: false, close: true, near: null };
  }
  game.guesses = next;
  const last = next[next.length - 1]!;
  if (isOver(snap, next) && practice) game.finishedAt = Date.now();
  else if (isOver(snap, next)) {
    game.finishedAt = Date.now();
    const secs = Math.round((game.finishedAt - game.startedAt) / 1000);
    await redis.zAdd(`lb:${n}`, { member: userId, score: scoreOf(snap, next) * 1e7 - Math.min(secs, 9_999_999) });
    await redis.expire(`lb:${n}`, KEEP_S);
    await redis.hSet('names', { [userId]: username });
    await redis.hSet('streak', { [userId]: JSON.stringify(nextStreak(await readStreak(userId), day)) });
    const score = scoreOf(snap, next);
    const st = await readStats(userId);
    const found = next.filter((g) => g.hit).length;
    await redis.hSet('stats', {
      [userId]: JSON.stringify({ played: st.played + 1, total: st.total + score, best: Math.max(st.best, score), perfect: st.perfect + (found === snap.target ? 1 : 0) }),
    });
    await redis.zIncrBy('alltime', userId, score);
  }
  await saveGame(n, userId, game);
  return { label: last.label, hit: last.hit, rank: last.rank, duplicate: false, close: false, near: last.hit ? null : offBoard(snap, key) };
}

/** One answer per person for tomorrow's question. Returns an error message, or null when saved. */
export async function vote(userId: string, raw: string): Promise<string | null> {
  if (!isAcceptableAnswer(raw)) return 'One word, please (no more than 20 letters).';
  const { n } = await today();
  const target = n + 1;
  const prompt = await promptFor(target);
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
  const allTop = await redis.zRange('alltime', 0, 9, { by: 'rank', reverse: true });
  const allNames = allTop.length ? await redis.hMGet('names', allTop.map((t) => t.member)) : [];
  const allTime = allTop.map((t, i) => ({ place: i + 1, username: allNames[i] ?? 'someone', score: t.score, timeMs: 0 }));
  let stats: LeaderboardResponse['stats'] = null;
  if (userId) {
    const [st, streak] = await Promise.all([readStats(userId), readStreak(userId)]);
    stats = { ...st, average: st.played ? Math.round(st.total / st.played) : 0, bestStreak: streak?.best ?? 0 };
  }
  return { type: 'leaderboard', rows, players, me, allTime, stats };
}

/** Earlier days to practise on (most recent first, up to 30). Practice never counts for leaderboards or streaks. */
export async function archive(userId: string | undefined): Promise<ArchiveResponse> {
  const { n } = await today();
  const days: ArchiveDay[] = [];
  for (let d = n - 1; d >= Math.max(0, n - 30); d--) {
    const saved = await redis.hGet('questions', String(d));
    if (!saved) continue; // a day nobody opened has no question
    const p = JSON.parse(saved) as StoredPrompt;
    let played: ArchiveDay['played'] = null;
    if (userId) {
      const g = await loadGame(d, userId);
      if (g) {
        const snap = await snapshot(d);
        played = { score: scoreOf(snap, g.guesses), over: isOver(snap, g.guesses), grid: shareGrid(snap, g.guesses) };
      }
    }
    days.push({ n: d, number: d + 1, question: p.q, played });
  }
  return { type: 'archive', days };
}

/** Create today's post once (the daily scheduler, the install trigger and the moderator menu all call this). */
export async function ensureTodayPost(): Promise<{ id: string; created: boolean }> {
  const { day, n } = await today();
  const existing = await redis.hGet('meta', `post:${day}`);
  if (existing) return { id: existing, created: false };
  const { q } = await promptFor(n);
  const post = await reddit.submitCustomPost({
    title: `Chorus #${n + 1}: ${q} Guess what r/${context.subredditName} said`,
    postData: { day },
    textFallback: { text: `Chorus #${n + 1}: ${q} Open this post on the Reddit app or new Reddit to play.` },
  });
  await redis.hSet('meta', { [`post:${day}`]: post.id });
  if (n > 0) {
    try {
      const text = await yesterdayText(n - 1);
      if (text) {
        const c = await reddit.submitComment({ id: post.id, text });
        await c.distinguish(true);
      }
    } catch (e) {
      console.error('results comment failed', e); // the post itself is what matters
    }
  }
  return { id: post.id, created: true };
}

/** The pinned comment on each new post: yesterday's board, how many played, and the top scorers. */
export async function yesterdayText(d: number): Promise<string | null> {
  const saved = await redis.hGet('questions', String(d));
  if (!saved) return null;
  const p = JSON.parse(saved) as StoredPrompt;
  const snap = await snapshot(d);
  const players = await redis.zCard(`lb:${d}`);
  const top = await redis.zRange(`lb:${d}`, 0, 2, { by: 'rank', reverse: true });
  const names = top.length ? await redis.hMGet('names', top.map((t) => t.member)) : [];
  const medals = ['🥇', '🥈', '🥉'];
  const lines = [
    `**Yesterday's Chorus #${d + 1}: ${p.q}**`,
    '',
    ...snap.ranked.map((r) => `${r.rank + 1}. ${r.l}: ${r.pct}%`),
    '',
    p.src === 'player'
      ? `Built from ${snap.voters} answers from r/${context.subredditName}, plus u/${p.by}'s examples.`
      : `Built from a survey of ${snap.respondents ?? p.n ?? 0} people${snap.voters ? ` plus ${snap.voters} answers from r/${context.subredditName}` : ''}.`,
    players ? `${players} ${players === 1 ? 'person' : 'people'} played.` + (top.length ? ' Top scores: ' + top.map((t, i) => `${medals[i]} u/${names[i] ?? 'someone'} (${Math.round(t.score / 1e7)})`).join(', ') : '') : '',
    '',
    `Today's question is in the post. Answer tomorrow's question in the game to help write the next puzzle.`,
  ];
  return lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');
}

// ---- moderator question queue ----

export async function queueQuestion(username: string | null, question: string, answers: string[]): Promise<string | null> {
  if (!(await isMod(username))) return 'Only moderators can schedule questions.';
  const prompt = suggestionToPrompt(question, answers);
  if (typeof prompt === 'string') return prompt;
  const id = `m${Date.now().toString(36)}`;
  await redis.hSet('queued', { [id]: JSON.stringify({ ...prompt, by: username ?? undefined }) });
  await redis.zAdd('queue', { member: id, score: Date.now() });
  return null;
}

// ---- player-suggested questions ----

async function isMod(username: string | null): Promise<boolean> {
  if (!username || !context.subredditName) return false;
  try {
    const mods = await reddit.getModerators({ subredditName: context.subredditName, username }).all();
    return mods.length > 0;
  } catch {
    return false;
  }
}

export async function ideas(userId: string | undefined, username: string | null): Promise<IdeasResponse> {
  const { day } = await today();
  const top = await redis.zRange('ideas:rank', 0, 19, { by: 'rank', reverse: true });
  const raws = top.length ? await redis.hMGet('ideas', top.map((t) => t.member)) : [];
  const mine = userId ? await Promise.all(top.map((t) => redis.hGet(`idea-up:${t.member}`, userId))) : [];
  const rows: IdeaRow[] = [];
  top.forEach((t, i) => {
    const raw = raws[i];
    if (!raw) return;
    const idea = JSON.parse(raw) as Idea;
    rows.push({ id: idea.id, question: idea.q, by: idea.by, upvotes: t.score, upvoted: !!mine[i] });
  });
  return {
    type: 'ideas',
    rows,
    needed: IDEA_MIN_UPVOTES,
    canSuggest: !!userId && !(await redis.hGet(`suggested:${day}`, userId)),
    isMod: await isMod(username),
  };
}

export async function suggest(userId: string, username: string, question: string, answers: string[]): Promise<string | null> {
  const prompt = suggestionToPrompt(question, answers);
  if (typeof prompt === 'string') return prompt;
  const { day } = await today();
  if (!(await redis.hSetNX(`suggested:${day}`, userId, '1'))) return 'You can suggest one question a day.';
  await redis.expire(`suggested:${day}`, KEEP_S);
  const id = `i${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  const idea: Idea = { id, q: prompt.q, o: prompt.o, by: username, at: Date.now() };
  await redis.hSet('ideas', { [id]: JSON.stringify(idea) });
  await redis.hSet(`idea-up:${id}`, { [userId]: '1' }); // the author's own upvote
  await redis.zAdd('ideas:rank', { member: id, score: 1 });
  return null;
}

export async function upvote(userId: string, id: string): Promise<string | null> {
  if (!(await redis.hGet('ideas', id))) return 'That suggestion is gone.';
  if (!(await redis.hSetNX(`idea-up:${id}`, userId, '1'))) return 'You already upvoted it.';
  await redis.zIncrBy('ideas:rank', id, 1);
  return null;
}

export async function removeIdea(username: string | null, id: string): Promise<string | null> {
  if (!(await isMod(username))) return 'Only moderators can remove suggestions.';
  await redis.zRem('ideas:rank', [id]);
  await redis.hDel('ideas', [id]);
  return null;
}

/** Testing aid for moderators: move the game to the next puzzle now (the first day moves one day earlier). */
export async function advanceDay(): Promise<number> {
  const start = await startDay();
  const earlier = dayKey(Date.parse(`${start}T00:00:00Z`) - 86_400_000);
  await redis.hSet('meta', { start: earlier });
  return (await today()).n + 1;
}

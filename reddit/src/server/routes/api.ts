import { Hono } from 'hono';
import { context, reddit } from '@devvit/web/server';
import type { ArchiveResponse, ErrorResponse, FastFinishRequest, FastState, GuessRequest, GuessResponse, IdeasResponse, LeaderboardResponse, StateResponse, SuggestRequest, VoteRequest } from '../../shared/api';
import { fastFinish, fastLeaderboard, fastStart, fastState } from '../core/fast';
import { archive, buildState, guess, ideas, leaderboard, removeIdea, suggest, today, upvote, vote } from '../core/game';

export const api = new Hono();

const err = (message: string): ErrorResponse => ({ status: 'error', message });

const dayParam = (v: unknown): number | undefined => {
  const d = typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? Number(v) : NaN;
  return Number.isInteger(d) && d >= 0 ? d : undefined;
};

api.get('/state', async (c) => {
  const username = (await reddit.getCurrentUsername()) ?? null;
  return c.json<StateResponse>(await buildState(context.userId, username, dayParam(c.req.query('day'))));
});

api.get('/archive', async (c) => c.json<ArchiveResponse>(await archive(context.userId)));

api.post('/guess', async (c) => {
  const { userId } = context;
  if (!userId) return c.json(err('Log in to play.'), 401);
  const body = await c.req.json<GuessRequest>().catch(() => null);
  const raw = String(body?.guess ?? '').trim();
  if (!raw) return c.json(err('Type a guess.'), 400);
  const username = (await reddit.getCurrentUsername()) ?? 'someone';
  const day = dayParam(body?.day);
  const last = await guess(userId, username, raw, day);
  return c.json<GuessResponse>({ ...(await buildState(userId, username, day)), last });
});

api.post('/vote', async (c) => {
  const { userId } = context;
  if (!userId) return c.json(err('Log in to answer.'), 401);
  const body = await c.req.json<VoteRequest>().catch(() => null);
  const problem = await vote(userId, String(body?.answer ?? '').trim());
  if (problem) return c.json(err(problem), 400);
  const username = (await reddit.getCurrentUsername()) ?? null;
  return c.json<StateResponse>(await buildState(userId, username));
});

api.get('/leaderboard', async (c) => c.json<LeaderboardResponse>(await leaderboard(context.userId)));

/** Post the player's result grid as a comment from their own account (they press the button). */
api.post('/share-comment', async (c) => {
  const { userId, postId } = context;
  if (!userId || !postId) return c.json(err('Log in to comment.'), 401);
  const username = (await reddit.getCurrentUsername()) ?? null;
  const s = await buildState(userId, username);
  if (!s.result) return c.json(err('Finish today’s puzzle first.'), 400);
  const { n } = await today();
  const text = `Chorus #${n + 1}: ${s.result.grid} ${s.result.found}/${s.target} · ${s.result.score} pts${s.streak.cur > 1 ? ` · 🔥 ${s.streak.cur}` : ''}`;
  try {
    await reddit.submitComment({ id: postId, text, runAs: 'USER' });
    return c.json({ status: 'ok' });
  } catch (e) {
    console.error('share-comment failed', e);
    return c.json(err('Could not post the comment.'), 500);
  }
});

api.get('/ideas', async (c) => {
  const username = (await reddit.getCurrentUsername()) ?? null;
  return c.json<IdeasResponse>(await ideas(context.userId, username));
});

api.post('/ideas', async (c) => {
  const { userId } = context;
  if (!userId) return c.json(err('Log in to suggest a question.'), 401);
  const body = await c.req.json<SuggestRequest>().catch(() => null);
  const username = (await reddit.getCurrentUsername()) ?? 'someone';
  const answers = Array.isArray(body?.answers) ? body.answers.slice(0, 5).map((a) => String(a).slice(0, 30)) : [];
  const problem = await suggest(userId, username, String(body?.question ?? '').slice(0, 200), answers);
  if (problem) return c.json(err(problem), 400);
  return c.json<IdeasResponse>(await ideas(userId, username));
});

api.post('/ideas/:id/up', async (c) => {
  const { userId } = context;
  if (!userId) return c.json(err('Log in to upvote.'), 401);
  const problem = await upvote(userId, c.req.param('id'));
  if (problem) return c.json(err(problem), 400);
  const username = (await reddit.getCurrentUsername()) ?? null;
  return c.json<IdeasResponse>(await ideas(userId, username));
});

api.post('/ideas/:id/remove', async (c) => {
  const username = (await reddit.getCurrentUsername()) ?? null;
  const problem = await removeIdea(username, c.req.param('id'));
  if (problem) return c.json(err(problem), 403);
  return c.json<IdeasResponse>(await ideas(context.userId, username));
});

// ---- Fast Money ----
api.get('/fast', async (c) => c.json<FastState>(await fastState(context.userId)));

api.post('/fast/start', async (c) => {
  if (!context.userId) return c.json(err('Log in to play.'), 401);
  return c.json<FastState>(await fastStart(context.userId));
});

api.post('/fast/finish', async (c) => {
  const { userId } = context;
  if (!userId) return c.json(err('Log in to play.'), 401);
  const body = await c.req.json<FastFinishRequest>().catch(() => null);
  const answers = Array.isArray(body?.answers) ? body.answers.map((a) => String(a ?? '')) : [];
  const username = (await reddit.getCurrentUsername()) ?? 'someone';
  const r = await fastFinish(userId, username, answers);
  if (typeof r === 'string') return c.json(err(r), 400);
  return c.json<FastState>(r);
});

api.get('/fast/top', async (c) => c.json({ rows: await fastLeaderboard() }));

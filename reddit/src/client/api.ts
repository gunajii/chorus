import type { ArchiveResponse, ErrorResponse, FastState, GuessResponse, IdeasResponse, LeaderboardResponse, StateResponse } from '../shared/api';

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => null)) as T | ErrorResponse | null;
  if (!res.ok || !data) throw new Error((data as ErrorResponse | null)?.message ?? `HTTP ${res.status}`);
  return data as T;
}

export const getState = (day?: number) => call<StateResponse>(day === undefined ? '/api/state' : `/api/state?day=${day}`);
export const sendGuess = (guess: string, day?: number) => call<GuessResponse>('/api/guess', { guess, day });
export const getArchive = () => call<ArchiveResponse>('/api/archive');
export const getFast = () => call<FastState>('/api/fast');
export const startFast = () => call<FastState>('/api/fast/start', {});
export const finishFast = (answers: string[]) => call<FastState>('/api/fast/finish', { answers });
export const getFastTop = () => call<{ rows: { username: string; total: number }[] }>('/api/fast/top');
export const sendVote = (answer: string) => call<StateResponse>('/api/vote', { answer });
export const getLeaderboard = () => call<LeaderboardResponse>('/api/leaderboard');
export const getIdeas = () => call<IdeasResponse>('/api/ideas');
export const sendSuggestion = (question: string, answers: string[]) => call<IdeasResponse>('/api/ideas', { question, answers });
export const sendUpvote = (id: string) => call<IdeasResponse>(`/api/ideas/${encodeURIComponent(id)}/up`, {});
export const removeIdea = (id: string) => call<IdeasResponse>(`/api/ideas/${encodeURIComponent(id)}/remove`, {});
export const commentResult = () => call<{ status: 'ok' }>('/api/share-comment', {});

export function formatTime(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
  return m ? `${m}m ${s % 60}s` : `${s}s`;
}

export function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
}

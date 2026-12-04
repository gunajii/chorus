// Messages between the post (client) and the server. The server never sends an answer before it is revealed.

export type Slot = { rank: number; revealed: boolean; found: boolean; label?: string; pct?: number; votes?: number };

export type Result = { score: number; found: number; guesses: number; timeMs: number; place: number; players: number; grid: string };

export type StateResponse = {
  type: 'state';
  subreddit: string;
  username: string | null;
  number: number; // Chorus #N in this subreddit
  question: string;
  questionBy: string | null; // a player's suggestion, or null for a built-in question
  source: 'survey' | 'player'; // starting answers: a published survey, or the suggester's examples
  respondents: number; // people in the survey (0 for a player's question)
  voters: number; // subreddit answers behind today's puzzle
  target: number;
  budget: number;
  slots: Slot[];
  misses: string[];
  guessesUsed: number;
  over: boolean;
  result: Result | null;
  players: number;
  streak: { cur: number; best: number };
  vote: { question: string; by: string | null; mine: string | null; voters: number };
  nextResetMs: number;
  /** This post is an older day's post; today's is elsewhere. */
  stale: { todayPostId: string | null } | null;
};

export type GuessRequest = { guess: string };
export type GuessResponse = StateResponse & { last: { label: string; hit: boolean; rank: number | null; duplicate: boolean; close: boolean; near: { rank: number; pct: number } | null } };

export type VoteRequest = { answer: string };

export type LeaderboardRow = { place: number; username: string; score: number; timeMs: number };
export type LeaderboardResponse = { type: 'leaderboard'; rows: LeaderboardRow[]; players: number; me: LeaderboardRow | null };

export type ErrorResponse = { status: 'error'; message: string };

export type IdeaRow = { id: string; question: string; by: string; upvotes: number; upvoted: boolean };
export type IdeasResponse = { type: 'ideas'; rows: IdeaRow[]; needed: number; canSuggest: boolean; isMod: boolean };
export type SuggestRequest = { question: string; answers: string[] };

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
  /** An earlier day played for practice: no leaderboard, streak or stats. */
  practice: boolean;
};

export type GuessRequest = { guess: string; day?: number };
export type GuessResponse = StateResponse & { last: { label: string; hit: boolean; rank: number | null; duplicate: boolean; close: boolean; near: { rank: number; pct: number } | null } };

export type VoteRequest = { answer: string };

export type LeaderboardRow = { place: number; username: string; score: number; timeMs: number };
export type PlayerStats = { played: number; total: number; best: number; perfect: number; average: number; bestStreak: number };
export type LeaderboardResponse = {
  type: 'leaderboard';
  rows: LeaderboardRow[];
  players: number;
  me: LeaderboardRow | null;
  allTime: LeaderboardRow[]; // total daily points; timeMs unused
  stats: PlayerStats | null;
};

export type ArchiveDay = { n: number; number: number; question: string; played: { score: number; over: boolean; grid: string } | null };
export type ArchiveResponse = { type: 'archive'; days: ArchiveDay[] };

export type ErrorResponse = { status: 'error'; message: string };

export type IdeaRow = { id: string; question: string; by: string; upvotes: number; upvoted: boolean };
export type IdeasResponse = { type: 'ideas'; rows: IdeaRow[]; needed: number; canSuggest: boolean; isMod: boolean };
export type SuggestRequest = { question: string; answers: string[] };

// ---- Fast Money ----
export type FastAnswer = { question: string; answer: string; points: number; top: string; topPoints: number };
export type FastResult = {
  answers: FastAnswer[];
  total: number;
  late: boolean;
  opponent: { username: string; answers: FastAnswer[]; total: number } | null;
  outcome: 'win' | 'loss' | 'tie' | null; // null: nobody had finished yet; the next player will face your answers
  together: boolean; // your total + theirs reached Family Feud's 200
  record: { w: number; l: number; t: number };
  players: number;
};
export type FastState = {
  type: 'fast';
  status: 'ready' | 'playing' | 'done';
  seconds: number;
  count: number;
  players: number;
  questions: string[] | null; // only while playing
  endsAt: number | null;
  now: number; // server time, so the timer is right even if the phone's clock is off
  result: FastResult | null;
};
export type FastFinishRequest = { answers: string[] };

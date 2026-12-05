// Chorus game rules: pure functions shared by the server and the tests. No Reddit or Redis code here.
//
// Every puzzle starts from real answers: a published survey (ProtoQA: about 100 people per question) or, for a
// question a player suggested, that player's example answers. Every day the subreddit also answers TOMORROW's
// question, and those answers are simply added to the count. Percentages are real shares of real people, and the
// subreddit's say grows as more of it answers.

/** l = label, k = key, w = how many people gave this answer (1 per example for a player's question), a = aliases. */
export type Option = { l: string; k: string; w: number; a?: string[] };
/** n = people who answered the survey; src = where the starting answers come from. */
export type Prompt = { q: string; o: Option[]; id?: string; n?: number; src?: 'survey' | 'player' };

/** Votes for one question: answer key → number of voters, plus the label first typed for new answers. */
export type VoteTally = { counts: Record<string, number>; labels: Record<string, string>; voters: number };

export type RankedAnswer = { k: string; l: string; pct: number; votes: number; rank: number };
/** `rest`: the answers just off the board (#6–#10), so a reasonable miss can be told how close it was. */
export type Snapshot = { ranked: RankedAnswer[]; rest?: RankedAnswer[]; voters: number; respondents?: number; target: number; budget: number };

export type Guess = { key: string; label: string; hit: boolean; rank: number | null };

export const TARGET = 5; // answers to find
export const EXTRA_GUESSES = 2; // budget = target + 2 (as on the web)
export const MIN_SUPPORT = 3; // an answer the survey doesn't have needs 3 different voters…
export const MIN_SHARE = 0.05; // …and at least 5 % of all voters, so a small group can't plant an answer they know
export const MAX_ANSWER_LEN = 20;

const DAY_MS = 86_400_000;

export function norm(s: string): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

export function titleCase(s: string): string {
  return (s || '').trim().replace(/\w\S*/g, (t) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase());
}

/** Levenshtein distance, stopping early once it exceeds `max`. */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/**
 * Map what a player typed to an answer key: exact label/key/alias, then the singular or plural form, then one typo
 * on words of 6+ letters ("chocolat" → chocolate). Anything else becomes its own key (a new crowd answer).
 * `extra` holds keys the subreddit invented (from the vote tally), so their plurals and typos match too.
 */
export function resolveKey(prompt: Prompt, raw: string, extra: Record<string, string> = {}): string {
  const n = norm(raw);
  if (!n) return '';
  const map = new Map<string, string>();
  for (const o of prompt.o) {
    map.set(o.k, o.k);
    map.set(norm(o.l), o.k);
    for (const x of o.a ?? []) map.set(norm(x), o.k);
  }
  for (const k of Object.keys(extra)) if (!map.has(k)) map.set(k, k);
  const exact = map.get(n);
  if (exact) return exact;
  for (const v of [n.replace(/es$/, ''), n.replace(/s$/, ''), `${n}s`, `${n}es`]) {
    const hit = map.get(v);
    if (hit) return hit;
  }
  if (n.length >= 6) {
    let best: string | null = null;
    for (const [form, k] of map) {
      if (form.length >= 6 && editDistance(n, form, 1) <= 1) {
        if (best && best !== k) return n; // ambiguous: don't guess
        best = k;
      }
    }
    if (best) return best;
  }
  return n;
}

/** A small guard for free-text answers that would be shown to the whole subreddit. */
const BLOCKED = ['fuck', 'shit', 'cunt', 'nigg', 'fag', 'retard', 'rape', 'nazi', 'hitler', 'kys', 'porn', 'sex', 'dick', 'cock', 'pussy', 'whore', 'slut', 'bitch'];
export function isAcceptableAnswer(raw: string): boolean {
  const n = norm(raw);
  if (!n || n.length > MAX_ANSWER_LEN) return false;
  if ((raw || '').trim().split(/\s+/).length > 2) return false; // one word (two allowed, e.g. "ice cream")
  return !BLOCKED.some((b) => n.includes(b));
}

/**
 * A near miss: the guess is within 2 letters of an answer not found yet (both 4+ letters), or one starts with the other
 * ("pepper" / "pepperoni"). Every wording of an answer counts (its key, label and the survey's own wordings, given in
 * `prompt`). The player is told "close" and keeps the guess; the answer itself is never revealed.
 */
export function isClose(snap: Snapshot, guesses: Guess[], key: string, prompt?: Prompt): boolean {
  if (key.length < 4) return false;
  const found = new Set(guesses.filter((g) => g.hit).map((g) => g.key));
  const near = (form: string) => form.length >= 4 && form !== key && (editDistance(key, form, 2) <= 2 || form.startsWith(key) || key.startsWith(form));
  return snap.ranked.some((r) => {
    if (found.has(r.k)) return false;
    const opt = prompt?.o.find((o) => o.k === r.k);
    const forms = [r.k, ...(opt ? [norm(opt.l), ...(opt.a ?? [])] : [])];
    return forms.some(near);
  });
}

export const MAX_QUESTION_LEN = 90;

/**
 * A question a player suggests: 10–90 characters ending in "?", with 3 to 5 different one-word example answers, most
 * likely first. Each example counts as one answer (the suggester's own); the subreddit's answers are added to them.
 */
export function suggestionToPrompt(question: string, answers: string[]): Prompt | string {
  const q = (question || '').trim().replace(/\s+/g, ' ');
  if (q.length < 10 || q.length > MAX_QUESTION_LEN) return `The question needs 10 to ${MAX_QUESTION_LEN} characters.`;
  if (!q.endsWith('?')) return 'End the question with a question mark.';
  if (BLOCKED.some((b) => norm(q).includes(b))) return 'Please keep the question friendly.';
  const seen = new Set<string>();
  const o: Option[] = [];
  for (const raw of answers) {
    const a = (raw || '').trim();
    if (!a) continue;
    if (!isAcceptableAnswer(a)) return `“${a}” isn’t a one-word answer.`;
    const k = norm(a);
    if (seen.has(k)) continue;
    seen.add(k);
    o.push({ l: titleCase(a), k, w: 0 });
  }
  if (o.length < 3) return 'Give at least 3 different example answers.';
  const list = o.slice(0, 5);
  list.forEach((x) => (x.w = 1)); // each example counts as one answer; ties keep the suggester's order
  return { q, o: list, src: 'player' };
}

/**
 * The answer key for a puzzle: the starting answers' counts plus the subreddit's answers, added together.
 * pct = share of everyone who answered (survey respondents + subreddit voters). An answer the starting set doesn't
 * have needs MIN_SUPPORT voters and MIN_SHARE of the subreddit's voters. Ties keep the starting order.
 */
export function buildSnapshot(prompt: Prompt, tally: VoteTally): Snapshot {
  const voters = Math.max(0, tally.voters);
  const respondents = prompt.n ?? prompt.o.reduce((s, o) => s + o.w, 0);
  const total = respondents + voters || 1;
  const rows = new Map<string, { k: string; l: string; count: number; votes: number; order: number }>();
  prompt.o.forEach((o, i) => rows.set(o.k, { k: o.k, l: o.l, count: o.w, votes: 0, order: i }));
  let extraOrder = prompt.o.length;
  for (const [k, c] of Object.entries(tally.counts)) {
    const r = rows.get(k);
    if (r) {
      r.votes = c;
      r.count += c;
    } else if (c >= Math.max(MIN_SUPPORT, Math.ceil(MIN_SHARE * voters))) {
      rows.set(k, { k, l: tally.labels[k] ?? titleCase(k), count: c, votes: c, order: extraOrder++ });
    }
  }
  const sorted = [...rows.values()].sort((a, b) => b.count - a.count || a.order - b.order);
  const target = Math.min(TARGET, sorted.length);
  const row = (r: (typeof sorted)[number], rank: number) => ({ k: r.k, l: r.l, pct: Math.round((r.count / total) * 100), votes: r.votes, rank });
  const ranked = sorted.slice(0, target).map(row);
  const rest = sorted.slice(target, target + 5).map((r, i) => row(r, target + i)).filter((r) => r.pct > 0);
  return { ranked, rest, voters, respondents, target, budget: target + EXTRA_GUESSES };
}

/** The crowd's #1 answer is worth the most (like Family Feud): 100 / 80 / 60 / 40 / 20. */
export function pointsFor(target: number, rank: number): number {
  return (target - rank) * 20;
}

export function scoreOf(snap: Snapshot, guesses: Guess[]): number {
  return guesses.filter((g) => g.hit && g.rank !== null).reduce((s, g) => s + pointsFor(snap.target, g.rank!), 0);
}

export function isOver(snap: Snapshot, guesses: Guess[]): boolean {
  return guesses.filter((g) => g.hit).length >= snap.target || guesses.length >= snap.budget;
}

/** Apply one guess. Returns null if it repeats an earlier guess (no guess is used up). */
export function applyGuess(snap: Snapshot, guesses: Guess[], key: string, label: string): Guess[] | null {
  if (!key || guesses.some((g) => g.key === key)) return null;
  const r = snap.ranked.find((x) => x.k === key);
  return [...guesses, { key, label: r ? r.l : label, hit: !!r, rank: r ? r.rank : null }];
}

/** The emoji line people share: one square per answer slot, in rank order. */
export function shareGrid(snap: Snapshot, guesses: Guess[]): string {
  const found = new Set(guesses.filter((g) => g.hit).map((g) => g.key));
  return snap.ranked.map((r) => (found.has(r.k) ? '🟪' : '⬛')).join('');
}

// ---- days (UTC) ----

export function dayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
export function dayNumber(startDay: string, day: string): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${startDay}T00:00:00Z`)) / DAY_MS);
}
export function msToNextDay(ms: number): number {
  return DAY_MS - (ms % DAY_MS);
}
/** Question asked on day n (0-based): cycles through the bank. */
export function promptAt<T>(bank: T[], n: number): T {
  return bank[((n % bank.length) + bank.length) % bank.length]!;
}

/** Streak after finishing `day`: +1 if the last finished day was yesterday, else back to 1. */
export function nextStreak(prev: { last: string; cur: number; best: number } | null, day: string) {
  if (prev && prev.last === day) return prev;
  const yesterday = dayKey(Date.parse(`${day}T00:00:00Z`) - DAY_MS);
  const cur = prev && prev.last === yesterday ? prev.cur + 1 : 1;
  return { last: day, cur, best: Math.max(cur, prev?.best ?? 0) };
}

/** For a miss: the answer's place just off the board (#6–#10) and its share, or null. */
export function offBoard(snap: Snapshot, key: string): { rank: number; pct: number } | null {
  const r = (snap.rest ?? []).find((x) => x.k === key);
  return r ? { rank: r.rank, pct: r.pct } : null;
}

// ---- Fast Money (Family Feud's bonus round) ----

export const FAST_QUESTIONS = 5;
export const FAST_SECONDS = 30;
export const FAST_GRACE_MS = 5_000; // network slack before a run counts as late
export const FAST_TARGET = 200; // Family Feud's Fast Money goal, for two players together

/** One Fast Money answer: worth as many points as people in the survey gave the same answer. */
export function fastScore(prompt: Prompt, raw: string): { key: string; label: string; points: number } {
  const key = resolveKey(prompt, (raw || '').slice(0, 40));
  const opt = key ? prompt.o.find((o) => o.k === key) : undefined;
  return { key, label: opt ? opt.l : titleCase((raw || '').trim()), points: opt ? opt.w : 0 };
}

// ---- which survey questions make a good daily puzzle ----

export const DAILY_MIN_GROUPS = 7;
export const DAILY_MAX_TOP = 0.45;
/**
 * A daily puzzle needs room to think: at least 7 answer groups (so the board doesn't fill itself) and no answer above
 * 45 % (so it isn't one obvious answer plus scraps). The rest are easy, which suits Fast Money's speed round.
 */
export function isDailyWorthy(p: Prompt): boolean {
  const n = p.n ?? p.o.reduce((s, o) => s + o.w, 0);
  return p.o.length >= DAILY_MIN_GROUPS && (p.o[0]?.w ?? 0) / (n || 1) <= DAILY_MAX_TOP;
}

/**
 * The day's Fast Money questions, the same five for everyone (seeded shuffle): the easy survey questions that are never
 * a daily puzzle, plus survey questions from earlier days (already revealed), so Fast Money never spoils a puzzle to come.
 */
export function pickFastQuestions<T extends Prompt>(earlier: T[], bank: T[], n: number): T[] {
  const pool = [...bank.filter((p) => !isDailyWorthy(p)), ...earlier.filter((p) => p.src === 'survey')].filter((p, i, a) => a.findIndex((x) => x.q === p.q) === i);
  let x = (n + 1) * 2654435761 % 2147483647 || 1;
  const rnd = () => (x = (x * 48271) % 2147483647) / 2147483647;
  const shuffled = pool.map((p) => ({ p, r: rnd() })).sort((a, b) => a.r - b.r).map((e) => e.p);
  return shuffled.slice(0, FAST_QUESTIONS);
}

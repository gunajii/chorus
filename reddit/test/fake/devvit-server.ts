// An in-memory stand-in for '@devvit/web/server' (Redis, the Reddit API and the request context), so the real
// game code runs in Node tests. Only the calls Chorus uses are implemented.
type Z = Map<string, number>;
const kv = new Map<string, string>();
const hashes = new Map<string, Map<string, string>>();
const zsets = new Map<string, Z>();
const h = (k: string) => hashes.get(k) ?? (hashes.set(k, new Map()), hashes.get(k)!);
const z = (k: string) => zsets.get(k) ?? (zsets.set(k, new Map()), zsets.get(k)!);
const sorted = (k: string) => [...z(k).entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));

export const redis = {
  async get(k: string) { return kv.get(k); },
  async set(k: string, v: string) { kv.set(k, v); return 'OK'; },
  async expire() {},
  async hGet(k: string, f: string) { return h(k).get(f); },
  async hSet(k: string, o: Record<string, string>) { for (const [f, v] of Object.entries(o)) h(k).set(f, v); return Object.keys(o).length; },
  async hSetNX(k: string, f: string, v: string) { if (h(k).has(f)) return 0; h(k).set(f, v); return 1; },
  async hGetAll(k: string) { return Object.fromEntries(h(k)); },
  async hLen(k: string) { return h(k).size; },
  async hIncrBy(k: string, f: string, n: number) { const v = Number(h(k).get(f) ?? 0) + n; h(k).set(f, String(v)); return v; },
  async hMGet(k: string, fs: string[]) { return fs.map((f) => h(k).get(f) ?? null); },
  async hDel(k: string, fs: string[]) { let n = 0; for (const f of fs) if (h(k).delete(f)) n++; return n; },
  async zAdd(k: string, ...ms: { member: string; score: number }[]) { for (const m of ms) z(k).set(m.member, m.score); return ms.length; },
  async zCard(k: string) { return z(k).size; },
  async zScore(k: string, m: string) { return z(k).get(m); },
  async zRank(k: string, m: string) { const i = sorted(k).findIndex(([x]) => x === m); return i < 0 ? undefined : i; },
  async zIncrBy(k: string, m: string, n: number) { const v = (z(k).get(m) ?? 0) + n; z(k).set(m, v); return v; },
  async zRem(k: string, ms: string[]) { let n = 0; for (const m of ms) if (z(k).delete(m)) n++; return n; },
  async zRange(k: string, start: number, stop: number, o?: { reverse?: boolean }) {
    const all = sorted(k); if (o?.reverse) all.reverse();
    return all.slice(start, stop < 0 ? all.length + stop + 1 : stop + 1).map(([member, score]) => ({ member, score }));
  },
};

export const context: { userId: string | undefined; subredditName: string; postId: string | undefined; postData: Record<string, unknown> | undefined } = {
  userId: undefined, subredditName: 'chorus_test', postId: 't3_post', postData: undefined,
};
export const fake = { users: new Map<string, string>(), mods: new Set<string>(), posts: [] as { title: string }[], comments: [] as string[], pinned: [] as boolean[] };

export const reddit = {
  async getCurrentUsername() { return context.userId ? fake.users.get(context.userId) : undefined; },
  getModerators({ username }: { username?: string }) { return { all: async () => (username && fake.mods.has(username) ? [{ username }] : []) }; },
  async submitCustomPost(o: { title: string }) { fake.posts.push(o); return { id: `t3_${fake.posts.length}` }; },
  async submitComment(o: { id: string; text: string }) { fake.comments.push(o.text); return { distinguish: async (sticky?: boolean) => { fake.pinned.push(sticky ?? false); } }; },
};

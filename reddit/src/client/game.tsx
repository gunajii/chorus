import './index.css';

import { showLoginPrompt, showShareSheet, showToast } from '@devvit/web/client';
import { navigateTo } from '@devvit/web/client';
import { StrictMode, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { LeaderboardResponse, Slot, StateResponse } from '../shared/api';
import { pointsFor } from '../shared/chorus';
import { commentResult, formatCountdown, formatTime, getLeaderboard, getState, sendGuess, sendVote } from './api';
import { Logo } from './Logo';

type Flash = { text: string; tone: 'hit' | 'miss' | 'info' } | null;

const SlotRow = ({ slot, target }: { slot: Slot; target: number }) => (
  <li
    className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-all ${
      slot.revealed ? (slot.found ? 'border-violet-400 bg-violet-500/20' : 'border-white/10 bg-white/5') : 'border-white/10 bg-white/[0.03]'
    }`}
  >
    <span className="w-7 h-7 shrink-0 rounded-full grid place-items-center text-xs font-bold bg-white/10">#{slot.rank + 1}</span>
    {slot.revealed ? (
      <>
        <span className={`font-bold ${slot.found ? 'text-white' : 'text-white/60'}`}>{slot.label}</span>
        <span className="ml-auto flex items-center gap-2 text-xs text-violet-200">
          <span className="hidden sm:block w-20 h-1.5 rounded-full bg-white/10 overflow-hidden">
            <span className="block h-full bg-violet-400" style={{ width: `${Math.min(100, slot.pct ?? 0)}%` }} />
          </span>
          {slot.pct}%
        </span>
      </>
    ) : (
      <span className="text-white/30 tracking-widest">• • • • •</span>
    )}
    <span className={`text-xs font-semibold w-12 text-right ${slot.found ? 'text-violet-200' : 'text-white/30'}`}>
      {pointsFor(target, slot.rank)} pts
    </span>
  </li>
);

const Countdown = ({ ms }: { ms: number }) => {
  const [left, setLeft] = useState(ms);
  useEffect(() => {
    const end = Date.now() + ms;
    const t = setInterval(() => setLeft(end - Date.now()), 1000);
    return () => clearInterval(t);
  }, [ms]);
  return <span className="font-mono">{formatCountdown(left)}</span>;
};

const Leaderboard = ({ open }: { open: boolean }) => {
  const [lb, setLb] = useState<LeaderboardResponse | null>(null);
  useEffect(() => {
    if (open) getLeaderboard().then(setLb).catch(() => setLb(null));
  }, [open]);
  if (!lb) return <p className="text-center text-white/50 py-8">Loading…</p>;
  if (!lb.rows.length) return <p className="text-center text-white/60 py-8">Nobody has finished today’s puzzle yet. Be the first.</p>;
  return (
    <div>
      <ol className="flex flex-col gap-1.5">
        {lb.rows.map((r) => (
          <li key={r.place} className="flex items-center gap-3 rounded-lg bg-white/5 px-3 py-2 text-sm">
            <span className="w-6 font-bold text-violet-300">{r.place}</span>
            <span className="font-semibold truncate">u/{r.username}</span>
            <span className="ml-auto text-white/50 text-xs">{formatTime(r.timeMs)}</span>
            <span className="w-14 text-right font-bold">{r.score}</span>
          </li>
        ))}
      </ol>
      {lb.me && lb.me.place > lb.rows.length && (
        <p className="mt-3 text-center text-sm text-violet-200">
          You: #{lb.me.place} of {lb.players} · {lb.me.score} pts
        </p>
      )}
    </div>
  );
};

export const App = () => {
  const [s, setS] = useState<StateResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<'play' | 'board'>('play');
  const [guess, setGuess] = useState('');
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<Flash>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    getState().then(setS).catch(() => setFailed(true));
  }, []);

  const needLogin = useCallback(() => {
    if (s && !s.username) {
      showLoginPrompt();
      return true;
    }
    return false;
  }, [s]);

  const onGuess = async (e: FormEvent) => {
    e.preventDefault();
    if (!guess.trim() || busy || needLogin()) return;
    setBusy(true);
    try {
      const r = await sendGuess(guess.trim());
      setS(r);
      const { last } = r;
      setFlash(
        last.duplicate
          ? { text: `You already guessed ${last.label}`, tone: 'info' }
          : last.hit && last.rank !== null
            ? { text: `${last.label} is #${last.rank + 1}! +${pointsFor(r.target, last.rank)}`, tone: 'hit' }
            : { text: `${last.label} isn’t in the top ${r.target}`, tone: 'miss' }
      );
      setGuess('');
      input.current?.focus();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const onVote = async (e: FormEvent) => {
    e.preventDefault();
    if (!answer.trim() || busy || needLogin()) return;
    setBusy(true);
    try {
      setS(await sendVote(answer.trim()));
      setAnswer('');
      showToast('Your answer is in. See you tomorrow!');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const shareText = (st: StateResponse) =>
    st.result ? `Chorus #${st.number} on r/${st.subreddit}\n${st.result.grid} ${st.result.found}/${st.target} · ${st.result.score} pts` : '';

  const onComment = async () => {
    try {
      await commentResult();
      showToast('Posted your result as a comment');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not comment');
    }
  };

  if (failed) return <Shell><p className="text-center py-16 text-white/70">Couldn’t load today’s puzzle. Try again in a moment.</p></Shell>;
  if (!s) return <Shell><p className="text-center py-16 text-white/50">Loading…</p></Shell>;

  const left = s.budget - s.guessesUsed;
  return (
    <Shell>
      <header className="flex items-center gap-2">
        <Logo size={26} />
        <span className="font-extrabold text-lg tracking-tight">Chorus</span>
        <span className="text-sm text-violet-300 font-semibold">#{s.number}</span>
        <span className="ml-auto text-xs text-violet-200">{s.streak.cur > 0 ? `🔥 ${s.streak.cur}` : ''}</span>
      </header>

      {s.stale && (
        <button
          className="w-full rounded-xl bg-amber-400/15 border border-amber-300/40 px-3 py-2 text-sm text-amber-100 text-left cursor-pointer"
          onClick={() => s.stale?.todayPostId && navigateTo(`https://reddit.com/r/${s.subreddit}/comments/${s.stale.todayPostId.replace(/^t3_/, '')}`)}
        >
          This post is from an earlier day. You’re playing today’s puzzle here; {s.stale.todayPostId ? 'tap to open today’s post.' : 'today’s post is coming soon.'}
        </button>
      )}

      <nav className="grid grid-cols-2 gap-1 rounded-full bg-white/5 p-1 text-sm font-semibold">
        {(['play', 'board'] as const).map((t) => (
          <button key={t} className={`rounded-full py-1.5 cursor-pointer ${tab === t ? 'bg-violet-500 text-white' : 'text-white/60'}`} onClick={() => setTab(t)}>
            {t === 'play' ? 'Today' : `Leaderboard (${s.players})`}
          </button>
        ))}
      </nav>

      {tab === 'board' ? (
        <Leaderboard open={tab === 'board'} />
      ) : (
        <>
          <section className="text-center">
            <h1 className="text-2xl font-extrabold leading-tight">{s.question}</h1>
            <p className="mt-1 text-xs text-violet-200">
              {s.isSeedOnly
                ? `Day one: the answers come from the Chorus crowd. From tomorrow, they come from r/${s.subreddit}.`
                : `Built from ${s.voters} answer${s.voters === 1 ? '' : 's'} r/${s.subreddit} gave yesterday, plus a small starting crowd.`}
            </p>
          </section>

          <ol className="flex flex-col gap-1.5">
            {s.slots.map((slot) => (
              <SlotRow key={slot.rank} slot={slot} target={s.target} />
            ))}
          </ol>

          {!s.over ? (
            <form onSubmit={onGuess} className="flex flex-col gap-2">
              <div className="flex gap-2">
                <input
                  ref={input}
                  value={guess}
                  onChange={(e) => setGuess(e.target.value)}
                  maxLength={40}
                  placeholder="One-word guess"
                  autoComplete="off"
                  className="flex-1 min-w-0 rounded-xl bg-white/10 border border-white/15 px-3 py-2.5 outline-none focus:border-violet-400 placeholder:text-white/40"
                />
                <button disabled={busy || !guess.trim()} className="rounded-xl px-4 font-bold bg-violet-500 hover:bg-violet-400 disabled:opacity-40 cursor-pointer">
                  Guess
                </button>
              </div>
              <div className="flex items-center justify-between text-xs text-white/60">
                <span aria-label={`${left} guesses left`}>
                  {Array.from({ length: s.budget }, (_, i) => (
                    <span key={i} className={`inline-block w-2 h-2 rounded-full mr-1 ${i < left ? 'bg-violet-400' : 'bg-white/15'}`} />
                  ))}
                  {left} left
                </span>
                {flash && (
                  <span className={flash.tone === 'hit' ? 'text-violet-200 font-semibold' : flash.tone === 'miss' ? 'text-rose-300' : 'text-white/70'}>{flash.text}</span>
                )}
              </div>
              {s.misses.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {s.misses.map((m) => (
                    <span key={m} className="rounded-full bg-rose-400/10 border border-rose-300/30 px-2 py-0.5 text-xs text-rose-200 line-through">{m}</span>
                  ))}
                </div>
              )}
            </form>
          ) : (
            s.result && (
              <section className="rounded-2xl bg-white/5 border border-white/10 p-4 text-center">
                <div className="text-3xl tracking-widest">{s.result.grid}</div>
                <div className="mt-1 text-3xl font-extrabold">{s.result.score} pts</div>
                <div className="text-sm text-violet-200">
                  {s.result.found}/{s.target} found · {formatTime(s.result.timeMs)} · #{s.result.place} of {s.result.players} today
                </div>
                <div className="mt-3 flex justify-center gap-2">
                  <button className="rounded-full px-4 py-1.5 text-sm font-bold bg-violet-500 hover:bg-violet-400 cursor-pointer" onClick={onComment}>
                    Comment my result
                  </button>
                  <button
                    className="rounded-full px-4 py-1.5 text-sm font-bold bg-white/10 hover:bg-white/20 cursor-pointer"
                    onClick={() => void showShareSheet({ title: `Chorus #${s.number}`, text: shareText(s) })}
                  >
                    Share
                  </button>
                </div>
              </section>
            )
          )}

          <section className="rounded-2xl border border-violet-400/40 bg-violet-500/10 p-4">
            <p className="text-xs uppercase tracking-wider text-violet-300 font-bold">Write tomorrow’s puzzle</p>
            <p className="mt-1 font-bold">{s.vote.question}</p>
            {s.vote.mine ? (
              <p className="mt-2 text-sm text-violet-100">
                You answered <b>{s.vote.mine}</b>. {s.vote.voters} {s.vote.voters === 1 ? 'person has' : 'people have'} answered so far. Tomorrow, everyone guesses the top 5.
              </p>
            ) : (
              <form onSubmit={onVote} className="mt-2 flex gap-2">
                <input
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  maxLength={20}
                  placeholder="Your one-word answer"
                  autoComplete="off"
                  className="flex-1 min-w-0 rounded-xl bg-white/10 border border-white/15 px-3 py-2 outline-none focus:border-violet-400 placeholder:text-white/40"
                />
                <button disabled={busy || !answer.trim()} className="rounded-xl px-4 font-bold bg-white text-[#161320] disabled:opacity-40 cursor-pointer">
                  Answer
                </button>
              </form>
            )}
          </section>

          <p className="text-center text-xs text-white/50">
            Next puzzle in <Countdown ms={s.nextResetMs} />
          </p>
        </>
      )}
    </Shell>
  );
};

const Shell = ({ children }: { children: ReactNode }) => (
  <div className="min-h-screen bg-[#161320] text-white">
    <main className="mx-auto max-w-md flex flex-col gap-3 p-4">{children}</main>
  </div>
);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

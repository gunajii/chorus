import './index.css';

import { navigateTo, showLoginPrompt, showShareSheet, showToast } from '@devvit/web/client';
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { ArchiveResponse, IdeasResponse, LeaderboardResponse, Slot, StateResponse } from '../shared/api';
import { MAX_QUESTION_LEN, pointsFor } from '../shared/chorus';
import {
  commentResult,
  formatCountdown,
  formatTime,
  getArchive,
  getIdeas,
  getLeaderboard,
  getState,
  removeIdea,
  sendGuess,
  sendSuggestion,
  sendUpvote,
  sendVote,
} from './api';
import { FastMoney } from './FastMoney';
import { Logo } from './Logo';

type Tab = 'play' | 'fast' | 'ideas' | 'board';
type Flash = { text: string; tone: 'hit' | 'miss' | 'close' | 'info'; id: number } | null;

const SEEN_HELP = 'chorus.seenHelp';
const readFlag = (k: string) => {
  try {
    return localStorage.getItem(k) === '1';
  } catch {
    return false;
  }
};
const writeFlag = (k: string) => {
  try {
    localStorage.setItem(k, '1');
  } catch {
    /* storage can be unavailable in the post's frame; the help then shows again next time */
  }
};

/** Where today's answers come from, in one honest sentence. */
const sourceLine = (s: StateResponse) => {
  const sub = `${s.voters} ${s.voters === 1 ? 'answer' : 'answers'} from r/${s.subreddit}`;
  if (s.source === 'player') return s.voters ? `Built from ${sub}, plus the asker’s examples.` : 'Built from the asker’s example answers.';
  return s.voters ? `Built from a survey of ${s.respondents} people plus ${sub}.` : `Built from a survey of ${s.respondents} people. Answer tomorrow’s question and r/${s.subreddit} counts too.`;
};

const errText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');

// ---------- small pieces ----------

const SlotRow = ({ slot, target }: { slot: Slot; target: number }) => (
  <li
    className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors ${
      slot.revealed ? (slot.found ? 'border-violet-400 bg-violet-500/20' : 'border-white/10 bg-white/5') : 'border-white/10 bg-white/[0.03]'
    }`}
  >
    <span className="w-7 h-7 shrink-0 rounded-full grid place-items-center text-xs font-bold bg-white/10">#{slot.rank + 1}</span>
    {slot.revealed ? (
      <span key={`${slot.rank}-${slot.label}`} className="flip-in flex flex-1 items-center gap-2 min-w-0" style={{ animationDelay: `${slot.found ? 0 : slot.rank * 90}ms` }}>
        <span className={`font-bold truncate ${slot.found ? 'text-white' : 'text-white/60'}`}>{slot.label}</span>
        <span className="ml-auto flex items-center gap-2 text-xs text-violet-200">
          <span className="block w-16 h-1.5 rounded-full bg-white/10 overflow-hidden">
            <span className="block h-full bg-violet-400" style={{ width: `${Math.min(100, (slot.pct ?? 0) * 2)}%` }} />
          </span>
          <span className="w-8 text-right">{slot.pct}%</span>
        </span>
      </span>
    ) : (
      <span className="flex-1 text-white/25 tracking-[0.4em]">•••••</span>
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

const COLORS = ['#a78bfa', '#8b5cf6', '#f0abfc', '#fde68a', '#ffffff', '#7c3aed'];
/** Deterministic pieces for a burst id (a seeded generator keeps rendering pure). */
function confettiPieces(seed: number) {
  let x = seed % 2147483647 || 1;
  const rnd = () => ((x = (x * 48271) % 2147483647) / 2147483647);
  return Array.from({ length: 36 }, (_, i) => ({
    left: rnd() * 100,
    color: COLORS[i % COLORS.length],
    dx: `${(rnd() - 0.5) * 40}vw`,
    rot: `${rnd() * 720 - 360}deg`,
    dur: `${1.6 + rnd() * 1.2}s`,
    delay: `${rnd() * 0.25}s`,
  }));
}
const Confetti = ({ burst }: { burst: number }) => {
  const pieces = useMemo(() => confettiPieces(burst), [burst]);
  if (!burst) return null;
  return (
    <div key={burst} aria-hidden="true">
      {pieces.map((p, i) => (
        <span
          key={i}
          className="confetti"
          style={{ left: `${p.left}%`, background: p.color, ['--dx' as string]: p.dx, ['--rot' as string]: p.rot, ['--dur' as string]: p.dur, ['--delay' as string]: p.delay }}
        />
      ))}
    </div>
  );
};

const HowToPlay = ({ onClose, subreddit }: { onClose: () => void; subreddit: string }) => (
  <div className="fixed inset-0 z-40 grid place-items-center bg-black/70 p-4" onClick={onClose}>
    <div className="pop w-full max-w-sm rounded-2xl bg-[#1f1a2e] border border-violet-400/40 p-5" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-2">
        <Logo size={24} />
        <h2 className="text-lg font-extrabold">How to play</h2>
      </div>
      <ol className="mt-3 flex flex-col gap-3 text-sm">
        <li>
          <b className="text-violet-300">1 · Guess the crowd.</b> Real people answered today’s question. Find their 5 most popular answers in 7
          guesses. The #1 answer is worth 100 points, #5 is worth 20.
        </li>
        <li>
          <b className="text-violet-300">2 · Close counts.</b> If a guess is nearly right, you’re told and it doesn’t use a guess.
        </li>
        <li>
          <b className="text-violet-300">3 · Write tomorrow’s puzzle.</b> Answer tomorrow’s question in one word. Your answer is added to the count, so the more of r/{subreddit}{' '}
          answers, the more the puzzle is yours.
        </li>
        <li>
          <b className="text-violet-300">4 · Pick the questions.</b> Suggest a question in Ideas. The most-upvoted one becomes a future puzzle.
        </li>
      </ol>
      <p className="mt-3 text-[11px] leading-snug text-white/45">
        Starting answers come from ProtoQA (Boratko et al., 2020), a survey of about 100 people per question, CC BY 4.0. Questions lightly reworded.
      </p>
      <button className="mt-4 w-full rounded-full py-2 font-bold bg-violet-500 hover:bg-violet-400 cursor-pointer" onClick={onClose}>
        Let’s play
      </button>
    </div>
  </div>
);

const Leaderboard = () => {
  const [lb, setLb] = useState<LeaderboardResponse | null>(null);
  const [view, setView] = useState<'today' | 'all'>('today');
  useEffect(() => {
    getLeaderboard().then(setLb).catch(() => setLb(null));
  }, []);
  if (!lb) return <p className="text-center text-white/50 py-8">Loading…</p>;
  const rows = view === 'today' ? lb.rows : lb.allTime;
  return (
    <div className="flex flex-col gap-3">
      {lb.stats && (
        <div className="grid grid-cols-4 gap-1.5 text-center">
          {(
            [
              ['Played', lb.stats.played],
              ['Average', lb.stats.average],
              ['Best', lb.stats.best],
              ['Best streak', lb.stats.bestStreak],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="rounded-xl bg-white/5 py-2">
              <div className="text-xl font-extrabold">{v}</div>
              <div className="text-[11px] text-white/50">{k}</div>
            </div>
          ))}
        </div>
      )}
      <div className="flex gap-1 self-center rounded-full bg-white/5 p-1 text-xs font-semibold">
        {(['today', 'all'] as const).map((v) => (
          <button key={v} onClick={() => setView(v)} className={`rounded-full px-3 py-1 cursor-pointer ${view === v ? 'bg-white/15 text-white' : 'text-white/50'}`}>
            {v === 'today' ? 'Today' : 'All-time points'}
          </button>
        ))}
      </div>
      {!rows.length ? (
        <p className="text-center text-white/60 py-6">{view === 'today' ? 'Nobody has finished today’s puzzle yet. Be the first.' : 'No finished games yet.'}</p>
      ) : (
        <ol className="flex flex-col gap-1.5">
          {rows.map((r) => (
            <li key={r.place} className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm ${r.place <= 3 ? 'bg-violet-500/15' : 'bg-white/5'}`}>
              <span className="w-6 font-bold text-violet-300">{['🥇', '🥈', '🥉'][r.place - 1] ?? r.place}</span>
              <span className="font-semibold truncate">u/{r.username}</span>
              {view === 'today' && <span className="ml-auto text-white/50 text-xs">{formatTime(r.timeMs)}</span>}
              <span className={`w-14 text-right font-bold ${view === 'all' ? 'ml-auto' : ''}`}>{r.score}</span>
            </li>
          ))}
        </ol>
      )}
      {view === 'today' && lb.me && lb.me.place > lb.rows.length && (
        <p className="text-center text-sm text-violet-200">
          You: #{lb.me.place} of {lb.players} · {lb.me.score} pts
        </p>
      )}
      <p className="text-center text-xs text-white/40">{view === 'today' ? 'Ranked by points, then by time.' : 'Points from daily puzzles. Practice doesn’t count.'}</p>
    </div>
  );
};

/** Earlier days to practise on. They never count for leaderboards, streaks or stats. */
const Practice = ({ onPlay }: { onPlay: (n: number) => void }) => {
  const [a, setA] = useState<ArchiveResponse | null>(null);
  useEffect(() => {
    getArchive().then(setA).catch(() => setA(null));
  }, []);
  if (!a || a.days.length === 0) return null;
  return (
    <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
      <p className="text-xs uppercase tracking-wider text-white/50 font-bold">Practice: earlier puzzles</p>
      <ol className="mt-2 flex flex-col gap-1">
        {a.days.map((d) => (
          <li key={d.n}>
            <button onClick={() => onPlay(d.n)} className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-white/5 cursor-pointer">
              <span className="text-violet-300 font-semibold w-9 shrink-0">#{d.number}</span>
              <span className="truncate">{d.question}</span>
              <span className="ml-auto shrink-0 text-xs text-white/50">{d.played ? (d.played.over ? `${d.played.grid} ${d.played.score}` : 'continue') : 'play'}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
};

const Ideas = ({ needLogin }: { needLogin: () => boolean }) => {
  const [data, setData] = useState<IdeasResponse | null>(null);
  const [q, setQ] = useState('');
  const [answers, setAnswers] = useState(['', '', '', '', '']);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getIdeas().then(setData).catch(() => setData(null));
  }, []);

  const run = async (f: () => Promise<IdeasResponse>, ok?: string) => {
    if (busy || needLogin()) return;
    setBusy(true);
    try {
      setData(await f());
      if (ok) showToast(ok);
      return true;
    } catch (e) {
      showToast(errText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const onSuggest = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => sendSuggestion(q, answers), 'Suggested! Ask others to upvote it.')) {
      setQ('');
      setAnswers(['', '', '', '', '']);
    }
  };

  if (!data) return <p className="text-center text-white/50 py-8">Loading…</p>;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-violet-100">
        Suggest a question and upvote the ones you like. The top one with {data.needed}+ upvotes becomes a future puzzle.
      </p>
      <ol className="flex flex-col gap-1.5">
        {data.rows.length === 0 && <li className="text-center text-white/50 py-4 text-sm">No suggestions yet. Be the first.</li>}
        {data.rows.map((r) => (
          <li key={r.id} className="flex items-center gap-3 rounded-xl bg-white/5 border border-white/10 px-3 py-2">
            <button
              disabled={r.upvoted || busy}
              onClick={() => void run(() => sendUpvote(r.id))}
              className={`flex flex-col items-center w-10 shrink-0 rounded-lg py-1 text-xs font-bold cursor-pointer ${r.upvoted ? 'bg-violet-500 text-white' : 'bg-white/10 text-violet-200 hover:bg-white/20'}`}
              aria-label={r.upvoted ? 'Upvoted' : 'Upvote'}
            >
              ▲<span>{r.upvotes}</span>
            </button>
            <div className="min-w-0">
              <p className="font-semibold leading-snug">{r.question}</p>
              <p className="text-xs text-white/50">by u/{r.by}</p>
            </div>
            {data.isMod && (
              <button className="ml-auto text-xs text-rose-300 hover:text-rose-200 cursor-pointer" onClick={() => void run(() => removeIdea(r.id), 'Removed')}>
                Remove
              </button>
            )}
          </li>
        ))}
      </ol>
      {data.canSuggest ? (
        <form onSubmit={onSuggest} className="rounded-2xl border border-violet-400/40 bg-violet-500/10 p-3 flex flex-col gap-2">
          <p className="text-xs uppercase tracking-wider text-violet-300 font-bold">Suggest a question</p>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            maxLength={MAX_QUESTION_LEN}
            placeholder="e.g. Best snack at the movies?"
            className="rounded-xl bg-white/10 border border-white/15 px-3 py-2 outline-none focus:border-violet-400 placeholder:text-white/40"
          />
          <p className="text-xs text-white/60">3 to 5 one-word answers you expect, most popular first:</p>
          <div className="grid grid-cols-2 gap-1.5">
            {answers.map((a, i) => (
              <input
                key={i}
                value={a}
                maxLength={20}
                onChange={(e) => setAnswers(answers.map((x, j) => (j === i ? e.target.value : x)))}
                placeholder={i < 3 ? `Answer ${i + 1}` : `Answer ${i + 1} (optional)`}
                className="min-w-0 rounded-lg bg-white/10 border border-white/15 px-2 py-1.5 text-sm outline-none focus:border-violet-400 placeholder:text-white/35"
              />
            ))}
          </div>
          <button disabled={busy || !q.trim()} className="rounded-xl py-2 font-bold bg-violet-500 hover:bg-violet-400 disabled:opacity-40 cursor-pointer">
            Suggest
          </button>
        </form>
      ) : (
        <p className="text-center text-xs text-white/50">You can suggest one question a day.</p>
      )}
    </div>
  );
};

// ---------- the game ----------

export const App = () => {
  const [s, setS] = useState<StateResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<Tab>('play');
  const [guess, setGuess] = useState('');
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<Flash>(null);
  const [shake, setShake] = useState(0);
  const [burst, setBurst] = useState(0);
  const [help, setHelp] = useState(false);
  const [practiceDay, setPracticeDay] = useState<number | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    getState()
      .then((st) => {
        setS(st);
        if (!readFlag(SEEN_HELP) && st.guessesUsed === 0) setHelp(true);
      })
      .catch(() => setFailed(true));
  }, []);

  const openDay = async (day: number | undefined) => {
    try {
      setS(await getState(day));
      setPracticeDay(day);
      setFlash(null);
      setGuess('');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      showToast(errText(err));
    }
  };

  const closeHelp = () => {
    writeFlag(SEEN_HELP);
    setHelp(false);
  };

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
      const r = await sendGuess(guess.trim(), practiceDay);
      setS(r);
      const { last } = r;
      const id = Date.now();
      if (last.close) {
        setFlash({ text: `So close! Check the spelling. No guess used.`, tone: 'close', id });
      } else if (last.duplicate) {
        setFlash({ text: `You already guessed ${last.label}`, tone: 'info', id });
      } else if (last.hit && last.rank !== null) {
        setFlash({ text: `${last.label} is #${last.rank + 1}! +${pointsFor(r.target, last.rank)}`, tone: 'hit', id });
        if (last.rank === 0 || (r.over && r.result && r.result.found === r.target)) setBurst(id);
      } else {
        setFlash({
          text: last.near ? `${last.label} is #${last.near.rank + 1} (${last.near.pct}%), just off the board` : `${last.label} isn’t in the top ${r.target}`,
          tone: 'miss',
          id,
        });
        setShake(id);
      }
      if (last.close) return; // keep the word so it can be corrected
      setGuess('');
      input.current?.focus();
    } catch (err) {
      showToast(errText(err));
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
      showToast(errText(err));
    } finally {
      setBusy(false);
    }
  };

  const onComment = async () => {
    try {
      await commentResult();
      showToast('Posted your result as a comment');
    } catch (err) {
      showToast(errText(err));
    }
  };

  if (failed) return <Shell><p className="text-center py-16 text-white/70">Couldn’t load today’s puzzle. Try again in a moment.</p></Shell>;
  if (!s) return <Shell><p className="text-center py-16 text-white/50">Loading…</p></Shell>;

  const left = s.budget - s.guessesUsed;
  const shareText = s.result ? `Chorus #${s.number} on r/${s.subreddit}\n${s.result.grid} ${s.result.found}/${s.target} · ${s.result.score} pts` : '';
  const flashColor = { hit: 'text-violet-200 font-semibold', miss: 'text-rose-300', close: 'text-amber-200 font-semibold', info: 'text-white/70' };

  return (
    <Shell>
      <Confetti burst={burst} />
      {help && <HowToPlay onClose={closeHelp} subreddit={s.subreddit} />}

      <header className="flex items-center gap-2">
        <Logo size={26} />
        <span className="font-extrabold text-lg tracking-tight">Chorus</span>
        <span className="text-sm text-violet-300 font-semibold">#{s.number}</span>
        <span className="ml-auto flex items-center gap-2 text-sm">
          {s.streak.cur > 0 && <span title={`Best: ${s.streak.best}`}>🔥 {s.streak.cur}</span>}
          <button className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 font-bold cursor-pointer" onClick={() => setHelp(true)} aria-label="How to play">
            ?
          </button>
        </span>
      </header>

      {s.stale && (
        <button
          className="w-full rounded-xl bg-amber-400/15 border border-amber-300/40 px-3 py-2 text-sm text-amber-100 text-left cursor-pointer"
          onClick={() => s.stale?.todayPostId && navigateTo(`https://reddit.com/r/${s.subreddit}/comments/${s.stale.todayPostId.replace(/^t3_/, '')}`)}
        >
          This post is from an earlier day. You’re playing today’s puzzle here; {s.stale.todayPostId ? 'tap to open today’s post.' : 'today’s post is coming soon.'}
        </button>
      )}

      <nav className="grid grid-cols-4 gap-1 rounded-full bg-white/5 p-1 text-sm font-semibold">
        {(
          [
            ['play', 'Today'],
            ['fast', '⚡ Fast'],
            ['ideas', 'Ideas'],
            ['board', 'Top'],
          ] as const
        ).map(([t, label]) => (
          <button
            key={t}
            className={`rounded-full py-1.5 cursor-pointer ${tab === t ? (t === 'fast' ? 'bg-amber-400 text-[#161320]' : 'bg-violet-500 text-white') : 'text-white/60'}`}
            onClick={() => setTab(t)}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === 'board' && <Leaderboard />}
      {tab === 'fast' && <FastMoney needLogin={needLogin} onWin={() => setBurst(Date.now())} />}
      {tab === 'ideas' && <Ideas needLogin={needLogin} />}
      {tab === 'play' && (
        <>
          {s.practice && (
            <div className="flex items-center gap-2 rounded-xl bg-sky-400/10 border border-sky-300/30 px-3 py-2 text-sm text-sky-100">
              <span>Practice: Chorus #{s.number}. It doesn’t count for the leaderboard or your streak.</span>
              <button onClick={() => void openDay(undefined)} className="ml-auto shrink-0 rounded-full bg-white/10 px-3 py-1 text-xs font-bold cursor-pointer">
                Today
              </button>
            </div>
          )}
          <section className="text-center">
            <h1 className="text-2xl font-extrabold leading-tight">{s.question}</h1>
            <p className="mt-1 text-xs text-violet-200">
              {sourceLine(s)}
              {s.questionBy ? ` Question by u/${s.questionBy}.` : ''}
            </p>
          </section>

          <ol className="flex flex-col gap-1.5">
            {s.slots.map((slot) => (
              <SlotRow key={slot.rank} slot={slot} target={s.target} />
            ))}
          </ol>

          {!s.over ? (
            <form onSubmit={onGuess} className="flex flex-col gap-2">
              <div key={shake} className={`flex gap-2 ${shake ? 'shake' : ''}`}>
                <input
                  ref={input}
                  value={guess}
                  onChange={(e) => setGuess(e.target.value)}
                  maxLength={40}
                  placeholder="One-word guess"
                  autoComplete="off"
                  autoCapitalize="off"
                  className="flex-1 min-w-0 rounded-xl bg-white/10 border border-white/15 px-3 py-2.5 outline-none focus:border-violet-400 placeholder:text-white/40"
                />
                <button disabled={busy || !guess.trim()} className="rounded-xl px-4 font-bold bg-violet-500 hover:bg-violet-400 disabled:opacity-40 cursor-pointer">
                  Guess
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-white/60 min-h-5">
                <span className="shrink-0" aria-label={`${left} guesses left`}>
                  {Array.from({ length: s.budget }, (_, i) => (
                    <span key={i} className={`inline-block w-2 h-2 rounded-full mr-1 transition-colors ${i < left ? 'bg-violet-400' : 'bg-white/15'}`} />
                  ))}
                  {left} left
                </span>
                {flash && (
                  <span key={flash.id} className={`pop text-right ${flashColor[flash.tone]}`}>
                    {flash.text}
                  </span>
                )}
              </div>
              {s.misses.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {s.misses.map((m) => (
                    <span key={m} className="rounded-full bg-rose-400/10 border border-rose-300/30 px-2 py-0.5 text-xs text-rose-200 line-through">
                      {m}
                    </span>
                  ))}
                </div>
              )}
            </form>
          ) : (
            s.result && (
              <section className="pop rounded-2xl bg-white/5 border border-white/10 p-4 text-center">
                <div className="text-3xl tracking-widest">{s.result.grid}</div>
                <div className="mt-1 text-4xl font-extrabold">{s.result.score} pts</div>
                <div className="text-sm text-violet-200">
                  {s.result.found}/{s.target} found · {formatTime(s.result.timeMs)}
                  {s.practice ? ' · practice' : ` · #${s.result.place} of ${s.result.players} today`}
                </div>
                <div className={`mt-3 flex justify-center gap-2 ${s.practice ? 'hidden' : ''}`}>
                  <button className="rounded-full px-4 py-1.5 text-sm font-bold bg-violet-500 hover:bg-violet-400 cursor-pointer" onClick={onComment}>
                    Comment my result
                  </button>
                  <button
                    className="rounded-full px-4 py-1.5 text-sm font-bold bg-white/10 hover:bg-white/20 cursor-pointer"
                    onClick={() => void showShareSheet({ title: `Chorus #${s.number}`, text: shareText })}
                  >
                    Share
                  </button>
                </div>
              </section>
            )
          )}

          {!s.practice && <section className={`rounded-2xl border p-4 ${s.over && !s.vote.mine ? 'border-violet-300 bg-violet-500/20 pop' : 'border-violet-400/40 bg-violet-500/10'}`}>
            <p className="text-xs uppercase tracking-wider text-violet-300 font-bold">Write tomorrow’s puzzle</p>
            <p className="mt-1 font-bold">{s.vote.question}</p>
            {s.vote.by && <p className="text-xs text-white/50">Suggested by u/{s.vote.by}</p>}
            {s.vote.mine ? (
              <p className="mt-2 text-sm text-violet-100">
                You answered <b>{s.vote.mine}</b>. {s.vote.voters} {s.vote.voters === 1 ? 'person has' : 'people have'} answered so far. Tomorrow, everyone guesses
                the top 5.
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
          </section>}

          {s.over && !s.practice && (
            <button onClick={() => setTab('fast')} className="pop rounded-2xl border border-amber-300/40 bg-amber-400/10 px-4 py-3 text-left cursor-pointer hover:bg-amber-400/15">
              <span className="block font-extrabold text-amber-100">⚡ Fast Money</span>
              <span className="block text-sm text-white/70">5 questions, 30 seconds, then face another player’s answers.</span>
            </button>
          )}

          {(s.over || s.practice) && <Practice key={s.number} onPlay={(d) => void openDay(d)} />}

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

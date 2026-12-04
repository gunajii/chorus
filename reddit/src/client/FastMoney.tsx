import { showToast } from '@devvit/web/client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { FastAnswer, FastState } from '../shared/api';
import { FAST_TARGET } from '../shared/chorus';
import { finishFast, getFast, getFastTop, startFast } from './api';

const errText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');

/** Family Feud's bonus round: five survey questions, 25 seconds, then you face another player's answers. */
export const FastMoney = ({ needLogin, onWin }: { needLogin: () => boolean; onWin: () => void }) => {
  const [st, setSt] = useState<FastState | null>(null);
  const [answers, setAnswers] = useState<string[]>([]);
  const [i, setI] = useState(0);
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [top, setTop] = useState<{ username: string; total: number }[]>([]);
  const offset = useRef(0); // server time − phone time
  const done = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const answersRef = useRef<string[]>([]);
  useEffect(() => {
    answersRef.current = answers; // the clock's auto-finish reads the latest answers
  }, [answers]);

  const load = (s: FastState) => {
    offset.current = s.now - Date.now();
    setSt(s);
    if (s.status === 'done') getFastTop().then((r) => setTop(r.rows)).catch(() => setTop([]));
  };

  useEffect(() => {
    getFast().then(load).catch(() => setSt(null));
  }, []);

  const finish = async () => {
    if (done.current) return;
    done.current = true;
    setBusy(true);
    try {
      const r = await finishFast(answersRef.current);
      load(r);
      if (r.result?.outcome === 'win' || r.result?.together) onWin();
    } catch (e) {
      showToast(errText(e));
      done.current = false;
    } finally {
      setBusy(false);
    }
  };

  // the clock
  useEffect(() => {
    if (st?.status !== 'playing' || !st.endsAt) return;
    const tick = () => {
      const ms = st.endsAt! - (Date.now() + offset.current);
      setLeft(Math.max(0, ms));
      if (ms <= 0) void finish();
    };
    tick();
    const t = setInterval(tick, 100);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st?.status, st?.endsAt]);

  useEffect(() => {
    if (st?.status === 'playing') input.current?.focus();
  }, [st?.status, i]);

  const begin = async () => {
    if (busy || needLogin()) return;
    setBusy(true);
    try {
      const r = await startFast();
      setAnswers(Array.from({ length: r.count }, () => ''));
      setI(0);
      done.current = false;
      load(r);
    } catch (e) {
      showToast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const next = (e?: FormEvent) => {
    e?.preventDefault();
    if (!st?.questions) return;
    if (i + 1 >= st.questions.length) void finish();
    else setI(i + 1);
  };

  if (!st) return <p className="text-center text-white/50 py-8">Loading…</p>;

  if (st.status === 'ready')
    return (
      <section className="pop rounded-2xl border border-amber-300/40 bg-gradient-to-b from-amber-400/15 to-transparent p-5 text-center">
        <p className="text-xs uppercase tracking-[0.2em] text-amber-200 font-bold">Family Feud’s bonus round</p>
        <h2 className="mt-1 text-3xl font-extrabold">Fast Money</h2>
        <ul className="mt-3 text-sm text-white/80 flex flex-col gap-1.5 text-left">
          <li>⚡ {st.count} questions, {st.seconds} seconds. Say the first thing that comes to mind.</li>
          <li>🎯 Each answer scores as many points as people in the survey who said the same.</li>
          <li>⚔️ Then you face another player’s answers. Together, aim for {FAST_TARGET}.</li>
        </ul>
        <button onClick={() => void begin()} disabled={busy} className="mt-4 w-full rounded-full py-2.5 text-lg font-extrabold bg-amber-400 text-[#161320] hover:bg-amber-300 disabled:opacity-50 cursor-pointer">
          Start the clock
        </button>
        <p className="mt-2 text-xs text-white/50">{st.players} played today · one run a day</p>
      </section>
    );

  if (st.status === 'playing' && st.questions) {
    const secs = Math.ceil(left / 1000);
    return (
      <section className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <div className="flex-1 h-2 rounded-full bg-white/10 overflow-hidden">
            <div className={`h-full transition-[width] duration-100 ${secs <= 5 ? 'bg-rose-400' : 'bg-amber-400'}`} style={{ width: `${(left / (st.seconds * 1000)) * 100}%` }} />
          </div>
          <span className={`w-10 text-right font-mono text-xl font-bold ${secs <= 5 ? 'text-rose-300' : 'text-amber-200'}`}>{secs}</span>
        </div>
        <p className="text-xs text-white/50">
          Question {i + 1} of {st.questions.length}
        </p>
        <h2 key={i} className="pop text-2xl font-extrabold leading-tight min-h-16">
          {st.questions[i]}
        </h2>
        <form onSubmit={next} className="flex gap-2">
          <input
            ref={input}
            value={answers[i] ?? ''}
            onChange={(e) => setAnswers(answers.map((a, j) => (j === i ? e.target.value : a)))}
            maxLength={40}
            autoComplete="off"
            autoCapitalize="off"
            placeholder="First thing you think of"
            className="flex-1 min-w-0 rounded-xl bg-white/10 border border-amber-300/40 px-3 py-2.5 outline-none focus:border-amber-300 placeholder:text-white/40"
          />
          <button className="rounded-xl px-4 font-bold bg-amber-400 text-[#161320] cursor-pointer">{answers[i]?.trim() ? 'Next' : 'Pass'}</button>
        </form>
        <div className="flex gap-1.5">
          {st.questions.map((_, j) => (
            <span key={j} className={`h-1.5 flex-1 rounded-full ${j < i ? 'bg-amber-400' : j === i ? 'bg-amber-200' : 'bg-white/15'}`} />
          ))}
        </div>
      </section>
    );
  }

  const r = st.result;
  if (!r) return <p className="text-center text-white/50 py-8">Scoring…</p>;
  const banner =
    r.outcome === 'win'
      ? `You beat u/${r.opponent!.username}!`
      : r.outcome === 'loss'
        ? `u/${r.opponent!.username} wins this one`
        : r.outcome === 'tie'
          ? `A tie with u/${r.opponent!.username}`
          : 'You’re first today. The next player will face your answers.';
  return (
    <section className="flex flex-col gap-3">
      <div className="pop rounded-2xl border border-amber-300/40 bg-amber-400/10 p-4 text-center">
        <p className="text-sm font-bold text-amber-100">{banner}</p>
        <p className="mt-1 text-4xl font-extrabold">
          {r.total}
          {r.opponent && <span className="text-white/40 text-2xl"> vs {r.opponent.total}</span>}
        </p>
        {r.together && <p className="mt-1 text-sm font-bold text-amber-200">🎉 Together you made {FAST_TARGET}+. That’s Fast Money!</p>}
        {r.late && <p className="mt-1 text-xs text-rose-300">Time ran out before your answers arrived, so they didn’t count.</p>}
        <p className="mt-1 text-xs text-white/60">
          Record {r.record.w}W · {r.record.l}L{r.record.t ? ` · ${r.record.t}T` : ''} · {r.players} played today
        </p>
      </div>
      <ol className="flex flex-col gap-1.5">
        {r.answers.map((a, j) => (
          <FastRow key={j} mine={a} theirs={r.opponent?.answers[j] ?? null} />
        ))}
      </ol>
      {top.length > 0 && (
        <div className="rounded-xl bg-white/5 p-3">
          <p className="text-xs uppercase tracking-wider text-white/50 font-bold mb-1">Today’s top Fast Money</p>
          {top.map((t, j) => (
            <p key={j} className="flex text-sm">
              <span className="w-6 text-amber-200 font-bold">{j + 1}</span>
              <span className="truncate">u/{t.username}</span>
              <span className="ml-auto font-bold">{t.total}</span>
            </p>
          ))}
        </div>
      )}
      <p className="text-center text-xs text-white/40">Points = people (of about 100) in the ProtoQA survey who gave that answer.</p>
    </section>
  );
};

const FastRow = ({ mine, theirs }: { mine: FastAnswer; theirs: FastAnswer | null }) => (
  <li className="rounded-xl border border-white/10 bg-white/5 px-3 py-2">
    <p className="text-xs text-white/60 leading-snug">{mine.question}</p>
    <div className="mt-1 grid grid-cols-2 gap-2 text-sm">
      <span className="flex justify-between gap-2">
        <span className={`truncate font-semibold ${mine.answer ? '' : 'text-white/40'}`}>{mine.answer || '(pass)'}</span>
        <b className={mine.points ? 'text-amber-200' : 'text-white/40'}>{mine.points}</b>
      </span>
      {theirs ? (
        <span className="flex justify-between gap-2 text-white/70">
          <span className="truncate">{theirs.answer || '(pass)'}</span>
          <b>{theirs.points}</b>
        </span>
      ) : (
        <span />
      )}
    </div>
    <p className="mt-0.5 text-[11px] text-white/40">
      Top answer: {mine.top} ({mine.topPoints})
    </p>
  </li>
);

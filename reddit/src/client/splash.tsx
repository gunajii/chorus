import './index.css';

import { requestExpandedMode } from '@devvit/web/client';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { StateResponse } from '../shared/api';
import { pointsFor } from '../shared/chorus';
import { getState } from './api';
import { Logo } from './Logo';

// The card in the feed: today's question over a hidden five-slot board, like a game show before the reveal.
// Kept light; the game itself loads in expanded mode.
export const Splash = () => {
  const [s, setS] = useState<StateResponse | null>(null);
  useEffect(() => {
    getState().then(setS).catch(() => setS(null));
  }, []);
  const slots = s?.slots ?? Array.from({ length: 5 }, (_, rank) => ({ rank, revealed: false, found: false }));
  const target = s?.target ?? 5;

  return (
    <div className="min-h-screen bg-[#161320] text-white flex items-center justify-center px-4 py-3">
      <div className="w-full max-w-lg flex gap-4 items-center">
        <div className="flex-1 min-w-0 flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <Logo size={22} />
            <span className="font-extrabold tracking-tight">Chorus</span>
            {s && <span className="text-xs text-violet-300 font-semibold">#{s.number}</span>}
            {s && s.streak.cur > 0 && <span className="ml-auto text-xs">🔥 {s.streak.cur}</span>}
          </div>
          <h1 className="text-lg min-[420px]:text-xl sm:text-2xl font-extrabold leading-tight">{s ? s.question : 'Loading today’s question…'}</h1>
          <p className="text-xs text-violet-200">
            {s ? (s.source === 'player' ? `What did r/${s.subreddit} say? Find the top ${target}.` : `Real people answered. Find their top ${target}.`) : 'Find the crowd’s top 5.'}
          </p>
          <div className="flex items-center gap-2">
            <button
              className="h-10 px-5 whitespace-nowrap rounded-full bg-violet-500 hover:bg-violet-400 font-bold text-white cursor-pointer transition-colors"
              onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}
            >
              {s?.over ? 'See results' : s && s.guessesUsed > 0 ? 'Keep playing' : 'Play'}
            </button>
            <span className="hidden min-[420px]:inline text-[11px] text-white/50 leading-tight">
              {s ? `${s.players} played` : ''}
              {s?.result ? ` · you: ${s.result.score}` : ''}
              <br />+ ⚡ Fast Money
            </span>
          </div>
        </div>
        <ol className="w-32 min-[420px]:w-36 sm:w-44 shrink-0 flex flex-col gap-1" aria-label="The hidden answer board">
          {slots.map((slot) => (
            <li
              key={slot.rank}
              className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs ${slot.found ? 'border-violet-400 bg-violet-500/25' : 'border-white/10 bg-white/[0.04]'}`}
            >
              <span className="font-bold text-violet-300">{slot.rank + 1}</span>
              <span className="truncate font-semibold">{slot.found ? slot.label : slot.revealed ? <span className="text-white/40">{slot.label}</span> : <span className="text-white/25 tracking-[0.3em]">•••</span>}</span>
              <span className="ml-auto text-white/40">{pointsFor(target, slot.rank)}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);

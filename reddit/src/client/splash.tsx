import './index.css';

import { requestExpandedMode } from '@devvit/web/client';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { StateResponse } from '../shared/api';
import { getState } from './api';
import { Logo } from './Logo';

// The card in the feed: today's question and one button. Kept light; the game itself loads in expanded mode.
export const Splash = () => {
  const [s, setS] = useState<StateResponse | null>(null);
  useEffect(() => {
    getState().then(setS).catch(() => setS(null));
  }, []);

  return (
    <div className="flex flex-col items-center justify-center min-h-screen gap-4 px-5 text-center bg-[#161320] text-white">
      <div className="flex items-center gap-2">
        <Logo size={30} />
        <span className="text-xl font-extrabold tracking-tight">Chorus</span>
        {s && <span className="text-sm text-violet-300 font-semibold">#{s.number}</span>}
      </div>
      <h1 className="text-2xl font-extrabold leading-tight max-w-md">{s ? s.question : 'Loading today’s question…'}</h1>
      <p className="text-sm text-violet-200 max-w-sm">
        {s
          ? s.isSeedOnly
            ? `Guess the crowd’s top ${s.target} answers. From tomorrow, the answers come from r/${s.subreddit}.`
            : `Guess the top ${s.target} answers r/${s.subreddit} gave yesterday.`
          : 'Guess the crowd’s top 5 answers.'}
      </p>
      <button
        className="mt-1 h-11 px-7 rounded-full bg-violet-500 hover:bg-violet-400 font-bold text-white cursor-pointer transition-colors"
        onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}
      >
        {s?.over ? 'See results' : s && s.guessesUsed > 0 ? 'Keep playing' : 'Play'}
      </button>
      {s && (
        <p className="text-xs text-violet-300">
          {s.players === 1 ? '1 player today' : `${s.players} players today`}
          {s.streak.cur > 0 ? ` · 🔥 ${s.streak.cur}-day streak` : ''}
          {s.result ? ` · you scored ${s.result.score}` : ''}
        </p>
      )}
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);

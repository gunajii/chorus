# Chorus for Reddit

Chorus is a daily crowd-guessing game: one question a day, find the 5 answers most people gave. This folder is the
Reddit version, built on Devvit Web. The twist: **the subreddit writes tomorrow's puzzle.** Every day players
answer tomorrow's question in one word, and the next day everyone guesses the top 5 answers that the subreddit gave.

The web version of Chorus (Next.js + Supabase, the rest of this repository) came first. The Reddit version keeps its
100 questions, matching rules and scoring, and adds what only Reddit can do.

## How it plays
- **Today:** guess the top 5 answers to today's question. 7 guesses. The crowd's #1 is worth 100 points, #5 is worth 20.
- **Write tomorrow's puzzle:** answer tomorrow's question in one word. Tomorrow's answer key is built from those answers.
- **Day one works too:** each question starts with a small seed crowd (the web game's weights). The more people in
  the subreddit answer, the more the key is theirs: with 10 answers the subreddit and the seed count half each,
  with 40 the subreddit counts 80 %.
- **Fair and hard to game:** the answer key is frozen when the day starts, so it is the same for everyone. Answers are
  checked on the server and never sent to the browser before they are revealed. An answer the seed doesn't know needs
  3 different people to enter the top 5, and answers shown to the subreddit are filtered.
- **Close counts:** a guess within two letters of an answer (or the start of one) is called "so close" and doesn't
  use a guess. The answer itself is never shown.
- **Players pick the questions:** anyone can suggest a question with 3–5 example answers (one a day) and upvote
  others. The top suggestion with 3+ upvotes becomes the next open puzzle, credited to its author. Moderators can
  remove suggestions.
- **Reddit-native:** a new post every day at 00:00 UTC, a daily leaderboard of usernames, streaks, and
  "Comment my result" posts your emoji grid as a comment from your account.

## Run it
Needs Node 22+ and a Reddit account.
```bash
cd reddit
npm install
npx devvit login        # once: opens a browser to connect your Reddit account
npm run dev             # playtest: builds, uploads and installs the app on a test subreddit
```
Moderators can post the day's puzzle from the subreddit menu ("Post today's Chorus"); the scheduler does it daily.

## Code
| Path | What |
|---|---|
| `src/shared/chorus.ts` | Game rules as pure functions: answer matching, the blended answer key, scoring, streaks |
| `src/shared/prompts.ts` | The 100 questions from the web game |
| `src/server/core/game.ts` | Redis storage and the game flow (per subreddit) |
| `src/server/routes/` | `/api` for the post, plus the menu, install trigger and daily scheduler |
| `src/client/` | `splash.tsx` (the card in the feed) and `game.tsx` (the game) |
| `test/` | `npm test`: the rules (`chorus.test.ts`) and the whole daily loop against the real server code with Redis and Reddit faked in memory (`flow.test.ts`) |

# Chorus: Devpost submission draft

Fill the **[brackets]** with real numbers from the test subreddit before submitting. Every other claim here is
checked against the code and tests in this folder.

**Name:** Chorus
**Tagline:** Guess what everyone said, then answer tomorrow's question and help write the next puzzle.
**Category:** Best Ported Daily Game (Chorus was a web game before the hackathon), and Best Daily Game.

## Inspiration
Chorus started as my daily web game: one question a day, find the five answers most people gave. The web version
had a weak spot. Its answer key was my estimate of what a crowd would say, not what people actually said. Reddit is
the one place where the crowd is right there, so I rebuilt Chorus around real answers: from a published survey, and
from the subreddit itself.

## What it does
- **A daily puzzle:** a new post appears every day. Real people answered the question; find their five most popular
  answers in seven guesses. The #1 answer is worth 100 points, #5 is worth 20.
- **Real answers from day one:** every question comes with about 100 people's answers from a published survey
  (ProtoQA), so one person can play a full game in a brand-new subreddit.
- **The subreddit writes tomorrow's puzzle:** after playing, you answer tomorrow's question in one word. Your answer
  is added to the survey's count, so the percentages are shares of real people, and the more of the subreddit
  answers, the more the board becomes its own.
- **Players choose the questions:** anyone can suggest a question with 3–5 example answers and upvote others'. The top
  suggestion with 3+ upvotes becomes the next open puzzle, credited "Suggested by u/name". Moderators can remove
  suggestions.
- **⚡ Fast Money:** Family Feud's bonus round. Five questions, 30 seconds; each answer scores as many points as survey
  respondents who said the same. Then you face another player's run, side by side, and keep a win/loss record.
- **Practice and stats:** replay earlier puzzles (never counted), personal stats and an all-time leaderboard.
- **Yesterday's results:** each new daily post gets a pinned comment with yesterday's board and top scorers.
- **Kind feedback:** a guess that is nearly right is called "So close!" and doesn't use a guess; a sensible answer that
  just missed says where it ranked ("Pineapple is #6, just off the board").
- **Reddit-native:** a daily leaderboard of usernames, streaks, an emoji grid to share, and "Comment my result" to post
  it in the thread.

## How I built it
- **Devvit Web:** React 19 + Tailwind for the post, Hono for the server, Redis for all state, the scheduler for the
  daily post, a moderator menu, and the install trigger.
- **The rules are pure functions** (`src/shared/chorus.ts`): answer matching (aliases, plurals, one typo), the
  combined answer count, scoring, streaks. The server only stores and serves.
- **Fair by design:** the day's answer key is frozen when the day starts. Answers are checked on the server and never
  sent to the browser before they are revealed. An answer the survey doesn't have needs 3 people **and** 5 % of the
  subreddit's answers to enter the board, so a few friends can't plant an answer they know.
- **The survey data:** a build script (`tools/build-survey.py`) turns ProtoQA's crowdsourced questions into puzzles. I
  kept 36 of 51 questions, dropped those with offensive or sensitive answer groups, labelled each answer group, and left
  every count unchanged. 27 are hard enough for a daily puzzle (7+ answer groups, no answer above 45 %); the 9 easier
  ones go to Fast Money. All of the researchers' wordings in a group count as matches, so typing "watchman" finds
  "Security guard".
- **Tests:** 24 automated tests, including the whole daily loop (posting, guessing, answering, leaderboard,
  suggestions, moderator removal, day two built from the subreddit's answers) run against the real server code with
  Redis and Reddit faked in memory.

## What's new since the hackathon started (required for a ported game)
Before: a Next.js + Supabase web game with 100 questions whose answer keys were my estimates.
During the hackathon I built:
- the Devvit Web app (daily posts, leaderboard, streaks, moderator tools, comments);
- the subreddit's answers counted into tomorrow's puzzle;
- real survey data replacing my estimates;
- player-suggested questions with upvotes, and a moderator question queue;
- Fast Money duels, practice mode, stats and an all-time leaderboard, the pinned results comment;
- "So close!" and "just off the board" feedback, animations, how-to-play;
- protections against planted answers.

## Challenges I ran into
- **Honest numbers.** Partway through I realised my starting answers were estimates presented as a crowd. I replaced
  them with a published survey (CC BY 4.0) and changed the scoring so every percentage is a real share of real people.
- **Planted answers.** If the subreddit writes tomorrow's puzzle, three friends could all answer "Banana". The 5 % rule
  and the survey's 100 answers make that fail in any real community.
- **Typing is unforgiving.** One letter off felt unfair, so near misses cost nothing, and a guess just outside the
  top five says where it ranked.
- **Messy survey data.** Some groups had odd names ("vigilant" for night jobs) or answers unsuitable for a family game.
  I curated by hand and documented every change.

## Accomplishments that I'm proud of
- One person can play a real game on day one, and a busy subreddit gradually takes the puzzle over.
- Every percentage on the board is a count of real people.
- [Playtest: N people in r/[subreddit] over N days; what they said.]

## What I learned
- The community mechanic needs a cold-start plan: real data first, community second.
- Fairness rules (frozen keys, server-side checks, the 5 % rule) matter as much as the fun.

## What's next
- More survey questions, and questions written by the community.
- An archive of past puzzles, and weekly leaderboards.

## Credits
Survey data: ProtoQA, Boratko et al. (EMNLP 2020), https://github.com/iesl/protoqa-data, CC BY 4.0. Questions lightly
reworded, answer groups labelled, counts unchanged.

**Built with:** devvit, react, typescript, tailwindcss, hono, redis, vite

import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context } from '@devvit/web/server';
import { advanceDay, ensureTodayPost, queueQuestion } from '../core/game';
import { reddit } from '@devvit/web/server';

export const menu = new Hono();

menu.post('/post-create', async (c) => {
  try {
    const { id, created } = await ensureTodayPost();
    return c.json<UiResponse>({
      showToast: created ? 'Today’s Chorus is posted' : 'Today’s Chorus is already up',
      navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${id}`,
    });
  } catch (error) {
    console.error(`Error creating post: ${error}`);
    return c.json<UiResponse>({ showToast: 'Failed to create the post' }, 400);
  }
});

menu.post('/next-day', async (c) => {
  try {
    const number = await advanceDay();
    return c.json<UiResponse>({ showToast: `Chorus #${number} is live. Reopen the post to play it.` });
  } catch (error) {
    console.error(`next-day: ${error}`);
    return c.json<UiResponse>({ showToast: 'Could not start the next day' }, 400);
  }
});

/** Moderators: schedule a question of their own for the next open day. */
menu.post('/queue-question', async (c) =>
  c.json<UiResponse>({
    showForm: {
      name: 'queueQuestion',
      form: {
        title: 'Schedule a Chorus question',
        description: 'It becomes the next open puzzle. The subreddit answers it the day before; your examples count as one answer each.',
        acceptLabel: 'Schedule',
        fields: [
          { type: 'string', name: 'question', label: 'Question (ends with ?)', required: true },
          { type: 'string', name: 'a1', label: 'Example answer 1 (most likely)', required: true },
          { type: 'string', name: 'a2', label: 'Example answer 2', required: true },
          { type: 'string', name: 'a3', label: 'Example answer 3', required: true },
          { type: 'string', name: 'a4', label: 'Example answer 4 (optional)' },
          { type: 'string', name: 'a5', label: 'Example answer 5 (optional)' },
        ],
      },
    },
  })
);

type QueueValues = { question?: string; a1?: string; a2?: string; a3?: string; a4?: string; a5?: string };
export const forms = new Hono();
forms.post('/queue-question', async (c) => {
  const v = await c.req.json<QueueValues>().catch((): QueueValues => ({}));
  const username = (await reddit.getCurrentUsername()) ?? null;
  const problem = await queueQuestion(username, String(v.question ?? ''), [v.a1, v.a2, v.a3, v.a4, v.a5].map((a) => String(a ?? '')));
  return c.json<UiResponse>({ showToast: problem ?? 'Scheduled for the next open day' });
});

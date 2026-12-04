import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context } from '@devvit/web/server';
import { advanceDay, ensureTodayPost } from '../core/game';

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

import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context } from '@devvit/web/server';
import { ensureTodayPost } from '../core/game';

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

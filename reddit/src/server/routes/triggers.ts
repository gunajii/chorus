import { Hono } from 'hono';
import type { TriggerResponse } from '@devvit/web/shared';
import { ensureTodayPost, startDay } from '../core/game';

export const triggers = new Hono();

triggers.post('/on-app-install', async (c) => {
  try {
    await startDay();
    const { id } = await ensureTodayPost();
    return c.json<TriggerResponse>({ status: 'success', message: `Chorus installed; today's post ${id}` });
  } catch (error) {
    console.error(`install: ${error}`);
    return c.json<TriggerResponse>({ status: 'error', message: 'Failed to create the first post' }, 400);
  }
});

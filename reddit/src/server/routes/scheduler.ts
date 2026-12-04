import { Hono } from 'hono';
import { ensureTodayPost } from '../core/game';

export const scheduler = new Hono();

/** Runs a minute after 00:00 UTC every day: posts the new puzzle (once). */
scheduler.post('/daily-post', async (c) => {
  try {
    const { id, created } = await ensureTodayPost();
    console.log(`daily post ${id} (${created ? 'created' : 'already there'})`);
    return c.json({ status: 'success' });
  } catch (error) {
    console.error(`daily-post: ${error}`);
    return c.json({ status: 'error' }, 500);
  }
});

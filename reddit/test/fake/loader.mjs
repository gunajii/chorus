// Send '@devvit/web/server' to the in-memory fake.
import { register } from 'node:module';
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if (spec === '@devvit/web/server') return next(new URL('./devvit-server.ts', ${JSON.stringify(import.meta.url)}).href, ctx);
  return next(spec, ctx);
}`));

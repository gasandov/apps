import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { createChefRoutes } from './chef/chat';
import { createCookRoutes } from './chef/cook';
import { createMenuRoutes } from './chef/menu';
import { createRecipeChatRoutes } from './chef/recipe-chat';
import { createUsageRoutes } from './chef/usage';
import { createGoogleRoutes } from './google/routes';
import { createImportAudioRoutes } from './import/audio';
import { createImportImageRoutes } from './import/image';
import { createImportLinkRoutes } from './import/link';
import { createImportTextRoutes } from './import/text';
import { createImportVideoRoutes } from './import/video';
import { createPhotoRoutes } from './photos/routes';
import { createSyncRoutes } from './sync/routes';

/** The whole API. Tests may give it sync routes that don't ask Cloudflare for anything. */
export function createApp(syncRoutes = createSyncRoutes()) {
  const app = new Hono();

  // Health check: lets the owner and the deploy check that the Worker is alive.
  app.get('/health', (c) => c.json({ status: 'ok', service: 'recipes-api' }));

  // The web app runs on another origin, so the browser needs CORS. Phones don't use it.
  // Our own headers must be allowed, and X-Remaining exposed so the page can read it.
  app.use(
    '*',
    cors({
      origin: ['https://recipes.apps-recipes-api.workers.dev', 'http://localhost:8081'],
      allowHeaders: ['Content-Type', 'Authorization', 'X-Device-Id', 'X-Turnstile-Token'],
      exposeHeaders: ['X-Remaining'],
    }),
  );

  app.route('/chef', createChefRoutes());
  app.route('/chef', createUsageRoutes());
  app.route('/chef', createMenuRoutes());
  app.route('/chef', createCookRoutes());
  app.route('/chef', createRecipeChatRoutes());
  app.route('/import', createImportTextRoutes());
  app.route('/import', createImportImageRoutes());
  app.route('/import', createImportVideoRoutes());
  app.route('/import', createImportAudioRoutes());
  app.route('/import', createImportLinkRoutes());
  app.route('/sync', syncRoutes);
  app.route('/auth', createGoogleRoutes());
  app.route('/photos', createPhotoRoutes());

  return app;
}

export const app = createApp();

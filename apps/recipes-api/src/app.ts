import { Hono } from 'hono';
import { createChefRoutes } from './chef/chat';
import { createMenuRoutes } from './chef/menu';

export const app = new Hono();

// Health check: lets the owner and the deploy check that the Worker is alive.
app.get('/health', (c) => c.json({ status: 'ok', service: 'recipes-api' }));

app.route('/chef', createChefRoutes());
app.route('/chef', createMenuRoutes());

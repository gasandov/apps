import { Hono } from 'hono';

export const app = new Hono();

// Health check: lets the owner and the deploy check that the Worker is alive.
app.get('/health', (c) => c.json({ status: 'ok', service: 'recipes-api' }));

/** Starts a headless Chrome and drives it through its debugging protocol, with nothing to install. */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const CHROME =
  process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/** `profile` is an empty folder for this Chrome only. */
export async function startChrome(profile) {
  const child = spawn(
    CHROME,
    [
      '--headless=new',
      `--user-data-dir=${profile}`,
      '--remote-debugging-port=0',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      // Nothing may reach the live site or its API.
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  const portFile = join(profile, 'DevToolsActivePort');
  for (let tries = 0; !existsSync(portFile) || !readFileSync(portFile, 'utf8').includes('\n');) {
    if (++tries > 150) {
      child.kill();
      throw new Error('Chrome did not start');
    }
    await wait(100);
  }
  const [port, path] = readFileSync(portFile, 'utf8').split('\n');
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await once(socket, 'open');

  const answers = new Map();
  let lastId = 0;
  socket.addEventListener('message', ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    if (id !== undefined) {
      const { resolve, reject } = answers.get(id);
      answers.delete(id);
      if (error === undefined) resolve(result);
      else reject(new Error(error.message));
    }
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++lastId;
      answers.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });

  return {
    /** A new tab. `send` gives it orders, and `run` evaluates an expression in its page. */
    async openTab() {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      const sendToTab = (method, params) => send(method, params, sessionId);
      return {
        send: sendToTab,
        async run(expression) {
          const { result, exceptionDetails } = await sendToTab('Runtime.evaluate', {
            expression,
            awaitPromise: true,
            returnByValue: true,
          });
          if (exceptionDetails !== undefined) {
            throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
          }
          return result.value;
        },
        close: () => send('Target.closeTarget', { targetId }),
      };
    },
    async close() {
      const ended = once(child, 'exit');
      await send('Browser.close').catch(() => child.kill());
      await ended;
    },
  };
}

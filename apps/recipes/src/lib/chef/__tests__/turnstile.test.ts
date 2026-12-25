import { createTurnstileLine, type TokenRequest } from '../turnstile';

type Line = ReturnType<typeof createTurnstileLine>;

/** A host that notes the check it runs now, as the real one does in its state. */
function mountHost(line: Line) {
  const host: { request?: TokenRequest } = {};
  const close = line.registerHost((request) => {
    host.request = request;
  });
  return {
    close,
    current: () => host.request,
    /** The check it runs now; the test fails if there is none. */
    request(): TokenRequest {
      if (!host.request) throw new Error('This host runs no check');
      return host.request;
    },
  };
}

describe('createTurnstileLine', () => {
  it('rejects when no host is mounted', async () => {
    await expect(createTurnstileLine().getToken()).rejects.toThrow('No Turnstile host');
  });

  it('gives the check to the last host mounted, and to the previous one when it closes', async () => {
    const line = createTurnstileLine();
    const root = mountHost(line);
    const dialog = mountHost(line);

    const first = line.getToken();
    expect(root.current()).toBeUndefined();
    dialog.request().resolve('one');
    await expect(first).resolves.toBe('one');
    expect(dialog.current()).toBeUndefined();

    dialog.close();
    const second = line.getToken();
    root.request().resolve('two');
    await expect(second).resolves.toBe('two');
  });

  it('rejects at once the checks of a dialog that closes, and later checks still work', async () => {
    const line = createTurnstileLine();
    const root = mountHost(line);
    const dialog = mountHost(line);
    const running = line.getToken();
    const waiting = line.getToken();

    dialog.close();
    await expect(running).rejects.toThrow('host closed');
    await expect(waiting).rejects.toThrow('host closed');
    expect(root.current()).toBeUndefined();

    const later = line.getToken();
    root.request().resolve('later');
    await expect(later).resolves.toBe('later');
  });

  it('runs checks one at a time, each with its own request', async () => {
    const line = createTurnstileLine();
    const root = mountHost(line);
    const first = line.getToken();
    const second = line.getToken();

    const firstRequest = root.request();
    firstRequest.resolve('one');
    const secondRequest = root.request();
    expect(secondRequest.id).not.toBe(firstRequest.id);
    firstRequest.resolve('one'); // A repeated token must not pass for the second check.
    secondRequest.resolve('two');

    await expect(first).resolves.toBe('one');
    await expect(second).resolves.toBe('two');
  });

  it('goes on with the next check when one fails', async () => {
    const line = createTurnstileLine();
    const root = mountHost(line);
    const first = line.getToken();
    const second = line.getToken();

    root.request().reject(new Error('Turnstile timed out'));
    await expect(first).rejects.toThrow('timed out');
    root.request().resolve('two');
    await expect(second).resolves.toBe('two');
  });

  it('moves a running check to a dialog that opens, and back if it closes first', async () => {
    const line = createTurnstileLine();
    const root = mountHost(line);
    const token = line.getToken();
    const covered = root.request();

    const dialog = mountHost(line);
    expect(root.current()).toBeUndefined();
    covered.resolve('stale'); // The covered widget answers late: its token is not used.
    const moved = dialog.request();

    dialog.close();
    moved.reject(new Error('Turnstile failed')); // Nor does the closed one end the check.
    root.request().resolve('fresh');
    await expect(token).resolves.toBe('fresh');
  });

  it('only drops the checks the closed dialog asked for', async () => {
    const line = createTurnstileLine();
    const root = mountHost(line);
    const fromPage = line.getToken();
    const dialog = mountHost(line);
    const fromDialog = line.getToken();

    dialog.close();
    await expect(fromDialog).rejects.toThrow('host closed');
    root.request().resolve('page');
    await expect(fromPage).resolves.toBe('page');
  });

  it('keeps the check in the top dialog when one below it closes', async () => {
    const line = createTurnstileLine();
    mountHost(line);
    const lower = mountHost(line);
    const upper = mountHost(line);
    const token = line.getToken();
    const request = upper.request();

    lower.close();
    expect(upper.request()).toBe(request);
    request.resolve('one');
    await expect(token).resolves.toBe('one');
  });

  it('cancels a check nobody waits for, running or in line, and goes on with the rest', async () => {
    const line = createTurnstileLine();
    const root = mountHost(line);
    const [leaving, alsoLeaving] = [new AbortController(), new AbortController()];
    const running = line.getToken(leaving.signal);
    const waiting = line.getToken(alsoLeaving.signal);
    const last = line.getToken();

    alsoLeaving.abort();
    await expect(waiting).rejects.toThrow('cancelled');
    leaving.abort();
    await expect(running).rejects.toThrow('cancelled');
    root.request().resolve('last');
    await expect(last).resolves.toBe('last');

    await expect(line.getToken(leaving.signal)).rejects.toThrow('cancelled');
    expect(root.current()).toBeUndefined();
  });
});

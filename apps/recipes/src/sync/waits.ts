/** Runs `action` once `ms` have passed. Returns a way to cancel it. */
export type SetTimer = (action: () => void, ms: number) => () => void;

export const setRealTimer: SetTimer = (action, ms) => {
  const timer = setTimeout(action, ms);
  return () => clearTimeout(timer);
};

export type Waits = Readonly<{
  /** Resolves once `ms` have passed. */
  pause: (ms: number) => Promise<void>;
  /**
   * Resolves once `isTrue`, which is asked again each time that `watch` calls
   * back. It is still true when the caller goes on.
   */
  until: (isTrue: () => boolean, watch: (onChange: () => void) => () => void) => Promise<void>;
  /** The result of `ask`. Rejects if it takes longer than `ANSWER_LIMIT_MS`. */
  answer: <Result>(ask: () => Promise<Result>) => Promise<Result>;
  /** Throws if everything ended. Call it after waiting for anything else. */
  check: () => void;
  /** Rejects all that is waiting, and whatever tries to wait from now on. */
  end: () => void;
}>;

/** So that something that never answers doesn't stop everything. TinyBase gives up before this. */
export const ANSWER_LIMIT_MS = 3 * 60_000;

/** Everything that one scheduler waits for, so that it can all end at once. */
export function createWaits(setTimer: SetTimer): Waits {
  const endings = new Set<(error: Error) => void>();
  let ended = false;

  function check() {
    if (ended) {
      throw new Error('Sync was stopped');
    }
  }

  /** Waits until `start` says so with `done` or `fail`. It returns how to clean up. */
  async function wait<Result>(
    start: (done: (result: Result) => void, fail: (error: unknown) => void) => () => void,
  ): Promise<Result> {
    check();
    let cleanUp: (() => void) | undefined;
    let end: ((error: Error) => void) | undefined;
    try {
      return await new Promise<Result>((resolve, reject) => {
        end = reject;
        endings.add(reject);
        cleanUp = start(resolve, reject);
      });
    } finally {
      cleanUp?.();
      if (end !== undefined) {
        endings.delete(end);
      }
      check();
    }
  }

  return {
    check,
    pause: (ms) => wait<void>((done) => setTimer(() => done(), ms)),
    async until(isTrue, watch) {
      check();
      while (!isTrue()) {
        await wait<void>((done) => watch(() => done()));
      }
    },
    answer: (ask) =>
      wait((done, fail) => {
        ask().then(done, fail);
        return setTimer(() => fail(new Error('Sync got no answer')), ANSWER_LIMIT_MS);
      }),
    end() {
      ended = true;
      endings.forEach((end) => end(new Error('Sync was stopped')));
    },
  };
}

/**
 * The line where CHEF requests wait for a bot-check token. The check itself runs in a
 * `TurnstileHost`: one at the app root, plus one inside each dialog that calls CHEF, because a
 * dialog covers everything outside it. The host mounted last runs the checks.
 */

type Answer = Readonly<{
  resolve: (token: string) => void;
  reject: (reason: Error) => void;
}>;

export type TokenRequest = Answer &
  Readonly<{
    /** Different for each request, also when a check starts again in another host. */
    id: number;
  }>;

/** Runs the given check; undefined means stop, because it ended or moved to another host. */
export type ServeRequest = (request: TokenRequest | undefined) => void;

type Check = Answer &
  Readonly<{
    /** The host on top when the token was asked for; if it closes, nobody waits for the answer. */
    asker: ServeRequest;
  }>;

export type TurnstileLine = Readonly<{
  /** Called by a host when it mounts; returns the function that removes it. */
  registerHost: (serve: ServeRequest) => () => void;
  /** A fresh single-use token. Rejects when the check fails, times out, is cancelled or its dialog closes. */
  getToken: () => Promise<string>;
}>;

export function createTurnstileLine(): TurnstileLine {
  /** Mounted hosts, the one on top last. */
  const hosts: ServeRequest[] = [];
  /** Checks in order; only the first one runs. */
  let checks: readonly Check[] = [];
  let lastId = 0;
  let running: Readonly<{ host: ServeRequest; check: Check }> | undefined;

  /** Makes the top host run the first check. */
  function update(): void {
    const host = hosts.at(-1);
    const check = checks[0];
    if (running?.host === host && running?.check === check) return;
    const previous = running?.host;
    const attempt = host && check ? { host, check } : undefined;
    running = attempt;
    if (previous !== attempt?.host) previous?.(undefined);
    if (!attempt) return;

    // Each attempt gets its own request, so a late answer from an old one changes nothing.
    const settle = (answer: () => void) => {
      if (running !== attempt) return;
      checks = checks.slice(1);
      update();
      answer();
    };
    lastId += 1;
    attempt.host({
      id: lastId,
      resolve: (token) => settle(() => attempt.check.resolve(token)),
      reject: (reason) => settle(() => attempt.check.reject(reason)),
    });
  }

  return {
    registerHost(serve) {
      hosts.push(serve);
      update();
      return () => {
        const index = hosts.indexOf(serve);
        if (index === -1) return;
        hosts.splice(index, 1);
        if (running?.host === serve) running = undefined;
        const abandoned = checks.filter(({ asker }) => asker === serve);
        checks = checks.filter(({ asker }) => asker !== serve);
        update();
        for (const { reject } of abandoned) reject(new Error('Turnstile host closed'));
      };
    },
    getToken() {
      return new Promise((resolve, reject) => {
        const asker = hosts.at(-1);
        if (!asker) {
          reject(new Error('No Turnstile host is mounted'));
          return;
        }
        checks = [...checks, { asker, resolve, reject }];
        update();
      });
    },
  };
}

export const { registerHost: registerTurnstileHost, getToken: getTurnstileToken } =
  createTurnstileLine();

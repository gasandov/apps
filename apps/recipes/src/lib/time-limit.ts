/**
 * Runs `action`, but rejects once `ms` have passed, even if it never ends. The
 * signal tells `action` that nobody waits for it any more, so it must stop and
 * change nothing else.
 */
export async function withTimeLimit<T>(
  ms: number,
  action: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`No answer after ${ms} ms.`));
      controller.abort();
    }, ms);
  });
  try {
    return await Promise.race([action(controller.signal), expired]);
  } finally {
    clearTimeout(timer);
  }
}

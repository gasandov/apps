import type { MembershipAnswer } from '../membership';
import { createSpaceRequest } from '../space-request';

/** A request whose answer comes when the test says so. */
function setUp() {
  const request = createSpaceRequest();
  const answers: ((answer: MembershipAnswer) => void)[] = [];
  const signals: AbortSignal[] = [];
  const ask = jest.fn((signal: AbortSignal) => {
    signals.push(signal);
    return new Promise<MembershipAnswer>((resolve) => answers.push(resolve));
  });
  const onDone = jest.fn();
  return { request, answers, signals, ask, onDone, start: () => request.start(ask, onDone) };
}

it('tells what came, and whether the device kept it', async () => {
  const { request, answers, onDone, start } = setUp();
  const seen: string[] = [];
  const stop = request.watch(() => seen.push(request.getState().status));
  const first = start();
  answers[0]({ code: 'A' });
  await first;
  expect(request.getState()).toEqual({ status: 'done', code: 'A', isSaved: true });
  const second = start();
  answers[1]({ error: 'not_saved', code: 'B', mayBeOld: true });
  await second;
  expect(request.getState()).toMatchObject({ code: 'B', isSaved: false, mayBeOld: true });
  expect(onDone.mock.calls).toEqual([[true], [false]]);
  expect(seen).toEqual(['pending', 'done', 'pending', 'done']);
  stop();
  request.reset();
  expect(seen).toHaveLength(4);
});

it('tells why it failed, until it is forgotten', async () => {
  const { request, answers, onDone, start } = setUp();
  const started = start();
  answers[0]({ error: 'offline' });
  await started;
  expect(request.getState()).toEqual({ status: 'failed', error: 'offline' });
  expect(onDone).not.toHaveBeenCalled();
  request.reset();
  expect(request.getState()).toEqual({ status: 'idle' });
});

it('asks once when pressed twice, and goes on when only the last answer is forgotten', async () => {
  const { request, answers, ask, onDone, start } = setUp();
  const started = start();
  await start();
  request.reset();
  expect(ask).toHaveBeenCalledTimes(1);
  expect(request.getState()).toEqual({ status: 'pending' });
  answers[0]({ code: 'A' });
  await started;
  expect(onDone).toHaveBeenCalledTimes(1);
});

it('ignores an answer that comes after it was cancelled, also while asking again', async () => {
  const { request, answers, signals, onDone, start } = setUp();
  const first = start();
  request.cancel();
  expect(signals[0].aborted).toBe(true);
  request.reset();
  expect(request.getState()).toEqual({ status: 'idle' });
  const second = start();
  answers[0]({ code: 'A' });
  await first;
  expect(request.getState()).toEqual({ status: 'pending' });
  expect(onDone).not.toHaveBeenCalled();
  answers[1]({ code: 'B' });
  await second;
  expect(request.getState()).toMatchObject({ code: 'B' });
  expect(signals[1].aborted).toBe(false);
});

it('fails, and can be asked again, when something breaks', async () => {
  const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const { request, onDone } = setUp();
  await request.start(() => Promise.reject(new Error('Broken')), onDone);
  expect(logged).toHaveBeenCalledTimes(1);
  expect(request.getState()).toEqual({ status: 'failed', error: 'unavailable' });
  await request.start(async () => ({ code: 'A' }), onDone);
  expect(request.getState()).toMatchObject({ status: 'done', code: 'A' });
  logged.mockRestore();
});

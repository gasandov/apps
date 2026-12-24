import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCESS_CHECK_MS, planAccessCheck, runAccessCheck } from './access-check';

function createAlarms(planned: number | null = null) {
  const setAlarm = vi.fn(async (time: number) => {
    planned = time;
  });
  return { getAlarm: async () => planned, setAlarm };
}

describe('access check', () => {
  beforeEach(() => vi.useFakeTimers({ now: 1000, toFake: ['Date'] }));
  afterEach(() => vi.useRealTimers());

  it('plans one check, however many times devices connect', async () => {
    const alarms = createAlarms();
    await planAccessCheck(alarms);
    await planAccessCheck(alarms);
    expect(alarms.setAlarm.mock.calls).toEqual([[1000 + ACCESS_CHECK_MS]]);
  });

  it('checks and plans the next one while there are connections', async () => {
    const alarms = createAlarms();
    const check = vi.fn(async () => {});
    await runAccessCheck(alarms, () => true, check);
    expect(check).toHaveBeenCalledOnce();
    expect(alarms.setAlarm.mock.calls).toEqual([[1000 + ACCESS_CHECK_MS]]);
  });

  it('stops when there are none, before or after the check', async () => {
    const alarms = createAlarms();
    const check = vi.fn(async () => {});
    await runAccessCheck(alarms, () => false, check);
    expect(check).not.toHaveBeenCalled();

    let connected = true;
    await runAccessCheck(
      alarms,
      () => connected,
      async () => {
        connected = false;
      },
    );
    expect(alarms.setAlarm).not.toHaveBeenCalled();
  });

  it('keeps checking after one fails', async () => {
    const alarms = createAlarms();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await runAccessCheck(
      alarms,
      () => true,
      async () => {
        throw new Error('D1 unavailable');
      },
    );
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
    expect(alarms.setAlarm).toHaveBeenCalledOnce();
  });
});

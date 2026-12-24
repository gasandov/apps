import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCESS_CHECK_MS, MAX_RETRIES, planAccessCheck, runAccessCheck } from './access-check';

function createAlarms(planned: number | null = null) {
  const setAlarm = vi.fn(async (time: number) => {
    planned = time;
  });
  return { getAlarm: async () => planned, setAlarm };
}

function createConnections(open = 1) {
  const connections = {
    any: () => open > 0,
    closeRevoked: vi.fn(async () => {}),
    closeAll: vi.fn(() => {
      open = 0;
    }),
  };
  return connections;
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
    const connections = createConnections();
    await runAccessCheck(alarms, connections, 0);
    expect(connections.closeRevoked).toHaveBeenCalledOnce();
    expect(alarms.setAlarm.mock.calls).toEqual([[1000 + ACCESS_CHECK_MS]]);
  });

  it('stops when there are none, before or after the check', async () => {
    const alarms = createAlarms();
    const none = createConnections(0);
    await runAccessCheck(alarms, none, 0);
    expect(none.closeRevoked).not.toHaveBeenCalled();

    const last = createConnections();
    last.closeRevoked.mockImplementation(async () => last.closeAll());
    await runAccessCheck(alarms, last, 0);
    expect(alarms.setAlarm).not.toHaveBeenCalled();
  });

  it.each(['the check', 'planning the next one'])(
    'asks the runtime to try again when %s fails, and in the end closes everything',
    async (step) => {
      const alarms = createAlarms();
      const connections = createConnections();
      const failing = step === 'the check' ? connections.closeRevoked : alarms.setAlarm;
      failing.mockRejectedValue(new Error('Unavailable'));
      for (let retry = 0; retry < MAX_RETRIES; retry++) {
        await expect(runAccessCheck(alarms, connections, retry)).rejects.toThrow('Unavailable');
      }
      expect(connections.closeAll).not.toHaveBeenCalled();

      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      await runAccessCheck(alarms, connections, MAX_RETRIES);
      expect(log).toHaveBeenCalledOnce();
      log.mockRestore();
      expect(connections.closeAll).toHaveBeenCalledOnce();
    },
  );
});

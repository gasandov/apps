/**
 * Runs inside the page, before the app, and notes when things happen in `window.speed`. All times are
 * milliseconds since the visit began. It is sent as text, so it can't use anything from outside.
 */
export function probe() {
  const speed = { paints: {}, longTasks: [], events: [], reads: [], writes: [], json: [] };
  window.speed = speed;
  const observe = (type, onEntry, options = {}) =>
    new PerformanceObserver((list) => list.getEntries().forEach(onEntry)).observe({
      type,
      buffered: true,
      ...options,
    });
  observe('paint', ({ name, startTime }) => (speed.paints[name] = startTime));
  observe('largest-contentful-paint', ({ startTime }) => (speed.paints.largest = startTime));
  observe('longtask', ({ startTime, duration }) => speed.longTasks.push([startTime, duration]));
  observe(
    'event',
    ({ name, startTime, duration, interactionId }) => {
      if (interactionId > 0) speed.events.push([name, startTime, duration]);
    },
    { durationThreshold: 16 },
  );

  const { get, put } = IDBObjectStore.prototype;
  IDBObjectStore.prototype.get = function (key) {
    const start = performance.now();
    const request = get.call(this, key);
    request.addEventListener('success', () =>
      speed.reads.push([key, start, performance.now(), request.result?.length ?? 0]),
    );
    return request;
  };
  IDBObjectStore.prototype.put = function (value, key) {
    const start = performance.now();
    const request = put.call(this, value, key);
    const called = performance.now() - start;
    this.transaction.addEventListener('complete', () =>
      speed.writes.push([key, start, performance.now(), value?.length ?? 0, called]),
    );
    return request;
  };
  for (const name of ['parse', 'stringify']) {
    const original = JSON[name];
    JSON[name] = (...args) => {
      const start = performance.now();
      const result = original(...args);
      const size = (name === 'parse' ? args[0] : result)?.length ?? 0;
      if (size > 10_000) speed.json.push([name, start, performance.now() - start, size]);
      return result;
    };
  }

  const isListShown = () =>
    document.querySelector('a[href^="/recipes/mock-"],a[href^="/recipes/sample-"]') !== null;
  const watcher = new MutationObserver(() => {
    if (isListShown()) {
      watcher.disconnect();
      speed.listAdded = performance.now();
      // A message sent in a frame arrives once that frame is painted.
      requestAnimationFrame(() => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => (speed.listShown = performance.now());
        port2.postMessage(undefined);
      });
    }
  });
  watcher.observe(document, { childList: true, subtree: true });
}

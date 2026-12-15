import { trustedWindowMessage } from '@tenaoshi/core';

type Failure = 'timeout' | 'navigation' | 'width' | 'http' | 'unavailable';
type Result = {
  width: number;
  measuredAtMs: number | null;
  overflowPx: number | null;
  reason: Failure | null;
};

export function measureWidth(
  url: string,
  width: number,
  height: number,
  signal: AbortSignal,
): Promise<Result> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    const requestId = crypto.randomUUID();
    const origin = new URL(url).origin;
    frame.inert = true;
    frame.title = 'Responsive measurement';
    frame.style.cssText =
      'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;border:0;width:' +
      width +
      'px;height:' +
      height +
      'px';
    // Keep timing in the editor: preview apps may replace their own clocks.
    // Allow initial data to render, reserving 500 ms for fonts, paint and delivery.
    const started = performance.now();
    let sample: ReturnType<typeof setTimeout> | undefined;
    const timeout = setTimeout(() => finish('timeout'), 3000);
    function cleanup() {
      clearTimeout(timeout);
      clearTimeout(sample);
      window.removeEventListener('message', receive);
      signal.removeEventListener('abort', abort);
      frame.remove();
    }
    function abort() {
      cleanup();
      reject(new Error('Preview sharing or selection changed.'));
    }
    function finish(
      reason: Failure | null,
      overflowPx: number | null = null,
      measuredAtMs: number | null = null,
    ) {
      cleanup();
      resolve({ width, reason, overflowPx, measuredAtMs });
    }
    function receive(event: MessageEvent) {
      if (!trustedWindowMessage(event, frame.contentWindow, url)) return;
      const data = event.data;
      if (data.type === 'tenaoshi:document-departed') return finish('navigation');
      if (data.type === 'tenaoshi:ready') {
        if (sample === undefined)
          sample = setTimeout(
            () => {
              frame.contentWindow?.postMessage(
                { type: 'tenaoshi:measure-overflow', requestId },
                origin,
              );
            },
            Math.max(0, 2500 - (performance.now() - started)),
          );
        return;
      }
      if (data.type !== 'tenaoshi:overflow-result' || data.requestId !== requestId) return;
      if (data.href !== url) return finish('navigation');
      if (data.failed) return finish('http');
      if (data.width !== width) return finish('width');
      if (!Number.isSafeInteger(data.overflowPx) || data.overflowPx < 0)
        return finish('unavailable');
      finish(null, data.overflowPx, Math.round(performance.now() - started));
    }
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    window.addEventListener('message', receive);
    frame.src = url;
    document.body.append(frame);
  });
}

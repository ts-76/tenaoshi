import { trustedWindowMessage } from '@tenaoshi/core';

type Failure = 'timeout' | 'navigation' | 'width' | 'http' | 'unavailable';
type Result = { width: number; overflowPx: number | null; reason: Failure | null };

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
    const timeout = setTimeout(() => finish('timeout'), 3000);
    function cleanup() {
      clearTimeout(timeout);
      window.removeEventListener('message', receive);
      signal.removeEventListener('abort', abort);
      frame.remove();
    }
    function abort() {
      cleanup();
      reject(new Error('Preview sharing or selection changed.'));
    }
    function finish(reason: Failure | null, overflowPx: number | null = null) {
      cleanup();
      resolve({ width, reason, overflowPx });
    }
    function receive(event: MessageEvent) {
      if (!trustedWindowMessage(event, frame.contentWindow, url)) return;
      const data = event.data;
      if (data.type === 'tenaoshi:document-departed') return finish('navigation');
      if (data.type === 'tenaoshi:ready') {
        frame.contentWindow?.postMessage({ type: 'tenaoshi:measure-overflow', requestId }, origin);
        return;
      }
      if (data.type !== 'tenaoshi:overflow-result' || data.requestId !== requestId) return;
      if (data.href !== url) return finish('navigation');
      if (data.failed) return finish('http');
      if (data.width !== width) return finish('width');
      if (!Number.isSafeInteger(data.overflowPx) || data.overflowPx < 0)
        return finish('unavailable');
      finish(null, data.overflowPx);
    }
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    window.addEventListener('message', receive);
    frame.src = url;
    document.body.append(frame);
  });
}

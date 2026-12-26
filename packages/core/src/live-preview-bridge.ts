export const livePreviewFrameName = 'tenaoshi-live-preview';

// Serialized into the app document. This frame never starts the editing bridge.
export function livePreviewBridge() {
  let port: MessagePort | undefined;
  let pausedStyle: HTMLStyleElement | undefined;
  let lastPath = '';
  function reportPath() {
    const path = location.pathname;
    if (!port || lastPath === path) return;
    lastPath = path;
    port.postMessage({ type: 'route', path });
  }
  const navigation = (window as Window & { navigation?: EventTarget }).navigation;
  if (navigation) {
    navigation.addEventListener('currententrychange', reportPath);
  } else {
    for (const method of ['pushState', 'replaceState'] as const) {
      const original = history[method];
      history[method] = function (...args: Parameters<History[typeof method]>) {
        original.apply(this, args);
        reportPath();
      };
    }
    window.addEventListener('popstate', reportPath);
  }
  window.addEventListener('message', (event) => {
    const channel = event.ports[0];
    if (
      event.source !== window.parent ||
      event.origin === 'null' ||
      event.data?.type !== 'tenaoshi:connect-live-preview' ||
      !channel
    )
      return;
    port?.close();
    port = channel;
    channel.onmessage = ({ data }) => {
      if (data?.type === 'reload') {
        location.reload();
      } else if (data?.type === 'scroll' && Number.isFinite(data.x) && Number.isFinite(data.y)) {
        window.scrollTo({ left: data.x, top: data.y, behavior: 'instant' });
      } else if (data?.type === 'animations' && typeof data.playing === 'boolean') {
        if (data.playing) {
          pausedStyle?.remove();
          pausedStyle = undefined;
        } else if (!pausedStyle) {
          pausedStyle = document.createElement('style');
          pausedStyle.textContent =
            '*, *::before, *::after { animation-play-state: paused !important; }';
          document.head.appendChild(pausedStyle);
        }
      }
    };
    channel.postMessage({
      type: 'ready',
      failed: !!document.querySelector('meta[name="tenaoshi-http-error"], vite-error-overlay'),
    });
    lastPath = '';
    reportPath();
  });
  window.addEventListener('pagehide', () => port?.close());
}

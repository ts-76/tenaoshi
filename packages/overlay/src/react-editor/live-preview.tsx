import { useEffect, useRef, useState } from 'react';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { ExternalLink } from 'lucide-react';
import { livePreviewFrameName } from '@tenaoshi/core';
import { livePreviewWindowPath } from '../editor-html.js';
import type { EditorSnapshot } from './editor-model.js';
import { setLanguage, useLanguage, useMessages, type Language } from './language.js';
import {
  comparisonUrl,
  validPagePath,
  viewportPresets,
  type BoardScheme,
} from './responsive-boards.js';
import './live-preview.css';

type Dock = 'right' | 'below';
type Placement = Dock | 'off' | 'window';
type Scroll = EditorSnapshot['previewScroll'];

// Keep the app’s origin for storage and bridge messages, but prevent it from
// navigating the editor. A same-origin app could remove its own sandbox.
export function previewSandbox(url: string) {
  if (new URL(url).origin === location.origin) return undefined;
  return 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals allow-pointer-lock allow-presentation allow-orientation-lock allow-storage-access-by-user-activation';
}

function appUrl(base: string, path: string) {
  // Query strings and fragments can have form values or sign-in parameters.
  // Keep editor routes and ambiguous/encoded path separators out of this frame.
  return validPagePath(path) ? comparisonUrl(base, path) : base;
}

function livePath(path: unknown) {
  if (typeof path !== 'string') return;
  const appPath = path.replace(/^\/__tenaoshi_proxy__(?=\/|$)/, '') || '/';
  if (validPagePath(appPath)) return appPath;
}

export function LivePreviewControl({
  placement,
  ready,
  change,
  openTab,
}: {
  placement: Placement;
  ready: boolean;
  change: (next: Placement) => void;
  openTab: () => void;
}) {
  const t = useMessages();
  const choices = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const layouts = [
    ['right', 'Split right'],
    ['below', 'Split below'],
    ['window', 'Separate window'],
    ['off', 'Close Live Preview'],
  ] as const;
  return (
    <>
      <IconButton
        label={t('Open Live Preview')}
        tooltip={t('Live Preview layout')}
        size="sm"
        variant="ghost"
        icon={<Icon icon={ExternalLink} size="sm" />}
        isDisabled={!ready && placement === 'off'}
        aria-expanded={open}
        aria-controls="live-preview-choices"
        onClick={(event) => {
          const popover = choices.current;
          if (!popover) return;
          const anchor = event.currentTarget.getBoundingClientRect();
          popover.style.top = `${anchor.bottom + 4}px`;
          popover.style.left = `${Math.max(4, anchor.right - 176)}px`;
          popover.togglePopover();
        }}
      />
      <div
        id="live-preview-choices"
        className="live-preview-choices"
        role="group"
        aria-label={t('Live Preview layout')}
        popover="auto"
        ref={choices}
        onToggle={(event) => setOpen(event.currentTarget.matches(':popover-open'))}
      >
        {layouts
          .filter(([value]) => value !== 'off' || placement !== 'off')
          .map(([value, label]) => (
            <button
              type="button"
              key={value}
              aria-pressed={placement === value}
              onClick={() => {
                choices.current?.hidePopover();
                change(value);
              }}
            >
              {t(label)}
            </button>
          ))}
        <button
          type="button"
          disabled={!ready}
          onClick={() => {
            choices.current?.hidePopover();
            openTab();
          }}
        >
          {t('Open in new tab')}
        </button>
      </div>
    </>
  );
}

function useAppFrame({
  url,
  scroll,
  playing,
  width,
  scheme,
  onRoute,
}: {
  url: string;
  scroll?: Scroll;
  playing: boolean;
  width?: number;
  scheme: BoardScheme;
  onRoute: (path: string) => void;
}) {
  const t = useMessages();
  const frame = useRef<HTMLIFrameElement>(null);
  const connection = useRef<{ port: MessagePort; timeout: number } | null>(null);
  const [ready, setReady] = useState<MessagePort>();
  const [unavailable, setUnavailable] = useState(false);
  const [revision, setRevision] = useState(0);

  function disconnect() {
    if (!connection.current) return;
    window.clearTimeout(connection.current.timeout);
    connection.current.port.close();
    connection.current = null;
  }
  useEffect(() => disconnect, []);

  function connect() {
    disconnect();
    setReady(undefined);
    setUnavailable(false);
    const target = frame.current?.contentWindow;
    if (!target) return;
    const { port1, port2 } = new MessageChannel();
    const timeout = window.setTimeout(() => setUnavailable(true), 2500);
    connection.current = { port: port1, timeout };
    port1.onmessage = ({ data }) => {
      if (connection.current?.port !== port1) return;
      if (data?.type === 'route') {
        const path = livePath(data.path);
        if (path) onRoute(path);
      }
      if (data?.type !== 'ready') return;
      window.clearTimeout(timeout);
      setUnavailable(data.failed === true);
      setReady(port1);
    };
    target.postMessage({ type: 'tenaoshi:connect-live-preview' }, new URL(url).origin, [port2]);
  }

  useEffect(() => {
    ready?.postMessage({ type: 'animations', playing });
  }, [ready, playing]);
  const x = scroll?.x;
  const y = scroll?.y;
  useEffect(() => {
    if (x !== undefined && y !== undefined) ready?.postMessage({ type: 'scroll', x, y });
  }, [ready, x, y]);

  function reload() {
    if (ready && connection.current?.port === ready) {
      ready.postMessage({ type: 'reload' });
    } else {
      disconnect();
      setUnavailable(false);
      setRevision((current) => current + 1);
    }
  }

  return {
    reload,
    unavailable,
    viewport: (
      <div
        className="live-preview-screen"
        style={{ colorScheme: scheme === 'system' ? undefined : scheme }}
      >
        <iframe
          key={revision}
          ref={frame}
          name={livePreviewFrameName}
          title={t('Live app')}
          sandbox={previewSandbox(url)}
          src={url}
          referrerPolicy="no-referrer"
          onLoad={connect}
          style={{ width: width ?? '100%', colorScheme: scheme === 'system' ? undefined : scheme }}
        />
      </div>
    ),
  };
}

function PreviewPane({
  url,
  scroll,
  settings,
  setSettings,
  detached,
  move,
  onRoute,
}: {
  url: string;
  scroll?: Scroll;
  settings: PreviewPaneSettings;
  setSettings: (next: Partial<PreviewPaneSettings>) => void;
  detached: boolean;
  move: () => void;
  onRoute: (path: string) => void;
}) {
  const t = useMessages();
  const { size, scheme, playing, followUrl, followScroll } = settings;
  const preset = viewportPresets.find((item) => item.value === size);
  const { reload, unavailable, viewport } = useAppFrame({
    url,
    scroll,
    playing,
    width: preset?.width,
    scheme,
    onRoute,
  });
  return (
    <section className="live-preview-pane" aria-label={t('Live Preview')}>
      <div className="live-preview-bar">
        <select
          aria-label={t('Viewport width')}
          value={size}
          onChange={(event) => setSettings({ size: event.target.value })}
        >
          <option value="fit">{t('Fit pane')}</option>
          {viewportPresets
            .filter(({ width }) => width)
            .map((item) => (
              <option key={item.value} value={item.value}>
                {t(item.label)} · {item.width} px
              </option>
            ))}
        </select>
        <select
          aria-label={t('Preview color scheme')}
          value={scheme}
          onChange={(event) => setSettings({ scheme: event.target.value as BoardScheme })}
        >
          <option value="system">{t('System')}</option>
          <option value="light">{t('Light')}</option>
          <option value="dark">{t('Dark')}</option>
        </select>
        <button type="button" onClick={reload}>
          {t('Reload preview')}
        </button>
        <button type="button" onClick={() => setSettings({ playing: !playing })}>
          {t(playing ? 'Pause animations' : 'Play animations')}
        </button>
        <button type="button" onClick={move}>
          {t(detached ? 'Dock preview' : 'Pop out preview')}
        </button>
        <label>
          <input
            type="checkbox"
            checked={followUrl}
            onChange={(event) => setSettings({ followUrl: event.target.checked })}
          />
          {t('Follow URL')}
        </label>
        <label>
          <input
            type="checkbox"
            checked={followScroll}
            onChange={(event) => setSettings({ followScroll: event.target.checked })}
          />
          {t('Follow scroll')}
        </label>
      </div>
      {unavailable && <p role="status">{t('Preview unavailable. Reload preview to reconnect.')}</p>}
      {viewport}
    </section>
  );
}

const defaultSettings = {
  size: 'fit',
  scheme: 'system' as BoardScheme,
  playing: true,
  followUrl: false,
  followScroll: false,
};
type PreviewPaneSettings = typeof defaultSettings;

type PreviewState = {
  url: string;
  scroll?: Scroll;
  settings: PreviewPaneSettings;
  followRevision: number;
  language: Language;
};
type PreviewWindowMessage =
  | { type: 'ping' | 'dock' | 'close' }
  | { type: 'preview'; state: PreviewState }
  | { type: 'route'; path: string }
  | { type: 'settings'; settings: Partial<PreviewPaneSettings> };

const startupTimeout = 5000;
const windowTimeout = 90_000;
const channelName = (id: string) => 'tenaoshi-live-preview:' + id;

// Once detached, only the popup edits its controls. An editor heartbeat
// or a reply to an earlier click can still carry the old settings.
export function receiveDetachedPreview(current: PreviewState | undefined, incoming: PreviewState) {
  return current ? { ...incoming, settings: current.settings } : incoming;
}

export function DetachedLivePreview() {
  const t = useMessages();
  const language = useLanguage();
  const connection = useRef<BroadcastChannel>(null);
  const [preview, setPreview] = useState<PreviewState>();
  const [disconnected, setDisconnected] = useState(false);

  useEffect(() => {
    const id = location.hash.slice(1);
    if (!/^\d+(?:-\d+){3}$/.test(id)) {
      setDisconnected(true);
      return;
    }
    // Keep the channel identifier in the shell, outside the app's URL and DOM.
    history.replaceState(null, '', location.pathname);
    const channel = new BroadcastChannel(channelName(id));
    connection.current = channel;
    const dock = () => channel.postMessage({ type: 'dock' } satisfies PreviewWindowMessage);
    const ping = () => channel.postMessage({ type: 'ping' } satisfies PreviewWindowMessage);
    let deadline = window.setTimeout(() => {
      // The editor can cancel while this document is still loading.
      window.close();
      setDisconnected(true);
    }, startupTimeout);
    channel.onmessage = ({ data }: MessageEvent<PreviewWindowMessage>) => {
      if (data?.type === 'close') window.close();
      if (data?.type !== 'preview') return;
      window.clearTimeout(deadline);
      deadline = window.setTimeout(() => setDisconnected(true), windowTimeout);
      setDisconnected(false);
      setPreview((current) => receiveDetachedPreview(current, data.state));
    };
    window.addEventListener('pagehide', dock);
    ping();
    const heartbeat = window.setInterval(ping, 2000);
    return () => {
      window.removeEventListener('pagehide', dock);
      window.clearInterval(heartbeat);
      window.clearTimeout(deadline);
      connection.current = null;
      channel.close();
    };
  }, []);
  useEffect(() => {
    if (preview && preview.language !== language) setLanguage(preview.language);
    document.documentElement.lang = preview?.language ?? language;
  }, [preview?.language, language]);

  if (!preview) {
    return <p role="status">{t(disconnected ? 'Live Preview disconnected.' : 'Connecting…')}</p>;
  }
  return (
    <>
      {disconnected && <p role="status">{t('Live Preview disconnected.')}</p>}
      <PreviewPane
        key={preview.url + ':' + preview.followRevision}
        {...preview}
        setSettings={(settings) => {
          setPreview(
            (current) => current && { ...current, settings: { ...current.settings, ...settings } },
          );
          connection.current?.postMessage({
            type: 'settings',
            settings,
          } satisfies PreviewWindowMessage);
        }}
        detached
        onRoute={(path) =>
          connection.current?.postMessage({ type: 'route', path } satisfies PreviewWindowMessage)
        }
        move={() => {
          connection.current?.postMessage({ type: 'dock' } satisfies PreviewWindowMessage);
          window.close();
        }}
      />
    </>
  );
}

export function useLivePreview(base: string, snapshot: EditorSnapshot) {
  const t = useMessages();
  const language = useLanguage();
  const [placement, setPlacement] = useState<Dock | 'off'>('off');
  const [detached, setDetached] = useState(false);
  const popup = useRef<{ channel: BroadcastChannel; deadline: number; connected: boolean } | null>(
    null,
  );
  const [blocked, setBlocked] = useState(false);
  const [path, setPath] = useState('/');
  const currentRoute = useRef<string>(undefined);
  const [followRevision, bumpFollowRevision] = useState(0);
  const [settings, setSettings] = useState(defaultSettings);
  // Keep the last ready route when following stops or the editor reconnects.
  const following = settings.followUrl && snapshot.previewReady;
  if (following && path !== snapshot.previewPath) setPath(snapshot.previewPath);

  function stopPopup() {
    if (!popup.current) return;
    const { channel, deadline } = popup.current;
    popup.current = null;
    window.clearTimeout(deadline);
    channel.postMessage({ type: 'close' } satisfies PreviewWindowMessage);
    channel.close();
    setDetached(false);
  }
  useEffect(() => {
    window.addEventListener('pagehide', stopPopup);
    return () => {
      window.removeEventListener('pagehide', stopPopup);
      stopPopup();
    };
  }, []);

  const url = appUrl(base, path);
  const scroll =
    settings.followScroll && snapshot.previewReady ? snapshot.previewScroll : undefined;
  const x = scroll?.x;
  const y = scroll?.y;
  const latestPreview = useRef<PreviewState>(null);
  useEffect(() => {
    const state: PreviewState = {
      url,
      settings,
      scroll: x === undefined || y === undefined ? undefined : { x, y },
      followRevision,
      language,
    };
    latestPreview.current = state;
    if (detached)
      popup.current?.channel.postMessage({ type: 'preview', state } satisfies PreviewWindowMessage);
  }, [detached, url, settings, x, y, followRevision, language]);

  function updateSettings(next: Partial<PreviewPaneSettings>) {
    // The live frame may have navigated while its src stayed the same.
    if (next.followUrl === true) bumpFollowRevision((current) => current + 1);
    setSettings((current) => ({
      size:
        next.size === 'fit' ||
        viewportPresets.some(({ value, width }) => width && value === next.size)
          ? next.size!
          : current.size,
      scheme:
        next.scheme === 'system' || next.scheme === 'light' || next.scheme === 'dark'
          ? next.scheme
          : current.scheme,
      playing: typeof next.playing === 'boolean' ? next.playing : current.playing,
      followUrl: typeof next.followUrl === 'boolean' ? next.followUrl : current.followUrl,
      followScroll:
        typeof next.followScroll === 'boolean' ? next.followScroll : current.followScroll,
    }));
  }

  function change(next: Placement) {
    setBlocked(false);
    if (placement === 'off' && next !== 'off') {
      currentRoute.current = undefined;
      setPath(snapshot.previewPath);
    }
    if (next !== 'window') {
      if (detached && !settings.followUrl && currentRoute.current) setPath(currentRoute.current);
      stopPopup();
      setPlacement(next);
      return;
    }
    if (popup.current) return;
    const id = crypto.getRandomValues(new Uint32Array(4)).join('-');
    const channel = new BroadcastChannel(channelName(id));
    function restoreDocked() {
      if (pending.connected && !latestPreview.current?.settings.followUrl && currentRoute.current)
        setPath(currentRoute.current);
      setPlacement((current) => (current === 'off' ? 'right' : current));
      stopPopup();
    }
    const pending = {
      channel,
      connected: false,
      deadline: window.setTimeout(() => {
        restoreDocked();
        setBlocked(true);
      }, startupTimeout),
    };
    popup.current = pending;
    channel.onmessage = ({ data }: MessageEvent<PreviewWindowMessage>) => {
      if (popup.current !== pending) return;
      if (data?.type === 'ping') {
        window.clearTimeout(pending.deadline);
        pending.deadline = window.setTimeout(restoreDocked, windowTimeout);
        if (!pending.connected) {
          pending.connected = true;
          if (!latestPreview.current?.settings.followUrl && currentRoute.current)
            setPath(currentRoute.current);
          setPlacement((current) => (current === 'off' ? 'right' : current));
          setDetached(true);
          return;
        }
        const state = latestPreview.current;
        if (state) channel.postMessage({ type: 'preview', state } satisfies PreviewWindowMessage);
      } else if (data?.type === 'dock') {
        restoreDocked();
      } else if (data?.type === 'route') {
        const path = livePath(data.path);
        if (path) currentRoute.current = path;
      } else if (data?.type === 'settings' && data.settings) {
        updateSettings(data.settings);
      }
    };
    // An opener would cause the browser to clone its sessionStorage.
    window.open(
      livePreviewWindowPath + '#' + id,
      '_blank',
      'noopener,noreferrer,popup,width=1024,height=760',
    );
  }

  return {
    placement: detached ? ('off' as const) : placement,
    selectedPlacement: detached ? ('window' as const) : placement,
    change,
    blockerNotice: blocked && (
      <span role="status">{t('Popup blocked. Live Preview is docked.')}</span>
    ),
    pane:
      detached || placement === 'off' ? null : (
        <PreviewPane
          key={url + ':' + followRevision}
          url={url}
          settings={settings}
          setSettings={updateSettings}
          scroll={scroll}
          detached={false}
          move={() => change('window')}
          onRoute={(path) => {
            currentRoute.current = path;
          }}
        />
      ),
  };
}

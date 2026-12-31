import { expect, test } from 'vite-plus/test';
import { receiveDetachedPreview } from '../../packages/overlay/src/react-editor/live-preview.js';

test('a delayed editor reply cannot undo a newer Follow URL click in the popup', () => {
  const initial = {
    url: 'http://localhost/independent',
    settings: {
      size: 'mobile',
      scheme: 'dark',
      playing: true,
      followUrl: false,
      followScroll: true,
    },
    followRevision: 0,
    language: 'en',
  } as const;
  const opened = receiveDetachedPreview(undefined, initial);
  expect(opened).toEqual(initial);

  const local = {
    ...opened,
    settings: { ...opened.settings, followScroll: false, followUrl: true },
  };
  const scrollReply = { ...initial, settings: { ...initial.settings, followScroll: false } };
  const waiting = receiveDetachedPreview(local, scrollReply);
  expect(waiting.settings).toEqual(local.settings);

  const route = { ...local, url: 'http://localhost/editor-route', followRevision: 1 };
  expect(receiveDetachedPreview(waiting, route)).toEqual(route);
});

// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { expect, test } from 'vite-plus/test';
import { trustedWindowMessage } from '../../packages/core/src/window-messages.js';
import { buildBridgeScript } from '../../packages/vite-plugin/src/index.js';
import { buildTenaoshiBridgeInlineScript } from '../../packages/server/src/ws-server.js';
import { DEFAULT_CONFIG } from '../../packages/core/src/index.js';

test('requires the exact frame and origin and a well-formed Tenaoshi message', () => {
  const frame = {},
    data = { type: 'tenaoshi:inline-text-edit' };
  const event = { source: frame, origin: 'http://localhost:7777', data };
  expect(trustedWindowMessage(event, frame, 'http://localhost:7777/proxy/')).toBe(true);
  expect(trustedWindowMessage({ ...event, source: {} }, frame, 'http://localhost:7777')).toBe(
    false,
  );
  expect(
    trustedWindowMessage(
      { ...event, origin: 'https://evil.example' },
      frame,
      'http://localhost:7777',
    ),
  ).toBe(false);
  for (const payload of [null, [], 'tenaoshi:edit', {}, { type: 'foreign' }])
    expect(trustedWindowMessage({ ...event, data: payload }, frame, 'http://localhost:7777')).toBe(
      false,
    );
  expect(trustedWindowMessage(event, frame, '')).toBe(false);
});

test('both bridge paths embed the same boundary check', () => {
  for (const code of [
    buildBridgeScript('data-gl-source', 'data-hover', 'data-selected', 8),
    buildTenaoshiBridgeInlineScript(DEFAULT_CONFIG),
  ]) {
    expect(code).toContain('event.source !== source');
    expect(code).toContain('event.origin !== origin');
  }
});

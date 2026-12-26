import { expect, it } from 'vitest';
import { createDiagnosticReport } from '../../packages/overlay/src/react-editor/diagnostic-report.js';

it('emits only allowed keys and values even when a diagnostic payload contains private data', () => {
  const secret = 'test-secret';
  const report = createDiagnosticReport({
    // These fields can arrive at runtime as JSON despite the wire type.
    server: {
      doctor: { status: secret, message: secret, nested: { cookie: secret } },
      environment: { mode: secret, platform: secret, nodeMajor: secret },
      previewListening: secret,
      version: 'https://example.invalid/?token=' + secret,
      error: { code: secret },
    },
    connection: secret,
    previewConnected: secret,
    rows: [
      { id: 'configuration', state: secret, detail: secret },
      { id: secret, state: 'action' },
      { id: 'writeAccess', state: 'action', path: '/tmp/' + secret },
    ],
    readFailed: true,
    durationMs: Infinity,
  } as unknown as Parameters<typeof createDiagnosticReport>[0]);

  expect(JSON.stringify(report)).not.toContain(secret);
  expect(report.environment).toEqual({
    mode: null,
    platform: null,
    nodeMajor: null,
    tenaoshiVersion: null,
  });
  expect(report.connection).toEqual({
    editor: null,
    previewServer: null,
    previewBridge: 'unverified',
  });
  expect(report.diagnostics.configuration).toBeNull();
  expect(report.diagnostics.checks).toContainEqual({ id: 'configuration', state: 'unknown' });
  expect(report.errorCodes).toEqual(['HEALTH_REPORT_UNAVAILABLE', 'SOURCE_NOT_WRITABLE']);
  expect(report.timings.projectHealthMs).toBeNull();
});

it('reports disconnection when there has been no health check', () => {
  const report = createDiagnosticReport({
    connection: 'disconnected',
    previewConnected: false,
    rows: [{ id: 'editor', state: 'action' }],
    readFailed: false,
  });
  expect(report.connection.editor).toBe('disconnected');
  expect(report.errorCodes).toEqual(['EDITOR_DISCONNECTED']);
  expect(report.timings.projectHealthMs).toBeNull();
});

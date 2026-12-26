import type { ProjectHealthReport } from '@tenaoshi/core';

const diagnosticCodes = {
  configuration: 'CONFIGURATION_NEEDS_ATTENTION',
  editor: 'EDITOR_DISCONNECTED',
  preview: 'PREVIEW_NOT_LISTENING',
  sourceIdentifiers: 'SOURCE_IDENTIFIERS_UNAVAILABLE',
  hotReload: null,
  writeAccess: 'SOURCE_NOT_WRITABLE',
  cssResolution: 'CSS_TARGET_UNAVAILABLE',
  git: null,
  mcpSharing: null,
  version: null,
} as const;

export type DiagnosticId = keyof typeof diagnosticCodes;
export type DiagnosticState = 'ok' | 'action' | 'unknown' | 'off';

function allowed<T extends string>(values: readonly T[], candidate: unknown) {
  return values.find((value) => value === candidate) ?? null;
}

export function createDiagnosticReport({
  server,
  connection,
  previewConnected,
  rows,
  readFailed,
  durationMs,
}: {
  server?: ProjectHealthReport;
  connection: string;
  previewConnected: boolean;
  rows: readonly { id: DiagnosticId; state: DiagnosticState }[];
  readFailed: boolean;
  durationMs?: number;
}) {
  const environment = server?.environment;
  const version = server?.version;
  const nodeMajor = environment?.nodeMajor;
  const errorCodes: string[] = readFailed === true ? ['HEALTH_REPORT_UNAVAILABLE'] : [];
  const diagnostics = Object.entries(diagnosticCodes).map(([id, code]) => {
    const state = allowed(
      ['ok', 'action', 'unknown', 'off'],
      rows.find((row) => row.id === id)?.state,
    );
    if (state === 'action' && code) errorCodes.push(code);
    return { id, state: state ?? 'unknown' };
  });

  // Project Health includes local-only details. Build each report field from
  // a known value, and retain only the numeric part of the package version.
  return {
    environment: {
      mode: allowed(['hosted', 'proxy'], environment?.mode),
      platform: allowed(
        [
          'aix',
          'android',
          'darwin',
          'freebsd',
          'haiku',
          'linux',
          'openbsd',
          'sunos',
          'win32',
          'cygwin',
          'netbsd',
        ],
        environment?.platform,
      ),
      nodeMajor:
        typeof nodeMajor === 'number' &&
        Number.isInteger(nodeMajor) &&
        nodeMajor > 0 &&
        nodeMajor < 1000
          ? nodeMajor
          : null,
      tenaoshiVersion:
        typeof version === 'string'
          ? (/^(\d{1,8}\.\d{1,8}\.\d{1,8})(?:[-+]|$)/.exec(version)?.[1] ?? null)
          : null,
    },
    connection: {
      editor: allowed(['connecting', 'ready', 'disconnected'], connection),
      previewServer: typeof server?.previewListening === 'boolean' ? server.previewListening : null,
      previewBridge: previewConnected === true ? 'ready' : 'unverified',
    },
    diagnostics: {
      configuration: allowed(
        ['configured', 'missing', 'unsupported', 'review'],
        server?.doctor?.status,
      ),
      checks: diagnostics,
    },
    errorCodes,
    timings: {
      projectHealthMs:
        typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 0
          ? Math.round(durationMs)
          : null,
    },
  };
}

export type DiagnosticReportData = ReturnType<typeof createDiagnosticReport>;

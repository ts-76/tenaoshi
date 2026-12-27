import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Activity } from 'lucide-react';
import { useMessages } from './language.js';
import type { EditorSnapshot } from './editor-model.js';
import type { EditorSession } from './session.js';
import { DiagnosticReport } from './diagnostic-report-dialog.js';
import {
  createDiagnosticReport,
  type DiagnosticId,
  type DiagnosticReportData,
  type DiagnosticState,
} from './diagnostic-report.js';
import './project-health.css';

const stateLabel = {
  ok: 'Healthy',
  action: 'Needs attention',
  unknown: 'Unverified',
  off: 'Optional feature off',
};
type Row = {
  id: DiagnosticId;
  label: string;
  state: DiagnosticState;
  detail: string;
  raw?: string;
};
type Report = Awaited<ReturnType<EditorSession['readProjectHealth']>>;

function diagnosticRows(
  snapshot: EditorSnapshot,
  report: Report | undefined,
  previewConnected: boolean,
  hasSourceIds: boolean,
  sharing: boolean,
  t: ReturnType<typeof useMessages>,
): Row[] {
  const server = report?.server;
  const instance = snapshot.selection?.instanceId;
  const hotUpdateAttempted = previewConnected && report?.bridge?.hotUpdateAttempted === true;
  const css = previewConnected ? report?.css : undefined;
  // Without a mapped selection the server can only check the project directory.
  const writable = snapshot.selection && !snapshot.sourceReady ? 'unverified' : server?.writable;

  return [
    {
      id: 'configuration',
      label: 'Static configuration (doctor)',
      state: !server ? 'unknown' : server.doctor.status === 'configured' ? 'ok' : 'action',
      detail: !server
        ? t('Connect to the editor to read setup diagnostics.')
        : t(
            {
              configured: 'Doctor verified the project configuration.',
              missing:
                'A dependency or integration is missing. Follow the doctor output and rerun it in the app folder.',
              unsupported: 'Check the supported framework and the selected app folder.',
              review:
                'Doctor requires a manual check. Verify the active integration and then diagnose again.',
            }[server.doctor.status],
          ),
      raw: server?.doctor.message,
    },
    {
      id: 'editor',
      label: 'Editor server',
      state:
        snapshot.connection === 'ready'
          ? 'ok'
          : snapshot.connection === 'connecting'
            ? 'unknown'
            : 'action',
      detail: server
        ? t('Connected on port {0}.', server.editorPort)
        : snapshot.connection === 'ready'
          ? t('Connected. Port is unverified.')
          : t('Start the editor server and reload the editor to reconnect.'),
    },
    {
      id: 'preview',
      label: 'Preview server and bridge',
      state:
        server?.previewListening === false
          ? 'action'
          : previewConnected && server
            ? 'ok'
            : 'unknown',
      detail:
        server?.previewListening === false
          ? t(
              'Port {0} is not listening. Start the app dev server and reload the preview.',
              server.previewPort,
            )
          : previewConnected && server
            ? t('The bridge is responding. App port {0}.', server.previewPort)
            : t('Wait for the preview to report its bridge, or reload it after starting the app.'),
    },
    {
      id: 'sourceIdentifiers',
      label: 'Source identifiers',
      state: !previewConnected
        ? 'unknown'
        : !hasSourceIds
          ? 'action'
          : instance && !snapshot.sourceReady
            ? 'action'
            : 'ok',
      detail: !previewConnected
        ? t('Connect the preview to check its source identifiers.')
        : !hasSourceIds
          ? t(
              'No source identifiers were observed. Check the stamping integration and reload the preview.',
            )
          : instance && !snapshot.sourceReady
            ? t('The selected source is not verified. Select an authored layer again.')
            : t('The preview reports authored source identifiers.'),
    },
    {
      id: 'hotReload',
      label: 'Hot reload (HMR)',
      state: 'unknown',
      detail: hotUpdateAttempted
        ? t('Vite attempted a hot update. Check the preview to confirm the change was applied.')
        : t('No hot update was confirmed for this preview. Check HMR in the dev server.'),
    },
    {
      id: 'writeAccess',
      label: 'Source write access',
      state: writable === 'yes' ? 'ok' : writable === 'no' ? 'action' : 'unknown',
      detail:
        writable === 'yes'
          ? t(
              instance
                ? 'The selected file and its directory are writable.'
                : 'The project directory is writable. Select a layer to check its source file.',
            )
          : writable === 'no'
            ? t('Check write permissions on the file and its containing directory.')
            : t('Select a layer with a current source identifier to check write permissions.'),
    },
    {
      id: 'cssResolution',
      label: 'CSS resolution',
      state: !css
        ? 'unknown'
        : css.authored || css.alternative
          ? 'ok'
          : css.incomplete
            ? 'unknown'
            : 'action',
      detail: css?.authored
        ? t('Resolved {0} authored CSS rules for the selected layer.', css.authored)
        : css?.alternative
          ? t('The selected layer has an available stylesheet or style authoring method.')
          : css && !css.incomplete
            ? t('No editable target was found. Check stylesheet imports and Edit in.')
            : t('Select a layer with authored styles to verify CSS resolution.'),
    },
    {
      id: 'git',
      label: 'Git',
      state: server?.git === 'worktree' ? 'ok' : server?.git === 'none' ? 'off' : 'unknown',
      detail:
        server?.git === 'worktree'
          ? t('A Git worktree was detected.')
          : server?.git === 'none'
            ? t('This app is outside a Git worktree. The editor can run without Git.')
            : t('Check Git availability from the app directory.'),
    },
    {
      id: 'mcpSharing',
      label: 'MCP preview sharing',
      state: !server ? 'unknown' : server.mcpAvailable && sharing ? 'ok' : 'off',
      detail:
        server?.mcpAvailable && sharing
          ? t('Preview sharing is enabled in this tab.')
          : server?.mcpAvailable
            ? t('Preview sharing is off in this tab. Enable it in Annotations only when needed.')
            : t('MCP preview sharing is unavailable until annotations are available.'),
    },
    {
      id: 'version',
      label: 'Running version',
      state: server?.version ? 'ok' : 'unknown',
      detail: server?.version ?? t('The running package version could not be read.'),
    },
  ];
}

export function ProjectHealth({
  editor,
  snapshot,
  sharing,
}: {
  editor: EditorSession;
  snapshot: EditorSnapshot;
  sharing: boolean;
}) {
  const t = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [open, setOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [read, setRead] = useState<Report | null>();
  const lastCheckMs = useRef<number | undefined>(undefined);
  const [exportData, setExportData] = useState<DiagnosticReportData>();
  const report = read ?? undefined;
  const error = read === null;
  const busy = open && snapshot.connection === 'ready' && read === undefined;
  const instance = snapshot.selection?.instanceId;
  useEffect(() => {
    setRead(undefined);
    if (!open || snapshot.connection !== 'ready') return;
    const controller = new AbortController();
    const started = performance.now();
    function finish(current: Report | null) {
      if (controller.signal.aborted) return;
      lastCheckMs.current = performance.now() - started;
      setRead(current);
    }
    void editor.readProjectHealth(controller.signal).then(finish, () => finish(null));
    return () => controller.abort();
  }, [
    editor,
    open,
    refresh,
    snapshot.connection,
    instance,
    snapshot.selection?.source,
    snapshot.selectedIds.length,
    snapshot.previewReady,
    snapshot.previewDocumentId,
    snapshot.sourceReady,
  ]);

  const server = report?.server;
  const previewConnected =
    snapshot.previewReady &&
    server?.previewListening === true &&
    !!snapshot.previewDocumentId &&
    report?.bridge?.documentId === snapshot.previewDocumentId;
  const rows = diagnosticRows(
    snapshot,
    report,
    previewConnected,
    open && previewConnected && editor.hasPreviewSourceIds(),
    sharing,
    t,
  );

  return (
    <>
      <IconButton
        label={t('Project Health')}
        tooltip={t('Project Health')}
        size="sm"
        variant="ghost"
        aria-haspopup="dialog"
        icon={<Icon icon={Activity} size="sm" />}
        onClick={() => {
          dialog.current?.showModal();
          setOpen(true);
        }}
      />
      <dialog
        ref={dialog}
        className="staged-dialog project-health"
        aria-labelledby={heading}
        onClose={() => setOpen(false)}
      >
        <div className="staged-dialog-body">
          <header>
            <h2 id={heading}>{t('Project Health')}</h2>
            <Button
              label={t('Close')}
              size="sm"
              variant="ghost"
              onClick={() => dialog.current?.close()}
            />
          </header>
          <div className="staged-review" aria-busy={busy}>
            {error && (
              <p role="alert" className="staged-error">
                {t(
                  'Project Health could not read the server report. Check the connection and try again.',
                )}
              </p>
            )}
            <dl>
              {open &&
                rows.map(({ label, state, detail, raw }) => (
                  <div key={label} data-health-state={state}>
                    <dt>
                      {t(label)} <span>{t(stateLabel[state])}</span>
                    </dt>
                    <dd>
                      {detail}
                      {raw && <p className="project-health-doctor">{raw}</p>}
                    </dd>
                  </div>
                ))}
            </dl>
          </div>
          <footer>
            <Button
              label={t('Diagnose again')}
              size="sm"
              variant="secondary"
              onClick={() => setRefresh((value) => value + 1)}
            />
            <Button
              label={t('Diagnostic report')}
              aria-haspopup="dialog"
              size="sm"
              variant="secondary"
              isDisabled={busy}
              onClick={() =>
                setExportData(
                  createDiagnosticReport({
                    server,
                    connection: snapshot.connection,
                    previewConnected,
                    rows,
                    readFailed: error,
                    durationMs: lastCheckMs.current,
                  }),
                )
              }
            />
          </footer>
        </div>
      </dialog>
      {exportData && (
        <DiagnosticReport report={exportData} onClose={() => setExportData(undefined)} />
      )}
    </>
  );
}

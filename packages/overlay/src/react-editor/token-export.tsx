import { ReactDistribution } from './react-distribution.js';
import { zipSync, strToU8 } from 'fflate';
import {
  tokenPackageManifest,
  reactPackageManifest,
  frameworkPackageManifest,
  validateTokenPolicy,
  type ReactPackageReview,
  type TokenPolicy,
  type AuditRules,
  figmaSyncPlan,
} from '@tenaoshi/token-discovery';
import { useEffect, useRef, useState } from 'react';
import type { TokenFile, TokenFormat } from '@tenaoshi/token-discovery';
import { Button } from '@astryxdesign/core/Button';
import type { EditorConfig } from '../editor-html.js';
import { detailError, useMessages } from './language.js';

type Format =
  | TokenFormat
  | 'site'
  | 'library'
  | 'package'
  | 'react-package'
  | 'vue-package'
  | 'svelte-package'
  | 'public-site';
const formats: Record<Format, string> = {
  css: 'CSS Variables',
  site: 'Design system website',
  'public-site': 'Public documentation site',
  library: 'React library starter',
  package: 'npm token package',
  'react-package': 'React component package',
  'vue-package': 'Vue component package',
  'svelte-package': 'Svelte component package',
  tailwind: 'Tailwind CSS v4',
  tailwind3: 'Tailwind CSS v3',
  shadcn: 'shadcn/ui · Tailwind CSS v4',
  dtcg: 'DTCG 2025.10',
  typescript: 'TypeScript',
  figma: 'Figma Variables JSON',
  html: 'HTML catalog',
  catalog: 'Markdown catalog',
  audit: 'Audit rules JSON',
};
export function downloadArchive(name: string, files: TokenFile[]) {
  const zip = zipSync(Object.fromEntries(files.map((file) => [file.name, strToU8(file.content)])));
  downloadBlob(name, new Blob([new Uint8Array(zip)], { type: 'application/zip' }));
}
export function download(file: TokenFile) {
  downloadBlob(file.name, new Blob([file.content], { type: 'text/plain;charset=utf-8' }));
}
function downloadBlob(name: string, blob: Blob) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TokenExport({
  config,
  revision,
  policy,
  stagePolicy,
}: {
  config: EditorConfig;
  revision: string;
  policy: TokenPolicy | null;
  stagePolicy: (next: TokenPolicy | null) => void;
}) {
  const t = useMessages();
  const [format, setFormat] = useState<Format>('css');
  const reactPackage = format === 'react-package';
  const framework =
    format === 'vue-package' ? 'vue' : format === 'svelte-package' ? 'svelte' : undefined;
  const componentPackage = reactPackage || !!framework;
  const isPackage = format === 'package' || componentPackage;
  const [names, setNames] = useState<Record<string, string>>({});
  const packageName =
    names[format] ??
    (framework
      ? 'project-design-' + framework
      : reactPackage
        ? 'project-design-components'
        : 'project-design-tokens');
  const [version, setVersion] = useState('0.1.0');
  const [review, setReview] = useState<ReactPackageReview>();
  const [components, setComponents] = useState<string[]>();
  function selectComponents(names?: string[]) {
    if (framework) setIndex(0);
    setFiles([]);
    setCopied(undefined);
    setError('');
    setComponents(names);
  }
  const [sourceFiles, setFiles] = useState<TokenFile[]>([]);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState<TokenFile>();
  const field = useRef<HTMLTextAreaElement>(null);
  const [policyText, setPolicyText] = useState(policy ? JSON.stringify(policy, null, 2) : '');
  let files = sourceFiles;
  let packageError = '';
  if (isPackage) {
    try {
      const manifest = framework
        ? frameworkPackageManifest(framework, { name: packageName, version })
        : (reactPackage ? reactPackageManifest : tokenPackageManifest)({
            name: packageName,
            version,
          });
      files = sourceFiles.map((f) => (f.name === 'package.json' ? manifest : f));
    } catch (reason) {
      packageError = detailError(String(reason));
    }
  }
  const original = files[index];
  const audit =
    format === 'audit' && original ? (JSON.parse(original.content) as AuditRules) : undefined;
  let file = original;
  let invalid = false;
  let problems: string[] = [];
  if (audit && audit.policy && !policyText.trim()) {
    file = {
      ...original,
      content: JSON.stringify({ ...audit, policy: undefined }, null, 2) + '\n',
    };
  }
  if (audit && policyText.trim()) {
    try {
      const policy = JSON.parse(policyText);
      const rules = { ...audit, policy };
      const result = validateTokenPolicy(rules);
      problems = (result?.violations ?? []).map((v) =>
        v.issue === 'expired' ? v.exception.expires + ' · ' + v.exception.file : v.token,
      );
      file = { ...original, content: JSON.stringify(rules, null, 2) + '\n' };
    } catch {
      invalid = true;
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(config.annotationsUrl!, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'export-tokens', revision, format, components }),
          signal: controller.signal,
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not export tokens.');
        if (!controller.signal.aborted) {
          setFiles(result.files);
          setReview(result.review);
        }
      } catch (reason) {
        if (!controller.signal.aborted)
          setError(reason instanceof Error ? reason.message : 'Could not export tokens.');
      }
    }
    void load();
    return () => controller.abort();
  }, [config.annotationsUrl, config.token, revision, format, components]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(file.content);
      setCopied(file);
    } catch {
      if (field.current?.value === file.content) {
        field.current.focus();
        field.current.select();
      }
    }
  }
  return (
    <div className="token-export">
      <div className="organize-tools">
        <label>
          {t('Format')}
          <select
            aria-label={t('Format')}
            value={format}
            onChange={(e) => {
              if (e.target.value === format) return;
              selectComponents();
              setReview(undefined);
              setIndex(0);
              setFormat(e.target.value as Format);
            }}
          >
            {Object.entries(formats).map(([key, label]) => (
              <option key={key} value={key}>
                {t(label)}
              </option>
            ))}
          </select>
        </label>
        {files.length > 1 && (
          <label>
            {t('File')}
            <select
              aria-label={t('File')}
              value={index}
              onChange={(e) => {
                setIndex(Number(e.target.value));
                setCopied(undefined);
              }}
            >
              {files.map((f, i) => (
                <option key={f.name} value={i}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {isPackage && (
        <div className="organize-tools">
          <label>
            {t('npm package name')}
            <input
              value={packageName}
              maxLength={214}
              onChange={(e) => setNames({ ...names, [format]: e.target.value })}
            />
          </label>
          <label>
            {t('Package version')}
            <input value={version} maxLength={48} onChange={(e) => setVersion(e.target.value)} />
          </label>
        </div>
      )}
      {componentPackage && review && (
        <ReactDistribution
          framework={framework}
          review={review}
          selection={components}
          change={selectComponents}
        />
      )}
      {format === 'library' && (
        <p>
          {t(
            'Copy reviewed components and their dependencies into the starter following README.md.',
          )}
        </p>
      )}
      {format === 'figma' && (
        <>
          <p>{t('For a custom Figma integration. No data is sent to Figma.')}</p>
          {file && <FigmaComparison key={revision} file={file} />}
        </>
      )}
      {audit && (
        <PolicyEditor
          rules={audit}
          text={policyText}
          change={(value) => {
            setCopied(undefined);
            setPolicyText(value);
          }}
          problems={problems}
        />
      )}
      {audit &&
        !invalid &&
        JSON.stringify(policy) !==
          JSON.stringify(policyText.trim() ? JSON.parse(policyText) : null) && (
          <Button
            size="sm"
            label={t('Use policy in draft')}
            onClick={() => stagePolicy(policyText.trim() ? JSON.parse(policyText) : null)}
          />
        )}
      {packageError ? (
        <p role="alert">{packageError}</p>
      ) : invalid ? (
        <p role="alert">
          {t('Invalid policy. Check token names, replacements and exception dates.')}
        </p>
      ) : error ? (
        <p role="alert" className="staged-error">
          {detailError(error)}
        </p>
      ) : componentPackage && review && (!review.eligible.length || components?.length === 0) ? (
        <p role="status">
          {t(
            review.eligible.length
              ? 'Select components to build a package.'
              : framework
                ? 'No supported exported wrappers found.'
                : 'No supported exported React wrappers found.',
          )}
        </p>
      ) : !file ? (
        <p role="status">{t('Reading source…')}</p>
      ) : (
        <>
          <div className="organize-actions">
            <strong>{file.name}</strong>
            {isPackage && (
              <Button
                size="sm"
                label={t('Download npm package ZIP')}
                onClick={() =>
                  downloadArchive(
                    framework
                      ? framework + '-components.zip'
                      : reactPackage
                        ? 'react-components.zip'
                        : 'design-tokens.zip',
                    files,
                  )
                }
              />
            )}
            {format === 'public-site' && (
              <Button
                size="sm"
                label={t('Download public site ZIP')}
                onClick={() => downloadArchive('design-system-site.zip', files)}
              />
            )}
            {format === 'library' && (
              <Button
                size="sm"
                label={t('Download library ZIP')}
                onClick={() => downloadArchive('design-library.zip', files)}
              />
            )}
            <Button
              size="sm"
              variant="secondary"
              label={t(copied?.content === file.content ? 'Copied' : 'Copy')}
              onClick={() => void copy()}
            />
            <Button size="sm" label={t('Download file')} onClick={() => download(file)} />
          </div>
          <textarea
            readOnly
            spellCheck={false}
            ref={field}
            aria-label={t('Export preview')}
            value={file.content}
          />
        </>
      )}
    </div>
  );
}

function FigmaComparison({ file }: { file: TokenFile }) {
  const t = useMessages();
  const [result, setResult] = useState<ReturnType<typeof figmaSyncPlan>>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function compare(source: File) {
    setBusy(true);
    setResult(undefined);
    setError('');
    try {
      if (source.size > 8 * 1024 * 1024) throw Error('Choose a JSON file up to 8 MiB.');
      setResult(figmaSyncPlan(JSON.parse(file.content), JSON.parse(await source.text())));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="figma-comparison">
      <summary>{t('Compare Figma variables')}</summary>
      <label>
        {t('Local variables API response (JSON)')}
        <input
          type="file"
          accept=".json,application/json"
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void compare(f);
            e.target.value = '';
          }}
        />
      </label>
      {error && <p role="alert">{detailError(error)}</p>}
      {result && (
        <>
          <strong>
            {t('Mode value changes')} · {result.changes.length}
          </strong>
          {result.changes.map((row) => (
            <p key={row.name + row.mode}>
              {row.name} · {row.mode}
              <br />
              <code>
                {JSON.stringify(row.before)} → {JSON.stringify(row.after)}
              </code>
            </p>
          ))}
        </>
      )}
    </details>
  );
}

function PolicyEditor({
  rules,
  text,
  change,
  problems,
}: {
  rules: AuditRules;
  text: string;
  change: (text: string) => void;
  problems: string[];
}) {
  const t = useMessages();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [scope, setScope] = useState({ file: '', property: '', reason: '', expires: '' });
  const source = rules.tokens.find((token) => token.name === from);
  let current: TokenPolicy = { naming: 'any', deprecated: {}, exceptions: [] };
  let invalid = false;
  if (text.trim()) {
    try {
      current = JSON.parse(text);
      validateTokenPolicy({ ...rules, policy: current });
    } catch {
      invalid = true;
    }
  }
  function update(patch: Partial<TokenPolicy>) {
    change(JSON.stringify({ ...current, ...patch }, null, 2));
  }
  return (
    <details className="token-policy">
      <summary>{t('Governance rules')}</summary>
      <fieldset disabled={invalid} className="organize-tools">
        <label>
          {t('Naming convention')}
          <select
            value={invalid ? 'any' : current.naming}
            onChange={(e) => update({ naming: e.target.value as TokenPolicy['naming'] })}
          >
            <option value="any">{t('Any')}</option>
            <option value="kebab-case">kebab-case</option>
          </select>
        </label>
        <label>
          {t('Deprecated token')}
          <select
            aria-label={t('Deprecated token')}
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setTo('');
            }}
          >
            <option value="">—</option>
            {rules.tokens
              .filter((row) => !invalid && !Object.values(current.deprecated).includes(row.name))
              .map(({ name }) => (
                <option key={name}>{name}</option>
              ))}
          </select>
        </label>
        <label>
          {t('Replacement token')}
          <select
            aria-label={t('Replacement token')}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          >
            <option value="">—</option>
            {rules.tokens
              .filter(
                (row) =>
                  !invalid &&
                  row.category === source?.category &&
                  row.name !== from &&
                  !current.deprecated[row.name],
              )
              .map(({ name }) => (
                <option key={name}>{name}</option>
              ))}
          </select>
        </label>
        <Button
          size="sm"
          variant="secondary"
          label={t('Mark deprecated')}
          isDisabled={!from || !to || invalid}
          onClick={() => {
            update({ deprecated: { ...current.deprecated, [from]: to } });
            setFrom('');
            setTo('');
          }}
        />
      </fieldset>
      {!invalid &&
        Object.entries(current.deprecated).map(([token, replacement]) => (
          <div className="organize-actions" key={token}>
            <code>
              {token} → {replacement}
            </code>
            <Button
              variant="secondary"
              size="sm"
              label={t('Remove')}
              onClick={() => {
                const deprecated = { ...current.deprecated };
                delete deprecated[token];
                update({
                  deprecated,
                  exceptions: current.exceptions.filter((row) => row.token !== token),
                });
              }}
            />
          </div>
        ))}
      {!invalid && Object.keys(current.deprecated).length > 0 && (
        <details>
          <summary>{t('Temporary exceptions')}</summary>
          {current.exceptions.map((e, i) => (
            <div className="organize-actions" key={i}>
              <code>
                {e.token} · {e.file} · {e.property} · {e.expires}
              </code>{' '}
              {e.reason}
              <Button
                variant="secondary"
                size="sm"
                label={t('Remove')}
                onClick={() =>
                  update({ exceptions: current.exceptions.filter((_, index) => index !== i) })
                }
              />
            </div>
          ))}
          <div className="organize-tools">
            {(['file', 'property', 'reason', 'expires'] as const).map((key) => (
              <label key={key}>
                {t(
                  {
                    file: 'Relative file path',
                    property: 'CSS property',
                    reason: 'Exception reason',
                    expires: 'Valid through (UTC)',
                  }[key],
                )}
                <input
                  type={key === 'expires' ? 'date' : 'text'}
                  value={scope[key]}
                  onChange={(e) => setScope({ ...scope, [key]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <div className="organize-actions">
            {Object.keys(current.deprecated).map((token) => (
              <Button
                key={token}
                size="sm"
                variant="secondary"
                label={t('Allow {0}', token)}
                isDisabled={
                  Object.values(scope).some((v) => !v.trim()) ||
                  scope.expires < new Date().toISOString().slice(0, 10) ||
                  current.exceptions.some(
                    (e) =>
                      e.token === token && e.file === scope.file && e.property === scope.property,
                  )
                }
                onClick={() => update({ exceptions: [...current.exceptions, { token, ...scope }] })}
              />
            ))}
          </div>
        </details>
      )}
      <label>
        {t('Policy JSON')}
        <textarea
          style={{ height: 155 }}
          value={text}
          spellCheck={false}
          onChange={(e) => {
            setFrom('');
            setTo('');
            change(e.target.value);
          }}
        />
      </label>
      {!!problems.length && (
        <p role="alert">
          {t('Naming violations or expired exceptions')}: {problems.join(', ')}
        </p>
      )}
    </details>
  );
}

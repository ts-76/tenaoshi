import { useEffect, useState } from 'react';
import type { SourcePreviewFile } from '@tenaoshi/core';
import type { EditorSession } from './session.js';
import { Comparison } from './css-comparison.js';
import {
  comparisonUrl,
  validPagePath,
  minCustomWidth,
  maxCustomWidth,
  type PageLayout,
} from './responsive-boards.js';
import { useMessages } from './language.js';
import './shared-impact.css';

export type ImpactContext = {
  editor: EditorSession;
  layout: PageLayout | null;
  path: string;
  width: number;
};
export function PageImpact({
  context,
  files,
  dependencyPaths,
}: {
  context: ImpactContext;
  files: SourcePreviewFile[];
  dependencyPaths?: string[];
}) {
  const t = useMessages();
  const patch = files.length === 1 && files[0].impact;
  if (!patch || (!patch.property.startsWith('--') && !/^\.[\w-]+$/.test(patch.selector)))
    return (
      <p>{t('Page comparison needs a single literal change to a shared class or CSS variable.')}</p>
    );
  return (
    <Picker
      key={JSON.stringify(patch)}
      context={context}
      patch={patch}
      dependencyPaths={dependencyPaths}
    />
  );
}
function Picker({
  context: { editor, layout, path, width },
  patch,
  dependencyPaths,
}: {
  context: ImpactContext;
  patch: NonNullable<SourcePreviewFile['impact']>;
  dependencyPaths?: string[];
}) {
  const t = useMessages();
  const [links, setLinks] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [route, setRoute] = useState(validPagePath(path) ? path : '/');
  const [size, setSize] = useState(
    String(Math.max(minCustomWidth, Math.min(width, maxCustomWidth))),
  );
  const [pages, setPages] = useState<PageLayout['pages']>([]);
  useEffect(() => {
    const controller = new AbortController();
    void editor
      .impactPages(controller.signal)
      .then((paths) => {
        if (!controller.signal.aborted) setLinks(paths.filter(validPagePath));
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [editor, path]);
  // Comparison uses only the route and width, even when boards differ in theme or height.
  const boards = new Map<string, PageLayout['pages'][number]>();
  for (const page of layout?.pages ?? []) {
    boards.set(JSON.stringify({ path: page.path, width: page.width }), page);
  }
  const options = [
    ...new Set(
      [
        path,
        ...(dependencyPaths ?? []),
        ...(layout?.pages ?? []).map((p) => p.path),
        ...links,
      ].filter(validPagePath),
    ),
  ];
  const px = Number(size);
  const valid =
    validPagePath(route) && Number.isInteger(px) && px >= minCustomWidth && px <= maxCustomWidth;
  return (
    <section className="page-impact css-comparison">
      <strong>{t('Compare page impact')}</strong>
      <p>
        {t(
          'No automatic visits. Each comparison loads the selected path twice and may repeat app requests. Up to 3 comparisons.',
        )}
      </p>
      <p>
        {t(
          'Candidates come from page boards and local links on this page. Unvisited pages, dynamic states and hidden elements remain unverified.',
        )}
      </p>
      {failed && <p>{t('Could not read page links. Enter a path manually.')}</p>}
      <div className="impact-picker">
        <label>
          {t('Page candidate')}
          <select
            value=""
            onChange={(e) => {
              const candidate = JSON.parse(e.target.value);
              setRoute(candidate.path);
              if (candidate.width) setSize(String(candidate.width));
            }}
          >
            <option value="" disabled>
              {t('Choose a page')}
            </option>
            {Array.from(boards, ([value, page]) => (
              <option key={value} value={value}>
                {page.path} · {page.width}px
              </option>
            ))}
            {options.map((candidate) => (
              <option key={candidate} value={JSON.stringify({ path: candidate })}>
                {candidate}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('Page path')}
          <input value={route} onChange={(e) => setRoute(e.target.value)} />
        </label>
        <label>
          {t('Width (px)')}
          <input
            type="number"
            min={minCustomWidth}
            max={maxCustomWidth}
            value={size}
            onChange={(e) => setSize(e.target.value)}
          />
        </label>
        <button
          type="button"
          disabled={
            !valid || pages.length >= 3 || pages.some((p) => p.path === route && p.width === px)
          }
          onClick={() => setPages([...pages, { path: route, width: px }])}
        >
          {t('Compare page')}
        </button>
      </div>
      {!valid && (
        <p>{t('Enter a local path without a query or hash and a width of 240–4096 px.')}</p>
      )}
      {options.some((candidate) => !pages.some((p) => p.path === candidate)) && (
        <p>
          {t('Not visited')} ·{' '}
          {options.filter((candidate) => !pages.some((p) => p.path === candidate)).join(', ')}
        </p>
      )}
      {pages.map((page) => (
        <section key={JSON.stringify(page)} className="impact-page">
          <strong>
            {page.path} · {page.width}px
          </strong>{' '}
          <button type="button" onClick={() => setPages(pages.filter((p) => p !== page))}>
            {t('Close comparison')}
          </button>
          <Comparison
            measure
            measureCascade={dependencyPaths !== undefined}
            patch={patch}
            url={comparisonUrl(editor.previewUrl, page.path)}
            width={page.width}
          />
        </section>
      ))}
    </section>
  );
}

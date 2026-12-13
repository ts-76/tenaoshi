import { useRef, useState, useLayoutEffect } from 'react';
import {
  minCustomWidth,
  maxCustomWidth,
  maxPages,
  validPageLayout,
  validPagePath,
  type PageLayout,
} from './responsive-boards.js';

export function PageBoards({
  layout,
  path,
  width,
  busy,
  apply,
  cancel,
}: {
  layout: PageLayout | null;
  path: string;
  width: number;
  busy: boolean;
  apply: (value: PageLayout | null) => void;
  cancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);
  const [active, setActive] = useState(layout?.active ?? 0);
  const [pages, setPages] = useState(() =>
    (
      layout?.pages ?? [
        {
          path: validPagePath(path) ? path : '/',
          width: Math.min(maxCustomWidth, Math.max(minCustomWidth, width)),
        },
        { path: '/', width: 390 },
      ]
    ).map((p) => ({ ...p, width: String(p.width) })),
  );
  const draft = { active, pages: pages.map((p) => ({ ...p, width: Number(p.width) })) };
  function move(from: number, to: number) {
    const next = pages.slice();
    next.splice(to, 0, ...next.splice(from, 1));
    setActive(next.indexOf(pages[active]));
    setPages(next);
  }
  return (
    <dialog
      className="staged-dialog page-boards"
      ref={dialog}
      aria-label="Page boards"
      onCancel={cancel}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && validPageLayout(draft)) apply(draft);
        }}
      >
        <header>
          <h2>Page boards</h2>
        </header>
        <section>
          <p>
            Enter app paths such as /pricing without a query or hash. Select a board to edit. Paths,
            widths and order are saved in this browser.
          </p>
          {pages.map((page, i) => {
            const label = 'Board ' + (i + 1);
            return (
              <div className="page-row" key={i}>
                <input
                  type="radio"
                  name="active"
                  aria-label={'Edit ' + label}
                  checked={i === active}
                  onChange={() => setActive(i)}
                />
                <label>
                  Path {i + 1}
                  <input
                    required
                    maxLength={1024}
                    value={page.path}
                    aria-invalid={!validPagePath(page.path)}
                    onChange={(e) =>
                      setPages(pages.map((p, j) => (i === j ? { ...p, path: e.target.value } : p)))
                    }
                  />
                </label>
                <label>
                  Width {i + 1} (px)
                  <input
                    type="number"
                    required
                    min={minCustomWidth}
                    max={maxCustomWidth}
                    value={page.width}
                    onChange={(e) =>
                      setPages(pages.map((p, j) => (i === j ? { ...p, width: e.target.value } : p)))
                    }
                  />
                </label>
                <button
                  type="button"
                  aria-label={'Move ' + label + ' left'}
                  disabled={!i}
                  onClick={() => move(i, i - 1)}
                >
                  ←
                </button>
                <button
                  type="button"
                  aria-label={'Move ' + label + ' right'}
                  disabled={i === pages.length - 1}
                  onClick={() => move(i, i + 1)}
                >
                  →
                </button>
                <button
                  type="button"
                  aria-label={'Remove ' + label}
                  disabled={pages.length <= 2}
                  onClick={() => {
                    const next = pages.filter((_, j) => i !== j);
                    setActive(Math.max(0, next.indexOf(pages[active])));
                    setPages(next);
                  }}
                >
                  ×
                </button>
              </div>
            );
          })}
          {!validPageLayout(draft) && (
            <p role="alert">
              Use a local path starting with / and a whole width of {minCustomWidth}–
              {maxCustomWidth} px.
            </p>
          )}
          <button
            type="button"
            disabled={pages.length >= maxPages}
            onClick={() => setPages([...pages, { path: '/', width: '768' }])}
          >
            Add board
          </button>
        </section>
        <footer>
          {layout && (
            <button type="button" disabled={busy} onClick={() => apply(null)}>
              Exit page boards
            </button>
          )}
          <button type="button" onClick={cancel}>
            Cancel
          </button>
          <button disabled={busy || !validPageLayout(draft)}>Apply boards</button>
        </footer>
      </form>
    </dialog>
  );
}

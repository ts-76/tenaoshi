import { useRef, useState, useLayoutEffect } from 'react';
import {
  minCustomWidth,
  maxCustomWidth,
  maxPages,
  minBoardHeight,
  maxBoardHeight,
  type PageBoard,
  type BoardScheme,
  validPageLayout,
  validPagePath,
  type PageLayout,
} from './responsive-boards.js';

export function PageBoards({
  layout,
  path,
  width,
  height,
  busy,
  apply,
  cancel,
}: {
  layout: PageLayout | null;
  path: string;
  width: number;
  height: number;
  busy: boolean;
  apply: (value: PageLayout | null) => void;
  cancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);
  const nextBoardId = useRef(maxPages);
  const focusBoardId = useRef<number | null>(null);
  const [active, setActive] = useState(layout?.active ?? 0);
  function fields(p: PageBoard, id: number) {
    return {
      ...p,
      id,
      width: String(p.width),
      height: String(p.height ?? Math.min(maxBoardHeight, Math.max(minBoardHeight, height))),
      scheme: p.scheme ?? ('system' as BoardScheme),
    };
  }
  const [pages, setPages] = useState(() =>
    (
      layout?.pages ?? [
        {
          path: validPagePath(path) ? path : '/',
          width: Math.min(maxCustomWidth, Math.max(minCustomWidth, width)),
        },
        { path: '/', width: 390 },
      ]
    ).map(fields),
  );
  useLayoutEffect(() => {
    const id = focusBoardId.current;
    if (id === null) return;
    focusBoardId.current = null;
    dialog.current?.querySelector<HTMLInputElement>(`[data-board-id="${id}"]`)?.focus();
  }, [pages]);
  const draft = {
    active,
    pages: pages.map(({ id: _id, ...p }) => ({
      ...p,
      width: Number(p.width),
      height: Number(p.height),
    })),
  };
  function move(from: number, to: number) {
    const next = pages.slice();
    next.splice(to, 0, ...next.splice(from, 1));
    focusBoardId.current = pages[from].id;
    setActive(next.indexOf(pages[active]));
    // Reorder the page content while keeping manually placed slots in place.
    setPages(next.map((page, i) => ({ ...page, x: pages[i].x, y: pages[i].y })));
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
            Enter app paths such as /pricing without a query or hash. Select a board to edit. Board
            settings are saved for this project in this browser. Drag the dotted handle or use its
            arrow keys to move a board.
          </p>
          <p>
            Appearance sets the browser preference for each preview. Apps with fixed colors or their
            own theme settings may look unchanged.
          </p>
          {pages.map((page, i) => {
            const label = 'Board ' + (i + 1);
            return (
              <div className="page-row" key={page.id}>
                <input
                  type="radio"
                  name="active"
                  data-board-id={page.id}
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
                <label>
                  Height {i + 1} (px)
                  <input
                    type="number"
                    required
                    min={minBoardHeight}
                    max={maxBoardHeight}
                    value={page.height}
                    onChange={(e) =>
                      setPages(
                        pages.map((p, j) => (i === j ? { ...p, height: e.target.value } : p)),
                      )
                    }
                  />
                </label>
                <label>
                  Appearance {i + 1}
                  <select
                    value={page.scheme}
                    onChange={(e) =>
                      setPages(
                        pages.map((p, j) =>
                          i === j ? { ...p, scheme: e.target.value as BoardScheme } : p,
                        ),
                      )
                    }
                  >
                    <option value="system">System</option>
                    <option value="light">Light</option>
                    <option value="dark">Dark</option>
                  </select>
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
                    focusBoardId.current = next[Math.min(i, next.length - 1)].id;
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
              {maxCustomWidth} px and height of {minBoardHeight}–{maxBoardHeight} px.
            </p>
          )}
          <button
            type="button"
            disabled={pages.length >= maxPages}
            onClick={() =>
              setPages([...pages, fields({ path: '/', width: 768 }, nextBoardId.current++)])
            }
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
          <button type="submit" disabled={busy || !validPageLayout(draft)}>
            Apply boards
          </button>
        </footer>
      </form>
    </dialog>
  );
}

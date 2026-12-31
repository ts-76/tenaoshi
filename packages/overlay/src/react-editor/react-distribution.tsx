import type { ReactPackageReview } from '@tenaoshi/token-discovery';
import { useMessages } from './language.js';

const reasons = {
  private: 'Not exported',
  name: 'Unsupported export name',
  duplicate: 'Duplicate export name',
  element: 'Unsupported root element',
  props: 'Props are not forwarded',
  styles: 'Unsupported style or source',
  behavior: 'Additional behavior or attributes',
};

export function ReactDistribution({
  framework,
  review,
  selection,
  change,
}: {
  framework?: 'vue' | 'svelte';
  review: ReactPackageReview;
  selection: string[] | undefined;
  change: (names: string[]) => void;
}) {
  const t = useMessages();
  const names = review.eligible.map((item) => item.name);
  const selected = new Set(selection ?? names);
  return (
    <section>
      <strong>
        {t(
          framework === 'vue'
            ? 'Vue 3.3+ · Selected {0}/{1}'
            : framework === 'svelte'
              ? 'Svelte 5.16+ · Selected {0}/{1}'
              : 'React 18+ · Selected {0}/{1}',
          selected.size,
          names.length,
        )}
      </strong>
      {names.length > 0 && (
        <>
          <div className="organize-actions">
            <button
              type="button"
              disabled={names.every((name) => selected.has(name)) && selected.size === names.length}
              onClick={() => change(names)}
            >
              {t('Select eligible components')}
            </button>
            <button type="button" disabled={!selected.size} onClick={() => change([])}>
              {t('Clear component selection')}
            </button>
          </div>
          <ul className="organize-list">
            {review.eligible.map(({ name, file, classes, variables }) => (
              <li key={name}>
                <label>
                  <input
                    type="checkbox"
                    aria-label={t('Include {0}', name)}
                    checked={selected.has(name)}
                    onChange={(e) =>
                      change(
                        names.filter((key) =>
                          key === name ? e.target.checked : selected.has(key),
                        ),
                      )
                    }
                  />
                  {name} · {file}
                </label>
                {classes && <div>{t('Supply class styles')}</div>}
                {!!variables.length && (
                  <div>{t('External CSS variables · {0}', variables.join(', '))}</div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {!!review.omitted.length && (
        <details>
          <summary>{t('Omitted components · {0}', review.omitted.length)}</summary>
          <ul className="organize-list">
            {review.omitted.map(({ name, file, reason, dependencies }) => (
              <li key={JSON.stringify([file, name])}>
                {name} · {file} · {t(reasons[reason])}
                {!!dependencies.length && (
                  <div>{t('Dependencies · {0}', dependencies.join(', '))}</div>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

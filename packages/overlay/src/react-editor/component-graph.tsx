import { useMemo, useState } from 'react';
import {
  componentDependencyGraph,
  type ComponentCatalog,
  type ComponentDoc,
} from '@tenaoshi/token-discovery';
import { useMessages } from './language.js';

export function ComponentGraph({
  catalog,
  doc,
  navigate,
}: {
  catalog: ComponentCatalog;
  doc: ComponentDoc;
  navigate: (target: ComponentDoc) => void;
}) {
  const t = useMessages();
  const graph = useMemo(() => componentDependencyGraph(catalog, doc), [catalog, doc]);
  const [count, setCount] = useState(20);
  const groups = [
    ['Renders', graph.dependencies],
    ['Direct consumers', graph.consumers],
    ['Indirect consumers', graph.indirectConsumers],
  ] as const;
  return (
    <details className="component-graph">
      <summary>
        {t('Component dependencies')} · {doc.name}
      </summary>
      {graph.limited && <p>{t('Partial scan')}</p>}
      {graph.cycle && <p>{t('Circular reference')}</p>}
      {groups.map(([label, items]) => (
        <div key={label}>
          <strong>
            {t(label)} · {items.length}
          </strong>
          {items.length > 0 && (
            <ul className="organize-list">
              {items.slice(0, count).map((item) => (
                <li key={JSON.stringify([item.file, item.name])}>
                  <button
                    type="button"
                    onClick={() => {
                      const target = catalog.components.find(
                        (d) => d.name === item.name && d.file === item.file,
                      );
                      if (target) {
                        setCount(20);
                        navigate(target);
                      }
                    }}
                  >
                    {item.name}
                  </button>
                  <small>
                    {item.file}:{item.line}:{item.column} ·{' '}
                    {item.depth > 1 ? t('{0} hops', item.depth) : '×' + item.uses}
                  </small>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
      {groups.some(([, items]) => items.length > count) && (
        <button type="button" onClick={() => setCount(count + 20)}>
          {t('Show more components')}
        </button>
      )}
    </details>
  );
}

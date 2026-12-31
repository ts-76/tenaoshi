import {
  LayoutDashboard,
  ScanSearch,
  ChartColumn,
  SwatchBook,
  Boxes,
  History,
  ListChecks,
  Replace,
  Download,
} from 'lucide-react';
import { useMessages } from './language.js';
import './token-workspace.css';

const pages = [
  ['dashboard', 'Dashboard', LayoutDashboard],
  ['discover', 'Discover', ScanSearch],
  ['analyze', 'Analyze', ChartColumn],
  ['organize', 'Organize', SwatchBook],
  ['components', 'Component catalog', Boxes],
  ['history', 'History', History],
  ['Audit', 'Audit', ListChecks],
  ['Migrate', 'Migrate', Replace],
  ['Export', 'Export', Download],
] as const;
export type WorkspacePage = (typeof pages)[number][0];

export function WorkspaceNav({
  current,
  count,
  dirty,
  disabled,
  select,
}: {
  current: WorkspacePage;
  count: number;
  dirty: boolean;
  disabled: boolean;
  select: (page: WorkspacePage) => void;
}) {
  const t = useMessages();
  const locked = !count || dirty;
  const reason = t('Save a draft to use Audit, Migrate and Export.');
  return (
    <nav className="workspace-nav" aria-label={t('Design system')}>
      <strong>{t('Design system')}</strong>
      {pages.map(([id, label, Icon]) => {
        const requiresDraft = id === 'Audit' || id === 'Migrate' || id === 'Export';
        return (
          <button
            type="button"
            key={id}
            aria-label={t('Workspace') + ' · ' + t(label)}
            aria-current={current === id ? 'page' : undefined}
            disabled={disabled || (requiresDraft && locked)}
            title={requiresDraft && locked ? reason : undefined}
            onClick={() => {
              if (current !== id) select(id);
            }}
          >
            <Icon aria-hidden size={16} />
            <span>{t(label)}</span>
            {id === 'organize' && (
              <small>
                {count}
                {dirty ? ' *' : ''}
              </small>
            )}
          </button>
        );
      })}
      {locked && <p>{reason}</p>}
    </nav>
  );
}

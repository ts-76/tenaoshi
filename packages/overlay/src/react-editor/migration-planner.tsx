import { DesignWorkspace, type WorkspaceProps } from './design-workspace.js';
import { useMemo, useState } from 'react';
import {
  compareMigrationPlans,
  parseMigrationPlan,
  type SavedMigrationPlan,
  planDesignMigration,
  type ComponentCatalog,
  type TokenDashboard,
  type DesignMigrationTask,
} from '@tenaoshi/token-discovery';
import { useMessages } from './language.js';
import { download } from './token-export.js';

const labels = {
  replace: 'Replace deprecated component',
  tokens: 'Review token coverage',
  organize: 'Organize literal values',
  consolidate: 'Review consolidation',
};
function location(site: { file: string; line: number; column: number }) {
  return [site.file, site.line, site.column].join(':');
}
function target(task: DesignMigrationTask) {
  switch (task.kind) {
    case 'replace':
      return task.component.name + ' → ' + task.replacement + ' · ' + location(task.firstUse);
    case 'consolidate':
      return (
        task.left.name +
        ' · ' +
        location(task.left) +
        ' ↔ ' +
        task.right.name +
        ' · ' +
        location(task.right)
      );
    case 'tokens':
      return task.file;
    case 'organize':
      return '';
  }
}
export function MigrationPlanner({
  catalog,
  summary,
  text,
  restoreRules,
  context,
}: {
  catalog: ComponentCatalog;
  summary: TokenDashboard;
  context: WorkspaceProps;
  text: string;
  restoreRules: (text: string) => void;
}) {
  const t = useMessages();
  const [open, setOpen] = useState(false);
  const [workspace, setWorkspace] = useState(context.workspace);
  const [baseline, setBaseline] = useState<SavedMigrationPlan | undefined>(workspace?.plan);
  const [imported, setImported] = useState(false);
  const [failure, setFailure] = useState(false);
  const [loading, setLoading] = useState(false);
  const [marks, setMarks] = useState(new Map<string, boolean>());
  async function restore(file: File) {
    setLoading(true);
    try {
      if (file.size > 4 * 1024 * 1024) throw Error();
      const saved = parseMigrationPlan(JSON.parse(await file.text()));
      if (saved.rules) restoreRules(JSON.stringify(saved.rules, null, 2));
      setBaseline(saved);
      setImported(true);
      setMarks(new Map());
      setFailure(false);
    } catch {
      setFailure(true);
    } finally {
      setLoading(false);
    }
  }
  const plan = useMemo(() => {
    if (!open) return null;
    try {
      const rules = JSON.parse(text);
      const result = planDesignMigration(catalog, summary, rules);
      const saved: SavedMigrationPlan = {
        kind: 'tenaoshi-migration-plan',
        version: 1,
        ...result,
        rules,
        tasks: result.tasks.map((item) => ({ ...item, reviewed: false })),
      };
      const diff = baseline && compareMigrationPlans(baseline, saved);
      return { ...result, saved, diff };
    } catch {
      return null;
    }
  }, [catalog, summary, text, open, baseline]);
  const tasks =
    plan?.tasks.map((task, i) => ({
      ...task,
      reviewed:
        marks.get(JSON.stringify(task)) ?? !!plan.diff?.reviewed.includes(plan.saved.tasks[i]),
    })) ?? [];
  return (
    <details className="migration-planner" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t('Migration plan')}</summary>
      {open && (
        <>
          <label>
            {t('Restore migration plan')}
            <input
              type="file"
              accept=".json,application/json"
              disabled={loading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void restore(file);
              }}
            />
          </label>
          {failure ? (
            <p role="alert">{t('Invalid migration plan.')}</p>
          ) : (
            imported && <p role="status">{t('Restored migration plan')}</p>
          )}
          {plan?.diff &&
            (
              [
                ['New tasks', plan.diff.added],
                ['Changed tasks', plan.diff.changed],
                ['Resolved tasks', plan.diff.resolved],
                ['Unverified tasks', plan.diff.unverified],
              ] as const
            ).map(([label, items]) => (
              <details key={label}>
                <summary>
                  {t(label)} · {items.length}
                </summary>
                <ul className="organize-list">
                  {items.map((item, i) => (
                    <li key={i}>
                      {t(labels[item.kind])} · {target(item)} · {item.count}
                    </li>
                  ))}
                </ul>
              </details>
            ))}
        </>
      )}
      {open &&
        (!plan ? (
          <p role="alert">{t('Check component rules to build a plan.')}</p>
        ) : (
          <>
            <DesignWorkspace
              context={{ ...context, workspace }}
              catalog={catalog}
              current={{ ...plan.saved, tasks }}
              onSaved={(saved) => {
                if (saved.plan.rules) restoreRules(JSON.stringify(saved.plan.rules, null, 2));
                setWorkspace(saved);
                setBaseline(saved.plan);
                setMarks(new Map());
                setImported(false);
              }}
            />
            {plan.limited && <p>{t('Partial scan')}</p>}
            <button
              type="button"
              onClick={() =>
                download({
                  name: 'migration-plan.json',
                  content: JSON.stringify({ ...plan.saved, tasks }, null, 2) + '\n',
                })
              }
            >
              {t('Download migration plan')}
            </button>
            {!tasks.length ? (
              <p>{t('No migration tasks.')}</p>
            ) : (
              <>
                <p>
                  {t(
                    'Reviewed · {0}/{1}',
                    tasks.filter((task) => task.reviewed).length,
                    tasks.length,
                  )}
                </p>
                <ol className="organize-list">
                  {plan.tasks.map((task, i) => {
                    const id = JSON.stringify(task);
                    return (
                      <li key={id}>
                        <label>
                          <input
                            type="checkbox"
                            checked={tasks[i].reviewed}
                            onChange={(event) => {
                              setMarks(new Map(marks).set(id, event.target.checked));
                            }}
                          />
                          P{task.priority} · {t(labels[task.kind])}
                          <code>{target(task)}</code>
                          <small>
                            {task.kind === 'tokens' || task.kind === 'organize'
                              ? t('Uncovered values · {0}', task.count)
                              : t('Template references') + ' · ' + task.count}
                          </small>
                        </label>
                      </li>
                    );
                  })}
                </ol>
              </>
            )}
          </>
        ))}
    </details>
  );
}

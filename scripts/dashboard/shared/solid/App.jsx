import { createSignal } from 'solid-js';
import Overview from './Overview';
import { filters, projects, visibleProjects } from './projects';
import './style.css';
export default function App() {
  const [filter, setFilter] = createSignal('すべて');
  const [query, setQuery] = createSignal('');
  const shown = () => visibleProjects(query(), filter());
  return (
    <div class="layout">
      <aside>
        <div class="brand">
          <span>◆</span> Studio Board
        </div>
        <a href="#projects">プロジェクト</a>
        <a href="#overview">概要</a>
      </aside>
      <main>
        <Overview />
        <section class="stats" aria-label="進捗の集計">
          <article>
            <span>全プロジェクト</span>
            <strong>{projects.length}</strong>
          </article>
          <article>
            <span>進行中</span>
            <strong>{projects.filter((p) => p.progress < 100).length}</strong>
          </article>
          <article>
            <span>完了</span>
            <strong>{projects.filter((p) => p.progress === 100).length}</strong>
          </article>
        </section>
        <section class="panel" id="projects">
          <div class="toolbar">
            <h2>プロジェクト</h2>
            <input
              aria-label="プロジェクト名で検索"
              placeholder="プロジェクト名で検索"
              value={query()}
              onInput={(e) => setQuery(e.target.value)}
            />
          </div>
          <div class="filters">
            {filters.map((value) => (
              <button aria-pressed={filter() === value} onClick={() => setFilter(value)}>
                {value}
              </button>
            ))}
          </div>
          <div class="scroll">
            <table>
              <thead>
                <tr>
                  <th>プロジェクト名</th>
                  <th>担当</th>
                  <th>進捗</th>
                  <th>期限</th>
                </tr>
              </thead>
              <tbody>
                {shown().map((p) => (
                  <tr>
                    <td>
                      <b>{p.name}</b>
                      <small>{p.team}</small>
                    </td>
                    <td>
                      <span class="avatar">{p.initials}</span>
                    </td>
                    <td>
                      <div class="progress">
                        <progress max="100" value={p.progress} aria-label={p.name + 'の進捗'} />
                        <span>{p.progress}%</span>
                      </div>
                    </td>
                    <td>{p.due}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {shown().length === 0 && <p class="empty">一致するプロジェクトがありません。</p>}
        </section>
      </main>
    </div>
  );
}

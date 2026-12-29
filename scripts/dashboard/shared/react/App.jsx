import React, { useState } from 'react';
import Overview from './Overview';
import { filters, projects, visibleProjects } from './projects';
import './style.css';
export default function App() {
  const [filter, setFilter] = useState('すべて');
  const [query, setQuery] = useState('');
  const shown = visibleProjects(query, filter);
  return (
    <div className="layout">
      <aside>
        <div className="brand">
          <span>◆</span> Studio Board
        </div>
        <a href="#projects">プロジェクト</a>
        <a href="#overview">概要</a>
      </aside>
      <main>
        <Overview />
        <section className="stats" aria-label="進捗の集計">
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
        <section className="panel" id="projects">
          <div className="toolbar">
            <h2>プロジェクト</h2>
            <input
              aria-label="プロジェクト名で検索"
              placeholder="プロジェクト名で検索"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="filters">
            {filters.map((value) => (
              <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>
                {value}
              </button>
            ))}
          </div>
          <div className="scroll">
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
                {shown.map((p) => (
                  <tr key={p.name}>
                    <td>
                      <b>{p.name}</b>
                      <small>{p.team}</small>
                    </td>
                    <td>
                      <span className="avatar">{p.initials}</span>
                    </td>
                    <td>
                      <div className="progress">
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
          {shown.length === 0 && <p className="empty">一致するプロジェクトがありません。</p>}
        </section>
      </main>
    </div>
  );
}

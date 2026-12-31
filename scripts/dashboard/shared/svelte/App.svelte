<script>
  import Overview from './Overview.svelte';
  import { filters, projects, visibleProjects } from './projects.js';
  import './style.css';
  let filter = $state('すべて');
  let query = $state('');
  const shown = $derived(visibleProjects(query, filter));
</script>

<div class="layout">
  <aside>
    <div class="brand"><span>◆</span> Studio Board</div>
    <a href="#projects">プロジェクト</a><a href="#overview">概要</a>
  </aside>
  <main>
    <Overview />
    <section class="stats" aria-label="進捗の集計">
      <article><span>全プロジェクト</span><strong>{projects.length}</strong></article>
      <article>
        <span>進行中</span><strong>{projects.filter((p) => p.progress < 100).length}</strong>
      </article>
      <article>
        <span>完了</span><strong>{projects.filter((p) => p.progress === 100).length}</strong>
      </article>
    </section>
    <section class="panel" id="projects">
      <div class="toolbar">
        <h2>プロジェクト</h2>
        <input
          bind:value={query}
          aria-label="プロジェクト名で検索"
          placeholder="プロジェクト名で検索"
        />
      </div>
      <div class="filters">
        {#each filters as value}
          <button aria-pressed={filter === value} onclick={() => (filter = value)}>{value}</button>
        {/each}
      </div>
      <div class="scroll">
        <table>
          <thead>
            <tr><th>プロジェクト名</th><th>担当</th><th>進捗</th><th>期限</th></tr>
          </thead><tbody>
            {#each shown as p (p.name)}
              <tr>
                <td><b>{p.name}</b><small>{p.team}</small></td><td>
                  <span class="avatar">{p.initials}</span>
                </td><td>
                  <div class="progress">
                    <progress max="100" value={p.progress} aria-label={p.name + 'の進捗'}></progress><span>
                      {p.progress}%
                    </span>
                  </div>
                </td><td>{p.due}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if shown.length === 0}<p class="empty">一致するプロジェクトがありません。</p>{/if}
    </section>
  </main>
</div>

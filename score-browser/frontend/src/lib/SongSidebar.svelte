<script lang="ts">
  import { applyBoard, type BoardState, type SongSummary } from './api';

  interface Props {
    songs: SongSummary[];
    board: BoardState;
    viewKey: string;
    root: string;
    loadedAt: Date | null;
    onViewChange: (key: string) => void;
    onBoardChange?: (board: BoardState | undefined) => void;
  }

  let { songs, board, viewKey, root, loadedAt, onViewChange, onBoardChange }: Props = $props();

  let listBusy = $state(false);
  let listError = $state('');
  let creating = $state(false);
  let newListName = $state('');
  let renamingKey = $state('');
  let renameValue = $state('');
  let deletingKey = $state('');

  function statusOf(song: SongSummary): string {
    const value = board.status?.[song.name];
    return typeof value === 'string' && value ? value : 'inbox';
  }

  const counts = $derived.by(() => {
    const out = { all: songs.length, inbox: 0, ready: 0, archive: 0 };
    for (const song of songs) {
      const status = statusOf(song);
      if (status === 'ready') out.ready += 1;
      else if (status === 'archive') out.archive += 1;
      else out.inbox += 1;
    }
    return out;
  });

  const lists = $derived.by(() => {
    const names = new Set(songs.map((song) => song.name));
    const raw = board.lists ?? {};
    return Object.entries(raw)
      .map(([name, items]) => ({
        name,
        count: Array.isArray(items)
          ? items.filter((item): item is string => typeof item === 'string' && names.has(item))
              .length
          : 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  });

  async function runListOp(body: Record<string, unknown>): Promise<BoardState | null> {
    if (listBusy) return null;
    listBusy = true;
    listError = '';
    try {
      const res = await applyBoard(body);
      if (res.ok === false) throw new Error(res.error || '歌单没写进去');
      onBoardChange?.(res.board);
      return res.board ?? null;
    } catch (e) {
      listError = e instanceof Error ? e.message : String(e);
      return null;
    } finally {
      listBusy = false;
    }
  }

  async function submitCreate(): Promise<void> {
    const name = newListName.trim();
    if (!name) {
      listError = '歌单名不能为空';
      return;
    }
    const next = await runListOp({ op: 'list-create', list: name });
    if (!next) return;
    newListName = '';
    creating = false;
  }

  function startRename(name: string): void {
    if (listBusy) return;
    renamingKey = name;
    renameValue = name;
    deletingKey = '';
    listError = '';
  }

  async function submitRename(): Promise<void> {
    const from = renamingKey;
    const to = renameValue.trim();
    const wasViewing = viewKey === `list:${from}`;
    if (!from) return;
    if (!to) {
      listError = '歌单名不能为空';
      return;
    }
    if (to === from) {
      renamingKey = '';
      return;
    }
    const next = await runListOp({ op: 'list-rename', list: from, to });
    if (!next) return;
    renamingKey = '';
    if (wasViewing) onViewChange(`list:${to}`);
  }

  function requestDelete(name: string): void {
    if (listBusy) return;
    deletingKey = deletingKey === name ? '' : name;
    renamingKey = '';
    listError = '';
  }

  async function confirmDelete(name: string): Promise<void> {
    const ok = await runListOp({ op: 'list-delete', list: name });
    if (ok) deletingKey = '';
  }
</script>

<aside class="sidebar" aria-label="视图与工作区">
  <nav class="sidebar-nav" aria-label="视图与工作区">
    <h4>工作区</h4>
    <button
      class="navrow"
      class:on={viewKey === 'all'}
      type="button"
      aria-current={viewKey === 'all' ? 'page' : undefined}
      onclick={() => onViewChange('all')}
    >
      <span class="nm">全部</span>
      <span class="c">{counts.all}</span>
    </button>
    <button
      class="navrow"
      class:on={viewKey === 'inbox'}
      type="button"
      aria-current={viewKey === 'inbox' ? 'page' : undefined}
      onclick={() => onViewChange('inbox')}
    >
      <span class="nm">待整理</span>
      <span class="c">{counts.inbox}</span>
    </button>
    <button
      class="navrow"
      class:on={viewKey === 'ready'}
      type="button"
      aria-current={viewKey === 'ready' ? 'page' : undefined}
      onclick={() => onViewChange('ready')}
    >
      <span class="nm">已就绪</span>
      <span class="c">{counts.ready}</span>
    </button>
    <button
      class="navrow"
      class:on={viewKey === 'archive'}
      type="button"
      aria-current={viewKey === 'archive' ? 'page' : undefined}
      onclick={() => onViewChange('archive')}
    >
      <span class="nm">已归档</span>
      <span class="c">{counts.archive}</span>
    </button>

    <div class="nav-head-row">
      <h4>我的歌单</h4>
      <button
        class="nav-add-btn"
        type="button"
        disabled={listBusy}
        title="新建歌单"
        aria-label="新建歌单"
        onclick={() => {
          creating = !creating;
          newListName = '';
          renamingKey = '';
          deletingKey = '';
          listError = '';
        }}
      >＋</button>
    </div>
    {#if creating}
      <div class="nav-form">
        <input
          type="text"
          aria-label="新歌单名"
          placeholder="新歌单名"
          maxlength="60"
          bind:value={newListName}
          disabled={listBusy}
          onkeydown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void submitCreate();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              creating = false;
              newListName = '';
              listError = '';
            }
          }}
        />
        <div class="nav-form-actions">
          <button class="btn btn-primary btn-small" type="button" disabled={listBusy || !newListName.trim()} onclick={() => void submitCreate()}>
            新建
          </button>
          <button class="btn btn-secondary btn-small" type="button" disabled={listBusy} onclick={() => { creating = false; newListName = ''; listError = ''; }}>
            取消
          </button>
        </div>
      </div>
    {/if}
    {#if listError}
      <div class="nav-error" role="alert">{listError}</div>
    {/if}
    {#if lists.length > 0}
      {#each lists as list (list.name)}
        {@const key = `list:${list.name}`}
        {#if renamingKey === list.name}
          <div class="nav-form">
            <input
              type="text"
              aria-label={`重命名歌单 ${list.name}`}
              maxlength="60"
              bind:value={renameValue}
              disabled={listBusy}
              onkeydown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void submitRename();
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  renamingKey = '';
                  listError = '';
                }
              }}
            />
            <div class="nav-form-actions">
              <button class="btn btn-primary btn-small" type="button" disabled={listBusy || !renameValue.trim()} onclick={() => void submitRename()}>
                保存
              </button>
              <button class="btn btn-secondary btn-small" type="button" disabled={listBusy} onclick={() => { renamingKey = ''; listError = ''; }}>
                取消
              </button>
            </div>
          </div>
        {:else}
          <div class="navrow listrow" class:on={viewKey === key}>
            <button
              class="listrow-main"
              type="button"
              aria-current={viewKey === key ? 'page' : undefined}
              title={list.name}
              onclick={() => onViewChange(key)}
            >
              <span class="nm">{list.name}</span>
              <span class="c">{list.count}</span>
            </button>
            <span class="listrow-ops">
              <button
                type="button"
                title="重命名歌单"
                aria-label={`重命名歌单 ${list.name}`}
                disabled={listBusy}
                onclick={() => startRename(list.name)}
              >✎</button>
              <button
                type="button"
                title="删除歌单（歌还在库里）"
                aria-label={`删除歌单 ${list.name}`}
                disabled={listBusy}
                onclick={() => requestDelete(list.name)}
              >×</button>
            </span>
          </div>
        {/if}
        {#if deletingKey === list.name}
          <div class="nav-confirm" role="alertdialog" aria-label={`确认删除歌单 ${list.name}`}>
            <span>删掉歌单「{list.name}」？只是删掉这个单子，歌还在曲库里。</span>
            <div class="nav-form-actions">
              <button class="btn btn-primary danger-primary btn-small" type="button" disabled={listBusy} onclick={() => void confirmDelete(list.name)}>
                确认删除
              </button>
              <button class="btn btn-secondary btn-small" type="button" disabled={listBusy} onclick={() => { deletingKey = ''; }}>
                取消
              </button>
            </div>
          </div>
        {/if}
      {/each}
    {:else if !creating}
      <div class="navnote">暂无歌单</div>
    {/if}
  </nav>

  <div class="sidebar-foot">
    <button
      class="navrow settings-row"
      class:on={viewKey === 'settings'}
      type="button"
      aria-current={viewKey === 'settings' ? 'page' : undefined}
      onclick={() => onViewChange('settings')}
    >
      <span class="nm">⚙ 设置</span>
    </button>
    <div class="root-line" title={root}>
      <span class="root-label">曲库</span>
      <span class="root-path">{root || '—'}</span>
    </div>
    <div class="foot-row">
      <span class="foot-note">
        {loadedAt
          ? `更新于 ${loadedAt.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
          : '未连接'}
      </span>
      <a class="old-link" href="/">旧界面</a>
    </div>
  </div>
</aside>
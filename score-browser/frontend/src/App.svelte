<script lang="ts">
  import { onMount, tick } from 'svelte';
  import {
    loadSong,
    loadSongs,
    ping,
    type BoardState,
    type PlayerContext,
    type SongDetail,
    type SongSummary,
  } from './lib/api';
  import { errorMessage, songTitleFromName } from './lib/format';
  import { playback } from './lib/playback.svelte';
  import { readUrlState, writeUrlState } from './lib/urlState';
  import LibraryView from './lib/LibraryView.svelte';
  import PlayerBar from './lib/PlayerBar.svelte';
  import SettingsView from './lib/SettingsView.svelte';
  import SongSidebar from './lib/SongSidebar.svelte';
  import SongView from './lib/SongView.svelte';

  const initialUrl = readUrlState();

  let songs = $state<SongSummary[]>([]);
  let board = $state<BoardState>({ status: {}, lists: {}, notes: {}, info: {} });
  let features = $state<string[]>([]);
  let root = $state('');
  let loading = $state(true);
  let error = $state('');
  let loadedAt = $state<Date | null>(null);
  let viewKey = $state('all');
  let contentEl = $state<HTMLDivElement | null>(null);

  let selectedName = $state<string | null>(initialUrl.song);
  let detail = $state<SongDetail | null>(null);
  let detailLoading = $state(Boolean(initialUrl.song));
  let detailError = $state('');
  let playerCtx = $state<PlayerContext | null>(null);
  let libraryOrder = $state<string[]>([]);
  let autoPlayRequest = $state(false);

  let loadSeq = 0;

  function normalizeBoard(raw: unknown): BoardState {
    const source = (raw && typeof raw === 'object' ? raw : {}) as Partial<BoardState>;
    const status: Record<string, string> = {};
    if (source.status && typeof source.status === 'object') {
      for (const [key, value] of Object.entries(source.status)) {
        if (typeof value === 'string' && value) status[key] = value;
      }
    }
    const lists: Record<string, string[]> = {};
    if (source.lists && typeof source.lists === 'object') {
      for (const [key, value] of Object.entries(source.lists)) {
        if (Array.isArray(value)) {
          lists[key] = value.filter((item): item is string => typeof item === 'string');
        }
      }
    }
    const notes =
      source.notes && typeof source.notes === 'object'
        ? (source.notes as Record<string, unknown>)
        : {};
    const info =
      source.info && typeof source.info === 'object'
        ? (source.info as Record<string, unknown>)
        : {};
    return { status, lists, notes, info };
  }

  const currentSummary = $derived(
    selectedName ? (songs.find((song) => song.name === selectedName) ?? null) : null,
  );
  const topbarTitle = $derived(
    detail?.title
      || currentSummary?.title
      || (selectedName ? songTitleFromName(selectedName) : ''),
  );

  const visibleSongs = $derived.by(() => {
    if (viewKey === 'all') return songs;
    if (viewKey.startsWith('list:')) {
      const listName = viewKey.slice('list:'.length);
      const names = new Set(board.lists[listName] ?? []);
      return songs.filter((song) => names.has(song.name));
    }
    return songs.filter((song) => {
      const value = board.status[song.name];
      const status = typeof value === 'string' && value ? value : 'inbox';
      return status === viewKey;
    });
  });

  const viewLabel = $derived.by(() => {
    if (viewKey === 'all') return '全部';
    if (viewKey === 'inbox') return '待整理';
    if (viewKey === 'ready') return '已就绪';
    if (viewKey === 'archive') return '已归档';
    if (viewKey.startsWith('list:')) return `歌单 · ${viewKey.slice('list:'.length)}`;
    return '全部';
  });

  async function refresh(force = false): Promise<void> {
    loading = true;
    error = '';
    try {
      const info = await ping();
      if (info.app !== 'jianpu-craft') {
        throw new Error('当前端口不是 Jianpu Craft 服务');
      }
      const data = await loadSongs(force);
      songs = data.songs ?? [];
      board = normalizeBoard(data.board);
      features = Array.isArray(data.features) ? data.features : [];
      if (viewKey.startsWith('list:')) {
        const listName = viewKey.slice('list:'.length);
        if (!Object.prototype.hasOwnProperty.call(board.lists, listName)) viewKey = 'all';
      }
      root = data.root ?? '';
      loadedAt = new Date();
      if (selectedName && !songs.some((s) => s.name === selectedName)) {
        selectedName = null;
        detail = null;
        detailError = '';
        detailLoading = false;
        writeUrlState({ song: null, clearGroupView: true });
      } else if (selectedName) {
        void selectSong(selectedName, true);
      }
    } catch (e) {
      error = errorMessage(e);
    } finally {
      loading = false;
    }
  }

  async function selectSong(name: string, preserveUrl = false): Promise<void> {
    selectedName = name;
    if (!preserveUrl) writeUrlState({ song: name, clearGroupView: true });
    const mySeq = ++loadSeq;
    detailLoading = true;
    detailError = '';
    detail = null;
    void tick().then(() => {
      if (mySeq === loadSeq && contentEl) contentEl.scrollTop = 0;
    });
    try {
      const data = await loadSong(name);
      if (mySeq !== loadSeq) return;
      detail = data;
    } catch (e) {
      if (mySeq !== loadSeq) return;
      detailError = errorMessage(e);
    } finally {
      if (mySeq === loadSeq) detailLoading = false;
    }
  }

  function backToLibrary(): void {
    loadSeq += 1;
    selectedName = null;
    detail = null;
    detailLoading = false;
    detailError = '';
    writeUrlState({ song: null, clearGroupView: true });
    if (contentEl) contentEl.scrollTop = 0;
  }

  function changeView(key: string): void {
    viewKey = key;
    if (selectedName) backToLibrary();
  }

  function handleBoardChange(next: BoardState | undefined): void {
    if (!next) return;
    board = normalizeBoard(next);
    if (viewKey.startsWith('list:')) {
      const listName = viewKey.slice('list:'.length);
      if (!Object.prototype.hasOwnProperty.call(board.lists, listName)) viewKey = 'all';
    }
  }

  function handlePlayerContext(ctx: PlayerContext | null): void {
    if (!ctx) return;
    const switched =
      !playerCtx ||
      playerCtx.song.name !== ctx.song.name ||
      playerCtx.group !== ctx.group;
    const wasActive = playback.playing || playback.loading;
    playerCtx = ctx;
    if (switched && wasActive) autoPlayRequest = true;
  }

  function consumeAutoPlay(): void {
    autoPlayRequest = false;
  }

  function handleOrderChange(names: string[]): void {
    if (
      names.length === libraryOrder.length &&
      names.every((name, index) => name === libraryOrder[index])
    ) {
      return;
    }
    libraryOrder = names;
  }

  function openPlayingSong(): void {
    if (!playerCtx) return;
    if (selectedName !== playerCtx.song.name) void selectSong(playerCtx.song.name);
  }

  function retryDetail(): void {
    if (selectedName) void selectSong(selectedName, true);
  }

  async function handleLibrarySongDeleted(name: string): Promise<void> {
    if (playerCtx?.song.name === name) playerCtx = null;
    await refresh(true);
  }

  async function refreshSelectedDetail(): Promise<void> {
    if (!selectedName) return;
    const name = selectedName;
    try {
      const data = await loadSong(name);
      if (selectedName !== name) return;
      detail = data;
      songs = songs.map((item) =>
        item.name === name
          ? {
              ...item,
              title: data.title,
              artist: data.artist,
              updated: data.updated,
              notes: data.notes,
              bars: data.bars,
            }
          : item,
      );
    } catch {
      // 保存或重排已完成，详情刷新失败时保留当前页面
    }
  }

  onMount(() => {
    void refresh();
  });
</script>

<div class="app-shell" class:is-song={Boolean(selectedName)}>
  <SongSidebar
    {songs}
    {board}
    {viewKey}
    {root}
    {loadedAt}
    onViewChange={changeView}
    onBoardChange={handleBoardChange}
  />

  <main class="main-pane">
    <header class="topbar">
      {#if selectedName}
        <div class="topbar-song">
          <span class="topbar-song-title">{topbarTitle}</span>
        </div>
        <div class="topbar-right">
          <span class="readonly-badge" title="新版前端：支持曲库浏览、试听与脚本编辑保存；其余写操作暂未开放">新版工作台</span>
          <button class="btn btn-primary top-primary" type="button" onclick={backToLibrary}>
            ← 返回曲库
          </button>
        </div>
      {:else}
        <div class="topbar-brand">
          <div class="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 160 160" fill="none">
              <path d="M98 43 V94 Q98 116 77 116 Q60 116 60 99" stroke="#fffaf4" stroke-width="10" stroke-linecap="round"/>
              <path d="M70 47 Q91 38 103 46" stroke="#fffaf4" stroke-width="7" stroke-linecap="round"/>
              <path d="M43 130 H117" stroke="#fffaf4" stroke-width="3"/>
              <circle cx="113" cy="63" r="3" fill="#f0b77e"/>
            </svg>
          </div>
          <div class="brand-text">
            <div class="brand-title">简谱工坊</div>
            <div class="brand-sub">SheetSage2-Refined</div>
          </div>
        </div>
        <div class="topbar-right">
          <button
            class="btn btn-secondary top-refresh"
            type="button"
            disabled={loading}
            title="重新读取本地曲库与工作区状态"
            onclick={() => void refresh(true)}
          >
            {loading ? '刷新中…' : '刷新曲库'}
          </button>
        </div>
      {/if}
    </header>

    <div class="content-scroll" bind:this={contentEl}>
      {#if error && songs.length > 0}
        <div class="banner error" role="alert">
          <span>刷新曲库失败：{error}</span>
          <button class="btn btn-quiet" type="button" onclick={() => void refresh(true)}>重试</button>
        </div>
      {/if}

      {#if selectedName}
        {#if detailLoading}
          <div class="song-view" aria-busy="true">
            <section class="song-hero skeleton-hero">
              <div class="skeleton-line short"></div>
              <div class="skeleton-line title"></div>
              <div class="skeleton-line medium"></div>
              <div class="skeleton-chips">
                <span></span><span></span><span></span>
              </div>
            </section>
            <div class="skeleton-panel"></div>
          </div>
        {:else if detailError}
          <div class="panel-state">
            <div class="state-box error">
              <p>歌曲详情加载失败</p>
              <span class="state-detail">{detailError}</span>
              <button class="btn btn-secondary" type="button" onclick={retryDetail}>重试</button>
            </div>
          </div>
        {:else if detail}
          {#key detail.name}
            <SongView
              song={detail}
              {features}
              {board}
              onBoardChange={handleBoardChange}
              onPlayerContext={handlePlayerContext}
              onSaved={refreshSelectedDetail}
            />
          {/key}
        {/if}
      {:else if viewKey === 'settings'}
        <SettingsView {features} />
      {:else}
        <LibraryView
          songs={visibleSongs}
          allSongs={songs}
          {board}
          {viewKey}
          {features}
          listLabel={viewLabel}
          {loading}
          {error}
          onBoardChange={handleBoardChange}
          onSelect={(name) => void selectSong(name)}
          onRefresh={() => void refresh(true)}
          onOrderChange={handleOrderChange}
          onSongDeleted={handleLibrarySongDeleted}
          onOpenSettings={() => changeView('settings')}
        />
      {/if}
    </div>

    {#if playerCtx && playerCtx.group && (playerCtx.hasScore || playerCtx.song.hasAudio || playerCtx.song.audioSource?.exists)}
      {#key `${playerCtx.song.name}/${playerCtx.group}`}
        <PlayerBar
          song={playerCtx.song}
          group={playerCtx.group}
          scoreGroup={playerCtx.scoreGroup}
          hasScore={playerCtx.hasScore}
          withLyrics={playerCtx.withLyrics}
          octave={playerCtx.octave}
          autoPlay={autoPlayRequest}
          onAutoPlayConsumed={consumeAutoPlay}
          onOpenSong={openPlayingSong}
        />
      {/key}
    {/if}
  </main>
</div>
<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import {
    applyBoard,
    deleteSong,
    exportBatchZip,
    getTranscribeStatus,
    scanLyrics,
    type AudioStats,
    type BoardState,
    type LyricStats,
    type SongSummary,
  } from './api';
  import { errorMessage, formatDuration, formatRelativeTime } from './format';
  import ImportJpDialog from './ImportJpDialog.svelte';
  import TranscribeDialog from './TranscribeDialog.svelte';
  import {
    loadSongSortPrefs,
    saveSongSortPrefs,
    sortDirection,
    sortDirectionLabel,
    sortSongs,
    SORT_LABELS,
    type SongSortMode,
  } from './songSort';

  let {
    songs,
    allSongs,
    board,
    viewKey,
    features = [],
    onBoardChange,
    listLabel,
    loading,
    error,
    onSelect,
    onRefresh,
    onOrderChange,
    onSongDeleted,
    onOpenSettings,
  }: {
    songs: SongSummary[];
    allSongs: SongSummary[];
    board: BoardState;
    viewKey: string;
    features?: string[];
    onBoardChange?: (board: BoardState | undefined) => void;
    listLabel: string;
    loading: boolean;
    error: string;
    onSelect: (name: string) => void;
    onRefresh: () => void;
    onOrderChange?: (names: string[]) => void;
    onSongDeleted?: (name: string) => void | Promise<void>;
    onOpenSettings?: () => void;
  } = $props();

  let query = $state('');
  const initialSort = loadSongSortPrefs();
  let sortMode = $state<SongSortMode>(initialSort.mode);
  let sortFlip = $state(initialSort.flip);
  let batchOn = $state(false);
  let batchSel = $state<string[]>([]);
  let batchConfirm = $state(false);
  let batchBusy = $state(false);
  let batchMessage = $state('');
  let batchError = $state('');
  let boardBusy = $state(false);
  let boardMessage = $state('');
  let boardError = $state('');
  let listMenuSong = $state('');
  let newListName = $state('');
  let deleteSongName = $state('');
  let deleteSongBusy = $state(false);
  let deleteSongMessage = $state('');
  let deleteSongError = $state('');
  let lyricScanBusy = $state(false);
  let scanMessage = $state('');
  let scanError = $state('');
  let importOpen = $state(false);
  let transcribeOpen = $state(false);
  let transcribeActiveCount = $state(0);
  let transcribeTimer: ReturnType<typeof setInterval> | null = null;
  let transcribeLastActive = 0;
  let libraryDestroyed = false;

  const canImport = $derived(features.includes('import-jp'));

  async function pollTranscribeBadge(): Promise<void> {
    try {
      const st = await getTranscribeStatus();
      if (libraryDestroyed) return;
      const active = (st.jobs ?? []).filter(
        (j) => j.status === 'running' || j.status === 'queued' || j.status === 'interrupted',
      ).length;
      transcribeActiveCount = active;
      if (transcribeLastActive > 0 && active === 0) onRefresh();
      transcribeLastActive = active;
    } catch {
      // 后端临时不可用时保留上一次徽标，不打扰曲库浏览
    }
  }

  onMount(() => {
    void pollTranscribeBadge();
    transcribeTimer = setInterval(() => void pollTranscribeBadge(), 5000);
  });

  onDestroy(() => {
    libraryDestroyed = true;
    if (transcribeTimer) {
      clearInterval(transcribeTimer);
      transcribeTimer = null;
    }
  });

  const direction = $derived(sortDirection(sortMode, sortFlip));
  const directionText = $derived(sortDirectionLabel(sortMode, direction));
  const otherDirectionText = $derived(
    sortDirectionLabel(sortMode, direction === 'asc' ? 'desc' : 'asc'),
  );

  const searched = $derived.by(() => {
    const raw = query.trim().toLowerCase();
    if (!raw) return songs;
    const terms = raw.split(/\s+/).filter(Boolean);
    return songs.filter((song) => {
      const haystack = [
        song.title,
        song.artist,
        song.name,
        ...(song.genres ?? []).map((g) => g.name),
      ]
        .join(' ')
        .toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  });

  const sorted = $derived(sortSongs(searched, sortMode, sortFlip));

  $effect(() => {
    const names = sorted.map((song) => song.name);
    untrack(() => onOrderChange?.(names));
  });

  const spotlight = $derived.by(() => {
    if (allSongs.length === 0) return null;
    let best = allSongs[0];
    for (const song of allSongs) {
      if ((song.updated ?? 0) > (best.updated ?? 0)) best = song;
    }
    return best;
  });

  const spotlightMeta = $derived.by(() => {
    const song = spotlight;
    if (!song) return '';
    return [
      song.duration != null ? formatDuration(song.duration) : '',
      song.artist,
      song.key ?? '',
      song.bars != null ? `${song.bars} 小节` : '',
      song.notes != null ? `${song.notes} 音` : '',
      `${Object.keys(song.groups ?? {}).length} 组谱面`,
    ]
      .filter(Boolean)
      .join(' · ');
  });

  const countText = $derived.by(() => {
    if (query.trim()) return `${sorted.length} / ${songs.length} 首`;
    return `${songs.length} 首`;
  });

  function cardKeyLabel(key: string | null | undefined): string {
    if (!key) return '';
    return key.replace(/^固定调 1=C（(?:原调|调性) /, '').replace('）', '');
  }

  function cardMeta(song: SongSummary): string {
    return [
      song.duration != null ? formatDuration(song.duration) : '',
      song.artist,
      cardKeyLabel(song.key),
      song.notes != null ? `${song.notes} 音` : '',
      `${Object.keys(song.groups ?? {}).length} 组`,
    ]
      .filter(Boolean)
      .join(' · ');
  }

  function onSortModeChange(event: Event): void {
    const value = (event.currentTarget as HTMLSelectElement).value as SongSortMode;
    if (!(value in SORT_LABELS)) return;
    sortMode = value;
    sortFlip = false;
    saveSongSortPrefs({ mode: sortMode, flip: sortFlip });
  }

  function toggleSortDirection(): void {
    sortFlip = !sortFlip;
    saveSongSortPrefs({ mode: sortMode, flip: sortFlip });
  }

  function statusOf(song: SongSummary): string {
    const value = board.status?.[song.name];
    return typeof value === 'string' && value ? value : 'inbox';
  }

  function noteOf(song: SongSummary): string {
    const value = board.notes?.[song.name];
    return typeof value === 'string' ? value : '';
  }

  function inList(songName: string, listName: string): boolean {
    const items = board.lists?.[listName];
    return Array.isArray(items) && items.includes(songName);
  }

  const activeList = $derived(viewKey.startsWith('list:') ? viewKey.slice('list:'.length) : '');

  async function runBoardOp(body: Record<string, unknown>, okMessage: string): Promise<boolean> {
    if (boardBusy) return false;
    boardBusy = true;
    boardMessage = '';
    boardError = '';
    try {
      const res = await applyBoard(body);
      if (res.ok === false) throw new Error(res.error || '看板没写进去');
      onBoardChange?.(res.board);
      boardMessage = okMessage;
      return true;
    } catch (e) {
      boardError = errorMessage(e);
      return false;
    } finally {
      boardBusy = false;
    }
  }

  async function setStatus(song: SongSummary, status: 'inbox' | 'ready' | 'archive'): Promise<void> {
    const msg =
      status === 'ready' ? '已标为「已就绪」' : status === 'archive' ? '已标为「已归档」' : '已退回「待整理」';
    const ok = await runBoardOp({ op: 'status', song: song.name, status }, msg);
    if (ok) listMenuSong = '';
  }

  async function toggleInList(songName: string, listName: string): Promise<void> {
    const wasIn = inList(songName, listName);
    await runBoardOp(
      { op: 'list-toggle', list: listName, song: songName },
      wasIn ? `已从歌单「${listName}」移出` : `已加入歌单「${listName}」`,
    );
  }

  async function createListAndAdd(songName: string): Promise<void> {
    const name = newListName.trim();
    if (!name) {
      boardError = '歌单名不能为空';
      return;
    }
    if (boardBusy) return;
    boardBusy = true;
    boardMessage = '';
    boardError = '';
    try {
      let res = await applyBoard({ op: 'list-create', list: name });
      if (res.ok === false) throw new Error(res.error || '新建歌单失败');
      onBoardChange?.(res.board);
      res = await applyBoard({ op: 'list-toggle', list: name, song: songName });
      if (res.ok === false) throw new Error(res.error || '加入歌单失败');
      onBoardChange?.(res.board);
      newListName = '';
      boardMessage = `已新建歌单「${name}」并加入`;
    } catch (e) {
      boardError = errorMessage(e);
    } finally {
      boardBusy = false;
    }
  }

  function openListMenu(songName: string): void {
    listMenuSong = listMenuSong === songName ? '' : songName;
    newListName = '';
    deleteSongName = '';
    deleteSongError = '';
    boardError = '';
    boardMessage = '';
  }

  function askDeleteSong(songName: string): void {
    if (deleteSongBusy) return;
    deleteSongName = deleteSongName === songName ? '' : songName;
    deleteSongError = '';
    deleteSongMessage = '';
    listMenuSong = '';
    newListName = '';
  }

  function cancelDeleteSong(): void {
    if (deleteSongBusy) return;
    deleteSongName = '';
    deleteSongError = '';
  }

  async function confirmDeleteSong(song: SongSummary): Promise<void> {
    if (deleteSongName !== song.name || deleteSongBusy) return;
    deleteSongBusy = true;
    deleteSongError = '';
    deleteSongMessage = '';
    try {
      const res = await deleteSong({ name: song.name });
      if (res.ok !== true) throw new Error(res.error || '后端没有返回原因');
      deleteSongName = '';
      batchSel = batchSel.filter((name) => name !== song.name);
      deleteSongMessage = `已删除歌曲「${song.title || song.name}」（移到 .trash）`;
      if (onSongDeleted) await onSongDeleted(song.name);
      else onRefresh();
    } catch (e) {
      const msg = errorMessage(e);
      deleteSongError = msg.startsWith('删除歌曲失败') ? msg : `删除歌曲失败：${msg}`;
    } finally {
      deleteSongBusy = false;
    }
  }

  function lyricBadge(song: SongSummary): { cls: string; tip: string } | null {
    const L = song.lyrics;
    if (!L?.lrc) return null;
    const st = L.stats as LyricStats | null;
    if (!st) {
      return { cls: 'lrc-none', tip: `有歌词「${L.lrc}」，但还没跑过配词体检（右上「配词体检」）` };
    }
    if (L.stale) {
      return { cls: 'lrc-none', tip: '体检之后谱面或歌词又改过，下面的数字是旧的：重跑右上「配词体检」' };
    }
    if (!st.ok) return { cls: 'lrc-bad', tip: `词配不进去：${st.reason ?? '未知原因'}` };
    const lines = st.lines ?? 0;
    const exact = st.exact ?? 0;
    const melisma = st.melisma ?? 0;
    const num = `共 ${lines} 行 · 正对 ${exact} 字 · 拖音 ${melisma}`;
    if (exact === 0) {
      return { cls: 'lrc-bad', tip: `${num}：没有一个字落在对的位置，.lrc 时间轴整首都对不上` };
    }
    const gaps = (st.missing ?? 0) + (st.overflow ?? 0) + (st.unmatched ?? 0);
    if (gaps > 0) {
      return {
        cls: 'lrc-warn',
        tip: `${num} · 缺字 ${st.missing ?? 0} · 溢出 ${st.overflow ?? 0} · 整行没配上 ${st.unmatched ?? 0}`,
      };
    }
    const borrowed = st.borrowed ?? 0;
    if (borrowed * 3 > lines) {
      return {
        cls: 'lrc-warn',
        tip: `${num} · ${borrowed}/${lines} 行的音比字少、往后借了音（多半谱面漏音，或 .lrc 偏了不足一小节）`,
      };
    }
    return {
      cls: 'lrc-ok',
      tip: `${num}${borrowed ? ` · 借音 ${borrowed} 行` : ''} · 行行配上，没有缺字`,
    };
  }

  function audioBadge(song: SongSummary): { cls: string; tip: string } | null {
    const L = song.lyrics;
    if (!L?.lrc) return null;
    const A = L.audio as AudioStats | null;
    const howto = '进这首歌的工作页点「⏱ 音频裁判」只算这一首';
    if (!A) return { cls: 'au-none', tip: `有歌词「${L.lrc}」，但还没跑过音频裁判（${howto}）` };
    if (L.audioStale) {
      return { cls: 'au-none', tip: '裁判跑完之后 .lrc、谱面或跳过状态又改过，下面的数字是旧的：重跑一次音频裁判' };
    }
    if (!A.ok) return { cls: 'au-none', tip: `音频裁判没出数：${A.reason ?? '未知原因'}` };
    const who = `${A.lang === 'ja' ? '日语切分' : '中文切分'} · `;
    if (A.kind === 'no-usable') {
      return {
        cls: 'au-none',
        tip: `${who}一行都没过门：块置信 ${A.confMedian}（门 0.40）。歌词和录音多半不是同一条 line-up，给不出建议`,
      };
    }
    const median = A.median ?? 0;
    const d = `${who}中位差 ${median >= 0 ? '+' : ''}${median} s · ±0.35 s 内 ${A.within035}/${A.usable} 行 · IQR ${A.iqr} · 置信 ${A.confMedian}`;
    if (A.kind === 'thin') {
      return {
        cls: 'au-none',
        tip: `${who}只有 ${A.usable} 行过门（不足 5 行），中位差 ${median >= 0 ? '+' : ''}${median} s 只当参考，±0.35 s 内 ${A.within035}/${A.usable} 行 · 置信 ${A.confMedian}：不给平移建议`,
      };
    }
    if (A.kind === 'aligned') return { cls: 'au-ok', tip: `${d}：${A.verdict ?? ''}` };
    if (A.kind === 'uniform') return { cls: 'au-shift', tip: `${d}：${A.verdict ?? ''}` };
    if (!A.reliable) return { cls: 'au-bad', tip: `${d}：${A.verdict ?? ''}` };
    return { cls: 'au-bad', tip: `${d}：${A.verdict ?? ''}（逐行明细见 .lrc-audio.json 同名的 .lines.json）` };
  }

  const canLyricScan = $derived(features.includes('lyrics-scan'));
  const staleLyricCount = $derived(
    allSongs.filter((song) => song.lyrics?.lrc && (!song.lyrics.stats || song.lyrics.stale)).length,
  );

  async function runLyricScan(): Promise<void> {
    if (lyricScanBusy) return;
    lyricScanBusy = true;
    scanError = '';
    scanMessage = '';
    try {
      const res = await scanLyrics();
      if (res.running) {
        scanError = '已经有一次配词体检在跑，等它结束再点';
        return;
      }
      if (res.ok === false || res.error) {
        scanError = `体检失败：${res.error ?? '未知错误'}`;
        return;
      }
      await onRefresh();
      scanMessage = '配词体检已完成：卡片上「词」标记的颜色已刷新';
    } catch (e) {
      scanError = `体检失败：${errorMessage(e)}`;
    } finally {
      lyricScanBusy = false;
    }
  }

  const allVisibleSelected = $derived(
    sorted.length > 0 && sorted.every((song) => batchSel.includes(song.name)),
  );

  function toggleBatchMode(): void {
    if (batchBusy) return;
    batchOn = !batchOn;
    if (!batchOn) {
      batchSel = [];
      batchConfirm = false;
      batchMessage = '';
      batchError = '';
    }
  }

  function toggleBatchSong(name: string): void {
    if (!batchOn || batchBusy) return;
    batchSel = batchSel.includes(name)
      ? batchSel.filter((item) => item !== name)
      : [...batchSel, name];
    batchConfirm = false;
    batchMessage = '';
    batchError = '';
  }

  function toggleSelectAllVisible(): void {
    if (!batchOn || batchBusy) return;
    const names = sorted.map((song) => song.name);
    if (allVisibleSelected) {
      batchSel = batchSel.filter((name) => !names.includes(name));
    } else {
      const merged = [...batchSel];
      for (const name of names) {
        if (!merged.includes(name)) merged.push(name);
      }
      batchSel = merged;
    }
    batchConfirm = false;
    batchMessage = '';
    batchError = '';
  }

  function requestBatchExport(): void {
    if (batchBusy || batchSel.length === 0) return;
    batchConfirm = true;
    batchError = '';
    batchMessage = '';
  }

  function cancelBatchExport(): void {
    if (batchBusy) return;
    batchConfirm = false;
  }

  async function runBatchExport(): Promise<void> {
    if (batchBusy || batchSel.length === 0) return;
    const songs = [...batchSel];
    batchBusy = true;
    batchConfirm = false;
    batchError = '';
    batchMessage = `打包中…（${songs.length} 首，服务端聚合所有谱组）`;
    try {
      const { blob, filename } = await exportBatchZip(songs);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      batchMessage = `✅ 已下载 ZIP（${songs.length} 首）：${filename}`;
    } catch (e) {
      batchMessage = '';
      batchError = `❌ ${errorMessage(e)}`;
    } finally {
      batchBusy = false;
    }
  }
</script>

<section class="library-view" aria-label="曲库">
  {#if loading && allSongs.length === 0}
    <div class="state-box loading">
      <div class="spinner" aria-hidden="true"></div>
      <p>正在读取曲库…</p>
    </div>
  {:else if error && allSongs.length === 0}
    <div class="state-box error">
      <p>曲库加载失败</p>
      <span class="state-detail">{error}</span>
      <button class="btn btn-secondary" type="button" onclick={onRefresh}>重试</button>
    </div>
  {:else if allSongs.length === 0}
    <div class="state-box">
      <p>曲库里还没有歌曲</p>
      <span class="state-detail">先用转写或导入生成一首，再回来刷新。</span>
      <div class="library-empty-actions">
        <button class="btn btn-primary" type="button" onclick={() => (transcribeOpen = true)}>
          🎵 转写新歌
        </button>
        {#if canImport}
          <button class="btn btn-secondary" type="button" onclick={() => (importOpen = true)}>
            📄 导入简谱
          </button>
        {/if}
      </div>
    </div>
  {:else}
    <div class="ln-tools">
      <div class="ln-search-row">
        <div class="library-search">
          <input
            class="library-search-input"
            type="search"
            placeholder="搜索歌曲、作者或题材…"
            aria-label="搜索曲库"
            bind:value={query}
          />
          {#if query}
            <button
              class="library-search-clear"
              type="button"
              aria-label="清空搜索"
              onclick={() => (query = '')}
            >×</button>
          {/if}
        </div>
        <div class="ln-sort-group">
          <select
            class="library-sort"
            aria-label="曲库排序"
            title="选择排序依据"
            value={sortMode}
            onchange={onSortModeChange}
          >
            {#each Object.entries(SORT_LABELS) as [value, label]}
              <option {value}>按{label}</option>
            {/each}
          </select>
          <button
            class="library-order"
            type="button"
            title={`当前：${directionText}；点击切换为${otherDirectionText}`}
            aria-label={`切换排序方向，当前${directionText}，点击切换为${otherDirectionText}`}
            onclick={toggleSortDirection}
          >
            <span aria-hidden="true">{direction === 'asc' ? '↑' : '↓'}</span>
            {directionText}
          </button>
        </div>
      </div>
      <div class="ln-action-row">
        <div class="ln-action-group">
          <button
            class="library-action library-transcribe"
            class:is-active={transcribeActiveCount > 0}
            type="button"
            title="上传或选择音频加入转写队列；可同时排多首，关掉弹窗不影响"
            onclick={() => (transcribeOpen = true)}
          >
            {transcribeActiveCount > 0 ? `转写中 ×${transcribeActiveCount}` : '转写新歌'}
          </button>
          {#if canImport}
            <button
              class="library-action library-import"
              type="button"
              title="把 .jp / .jpfun 脚本导入产物根并排成曲库里的歌（可以选产物根外的路径）"
              onclick={() => (importOpen = true)}
            >
              导入简谱
            </button>
          {/if}
          <button
            class="library-action library-batch toggle-btn"
            class:is-active={batchOn}
            type="button"
            disabled={batchBusy}
            aria-pressed={batchOn}
            title="选择多首歌，把所有已有谱组打成一个 ZIP 下载；只打包盘上已生成的产物"
            onclick={toggleBatchMode}
          >
            {batchOn ? '退出批量' : '批量导出'}
          </button>
        </div>
        {#if canLyricScan}
          <button
            class="library-action library-scan"
            type="button"
            disabled={lyricScanBusy}
            title="把每首歌的 .lrc 真的配一遍，刷新卡片上「词」标记的颜色（单曲「音」裁判请进歌曲工作页，可走 GPU）"
            onclick={() => void runLyricScan()}
          >
            {lyricScanBusy ? '体检中…' : `配词体检${staleLyricCount ? `（${staleLyricCount} 首要算）` : ''}`}
          </button>
        {/if}
      </div>
    </div>

    {#if scanMessage || scanError}
      <div class="board-status scan-status" class:is-error={Boolean(scanError)} role="status" aria-live="polite">
        {scanError || scanMessage}
      </div>
    {/if}

    {#if boardMessage || boardError}
      <div class="board-status" class:is-error={Boolean(boardError)} role="status" aria-live="polite">
        {boardError || boardMessage}
      </div>
    {/if}

    {#if deleteSongMessage}
      <div class="board-status" role="status" aria-live="polite">
        {deleteSongMessage}
      </div>
    {/if}

    {#if batchOn}
      <div class="batch-bar" role="region" aria-label="批量导出">
        <div class="batch-bar-row">
          <span class="batch-count">已选 {batchSel.length} 首</span>
          <button
            class="btn btn-secondary btn-small"
            type="button"
            disabled={batchBusy || sorted.length === 0}
            onclick={toggleSelectAllVisible}
          >
            {allVisibleSelected ? '取消全选' : '全选当前'}
          </button>
          <button
            class="btn btn-primary"
            type="button"
            disabled={batchBusy || batchSel.length === 0}
            onclick={requestBatchExport}
          >
            {batchBusy ? '打包中…' : `导出 ZIP${batchSel.length ? `（${batchSel.length}）` : ''}`}
          </button>
          <button class="btn btn-quiet btn-small" type="button" disabled={batchBusy} onclick={toggleBatchMode}>
            退出批量
          </button>
        </div>
        {#if batchConfirm}
          <div class="batch-confirm" role="alertdialog" aria-label="确认批量导出">
            <span>
              将把选中的 {batchSel.length} 首歌的所有已有谱组打包成一个 ZIP 下载。只打包盘上已生成的产物，不会重新转写或渲染；缺失的歌 / 谱组自动跳过（清单见包内说明）。
            </span>
            <div class="batch-confirm-actions">
              <button class="btn btn-primary" type="button" disabled={batchBusy} onclick={() => void runBatchExport()}>
                确认导出
              </button>
              <button class="btn btn-secondary" type="button" disabled={batchBusy} onclick={cancelBatchExport}>
                取消
              </button>
            </div>
          </div>
        {/if}
        {#if batchMessage || batchError}
          <div class="batch-status" class:is-error={Boolean(batchError)} role="status" aria-live="polite">
            {batchError || batchMessage}
          </div>
        {/if}
      </div>
    {/if}

    {#if spotlight}
      <div class="ln-hero" aria-label="最近更新">
        <div class="ln-hero-left">
          <div class="ln-eyebrow">最近更新 · {formatRelativeTime(spotlight.updated)}</div>
          <div class="ln-hero-title">{spotlight.title || spotlight.name}</div>
          <div class="ln-hero-meta">{spotlightMeta}</div>
        </div>
        <div class="ln-hero-actions">
          <button
            class="ln-open-btn"
            type="button"
            onclick={() => onSelect(spotlight.name)}
          >
            打开这首歌 →
          </button>
        </div>
      </div>
    {/if}

    <div class="ln-sec">
      <div class="ln-sec-title">
        <span id="library-section-title">{listLabel}</span>
        <span class="ln-sort-note">按{SORT_LABELS[sortMode]} {directionText}</span>
      </div>
      <span class="ln-count">{countText}</span>
    </div>

    {#if sorted.length === 0}
      <div class="state-box library-empty">
        {#if query.trim()}
          <p>没有匹配「{query.trim()}」的歌曲</p>
          <button class="btn btn-secondary" type="button" onclick={() => (query = '')}>
            清空搜索
          </button>
        {:else}
          <p>这个视图下还没有歌曲</p>
          <span class="state-detail">换个工作区或歌单看看。</span>
        {/if}
      </div>
    {:else}
      <div class="ln-grid" aria-labelledby="library-section-title">
        {#each sorted as song (song.name)}
          {@const status = statusOf(song)}
          {@const memo = noteOf(song)}
          {@const lb = lyricBadge(song)}
          {@const ab = audioBadge(song)}
          <div class="ln-card" class:sel={batchOn && batchSel.includes(song.name)}>
            <button
              class="ln-card-main"
              type="button"
              aria-pressed={batchOn ? batchSel.includes(song.name) : undefined}
              onclick={() => (batchOn ? toggleBatchSong(song.name) : onSelect(song.name))}
            >
              <div class="ln-card-head">
                {#if batchOn}
                  <span class="batch-check" aria-hidden="true">{batchSel.includes(song.name) ? '✓' : ''}</span>
                {/if}
                <span class="ln-card-title" title={song.title || song.name}>{song.title || song.name}</span>
                {#if song.stem}
                  <span class="mini-pill">stem</span>
                {/if}
              </div>

              <div class="ln-card-meta" title={cardMeta(song)}>{cardMeta(song)}</div>

              {#if lb || ab || status !== 'inbox' || memo || (song.genres ?? []).length > 0}
                <div class="ln-card-tags">
                  {#if status === 'ready'}
                    <span class="ln-badge status-ready">已就绪</span>
                  {/if}
                  {#if status === 'archive'}
                    <span class="ln-badge status-archive">已归档</span>
                  {/if}
                  {#if lb}
                    <span class="ln-badge {lb.cls}" title={lb.tip}>词</span>
                  {/if}
                  {#if ab}
                    <span class="ln-badge {ab.cls}" title={ab.tip}>音</span>
                  {/if}
                  {#if memo}
                    <span class="ln-badge note-badge" title={memo}>备注</span>
                  {/if}
                  {#each (song.genres ?? []).slice(0, 3) as genre}
                    <span class="ln-genre">{genre.name}</span>
                  {/each}
                </div>
              {/if}

              <div class="ln-card-foot">
                <span>{formatRelativeTime(song.updated)}</span>
                <span class="ln-card-cta">{batchOn ? (batchSel.includes(song.name) ? '已选' : '勾选') : '打开工作台 →'}</span>
              </div>
            </button>

            {#if !batchOn}
              <div class="ln-card-actions">
                {#if status === 'ready'}
                  <button
                    class="ln-act"
                    type="button"
                    disabled={boardBusy}
                    title="清掉「已就绪」标记，歌回到待整理列表"
                    onclick={() => void setStatus(song, 'inbox')}
                  >退回待整理</button>
                {:else if status === 'archive'}
                  <button
                    class="ln-act"
                    type="button"
                    disabled={boardBusy}
                    title="从归档取出，回到待整理列表"
                    onclick={() => void setStatus(song, 'inbox')}
                  >取出归档</button>
                {:else}
                  <button
                    class="ln-act"
                    type="button"
                    disabled={boardBusy}
                    title="标为已就绪：手动标的定稿"
                    onclick={() => void setStatus(song, 'ready')}
                  >设为就绪</button>
                  <button
                    class="ln-act"
                    type="button"
                    disabled={boardBusy}
                    title="标为已归档：歌还在库里，只是不在待整理里了"
                    onclick={() => void setStatus(song, 'archive')}
                  >归档</button>
                {/if}
                {#if activeList}
                  <button
                    class="ln-act"
                    type="button"
                    disabled={boardBusy}
                    title={`${inList(song.name, activeList) ? '从当前歌单移出' : '加入当前歌单'}「${activeList}」`}
                    onclick={() => void toggleInList(song.name, activeList)}
                  >{inList(song.name, activeList) ? '移出本单' : '加入本单'}</button>
                {/if}
                <button
                  class="ln-act"
                  type="button"
                  disabled={boardBusy}
                  aria-expanded={listMenuSong === song.name}
                  title="把这首歌加入或移出歌单"
                  onclick={() => openListMenu(song.name)}
                >歌单</button>
                <button
                  class="ln-act ln-act-danger"
                  type="button"
                  disabled={deleteSongBusy || boardBusy}
                  aria-expanded={deleteSongName === song.name}
                  title="删除整首歌：全部谱组、脚本、图、转写标注与原曲副本整目录移到产物根 .trash（带时间戳，不真删）"
                  onclick={() => askDeleteSong(song.name)}
                >删除</button>
              </div>

              {#if deleteSongName === song.name}
                <div
                  class="ln-delete-confirm"
                  role="alertdialog"
                  aria-label={`确认删除歌曲 ${song.title || song.name}`}
                >
                  <div class="ln-delete-text">
                    删除整首歌「{song.title || song.name}」？连同全部谱组、脚本、数字谱、已排图、转写标注与原曲副本，整个歌曲目录移到产物根的
                    <code>.trash/</code> 下（带时间戳，不真删）。
                  </div>
                  {#if deleteSongError}
                    <div class="ln-delete-error" role="alert">{deleteSongError}</div>
                  {/if}
                  <div class="ln-delete-actions">
                    <button
                      class="btn btn-primary danger-primary btn-small"
                      type="button"
                      disabled={deleteSongBusy}
                      onclick={() => void confirmDeleteSong(song)}
                    >{deleteSongBusy ? '删除中…' : '确认删除（移到 .trash）'}</button>
                    <button
                      class="btn btn-secondary btn-small"
                      type="button"
                      disabled={deleteSongBusy}
                      onclick={cancelDeleteSong}
                    >取消</button>
                  </div>
                </div>
              {/if}

              {#if listMenuSong === song.name}
                <div class="ln-list-menu" role="group" aria-label={`把 ${song.title || song.name} 加入歌单`}>
                  <div class="ln-list-menu-title">加入歌单</div>
                  {#each Object.keys(board.lists ?? {}) as listName}
                    <button
                      class="ln-list-option"
                      class:on={inList(song.name, listName)}
                      type="button"
                      disabled={boardBusy}
                      onclick={() => void toggleInList(song.name, listName)}
                    >
                      <span aria-hidden="true">{inList(song.name, listName) ? '✓' : '＋'}</span>
                      <span class="nm">{listName}</span>
                    </button>
                  {:else}
                    <div class="ln-list-empty">还没有歌单，可在下面新建</div>
                  {/each}
                  <div class="ln-list-new">
                    <input
                      type="text"
                      aria-label="新歌单名"
                      placeholder="新歌单名"
                      maxlength="60"
                      bind:value={newListName}
                      disabled={boardBusy}
                      onkeydown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          void createListAndAdd(song.name);
                        } else if (event.key === 'Escape') {
                          event.preventDefault();
                          listMenuSong = '';
                          newListName = '';
                        }
                      }}
                    />
                    <button
                      class="btn btn-secondary btn-small"
                      type="button"
                      disabled={boardBusy || !newListName.trim()}
                      onclick={() => void createListAndAdd(song.name)}
                    >新建并加入</button>
                  </div>
                  <button
                    class="btn btn-quiet btn-small"
                    type="button"
                    onclick={() => {
                      listMenuSong = '';
                      newListName = '';
                    }}
                  >收起</button>
                </div>
              {/if}
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  {/if}

  <TranscribeDialog
    open={transcribeOpen}
    onClose={() => (transcribeOpen = false)}
    onCreated={async () => {
      await onRefresh();
      void pollTranscribeBadge();
    }}
    onOpenSong={(name) => {
      transcribeOpen = false;
      onSelect(name);
    }}
    {onOpenSettings}
  />
  <ImportJpDialog
    open={importOpen}
    onClose={() => (importOpen = false)}
    onImported={onRefresh}
  />
</section>
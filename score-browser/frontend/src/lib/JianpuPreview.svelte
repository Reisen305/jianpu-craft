<script lang="ts">
  import { onDestroy } from 'svelte';
  import {
    type CompileDiagnostic,
    type CompileLyricsReport,
    type SongDetail,
  } from './api';
  import { loadCompileBundle } from './compileStore';
  import {
    activeFollowIndex,
    buildJianpuFollowColumns,
    parseViewBox,
    type FollowBox,
    type FollowColumn,
  } from './follow';
  import { errorMessage } from './format';
  import { pickSeekTime, playback, requestPlaybackSeek } from './playback.svelte';

  let {
    song,
    group,
    withLyrics,
    octave = 0,
    onPagesChange,
    onFollowChange,
  }: {
    song: SongDetail;
    group: string;
    withLyrics: boolean;
    octave?: number;
    onPagesChange?: (pages: string[]) => void;
    onFollowChange?: (cols: FollowColumn[]) => void;
  } = $props();

  let pageSvgs = $state<string[]>([]);
  let followCols = $state<FollowColumn[]>([]);
  let meta = $state<{ pages: number; notes?: number } | null>(null);
  let loading = $state(true);
  let error = $state('');
  let warnings = $state<string[]>([]);
  let hasFrozenLyrics = $state(false);
  let pageEls = $state<HTMLDivElement[]>([]);
  let scrollEl = $state<HTMLDivElement | null>(null);

  let seq = 0;
  let destroyed = false;

  const pageViews = $derived(pageSvgs.map((svg) => parseViewBox(svg)));

  const followIdx = $derived.by(() => {
    if (loading || error || !playback.playing) return -1;
    if (playback.song !== song.name || playback.group !== group) return -1;
    return activeFollowIndex(followCols, playback.current);
  });

  const activePgBoxes = $derived.by(() => {
    const out = new Map<number, FollowBox[]>();
    if (followIdx < 0) return out;
    const col = followCols[followIdx];
    if (!col) return out;
    for (const box of col.boxes) {
      const list = out.get(box.pg);
      if (list) list.push(box);
      else out.set(box.pg, [box]);
    }
    return out;
  });

  function overlayStyle(box: FollowBox, pageIndex: number): string {
    const vb = pageViews[pageIndex];
    if (!vb) return '';
    const left = ((box.x - vb.x) / vb.w) * 100;
    const top = ((box.y - vb.y) / vb.h) * 100;
    const width = (box.w / vb.w) * 100;
    const height = (box.h / vb.h) * 100;
    return `left:${left.toFixed(3)}%;top:${top.toFixed(3)}%;width:${width.toFixed(3)}%;height:${height.toFixed(3)}%;`;
  }

  function collectWarnings(
    diagnostics: CompileDiagnostic[],
    lyrics: CompileLyricsReport | null,
    lyricsOn: boolean,
  ): string[] {
    const out: string[] = [];
    for (const item of diagnostics) {
      const message = typeof item?.message === 'string' ? item.message.trim() : '';
      if (!message) continue;
      out.push(item.severity === 'error' ? `错误：${message}` : message);
    }
    if (lyricsOn) {
      if (lyrics && lyrics.ok === false) {
        const reason = lyrics.reason || '';
        // 脚本本身已经固化 L: 歌词时，预览本来就会直接显示那句词，不算配词失败
        if (!(reason.includes('已经有') && reason.includes('L:'))) {
          out.push(`配词未生效：${reason || '服务端没有返回配词结果'}`);
        }
      } else if (lyrics && Array.isArray(lyrics.warnings)) {
        for (const warning of lyrics.warnings) {
          if (warning) out.push(`配词提示：${warning}`);
        }
      }
    }
    return out;
  }

  async function load(
    songName: string,
    groupName: string,
    lyricsOn: boolean,
    octaveValue: number,
    force = false,
  ): Promise<void> {
    const mySeq = ++seq;
    // 等 effect 同步阶段结束再改状态，避免在 effect 内同步写入
    await Promise.resolve();
    if (mySeq !== seq || destroyed) return;

    loading = true;
    error = '';
    try {
      const { data, source } = await loadCompileBundle(songName, groupName, lyricsOn, {
        force,
        octave: octaveValue,
      });
      if (mySeq !== seq || destroyed) return;
      const frozenLyrics = /^\s*L[(\s:]/m.test(source);

      const nextPages = (data.pages ?? []).filter(
        (page): page is string => typeof page === 'string' && page.trim().length > 0,
      );
      if (nextPages.length === 0) throw new Error('没有生成可显示的简谱页面');

      const nextWarnings = collectWarnings(data.diagnostics ?? [], data.lyrics ?? null, lyricsOn);
      const nextCols = buildJianpuFollowColumns(data.map, data.notes ?? []);

      pageSvgs = nextPages;
      onPagesChange?.(nextPages);
      followCols = nextCols;
      onFollowChange?.(nextCols);
      warnings = nextWarnings;
      hasFrozenLyrics = frozenLyrics;
      meta = {
        pages: nextPages.length,
        notes: typeof data.noteCount === 'number' ? data.noteCount : undefined,
      };
      loading = false;
    } catch (e) {
      if (mySeq !== seq || destroyed) return;
      pageSvgs = [];
      onPagesChange?.([]);
      followCols = [];
      onFollowChange?.([]);
      meta = null;
      warnings = [];
      hasFrozenLyrics = false;
      error = errorMessage(e);
      loading = false;
    }
  }

  function retry(): void {
    void load(song.name, group, withLyrics, octave, true);
  }

  function onPageClick(event: MouseEvent, pageIndex: number): void {
    if (loading || error) return;
    const pageEl = pageEls[pageIndex];
    const vb = pageViews[pageIndex];
    if (!pageEl || !vb) return;
    const rect = pageEl.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return;
    const x = vb.x + ((event.clientX - rect.left) / rect.width) * vb.w;
    const y = vb.y + ((event.clientY - rect.top) / rect.height) * vb.h;
    const times: number[] = [];
    for (const col of followCols) {
      for (const box of col.boxes) {
        if (box.pg === pageIndex && x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) {
          times.push(col.t);
          break;
        }
      }
    }
    if (times.length === 0) return;
    const t = pickSeekTime(times, song.name, group);
    if (Number.isFinite(t)) requestPlaybackSeek(song.name, group, t);
  }

  $effect(() => {
    const songName = song.name;
    const groupName = group;
    const lyricsOn = withLyrics;
    const octaveValue = octave;
    void load(songName, groupName, lyricsOn, octaveValue);
  });

  // 播放跟随时把当前高亮带保留在可视区里；只在换列时滚，不打断手动浏览
  $effect(() => {
    const idx = followIdx;
    const container = scrollEl;
    if (idx < 0 || !container) return;
    const col = followCols[idx];
    const first = col?.boxes?.[0];
    if (!first) return;
    const pageEl = pageEls[first.pg];
    if (!pageEl) return;
    requestAnimationFrame(() => {
      if (destroyed || !scrollEl) return;
      const hl = pageEl.querySelector<HTMLElement>('.live-hl.play');
      if (!hl) return;
      let box = hl.getBoundingClientRect();
      let view = scrollEl.getBoundingClientRect();
      const margin = 28;
      if (box.top < view.top + margin || box.bottom > view.bottom - margin) {
        scrollEl.scrollTop += box.top + box.height / 2 - (view.top + scrollEl.clientHeight / 2);
        box = hl.getBoundingClientRect();
      }
      // 页面外层还有一个竖向滚动容器（.content-scroll）：只滚内部谱面区时，
      // 当前行仍可能落在播放条后面，所以外层也要把她带进可视区。
      const outer = scrollEl.closest<HTMLElement>('.content-scroll');
      if (outer) {
        const outerRect = outer.getBoundingClientRect();
        if (box.top < outerRect.top + margin || box.bottom > outerRect.bottom - margin) {
          outer.scrollTop +=
            box.top + box.height / 2 - (outerRect.top + outer.clientHeight / 2);
        }
      }
    });
  });

  // 简谱页是 SVG 画布，点击定位由页面容器统一监听（含后续重新渲染的页）
  $effect(() => {
    const els = pageEls;
    const listeners: Array<{ el: HTMLDivElement; handler: (event: MouseEvent) => void }> = [];
    els.forEach((el, index) => {
      if (!el) return;
      const handler = (event: MouseEvent) => onPageClick(event, index);
      el.addEventListener('click', handler);
      listeners.push({ el, handler });
    });
    return () => {
      for (const item of listeners) item.el.removeEventListener('click', item.handler);
    };
  });

  onDestroy(() => {
    destroyed = true;
    seq += 1;
  });
</script>

<section class="panel paper-panel jianpu-panel" aria-label="简谱预览" aria-busy={loading}>
  <div class="staff-head">
    <div class="staff-head-title">
      <span>简谱预览</span>
      <span class="mode-pill live">实时生成</span>
      {#if hasFrozenLyrics}
        <span class="mode-pill" title="脚本里已经有 L: 歌词行，预览会直接显示这些歌词，无需再注入配词">谱面已含固化歌词</span>
      {/if}
    </div>
    {#if meta && !error}
      <div class="staff-meta">
        <span>{meta.pages} 页</span>
        {#if meta.notes != null}
          <span>{meta.notes} 音符</span>
        {/if}
      </div>
    {/if}
  </div>

  {#if loading && pageSvgs.length === 0}
    <div class="state-box loading">
      <div class="spinner" aria-hidden="true"></div>
      <p>正在生成简谱预览…</p>
    </div>
  {:else if error}
    <div class="state-box error">
      <p>简谱预览生成失败</p>
      <span class="state-detail">{error}</span>
      <div class="button-row">
        <button class="btn btn-secondary" type="button" onclick={retry}>重试</button>
      </div>
    </div>
  {:else if pageSvgs.length > 0}
    {#if loading}
      <div class="staff-loading">正在重新生成简谱预览…</div>
    {/if}
    {#if warnings.length > 0 && !loading}
      <div class="warn-box" role="status">
        <span class="warn-title">排版提示</span>
        <span>{warnings.join('；')}</span>
      </div>
    {/if}
    <div class="sheet-scroll live-sheet-scroll" bind:this={scrollEl}>
      <div class="jianpu-pages" class:live-dim={loading}>
        {#each pageSvgs as svg, index (index)}
          <div
            class="live-sheet-page"
            class:clickable={followCols.length > 0}
            bind:this={pageEls[index]}
            title={followCols.length > 0 ? '点击音符跳转到对应播放时间' : undefined}
          >
            {@html svg}
            {#each activePgBoxes.get(index) ?? [] as box}
              <div
                class="live-hl play"
                style={overlayStyle(box, index)}
                aria-hidden="true"
              ></div>
            {/each}
          </div>
        {/each}
      </div>
    </div>
  {:else}
    <div class="state-box">没有可显示的简谱预览。</div>
  {/if}
</section>
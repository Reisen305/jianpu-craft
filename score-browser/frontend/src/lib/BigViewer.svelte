<script module lang="ts">
  import type { CompileNote, StaffBox, StaffMapEntry, StaffPageSize } from './api';
  import type { FollowColumn } from './follow';

  export type BigViewItem =
    | { kind: 'image'; src: string; alt?: string }
    | { kind: 'svg'; svg: string }
    | {
        kind: 'jianpu';
        pages: string[];
        followCols: FollowColumn[];
        song: string;
        group: string;
      }
    | {
        kind: 'staff';
        abc?: string;
        svgPages?: string[];
        pageSizes?: StaffPageSize[];
        boxes?: StaffBox[];
        song: string;
        group: string;
        staffMap?: StaffMapEntry[];
        notes?: CompileNote[];
      };
</script>

<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import StaffPreview from './StaffPreview.svelte';
  import StaffSvgPreview from './StaffSvgPreview.svelte';
  import { activeFollowIndex, parseViewBox, type FollowBox } from './follow';
  import {
    pickSeekTime,
    playback,
    requestPlaybackSeek,
    seekPlaybackBy,
    seekPlaybackTo,
    togglePlayback,
  } from './playback.svelte';

  let {
    items,
    initialIndex = 0,
    title,
    subtitle = '',
    songName = '',
    onClose,
  }: {
    items: BigViewItem[];
    initialIndex?: number;
    title: string;
    subtitle?: string;
    songName?: string;
    onClose: () => void;
  } = $props();

  const ZOOM_MIN = 1;
  const ZOOM_MAX = 3;
  const ZOOM_STEP = 0.25;

  function clampIndex(value: number, count: number): number {
    if (count <= 0) return 0;
    return Math.min(count - 1, Math.max(0, Math.floor(value) || 0));
  }

  function clampZoom(value: number): number {
    return Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value)) * 100) / 100;
  }

  const startIndex = untrack(() => clampIndex(initialIndex, items.length));
  let index = $state(startIndex);
  let zoom = $state(ZOOM_MIN);
  let dragging = $state(false);
  let stageEl = $state<HTMLDivElement | null>(null);
  let closeBtn = $state<HTMLButtonElement | null>(null);
  let dragOrigin: { x: number; y: number; left: number; top: number } | null = null;
  let dragMoved = false;
  let suppressClick = false;
  let suppressTimer: ReturnType<typeof setTimeout> | null = null;
  let zoomSeq = 0;
  const pointers = new Map<number, { x: number; y: number }>();
  let pinching = false;
  let pinchStart: { dist: number; zoom: number } | null = null;
  let progressDrag = $state<number | null>(null);
  let jianpuPageEl = $state<HTMLDivElement | undefined>();

  const jianpuItem = $derived.by(() => {
    const first = items[0];
    return first?.kind === 'jianpu' ? first : null;
  });
  const currentItem = $derived(jianpuItem ?? items[index]);
  const pageCount = $derived(jianpuItem ? jianpuItem.pages.length : items.length);
  const isStaff = $derived(currentItem?.kind === 'staff');
  const isJianpu = $derived(currentItem?.kind === 'jianpu');
  const jianpuSvg = $derived(isJianpu && jianpuItem ? (jianpuItem.pages[index] ?? '') : '');
  const jianpuViewBox = $derived(isJianpu ? parseViewBox(jianpuSvg) : null);
  const jianpuFollowIdx = $derived.by(() => {
    if (!jianpuItem || !playback.playing) return -1;
    if (playback.song !== jianpuItem.song || playback.group !== jianpuItem.group) return -1;
    return activeFollowIndex(jianpuItem.followCols, playback.current);
  });
  const jianpuActiveBoxes = $derived.by(() => {
    if (!jianpuItem || jianpuFollowIdx < 0) return [];
    const col = jianpuItem.followCols[jianpuFollowIdx];
    if (!col) return [];
    return col.boxes.filter((box) => box.pg === index);
  });
  const zoomPercent = $derived(Math.round(zoom * 100));
  const hintText = $derived(
    [
      pageCount > 1 && !isStaff ? '← → 翻页' : '',
      '+ / − 缩放（Ctrl+滚轮 / 双击）',
      '0 重置',
      '拖动平移',
      'Esc 关闭',
    ]
      .filter(Boolean)
      .join(' · '),
  );

  const playerAvailable = $derived(Boolean(songName && playback.song === songName));
  const playerDuration = $derived(playerAvailable ? playback.duration : 0);
  const modeLabel = $derived(
    playback.mode === 'score'
      ? '试听'
      : playback.mode === 'source'
        ? '原曲'
        : playback.mode === 'mix'
          ? '混音'
          : '',
  );
  const shownCurrent = $derived.by(() => {
    const total = playerDuration;
    if (progressDrag != null && total > 0) {
      return Math.min(total, Math.max(0, (progressDrag / 1000) * total));
    }
    return Math.min(total || playback.current, Math.max(0, playback.current));
  });
  const seekValue = $derived(
    playerDuration > 0
      ? Math.round(
          progressDrag != null
            ? progressDrag
            : Math.min(1, Math.max(0, playback.current / playerDuration)) * 1000,
        )
      : 0,
  );
  const playedPct = $derived(
    playerDuration > 0
      ? Math.min(
          100,
          Math.max(
            0,
            progressDrag != null ? progressDrag / 10 : (playback.current / playerDuration) * 100,
          ),
        )
      : 0,
  );
  const playLabel = $derived(
    playback.loading ? '正在准备播放…' : playback.playing ? '暂停' : '播放',
  );

  function fmtClock(sec: number): string {
    const total = Math.max(0, Math.round(Number.isFinite(sec) ? sec : 0));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  }

  function onProgressInput(event: Event): void {
    const value = Number((event.currentTarget as HTMLInputElement).value);
    if (Number.isFinite(value)) progressDrag = Math.min(1000, Math.max(0, value));
  }

  function onProgressCommit(event: Event): void {
    const raw = Number((event.currentTarget as HTMLInputElement).value);
    progressDrag = null;
    if (!Number.isFinite(raw) || playerDuration <= 0) return;
    const target = Math.min(
      playerDuration,
      Math.max(0, (raw / 1000) * playerDuration),
    );
    seekPlaybackTo(target);
  }

  function releasePointer(pointerId: number): void {
    try {
      if (stageEl?.hasPointerCapture?.(pointerId)) {
        stageEl.releasePointerCapture(pointerId);
      }
    } catch {
      // 某些环境不支持指针捕获
    }
  }

  function resetPointerState(): void {
    for (const id of pointers.keys()) releasePointer(id);
    pointers.clear();
    dragOrigin = null;
    dragMoved = false;
    dragging = false;
    pinching = false;
    pinchStart = null;
  }

  function blockNextClick(): void {
    suppressClick = true;
    if (suppressTimer) clearTimeout(suppressTimer);
    suppressTimer = setTimeout(() => {
      suppressClick = false;
      suppressTimer = null;
    }, 80);
  }

  function movePage(delta: number): void {
    if (pageCount < 2) return;
    index = (index + delta + pageCount) % pageCount;
    resetPointerState();
  }

  function jianpuBoxStyle(box: FollowBox): string {
    const vb = jianpuViewBox;
    if (!vb) return '';
    const left = ((box.x - vb.x) / vb.w) * 100;
    const top = ((box.y - vb.y) / vb.h) * 100;
    const width = (box.w / vb.w) * 100;
    const height = (box.h / vb.h) * 100;
    return `left:${left.toFixed(3)}%;top:${top.toFixed(3)}%;width:${width.toFixed(3)}%;height:${height.toFixed(3)}%;`;
  }

  function onJianpuPageClick(event: MouseEvent): void {
    if (!jianpuItem) return;
    const el = jianpuPageEl;
    const vb = jianpuViewBox;
    if (!el || !vb) return;
    const rect = el.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return;
    const x = vb.x + ((event.clientX - rect.left) / rect.width) * vb.w;
    const y = vb.y + ((event.clientY - rect.top) / rect.height) * vb.h;
    const times: number[] = [];
    for (const col of jianpuItem.followCols) {
      for (const box of col.boxes) {
        if (
          box.pg === index &&
          x >= box.x &&
          x <= box.x + box.w &&
          y >= box.y &&
          y <= box.y + box.h
        ) {
          times.push(col.t);
          break;
        }
      }
    }
    if (times.length === 0) return;
    const t = pickSeekTime(times, jianpuItem.song, jianpuItem.group);
    if (Number.isFinite(t)) requestPlaybackSeek(jianpuItem.song, jianpuItem.group, t);
  }

  $effect(() => {
    const el = jianpuPageEl;
    if (!el) return;
    const handler = (event: MouseEvent) => onJianpuPageClick(event);
    el.addEventListener('click', handler);
    return () => el.removeEventListener('click', handler);
  });

  let lastFollowIdx = -1;
  $effect(() => {
    const idx = jianpuFollowIdx;
    if (!jianpuItem || idx < 0) {
      lastFollowIdx = -1;
      return;
    }
    if (idx === lastFollowIdx) return;
    lastFollowIdx = idx;
    const first = jianpuItem.followCols[idx]?.boxes?.[0];
    if (first && first.pg >= 0 && first.pg < pageCount && first.pg !== index) {
      index = first.pg;
      resetPointerState();
    }
  });

  // 简谱大图放大后，播放跟随进入当前列时把高亮带带进可视区
  $effect(() => {
    const idx = jianpuFollowIdx;
    const pageIndex = index;
    const boxes = jianpuActiveBoxes;
    const stage = stageEl;
    const zoomLevel = zoom;
    if (!jianpuItem || idx < 0 || boxes.length === 0 || !stage || zoomLevel <= ZOOM_MIN) return;
    requestAnimationFrame(() => {
      const currentStage = stageEl;
      if (!currentStage) return;
      const hl = currentStage.querySelector<HTMLElement>('.jianpu-big-sheet .live-hl.play');
      if (!hl) return;
      const rect = hl.getBoundingClientRect();
      const sr = currentStage.getBoundingClientRect();
      const margin = 56;
      if (rect.top < sr.top + margin || rect.bottom > sr.bottom - margin) {
        currentStage.scrollTop +=
          rect.top + rect.height / 2 - (sr.top + currentStage.clientHeight / 2);
      }
      if (rect.left < sr.left + margin || rect.right > sr.right - margin) {
        currentStage.scrollLeft +=
          rect.left + rect.width / 2 - (sr.left + currentStage.clientWidth / 2);
      }
    });
  });

  async function applyZoomAt(
    next: number,
    clientX?: number,
    clientY?: number,
  ): Promise<void> {
    const clamped = clampZoom(next);
    if (clamped === zoom) return;
    const stage = stageEl;
    let vx = 0;
    let vy = 0;
    let fx = 0.5;
    let fy = 0.5;
    if (stage) {
      const rect = stage.getBoundingClientRect();
      const centerX = clientX != null ? clientX - rect.left : stage.clientWidth / 2;
      const centerY = clientY != null ? clientY - rect.top : stage.clientHeight / 2;
      vx = Math.min(stage.clientWidth, Math.max(0, centerX));
      vy = Math.min(stage.clientHeight, Math.max(0, centerY));
      fx = stage.scrollWidth > 0 ? (stage.scrollLeft + vx) / stage.scrollWidth : 0.5;
      fy = stage.scrollHeight > 0 ? (stage.scrollTop + vy) / stage.scrollHeight : 0.5;
    }
    zoom = clamped;
    const seq = ++zoomSeq;
    await tick();
    if (seq !== zoomSeq) return;
    const nextStage = stageEl;
    if (!nextStage) return;
    if (clamped <= ZOOM_MIN) {
      nextStage.scrollLeft = 0;
      nextStage.scrollTop = 0;
      return;
    }
    nextStage.scrollLeft = Math.max(0, fx * nextStage.scrollWidth - vx);
    nextStage.scrollTop = Math.max(0, fy * nextStage.scrollHeight - vy);
  }

  async function setZoom(next: number): Promise<void> {
    const clamped = clampZoom(next);
    if (clamped === zoom) return;
    if (clamped <= ZOOM_MIN) resetPointerState();
    await applyZoomAt(clamped);
  }

  function onDoubleClick(event: MouseEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    if (zoom <= ZOOM_MIN + 0.01) void applyZoomAt(2, event.clientX, event.clientY);
    else void setZoom(ZOOM_MIN);
  }

  function onWheelZoom(event: WheelEvent): void {
    if (!event.ctrlKey && !event.metaKey) return;
    const stage = stageEl;
    if (!stage || event.deltaY === 0) return;
    event.preventDefault();
    const unit =
      event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1;
    const factor = Math.exp(-event.deltaY * unit * 0.0015);
    void applyZoomAt(zoom * factor, event.clientX, event.clientY);
  }

  function startPinch(): void {
    const pts = Array.from(pointers.values());
    if (pts.length < 2) return;
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    if (!(dist > 0)) return;
    pinchStart = { dist, zoom };
    pinching = true;
    dragOrigin = null;
    dragMoved = false;
    dragging = false;
    const stage = stageEl;
    if (stage) {
      for (const id of pointers.keys()) {
        try {
          stage.setPointerCapture(id);
        } catch {
          // 某些环境不支持指针捕获，仍可继续双指缩放
        }
      }
    }
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    const stage = stageEl;
    if (!stage) return;
    // 鼠标在 100% 时不接管，避免影响普通点击；触摸在 100% 也接管，用于单指平移和双指缩放。
    if (event.pointerType === 'mouse' && zoom <= ZOOM_MIN) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size >= 2) {
      if (event.pointerType !== 'mouse') startPinch();
      return;
    }
    // 按下时先不抢指针捕获，也不阻止默认行为；移动超过阈值才进入拖动，
    // 这样放大后直接点击音符仍能正常触发谱面跳转。
    dragOrigin = {
      x: event.clientX,
      y: event.clientY,
      left: stage.scrollLeft,
      top: stage.scrollTop,
    };
    dragMoved = false;
  }

  function onPointerMove(event: PointerEvent): void {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinching) {
      const pts = Array.from(pointers.values());
      if (pts.length >= 2 && pinchStart) {
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (dist > 0) {
          event.preventDefault();
          const midX = (pts[0].x + pts[1].x) / 2;
          const midY = (pts[0].y + pts[1].y) / 2;
          const next = clampZoom(pinchStart.zoom * (dist / pinchStart.dist));
          void applyZoomAt(next, midX, midY);
        }
      }
      return;
    }
    if (!dragOrigin || !stageEl) return;
    const dx = event.clientX - dragOrigin.x;
    const dy = event.clientY - dragOrigin.y;
    if (!dragMoved) {
      if (Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
      dragMoved = true;
      dragging = true;
      try {
        stageEl.setPointerCapture(event.pointerId);
      } catch {
        // 某些环境不支持指针捕获，仍可拖动
      }
    }
    event.preventDefault();
    stageEl.scrollLeft = dragOrigin.left - dx;
    stageEl.scrollTop = dragOrigin.top - dy;
  }

  function endDrag(event?: PointerEvent): void {
    const moved = dragMoved;
    dragOrigin = null;
    dragMoved = false;
    dragging = false;
    if (event) releasePointer(event.pointerId);
    if (moved) blockNextClick();
  }

  function finishPointer(event: PointerEvent): void {
    pointers.delete(event.pointerId);
    if (pinching) {
      if (pointers.size < 2) {
        pinching = false;
        pinchStart = null;
        dragOrigin = null;
        dragMoved = false;
        dragging = false;
        for (const id of pointers.keys()) releasePointer(id);
        releasePointer(event.pointerId);
        blockNextClick();
      }
      return;
    }
    if (!dragOrigin) return;
    endDrag(event);
  }

  function onPointerLeave(event: PointerEvent): void {
    if (event.pointerType === 'mouse') finishPointer(event);
  }

  $effect(() => {
    const stage = stageEl;
    if (!stage) return;
    const handler = (event: MouseEvent) => {
      if (!suppressClick) return;
      suppressClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    stage.addEventListener('click', handler, true);
    return () => stage.removeEventListener('click', handler, true);
  });

  $effect(() => {
    const stage = stageEl;
    if (!stage) return;
    stage.addEventListener('wheel', onWheelZoom, { passive: false });
    return () => stage.removeEventListener('wheel', onWheelZoom);
  });

  function onKeyDown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    const interactive =
      target instanceof Element &&
      Boolean(target.closest('button, a, input, select, textarea, [contenteditable="true"]'));
    const inputLike =
      target instanceof Element &&
      Boolean(target.closest('input, select, textarea, [contenteditable="true"]'));

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
      return;
    }
    if (inputLike) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (pageCount < 2) return;
      if (!event.repeat) movePage(event.key === 'ArrowLeft' ? -1 : 1);
      return;
    }
    if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      event.stopImmediatePropagation();
      void setZoom(zoom + ZOOM_STEP);
      return;
    }
    if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      event.stopImmediatePropagation();
      void setZoom(zoom - ZOOM_STEP);
      return;
    }
    if (event.key === '0') {
      event.preventDefault();
      event.stopImmediatePropagation();
      void setZoom(ZOOM_MIN);
      return;
    }
    if ((event.key === ' ' || event.code === 'Space') && !interactive) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }

  $effect(() => {
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  });

  onMount(() => {
    closeBtn?.focus();
  });
</script>

{#snippet transportControls()}
  <button
    class="bigviewer-play"
    class:playing={playback.playing}
    type="button"
    disabled={playback.loading}
    aria-label={playLabel}
    title={playLabel}
    onclick={() => togglePlayback()}
  >
    {#if playback.loading}
      <span class="mini-spinner" aria-hidden="true"></span>
    {:else if playback.playing}
      ❚❚
    {:else}
      ▶
    {/if}
  </button>
  {#if modeLabel}
    <span class="bigviewer-mode">{modeLabel}</span>
  {/if}
  <button
    class="bigviewer-skip"
    type="button"
    title="快退 5 秒"
    disabled={playerDuration <= 0}
    onclick={() => seekPlaybackBy(-5)}
  >−5s</button>
  <input
    class="bigviewer-seek player-seek"
    type="range"
    min="0"
    max="1000"
    step="1"
    value={seekValue}
    disabled={playerDuration <= 0}
    aria-label="大图播放进度"
    style={`--played: ${playedPct}%`}
    oninput={onProgressInput}
    onchange={onProgressCommit}
  />
  <button
    class="bigviewer-skip"
    type="button"
    title="快进 5 秒"
    disabled={playerDuration <= 0}
    onclick={() => seekPlaybackBy(5)}
  >+5s</button>
  <span class="bigviewer-time">{fmtClock(shownCurrent)} / {fmtClock(playerDuration)}</span>
{/snippet}

<div class="bigviewer" role="dialog" aria-modal="true" aria-label={`${title} 大图`}>
  <header class="bigviewer-bar">
    <div class="bigviewer-title">
      <span class="bigviewer-name">{title}</span>
      {#if subtitle}
        <span class="bigviewer-sub">{subtitle}</span>
      {/if}
    </div>

    {#if !isStaff}
      {#if pageCount > 1}
        <div class="pager" aria-label="大图翻页">
          <button class="icon-btn" type="button" aria-label="上一页" onclick={() => movePage(-1)}>‹</button>
          <span>{index + 1} / {pageCount}</span>
          <button class="icon-btn" type="button" aria-label="下一页" onclick={() => movePage(1)}>›</button>
        </div>
      {:else if pageCount === 1}
        <span class="bigviewer-pagecount">1 / 1</span>
      {/if}
    {/if}

    {#if playerAvailable}
      <div class="bigviewer-player bigviewer-player-inline" role="group" aria-label="大图播放控制">
        {@render transportControls()}
      </div>
    {/if}

    <div class="bigviewer-zoom" aria-label="大图缩放">
      <button
        type="button"
        aria-label="缩小"
        title="缩小（−）"
        disabled={zoom <= ZOOM_MIN}
        onclick={() => void setZoom(zoom - ZOOM_STEP)}
      >−</button>
      <span class="bigviewer-zoom-value">{zoomPercent}%</span>
      <button
        type="button"
        aria-label="放大"
        title="放大（＋）"
        disabled={zoom >= ZOOM_MAX}
        onclick={() => void setZoom(zoom + ZOOM_STEP)}
      >＋</button>
      <button
        type="button"
        class="bigviewer-reset"
        title="恢复整页显示（0）"
        disabled={zoom <= ZOOM_MIN}
        onclick={() => void setZoom(ZOOM_MIN)}
      >重置</button>
    </div>

    <button
      class="bigviewer-close"
      type="button"
      aria-label="关闭大图"
      title="关闭（Esc）"
      bind:this={closeBtn}
      onclick={onClose}
    >×</button>
  </header>

  <div
    class="bigviewer-stage"
    class:can-pan={zoom > ZOOM_MIN}
    class:dragging
    role="region"
    aria-label="谱面大图内容"
    bind:this={stageEl}
    style={`--viewer-zoom: ${zoom}`}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={finishPointer}
    onpointercancel={finishPointer}
    onpointerleave={onPointerLeave}
    ondblclick={onDoubleClick}
  >
    {#if currentItem}
      <div
        class="viewer-page"
        class:staff-page={currentItem.kind === 'staff'}
        class:jianpu-big-page={currentItem.kind === 'jianpu'}
      >
        {#if currentItem.kind === 'jianpu'}
          <div
            class="jianpu-big-sheet"
            class:clickable={jianpuItem?.followCols.length ? true : false}
            bind:this={jianpuPageEl}
            title={jianpuItem?.followCols.length ? '点击音符跳转到对应播放时间' : undefined}
          >
            {@html jianpuSvg}
            {#each jianpuActiveBoxes as box}
              <div class="live-hl play" style={jianpuBoxStyle(box)} aria-hidden="true"></div>
            {/each}
          </div>
        {:else if currentItem.kind === 'svg'}
          {@html currentItem.svg}
        {:else if currentItem.kind === 'staff'}
          {#if currentItem.svgPages?.length}
            <StaffSvgPreview
              svgPages={currentItem.svgPages}
              pageSizes={currentItem.pageSizes ?? []}
              boxes={currentItem.boxes ?? []}
              song={currentItem.song}
              group={currentItem.group}
              notes={currentItem.notes ?? []}
            />
          {:else}
            <StaffPreview
              abc={currentItem.abc ?? ''}
              song={currentItem.song}
              group={currentItem.group}
              staffMap={currentItem.staffMap ?? []}
              notes={currentItem.notes ?? []}
            />
          {/if}
        {:else}
          <img
            src={currentItem.src}
            alt={currentItem.alt ?? `${title} 第 ${index + 1} 页`}
          />
        {/if}
      </div>
    {:else}
      <div class="viewer-empty">没有可显示的谱面。</div>
    {/if}
  </div>

  {#if playerAvailable}
    <div class="bigviewer-player bigviewer-player-bottom" role="group" aria-label="大图播放控制">
      {@render transportControls()}
    </div>
  {/if}

  <footer class="bigviewer-hint">
    {hintText}
  </footer>
</div>
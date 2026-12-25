<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import type { CompileNote, StaffBox, StaffPageSize } from './api';
  import { activeFollowIndex } from './follow';
  import { pickSeekTime, playback, requestPlaybackSeek } from './playback.svelte';

  let {
    svgPages = [],
    pageSizes = [],
    boxes = [],
    song = '',
    group = '',
    notes = [],
    locateSp = null,
    onNoteClick,
  }: {
    svgPages: string[];
    pageSizes?: StaffPageSize[];
    boxes?: StaffBox[];
    song?: string;
    group?: string;
    notes?: CompileNote[];
    locateSp?: [number, number] | null;
    onNoteClick?: (sp: [number, number]) => void;
  } = $props();

  let host: HTMLDivElement | undefined = $state();
  let destroyed = false;

  interface StaffColumn {
    t: number;
    keys: string[];
  }

  function spKey(sp: [number, number]): string {
    return `${sp[0]}:${sp[1]}`;
  }

  function boxKey(box: StaffBox): string {
    return `${box.sp[0]}:${box.sp[1]}:${box.pg}:${Math.round(box.x)}:${Math.round(box.y)}`;
  }

  function parseSvgSize(svg: string): StaffPageSize {
    const width = /\bwidth="([\d.]+)"/.exec(svg)?.[1];
    const height = /\bheight="([\d.]+)"/.exec(svg)?.[1];
    if (width && height) return { w: Number(width), h: Number(height) };
    const viewBox = /\bviewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
    if (viewBox) return { w: Number(viewBox[1]), h: Number(viewBox[2]) };
    return { w: 794, h: 1123 };
  }

  const sizes = $derived.by(() => {
    const parsed = svgPages.map(parseSvgSize);
    return svgPages.map((_, i) => {
      const given = pageSizes[i];
      return given && given.w > 0 && given.h > 0 ? given : parsed[i];
    });
  });

  const columns = $derived.by((): StaffColumn[] => {
    const cols = new Map<number, { t: number; keys: Set<string> }>();
    for (const note of notes ?? []) {
      if (!note || !Number.isFinite(note.t) || !Array.isArray(note.sp) || note.sp.length < 2) continue;
      const [a, b] = note.sp;
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      const bucket = Math.round(note.t * 1000);
      let col = cols.get(bucket);
      if (!col) {
        col = { t: note.t, keys: new Set<string>() };
        cols.set(bucket, col);
      }
      col.keys.add(`${a}:${b}`);
    }
    return [...cols.values()]
      .sort((a, b) => a.t - b.t)
      .map((col) => ({ t: col.t, keys: [...col.keys] }));
  });

  function handlePageClick(event: MouseEvent, pg: number): void {
    if (!(event.currentTarget instanceof HTMLElement)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const size = sizes[pg];
    if (!size || rect.width <= 0 || rect.height <= 0) return;
    const x = ((event.clientX - rect.left) / rect.width) * size.w;
    const y = ((event.clientY - rect.top) / rect.height) * size.h;
    let best: StaffBox | null = null;
    let bestDist = Infinity;
    for (const box of boxes) {
      if (box.pg !== pg) continue;
      const pad = 7;
      const dx =
        x < box.x - pad ? box.x - pad - x : x > box.x + box.w + pad ? x - (box.x + box.w + pad) : 0;
      const dy =
        y < box.y - pad ? box.y - pad - y : y > box.y + box.h + pad ? y - (box.y + box.h + pad) : 0;
      const dist = dx * dx + dy * dy;
      if (dist < bestDist) {
        bestDist = dist;
        best = box;
      }
    }
    if (best && bestDist <= 81) handleBoxClick(best);
  }

  const activeIdx = $derived.by(() => {
    if (!playback.playing) return -1;
    if (song && (playback.song !== song || playback.group !== group)) return -1;
    if (columns.length === 0) return -1;
    return activeFollowIndex(columns, playback.current);
  });

  const activeKeys = $derived.by(() => {
    const col = activeIdx >= 0 ? columns[activeIdx] : null;
    return new Set(col?.keys ?? []);
  });

  const activeByPage = $derived.by(() =>
    svgPages.map((_, pg) => boxes.filter((b) => b.pg === pg && activeKeys.has(spKey(b.sp)))),
  );

  const locateKey = $derived(
    locateSp && locateSp.length >= 2 ? `${locateSp[0]}:${locateSp[1]}` : '',
  );
  const locateByPage = $derived.by(() =>
    svgPages.map((_, pg) => boxes.filter((b) => b.pg === pg && spKey(b.sp) === locateKey)),
  );

  function boxStyle(box: StaffBox, size: StaffPageSize, pad = 0): string {
    const x = Math.max(0, box.x - pad);
    const y = Math.max(0, box.y - pad);
    const right = Math.min(size.w, box.x + box.w + pad);
    const bottom = Math.min(size.h, box.y + box.h + pad);
    const w = Math.max(1, right - x);
    const h = Math.max(1, bottom - y);
    return `left:${((x / size.w) * 100).toFixed(4)}%;top:${((y / size.h) * 100).toFixed(4)}%;width:${((w / size.w) * 100).toFixed(4)}%;height:${((h / size.h) * 100).toFixed(4)}%`;
  }

  function reveal(el: HTMLElement): void {
    if (destroyed || !el.isConnected) return;
    const rect = el.getBoundingClientRect();
    const bigStage = host?.closest('.bigviewer-stage') as HTMLElement | null;
    if (bigStage) {
      const sr = bigStage.getBoundingClientRect();
      const margin = 48;
      if (rect.top < sr.top + margin || rect.bottom > sr.bottom - margin) {
        bigStage.scrollTop += rect.top + rect.height / 2 - (sr.top + bigStage.clientHeight / 2);
      }
      if (rect.left < sr.left + 24 || rect.right > sr.right - 24) {
        bigStage.scrollLeft += rect.left + rect.width / 2 - (sr.left + bigStage.clientWidth / 2);
      }
      return;
    }
    const pane = host?.closest('.script-preview-scroll') as HTMLElement | null;
    if (pane) {
      const pr = pane.getBoundingClientRect();
      const margin = 28;
      if (rect.top < pr.top + margin || rect.bottom > pr.bottom - margin) {
        pane.scrollTop += rect.top + rect.height / 2 - (pr.top + pane.clientHeight / 2);
      }
      if (rect.left < pr.left + 16 || rect.right > pr.right - 16) {
        pane.scrollLeft += rect.left + rect.width / 2 - (pr.left + pane.clientWidth / 2);
      }
      return;
    }
    const content = host?.closest('.content-scroll') as HTMLElement | null;
    if (content) {
      const cr = content.getBoundingClientRect();
      if (rect.top < cr.top + 32 || rect.bottom > cr.bottom - 32) {
        content.scrollTop += rect.top + rect.height / 2 - (cr.top + content.clientHeight / 2);
      }
    }
  }

  function handleBoxClick(box: StaffBox): void {
    const key = spKey(box.sp);
    onNoteClick?.(box.sp);
    const times: number[] = [];
    for (const col of columns) {
      if (col.keys.includes(key)) times.push(col.t);
    }
    if (times.length === 0) return;
    const t = pickSeekTime(times, song, group);
    if (Number.isFinite(t)) requestPlaybackSeek(song, group, t);
  }

  $effect(() => {
    const key = locateKey;
    if (!key || !host) return;
    void tick().then(() => {
      if (!host || !key) return;
      const el = host.querySelector<HTMLElement>('.staff-locate-hl');
      if (el) reveal(el);
    });
  });

  $effect(() => {
    const idx = activeIdx;
    if (idx < 0 || !host) return;
    void tick().then(() => {
      if (!host || activeIdx < 0) return;
      const el = host.querySelector<HTMLElement>('.staff-follow-hl');
      if (el) reveal(el);
    });
  });

  onDestroy(() => {
    destroyed = true;
  });
</script>

<div class="staff-svg-host" bind:this={host}>
  {#each svgPages as svg, pg (pg)}
    <div
      class="staff-svg-page"
      class:staff-clickable={boxes.length > 0}
      style={`aspect-ratio:${sizes[pg].w} / ${sizes[pg].h};`}
      role="presentation"
      onclick={(event) => handlePageClick(event, pg)}
    >
      {@html svg}
      {#each activeByPage[pg] as box (boxKey(box))}
        <div
          class="live-hl play staff-follow-hl"
          style={boxStyle(box, sizes[pg], 2)}
          aria-hidden="true"
        ></div>
      {/each}
      {#each locateByPage[pg] as box (boxKey(box))}
        <div
          class="live-hl locate staff-locate-hl"
          style={boxStyle(box, sizes[pg], 3)}
          aria-hidden="true"
        ></div>
      {/each}
    </div>
  {/each}
</div>
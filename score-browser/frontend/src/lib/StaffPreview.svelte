<script module lang="ts">
  type AbcJs = {
    renderAbc: (el: HTMLElement, abc: string, options?: Record<string, unknown>) => unknown[];
  };

  let abcPromise: Promise<AbcJs> | null = null;

  function loadAbcjs(): Promise<AbcJs> {
    const existing = (window as unknown as { ABCJS?: AbcJs }).ABCJS;
    if (existing) return Promise.resolve(existing);
    if (!abcPromise) {
      abcPromise = new Promise<AbcJs>((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '/abcjs-basic-min.js';
        script.async = true;
        script.onload = () => {
          const lib = (window as unknown as { ABCJS?: AbcJs }).ABCJS;
          if (lib?.renderAbc) resolve(lib);
          else {
            abcPromise = null;
            reject(new Error('abcjs 已加载，但没有找到 renderAbc'));
          }
        };
        script.onerror = () => {
          abcPromise = null;
          reject(new Error('abcjs 脚本加载失败（/abcjs-basic-min.js）'));
        };
        document.head.appendChild(script);
      });
    }
    return abcPromise;
  }
</script>

<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import type { CompileNote, StaffMapEntry } from './api';
  import { errorMessage } from './format';
  import { activeFollowIndex } from './follow';
  import { pickSeekTime, playback, requestPlaybackSeek } from './playback.svelte';

  let {
    abc,
    song = '',
    group = '',
    staffMap = [],
    notes = [],
    locateSp = null,
    onNoteClick,
  }: {
    abc: string;
    song?: string;
    group?: string;
    staffMap?: StaffMapEntry[];
    notes?: CompileNote[];
    locateSp?: [number, number] | null;
    onNoteClick?: (sp: [number, number]) => void;
  } = $props();

  let host: HTMLDivElement | undefined = $state();
  let error = $state('');
  let loading = $state(true);
  let rendered = $state.raw<{ text: string; tunes: unknown } | null>(null);
  let seq = 0;
  let destroyed = false;
  let resizeObserver: ResizeObserver | null = null;
  let resizeRaf = 0;

  type AbcElement = {
    el_type?: string;
    startChar: number;
    abselem?: { elemset?: Element[] };
    elemset?: Element[];
  };

  type TuneLike = {
    lines?: Array<{
      staff?: Array<{ voices?: Array<Array<AbcElement>> }>;
    }>;
  };

  interface StaffEntry {
    nodes: Element[];
    spKey: string | null;
    lineKey: string;
  }

  interface StaffColumnItem {
    spKey: string;
    nodes: Element[];
    lineKeys: string[];
  }

  interface StaffColumn {
    t: number;
    items: StaffColumnItem[];
  }

  function addBarNumbers(el: HTMLElement, tunes: unknown): void {
    const NS = 'http://www.w3.org/2000/svg';
    const lineStarts: number[] = [];
    for (const tune of (tunes as TuneLike[]) ?? []) {
      let bar = 1;
      for (const line of tune.lines ?? []) {
        if (!line.staff) continue;
        lineStarts.push(bar);
        for (const entry of line.staff[0]?.voices?.[0] ?? []) {
          if (entry.el_type === 'bar') bar += 1;
        }
      }
    }
    let seen = 0;
    for (const svg of el.querySelectorAll('svg')) {
      const staff = svg.querySelector('.abcjs-staff');
      if (!staff) continue;
      const idx = seen++;
      if (!(lineStarts[idx] > 1)) continue;
      let box: DOMRect | undefined;
      try {
        box = (staff as SVGGraphicsElement).getBBox();
      } catch {
        // 量不到尺寸就跳过行首小节号
      }
      if (!box) continue;
      const num = document.createElementNS(NS, 'text');
      num.textContent = String(lineStarts[idx]);
      num.setAttribute('x', String(Math.max(2, box.x - 18)));
      num.setAttribute('y', String(box.y - 4));
      num.setAttribute('font-size', '13');
      num.setAttribute('font-style', 'italic');
      num.setAttribute('class', 'abcjs-measure-num');
      svg.append(num);
    }
  }

  /** abcjs 的元素区间会把前导空白与和弦注释 `"Dm"` 算进去，跳过它们找到真正的音符字符。 */
  function abcNoteChar(text: string, startChar: number): number {
    let i = Math.max(0, startChar | 0);
    while (i < text.length) {
      const ch = text[i];
      if (/\s/.test(ch)) {
        i += 1;
        continue;
      }
      if (ch === '"') {
        const end = text.indexOf('"', i + 1);
        if (end < 0) break;
        i = end + 1;
        continue;
      }
      if (ch === '[') {
        const end = text.indexOf(']', i + 1);
        if (end < 0) break;
        i = end + 1;
        continue;
      }
      break;
    }
    return i;
  }

  function buildStaffEntries(
    text: string,
    tunes: unknown,
    map: StaffMapEntry[] | undefined,
  ): StaffEntry[] {
    const byChar = new Map<number, string>();
    for (const item of map ?? []) {
      if (!item || !Number.isFinite(item.at) || !Array.isArray(item.sp) || item.sp.length < 2) {
        continue;
      }
      const [a, b] = item.sp;
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      byChar.set(item.at, `${a}:${b}`);
    }
    if (byChar.size === 0) return [];

    const out: StaffEntry[] = [];
    ((tunes as TuneLike[]) ?? []).forEach((tune, ti) => {
      (tune.lines ?? []).forEach((line, li) => {
        const lineKey = `${ti}:${li}`;
        for (const staff of line.staff ?? []) {
          for (const voice of staff.voices ?? []) {
            for (const el of voice ?? []) {
              if (!el || (el.el_type !== 'note' && el.el_type !== 'rest')) continue;
              const rawNodes = el.abselem?.elemset ?? el.elemset ?? [];
              const nodes = rawNodes.filter((n): n is Element => n instanceof Element);
              if (nodes.length === 0) continue;
              const spKey = byChar.get(abcNoteChar(text, el.startChar)) ?? null;
              out.push({ nodes, spKey, lineKey });
            }
          }
        }
      });
    });
    return out;
  }

  /** 按演奏时间把五线谱音符分列；同一时刻起音算一列，保留反复段各遍。 */
  function buildStaffColumns(entries: StaffEntry[], noteList: CompileNote[]): StaffColumn[] {
    if (entries.length === 0 || noteList.length === 0) return [];

    const nodesBySp = new Map<string, Element[]>();
    const linesBySp = new Map<string, string[]>();
    for (const entry of entries) {
      if (!entry.spKey) continue;
      const nodes = nodesBySp.get(entry.spKey);
      if (nodes) nodes.push(...entry.nodes);
      else nodesBySp.set(entry.spKey, [...entry.nodes]);
      const lines = linesBySp.get(entry.spKey);
      if (lines) {
        if (!lines.includes(entry.lineKey)) lines.push(entry.lineKey);
      } else {
        linesBySp.set(entry.spKey, [entry.lineKey]);
      }
    }

    const cols = new Map<number, { t: number; items: StaffColumnItem[] }>();
    for (const note of noteList) {
      if (!note || !Number.isFinite(note.t) || !Array.isArray(note.sp) || note.sp.length < 2) {
        continue;
      }
      const [a, b] = note.sp;
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      const spKey = `${a}:${b}`;
      const nodes = nodesBySp.get(spKey);
      if (!nodes || nodes.length === 0) continue;
      const bucket = Math.round(note.t * 1000);
      let col = cols.get(bucket);
      if (!col) {
        col = { t: note.t, items: [] };
        cols.set(bucket, col);
      }
      col.items.push({ spKey, nodes, lineKeys: linesBySp.get(spKey) ?? [] });
    }
    return [...cols.values()].sort((a, b) => a.t - b.t);
  }

  const entries = $derived.by(() =>
    rendered ? buildStaffEntries(rendered.text, rendered.tunes, staffMap ?? []) : [],
  );
  const columns = $derived.by(() => buildStaffColumns(entries, notes ?? []));
  const activeIdx = $derived.by(() => {
    if (loading || error || !playback.playing) return -1;
    if (song && (playback.song !== song || playback.group !== group)) return -1;
    if (columns.length === 0) return -1;
    return activeFollowIndex(columns, playback.current);
  });

  let overlayEls: HTMLDivElement[] = [];
  let locateEls: HTMLDivElement[] = [];

  function clearPlayOverlays(): void {
    for (const el of overlayEls) el.remove();
    overlayEls = [];
  }

  function clearLocateOverlays(): void {
    for (const el of locateEls) el.remove();
    locateEls = [];
  }

  function clearOverlays(): void {
    clearPlayOverlays();
    clearLocateOverlays();
  }

  function boxesForSp(sp: [number, number]): HostBox[] {
    if (!host) return [];
    const spKey = `${sp[0]}:${sp[1]}`;
    const nodes: Element[] = [];
    for (const entry of entries) {
      if (entry.spKey === spKey) nodes.push(...entry.nodes);
    }
    const hostRect = host.getBoundingClientRect();
    const raw: HostBox[] = [];
    for (const node of nodes) {
      if (!node.isConnected) continue;
      const rect = node.getBoundingClientRect();
      if (!(rect.width || rect.height)) continue;
      const pad = 2;
      raw.push({
        x: rect.left - hostRect.left + host.scrollLeft - pad,
        y: rect.top - hostRect.top + host.scrollTop - pad,
        w: Math.max(6, rect.width) + pad * 2,
        h: Math.max(4, rect.height) + pad * 2,
      });
    }
    return mergeHostBoxes(raw);
  }

  function paintLocate(sp: [number, number] | null): void {
    clearLocateOverlays();
    if (!host || !sp) return;
    let first: HTMLDivElement | null = null;
    for (const box of boxesForSp(sp)) {
      const hl = document.createElement('div');
      hl.className = 'live-hl locate staff-locate-hl';
      hl.setAttribute('aria-hidden', 'true');
      hl.style.left = `${box.x}px`;
      hl.style.top = `${box.y}px`;
      hl.style.width = `${box.w}px`;
      hl.style.height = `${box.h}px`;
      host.appendChild(hl);
      locateEls.push(hl);
      if (!first) first = hl;
    }
    if (first) scrollToOverlay(first);
  }

  interface HostBox {
    x: number;
    y: number;
    w: number;
    h: number;
  }

  function mergeHostBoxes(boxes: HostBox[]): HostBox[] {
    const gapAllowance = 3;
    const out: HostBox[] = [];
    for (const box of boxes) {
      let merged = { ...box };
      let changed = true;
      while (changed) {
        changed = false;
        for (let i = out.length - 1; i >= 0; i -= 1) {
          const other = out[i];
          const gapX =
            Math.max(other.x, merged.x) - Math.min(other.x + other.w, merged.x + merged.w);
          const gapY =
            Math.max(other.y, merged.y) - Math.min(other.y + other.h, merged.y + merged.h);
          if (gapX > gapAllowance || gapY > gapAllowance) continue;
          const left = Math.min(other.x, merged.x);
          const top = Math.min(other.y, merged.y);
          const right = Math.max(other.x + other.w, merged.x + merged.w);
          const bottom = Math.max(other.y + other.h, merged.y + merged.h);
          merged = { x: left, y: top, w: right - left, h: bottom - top };
          out.splice(i, 1);
          changed = true;
        }
      }
      out.push(merged);
    }
    return out.sort((a, b) => a.y - b.y || a.x - b.x);
  }

  function scrollToOverlay(el: HTMLDivElement): void {
    if (destroyed || !el.isConnected) return;
    const rect = el.getBoundingClientRect();
    const bigStage = host?.closest('.bigviewer-stage') as HTMLElement | null;
    if (bigStage) {
      const sr = bigStage.getBoundingClientRect();
      const margin = 48;
      if (rect.top < sr.top + margin || rect.bottom > sr.bottom - margin) {
        bigStage.scrollTop +=
          rect.top + rect.height / 2 - (sr.top + bigStage.clientHeight / 2);
      }
      if (rect.left < sr.left + 24 || rect.right > sr.right - 24) {
        bigStage.scrollLeft +=
          rect.left + rect.width / 2 - (sr.left + bigStage.clientWidth / 2);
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
    if (host) {
      const hr = host.getBoundingClientRect();
      if (rect.left < hr.left + 8 || rect.right > hr.right - 8) {
        host.scrollLeft += rect.left - hr.left - 24;
      }
    }
  }

  function paintActive(idx: number, cols: StaffColumn[], _list: StaffEntry[]): void {
    if (!host) return;
    clearPlayOverlays();
    if (idx < 0) return;
    const col = cols[idx];
    if (!col) return;

    const hostRect = host.getBoundingClientRect();
    const raw: HostBox[] = [];
    const seen = new Set<string>();
    for (const item of col.items) {
      if (seen.has(item.spKey)) continue;
      seen.add(item.spKey);
      let left = Infinity;
      let right = -Infinity;
      let top = Infinity;
      let bottom = -Infinity;
      for (const node of item.nodes) {
        if (!node.isConnected) continue;
        const rect = node.getBoundingClientRect();
        if (!(rect.width || rect.height)) continue;
        left = Math.min(left, rect.left);
        right = Math.max(right, rect.right);
        top = Math.min(top, rect.top);
        bottom = Math.max(bottom, rect.bottom);
      }
      if (!Number.isFinite(left) || !Number.isFinite(top)) continue;
      const pad = 2;
      raw.push({
        x: left - hostRect.left + host.scrollLeft - pad,
        y: top - hostRect.top + host.scrollTop - pad,
        w: Math.max(6, right - left) + pad * 2,
        h: Math.max(4, bottom - top) + pad * 2,
      });
    }

    let first: HTMLDivElement | null = null;
    for (const box of mergeHostBoxes(raw)) {
      const hl = document.createElement('div');
      hl.className = 'live-hl play staff-follow-hl';
      hl.setAttribute('aria-hidden', 'true');
      hl.style.left = `${box.x}px`;
      hl.style.top = `${box.y}px`;
      hl.style.width = `${box.w}px`;
      hl.style.height = `${box.h}px`;
      host.appendChild(hl);
      overlayEls.push(hl);
      if (!first) first = hl;
    }
    if (first) scrollToOverlay(first);
  }

  function geometricHitKeys(event: MouseEvent): Set<string> {
    const hit = new Set<string>();
    if (!host) return hit;
    const hostRect = host.getBoundingClientRect();
    const x = event.clientX - hostRect.left + host.scrollLeft;
    const y = event.clientY - hostRect.top + host.scrollTop;
    const lineBands = new Map<string, { y0: number; y1: number }>();
    const noteBoxes = new Map<string, { spKey: string; lineKey: string; x0: number; x1: number }>();
    for (const entry of entries) {
      let x0 = Infinity;
      let x1 = -Infinity;
      let y0 = Infinity;
      let y1 = -Infinity;
      for (const node of entry.nodes) {
        if (!node.isConnected) continue;
        const r = node.getBoundingClientRect();
        if (!(r.width || r.height)) continue;
        const left = r.left - hostRect.left + host.scrollLeft;
        const right = r.right - hostRect.left + host.scrollLeft;
        const top = r.top - hostRect.top + host.scrollTop;
        const bottom = r.bottom - hostRect.top + host.scrollTop;
        x0 = Math.min(x0, left);
        x1 = Math.max(x1, right);
        y0 = Math.min(y0, top);
        y1 = Math.max(y1, bottom);
      }
      if (!Number.isFinite(x0)) continue;
      const band = lineBands.get(entry.lineKey);
      if (band) {
        band.y0 = Math.min(band.y0, y0);
        band.y1 = Math.max(band.y1, y1);
      } else {
        lineBands.set(entry.lineKey, { y0, y1 });
      }
      if (!entry.spKey) continue;
      const key = `${entry.spKey}|${entry.lineKey}`;
      const box = noteBoxes.get(key);
      if (box) {
        box.x0 = Math.min(box.x0, x0);
        box.x1 = Math.max(box.x1, x1);
      } else {
        noteBoxes.set(key, { spKey: entry.spKey, lineKey: entry.lineKey, x0, x1 });
      }
    }
    let bestSp = '';
    let bestDist = Infinity;
    for (const box of noteBoxes.values()) {
      const band = lineBands.get(box.lineKey);
      if (!band || y < band.y0 - 16 || y > band.y1 + 16) continue;
      const dx = x < box.x0 ? box.x0 - x : x > box.x1 ? x - box.x1 : 0;
      if (dx > 30) continue;
      const dy = y < band.y0 ? band.y0 - y : y > band.y1 ? y - band.y1 : 0;
      const dist = dx + dy * 4;
      if (dist < bestDist) {
        bestDist = dist;
        bestSp = box.spKey;
      }
    }
    if (bestSp) hit.add(bestSp);
    return hit;
  }

  function onHostClick(event: MouseEvent): void {
    if (loading || error || columns.length === 0) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const hitKeys = new Set<string>();
    for (const entry of entries) {
      if (!entry.spKey) continue;
      if (entry.nodes.some((node) => node === target || node.contains(target))) {
        hitKeys.add(entry.spKey);
      }
    }
    if (hitKeys.size === 0) {
      for (const key of geometricHitKeys(event)) hitKeys.add(key);
    }
    if (hitKeys.size === 0) return;
    const firstKey = [...hitKeys][0];
    if (firstKey) {
      const parts = firstKey.split(':').map((part) => Number(part));
      if (parts.length === 2 && parts.every(Number.isFinite)) {
        onNoteClick?.([parts[0], parts[1]]);
      }
    }
    const times: number[] = [];
    for (const col of columns) {
      for (const item of col.items) {
        if (hitKeys.has(item.spKey)) {
          times.push(col.t);
          break;
        }
      }
    }
    if (times.length === 0) return;
    const t = pickSeekTime(times, song, group);
    if (Number.isFinite(t)) requestPlaybackSeek(song, group, t);
  }

  async function render(text: string): Promise<void> {
    const mySeq = ++seq;
    // 等 effect 同步阶段结束再改状态，避免在 effect 内同步写入触发 Svelte 警告
    await Promise.resolve();
    if (mySeq !== seq || destroyed || !host) return;
    loading = true;
    error = '';
    clearOverlays();
    rendered = null;
    try {
      const abcjs = await loadAbcjs();
      if (mySeq !== seq || destroyed || !host) return;
      host.replaceChildren();
      const hasLyric = /^\s*w: \S/m.test(text);
      const multiStaff = /^%%score\s*[\[(]/m.test(text);
      const tunes = abcjs.renderAbc(host, text, {
        responsive: 'resize',
        scale: 0.9,
        add_classes: true,
        wrap: hasLyric
          ? { minSpacing: 1.6, maxSpacing: 2.6, preferredMeasuresPerLine: 4 }
          : {
              minSpacing: multiStaff ? 1.0 : 1.3,
              maxSpacing: 1.4,
              preferredMeasuresPerLine: 5,
            },
        paddingtop: 4,
        paddingbottom: 4,
        paddingleft: 0,
        paddingright: 0,
      });
      addBarNumbers(host, tunes);
      rendered = { text, tunes };
      loading = false;
    } catch (e) {
      if (mySeq !== seq) return;
      error = errorMessage(e);
      loading = false;
    }
  }

  function handleResize(): void {
    paintActive(activeIdx, columns, entries);
    paintLocate(locateSp);
  }

  function scheduleResizePaint(): void {
    if (resizeRaf) cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      handleResize();
    });
  }

  $effect(() => {
    const idx = activeIdx;
    const cols = columns;
    const list = entries;
    if (host && !destroyed) paintActive(idx, cols, list);
  });

  $effect(() => {
    const sp = locateSp;
    const list = entries;
    const renderedKey = rendered;
    if (host && !destroyed && renderedKey) paintLocate(sp);
  });

  $effect(() => {
    const text = abc;
    void render(text);
  });

  $effect(() => {
    const el = host;
    if (!el) return;
    const handler = (event: MouseEvent) => onHostClick(event);
    el.addEventListener('click', handler);
    return () => el.removeEventListener('click', handler);
  });

  onMount(() => {
    window.addEventListener('resize', handleResize);
    if (host && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(scheduleResizePaint);
      resizeObserver.observe(host);
    }
  });

  onDestroy(() => {
    destroyed = true;
    seq += 1;
    window.removeEventListener('resize', handleResize);
    resizeObserver?.disconnect();
    resizeObserver = null;
    if (resizeRaf) cancelAnimationFrame(resizeRaf);
    clearOverlays();
  });
</script>

{#if loading}
  <div class="staff-loading">正在排版五线谱…</div>
{/if}
{#if error}
  <div class="state-box error">{error}</div>
{/if}
<div
  class="abc-host"
  class:staff-dim={loading}
  class:staff-clickable={columns.length > 0}
  bind:this={host}
  title={columns.length > 0 ? '点击音符跳转到对应播放时间' : undefined}
></div>
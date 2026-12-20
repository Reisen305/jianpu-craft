import type { CompileMap, CompileMapItem, CompileNote } from './api';

export interface FollowBox {
  pg: number;
  line: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FollowColumn {
  t: number;
  boxes: FollowBox[];
}

export interface FollowLineRun {
  pg: number;
  line: number;
  start: number;
  end: number;
}

export interface PageViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 从后端生成的 SVG 根节点里读出 viewBox，用于把谱面坐标换算成百分比叠层。 */
export function parseViewBox(svg: string): PageViewBox | null {
  const match = /\bviewBox\s*=\s*["']\s*([-+0-9.eE]+)[\s,]+([-+0-9.eE]+)[\s,]+([-+0-9.eE]+)[\s,]+([-+0-9.eE]+)\s*["']/.exec(
    svg,
  );
  if (!match) return null;
  const x = Number(match[1]);
  const y = Number(match[2]);
  const w = Number(match[3]);
  const h = Number(match[4]);
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return null;
  return { x, y, w, h };
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validItem(item: CompileMapItem | null | undefined): item is CompileMapItem {
  return (
    item != null &&
    finite(item.s) &&
    finite(item.e) &&
    finite(item.pg) &&
    finite(item.x) &&
    finite(item.y) &&
    finite(item.w) &&
    finite(item.h) &&
    item.w > 0 &&
    item.h > 0
  );
}

const HIGHLIGHT_PAD_X = 2.5;
const HIGHLIGHT_PAD_Y = 2;
const MERGE_GAP = 3;

function mergeCloseBoxes(boxes: FollowBox[]): FollowBox[] {
  const out: FollowBox[] = [];
  for (const box of boxes) {
    let merged = { ...box };
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = out.length - 1; i >= 0; i -= 1) {
        const other = out[i];
        if (other.pg !== merged.pg) continue;
        const gapX =
          Math.max(other.x, merged.x) - Math.min(other.x + other.w, merged.x + merged.w);
        const gapY =
          Math.max(other.y, merged.y) - Math.min(other.y + other.h, merged.y + merged.h);
        if (gapX > MERGE_GAP || gapY > MERGE_GAP) continue;
        const left = Math.min(other.x, merged.x);
        const top = Math.min(other.y, merged.y);
        const right = Math.max(other.x + other.w, merged.x + merged.w);
        const bottom = Math.max(other.y + other.h, merged.y + merged.h);
        merged = {
          pg: merged.pg,
          line: merged.line,
          x: left,
          y: top,
          w: right - left,
          h: bottom - top,
        };
        out.splice(i, 1);
        changed = true;
      }
    }
    out.push(merged);
  }
  return out.sort((a, b) => a.pg - b.pg || a.y - b.y || a.x - b.x);
}

/**
 * 把 /api/compile 的映射表和演奏音符合成为「播放跟随列」。
 * 同一时刻起音的音合并成一列；列内保留每个音符自己的局部盒子，
 * 只有同一页内上下 / 左右几乎相接的盒子（如叠置和弦）才并成一个局部框，
 * 不再按整行高度拉成贯穿竖带。按演奏时间排序，因此反复段每一遍都有自己的列。
 */
export function buildJianpuFollowColumns(
  map: CompileMap | null | undefined,
  notes: CompileNote[] | null | undefined,
): FollowColumn[] {
  if (!map || !Array.isArray(map.items) || map.items.length === 0) return [];
  const items = map.items.filter(validItem);
  if (items.length === 0) return [];
  const timedItems = items.filter(
    (item): item is CompileMapItem & { ta: number } =>
      item.ta != null && finite(item.ta) && item.ta >= 0,
  );
  if (timedItems.length === 0) return [];

  const played: { ta: number; item: CompileMapItem }[] = [];
  const list = Array.isArray(notes) ? notes : [];
  for (const note of list) {
    if (!note || !finite(note.t) || !Array.isArray(note.sp) || note.sp.length < 2) continue;
    const [start, end] = note.sp;
    if (!finite(start) || !finite(end)) continue;
    let best: CompileMapItem | null = null;
    let bestLen = Infinity;
    for (const item of timedItems) {
      if (!(item.s <= start && end <= item.e)) continue;
      const len = item.e - item.s;
      if (len < bestLen) {
        bestLen = len;
        best = item;
      }
    }
    if (best) {
      played.push({ ta: note.t, item: best });
    }
  }

  const timed =
    played.length > 0
      ? played
      : timedItems.map((item) => ({ ta: item.ta, item }));

  type ColumnAcc = { ta: number; boxes: FollowBox[] };
  const cols = new Map<number, ColumnAcc>();
  for (const entry of timed) {
    const key = Math.round(entry.ta * 1000);
    let col = cols.get(key);
    if (!col) {
      col = { ta: entry.ta, boxes: [] };
      cols.set(key, col);
    }
    const it = entry.item;
    col.boxes.push({
      pg: it.pg,
      line: it.line ?? 0,
      x: it.x - HIGHLIGHT_PAD_X,
      y: it.y - HIGHLIGHT_PAD_Y,
      w: it.w + HIGHLIGHT_PAD_X * 2,
      h: it.h + HIGHLIGHT_PAD_Y * 2,
    });
  }

  return [...cols.values()]
    .sort((a, b) => a.ta - b.ta)
    .map((col) => ({
      t: col.ta,
      boxes: mergeCloseBoxes(col.boxes),
    }));
}

/**
 * 把演奏音符按印在谱面上的行归并成按时间顺序的「乐谱行区间」，
 * 供练习循环定位当前行；同一行反复出现时会拆成多段。
 */
export function buildFollowLineRuns(
  map: CompileMap | null | undefined,
  notes: CompileNote[] | null | undefined,
): FollowLineRun[] {
  if (!map || !Array.isArray(map.items) || map.items.length === 0) return [];
  const items = map.items.filter(validItem);
  if (items.length === 0) return [];
  const timedItems = items.filter(
    (item): item is CompileMapItem & { ta: number } =>
      item.ta != null && finite(item.ta) && item.ta >= 0,
  );

  type Entry = { t: number; end: number; pg: number; line: number };
  const entries: Entry[] = [];
  const list = Array.isArray(notes) ? notes : [];
  for (const note of list) {
    if (
      !note ||
      !finite(note.t) ||
      !finite(note.dur) ||
      note.dur <= 0 ||
      !Array.isArray(note.sp) ||
      note.sp.length < 2
    ) {
      continue;
    }
    const [start, end] = note.sp;
    if (!finite(start) || !finite(end)) continue;
    let best: CompileMapItem | null = null;
    let bestLen = Infinity;
    for (const item of items) {
      if (!(item.s <= start && end <= item.e)) continue;
      const len = item.e - item.s;
      if (len < bestLen) {
        bestLen = len;
        best = item;
      }
    }
    if (best) {
      entries.push({ t: note.t, end: note.t + note.dur, pg: best.pg, line: best.line ?? 0 });
    }
  }

  if (entries.length === 0) {
    for (const item of timedItems) {
      const t = item.ta;
      const e = item.tb != null && finite(item.tb) && item.tb > t ? item.tb : t;
      entries.push({ t, end: Math.max(t, e), pg: item.pg, line: item.line ?? 0 });
    }
  }
  if (entries.length === 0) return [];

  entries.sort((a, b) => a.t - b.t || a.pg - b.pg || a.line - b.line);
  const runs: FollowLineRun[] = [];
  let current: FollowLineRun | null = null;
  for (const entry of entries) {
    if (current && current.pg === entry.pg && current.line === entry.line) {
      current.end = Math.max(current.end, entry.end);
      continue;
    }
    current = { pg: entry.pg, line: entry.line, start: entry.t, end: entry.end };
    runs.push(current);
  }
  return runs;
}

/** 返回最后一个起始时间 <= t（带一点容差）的列下标；没有则 -1。 */
export function activeFollowIndex<T extends { t: number }>(columns: T[], t: number): number {
  if (!columns.length || !Number.isFinite(t)) return -1;
  const target = t + 0.02;
  let lo = 0;
  let hi = columns.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (columns[mid].t <= target) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}
import type { SongSummary } from './api';

export type SongSortMode = 'updated' | 'created' | 'title' | 'duration';
export type SortDirection = 'asc' | 'desc';

export interface SongSortPrefs {
  mode: SongSortMode;
  flip: boolean;
}

const STORAGE_KEY = 'jianpu-craft.frontend.song-sort.v1';
const DEFAULTS: SongSortPrefs = { mode: 'updated', flip: false };
const MODES: SongSortMode[] = ['updated', 'created', 'title', 'duration'];

export const SORT_LABELS: Record<SongSortMode, string> = {
  updated: '更新时间',
  created: '创建时间',
  title: '曲名',
  duration: '时长',
};

const BASE_DIRECTION: Record<SongSortMode, SortDirection> = {
  updated: 'desc',
  created: 'desc',
  title: 'asc',
  duration: 'desc',
};

const DIRECTION_LABELS: Record<SongSortMode, Record<SortDirection, string>> = {
  updated: { asc: '旧→新', desc: '新→旧' },
  created: { asc: '旧→新', desc: '新→旧' },
  title: { asc: 'A→Z', desc: 'Z→A' },
  duration: { asc: '短→长', desc: '长→短' },
};

export function loadSongSortPrefs(): SongSortPrefs {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULTS };
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<SongSortPrefs> | null;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULTS };
    const mode = MODES.includes(parsed.mode as SongSortMode)
      ? (parsed.mode as SongSortMode)
      : DEFAULTS.mode;
    const flip = typeof parsed.flip === 'boolean' ? parsed.flip : DEFAULTS.flip;
    return { mode, flip };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSongSortPrefs(prefs: SongSortPrefs): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // 隐私模式或配额不足时忽略，只影响下次默认排序
  }
}

export function sortDirection(mode: SongSortMode, flip: boolean): SortDirection {
  const base = BASE_DIRECTION[mode];
  if (!flip) return base;
  return base === 'asc' ? 'desc' : 'asc';
}

export function sortDirectionLabel(mode: SongSortMode, direction: SortDirection): string {
  return DIRECTION_LABELS[mode][direction];
}

export function sortSongs(
  songs: SongSummary[],
  mode: SongSortMode,
  flip: boolean,
): SongSummary[] {
  const list = [...songs];
  const direction = sortDirection(mode, flip);
  const sign = direction === 'asc' ? 1 : -1;
  list.sort((a, b) => {
    if (mode === 'title') {
      return (
        sign *
        String(a.title || a.name).localeCompare(String(b.title || b.name), 'zh-CN')
      );
    }
    if (mode === 'duration') {
      return sign * ((a.duration ?? 0) - (b.duration ?? 0));
    }
    const key = mode === 'created' ? 'created' : 'updated';
    return sign * ((a[key] ?? 0) - (b[key] ?? 0));
  });
  return list;
}
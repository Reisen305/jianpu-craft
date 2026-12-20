import { fetchCompile, fetchText, mediaUrl, type CompileResponse } from './api';

export interface CompileBundle {
  data: CompileResponse;
  source: string;
}

const MAX_CACHE = 4;
const cache = new Map<string, Promise<CompileBundle>>();
let revision = 0;

/** 脚本保存或重排后递增，让常驻的播放条等调用方知道要重新读取盘上脚本。 */
export function compileRevision(): number {
  return revision;
}

/** 保存脚本后丢弃对应歌/谱组的编译缓存（不传参数则清空全部）。 */
export function invalidateCompileBundle(song?: string, group?: string): void {
  if (!song) {
    cache.clear();
  } else {
    const prefix = group != null ? `${song}::${group}::` : `${song}::`;
    for (const key of [...cache.keys()]) {
      if (key.startsWith(prefix)) cache.delete(key);
    }
  }
  revision += 1;
}

function cacheKey(song: string, group: string, withLyrics: boolean, octave: number): string {
  return `${song}::${group}::${withLyrics ? 'auto' : 'none'}::o${octave}`;
}

/**
 * 读取并编译一份谱组脚本；简谱预览、按谱试听和五线谱跟随共用同一次 `/api/compile` 结果，
 * 避免同一谱组因为切换预览或试听重复编译。只做内存缓存，失败时从缓存移除。
 */
export function loadCompileBundle(
  song: string,
  group: string,
  withLyrics: boolean,
  options: { force?: boolean; octave?: number } = {},
): Promise<CompileBundle> {
  const octave = options.octave ?? 0;
  const key = cacheKey(song, group, withLyrics, octave);
  if (!options.force) {
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
  } else {
    cache.delete(key);
  }

  const promise = (async () => {
    const source = await fetchText(mediaUrl(song, group, 'score.jp'));
    const data = await fetchCompile({
      source,
      song,
      path: `${song}/${group}`,
      lyrics: withLyrics ? 'auto' : 'none',
      chords: 'off',
      solfa: false,
      octave: String(octave),
    });
    if (data.error) throw new Error(data.error);
    return { data, source };
  })();

  cache.set(key, promise);
  promise.catch(() => {
    if (cache.get(key) === promise) cache.delete(key);
  });
  while (cache.size > MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest == null) break;
    cache.delete(oldest);
  }
  return promise;
}
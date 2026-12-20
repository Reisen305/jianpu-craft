export type PlaybackMode = 'score' | 'source' | 'mix' | null;

/**
 * 底部播放条的只读状态镜像，供谱面预览做播放跟随高亮。
 * 只由 PlayerBar 写入；切换歌曲 / 谱组时 PlayerBar 会重建并复位。
 */
export const playback = $state({
  song: '',
  group: '',
  mode: null as PlaybackMode,
  playing: false,
  loading: false,
  current: 0,
  duration: 0,
});

export interface PlaybackController {
  toggle(): void;
  seekBy(delta: number): void;
  seekTo(t: number): void;
}

let controller: PlaybackController | null = null;

/** 由 PlayerBar 注册；大图等全屏界面可通过同一套控制操作当前播放条。 */
export function registerPlaybackController(next: PlaybackController | null): void {
  controller = next;
}

export function unregisterPlaybackController(next: PlaybackController): void {
  if (controller === next) controller = null;
}

export function togglePlayback(): void {
  controller?.toggle();
}

export function seekPlaybackBy(delta: number): void {
  controller?.seekBy(delta);
}

export function seekPlaybackTo(t: number): void {
  controller?.seekTo(t);
}

/** 谱面点击跳转请求：由简谱 / 五线谱预览发出，PlayerBar 消费。 */
export const playbackSeek = $state({
  version: 0,
  song: '',
  group: '',
  t: 0,
});

export function requestPlaybackSeek(song: string, group: string, t: number): void {
  if (!Number.isFinite(t)) return;
  playbackSeek.song = song;
  playbackSeek.group = group;
  playbackSeek.t = Math.max(0, t);
  playbackSeek.version += 1;
}

/** 同一谱面位置在反复段会对应多个时间点；取离当前播放位置最近的一遍。 */
export function pickSeekTime(times: number[], song: string, group: string): number {
  if (times.length === 0) return NaN;
  if (playback.song !== song || playback.group !== group) return Math.min(...times);
  let best = times[0];
  let bestDist = Math.abs(best - playback.current);
  for (let i = 1; i < times.length; i += 1) {
    const dist = Math.abs(times[i] - playback.current);
    if (dist < bestDist) {
      best = times[i];
      bestDist = dist;
    }
  }
  return best;
}
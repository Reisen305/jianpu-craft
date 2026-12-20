import type { Tone } from './audioPlayer';

export interface PlayerPrefs {
  tone: Tone;
  speed: number;
  volume: number;
}

const STORAGE_KEY = 'jianpu-craft.frontend.player-prefs.v1';
const DEFAULTS: PlayerPrefs = { tone: 'piano', speed: 1, volume: 1 };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function validTone(value: unknown): value is Tone {
  return value === 'piano' || value === 'harp' || value === 'synth';
}

export function loadPlayerPrefs(): PlayerPrefs {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULTS };
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<PlayerPrefs> | null;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULTS };
    const tone = validTone(parsed.tone) ? parsed.tone : DEFAULTS.tone;
    const speed =
      typeof parsed.speed === 'number' && Number.isFinite(parsed.speed)
        ? clamp(parsed.speed, 0.5, 2)
        : DEFAULTS.speed;
    const volume =
      typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
        ? clamp(parsed.volume, 0, 2)
        : DEFAULTS.volume;
    return { tone, speed, volume };
  } catch {
    return { ...DEFAULTS };
  }
}

export function savePlayerPrefs(prefs: PlayerPrefs): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // 隐私模式或配额不足时忽略，只影响下次默认值
  }
}
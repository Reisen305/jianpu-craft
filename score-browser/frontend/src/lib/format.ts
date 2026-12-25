export function formatDuration(seconds?: number | null): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.round(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatDate(epochSeconds?: number): string {
  if (!epochSeconds) return '—';
  const d = new Date(epochSeconds * 1000);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function formatRelativeTime(
  epochSeconds?: number | null,
  nowMs: number = Date.now(),
): string {
  if (!epochSeconds || !Number.isFinite(epochSeconds)) return '—';
  const diff = Math.max(0, nowMs - epochSeconds * 1000);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return formatDate(epochSeconds);
}

export function formatBytes(bytes?: number | null): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** 详情加载前从曲库目录名兜底出展示歌名，避免顶栏先露出「歌手 - 歌名」再跳成歌名。 */
export function songTitleFromName(name: string): string {
  let s = name.endsWith('·stem双声部') ? name.slice(0, -'·stem双声部'.length) : name;
  s = s
    .replace(/【[^】]*】/g, '')
    .replace(/\s*[（(]\s*[Aa]v\d+[^)）]*[)）]/g, '')
    .replace(/\s+[-–—]\s+\d+(?:\.\d+)?[^()（）]*?(?:[（(][Aa]v\d+[^)）]*[)）])?\s*$/, '')
    .replace(/[\s\-–—_]*[（(]?PV(?:付)?[)）]?\s*$/, '')
    .replace(/^\s*\d{1,3}(?:[-.]\d{1,3})?\s*[.、·]\s*|^\s*0\d\s+/, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—_·、]+|[\s\-–—_·、]+$/g, '');
  if (!s) return name;
  const cut = s.indexOf(' - ');
  if (cut > 0) {
    const left = s.slice(0, cut).trim();
    const right = s.slice(cut + 3).trim();
    if (left && right) return right;
  }
  return s;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return String(error ?? '未知错误');
}
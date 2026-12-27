export interface LyricStats {
  ok?: boolean;
  t?: number;
  lines?: number;
  exact?: number;
  melisma?: number;
  missing?: number;
  overflow?: number;
  unmatched?: number;
  borrowed?: number;
  reason?: string;
  [key: string]: unknown;
}

export interface AudioStats {
  ok?: boolean;
  at?: number;
  kind?: string;
  lang?: string;
  median?: number;
  iqr?: number;
  confMedian?: number;
  usable?: number;
  within035?: number;
  reliable?: boolean;
  verdict?: string;
  reason?: string;
  lines?: number;
  compared?: number;
  [key: string]: unknown;
}

export interface LyricsSummary {
  lrc: string | null;
  downbeat: boolean;
  kana: boolean;
  japanese: boolean;
  stats: LyricStats | null;
  stale: boolean;
  audio: AudioStats | null;
  audioStale: boolean;
  audioTodo: boolean;
}

export interface AudioScanStatus {
  ok?: boolean;
  running?: boolean;
  error?: string | null;
  done?: number;
  total?: number;
  current?: string;
  empty?: boolean;
  song?: string;
  force?: boolean;
}

export interface LyricsScanStatus {
  ok?: boolean;
  running?: boolean;
  error?: string;
  jobs?: number;
  scanned?: number;
  attachOk?: number;
}

export async function scanLyrics(): Promise<LyricsScanStatus> {
  let res: Response;
  try {
    res = await fetch('/api/lyrics-scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
  } catch (e) {
    return { ok: false, error: `体检失败：${e instanceof Error ? e.message : String(e)}` };
  }
  const data = (await res.json().catch(() => null)) as LyricsScanStatus | null;
  if (!data) return { ok: false, error: `体检失败（HTTP ${res.status}）` };
  return data;
}

export interface SongGroupLite {
  [key: string]: never;
}

export interface SongGroupDetail {
  pages: string[];
  hasReport: boolean;
  hasJp: boolean;
  hasJe: boolean;
  recut?: {
    version?: number;
    [key: string]: unknown;
  };
}

export interface SongSummary {
  name: string;
  stem: boolean;
  title: string;
  artist: string;
  groups: Record<string, SongGroupLite>;
  hasAudio: boolean;
  duration: number | null;
  updated: number;
  created: number;
  lyrics: LyricsSummary;
  chords: { lab: boolean; key: boolean; model: boolean };
  genres: { name: string; score: number }[];
  key?: string;
  notes?: number;
  bars?: number;
}

export interface SongDetail extends Omit<SongSummary, 'groups'> {
  groups: Record<string, SongGroupDetail>;
  reports: Record<string, unknown>;
  engine: string | null;
  audioSource: { path: string; exists: boolean } | null;
}

export interface PlayerContext {
  song: SongDetail;
  group: string;
  scoreGroup?: string;
  hasScore: boolean;
  withLyrics: boolean;
  octave: number;
}

export interface BoardState {
  status: Record<string, string>;
  lists: Record<string, string[]>;
  notes: Record<string, unknown>;
  info: Record<string, unknown>;
}

export interface SettingsState {
  ok?: boolean;
  settings?: Record<string, unknown>;
  effective?: Record<string, unknown>;
  env?: Record<string, unknown>;
  error?: string;
  probe?: Record<string, unknown>;
  py?: string;
}

export async function fetchSettings(): Promise<SettingsState> {
  let res: Response;
  try {
    res = await fetch('/api/settings');
  } catch (e) {
    throw new Error(`设置读取失败：${e instanceof Error ? e.message : String(e)}`);
  }
  const data = (await res.json().catch(() => null)) as SettingsState | null;
  if (!res.ok || !data) throw new Error(data?.error || `设置读取失败（HTTP ${res.status}）`);
  return data;
}

export async function requestSettings(body: Record<string, unknown>): Promise<SettingsState> {
  let res: Response;
  try {
    res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    return { ok: false, error: `设置保存失败：${e instanceof Error ? e.message : String(e)}` };
  }
  const data = (await res.json().catch(() => null)) as SettingsState | null;
  if (!data) return { ok: false, error: `设置请求失败（HTTP ${res.status}）` };
  return data;
}

export function restartServer(): Promise<{ ok?: boolean; pid?: number; error?: string }> {
  return postJson<{ ok?: boolean; pid?: number; error?: string }>('/api/restart', {}, '重启失败');
}

export interface UploadAudioResponse {
  ok?: boolean;
  path?: string;
  error?: string;
}

/** 把浏览器里的音频文件暂存到产物根 .uploads/（返回服务端路径，再用于入队）。 */
export async function uploadAudio(file: File): Promise<UploadAudioResponse> {
  let res: Response;
  try {
    res = await fetch('/api/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Filename': encodeURIComponent(file.name),
      },
      body: file,
    });
  } catch (e) {
    return { ok: false, error: `上传失败：${e instanceof Error ? e.message : String(e)}` };
  }
  const data = (await res.json().catch(() => null)) as UploadAudioResponse | null;
  if (!data) return { ok: false, error: `上传失败（HTTP ${res.status}）` };
  return data;
}

export interface TranscribeJob {
  id: number;
  audio: string;
  status: 'running' | 'queued' | 'done' | 'failed' | 'cancelled' | 'interrupted' | string;
  kind?: string;
  out?: string;
  rc?: number | null;
  reason?: string;
  attempts?: number;
  started?: number | null;
  finished?: number | null;
}

export interface TranscribeStatus {
  running?: boolean;
  audio?: string | null;
  log?: string;
  jobs?: TranscribeJob[];
  awake?: { on?: boolean; how?: string };
  error?: string;
}

export function getTranscribeStatus(): Promise<TranscribeStatus> {
  return getJson<TranscribeStatus>('/api/transcribe/status');
}

export interface TranscribeStartBody {
  audio: string;
  octave?: 'auto' | '0' | '-1' | '1' | string;
  melodyOnly?: boolean;
  allVoices?: boolean;
  stems?: boolean;
  stemsDevice?: 'auto' | 'gpu' | 'cpu' | string;
  piano2hands?: boolean;
}

export interface TranscribeStartResponse {
  ok?: boolean;
  id?: number;
  queued?: number;
  error?: string;
}

export function startTranscribe(body: TranscribeStartBody): Promise<TranscribeStartResponse> {
  return postJson<TranscribeStartResponse>('/api/transcribe', body, '转写任务没能入队');
}

export function cancelTranscribe(id: number): Promise<{ ok?: boolean; status?: string; error?: string }> {
  return postJson<{ ok?: boolean; status?: string; error?: string }>(
    '/api/transcribe/cancel',
    { id },
    '取消任务失败',
  );
}

export interface PickedGrant {
  path: string;
  dir: boolean;
  expiresIn: number;
  fixed: boolean;
}

export interface FixedRoot {
  path: string;
  exists: boolean;
}

export interface FixedRootsState {
  file?: string;
  activeFile?: string;
  source?: string;
  legacyFile?: string;
  legacyPresent?: boolean;
}

export interface PickedRootsResponse {
  granted?: PickedGrant[];
  ttl?: number;
  fixed?: FixedRoot[];
  fixedFile?: string;
  fixedState?: FixedRootsState;
  available?: boolean;
  error?: string;
}

export interface PickNativeResponse {
  ok?: boolean;
  cancelled?: boolean;
  timeout?: boolean;
  path?: string;
  nonce?: string;
  expiresIn?: number;
  revoked?: boolean;
  unpinned?: boolean;
  file?: string;
  error?: string;
}

export async function fetchPickedRoots(): Promise<PickedRootsResponse> {
  let res: Response;
  try {
    res = await fetch('/api/picked-roots');
  } catch (e) {
    throw new Error(`读取本机授权失败：${e instanceof Error ? e.message : String(e)}`);
  }
  const data = (await res.json().catch(() => null)) as PickedRootsResponse | null;
  if (!res.ok || !data) throw new Error(data?.error || `读取本机授权失败（HTTP ${res.status}）`);
  return data;
}

export async function pickNative(body: {
  op: 'grant_root' | 'pin_root' | 'unpin_root' | 'revoke_root' | 'transcribe_audio' | 'registry_write';
  path?: string;
  song?: string;
}): Promise<PickNativeResponse> {
  let res: Response;
  try {
    res = await fetch('/api/pick-native', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    return { ok: false, error: `本机选择请求失败：${e instanceof Error ? e.message : String(e)}` };
  }
  const data = (await res.json().catch(() => null)) as PickNativeResponse | null;
  if (!data) return { ok: false, error: `本机选择请求失败（HTTP ${res.status}）` };
  return data;
}

export interface AudioCandidate {
  path: string;
  name: string;
  dir: string;
  size: number;
  mtime: number;
  kind: string;
  exact: boolean;
  recorded: boolean;
  copy: boolean;
}

export interface FindAudioResponse {
  song?: string;
  want?: string[];
  title?: string;
  artist?: string;
  q?: string;
  autoTitle?: boolean;
  recorded?: string;
  candidates?: AudioCandidate[];
  truncated?: boolean;
  roots?: string[];
  indexed?: number;
  indexMs?: number;
  tookMs?: number;
  error?: string;
}

/** 按转写记下的文件名 / 歌名搜索原曲候选（只读；选定后走 saveAudioSource 保存）。 */
export function findAudio(song: string, q = ''): Promise<FindAudioResponse> {
  const params = new URLSearchParams({ song });
  if (q) params.set('q', q);
  return getJson<FindAudioResponse>(`/api/find-audio?${params.toString()}`);
}

/** 记录 / 重定位某一首歌的源音频路径；本机选择器选中时需带一次性 X-Select-Nonce。 */
export async function saveAudioSource(
  song: string,
  audio: string,
  nonce?: string,
): Promise<{ ok?: boolean; error?: string }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (nonce) headers['X-Select-Nonce'] = nonce;
  let res: Response;
  try {
    res = await fetch('/api/audio-source', {
      method: 'POST',
      headers,
      body: JSON.stringify({ song, audio }),
    });
  } catch (e) {
    throw new Error(`保存原曲失败：${e instanceof Error ? e.message : String(e)}`);
  }
  const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
  if (!res.ok) throw new Error(data?.error || `保存原曲失败（HTTP ${res.status}）`);
  if (!data) throw new Error('保存原曲失败：服务端没有返回内容');
  if (data.error) throw new Error(data.error);
  return data;
}

export interface BoardResponse {
  ok?: boolean;
  board?: BoardState;
  error?: string;
}

/** 看板唯一写入口：歌曲状态、歌单增删改名与成员切换、歌曲备注；成功后回传整份 board。 */
export function applyBoard(body: Record<string, unknown>): Promise<BoardResponse> {
  return postJson<BoardResponse>('/api/board', body, '看板没写进去');
}

export interface SongsResponse {
  root: string;
  songs: SongSummary[];
  board: BoardState;
  features: string[];
}

export interface PingResponse {
  app: string;
  pid: number;
  port: number;
  root: string;
  here: string;
}

export interface StaffMapEntry {
  at: number;
  voice: number;
  sp: [number, number];
}

export interface StaffBox {
  sp: [number, number];
  pg: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface StaffPageSize {
  w: number;
  h: number;
}

export interface StaffPayload {
  svgPages?: string[];
  pageSizes?: StaffPageSize[];
  boxes?: StaffBox[];
  abc?: string;
  map?: StaffMapEntry[];
  bars?: number;
  notes?: number;
  title?: string;
  warnings?: string[];
  error?: string;
}

export interface StaffResponse {
  staff?: StaffPayload;
  error?: string;
}

export interface StaffRequest {
  source: string;
  song?: string;
  path?: string;
  lyrics?: 'auto';
  solfa?: boolean;
  chords?: 'off' | 'lab';
  octave?: string;
  lyricVoice?: string;
}

export interface CompileNote {
  t: number;
  dur: number;
  midi: number;
  velocity?: number;
  track?: number;
  sp?: [number, number];
}

export interface CompileRequest {
  source: string;
  song?: string;
  path?: string;
  lyrics?: 'auto' | 'none';
  solfa?: boolean;
  chords?: 'off' | 'disk' | 'lab';
  octave?: string;
  lyricVoice?: string;
  /** 编辑器预览是否按 A4 分页；默认不传时由服务端按分页处理 */
  paginate?: boolean;
}

export interface CompileDiagnostic {
  severity?: string;
  code?: string;
  message?: string;
  /** 脚本内字符区间 [start, end]，可定位回 textarea 原文 */
  sp?: [number, number] | null;
  [key: string]: unknown;
}

export interface CompileLyricsReport {
  ok?: boolean;
  reason?: string;
  lines?: number;
  warnings?: string[];
  [key: string]: unknown;
}

export interface CompileMapItem {
  s: number;
  e: number;
  pg: number;
  line?: number;
  x: number;
  y: number;
  w: number;
  h: number;
  ta?: number | null;
  tb?: number | null;
  ly?: number;
  i?: number;
  t?: string;
}

export interface CompileMapLine {
  pg: number;
  line: number;
  y: number;
  h: number;
}

export interface CompileMapPage {
  y: number;
  h: number;
}

export interface CompileMapLyric {
  pg: number;
  line?: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 唱词文本（字/假名），空槽不会出框 */
  t: string;
  /** L: 行里的槽序号（含空槽） */
  i?: number;
}

export interface CompileMap {
  pages?: CompileMapPage[];
  items?: CompileMapItem[];
  lines?: CompileMapLine[];
  lyrics?: CompileMapLyric[];
}

export interface CompileChordsReport {
  ok?: boolean;
  reason?: string;
  voice?: string;
  bars?: number;
  planned?: number;
  attached?: number;
  existing?: number;
  dropped?: number;
  anchor?: string;
  warnings?: string[];
  [key: string]: unknown;
}

export interface CompileResponse {
  pages?: string[];
  map?: CompileMap;
  diagnostics?: CompileDiagnostic[];
  lyrics?: CompileLyricsReport | null;
  chords?: CompileChordsReport | null;
  octave?: unknown;
  duration?: number;
  noteCount?: number;
  notes?: CompileNote[];
  staff?: unknown;
  error?: string;
}

async function readError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: unknown };
    if (typeof data?.error === 'string' && data.error) return data.error;
  } catch {
    // 非 JSON 响应，走通用状态码提示
  }
  return `请求失败（HTTP ${res.status}）`;
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { cache: 'no-store' });
  if (!res.ok) throw new Error(await readError(res));
  return (await res.json()) as T;
}

export function ping(): Promise<PingResponse> {
  return getJson<PingResponse>('/api/ping');
}

export function loadSongs(force = false): Promise<SongsResponse> {
  return getJson<SongsResponse>(force ? '/api/songs?force=1' : '/api/songs');
}

export async function loadSong(name: string): Promise<SongDetail> {
  return getJson<SongDetail>(`/api/song?name=${encodeURIComponent(name)}`);
}

export function mediaUrl(song: string, ...parts: string[]): string {
  return ['/media', song, ...parts].map((p, i) => (i === 0 ? p : encodeURIComponent(p))).join('/');
}

export async function fetchText(path: string): Promise<string> {
  const res = await fetch(path, { cache: 'no-store' });
  if (!res.ok) {
    // /media 出错回 JSON；先用文本兜底，尽量给出可读原因
    const text = await res.text().catch(() => '');
    try {
      const data = JSON.parse(text) as { error?: unknown };
      if (typeof data?.error === 'string' && data.error) throw new Error(data.error);
    } catch (e) {
      if (e instanceof Error && e.message && !e.message.startsWith('Unexpected')) throw e;
    }
    throw new Error(`读取失败（HTTP ${res.status}）`);
  }
  return res.text();
}

export async function fetchStaff(body: StaffRequest): Promise<StaffResponse> {
  const res = await fetch('/api/staff', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as StaffResponse | null;
  if (!res.ok) {
    throw new Error(data?.error || `五线谱接口失败（HTTP ${res.status}）`);
  }
  if (!data) throw new Error('五线谱接口没有返回内容');
  return data;
}

export async function fetchCompile(body: CompileRequest): Promise<CompileResponse> {
  const res = await fetch('/api/compile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as CompileResponse | null;
  if (!res.ok) {
    throw new Error(data?.error || `试听编译接口失败（HTTP ${res.status}）`);
  }
  if (!data) throw new Error('试听编译接口没有返回内容');
  return data;
}

export interface SaveResponse {
  ok?: boolean;
  path?: string;
  je?: { ok?: boolean; reason?: string; [key: string]: unknown } | null;
  error?: string;
}

export interface RenderRequest {
  path: string;
  formats?: string[];
  lyrics?: boolean;
  lyricVoice?: string;
  solfa?: boolean;
}

export interface RenderResponse {
  error?: string;
  files?: string[];
  rasterError?: string;
  [key: string]: unknown;
}

async function postJson<T>(path: string, body: unknown, fallback: string): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) {
    throw new Error(data?.error || `${fallback}（HTTP ${res.status}）`);
  }
  if (!data) throw new Error(`${fallback}：服务端没有返回内容`);
  if (data.error) throw new Error(data.error);
  return data;
}

/** 写入某一组谱面的 score.jp（服务端会先备份旧文件并重建 score.je.txt）。 */
export function saveScoreScript(path: string, source: string): Promise<SaveResponse> {
  return postJson<SaveResponse>('/api/save', { path, source }, '保存失败');
}

/** 按盘上 score.jp 重排该组的 svg / png / pdf（五线谱只在预览里实时生成，不落谱组）。 */
export function renderScoreGroup(body: RenderRequest): Promise<RenderResponse> {
  return postJson<RenderResponse>('/api/render', body, '重排失败');
}

export interface LyricAudioRow {
  usable?: boolean;
  delta?: number;
  audio?: number;
  stamp?: number;
  audioEnd?: number | null;
  block?: unknown;
  conf?: unknown;
  why?: string;
}

export interface LyricRow {
  key: string;
  t: number;
  text: string;
  slots?: string[];
  weights?: unknown;
  stretch?: unknown;
  ruby?: unknown;
  audio?: LyricAudioRow | null;
}

export type LyricLineMode = 'auto' | 'skip' | 'fixed';

export interface LyricModeEntry {
  mode: LyricLineMode;
  slots?: string[];
  weights?: unknown;
  stretch?: unknown;
  ruby?: unknown;
}

export interface LyricAudioSummary {
  ok?: boolean;
  verdict?: string;
  shift?: number;
  skipped?: string[];
  reason?: string;
  [key: string]: unknown;
}

export interface LyricLinesResponse {
  ok?: boolean;
  lrc?: string;
  song?: string;
  rows?: LyricRow[];
  modes?: Record<string, LyricModeEntry>;
  audio?: LyricAudioSummary | null;
  audioLines?: boolean;
  audioStale?: boolean;
  error?: string;
}

export interface LyricLinesRequest {
  path: string;
  op: 'set' | 'unset' | 'clear';
  key?: string;
  mode?: LyricLineMode;
  slots?: string[];
  weights?: unknown;
  stretch?: unknown;
  ruby?: unknown;
}

export interface LyricLinesUpdateResponse {
  ok?: boolean;
  modes?: Record<string, LyricModeEntry>;
  error?: string;
}

export interface LyricLinesImportResponse {
  ok?: boolean;
  lines?: number;
  mergedSlots?: number;
  unaligned?: number;
  skipped?: number;
  modes?: Record<string, LyricModeEntry>;
  error?: string;
}

export interface LyricFreezeResponse {
  ok?: boolean;
  changed?: boolean;
  note?: string;
  backup?: string;
  lyricLines?: number;
  rubyRemoved?: number;
  je?: { ok?: boolean; reason?: string; [key: string]: unknown } | null;
  render?: RenderResponse | null;
  error?: string;
}

export function loadLyricLines(song: string, group: string): Promise<LyricLinesResponse> {
  const path = encodeURIComponent(`${song}/${group}`);
  return getJson<LyricLinesResponse>(`/api/lyric-lines?path=${path}`);
}

export function updateLyricLines(body: LyricLinesRequest): Promise<LyricLinesUpdateResponse> {
  return postJson<LyricLinesUpdateResponse>('/api/lyric-lines', body, '词行状态保存失败');
}

export function importLyricLinesFromL(song: string, group: string): Promise<LyricLinesImportResponse> {
  return postJson<LyricLinesImportResponse>(
    '/api/lyric-lines-import',
    { path: `${song}/${group}` },
    '从 L: 反解失败',
  );
}

export interface LyricAudioFixResponse {
  ok?: boolean;
  mode?: 'uniform' | 'lines';
  changed?: number;
  clamped?: number;
  conflicts?: number;
  backup?: string;
  migrated?: number;
  lrc?: string;
  error?: string;
}

export interface AudioScanStartResponse extends AudioScanStatus {
  ok?: boolean;
  force?: boolean;
  error?: string;
}

export function fixLyricAudio(body: {
  path: string;
  mode: 'uniform' | 'lines';
}): Promise<LyricAudioFixResponse> {
  return postJson<LyricAudioFixResponse>('/api/lyric-audio-fix', body, '偏移修复没写成');
}

export function startAudioScan(body: { song?: string; all?: boolean }): Promise<AudioScanStartResponse> {
  return postJson<AudioScanStartResponse>('/api/audio-scan', body, '音频裁判没能开始');
}

export function getAudioScanStatus(): Promise<AudioScanStatus> {
  return getJson<AudioScanStatus>('/api/audio-scan');
}

export function freezeLyrics(body: {
  path: string;
  op: 'freeze' | 'unfreeze';
  lyricVoice?: string;
  solfa?: boolean;
}): Promise<LyricFreezeResponse> {
  return postJson<LyricFreezeResponse>('/api/lyric-freeze', body, '歌词固化 / 解除失败');
}

export interface OctaveResponse {
  ok?: boolean;
  shift?: number;
  files?: string[];
  rasterError?: string;
  log?: string;
  error?: string;
}

/** 把某组谱整体移 N 个八度（±1 / ±2），服务端会改 score.jp 并重建数字谱与位图。 */
export function applyScoreOctave(body: {
  path: string;
  shift: number;
}): Promise<OctaveResponse> {
  return postJson<OctaveResponse>('/api/octave', body, '应用八度失败');
}

export interface OctaveRangeResponse {
  source?: string;
  count?: number;
  range?: { start: number; end: number };
  error?: string;
}

/** 只改脚本选区覆盖到的音符（不写盘、不编译）；返回改写后的全文与映射选区。 */
export function shiftScoreOctaveRange(body: {
  source: string;
  start: number;
  end: number;
  shift: number;
}): Promise<OctaveRangeResponse> {
  return postJson<OctaveRangeResponse>('/api/octave-range', body, '选区移八度失败');
}

export interface KanaSkipped {
  reason?: string;
  line?: string;
  [key: string]: unknown;
}

export interface KanaResponse {
  ok?: boolean;
  song?: string;
  rows?: number;
  existed?: boolean;
  written?: boolean;
  skipped?: KanaSkipped[];
  path?: string | null;
  text?: string;
  error?: string;
}

/** 用 UniDic 给这一首生成 kana.lab；已有 kana.lab 时只有 force 才覆盖。 */
export function generateKana(body: {
  song: string;
  force?: boolean;
}): Promise<KanaResponse> {
  return postJson<KanaResponse>('/api/kana', body, '生成假名读音失败');
}

export interface KanaOffResponse {
  ok?: boolean;
  song?: string;
  changed?: boolean;
  backup?: string;
  path?: string;
  note?: string;
  error?: string;
}

/** 备份后删除这一首的 kana.lab。 */
export function removeKana(body: { song: string }): Promise<KanaOffResponse> {
  return postJson<KanaOffResponse>('/api/kana-off', body, '关掉注音失败');
}

export interface ChordsGenerateResponse {
  ok?: boolean;
  song?: string;
  written?: boolean;
  device?: string;
  rows?: number;
  backup?: string | null;
  log?: string;
  error?: string;
}

/** 现场补跑 Tsumugi-Chords，只写这一首的 chord.lab（旧件先备份）。 */
export function generateChords(body: { song: string }): Promise<ChordsGenerateResponse> {
  return postJson<ChordsGenerateResponse>('/api/chords', body, '和弦模型没跑成');
}

export interface RecutMeterResponse {
  ok?: boolean;
  song?: string;
  recut?: boolean;
  version?: number;
  versionDir?: string;
  groups?: string[];
  bars?: number;
  device?: string;
  reused?: string | null;
  elapsed?: number;
  steps?: Record<string, number>;
  log?: string;
  error?: string;
}

/** 用 SheetSage2-Refined 的 beat-v7u 重切拍网格，生成新的独立谱组 固定调/首调简谱·重切N。 */
export function recutMeter(body: { song: string }): Promise<RecutMeterResponse> {
  return postJson<RecutMeterResponse>('/api/recut-meter', body, '重切节奏没跑成');
}

export interface GenerateProductsResponse {
  ok?: boolean;
  moved?: string[];
  log?: string;
  error?: string;
}

export interface GenresGenerateResponse {
  ok?: boolean;
  song?: string;
  written?: boolean;
  device?: string;
  rows?: number;
  top?: string[];
  backup?: string | null;
  log?: string;
  error?: string;
}

/** 跑 Tsumugi-Genres：读取源音频，只写歌曲目录的 genres.json，不碰谱面。 */
export function generateGenres(body: { song: string }): Promise<GenresGenerateResponse> {
  return postJson<GenresGenerateResponse>('/api/genres', body, '题材模型没跑成');
}

/** 从已有转写标注重排派生谱：补完整单旋律 / 转调谱（不重跑模型）。 */
export function generateProducts(
  name: string,
  what: 'voices' | 'transpose',
  transpose = '',
): Promise<GenerateProductsResponse> {
  const body: { name: string; what: string; transpose?: string } = { name, what };
  if (transpose) body.transpose = transpose;
  return postJson<GenerateProductsResponse>('/api/generate', body, '生成派生谱失败');
}

/** 在系统文件管理器中打开产物根 / 歌曲目录 / 原曲所在目录，或用默认程序打开 .lrc。 */
export function openLocation(body: {
  path?: string;
  sourceSong?: string;
  lrcSong?: string;
}): Promise<{ ok?: boolean; path?: string; error?: string }> {
  return postJson('/api/open', body, '打开位置失败');
}

export interface GridCheckIssue {
  severity: string;
  message: string;
  code?: string;
  file?: string;
  line?: number;
}

export interface GridCheck {
  ok?: boolean;
  scoreBars?: number;
  downbeats?: number;
  beats?: number;
  events?: number | null;
  emptyBars?: number;
  issues?: GridCheckIssue[];
}

export interface SongFileResponse {
  file?: string;
  text?: string;
  error?: string;
}

/** 只读读取歌曲目录白名单文件（beat.lab / downbeat.lab / events.tsv），用于展开自检问题上下文。 */
export function fetchSongFile(name: string, file: string): Promise<SongFileResponse> {
  const params = new URLSearchParams({ name, file });
  return getJson<SongFileResponse>(`/api/songfile?${params.toString()}`);
}

/** 文件浏览器里的临时音频试听地址（受服务端授权与音频白名单限制，支持 Range）。 */
export function previewUrl(path: string): string {
  return `/preview?path=${encodeURIComponent(path)}`;
}

export interface GroupOpResponse {
  ok?: boolean;
  group?: string;
  trash?: string;
  error?: string;
}

/** 把当前谱组整目录复制成同一首歌下的新谱组。 */
export function copyScoreGroup(body: { song: string; group: string; to: string }): Promise<GroupOpResponse> {
  return postJson<GroupOpResponse>('/api/copy-group', body, '复制谱组失败');
}

/** 重命名当前谱组目录（只改文件夹名，谱内标题不变）。 */
export function renameScoreGroup(body: { song: string; group: string; to: string }): Promise<GroupOpResponse> {
  return postJson<GroupOpResponse>('/api/rename-group', body, '重命名谱组失败');
}

/** 删除当前谱组：整目录移到 .trash（不真删）。 */
export function deleteScoreGroup(body: { song: string; group: string }): Promise<GroupOpResponse> {
  return postJson<GroupOpResponse>('/api/delete-group', body, '删除谱组失败');
}

export interface DeleteSongResponse {
  ok?: boolean;
  trash?: string;
  error?: string;
}

/** 删除整首歌：全部谱组、标注与原曲副本整目录移到 .trash（不真删）；队列中的歌会被服务端挡掉。 */
export function deleteSong(body: { name: string }): Promise<DeleteSongResponse> {
  return postJson<DeleteSongResponse>('/api/delete-song', body, '删除歌曲失败');
}

export interface DownloadItem {
  file: string;
  label: string;
  section: string;
  size: number;
}

export interface DownloadListResponse {
  base?: string;
  files?: DownloadItem[];
  total?: number;
  packable?: boolean;
  packNote?: string;
  error?: string;
}

/** 读取某一组盘上可下载产物（PDF / PNG / SVG / 脚本 / 数字谱 / 五线谱）。 */
export async function fetchDownloadList(song: string, group: string): Promise<DownloadListResponse> {
  const params = new URLSearchParams({ name: song, group });
  let res: Response;
  try {
    res = await fetch(`/api/download-list?${params.toString()}`);
  } catch (e) {
    throw new Error(`下载清单读取失败：${e instanceof Error ? e.message : String(e)}`);
  }
  const data = (await res.json().catch(() => null)) as DownloadListResponse | null;
  if (!res.ok || !data || data.error) {
    throw new Error(data?.error || `下载清单读取失败（HTTP ${res.status}）`);
  }
  return data;
}

/** 单文件或整组 zip 下载地址；浏览器直接走服务端附件响应，不占内存。 */
export function downloadUrl(
  song: string,
  group: string,
  target: { file?: string; pack?: boolean },
): string {
  const params = new URLSearchParams({ name: song, group });
  if (target.pack) params.set('pack', '1');
  else if (target.file) params.set('file', target.file);
  return `/download?${params.toString()}`;
}

/** 把当前草稿里的标注短名（@chord 等）翻回内置 @text 写法，供粘贴到 jpFun 在线编辑器；不写盘。 */
export interface PortableScriptResponse {
  source?: string;
  expanded?: number;
  nonPortable?: string[];
  error?: string;
}

export type ImportConflictMode = 'skip' | 'overwrite' | 'rename';

export interface ImportRow {
  ok?: boolean;
  source?: string;
  song?: string;
  group?: string;
  target?: string;
  pages?: number;
  conflict?: boolean;
  skipped?: string | boolean;
  dryRun?: boolean;
  error?: string;
  renamedFrom?: string;
  backup?: string | null;
  [key: string]: unknown;
}

export interface ImportResponse {
  ok?: boolean;
  error?: string;
  results?: ImportRow[];
  [key: string]: unknown;
}

export interface ImportBody {
  path?: string;
  text?: string;
  name?: string;
  force?: boolean;
  dryRun?: boolean;
  onConflict?: ImportConflictMode;
}

/** 导入产物根内外的 .jp / .jpfun 文件或目录（服务端整理成 <歌名>/固定调简谱/score.jp 并排谱）。 */
export function importJpPath(body: ImportBody): Promise<ImportResponse> {
  return postJson<ImportResponse>('/api/import-jp', body, '导入简谱失败');
}

/** 直接导入粘贴的 .jp / .jpfun 全文，不落临时文件。 */
export function importJpText(body: ImportBody): Promise<ImportRow> {
  return postJson<ImportRow>('/api/import-jp-text', body, '从文本导入简谱失败');
}

export interface BrowseResponse {
  path?: string;
  parent?: string | null;
  dirs?: string[];
  files?: string[];
  raw?: boolean;
  file?: string | null;
  error?: string;
}

/** 服务端只读目录浏览；ext=jp,jpfun 时只列脚本，供导入简谱选文件。 */
export async function browseFiles(path: string, ext = 'jp,jpfun'): Promise<BrowseResponse> {
  const params = new URLSearchParams();
  if (path) params.set('path', path);
  if (ext) params.set('ext', ext);
  let res: Response;
  try {
    res = await fetch(`/api/browse${params.toString() ? `?${params.toString()}` : ''}`);
  } catch (e) {
    return { error: `读取目录失败：${e instanceof Error ? e.message : String(e)}` };
  }
  const data = (await res.json().catch(() => null)) as BrowseResponse | null;
  if (!data) return { error: `读取目录失败（HTTP ${res.status}）` };
  return data;
}

export function portableScript(body: { source: string }): Promise<PortableScriptResponse> {
  return postJson<PortableScriptResponse>('/api/portable', body, '翻译可粘贴脚本失败');
}

function filenameFromContentDisposition(header: string | null): string {
  if (!header) return '';
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  const plain = /filename="?([^";]+)"?/i.exec(header);
  const raw = star?.[1] ?? plain?.[1] ?? '';
  if (!raw) return '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** 一次 POST 把所有勾选歌曲的全部已有谱组流式打成一个 zip，返回 blob 与服务端文件名。 */
export async function exportBatchZip(songs: string[]): Promise<{ blob: Blob; filename: string }> {
  let res: Response;
  try {
    res = await fetch('/api/export-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ songs }),
    });
  } catch (e) {
    throw new Error(`批量导出请求失败：${e instanceof Error ? e.message : String(e)}`);
  }
  if (!res.ok) {
    const raw = await res.text().catch(() => '');
    let message = `导出失败（HTTP ${res.status}）`;
    if (raw) {
      try {
        const data = JSON.parse(raw) as { error?: string };
        if (data?.error) message = data.error;
        else message = raw.slice(0, 300) || message;
      } catch {
        message = raw.slice(0, 300) || message;
      }
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  const filename =
    filenameFromContentDisposition(res.headers.get('Content-Disposition')) ||
    `批量导出-${songs.length}首.zip`;
  return { blob, filename };
}
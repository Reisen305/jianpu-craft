<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import {
    mediaUrl,
    type CompileNote,
    type CompileResponse,
    type SongDetail,
  } from './api';
  import { compileRevision, loadCompileBundle } from './compileStore';
  import { buildFollowLineRuns } from './follow';
  import {
    getAudioContext,
    isVoiceAudible,
    prepareSamples,
    startScorePlayback,
    type ScorePlaybackHandle,
    type Tone,
    type VoiceMixSetting,
    type VoiceMixSnapshot,
  } from './audioPlayer';
  import { errorMessage } from './format';
  import {
    playback,
    playbackSeek,
    registerPlaybackController,
    unregisterPlaybackController,
  } from './playback.svelte';
  import { loadPlayerPrefs, savePlayerPrefs } from './playerPrefs';

  let {
    song,
    group,
    scoreGroup,
    hasScore,
    withLyrics,
    octave = 0,
    autoPlay = false,
    onAutoPlayConsumed,
    onOpenSong,
  }: {
    song: SongDetail;
    group: string;
    scoreGroup?: string;
    hasScore: boolean;
    withLyrics: boolean;
    octave?: number;
    autoPlay?: boolean;
    onAutoPlayConsumed?: () => void;
    onOpenSong?: () => void;
  } = $props();

  // PlayerBar 由 App 按歌曲/谱组重建；销毁时父级的 playerCtx 可能已置空，
  // 提前快照本次实例对应的歌曲与谱组，供 onDestroy 判断是否清理播放状态。
  const instanceSongName = untrack(() => song.name);
  const instanceGroup = untrack(() => group);
  const initialAutoPlay = untrack(() => autoPlay);
  const consumeAutoPlay = untrack(() => onAutoPlayConsumed);

  type Mode = 'score' | 'source' | 'mix';

  const TONE_LABELS: Record<Tone, string> = {
    piano: '钢琴',
    harp: '口琴',
    synth: '合成器',
  };

  const sourceUrl = $derived(
    song.audioSource?.exists ? `/media-source/${encodeURIComponent(song.name)}` : null,
  );
  const mixUrl = $derived(song.hasAudio ? mediaUrl(song.name, 'piano_mix.wav') : null);
  const modeOptions = $derived.by(() => {
    const list: { id: Mode; label: string; hint: string }[] = [];
    if (hasScore) {
      list.push({
        id: 'score',
        label: '试听',
        hint: '按当前简谱脚本编译并合成试听（音色、速度、音量可调）',
      });
    }
    if (sourceUrl) {
      list.push({ id: 'source', label: '原曲', hint: '播放这首歌已登记的原曲' });
    }
    if (mixUrl) {
      list.push({ id: 'mix', label: '混音', hint: '播放转写模型合成的钢琴混音（piano_mix.wav）' });
    }
    return list;
  });

  const initialPrefs = loadPlayerPrefs();
  let activeMode = $state<Mode | null>(null);
  let playing = $state(false);
  let loading = $state(false);
  let status = $state('');
  let error = $state('');
  let current = $state(0);
  let duration = $state(0);
  let dragValue = $state<number | null>(null);
  let tone = $state<Tone>(initialPrefs.tone);
  let speed = $state(initialPrefs.speed);
  let volume = $state(initialPrefs.volume);
  let loopA = $state<number | null>(null);
  let loopB = $state<number | null>(null);
  let loopEnabled = $state(false);
  let audioEl = $state<HTMLAudioElement | null>(null);

  interface VoiceTrackInfo {
    track: number;
    count: number;
  }
  const DEFAULT_VOICE: VoiceMixSetting = { muted: false, solo: false, volume: 100 };
  let voiceTracks = $state<VoiceTrackInfo[]>([]);
  let voiceMix = $state<VoiceMixSnapshot>({});
  let voiceMenuOpen = $state(false);
  const voiceAnySolo = $derived(
    voiceTracks.some((item) => voiceMix[item.track]?.solo === true),
  );
  const voiceDirty = $derived(
    voiceTracks.some((item) => {
      const setting = voiceMix[item.track];
      return Boolean(
        setting && (setting.muted || setting.solo || setting.volume !== 100),
      );
    }),
  );

  function persistPrefs(): void {
    savePlayerPrefs({ tone, speed, volume });
  }

  function syncVoicesFromNotes(notes: CompileNote[]): void {
    const counts = new Map<number, number>();
    for (const note of notes) {
      const raw = Number(note.track);
      const track = Number.isInteger(raw) && raw >= 0 ? raw : 0;
      counts.set(track, (counts.get(track) ?? 0) + 1);
    }
    const tracks = [...counts.keys()].sort((a, b) => a - b);
    const nextTracks: VoiceTrackInfo[] = tracks.map((track) => ({
      track,
      count: counts.get(track) ?? 0,
    }));
    const nextMix: VoiceMixSnapshot = {};
    for (const track of tracks) {
      const old = voiceMix[track];
      nextMix[track] = old ? { ...old } : { ...DEFAULT_VOICE };
    }
    voiceTracks = nextTracks;
    voiceMix = nextMix;
    if (nextTracks.length < 2) voiceMenuOpen = false;
    if (handle) handle.setVoices(nextMix);
  }

  function commitVoiceMix(next: VoiceMixSnapshot): void {
    voiceMix = next;
    handle?.setVoices(next);
  }

  function updateVoice(track: number, patch: Partial<VoiceMixSetting>): void {
    const base = voiceMix[track] ?? DEFAULT_VOICE;
    commitVoiceMix({ ...voiceMix, [track]: { ...base, ...patch } });
  }

  function onVoiceVolumeInput(track: number, event: Event): void {
    const value = Number((event.currentTarget as HTMLInputElement).value);
    if (!Number.isFinite(value)) return;
    updateVoice(track, { volume: clamp(Math.round(value), 0, 100) });
  }

  function resetVoices(): void {
    const next: VoiceMixSnapshot = {};
    for (const item of voiceTracks) next[item.track] = { ...DEFAULT_VOICE };
    commitVoiceMix(next);
  }

  async function prefetchVoices(): Promise<void> {
    try {
      await ensureCompiled(true);
    } catch {
      // 预取只为提前显示声部控件；真正起播时会重新编译并给出错误提示
    }
  }

  let compiledCache: CompileResponse | null = null;
  let compiledKey = '';
  let handle: ScorePlaybackHandle | null = null;
  let rafId = 0;
  let runSeq = 0;
  let destroyed = false;
  let lastPaint = 0;
  let lastAudioLoopJump = 0;
  // 尚未开始播放过时点击谱面定位：先记位置，等用户按播放再从这里起播
  let pendingSeek: number | null = null;

  const shownCurrent = $derived.by(() => {
    if (dragValue != null && duration > 0) {
      return Math.min(duration, Math.max(0, (dragValue / 1000) * duration));
    }
    return Math.min(duration || current, Math.max(0, current));
  });
  const seekValue = $derived(
    duration > 0
      ? Math.round(
          dragValue != null
            ? dragValue
            : Math.min(1, Math.max(0, current / duration)) * 1000,
        )
      : 0,
  );
  const playedPct = $derived(
    duration > 0
      ? Math.min(
          100,
          Math.max(0, dragValue != null ? dragValue / 10 : (current / duration) * 100),
        )
      : 0,
  );
  const playTitle = $derived(
    loading ? '正在准备播放…' : playing ? '暂停' : activeMode ? '继续播放' : '播放',
  );
  const hasLoopRange = $derived(
    loopA != null && loopB != null && loopB > loopA + 0.2,
  );
  const loopActive = $derived(loopEnabled && hasLoopRange);
  const loopReadout = $derived.by(() => {
    const a = loopA != null ? fmtClock(loopA) : '—';
    const b = loopB != null ? fmtClock(loopB) : '—';
    if (loopA == null && loopB == null) return '播放后设 A、B 两点';
    if (!hasLoopRange) return `A ${a} · B ${b} · 再设终点`;
    return `A ${a} · B ${b} · ${loopActive ? '循环中' : '循环已暂停'}`;
  });

  function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
  }

  function fmtClock(sec: number): string {
    const s = Math.max(0, Math.round(Number.isFinite(sec) ? sec : 0));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  function isModeAvailable(mode: Mode): boolean {
    return modeOptions.some((item) => item.id === mode);
  }

  function defaultMode(): Mode | null {
    if (hasScore) return 'score';
    if (sourceUrl) return 'source';
    if (mixUrl) return 'mix';
    return null;
  }

  function stopTicker(): void {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }

  function stopScoreHandle(): void {
    if (handle) {
      handle.stop();
      handle = null;
    }
  }

  function stopCurrent(): void {
    stopScoreHandle();
    if (audioEl) {
      try {
        audioEl.pause();
      } catch {
        // 忽略暂停失败
      }
    }
    stopTicker();
    playing = false;
  }

  function finishScore(): void {
    stopScoreHandle();
    playing = false;
    loading = false;
    status = '';
    current = duration;
    stopTicker();
  }

  function finishAudio(): void {
    if (audioEl && Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
      duration = audioEl.duration;
    }
    playing = false;
    loading = false;
    current = duration;
    stopTicker();
  }

  function updatePosition(force = false): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!force && now - lastPaint < 80) return;
    lastPaint = now;

    if (activeMode === 'score' && handle) {
      const t = handle.currentTime();
      current = Math.min(duration || t, Math.max(0, t));
      if (duration > 0 && t >= duration - 0.01 && !loopActive) {
        finishScore();
      }
    } else if ((activeMode === 'source' || activeMode === 'mix') && audioEl) {
      const audioDuration = Number.isFinite(audioEl.duration) ? audioEl.duration : 0;
      if (audioDuration > 0 && Math.abs(audioDuration - duration) > 0.01) {
        duration = audioDuration;
      }
      const t = audioEl.currentTime || 0;
      current = Math.max(0, Math.min(duration || t, t));
    }
  }

  function enforceAudioLoop(): void {
    if (!loopActive || !playing || !audioEl) return;
    if (activeMode !== 'source' && activeMode !== 'mix') return;
    const a = loopA;
    const b = loopB;
    if (a == null || b == null) return;
    const total = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : duration;
    const aSafe = clamp(a, 0, total > 0 ? Math.max(0, total - 0.02) : a);
    const end = total > 0 ? Math.min(b, total) : b;
    if (!(end > aSafe + 0.05)) return;
    const t = audioEl.currentTime || 0;
    if (t < end - 0.02) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - lastAudioLoopJump < 180) return;
    lastAudioLoopJump = now;
    try {
      audioEl.currentTime = aSafe;
    } catch {
      // 个别格式可能临时拒绝跳转，下一帧继续尝试
    }
    current = aSafe;
  }

  function tick(): void {
    rafId = 0;
    if (destroyed || !playing) return;
    enforceAudioLoop();
    updatePosition(false);
    if (playing && !destroyed) rafId = requestAnimationFrame(tick);
  }

  function startTicker(): void {
    stopTicker();
    lastPaint = 0;
    rafId = requestAnimationFrame(tick);
  }

  async function ensureCompiled(quiet = false): Promise<CompileResponse> {
    const compileGroup = scoreGroup || group;
    const key = `${song.name}::${compileGroup}::${withLyrics ? 'auto' : 'none'}::o${octave}::${compileRevision()}`;
    if (compiledCache && compiledKey === key) return compiledCache;

    if (!quiet) status = '正在生成试听…';
    const { data } = await loadCompileBundle(song.name, compileGroup, withLyrics, { octave });

    const notes = (Array.isArray(data.notes) ? data.notes : []).filter(
      (note): note is CompileNote =>
        note != null &&
        Number.isFinite(Number(note.t)) &&
        Number.isFinite(Number(note.dur)) &&
        Number.isFinite(Number(note.midi)) &&
        Number(note.dur) > 0,
    );
    if (notes.length === 0) throw new Error('当前谱组没有可播放的音符');

    const normalized: CompileResponse = { ...data, notes };
    compiledKey = key;
    compiledCache = normalized;
    if (!destroyed) syncVoicesFromNotes(notes);
    return normalized;
  }

  function activeLoopRange(): { start: number; end: number } | null {
    if (!loopEnabled || loopA == null || loopB == null) return null;
    if (!(loopB > loopA + 0.2)) return null;
    return { start: loopA, end: loopB };
  }

  function moveToPreservingState(target: number): void {
    const pos =
      duration > 0
        ? clamp(target, 0, Math.max(0, duration - 0.02))
        : Math.max(0, Number.isFinite(target) ? target : 0);
    error = '';
    dragValue = null;
    current = pos;
    if (activeMode === 'score') {
      if (playing || loading) void playScoreFrom(pos);
      return;
    }
    if ((activeMode === 'source' || activeMode === 'mix') && audioEl) {
      try {
        if (Math.abs((audioEl.currentTime || 0) - pos) > 0.01) audioEl.currentTime = pos;
      } catch {
        // 个别格式可能拒绝跳转，保持当前播放位置
      }
      if (playing) updatePosition(true);
    }
  }

  function releaseLoopForSeek(target: number): void {
    const range = activeLoopRange();
    if (!range) return;
    if (target < range.start - 0.02 || target >= range.end - 0.02) {
      loopEnabled = false;
    }
  }

  function setLoopA(): void {
    if (duration <= 0 || loading) return;
    const at = clamp(current, 0, Math.max(0, duration - 0.02));
    const hadActive = Boolean(activeLoopRange());
    loopA = at;
    if (loopB != null && loopB <= at + 0.2) {
      loopB = null;
      loopEnabled = false;
      if (hadActive) moveToPreservingState(current);
      return;
    }
    if (hadActive) moveToPreservingState(current);
  }

  async function setLoopB(): Promise<void> {
    if (duration <= 0 || loading || loopA == null) return;
    const at = clamp(current, 0, Math.max(0, duration - 0.01));
    if (!(at > loopA + 0.2)) {
      status = '循环终点 B 需要比 A 晚至少 0.2 秒';
      return;
    }
    let end = at;
    if (activeMode === 'score' && hasScore) {
      try {
        const data = compiledCache ?? (await ensureCompiled());
        if (destroyed) return;
        // B 点通常落在最后一个音的起音附近或音中：把这一音（以及同时叠置的和弦）完整播完再回到 A
        for (const note of data.notes ?? []) {
          const t = Number(note.t);
          const dur = Number(note.dur);
          if (!Number.isFinite(t) || !Number.isFinite(dur) || dur <= 0) continue;
          if (t <= at + 0.06 && t + dur > end) end = t + dur;
        }
        end = clamp(end, at, duration);
      } catch {
        // 编译缓存不可用时保持 B 点的原始时间
      }
    }
    status = '';
    loopB = end;
    loopEnabled = true;
    // 设好 B 点后从 A 点重新起播，马上进入循环
    moveToPreservingState(loopA);
  }

  function toggleLoop(): void {
    if (!hasLoopRange || loopA == null || loopB == null) return;
    if (loopEnabled) {
      loopEnabled = false;
      if (activeMode === 'score' && (playing || loading)) {
        moveToPreservingState(current);
      }
      return;
    }
    loopEnabled = true;
    const target =
      current < loopA - 0.02 || current >= loopB - 0.05 ? loopA : current;
    moveToPreservingState(target);
  }

  function clearLoop(): void {
    const hadActive = Boolean(activeLoopRange());
    loopEnabled = false;
    loopA = null;
    loopB = null;
    if (hadActive && activeMode === 'score' && (playing || loading)) {
      moveToPreservingState(current);
    }
  }

  async function loopCurrentLine(): Promise<void> {
    if (!hasScore || loading || duration <= 0) return;
    error = '';
    try {
      const data = await ensureCompiled();
      if (destroyed) return;
      const total =
        duration > 0
          ? duration
          : Number(data.duration) > 0
            ? Number(data.duration)
            : 0;
      if (!(total > 0)) return;
      const runs = buildFollowLineRuns(data.map, data.notes ?? []);
      if (runs.length === 0) {
        status = '当前谱面没有可用于循环的乐谱行';
        return;
      }
      const pos = clamp(current, 0, total);
      const hit =
        runs.find((run) => pos >= run.start - 0.08 && pos <= run.end + 0.08) ??
        runs.find((run) => run.start >= pos - 0.08) ??
        runs[runs.length - 1];
      if (!hit) return;
      const start = clamp(hit.start, 0, Math.max(0, total - 0.02));
      const end = clamp(hit.end, 0, total);
      if (!(end > start + 0.2)) {
        status = '当前乐谱行时长过短，无法设为循环区间';
        return;
      }
      status = '';
      loopA = start;
      loopB = end;
      loopEnabled = true;
      moveToPreservingState(start);
    } catch (e) {
      if (destroyed) return;
      error = errorMessage(e);
    }
  }

  async function playScoreFrom(from: number): Promise<void> {
    const mySeq = ++runSeq;
    stopCurrent();
    error = '';
    loading = true;
    status = '正在生成试听…';
    try {
      // 必须在用户手势的同步调用栈里恢复 AudioContext，之后 await 编译/采样时才不会被浏览器挂起
      const ac = getAudioContext();
      if (ac.state === 'suspended') void ac.resume();

      const data = await ensureCompiled();
      if (mySeq !== runSeq || destroyed) return;
      const notes = data.notes ?? [];

      let sampleOf = null;
      if (tone !== 'synth') {
        status = `加载${TONE_LABELS[tone]}音色…`;
        sampleOf = await prepareSamples(tone, notes);
        if (mySeq !== runSeq || destroyed) return;
      }

      const maxNoteEnd = notes.reduce(
        (max, note) => Math.max(max, Number(note.t) + Number(note.dur)),
        0,
      );
      const dur = Number(data.duration) > 0 ? Number(data.duration) : maxNoteEnd;
      if (!(dur > 0)) throw new Error('试听时长为零，无法播放');
      let startFrom = clamp(from, 0, Math.max(0, dur - 0.02));
      let loopOption: { start: number; end: number } | null = null;
      const range = activeLoopRange();
      if (range) {
        const a = clamp(range.start, 0, Math.max(0, dur - 0.02));
        const b = clamp(range.end, 0, dur);
        if (b > a + 0.05) {
          if (startFrom < a - 0.02 || startFrom >= b - 0.02) startFrom = a;
          loopOption = { start: a, end: b };
        }
      }

      status = '';
      const myHandle = await startScorePlayback({
        notes,
        from: startFrom,
        duration: dur,
        sampleOf,
        speed,
        volume,
        voices: voiceMix,
        loop: loopOption,
        onEnded: () => {
          if (destroyed || mySeq !== runSeq) return;
          handle = null;
          playing = false;
          loading = false;
          current = duration;
          status = '';
          stopTicker();
        },
      });
      if (mySeq !== runSeq || destroyed) {
        myHandle.stop();
        return;
      }

      handle = myHandle;
      duration = dur;
      current = startFrom;
      playing = true;
      loading = false;
      startTicker();
      updatePosition(true);
    } catch (e) {
      if (mySeq !== runSeq || destroyed) return;
      stopScoreHandle();
      playing = false;
      loading = false;
      status = '';
      error = errorMessage(e);
    }
  }

  async function playAudioFrom(from: number): Promise<void> {
    const mySeq = ++runSeq;
    stopCurrent();
    error = '';
    status = '';

    const mode = activeMode;
    if (mode !== 'source' && mode !== 'mix') return;
    const url = mode === 'source' ? sourceUrl : mixUrl;
    const el = audioEl;
    if (!url || !el) {
      error = '没有可用音频';
      return;
    }

    loading = true;
    try {
      const sameSource = el.dataset.mode === mode && Boolean(el.getAttribute('src'));
      if (!sameSource) {
        el.dataset.mode = mode;
        el.src = url;
        el.load();
      }
      if (el.readyState < 1) {
        await new Promise<void>((resolve, reject) => {
          const onLoaded = () => {
            cleanup();
            resolve();
          };
          const onErr = () => {
            cleanup();
            reject(new Error('音频加载失败'));
          };
          const cleanup = () => {
            el.removeEventListener('loadedmetadata', onLoaded);
            el.removeEventListener('error', onErr);
          };
          el.addEventListener('loadedmetadata', onLoaded);
          el.addEventListener('error', onErr);
        });
      }
      if (mySeq !== runSeq || destroyed) return;

      const d = Number.isFinite(el.duration) ? el.duration : 0;
      duration = d;
      el.playbackRate = speed;
      (el as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
      el.volume = Math.min(1, Math.max(0, volume));
      let target = clamp(from, 0, d > 0 ? Math.max(0, d - 0.02) : 0);
      const range = activeLoopRange();
      if (range) {
        const a = clamp(range.start, 0, d > 0 ? Math.max(0, d - 0.02) : 0);
        const b = clamp(range.end, 0, d > 0 ? d : 0);
        if (b > a + 0.05 && (target < a - 0.02 || target >= b - 0.02)) target = a;
      }
      try {
        el.currentTime = target;
      } catch {
        // 极少数格式在元数据就绪前拒绝跳转，保持 0 即可
      }
      await el.play();
      if (mySeq !== runSeq || destroyed) {
        el.pause();
        return;
      }

      playing = true;
      loading = false;
      current = el.currentTime || target;
      startTicker();
      updatePosition(true);
    } catch (e) {
      if (mySeq !== runSeq || destroyed) return;
      stopTicker();
      playing = false;
      loading = false;
      error = errorMessage(e);
    }
  }

  function startModeFromCurrent(): void {
    if (!activeMode) return;
    const anchor = pendingSeek ?? current;
    pendingSeek = null;
    const from = duration > 0 && anchor >= duration - 0.05 ? 0 : anchor;
    if (activeMode === 'score') void playScoreFrom(from);
    else void playAudioFrom(from);
  }

  function pausePlayback(): void {
    runSeq += 1;
    if (activeMode === 'score' && handle) {
      const t = handle.currentTime();
      current = clamp(t, 0, duration || t);
      stopScoreHandle();
    } else if ((activeMode === 'source' || activeMode === 'mix') && audioEl) {
      current = audioEl.currentTime || current;
      try {
        audioEl.pause();
      } catch {
        // 忽略暂停失败
      }
    }
    playing = false;
    loading = false;
    status = '';
    stopTicker();
  }

  function chooseMode(mode: Mode): void {
    if (!isModeAvailable(mode)) return;
    if (activeMode === mode) {
      if (loading) return;
      if (playing) pausePlayback();
      else startModeFromCurrent();
      return;
    }

    runSeq += 1;
    stopCurrent();
    loading = false;
    const startFrom = pendingSeek ?? 0;
    pendingSeek = null;
    activeMode = mode;
    current = 0;
    duration = 0;
    dragValue = null;
    error = '';
    status = '';
    if (mode === 'score') void playScoreFrom(startFrom);
    else void playAudioFrom(startFrom);
  }

  function togglePlay(): void {
    if (loading) return;
    if (!activeMode) {
      const mode = defaultMode();
      if (mode) chooseMode(mode);
      return;
    }
    if (playing) pausePlayback();
    else startModeFromCurrent();
  }

  function onSeekInput(event: Event): void {
    const value = Number((event.currentTarget as HTMLInputElement).value);
    if (Number.isFinite(value)) dragValue = clamp(value, 0, 1000);
  }

  // 点击谱面/拖动大图进度定位：播放中继续播放；暂停时只移动播放位置，不自动起播。
  function seekTo(t: number): void {
    const target = Math.max(0, Number.isFinite(t) ? t : 0);
    error = '';
    releaseLoopForSeek(target);
    if (activeMode === 'score') {
      if (playing || loading) {
        void playScoreFrom(target);
        return;
      }
      const pos = duration > 0 ? clamp(target, 0, Math.max(0, duration - 0.02)) : target;
      runSeq += 1;
      stopCurrent();
      stopTicker();
      pendingSeek = null;
      current = pos;
      playing = false;
      loading = false;
      status = '';
      return;
    }
    if ((activeMode === 'source' || activeMode === 'mix') && audioEl) {
      const total = Number.isFinite(audioEl.duration) ? audioEl.duration : duration;
      const pos = clamp(target, 0, total > 0 ? Math.max(0, total - 0.02) : target);
      if (!playing && loading) {
        pendingSeek = null;
        void playAudioFrom(pos);
        return;
      }
      try {
        audioEl.currentTime = pos;
      } catch {
        // 忽略个别格式拒绝跳转
      }
      pendingSeek = null;
      current = pos;
      if (playing) updatePosition(true);
      return;
    }
    // 还没选过播放来源：记住定位位置，等用户按播放或切换音源模式时从这里开始
    const mode = hasScore ? 'score' : defaultMode();
    if (!mode) return;
    pendingSeek = target;
  }

  function seekBy(delta: number): void {
    if (!activeMode || duration <= 0) return;
    const max = Math.max(0, duration - 0.02);
    const target = clamp(current + delta, 0, max);
    error = '';
    dragValue = null;
    releaseLoopForSeek(target);
    if (activeMode === 'score') {
      if (playing || loading) {
        void playScoreFrom(target);
      } else {
        current = target;
      }
      return;
    }
    if (audioEl) {
      try {
        audioEl.currentTime = target;
      } catch {
        // 忽略个别格式拒绝跳转
      }
      current = target;
      if (playing) updatePosition(true);
    }
  }

  function isTextInputTarget(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    if (target instanceof HTMLElement && target.isContentEditable) return true;
    return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
  }

  function isInteractiveTarget(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    return Boolean(
      target.closest('button, a, summary, input, textarea, select, [contenteditable="true"]'),
    );
  }

  function onDocumentPointerDown(event: PointerEvent): void {
    if (!voiceMenuOpen) return;
    const target = event.target;
    if (target instanceof Element && target.closest('.player-voices')) return;
    voiceMenuOpen = false;
  }

  function onWindowKeyDown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape' && voiceMenuOpen) {
      voiceMenuOpen = false;
      return;
    }
    if (isTextInputTarget(event.target)) return;
    if (event.code === 'Space' || event.key === ' ') {
      if (isInteractiveTarget(event.target)) return;
      event.preventDefault();
      if (event.repeat) return;
      togglePlay();
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      if (!activeMode || duration <= 0) return;
      event.preventDefault();
      if (event.repeat) return;
      seekBy(event.key === 'ArrowRight' ? 5 : -5);
    }
  }

  const bigViewerController = {
    toggle: togglePlay,
    seekBy: seekBy,
    seekTo: seekTo,
  };

  onMount(() => {
    registerPlaybackController(bigViewerController);
    window.addEventListener('keydown', onWindowKeyDown);
    window.addEventListener('pointerdown', onDocumentPointerDown);
    if (initialAutoPlay) {
      consumeAutoPlay?.();
      const mode = defaultMode();
      if (mode) chooseMode(mode);
    }
    if (hasScore) void prefetchVoices();
    return () => {
      unregisterPlaybackController(bigViewerController);
      window.removeEventListener('keydown', onWindowKeyDown);
      window.removeEventListener('pointerdown', onDocumentPointerDown);
    };
  });

  let activeCompileParams = untrack(() => `${withLyrics ? 'auto' : 'none'}::o${octave}`);

  // 配词或八度预览变化后，按谱试听需要换一份编译结果；正在播放时从当前位置重开
  $effect(() => {
    const next = `${withLyrics ? 'auto' : 'none'}::o${octave}`;
    if (next === activeCompileParams) return;
    activeCompileParams = next;
    compiledCache = null;
    compiledKey = '';
    untrack(() => {
      if (destroyed) return;
      if (activeMode === 'score' && playing) {
        const t = handle ? handle.currentTime() : current;
        void playScoreFrom(t);
      }
    });
  });

  let seenSeekVersion = playbackSeek.version;

  $effect(() => {
    const version = playbackSeek.version;
    if (version === seenSeekVersion) return;
    seenSeekVersion = version;
    if (destroyed) return;
    if (playbackSeek.song !== song.name || playbackSeek.group !== group) return;
    seekTo(playbackSeek.t);
  });

  function onSeekCommit(event: Event): void {
    const raw = Number((event.currentTarget as HTMLInputElement).value);
    dragValue = null;
    if (!Number.isFinite(raw) || duration <= 0) return;
    const target = clamp((raw / 1000) * duration, 0, Math.max(0, duration - 0.01));
    error = '';
    releaseLoopForSeek(target);
    if (activeMode === 'score') {
      if (playing || loading) void playScoreFrom(target);
      else current = target;
    } else if ((activeMode === 'source' || activeMode === 'mix') && audioEl) {
      try {
        audioEl.currentTime = target;
      } catch {
        // 忽略无法跳转
      }
      current = target;
    } else {
      current = target;
    }
  }

  function onSpeedInput(event: Event): void {
    const value = Number((event.currentTarget as HTMLInputElement).value);
    if (!Number.isFinite(value)) return;
    speed = clamp(value, 0.5, 2);
    if ((activeMode === 'source' || activeMode === 'mix') && audioEl) {
      audioEl.playbackRate = speed;
    }
  }

  function onSpeedCommit(): void {
    persistPrefs();
    if (activeMode === 'score' && playing) {
      const t = handle ? handle.currentTime() : current;
      void playScoreFrom(t);
    } else if ((activeMode === 'source' || activeMode === 'mix') && audioEl) {
      audioEl.playbackRate = speed;
    }
  }

  function onVolumeCommit(): void {
    persistPrefs();
  }

  function onVolumeInput(event: Event): void {
    const value = Number((event.currentTarget as HTMLInputElement).value);
    if (!Number.isFinite(value)) return;
    volume = clamp(value, 0, 2);
    if (handle) handle.setVolume(volume);
    if ((activeMode === 'source' || activeMode === 'mix') && audioEl) {
      audioEl.volume = Math.min(1, volume);
    }
  }

  function onToneChange(event: Event): void {
    const value = (event.currentTarget as HTMLSelectElement).value;
    if (value !== 'piano' && value !== 'harp' && value !== 'synth') return;
    if (value === tone) return;
    tone = value;
    persistPrefs();
    if (activeMode === 'score' && playing) {
      const t = handle ? handle.currentTime() : current;
      void playScoreFrom(t);
    }
  }

  function onAudioLoaded(): void {
    if (!audioEl || (activeMode !== 'source' && activeMode !== 'mix')) return;
    const d = Number.isFinite(audioEl.duration) ? audioEl.duration : 0;
    if (d > 0) duration = d;
  }

  function onAudioEnded(): void {
    if (destroyed || (activeMode !== 'source' && activeMode !== 'mix')) return;
    if (loopActive && loopA != null && audioEl) {
      const total =
        Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : duration;
      const aSafe = clamp(loopA, 0, total > 0 ? Math.max(0, total - 0.02) : loopA);
      try {
        audioEl.currentTime = aSafe;
      } catch {
        // 跳回 A 点失败时交回普通结束状态
        finishAudio();
        return;
      }
      current = aSafe;
      lastAudioLoopJump = typeof performance !== 'undefined' ? performance.now() : Date.now();
      void audioEl.play().catch(() => {
        if (destroyed) return;
        finishAudio();
      });
      return;
    }
    finishAudio();
  }

  function onAudioError(): void {
    if (destroyed || (activeMode !== 'source' && activeMode !== 'mix')) return;
    if (audioEl) audioEl.dataset.mode = '';
    stopTicker();
    playing = false;
    loading = false;
    error = '音频加载失败，请确认文件仍可用';
  }

  $effect(() => {
    playback.song = song.name;
    playback.group = group;
    playback.mode = activeMode;
    playback.playing = playing;
    playback.loading = loading;
    playback.current = current;
    playback.duration = duration;
  });

  onDestroy(() => {
    destroyed = true;
    runSeq += 1;
    stopCurrent();
    stopTicker();
    if (audioEl) {
      try {
        audioEl.pause();
        audioEl.removeAttribute('src');
        audioEl.dataset.mode = '';
        audioEl.load();
      } catch {
        // 忽略清理失败
      }
    }
    if (playback.song === instanceSongName && playback.group === instanceGroup) {
      playback.mode = null;
      playback.playing = false;
      playback.loading = false;
      playback.current = 0;
      playback.duration = 0;
    }
  });
</script>

<div class="player-dock" role="region" aria-label="播放器" aria-keyshortcuts="Space ArrowLeft ArrowRight">
  <div class="player-row">
    <div class="player-transport">
      <button
        class="player-play"
        class:playing
        type="button"
        onclick={togglePlay}
        disabled={loading}
        aria-label={playTitle}
        title={loading ? playTitle : `${playTitle}（空格）`}
      >
        {#if loading}
          <span class="mini-spinner" aria-hidden="true"></span>
        {:else if playing}
          ❚❚
        {:else}
          ▶
        {/if}
      </button>
      <button
        class="player-now"
        type="button"
        title="返回这首歌的谱面页面"
        onclick={() => onOpenSong?.()}
      >
        <span class="player-now-title">{song.title || song.name}</span>
        <span class="player-now-sub">{group}</span>
      </button>
      <div class="mode-group" role="group" aria-label="播放来源">
        {#each modeOptions as mode}
          <button
            class="mode-btn"
            class:active={activeMode === mode.id}
            class:playing={activeMode === mode.id && playing}
            type="button"
            aria-pressed={activeMode === mode.id}
            title={mode.hint}
            onclick={() => chooseMode(mode.id)}
          >
            {mode.label}
          </button>
        {/each}
      </div>
    </div>

    <div class="player-progress">
      <input
        class="player-seek"
        type="range"
        min="0"
        max="1000"
        step="1"
        value={seekValue}
        disabled={duration <= 0}
        aria-label="播放进度"
        title="播放进度（焦点不在输入框时，← / → 快退 / 快进 5 秒）"
        style={`--played: ${playedPct}%`}
        oninput={onSeekInput}
        onchange={onSeekCommit}
      />
      <span class="player-time">{fmtClock(shownCurrent)} / {fmtClock(duration)}</span>
    </div>

    <div class="player-tunes">
      <label class="tune-item" title="按谱试听的音色（钢琴 / 口琴为本地采样，合成器为内置振荡器）">
        <span class="tune-label">音色</span>
        <select class="tune-select" value={tone} onchange={onToneChange} disabled={loading}>
          <option value="piano">钢琴</option>
          <option value="harp">口琴</option>
          <option value="synth">合成器</option>
        </select>
      </label>
      <label class="tune-item tune-slider" title="播放速度 0.5–2.0×，不改变音高">
        <span class="tune-label">速度</span>
        <input
          type="range"
          min="0.5"
          max="2"
          step="0.05"
          value={speed}
          oninput={onSpeedInput}
          onchange={onSpeedCommit}
        />
        <span class="tune-val">{speed.toFixed(2)}×</span>
      </label>
      <label class="tune-item tune-slider" title="播放音量 0–200%；原曲/混音最多 100%">
        <span class="tune-label">音量</span>
        <input
          type="range"
          min="0"
          max="2"
          step="0.05"
          value={volume}
          oninput={onVolumeInput}
          onchange={onVolumeCommit}
        />
        <span class="tune-val">{Math.round(volume * 100)}%</span>
      </label>

      {#if voiceTracks.length >= 2}
        <details class="player-voices" bind:open={voiceMenuOpen}>
          <summary
            class="voice-trigger"
            title="分声部混音：每个声部的静音 / 独奏 / 音量，只作用于按谱试听，播放中即时生效"
          >
            <span>声部</span>
            <span class="voice-trigger-badge">{voiceTracks.length}</span>
          </summary>
          <div class="voice-panel" role="group" aria-label="分声部混音">
            <div class="voice-panel-head">
              <span class="voice-panel-title">分声部混音</span>
              <button
                class="voice-reset"
                type="button"
                disabled={!voiceDirty}
                title="恢复所有声部为未静音、未独奏、音量 100"
                onclick={resetVoices}
              >
                重置
              </button>
            </div>
            {#each voiceTracks as item (item.track)}
              {@const v = voiceMix[item.track] ?? DEFAULT_VOICE}
              <div class="voice-row" class:off={!isVoiceAudible(v, voiceAnySolo)}>
                <span class="voice-name">声部 {item.track + 1}</span>
                <span class="voice-count">{item.count} 音</span>
                <button
                  class="voice-toggle"
                  class:on={v.muted}
                  data-role="mute"
                  type="button"
                  aria-pressed={v.muted}
                  aria-label={`静音声部 ${item.track + 1}`}
                  title={`静音声部 ${item.track + 1}`}
                  onclick={() => updateVoice(item.track, { muted: !v.muted })}
                >
                  M
                </button>
                <button
                  class="voice-toggle"
                  class:on={v.solo}
                  data-role="solo"
                  type="button"
                  aria-pressed={v.solo}
                  aria-label={`独奏声部 ${item.track + 1}`}
                  title={`独奏声部 ${item.track + 1}`}
                  onclick={() => updateVoice(item.track, { solo: !v.solo })}
                >
                  S
                </button>
                <input
                  class="voice-range"
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  value={v.volume}
                  aria-label={`声部 ${item.track + 1} 音量`}
                  title={`声部 ${item.track + 1} 音量`}
                  oninput={(event) => onVoiceVolumeInput(item.track, event)}
                />
                <span class="voice-val">{v.volume}</span>
              </div>
            {/each}
            <p class="voice-panel-note">
              只作用于按谱试听。M 静音、S 独奏；任一轨独奏时只播放独奏轨，播放中即时生效。
            </p>
          </div>
        </details>
      {/if}
    </div>
  </div>

  <div class="player-practice" role="group" aria-label="练习循环">
    <span class="practice-label">练习循环</span>
    <div class="loop-group" role="group" aria-label="A-B 循环">
      <button
        class="loop-btn"
        class:active={loopA != null}
        type="button"
        aria-label={loopA != null ? `重新设置循环起点 A，当前 ${fmtClock(loopA)}` : '设置循环起点 A'}
        title={loopA != null ? '把当前播放位置更新为循环起点 A' : '把当前播放位置设为循环起点 A'}
        disabled={duration <= 0 || loading}
        onclick={setLoopA}
      >
        A
      </button>
      <button
        class="loop-btn"
        class:active={loopB != null}
        type="button"
        aria-label={loopB != null ? `重新设置循环终点 B，当前 ${fmtClock(loopB)}` : '设置循环终点 B'}
        title={loopA == null ? '先设置循环起点 A' : '把当前播放位置设为循环终点 B（会把 B 处音符播完），并开始循环'}
        disabled={loopA == null || duration <= 0 || loading}
        onclick={() => void setLoopB()}
      >
        B
      </button>
      <button
        class="loop-btn loop-toggle"
        class:active={loopActive}
        type="button"
        aria-pressed={loopActive}
        title={loopActive ? '暂停循环（保留 A、B 点）' : '从 A 播放到 B（播完 B 处音符）后回到 A 循环'}
        disabled={!hasLoopRange}
        onclick={toggleLoop}
      >
        ↻ 循环
      </button>
      <button
        class="loop-btn"
        type="button"
        title="把当前播放位置所在的乐谱行设为循环区间，并从行首开始"
        disabled={!hasScore || duration <= 0 || loading}
        onclick={() => void loopCurrentLine()}
      >
        本行
      </button>
      <button
        class="loop-btn loop-clear"
        type="button"
        title="清除 A、B 循环点"
        disabled={loopA == null && loopB == null}
        onclick={clearLoop}
      >
        清除
      </button>
    </div>
    <span class="loop-readout" aria-live="polite">{loopReadout}</span>
  </div>

  {#if error || status}
    <div class="player-msg" class:is-error={Boolean(error)} role="status" aria-live="polite">
      {error || status}
    </div>
  {/if}

  <audio
    bind:this={audioEl}
    class="player-audio"
    preload="metadata"
    onloadedmetadata={onAudioLoaded}
    onended={onAudioEnded}
    onerror={onAudioError}
  ></audio>
</div>
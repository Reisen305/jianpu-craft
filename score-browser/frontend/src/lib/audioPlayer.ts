import type { CompileNote } from './api';

export type Tone = 'piano' | 'harp' | 'synth';

export interface SampleEntry {
  buf: AudioBuffer;
  rate: number;
}

export interface ScoreLoopRange {
  start: number;
  end: number;
}

export interface VoiceMixSetting {
  muted: boolean;
  solo: boolean;
  /** 0–100，线性映射到该声部增益 */
  volume: number;
}

export type VoiceMixSnapshot = Record<number, VoiceMixSetting>;

export function isVoiceAudible(setting: VoiceMixSetting | undefined, anySolo: boolean): boolean {
  if (!setting) return true;
  return !setting.muted && (!anySolo || setting.solo);
}

export function voiceGain(setting: VoiceMixSetting | undefined, anySolo: boolean): number {
  if (!setting) return 1;
  return isVoiceAudible(setting, anySolo) ? clamp(setting.volume / 100, 0, 1) : 0;
}

export interface ScorePlaybackOptions {
  notes: CompileNote[];
  from: number;
  duration: number;
  sampleOf: Map<number, SampleEntry> | null;
  speed: number;
  volume: number;
  voices?: VoiceMixSnapshot | null;
  loop?: ScoreLoopRange | null;
  onEnded?: () => void;
}

export interface ScorePlaybackHandle {
  stop(): void;
  currentTime(): number;
  setVolume(volume: number): void;
  setVoices(voices: VoiceMixSnapshot): void;
}

const TONE_DIRS: Record<Exclude<Tone, 'synth'>, string> = {
  piano: 'acoustic_grand_piano-mp3',
  harp: 'harmonica-mp3',
};

const PC_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const SYNTH_BUS_GAIN = 0.85;
const AUDITION_MAKEUP = 3.6;

const sampleCache = new Map<string, SampleEntry>();
const samplePending = new Map<string, Promise<SampleEntry | null>>();
const sampleFailed = new Set<string>();

let audioCtx: AudioContext | null = null;
let reverbIR: AudioBuffer | null = null;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function getAudioContext(): AudioContext {
  if (!audioCtx) {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw new Error('当前浏览器不支持 WebAudio，无法按谱试听');
    audioCtx = new Ctor();
  }
  return audioCtx;
}

function noteName(midi: number): string {
  const m = Math.max(0, Math.round(midi));
  return `${PC_FLAT[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}

function loadSample(tone: Exclude<Tone, 'synth'>, midi: number): Promise<SampleEntry | null> {
  const key = `${tone}:${midi}`;
  const cached = sampleCache.get(key);
  if (cached) return Promise.resolve(cached);
  if (sampleFailed.has(key)) return Promise.resolve(null);
  const pending = samplePending.get(key);
  if (pending) return pending;

  const job = (async (): Promise<SampleEntry | null> => {
    const ac = getAudioContext();
    let got: AudioBuffer | null = null;
    let gotMidi = -1;
    for (let off = 0; off <= 12 && !got; off += 1) {
      const candidates = off ? [midi - off, midi + off] : [midi];
      for (const cand of candidates) {
        if (cand < 0) continue;
        try {
          const res = await fetch(`/sf/${TONE_DIRS[tone]}/${noteName(cand)}.mp3`);
          if (!res.ok) continue;
          const buf = await ac.decodeAudioData(await res.arrayBuffer());
          if (buf) {
            got = buf;
            gotMidi = cand;
            break;
          }
        } catch {
          // 换邻近音高继续试，全部失败时交回调用方走合成器
        }
      }
    }
    if (!got) {
      sampleFailed.add(key);
      return null;
    }
    const entry: SampleEntry = { buf: got, rate: Math.pow(2, (midi - gotMidi) / 12) };
    sampleCache.set(key, entry);
    return entry;
  })();

  const tracked = job.finally(() => {
    samplePending.delete(key);
  });
  samplePending.set(key, tracked);
  return tracked;
}

/** 先按需加载本曲用到的全部音高采样；一个都没拿到返回 null，播放时退回振荡器。 */
export async function prepareSamples(
  tone: Tone,
  notes: CompileNote[],
): Promise<Map<number, SampleEntry> | null> {
  if (tone === 'synth') return null;
  const midis = [...new Set(notes.map((n) => Math.round(n.midi)))];
  const got = await Promise.all(midis.map((midi) => loadSample(tone, midi)));
  const sampleOf = new Map<number, SampleEntry>();
  midis.forEach((midi, index) => {
    const entry = got[index];
    if (entry) sampleOf.set(midi, entry);
  });
  return sampleOf.size > 0 ? sampleOf : null;
}

function makeReverbIR(ac: AudioContext, seconds = 1.6, decay = 2.8): AudioBuffer {
  const rate = ac.sampleRate;
  const len = Math.max(1, Math.floor(rate * seconds));
  const ir = ac.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch += 1) {
    const data = ir.getChannelData(ch);
    for (let i = 0; i < len; i += 1) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
  }
  return ir;
}

/** 把编译好的音符排进 WebAudio；返回一个可停、可读当前歌曲时间、可改总音量的句柄。 */
export async function startScorePlayback(opts: ScorePlaybackOptions): Promise<ScorePlaybackHandle> {
  const ac = getAudioContext();
  if (ac.state === 'suspended') {
    try {
      await ac.resume();
    } catch {
      // 某些浏览器需用户手势后才能恢复；下面照常排程，恢复后再出声
    }
  }

  const speed = clamp(opts.speed, 0.25, 2);
  const duration = Math.max(0, opts.duration);
  const from = clamp(opts.from, 0, duration);

  const bus = ac.createGain();
  bus.gain.value = SYNTH_BUS_GAIN * clamp(opts.volume, 0, 2);
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = -12;
  comp.knee.value = 30;
  comp.ratio.value = 4;
  if (!reverbIR) reverbIR = makeReverbIR(ac);
  const conv = ac.createConvolver();
  conv.buffer = reverbIR;
  const wet = ac.createGain();
  wet.gain.value = 0.16;
  const out = ac.createGain();
  out.gain.value = AUDITION_MAKEUP;

  bus.connect(comp);
  bus.connect(conv);
  conv.connect(wet);
  wet.connect(comp);
  comp.connect(out);
  out.connect(ac.destination);

  // 多声部混音：每个 track 经各自的 GainNode 汇入总 bus；单声部谱默认增益 1，与原音量一致。
  let voiceMix: VoiceMixSnapshot = opts.voices ?? {};
  let anyVoiceSolo = Object.values(voiceMix).some((v) => Boolean(v?.solo));
  const voiceNodes = new Map<number, GainNode>();
  const voiceBus = (track: number): GainNode => {
    let node = voiceNodes.get(track);
    if (!node) {
      node = ac.createGain();
      node.gain.value = voiceGain(voiceMix[track], anyVoiceSolo);
      node.connect(bus);
      voiceNodes.set(track, node);
    }
    return node;
  };
  const noteTrack = (note: CompileNote): number => {
    const raw = Number(note.track);
    return Number.isInteger(raw) && raw >= 0 ? raw : 0;
  };

  const loopStart = opts.loop ? clamp(opts.loop.start, 0, duration) : NaN;
  const loopEnd = opts.loop ? clamp(opts.loop.end, 0, duration) : NaN;
  const looping =
    opts.loop != null &&
    Number.isFinite(loopStart) &&
    Number.isFinite(loopEnd) &&
    loopEnd > loopStart + 0.05;
  const loopLen = looping ? loopEnd - loopStart : 0;

  const nodes = new Set<AudioScheduledSourceNode>();
  let scheduleAt = 0;
  let phaseStart = from;
  let firstStartAt = 0;
  let loopTimer: ReturnType<typeof setInterval> | null = null;
  let nextPass = 0;

  const trackNode = (node: AudioScheduledSourceNode) => {
    nodes.add(node);
    node.addEventListener('ended', () => nodes.delete(node), { once: true });
  };

  function scheduleWindow(
    windowStart: number,
    windowEnd: number,
    anchorAt: number,
    anchorTime: number,
  ): void {
    for (const n of opts.notes) {
      const t = Number(n.t);
      const noteDur = Number(n.dur);
      const midi = Number(n.midi);
      if (!Number.isFinite(t) || !Number.isFinite(noteDur) || !Number.isFinite(midi) || noteDur <= 0) {
        continue;
      }
      const segStart = Math.max(t, windowStart);
      const segEnd = Math.min(t + noteDur, windowEnd);
      if (segEnd <= segStart + 0.001) continue;
      const dur = segEnd - segStart;
      const at = anchorAt + (segStart - anchorTime) / speed;
      if (at < ac.currentTime - 0.08) continue;
      const durW = dur / speed;
      const vel = Math.min(1, Math.max(0.05, (n.velocity ?? 96) / 127));
      const smp = opts.sampleOf?.get(midi);
      const outNode = voiceBus(noteTrack(n));

      if (smp) {
        const src = ac.createBufferSource();
        src.buffer = smp.buf;
        src.playbackRate.value = smp.rate;
        const gain = ac.createGain();
        const level = Math.pow(vel, 1.3);
        const rel = 0.16;
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(level, at + 0.005);
        gain.gain.setValueAtTime(level, at + Math.max(0.005, durW - rel));
        gain.gain.linearRampToValueAtTime(0.0001, at + durW);
        const lp = ac.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 900 + vel * vel * 8500;
        src.connect(gain);
        gain.connect(lp);
        lp.connect(outNode);
        src.start(at, 0, durW + 0.05);
        src.stop(at + durW + 0.06);
        trackNode(src);
      } else {
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = 'triangle';
        osc.frequency.value = 440 * Math.pow(2, (midi - 69) / 12);
        const level = Math.pow(vel, 1.2) * 0.18;
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(level, at + 0.012);
        gain.gain.setValueAtTime(level, at + Math.max(0.012, durW - 0.05));
        gain.gain.linearRampToValueAtTime(0.0001, at + durW);
        osc.connect(gain);
        gain.connect(outNode);
        osc.start(at);
        osc.stop(at + durW + 0.05);
        trackNode(osc);
      }
    }
  }

  if (looping) {
    phaseStart = clamp(from, loopStart, loopEnd);
    if (from < loopStart || from >= loopEnd - 0.01) phaseStart = loopStart;
    scheduleAt = ac.currentTime + 0.15 - (phaseStart - loopStart) / speed;
    firstStartAt = scheduleAt + (phaseStart - loopStart) / speed;

    const schedulePass = (pass: number) => {
      const passStartAt = scheduleAt + pass * (loopLen / speed);
      const rangeStart = pass === 0 ? phaseStart : loopStart;
      scheduleWindow(rangeStart, loopEnd, passStartAt, loopStart);
    };
    const scheduleAhead = () => {
      const horizon = ac.currentTime + 2;
      while (nextPass === 0 || scheduleAt + nextPass * (loopLen / speed) < horizon) {
        schedulePass(nextPass);
        nextPass += 1;
        if (nextPass > 2000) break;
      }
    };
    scheduleAhead();
    loopTimer = setInterval(scheduleAhead, 120);
  } else {
    scheduleAt = ac.currentTime + 0.15 - from / speed;
    scheduleWindow(from, Number.POSITIVE_INFINITY, scheduleAt, 0);
  }

  let stopped = false;
  let ended = false;
  let endTimer: ReturnType<typeof setTimeout> | null = null;

  const disconnectLater = () => {
    setTimeout(() => {
      try {
        for (const node of voiceNodes.values()) node.disconnect();
        voiceNodes.clear();
        bus.disconnect();
        comp.disconnect();
        conv.disconnect();
        wet.disconnect();
        out.disconnect();
      } catch {
        // 节点可能已被浏览器回收
      }
    }, 120);
  };

  const stopNodes = () => {
    for (const node of nodes) {
      try {
        node.stop();
      } catch {
        // 已经停止的节点忽略
      }
    }
    nodes.clear();
    if (loopTimer) {
      clearInterval(loopTimer);
      loopTimer = null;
    }
  };

  const silentStop = () => {
    if (stopped) return;
    stopped = true;
    if (endTimer) {
      clearTimeout(endTimer);
      endTimer = null;
    }
    stopNodes();
    disconnectLater();
  };

  const finish = () => {
    if (stopped) return;
    stopped = true;
    ended = true;
    endTimer = null;
    stopNodes();
    disconnectLater();
    opts.onEnded?.();
  };

  if (!looping && duration > from) {
    const remainMs = Math.max(0, ((duration - from) / speed) * 1000 + 220);
    endTimer = setTimeout(finish, remainMs);
  }

  return {
    stop() {
      silentStop();
    },
    currentTime() {
      if (ended) return duration;
      if (looping) {
        if (ac.currentTime <= firstStartAt) return phaseStart;
        const elapsed = (ac.currentTime - scheduleAt) * speed;
        const phase = ((elapsed % loopLen) + loopLen) % loopLen;
        return clamp(loopStart + phase, loopStart, loopEnd);
      }
      return clamp((ac.currentTime - scheduleAt) * speed, from, duration);
    },
    setVolume(volume: number) {
      if (stopped) return;
      bus.gain.value = SYNTH_BUS_GAIN * clamp(volume, 0, 2);
    },
    setVoices(voices: VoiceMixSnapshot) {
      if (stopped) return;
      voiceMix = voices;
      anyVoiceSolo = Object.values(voices).some((v) => Boolean(v?.solo));
      for (const [track, node] of voiceNodes) {
        node.gain.value = voiceGain(voices[track], anyVoiceSolo);
      }
    },
  };
}
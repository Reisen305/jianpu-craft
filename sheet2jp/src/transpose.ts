/**
 * 整曲转调：直接改内部的 `AbcScore`（音高 + 分段调号 + 和弦标注）。
 * 固定调简谱 / 首调简谱 / 五线谱都由同一份 AbcScore 派生，
 * 所以这里转一次，所有产物跟着变。
 *
 * 中途转调按**同一音程**搬移：原曲 C→G 的转调，在 +2 半音的谱里变成 D→A。
 * 音名用新调的调号重新拼写（spellPitch），不是给每个音硬加升降号。
 */
import { keyForPitchClass, spellPitch, type AbcScore, type KeyInfo } from "./abc.ts"

const SEMITONE: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

function accText(acc: number): string {
  return acc > 0 ? "#".repeat(acc) : acc < 0 ? "b".repeat(-acc) : ""
}

export function keyPitchClass(key: KeyInfo): number {
  return ((SEMITONE[key.tonic] + key.tonicAcc) % 12 + 12) % 12
}

/** 两调之间的半音距离，取绝对值最小（±6 以内）：免得转调后整首谱抬高/压低一个八度 */
export function keyDelta(from: KeyInfo, to: KeyInfo): number {
  const d = (keyPitchClass(to) - keyPitchClass(from) + 12) % 12
  return d > 6 ? d - 12 : d
}

export function sameKey(a: KeyInfo, b: KeyInfo): boolean {
  return a.tonic === b.tonic && a.tonicAcc === b.tonicAcc && a.minor === b.minor
}

/** 按半音数移调，调式（大调 / 小调）保持不变 */
export function transposeKey(key: KeyInfo, semitones: number): KeyInfo {
  return keyForPitchClass(keyPitchClass(key) + semitones, key.minor)
}

/** ABC 写法：C / Bb / F#m */
export function keyName(key: KeyInfo): string {
  return `${key.tonic}${accText(key.tonicAcc)}${key.minor ? "m" : ""}`
}

/** 目录名 / 日志用：Bb大调、A小调 */
export function keyLabelCn(key: KeyInfo): string {
  return `${key.tonic}${accText(key.tonicAcc)}${key.minor ? "小调" : "大调"}`
}

/**
 * 和弦标注移调：只动音名 token（根音与斜杠低音），性质后缀（m7/sus4/dim…）原样保留。
 * 新音名的拼写按目标调的调号取，和谱面音符的拼写习惯一致。
 */
export function transposeChordSymbol(symbol: string, semitones: number, key: KeyInfo): string {
  return symbol.replace(/([A-G])([#b]{1,2})?/g, (_raw, letter: string, accs?: string) => {
    let acc = 0
    if (accs) for (const c of accs) acc += c === "#" ? 1 : -1
    const pc = (SEMITONE[letter] + acc + semitones + 120) % 12
    const spelled = spellPitch(60 + pc, key, letter)
    return spelled.letter + accText(spelled.accidental)
  })
}

export interface TransposeResult {
  score: AbcScore
  /** 实际移的半音数（可能为负） */
  delta: number
  from: KeyInfo
  to: KeyInfo
}

/**
 * 转调一份乐谱副本。
 * `headerKey` 指定全曲主调的写法（让用户写的 Gb 保持 Gb，而不是被归一成 F#）；
 * 中途转调段按同一 delta 平移，并沿用各段自己的调式。
 */
export function transposeScore(score: AbcScore, delta: number, headerKey?: KeyInfo): TransposeResult {
  const from = score.key
  const to = headerKey ?? transposeKey(from, delta)
  const mapKey = (k: KeyInfo | undefined): KeyInfo => {
    const old = k ?? from
    return sameKey(old, from) ? to : transposeKey(old, delta)
  }

  const voices = score.voices.map((voice) => ({
    ...voice,
    bars: voice.bars.map((bar) => ({
      ...bar,
      key: bar.key ? mapKey(bar.key) : undefined,
      events: bar.events.map((ev) => {
        const key = mapKey(ev.key)
        const chords = ev.chords.map((c) => transposeChordSymbol(c, delta, key))
        if (ev.midi === null) return { ...ev, key, chords }
        const midi = ev.midi + delta
        const spelled = spellPitch(midi, key, ev.letter ?? undefined)
        return {
          ...ev,
          midi,
          letter: spelled.letter,
          accidental: spelled.accidental,
          explicitAcc: true,
          octave: spelled.octave,
          key,
          chords,
        }
      }),
    })),
  }))

  return { score: { ...score, key: to, voices }, delta, from, to }
}

/**
 * ABC 谱 + SheetSage2 标注 → jpFun 简谱脚本。
 *
 * 生成策略：
 *   · 音级按调号换算成 1–7，升降号用 `#`/`b` 前缀，八度用 `'`/`,`；
 *   · 时值用 `/`、`.` 后缀表示，整拍用增时线 `-`，零头用「带后缀的增时线」（`1/ -///`＝5/8 一条音）；
 *   · 每小节首音用 `@up(音, @chord("C"))` 挂和弦标记；
 *   · 休止用「0 + 增时线」写（`0 - -` 即整小节休止），与有无和弦无关，保证两种输出一致。
 */
import { frac, add, eq, sub, toNumber, ZERO, type Fraction } from "./fraction.ts"
import { parseKey, type AbcBar, type AbcEvent, type AbcScore, type AbcVoice, type KeyInfo } from "./abc.ts"
import { lyricKey, planLyrics, renderLyricLine, lyricRowFits, LINE_BUDGET, type LyricLine } from "./lyrics.ts"
import { annotation, noteOnlyText } from "./jpfun-sugar.ts"
// 短行回填要用真实版面量行宽：与渲染链同一套 @page 注入，否则量出来的宽度和出图对不上
import { compileJpFun } from "./render.ts"
import { layoutNodes } from "./jpfun-layout.ts"

const LETTERS = ["C", "D", "E", "F", "G", "A", "B"]
const PITCH_OF: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
const SEMITONE = PITCH_OF

/** 段落名英文 → 中文短名（structure.lab 的标签；未知的原样保留） */
const SEC_ZH: Record<string, string> = {
  intro: "前奏", verse: "主歌", "pre-chorus": "预副歌", chorus: "副歌",
  bridge: "桥段", interlude: "间奏", outro: "尾奏", silence: "静音",
}

export interface GenerateOptions {
  /** 选择声部：auto 自动挑主旋律，或直接写声部名；all＝所有有声部一起排 */
  voice?: string
  /** 两个声部都出（人声 + 器乐），等价于 voice: "all" */
  allVoices?: boolean
  title?: string
  subtitle?: string
  barsPerLine?: number | null
  /** 段名上标（默认开） */
  sectionsLabel?: boolean
  /** 段落分界空行，仅当分界恰在谱面行首（默认开） */
  sectionsBlank?: boolean
  chords?: boolean
  sections?: boolean
  keyOverride?: string | null
  bpmOverride?: number | null
  meta?: Record<string, unknown>
  /**
   * 真实下拍时间（秒，来自 downbeat.lab）。
   * 有它就不再用「匀速小节」假设——模型的拍速并不匀速（实测同一首歌前半 0.36s/拍、
   * 后半 0.32s/拍），按 BPM 均分会让和弦越到后面偏得越多（实测第 200 小节偏 3.2 小节）。
   */
  downbeats?: number[]
  /** chord.lab 的时间线，ABC 行内没有和弦时按小节起点回退取用 */
  chordTimeline?: { start: number; symbol: string }[]
  /**
   * 谱面小字标注（和弦／段落／转调／注音）用哪种写法。
   * 缺省 `true`＝本插件注册的短名（`@chord("Am")`），脚本短两成、好读，
   *   本地渲染和网页编辑器的编译服务都注册了这些短名。
   * `false`＝只用内置函数（`@text("Am", size=0.62em)`），粘进 jpFun 在线编辑器也能跑。
   * 两份写法渲染逐字节相同，随时能用 `jpfun-sugar.ts` 的 expandSugar / contractSugar 互转。
   */
  sugar?: boolean
  /**
   * 歌词行（.lrc 解析好的）。给了就往人声声部配 `L:` 槽；
   * 小节必须带真实秒数锚点（从 .lab / events JSON 来的），否则跳过并提示。
   */
  lyrics?: LyricLine[]
  /** 歌词配给哪个声部；默认自动认人声（Vocal / 人声旋律），认不出就用主旋律声部 */
  lyricVoice?: string
  /**
   * 只把配词当「证据」用：算出每句第一个字落在哪个音，供段落标签定位，
   * 往谱上不发 `L:` 行、不记配词统计、不报配词警告。
   * 产品链路默认 `--lyrics none`，谱面上没有唱词，但段落标签仍要跟着唱词的首字走。
   */
  lyricAnchorOnly?: boolean
  /**
   * 补唱名（十二音）：配完词还空着的起音槽按音高写唱名、它自己的延音槽写 `-`，休止留空。
   * 没有 `lyrics` 也给得进去——整首没有唱词时，`L:` 行就整条是唱名。
   */
  solfa?: boolean
}

export interface GenerateResult {
  source: string
  warnings: string[]
  stats: {
    voice: string
    multiVoice: boolean
    notation: Notation
    octaveShift: number
    octaveShiftReason: string
    /** 与前一节音符完全相同的小节（1 基），供人工确认 */
    repeatedBars: number[]
    /** 被 --dedupe-adjacent-bars 删掉的小节（1 基） */
    droppedBars: number[]
    bars: number
    notes: number
    chords: number
    key: string
    meter: string
    bpm: number | null
    paddedBars: number
    /** 本该有和弦、却挂不上（小节没有可用事件）的个数 */
    chordsDropped: number
    skippedChords: string[]
    /** 歌词通道结果；没配歌词时缺省 */
    lyrics?: {
      voice: string
      /** 解析到的歌词行数 */
      lines: number
      /** 字数刚好等于音数的行（一对一） */
      exact: number
      /** 写成延音 `{-}` 的槽数 */
      melisma: number
      /** 字多音少、把几个字挤进一个槽的行数（借得到音时为 0） */
      overflow: number
      /** 挤了两个字以上的槽数 */
      packed: number
      /** 字多音少、往后借了下一行音的行数 */
      borrowed: number
      /** 时间落在没有音符的地方、一个字都没配上的行数 */
      unmatched: number
      /** 字多音少、同一乐句里借不到音，只能留空槽的字数（谱面缺音） */
      missing: number
      /** 谱面总槽数（= 歌词行里的音符事件数） */
      slots: number
      /** `--solfa` 补进去的唱名个数（延音 `-` 不计） */
      solfa?: number
    }
  }
  /**
   * 配词结果（`声部|小节|事件序号` → 唱词）：五线谱那条链靠它把同样的字拼成 ABC 的 `w:` 行。
   * 只在真的往谱上发了 `L:` 时给（`--lyrics none` 的证据模式不给，盘上五线谱保持无词）。
   */
  lyricPlan?: { voice: string; byEvent: Map<string, string> }
  /**
   * 每句歌词第一个字所在的音（`声部|bar.index|事件号`）。数字谱按它按句断行：
   * `--lyrics none` 只借落点排段落标签时也有，不依赖是否真的往谱上写词。
   */
  lyricLineStarts?: Set<string>
}

/** 记谱方式：fixed＝固定调（一律 1=C），movable＝首调（1=调式主音） */
export type Notation = "fixed" | "movable"

/** 计算「1=」对应的音：固定调恒为 C；首调取主音（小调折算成关系大调） */
export function numberingTonic(key: KeyInfo, notation: Notation = "movable"): { letter: string; acc: number } {
  if (notation === "fixed") return { letter: "C", acc: 0 }
  if (!key.minor) return { letter: key.tonic, acc: key.tonicAcc }
  const pc = (PITCH_OF[key.tonic] + key.tonicAcc + 3) % 12
  const preferFlat = key.tonicAcc < 0 || key.signature && Object.values(key.signature).some((v) => v < 0)
  const sharp: Record<number, [string, number]> = {
    0: ["C", 0], 1: ["C", 1], 2: ["D", 0], 3: ["D", 1], 4: ["E", 0], 5: ["F", 0],
    6: ["F", 1], 7: ["G", 0], 8: ["G", 1], 9: ["A", 0], 10: ["A", 1], 11: ["B", 0],
  }
  const flat: Record<number, [string, number]> = {
    0: ["C", 0], 1: ["D", -1], 2: ["D", 0], 3: ["E", -1], 4: ["E", 0], 5: ["F", 0],
    6: ["G", -1], 7: ["G", 0], 8: ["A", -1], 9: ["A", 0], 10: ["B", -1], 11: ["B", 0],
  }
  const [letter, acc] = (preferFlat ? flat : sharp)[pc] ?? ["C", 0]
  return { letter, acc }
}

/** 音符 → 简谱音级、八度偏移与变化音 */
export function degreeOf(
  key: KeyInfo,
  letter: string,
  accidentalRaw: number,
  explicitAcc: boolean,
  octave: number,
  notation: Notation = "movable",
  octaveShift = 0,
): { degree: number; shift: number; alt: number } {
  const numbering = numberingTonic(key, notation)
  const accidental = explicitAcc ? accidentalRaw : (key.signature[letter] ?? 0)
  const dia = LETTERS.indexOf(letter) + 7 * octave
  const tonicDia = LETTERS.indexOf(numbering.letter) + 7 * 4
  const steps = dia - tonicDia
  const degree = ((steps % 7) + 7) % 7 + 1
  // octaveShift：把谱面整体上下移若干八度（模型旋律常见系统性偏高一个八度）
  const shift = Math.floor(steps / 7) + octaveShift
  // 变化音相对「记谱基准」：固定调以 C 大调为基准（调号里的 F# 要写成 #4），
  // 首调以本调调号为基准（调号内的升降不写）
  const reference = notation === "fixed" ? {} : key.signature
  const alt = accidental - (reference[letter] ?? 0)
  return { degree, shift, alt }
}

function accPrefix(alt: number): string {
  if (alt === 0) return ""
  return alt > 0 ? "#".repeat(alt) : "b".repeat(-alt)
}

function octaveMarks(shift: number): string {
  return shift > 0 ? "'".repeat(shift) : ",".repeat(-shift)
}

/** jpFun 的原子时值：a 条减时线（×2^-a）再叠 0/1/2 个附点（×1、×1.5、×1.75）。
 *  只到五条减时线＝三十二分，再细谱面就读不出来了。 */
const ATOMS: { value: Fraction; suffix: string }[] = (() => {
  const out: { value: Fraction; suffix: string }[] = []
  for (let divs = 0; divs <= 5; divs += 1) {
    const slashes = "/".repeat(divs)
    out.push({ value: frac(1, 2 ** divs), suffix: slashes })
    out.push({ value: frac(3, 2 ** (divs + 1)), suffix: `${slashes}.` })
    out.push({ value: frac(7, 2 ** (divs + 2)), suffix: `${slashes}..` })
  }
  return out.sort((a, b) => toNumber(b.value) - toNumber(a.value))
})()

/** a ≤ b（分数都是正值，约分后看分子的符号即可） */
const leq = (a: Fraction, b: Fraction): boolean => sub(b, a).num >= 0

/** 不超过 x 的最大原子；一个都不够小（x 比三十二分还细）时返回 null */
function largestAtom(x: Fraction) {
  return ATOMS.find((a) => leq(a.value, x)) ?? null
}

/**
 * 时值（四分音符单位）→ jpFun 写法。
 * 三段式：音符本体（一个原子，优先带附点）+ 整数拍的增时线 + 零头的「带后缀增时线」。
 * jpFun 的增时线可以加减时线和附点（grammar.md 的 @dash 条目写明了），所以
 * 5/8 这类「两个原子相加」的时值不必拆成两条音，能写成一条延音：`1/ -///`。
 * 以前这张表只有 9 个候选且要求余数必须是整拍，7/8、5/8 直接被判「无法表示」丢音
 * （2026-10-28 实测：03. 第四十四次落日 丢了 4 个音）。
 */
export function durationToToken(
  dur: Fraction,
): { suffix: string; dashes: number; extra: string } | null {
  if (dur.num <= 0) return null
  // 1) 单原子写得下（含双附点）就用它——这也是谱面上最好读的写法
  const exact = ATOMS.find((a) => eq(a.value, dur))
  if (exact) return { suffix: exact.suffix, dashes: 0, extra: "" }

  // 2) 拆成「整拍 + 零头」：整拍用普通增时线，零头从最大原子往下累加
  const whole = Math.floor(toNumber(dur))
  const rest = sub(dur, frac(whole))
  if (rest.num === 0) {
    return whole > 0 ? { suffix: "", dashes: whole - 1, extra: "" } : null
  }
  const first = largestAtom(rest)
  if (!first) return null
  let left = sub(rest, first.value)
  const extra: string[] = []
  while (left.num > 0) {
    const atom = largestAtom(left)
    // 三根以上零头增时线说明这个时值本来就别扭，宁可回落到告警
    if (!atom || extra.length >= 3) return null
    extra.push(`-${atom.suffix}`)
    left = sub(left, atom.value)
  }
  return { suffix: first.suffix, dashes: whole, extra: extra.join(" ") }
}

/** 增时线串：整数拍的 `-` 加上带后缀的零头（`-///`、`-/..`） */
function dashRun(token: { dashes: number; extra: string }): string {
  const parts = Array.from({ length: token.dashes }, () => "-")
  if (token.extra) parts.push(token.extra)
  return parts.length > 0 ? ` ${parts.join(" ")}` : ""
}

/** 声部名中文化，谱面上更好读 */
function prettyVoiceName(name: string): string {
  if (/vocal/i.test(name)) return "人声旋律"
  if (/ins|inst/i.test(name)) return "器乐旋律"
  return name
}

export function chooseVoice(score: AbcScore, wanted: string | undefined): { voice: AbcVoice; label: string } {
  const name = (wanted ?? "auto").trim()
  if (name && name.toLowerCase() !== "auto") {
    const hit = score.voices.find((v) => v.name.toLowerCase() === name.toLowerCase())
    if (hit) return { voice: hit, label: hit.name }
  }
  const vocal = score.voices.find((v) => /vocal/i.test(v.name) && v.noteCount > 0)
  if (vocal) return { voice: vocal, label: `${vocal.name}（自动）` }
  const best = [...score.voices].sort((a, b) => b.noteCount - a.noteCount)[0]
  return { voice: best, label: `${best.name}（自动）` }
}

/**
 * 多声部里「同一小节两个声部都有音符」的比例。
 *
 * 模型只出一条单旋律线，Vocal / Ins 只是给每个音打的标签：两条 lab 的时间几乎不重叠，
 * 排成两行就是「人声段第二行全休止、间奏段第一行全休止」，满篇空白且误导成复调。
 * 实测伪双声部（HAMELN / ひかり）同时有声占比 1.2% / 0.7%，真 stem 双声部 69.7% / 41.6%，
 * 取 5% 做分界足够稳。
 */
const MERGED_VOICE_SHARE_LIMIT = 0.05

function sharedBarShare(voices: AbcVoice[]): number {
  const total = Math.max(...voices.map((v) => v.bars.length), 0)
  if (total === 0) return 0
  let both = 0
  for (let i = 0; i < total; i += 1) {
    let hit = 0
    for (const v of voices) {
      if ((v.bars[i]?.events ?? []).some((e) => e.kind === "note")) hit += 1
    }
    if (hit >= 2) both += 1
  }
  return both / total
}

function barLength(meter: [number, number]): Fraction {
  return frac(meter[0] * 4, meter[1])
}

/** 不足一拍的补齐：用休止音符逐段填满 */
function splitBarPadding(missing: Fraction): string[] {
  const parts: string[] = []
  let left = missing
  const steps: Fraction[] = [frac(4, 1), frac(3, 1), frac(2, 1), frac(3, 2), frac(1, 1), frac(3, 4), frac(1, 2), frac(1, 4)]
  for (const step of steps) {
    while (toNumber(left) >= toNumber(step) - 1e-9) {
      const token = durationToToken(step)
      if (!token) break
      parts.push(restToken(token))
      left = sub(left, step)
    }
  }
  return toNumber(left) <= 1e-9 ? parts : []
}

/** 去掉和弦标记后是否只剩休止符号（连续整小节休止不算重复乐句） */
export function isRestOnly(noteText: string): boolean {
  const tokens = noteText.split(" ").filter(Boolean)
  // 休止头 0/0./0// …，增时线 - 也可带减时线/附点（-/// 即八分音符休止的一部分）
  return tokens.length > 0 && tokens.every((token) => /^(0|-)[./]*$/.test(token))
}

/** 认人声部的名字（配词与八度判定共用一套，免得分头漂移） */
const VOCAL_VOICE_RE = /vocal|人声|主唱/i

/** 旋律音高（MIDI）中位数 */
function medianPitchOf(voices: AbcVoice[]): number | null {
  const pitches: number[] = []
  for (const voice of voices) {
    for (const bar of voice.bars) {
      for (const ev of bar.events) {
        if (ev.kind === "note" && ev.midi !== null) pitches.push(ev.midi)
      }
    }
  }
  if (pitches.length === 0) return null
  pitches.sort((a, b) => a - b)
  return pitches[Math.floor(pitches.length / 2)]
}

/**
 * 谱面整体八度偏移。
 * SheetSage2 的旋律常整体高一个八度（同一段音频里模型报 E6，而频谱最强在 E5）。
 * auto 判据：人声部中位音高 ≥ C5(72) 视为模型偏高，整体下移一个八度。
 * 只看人声：器乐线本来就比人声高（HAMELN 间奏 C#6），两条线合成一个中位数会把整谱错误压低。
 */
function resolveOctaveShift(
  voices: AbcVoice[],
  spec: "auto" | number | undefined,
): { shift: number; reason: string } {
  if (typeof spec === "number") {
    return { shift: Math.round(spec), reason: `手工指定 ${spec > 0 ? "+" : ""}${spec} 个八度` }
  }
  const vocal = voices.find((v) => VOCAL_VOICE_RE.test(v.name))
  const median = medianPitchOf(vocal ? [vocal] : voices)
  if (median === null) return { shift: 0, reason: "没有音符，不偏移" }
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
  const label = `${names[median % 12]}${Math.floor(median / 12) - 1}`
  const who = vocal ? "人声部中位音高" : "旋律中位音高"
  if (median >= 72) {
    return { shift: -1, reason: `${who} ${label} 高于 C5，按模型高八度处理，整体下移一个八度` }
  }
  return { shift: 0, reason: `${who} ${label}，八度正常，不偏移` }
}

function restToken(token: { suffix: string; dashes: number; extra: string }): string {
  return "0" + token.suffix + dashRun(token)
}

/**
 * 单个事件 → jpFun 片段。
 * 延续部分单独返回，因为 `@up(...)` 内只能放一个事件，必须写在调用之外。
 * 注意：音符用增时线 `-` 延续，休止必须用 `0`（`-` 是"延续前音"，接在休止后面语义不对）。
 */
function renderEvent(
  ev: AbcEvent, key: KeyInfo, notation: Notation, octaveShift: number,
): { core: string; cont: string } | null {
  const token = durationToToken(ev.dur)
  if (!token) return null
  if (ev.kind === "rest") {
    // 简谱用 0 + 增时线表示长休止：0 - - 与 @rest() 等价，且能挂和弦
    return { core: `0${token.suffix}`, cont: dashRun(token).trim() }
  }

  // 逐音调性（key.lab 分段）：转调段的音级/拼写按段内调号算，不用全曲主调
  const { degree, shift, alt } = degreeOf(
    ev.key ?? key, ev.letter!, ev.accidental, ev.explicitAcc, ev.octave, notation, octaveShift,
  )
  return {
    core: `${accPrefix(alt)}${degree}${octaveMarks(shift)}${token.suffix}`,
    cont: dashRun(token).trim(),
  }
}

/** 两个调是否同一主音+同模式（等音拼写不同视为不同调，会触发转调标记） */
function sameKey(a: KeyInfo, b: KeyInfo): boolean {
  return a.tonic === b.tonic && a.tonicAcc === b.tonicAcc && a.minor === b.minor
}

/** 把和弦标记里的音名（根音与斜杠低音）按当前调性的拼写习惯重拼写：
 *  D#→Eb、A#→Bb、G#→Ab……只动大写 A–G 开头的音名 token，性质后缀（m7/sus4/dim…）不动。
 *  否则降号调的谱面上音符全是 b3/b7，和弦却写着 D#maj7/A#7，读谱困难。
 *  导出给网页端和弦注入共用（`webchord.ts`）：两边拼写不同，切换预览会把 `Db` 变 `C#`。 */
export function respellChordSymbol(symbol: string, key: KeyInfo): string {
  // 调性的整体升降方向（调号里降号多→偏降号拼写）：等音双方都不在调号内时按它破平手。
  // 翻车样本：Gm（调号只有 Bb/Eb）里的 G#maj7——Ab 与 G# 成本同为 13，按字母序误保 G#；
  // 降号调里应写 Abmaj7（2026-10-24 冰冷的房间实测）。
  let side = 0
  for (const acc of Object.values(key.signature)) side += acc
  const bestSpelling = (pc: number): string => {
    let bestLetter = ""
    let bestAcc = 0
    let bestCost = Infinity
    for (const letter of LETTERS) {
      let acc = (pc - SEMITONE[letter]) % 12
      if (acc > 6) acc -= 12
      if (acc < -6) acc += 12
      // 调号内的拼写最优先，其次少升降，最后按调性方向破平手
      const cost = Math.abs(acc) * 10
        + (acc === (key.signature[letter] ?? 0) ? 0 : 3)
        + (acc !== 0 && side !== 0 && acc * side < 0 ? 1 : 0)
      if (cost < bestCost) { bestCost = cost; bestLetter = letter; bestAcc = acc }
    }
    return bestLetter + (bestAcc > 0 ? "#".repeat(bestAcc) : bestAcc < 0 ? "b".repeat(-bestAcc) : "")
  }
  return symbol.replace(/([A-G])([#b]{1,2})?/g, (raw, L: string, accs?: string) => {
    let acc = 0
    if (accs) for (const c of accs) acc += c === "#" ? 1 : -1
    const pc = (SEMITONE[L] + acc + 120) % 12
    const respelled = bestSpelling(pc)
    return respelled === raw ? raw : respelled
  })
}

/** 和弦标记的写法：短名 `@chord` 或内置 `@text`，见 `annotation()` */
function chordMark(symbol: string, sugar: boolean, key?: KeyInfo): string {
  const label = key ? respellChordSymbol(symbol, key) : symbol
  return annotation("chord", label, sugar)
}

interface VoiceRenderContext {
  key: KeyInfo
  notation: Notation
  octaveShift: number
  /** 连续整小节休止折成 @rest(n)（默认开） */
  collapseRests?: boolean
  /** true＝小字标注用本插件注册的短名；false＝只用内置 @text（可粘进在线编辑器） */
  sugar: boolean
  barQN: Fraction
  useChords: boolean
  /** chord.lab 按小节解析好的和弦（多声部时各声部共享，先挂先得） */
  chordsByBar: Map<number, string>
  /** 已经被某个声部挂上和弦的小节 */
  claimedBars: Set<number>
  /** 谱头 H.signature 声明的拍号 */
  headerMeter: [number, number]
  /** 谱头 H.signature 声明的调（首调 1= / 固定调 1=C）；转调检测的起点 */
  headerKey: KeyInfo
  /** 段落起点（小节号 + 段名 + 锚点秒，structure.lab）：段落排版用 */
  sectionsByBar?: { bar: number; label: string; t?: number }[]
  /** 段名上标（默认开） */
  sectionsLabel?: boolean
  /** 段落分界空行——只在「分界恰好落在谱面行首」时空（默认开） */
  sectionsBlank?: boolean
  /** 可折叠成 @rest(n) 的空小节：起始小节号 → 小节数（多声部共用） */
  restGroups: Map<number, number>
  /** 连音标签计数器：多声部共用，标签在整份脚本里必须唯一 */
  tieSeq: { value: number }
  /**
   * 歌词槽表（`声部|小节|事件序号` → 词）。给了就按谱面实际发槽的顺序收集 `L:` 词，
   * 表里没有的音（休止、补齐用的假休止）发空槽——空槽也占位，不然后面的词会整体错位。
   */
  lyrics?: Map<string, string>
  /**
   * 与 `lyrics` 同键：这个音上方的小字（日文汉字注音）。谱面写假名、汉字挂在上面，
   * 用 `@down({音符}, @text("漢", size=0.55em))` 包住那个音——@down 折进上一个可见事件，
   * 一个谱面音符仍只有一个歌词槽，不会多占。
   */
  ruby?: Map<string, string>
  /**
   * 每句唱词第一个字所在的那个音（同 `lyrics` 的键）。段落标签优先挂在它上面：
   * 弱起的前半拍常还带着上一句的尾字，只按旋律回扩就会把标签挂到那个尾字上。
   */
  lineStartKeys?: Set<string>
}

/** 把一个声部渲染成「每小节一串 token」 */
function renderVoiceBars(
  voice: AbcVoice,
  ctx: VoiceRenderContext,
  warnings: string[],
  skippedChords: string[],
  counters: { notes: number; chords: number; padded: number; ties: number; meterChanges: number; restGroups: number },
): { chunks: string[]; chunkBars: number[]; chunkSlots: string[][] } {
  const chunks: string[] = []
  /** 每个 chunk 对应的原始小节号（段落分界与谱面行对齐用） */
  const chunkBars: number[] = []
  /**
   * 每个 chunk 里「真的发到谱面上的音符」的歌词槽，与小节内事件一一对应。
   * `@rest(n)` 折叠、指令行、增时线都不占槽，所以只能在这里就地收集，
   * 不能事后按模型事件数推算（jpFun 按谱面节点顺序发槽）。
   */
  const chunkSlots: string[][] = []
  /** 本小节收集到的槽（每个音符/休止 token 一个） */
  let barSlots: string[] = []
  const slotOf = (barIndex: number, evIndex: number): string =>
    ctx.lyrics?.get(lyricKey(voice.name, barIndex, evIndex)) ?? ""
  /** 上一小节末尾留下、等着接连音弧的标签 */
  let pendingTie: { label: string; midi: number | null; bar: number } | null = null
  /** 已经向谱面声明过的拍号：头部 H.signature 已经声明过 score.meter */
  let shownMeter: [number, number] | null = ctx.headerMeter
  /** 已经向谱面声明过的调：头部 H.signature 声明的是 score.key */
  let shownKey: KeyInfo | null = ctx.headerKey ?? null
  /** 段落起点：小节号 → 段名 + 锚点秒（锚点已回扩到弱起第一个音） */
  const sectionMap = new Map<number, { label: string; t?: number }>()
  for (const s of ctx.sectionsByBar ?? []) {
    if (!sectionMap.has(s.bar)) sectionMap.set(s.bar, { label: s.label, t: s.t })
  }

  /** 从锚点算出的那个音往前推到第一个「本句第一个字」所在的音。
   *  弱起的前半拍常常还带着上一句的尾字，光靠旋律回扩会把标签挂到那个尾字上；
   *  没配词（纯旋律谱）时表是空的，原地不动。 */
  const advanceToLineStart = (bar: AbcBar, from: number): number => {
    const starts = ctx.lineStartKeys
    if (!starts || starts.size === 0) return from
    for (let i = from; i < bar.events.length; i += 1) {
      if (bar.events[i].kind === "note" && starts.has(lyricKey(voice.name, bar.index, i))) return i
    }
    return from
  }

  /** 段落锚点秒 → 本小节里该挂标签的事件序号：第一个起点不早于锚点的音符，
   *  再按配词推到本段第一句唱词的第一个字。
   *  锚点回扩到弱起后通常落在小节中间，按小节头挂就比唱词晚一个字；
   *  本小节没有音在锚点之后响（或没有秒数锚点）就退回 -1，由调用方用小节第一个音。 */
  const sectionMarkIndexOf = (bar: AbcBar, t: number): number => {
    const [n, d] = bar.meter ?? ctx.headerMeter
    if (typeof bar.startSec !== "number" || typeof bar.endSec !== "number" || n <= 0 || d <= 0) return -1
    const secPerQN = (bar.endSec - bar.startSec) / ((n * 4) / d)
    if (!(secPerQN > 0)) return -1
    const tol = Math.min(0.05, secPerQN * 0.3)
    let qn = 0
    for (let i = 0; i < bar.events.length; i += 1) {
      const ev = bar.events[i]
      if (ev.kind === "note" && bar.startSec + qn * secPerQN >= t - tol) return advanceToLineStart(bar, i)
      qn += toNumber(ev.dur)
    }
    return -1
  }

  /** 段标锚点是否落在这个音的时值之内（另加 50ms 的锚点误差）。
   *  structure.lab 的段边界是模型给的秒数，精度就在几十毫秒：锚点落在和弦宿主那个音里时，
   *  这一段其实就是从这个小节的首音起，段标该并到和弦那一行；落到后面的音上才真在小节中间。
   *  不做这道吸附，段标会挂到下一个音上，两行小字上下堆，行距被顶开（永久修法的由来）。 */
  const anchorWithinNote = (bar: AbcBar, index: number, t: number): boolean => {
    const [n, d] = bar.meter ?? ctx.headerMeter
    if (typeof bar.startSec !== "number" || typeof bar.endSec !== "number" || n <= 0 || d <= 0) return false
    const secPerQN = (bar.endSec - bar.startSec) / ((n * 4) / d)
    if (!(secPerQN > 0)) return false
    const tol = Math.min(0.05, secPerQN * 0.3)
    let qn = 0
    for (let i = 0; i <= index && i < bar.events.length; i += 1) {
      const ev = bar.events[i]
      if (i === index) return t <= bar.startSec + (qn + toNumber(ev.dur)) * secPerQN + tol
      qn += toNumber(ev.dur)
    }
    return false
  }

  /** 转调处的小节（首调与固定调都检测）：
   *  首调返回 @key(X4, size=0px)（不渲染，jpFun 播放按它换 1= 基准）+ 可见「1=X」上标；
   *  固定调 1=C 恒定、不写 @key，只挂「转X调」提示上标（沿用谱头「原调」的词汇） */
  const keyChangeAt = (barKey: KeyInfo, barIndex: number): { directive: string | null; mark: string } | null => {
    if (shownKey !== null && !sameKey(barKey, shownKey)) {
      const nt = numberingTonic(barKey, "movable")
      const one = `${nt.letter}${nt.acc === 1 ? "#" : nt.acc === -1 ? "b" : ""}`
      const prevNt = numberingTonic(shownKey, "movable")
      const prev = `${prevNt.letter}${prevNt.acc === 1 ? "#" : prevNt.acc === -1 ? "b" : ""}`
      // 关系大小调（B大调 ↔ G#小调）同调号、同 1= 基准：调号和编号都没动，
      // 挂「转B调」是空提示（0.5.0 调性头会切出这种短段），不声明也不报警告。
      // 按音高比而不是拼写：C# 大调 ↔ Bbm 小调是一对关系调，key.lab 分段常把它们写成
      // C#:major / A#:minor，归一后成了 C# / Db 两个名字，字符串比较会凭空多一个「转Db调」。
      const pcOf = (t: { letter: string; acc: number }): number =>
        ((PITCH_OF[t.letter] + t.acc) % 12 + 12) % 12
      if (pcOf(nt) === pcOf(prevNt)) return null
      shownKey = barKey
      if (ctx.notation === "movable") {
        warnings.push(
          `${voice.name}：第 ${barIndex + 1} 小节转调（1=${prev} → 1=${one}），已分段标注`,
        )
        return { directive: `@key(${one}4, size=0px)`, mark: `1=${one}` }
      }
      warnings.push(
        `${voice.name}：第 ${barIndex + 1} 小节转调（${prev} → ${one}），固定调已挂「转${one}调」提示`,
      )
      return { directive: null, mark: `转${one}调` }
    }
    return null
  }

  /** 折叠空小节时，被跳过的小节数 */
  let skipBars = 0
  for (const bar of voice.bars) {
    if (skipBars > 0) { skipBars -= 1; continue }
    const restRun = ctx.restGroups.get(bar.index)
    if (restRun !== undefined) {
      if (pendingTie !== null) {
        warnings.push(`连音弧未接上（第 ${pendingTie.bar + 1} 小节之后是整段休止），已丢弃`)
        pendingTie = null
      }
      // 连续整小节休止：用 jpFun 的 @rest(n) 折成一条，长前奏/间奏不再占好几页
      // （注意补上小节线：否则 @rest 会和下一小节的音符并进同一个小节，拍数爆炸）
      const chord = ctx.useChords && !ctx.claimedBars.has(bar.index)
        ? ctx.chordsByBar.get(bar.index) ?? null
        : null
      const kc = keyChangeAt(bar.key ?? ctx.key, bar.index)
      const marks = [
        chord ? chordMark(chord, ctx.sugar, bar.key ?? ctx.key) : null,
        kc ? annotation("mod", kc.mark, ctx.sugar) : null,
      ].filter((x): x is string => x !== null)
      // 2026-12-04：休止折叠小节也要发 `@meter`（否则拍号变化落在空小节/折叠休止上会丢 → W_METER_MISMATCH）
      const foldMeter = bar.meter ?? null
      let meterPrefix = ""
      if (foldMeter && shownMeter !== null
        && (foldMeter[0] !== shownMeter[0] || foldMeter[1] !== shownMeter[1])) {
        meterPrefix = `@meter(${foldMeter[0]}, ${foldMeter[1]}) `
        shownMeter = foldMeter
        counters.meterChanges += 1
      }
      chunks.push((kc?.directive ? kc.directive + "\n" : "")
        + meterPrefix
        + (marks.length
          ? `@up({@rest(${restRun})}, ${marks.join(", ")}) |`
          : `@rest(${restRun}) |`))
      chunkBars.push(bar.index)
      chunkSlots.push([]) // @rest(n) 不占歌词槽
      if (chord) { ctx.claimedBars.add(bar.index); counters.chords += 1 }
      counters.restGroups += 1
      skipBars = restRun - 1
      continue
    }
    const tokens: string[] = []
    const barMeter = bar.meter ?? null
    const barKey = bar.key ?? ctx.key
    if (barMeter && shownMeter !== null
        && (barMeter[0] !== shownMeter[0] || barMeter[1] !== shownMeter[1])) {
      // 中途变拍号：jpFun 的 @meter 就是干这个的，不声明会被判超拍
      tokens.push(`@meter(${barMeter[0]}, ${barMeter[1]})`)
      shownMeter = barMeter
      counters.meterChanges += 1
    }
    // 中途转调（首调）：@key 独立成行（size=0 不渲染、播放换 1= 基准）；
    // 可见「1=X / 转X调」上标挂在**本小节第一个响的音**上——弱起回扩把边界挪进小节内部后，
    // 再硬挂小节头就正好晚一个音（灰烬实测：提示打在「光」，而「无法找到」已经在 C# 里）。
    // 只认「第一个音符」：休止事件的 key 是向后那个音的调（buildBarEvents 往前继承），
    // 拿它当触发点会挂到休止上；而小节中间才换调（前半个小节还是旧调的音）时，
    // 把 @key 提前一行会让旧调的数字被按新调播（DDBY 实测 21 个音被搬走），所以那种小节不提前。
    const firstNoteIndex = bar.events.findIndex((e) => e.kind === "note")
    const firstNote = firstNoteIndex >= 0 ? bar.events[firstNoteIndex] : null
    // 整小节同一个调才把 @key 提前到第一个音；一小节里混两个调时（前半旧后半新）提前一行，
    // 前半那些旧调数字就会被按新调播（横顔 8 个音、Halbmond 5 个音被搬走）。
    const uniform = firstNote?.key !== undefined &&
      bar.events.every((e) => e.kind !== "note" || (e.key !== undefined && sameKey(e.key, firstNote.key!)))
    const keyEvIndex = uniform && shownKey !== null && !sameKey(firstNote!.key!, shownKey) ? firstNoteIndex : -1
    const kc = keyEvIndex >= 0 ? keyChangeAt(firstNote!.key!, bar.index) : keyChangeAt(barKey, bar.index)
    const keyMarkAt = keyEvIndex
    let keyMarkText = kc ? kc.mark : null
    let sectionMarkText: string | null =
      // 中文短段名：比 "♪ pre-chorus" 这种长英文串清爽，和和弦/转调标记同位堆叠不打架
      ctx.sectionsLabel && bar.index > 0 && sectionMap.has(bar.index)
        ? (SEC_ZH[sectionMap.get(bar.index)!.label] ?? sectionMap.get(bar.index)!.label) : null
    // 段落标签挂到段首那个音：有锚点秒就按「本小节里第一个不早于锚点的音符」，
    // 弱起回扩后锚点在小节中间，按小节头挂会晚一个字。没有锚点（走 ABC 的谱）就退回本小节
    // 第一个音符——先休止再起唱的小节里，退回小节头会让标签浮在小节线上；
    // 整小节只有休止时再退回第一个事件（补休止那条兜底路径保留）。
    const secAnchor = sectionMap.get(bar.index)?.t
    // 行内标注优先；本小节没有行内标注才用 chord.lab 的。和弦挂在第一个音符上，
    // 段标要不要并到它那一行，得先知道这个落点（见下面的吸附）。
    const inlineChords = bar.events.flatMap((e) => e.chords)
    let chordPending: string | null = inlineChords[0] ?? null
    let timelineChord =
      ctx.useChords && inlineChords.length === 0 && !ctx.claimedBars.has(bar.index)
        ? ctx.chordsByBar.get(bar.index) ?? null
        : null
    const attachIndex = firstNoteIndex >= 0 ? firstNoteIndex : 0
    let secAt = secAnchor === undefined ? -1 : sectionMarkIndexOf(bar, secAnchor)
    // 锚点落进和弦宿主那个音（几十毫秒的模型误差内）、段标又只挪到了紧挨着的下一个音上：
    // 并到同一行。两行小字只差一个音的距离会上下重叠、把行距顶开，这也是手改稿选过的写法。
    // 配词会把落点推到本句第一个字，隔了几个音就没这个问题，保持分行。
    // 中间夹着休止，谱面会拉开更大的空档，两行字本来就不压，不并；
    // 宿主上已经挂了转调标记（`@mod`）的列不再往上叠第三行，再叠整页高度会涨（实测 +14px）。
    const hostHasMod = keyMarkText !== null && (keyMarkAt < 0 || attachIndex >= keyMarkAt)
    if (secAt === attachIndex + 1 && ctx.useChords && (chordPending ?? timelineChord)
        && secAnchor !== undefined && !hostHasMod && anchorWithinNote(bar, attachIndex, secAnchor)) {
      secAt = attachIndex
    }
    const sectionMarkAt = secAt >= 0 ? secAt : (firstNoteIndex >= 0 ? firstNoteIndex : 0)
    if (pendingTie !== null && pendingTie.bar !== bar.index - 1) {
      warnings.push(`连音弧未接上（第 ${pendingTie.bar + 1} 小节之后隔了空小节），已丢弃`)
      pendingTie = null
    }
    let used = ZERO

    {
      barSlots = []
      for (const [evIndex, ev] of bar.events.entries()) {
        const rendered = renderEvent(ev, ctx.key, ctx.notation, ctx.octaveShift)
        if (!rendered) {
          warnings.push(`无法表示的时值 ${ev.dur.num}/${ev.dur.den} 拍（${ev.kind}），已跳过：`
            + `分母不是 2 的幂（三连音一类）要 jpFun 的 @tuplet，而转写的子拍网格是二进制的，`
            + `得先在 fromlab 里按 3 子拍吸附`)
          continue
        }
        const cont = rendered.cont ? " " + rendered.cont : ""
        // 跨小节延音：只有「下一个小节里的第一个同音高音符」才接得上连音弧。
        // 中间夹休止、或音高不同、或隔了空小节，一律作废——否则会画出跨好几个小节的怪弧，
        // 甚至把休止符盖住的音连起来。
        // 一个音只能挂一个标签，但同一个标签可以被两条 @tie 引用（链式延音靠这一点）。
        // 所以「接收上一段」和「连到下一段」共用同一个标签。
        let thisLabel: string | null = ev.tieToNext ? `t${(ctx.tieSeq.value += 1)}` : null
        let tieCall: string | null = null
        if (pendingTie !== null) {
          if (ev.kind === "note" && ev.midi === pendingTie.midi) {
            // 必须两端都有标签：单端点的 @tie(a) 只画线，播放时仍按两个音发声
            if (thisLabel === null) thisLabel = `t${(ctx.tieSeq.value += 1)}`
            tieCall = `@tie(${pendingTie.label}, ${thisLabel})`
          } else {
            warnings.push(
              `连音弧未接上（第 ${pendingTie.bar + 1} 小节之后是`
              + `${ev.kind === "rest" ? "休止符" : "不同音高的音"}），已丢弃`,
            )
          }
          pendingTie = null
        }
        let core = rendered.core
        if (thisLabel !== null) core += `@${thisLabel}`
        if (ev.tieToNext && thisLabel !== null) {
          pendingTie = { label: thisLabel, midi: ev.midi, bar: bar.index }
          counters.ties += 1
        }
        const chord = (chordPending ?? timelineChord) && evIndex === attachIndex ? chordPending ?? timelineChord : null
        // 转调上标与和弦标注同挂 @up（自下而上堆叠），挂在触发转调的那个音（没有则本小节第一个 token）
        const keyText = keyMarkText && (keyMarkAt < 0 || evIndex >= keyMarkAt)
          ? annotation("mod", keyMarkText, ctx.sugar) : null
        const secText = sectionMarkText && evIndex === sectionMarkAt
          ? annotation("sec", sectionMarkText, ctx.sugar) : null
        const markTexts = [keyText, secText].filter((x): x is string => x !== null)
        // 汉字注音（假名成槽之后，原字挂在首槽上方）：@down 折进宿主音符，
        // 一个谱面音符仍只发一个歌词槽；增时线在宿主之外，不能包进 {} 里。
        const rubyMark = ev.kind === "note" ? ctx.ruby?.get(lyricKey(voice.name, bar.index, evIndex)) : undefined
        const withRuby = (token: string): string =>
          rubyMark
            ? `@down({${token}}, ${annotation("ruby", rubyMark, ctx.sugar)})`
            : token
        if (ctx.useChords && chord) {
          // 音符含 `,` 时会被当成参数分隔符，用 {} 包住既避开歧义又保住时值
          const allMarks = [chordMark(chord, ctx.sugar, barKey), ...markTexts]
          tokens.push(withRuby(`@up({${core}}, ${allMarks.join(", ")})`) + cont)
          if (chordPending) chordPending = null
          else timelineChord = null
          ctx.claimedBars.add(bar.index)
          counters.chords++
        } else if (markTexts.length) {
          tokens.push(withRuby(`@up({${core}}, ${markTexts.join(", ")})`) + cont)
        } else {
          tokens.push(withRuby(core) + cont)
        }
        if (keyText) keyMarkText = null   // 只有真挂上才清：没到触发点前先留着
        if (secText) sectionMarkText = null   // 没挂到目标音前先留着，别被行首休止吃掉
        if (tieCall !== null) tokens.push(tieCall)
        // 一个事件只发一个谱面音符 token（增时线与 @tie 不占槽），所以这里补一个槽
        barSlots.push(slotOf(bar.index, evIndex))
        used = add(used, ev.dur)
        if (ev.kind === "note") counters.notes++
      }
      // 目标音渲染不出来时宁可丢标签，也不能带进下一小节（空小节留给补休止那条路）
      if (bar.events.length > 0) sectionMarkText = null
      if (chordPending && ctx.useChords) skippedChords.push(`第 ${bar.index + 1} 小节 ${chordPending}（无音符可挂）`)
    }

    const barQN = bar.meter ? barLength(bar.meter) : ctx.barQN
    if (!eq(used, barQN)) {
      const missing = sub(barQN, used)
      // 第 0 小节通常是弱起，不补休止；但「一个小节里一个事件都没有」的空小节
      // （lab 路径就是这样表示整小节静音的）必须补，否则它的和弦会没有落点。
      // bar.noPad 是拍网格实测就不满的小节（fromlab markShortBars），补休止会把连贯乐句截断，
      // 但里面有音时才有这个豁免——空小节还得补，不然和弦没处挂。
      if (missing.num > 0 && (bar.index > 0 || tokens.length === 0) && !(bar.noPad && tokens.length > 0)) {
        const pad = splitBarPadding(missing)
        if (pad.length > 0) {
          // 整小节一个事件都没有时（lab 路径的空小节就是这种：events 是空数组），
          // 和弦仍然要挂上——和弦只挂在「小节里第一个事件」上，事件为空就无声无息地消失。
          // 实测《眠れる森の王子》绕过 ABC 后 143 个和弦掉到 101 个，全都是这种空小节带走的。
          const carry = tokens.length === 0 ? (chordPending ?? timelineChord) : null
          if (ctx.useChords && carry && !ctx.claimedBars.has(bar.index)) {
            // @up 的参数必须恰好是一个可见时值：整小节休止是 "0 - - -" 这种带增时线的
            // 单个 token，只能把开头的 `0` 放进去，增时线留在外面（放进去会报 E_UP_INVALID_CHILD）
            const [head, ...tail] = pad[0].trim().split(/\s+/)
            const marks = [
              chordMark(carry, ctx.sugar, barKey),
              keyMarkText ? annotation("mod", keyMarkText, ctx.sugar) : null,
              sectionMarkText ? annotation("sec", sectionMarkText, ctx.sugar) : null,
            ].filter((x): x is string => x !== null)
            tokens.push(`@up({${head}}, ${marks.join(", ")})`
              + (tail.length > 0 ? " " + tail.join(" ") : ""), ...pad.slice(1))
            ctx.claimedBars.add(bar.index)
            counters.chords += 1
            if (chordPending) chordPending = null
            else timelineChord = null
            keyMarkText = null
            sectionMarkText = null
          } else {
            tokens.push(...pad)
          }
          // 补齐的休止同样写成谱面上的 `0`，也各占一个歌词槽（空槽）
          for (let k = 0; k < pad.length; k += 1) barSlots.push("")
          counters.padded++
        } else {
          warnings.push(`第 ${bar.index} 小节少 ${toNumber(missing)} 拍，无法用休止补齐`)
        }
      } else if (missing.num < 0) {
        warnings.push(`第 ${bar.index} 小节多 ${-toNumber(missing)} 拍（保留原样）`)
      }
    }
    // 走到这里还没挂上的和弦（例如 attach 的那个事件无法表示）也要留痕，别静默丢
    if (ctx.useChords && (chordPending ?? timelineChord) && !ctx.claimedBars.has(bar.index)) {
      counters.chordsDropped += 1
      if (counters.chordsDropped <= 5) {
        warnings.push(`第 ${bar.index + 1} 小节的和弦 ${(chordPending ?? timelineChord) as string} 挂不上（该小节没有可用事件）`)
      }
    }

    // @key（若有，仅首调）独立成行放在本小节之前：单个换行不触发 @br()，谱面行不受影响
    // 段落排版：blank=段落起点小节后空一行；mark=段名上标（structure.lab 分界，段 0 除外）

    chunks.push((kc?.directive ? kc.directive + "\n" : "") + (tokens.length ? tokens.join(" ") : "") + " |")
    chunkBars.push(bar.index)
    chunkSlots.push(barSlots)
  }

  return { chunks, chunkBars, chunkSlots }
}

export function generateSource(
  score: AbcScore,
  options: GenerateOptions = {},
): GenerateResult {
  const warnings = [...score.warnings]
  const barsPerLine = Math.max(1, options.barsPerLine ?? 4)
  const useChords = options.chords !== false
  const notation: Notation = options.notation === "movable" ? "movable" : "fixed"
  const { voice, label: pickedLabel } = chooseVoice(score, options.voice)
  let label = pickedLabel

  const key: KeyInfo = options.keyOverride
    ? // 走 parseKey：顺带做等音归一化，并让调号 signature 跟随新主音
      parseKey(options.keyOverride.trim(), warnings)
    : score.key

  const bpm = options.bpmOverride ?? score.bpm ?? null
  const barQN = barLength(score.meter)
  const skippedChords: string[] = []

  const nt = numberingTonic(key, notation)
  const oneLabel = `${nt.letter}${nt.acc === 1 ? "#" : nt.acc === -1 ? "b" : ""}`
  const keyAccidental = key.tonicAcc === 1 ? "#" : key.tonicAcc === -1 ? "b" : ""
  const originalKey = `${key.tonic}${keyAccidental}${key.minor ? "m" : ""}`
  // 固定调：一律 1=C，把实际调性写在括号里；首调：1=主音（小调取关系大调）
  const keyLabel = notation === "fixed"
    ? `固定调 1=C（调性 ${originalKey}）`
    : key.minor
      ? `${originalKey}（首调 1=${oneLabel}）`
      : `${originalKey}（1=${oneLabel}）`

  const header: string[] = []
  const metaTitle = typeof options.meta?.title === "string" ? options.meta.title.trim() : ""
  let metaArtist = typeof options.meta?.artist === "string" ? options.meta.artist.trim() : ""
  let title = options.title?.trim() || score.title || metaTitle || "未命名"
  // 曲名统一取「歌曲标题」：标题里带「艺人 - 」前缀时一律拆掉（只拆第一个 " - "），
  // 艺人进 H.author 的署名位。以前只在「完全没有 ID3 标签」时才拆，导致 ID3 的
  // TITLE 若是「花たん - Brand New Voice」，谱头标题就会把歌手也带上。
  if (!metaArtist && title.includes(" - ")) {
    const cut = title.indexOf(" - ")
    metaArtist = title.slice(0, cut).trim()
    title = title.slice(cut + 3).trim()
  } else if (metaArtist && title.startsWith(`${metaArtist} - `)) {
    title = title.slice(metaArtist.length + 3).trim()
  }
  // 谱头行不折行：超长标题会横向溢出页面、与左栏文字叠印成团（实测 41 字目录名）
  const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
  header.push(`H.title: ${clip(title, 32)}`)
  // 艺人用 jpFun 的 author 槽（右对齐、0.8 字号，见 node_modules/jpfun/dist/functions/head/index.js
  // 的 FIELD_SLOT/TEXT_PRESET）：那是署名位，不该挤进居中的副标题行
  if (metaArtist) header.push(`H.author: ${clip(metaArtist, 32)}`)
  const subtitleParts: string[] = []
  if (options.subtitle) subtitleParts.push(options.subtitle)
  // 副标题放音频标签里的专辑（曲名在 H.title、艺人在 H.author，这才是这块空位的正主）
  const metaAlbum = typeof options.meta?.album === "string" ? options.meta.album.trim() : ""
  if (metaAlbum) subtitleParts.push(`专辑：${metaAlbum}`)
  // 副标题只放专辑（和调用方显式给的副标题）；「声部：Vocal（自动）」这类内部信息不进谱头
  // 副标题过长分行写（jpFun 谱头每条声明占一行、不自动折行）：
  // 每段独占一行，单段仍超长再折行，总共最多 3 行，装不下才截断
  // 折行尽量落在空格/标点上，别把「Sakurano」这种英文单词从中间劈开
  const breakAt = (text: string, limit: number): number => {
    if (text.length <= limit) return text.length
    const slice = text.slice(0, limit)
    const candidates = [" ", "　", "、", "，", "・", "/", "（", "“", "「", "『", "("]
    const idx = Math.max(...candidates.map((c) => slice.lastIndexOf(c)))
    if (idx <= limit * 0.5) return limit
    // 空格类断点留在上一行；引号/括号类断在它前面（引号归下一行，不会出现上行结尾一个「“」）
    const at = slice[idx]
    return idx + (at === " " || at === "　" ? 1 : 0)
  }
  const subLines: string[] = []
  for (const part of subtitleParts) {
    let rest = part
    while (rest.length > 38 && subLines.length < 3) {
      const cut = breakAt(rest, 38)
      subLines.push(rest.slice(0, cut).trim())
      rest = rest.slice(cut).trim()
    }
    if (subLines.length < 3) subLines.push(rest)
  }
  while (subLines.length > 3) subLines.pop()
  if (subLines.length === 3) subLines[2] = clip(subLines[2], 38)
  for (const line of subLines) header.push(`H.subtitle: ${line}`)
  const sigTonic = numberingTonic(key, notation)
  const sigKey = `1=${sigTonic.letter}${sigTonic.acc === 1 ? "#" : sigTonic.acc === -1 ? "b" : ""}`
  const sigMeter = `${score.meter[0]}/${score.meter[1]}`
  // 固定调下 1=C 隐去了实际调性，首调小调 1= 写的是关系大调：把括号里的调性并在
  // 调号同一行（`1=C 4/4（调性 G#m）`），不另起第三行去顶副标题的基线。
  // jpFun 的 H.signature 只收 `1=X n/d`，这里用 H.left 的显式写法把 key/meter/文字排成一行。
  if (notation === "fixed" || key.minor) {
    header.push(`H.left: {@key(${sigTonic.letter}${sigTonic.acc === 1 ? "#" : sigTonic.acc === -1 ? "b" : ""}) @meter(${score.meter[0]},${score.meter[1]}) @text("（调性 ${originalKey}）")}`)
  } else {
    header.push(`H.signature: ${sigKey} ${sigMeter}`)
  }
  if (bpm) header.push(`H.tempo: ${Math.round(bpm)}`)

  // chord.lab 的段起点与理论小节线可能差几十毫秒，按半小节容差对齐到小节
  const barSec = bpm ? (toNumber(barQN) * 60) / bpm : null
  const chordTimeline = options.chordTimeline ?? []
  const totalBars = Math.max(1, ...score.voices.map((v) => v.bars.length))
  const chordsByBar = new Map<number, string>()
  const downbeats = options.downbeats ?? []
  const barStart = (bar: number): number | null => {
    if (downbeats.length > 1) {
      if (bar < downbeats.length) return downbeats[bar]
      // 超出 downbeat 覆盖范围时，用最后一段的小节长度外推
      const lastSpan = downbeats[downbeats.length - 1] - downbeats[downbeats.length - 2]
      return downbeats[downbeats.length - 1] + (bar - downbeats.length + 1) * lastSpan
    }
    return barSec === null ? null : bar * barSec
  }
  if ((downbeats.length > 1 || barSec !== null) && chordTimeline.length > 0) {
    for (let bar = 0; bar < totalBars; bar += 1) {
      const t = barStart(bar)
      if (t === null) break
      // 取「开始时间不晚于本节起点」的最后一个和弦；容差取半小节
      const nextT = barStart(bar + 1)
      const tolerance = nextT !== null && nextT > t ? (nextT - t) / 2 : (barSec ?? 0) / 2
      let hit: string | null = null
      for (const c of chordTimeline) {
        if (c.start <= t + tolerance) hit = c.symbol
        else break
      }
      if (hit) chordsByBar.set(bar, hit)
    }
  }
  if (chordTimeline.length > 0 && barSec === null) {
    warnings.push("ABC 里没有速度信息，无法把 chord.lab 对齐到小节，和弦标记已跳过")
  }
  const claimedBars = new Set<number>()
  /** 跨小节连音弧的标签计数器（多声部共用） */
  const tieSeq = { value: 0 }

  const counters = { notes: 0, chords: 0, chordsDropped: 0, padded: 0, ties: 0, meterChanges: 0, restGroups: 0 }

  /** 歌词槽表与配词的声部名（在选完声部后填，见下）；renderVoice 调用时才读 */
  let lyricByEvent: Map<string, string> | null = null
  let lyricRubyByEvent: Map<string, string> | null = null
  let lyricLineStartKeys: Set<string> | null = null
  let lyricVoiceName: string | null = null
  let lyricStats: GenerateResult["stats"]["lyrics"] = undefined

  const renderVoice = (v: AbcVoice): { chunks: string[]; chunkBars: number[]; chunkSlots: string[][] } =>
    renderVoiceBars(
      v,
      {
        key, notation, octaveShift, barQN, useChords, chordsByBar, claimedBars,
        headerMeter: score.meter,
        headerKey: key,
        sectionsByBar: score.sectionsByBar,
        sectionsLabel: options.sectionsLabel !== false,
        sectionsBlank: options.sectionsBlank !== false,
        restGroups,
        sugar: options.sugar !== false,
        tieSeq,
        lyrics: v.name === lyricVoiceName ? lyricByEvent ?? undefined : undefined,
        ruby: v.name === lyricVoiceName ? lyricRubyByEvent ?? undefined : undefined,
        lineStartKeys: v.name === lyricVoiceName ? lyricLineStartKeys ?? undefined : undefined,
      },
      warnings,
      skippedChords,
      counters,
    )

  // ---- 选声部（先定列表，再定八度偏移，最后渲染）----
  const wantedAll = options.allVoices === true || (options.voice ?? "").toLowerCase() === "all"
  let targets: { voice: AbcVoice; name: string }[] = []

  let mergeToFull = false

  if (wantedAll) {
    const singable = score.voices.filter((v) => v.noteCount > 0)
    if (singable.length >= 2) {
      // 优先用 melody lab 的真实时间重叠（小节级会被小节内交错抬高）；没有 lab 时退回小节级
      const share = score.voiceOverlapShare ?? sharedBarShare(singable)
      if (score.mergedVoice && share < MERGED_VOICE_SHARE_LIMIT) {
        // 伪双声部：两条线是同一条旋律按标签切段，排两行只会满篇休止。
        // 换成 melody_full 的并集（一条完整单旋律），前奏/间奏/尾奏都有音。
        mergeToFull = true
        targets = [{ voice: score.mergedVoice, name: "完整单旋律" }]
        label = "完整单旋律（人声 + 器乐）"
        warnings.push(
          `两条声部只有 ${(share * 100).toFixed(1)}% 的时间同时有音：这是模型的一条单旋律线按 Vocal/Ins 标签切段，`
          + "已合并成一条完整单旋律（前奏/间奏/尾奏不再写休止）。真双声部请用 --stems 分离后再各转一遍。",
        )
      } else {
        targets = singable.map((v) => ({ voice: v, name: prettyVoiceName(v.name) }))
      }
    } else {
      warnings.push("只找到 1 个含音符的声部，按单声部输出")
      targets = [{ voice, name: prettyVoiceName(voice.name) }]
    }
  } else {
    targets = [{ voice, name: prettyVoiceName(voice.name) }]
  }

  // ---- 歌词通道：先定「哪个声部配词」，渲染层再按谱面实际发槽的顺序收槽 ----
  {
    const lines = options.lyrics ?? []
    const solfa = options.solfa === true
    // 只有唱名、没有唱词时也进这条通道（`L:` 行整条按起音填唱名）
    if (lines.length > 0 || solfa) {
      const wanted = options.lyricVoice?.trim()
      const isVocal = (v: AbcVoice) => VOCAL_VOICE_RE.test(v.name)
      const target = (wanted
        ? targets.find((t) => t.voice.name === wanted || t.name === wanted)
        : (targets.find((t) => isVocal(t.voice)) ?? (targets.length === 1 ? targets[0] : undefined)))
      if (!target) {
        if (!options.lyricAnchorOnly) {
          warnings.push(`歌词通道跳过：${lines.length > 0 ? `${lines.length} 行歌词` : "补唱名"}没有可配的人声声部（用 --lyric-voice 指定）`)
        }
      } else {
        // 段落起点（秒）给配词当分界：用回扩到弱起之后的锚点，没有锚点才退回小节起点
        const barsByIndex = new Map(target.voice.bars.map((b) => [b.index, b]))
        const sectionStarts = (score.sectionsByBar ?? [])
          .map((s) => s.t ?? barsByIndex.get(s.bar)?.startSec)
          .filter((t): t is number => typeof t === "number")
        const plan = planLyrics(target.voice, lines, { sectionStarts, solfa })
        // 只做证据：不发 `L:`、不记统计、不报配词警告（`--lyrics none` 的产品链路）
        const anchorOnly = options.lyricAnchorOnly === true
        // 没有唱词、只补唱名时，提示里别说「0 行歌词」
        const subject = lines.length > 0 ? `${lines.length} 行歌词` : "唱名"
        if (!plan) {
          if (!anchorOnly) warnings.push(`歌词通道跳过：${subject}配不上（小节没有真实秒数锚点，或该声部没有音）`)
        } else {
          if (!anchorOnly) warnings.push(...plan.warnings)
          if (plan.byEvent.size === 0) {
            if (!anchorOnly) {
              warnings.push(`歌词通道：${subject}一个都没配上（${lines.length > 0 ? "歌词时间与音符对不上" : "该声部没有认得出音高的音"}）`)
            }
          } else {
            // 首字位置两种模式都要用：段落标签靠它定位
            lyricVoiceName = target.voice.name
            lyricLineStartKeys = plan.lineStartKeys
            if (!anchorOnly) {
              lyricByEvent = plan.byEvent
              lyricRubyByEvent = plan.rubyByEvent
              lyricStats = {
                voice: target.name, lines: plan.stats.lines, exact: plan.stats.exact,
                melisma: plan.stats.melisma, overflow: plan.stats.overflow,
                packed: plan.stats.packed, borrowed: plan.stats.borrowed,
                unmatched: plan.stats.unmatched, missing: plan.stats.missing, slots: 0,
                ...(plan.solfaFilled > 0 ? { solfa: plan.solfaFilled } : {}),
              }
            }
          }
        }
      }
    }
  }

  // 模型旋律常见系统性偏高一个八度：auto 时按人声部的中位音高判断
  // ---- 连续整小节休止：折成 @rest(n) ----
  // 多声部时 jpFun 要求所有声部同时使用 @rest，所以只有「所有目标声部都是空小节」的连续段才折叠；
  // 段内除第一小节外不能有和弦，否则折叠会把和弦标注吃掉。
  const restGroups = new Map<number, number>()
  {
    // 折叠模式：true=强制；false=关；未指定=自动（只在不会丢和弦时折）
    const mode = options.collapseRests === true ? "force"
      : options.collapseRests === false ? "off" : "auto"
    if (mode !== "off" && targets.length > 0) {
      const isEmptyBar = (v: AbcVoice, i: number): boolean => {
        const b = v.bars[i]
        if (!b) return false
        return b.events.length === 0 || b.events.every((e) => e.kind === "rest")
      }
      const total = targets[0].voice.bars.length
      const droppedChords: string[] = []
      let i = 0
      while (i < total) {
        if (!targets.every((t) => isEmptyBar(t.voice, i))) { i += 1; continue }
        let j = i
        while (j < total && targets.every((t) => isEmptyBar(t.voice, j))) j += 1
        const n = j - i
        if (n >= 2) {
          const symbols = new Set<string>()
          for (let k = i; k < j; k += 1) {
            const sym = chordsByBar.get(k)
            if (sym) symbols.add(sym)
          }
          // 不出和弦时无所谓；出和弦时只有「整段一个和弦」才不会丢标注
          const safe = !useChords || symbols.size <= 1
          if (safe || mode === "force") {
            restGroups.set(i, n)
            if (symbols.size > 1) {
              droppedChords.push(`第 ${i + 1} 小节起 ${n} 小节（${[...symbols].join("/")}）`)
            }
          }
        }
        i = j
      }
      if (restGroups.size > 0) {
        let folded = 0
        for (const v of restGroups.values()) folded += v - 1
        warnings.push(`连续整小节休止：${restGroups.size} 段共 ${folded} 小节折成 @rest(n)`)
      }
      if (droppedChords.length > 0) {
        warnings.push(
          `折叠时丢掉的和弦标注（${droppedChords.length} 段，只保留每段第一个）：`
          + droppedChords.join("；"),
        )
      }
    }
  }

  // 合并谱的八度仍按原人声部判：Ins 音域常比人声高/低一个八度，混在一起会把中位带偏
  const shiftInfo = resolveOctaveShift(
    mergeToFull ? [voice] : targets.map((t) => t.voice),
    options.octaveShift,
  )
  const octaveShift = shiftInfo.shift

  /** 与 blocks 平行：每个 chunk 的原始小节号（段落分界与谱面行对齐用） */
  const blockChunkBars: number[][] = []
  const blocks: { name: string; bars: string[]; chunkBars: number[]; chunkSlots: string[][]; lyric: boolean }[] =
    targets.map((t) => {
      const rv = renderVoice(t.voice)
      return {
        name: t.name, bars: rv.chunks, chunkBars: rv.chunkBars, chunkSlots: rv.chunkSlots,
        lyric: t.voice.name === lyricVoiceName,
      }
    })
  blockChunkBars.push(...blocks.map((b) => b.chunkBars))

  // ---- 相邻小节重复检测（SheetSage2 的碎音会让某一节被重复写出）----
  // 注意：多声部必须同步删除，否则两行会错位，所以删除集合按主声部判定、各声部统一执行。
  const noteOnly = noteOnlyText

  /** 单个休止铺满一整节（`0`／`0.`／`0 - -`）——行宽估算只认这种，碎休止一节更宽要另算 */
  const isWholeBarRestLine = (line: string): boolean => {
    const s = noteOnly(line)
    return isRestOnly(s) && /^0[./]*(?: -[./]*)*$/.test(s)
  }


  const repeatedBars: number[] = []
  const dropIndices = new Set<number>()
  if (blocks.length > 0) {
    const main = blocks[0].bars
    for (let index = 1; index < main.length; index += 1) {
      const prev = noteOnly(main[index - 1])
      const cur = noteOnly(main[index])
      if (cur === "" || prev === "" || cur !== prev) continue
      if (isRestOnly(prev)) continue // 连续的整小节休止是正常的，不算重复乐句
      repeatedBars.push(index + 1)
      dropIndices.add(index)
    }
  }

  const droppedBars: number[] = []
  const explicitDrops = Array.isArray(options.dropBars) ? options.dropBars : null
  const shouldDrop = explicitDrops !== null ? explicitDrops.length > 0 : options.dedupeAdjacentBars === true
  if (shouldDrop) {
    const toDrop = new Set<number>(
      (explicitDrops ?? repeatedBars).map((barNo) => barNo - 1).filter((index) => index >= 0),
    )
    if (explicitDrops === null) for (const index of dropIndices) toDrop.add(index)
    for (const block of blocks) {
      block.bars = block.bars.filter((_, index) => !toDrop.has(index))
      block.chunkBars = block.chunkBars.filter((_, index) => !toDrop.has(index))
      block.chunkSlots = block.chunkSlots.filter((_, index) => !toDrop.has(index))
    }
    droppedBars.push(...[...toDrop].map((index) => index + 1).sort((a, b) => a - b))
  }

  const multiVoice = blocks.length > 1
  const labelFinal = multiVoice
    ? blocks.map((b) => b.name).join(" + ")
    : label

  // 多声部：补齐小节数（分行判定要在补齐后做，所有声部同一套断行点）
  if (multiVoice) {
    const maxBars0 = Math.max(...blocks.map((b) => b.bars.length))
    const fullBarRest = restToken(durationToToken(barQN) ?? { suffix: "", dashes: 0, extra: "" }) + " |"
    for (const block of blocks) {
      while (block.bars.length < maxBars0) {
        block.bars.push(fullBarRest)
        // 补齐的整小节休止写成 `0 - - -`，也占一个空歌词槽
        block.chunkSlots.push([""])
        counters.padded += 1
      }
    }
  }

  // ---- 分行：缺省＝密度自适应（方案 D）；--bars-per-line 显式指定＝固定 ----
  // 预算按「纯音符行宽」校准：落日(6/8) 典型行 ~84 读感舒适、藍月(4/4) 典型 ~155 被判
  // 过密 → 取 115。贪心装行：行重将超预算或到每行上限才断行；一行至少 2 小节
  // （除非收尾行）——jpFun 的 @page 有默认 fillRatio=0.5，行自然宽够到版心一半才拉伸贴墙，
  // 不够就原样排、右侧空一片（2.11i 那版的「横向空一片」）。音符行按预算装基本够线。
  // 稀疏行 4 小节也不超预算 → 既有谱面零扰动。
  //
  // 但「4 小节」本身只是粗档：稀疏小节（长音 + 休止）凑满 4 节仍可能只有版心一半宽，
  // 正好卡在 fillRatio 的贴墙线下面（《天気雨》2/4 的「预副歌」入口：4 节实排 340px < 365px），
  // 右侧空一片、下一行又是满行。字符预算估不出这种「窄」，所以分行之后再用真实版面兜一次
  // 「短行回填」（见下面 `shortLines`）：量出来过窄才挪断点，估宽阶段不改判据。
  // 带词的那半边另有一条唱词挤不挤的判据（`lyrics.ts` 的 `lyricRowFits`），见下面装行处。
  /** `perLine` 给数字＝固定每行几小节（`--bars-per-line` 或下面的网格搜索）；给 null＝密度自适应 */
  const planBreaks = (perLine: number | null): Set<number> => {
    const breakAfter = new Set<number>()
    const total = Math.max(...blocks.map((b) => b.bars.length))
    if (perLine !== null) {
      for (let i = perLine; i < total; i += perLine) breakAfter.add(i - 1)
      return breakAfter
    }
    {
      const weights = []
      const wholeRest: boolean[] = []
      const sung = blocks.find((b) => b.lyric) ?? null
      for (let i = 0; i < total; i += 1) {
        weights.push(Math.max(...blocks.map((b) => noteOnly(b.bars[i] ?? "").length)))
        wholeRest.push(blocks.every((b) => isWholeBarRestLine(b.bars[i] ?? "")))
      }
      // 整小节休止段单独装行。jpfun 的 @page 有默认 fillRatio=0.5（页头没写也是这个值）：
      // 一行自然宽 ≥ 版心一半才会被拉伸贴墙，不足一半就原样排、右侧空一片——休止行窄，最容易
      // 卡在这条线下（窄门 4/4 的 3 节尾行只 368px，永远填不满）。休止节的自然宽按拍号实测：
      // 4/4 113px、3/4 与 6/8 95.5px、3/8 61.7px，拟合 66.5·√(小节拍数)−19.7。于是每行下限＝
      // 够贴墙的最少节数、上限＝不超版心的最多节数；段能凑成几行就几行，凑不满下限就不孤立、
      // 并回邻行（靠邻行的音符把整行撑过 0.5 线）。段前音符行已装满才断在段前，否则并进首行。
      // 换到 1.0.0+main-9a61368 后休止节的自然宽整体 +6%（实测 4/4 120~123px、3/4 99px、2/4 76px），
      // 但贴墙／不贴墙的断点仍落在同样的节数上（4/4：3 节 360 不贴、4 节 452 贴；3/4 是 3/4 节、
      // 2/4 是 4/5 节，与旧引擎一致），下面两个取整结果一个没变，拟合系数照旧。
      // 再到 1.0.0+main-55e22de 也一样：它的跨行小节对齐只动 x，休止节宽与贴墙断点探针输出逐字节相同。
      const restQn = toNumber(barQN)
      const restPitch = Math.max(30, 66.5 * Math.sqrt(restQn) - 19.7)
      const CONTENT_W = 730   // 794 − 左右各 32
      const restMax = Math.max(barsPerLine, Math.floor(CONTENT_W / restPitch))
      const restMinFit = Math.max(2, Math.ceil((CONTENT_W * 0.5) / restPitch))
      const runAt = new Array<number>(total).fill(0) // 段首下标 → 连续整小节休止的节数
      for (let i = 0; i < total;) {
        if (!wholeRest[i]) { i += 1; continue }
        let end = i
        while (end < total && wholeRest[end]) end += 1
        runAt[i] = end - i
        i = end
      }
      let w = 0, count = 0
      const rowSlots: string[] = []
      for (let i = 0; i < total;) {
        const n = runAt[i]
        if (n >= restMinFit && n > barsPerLine) {
          let joined = count
          if (joined >= barsPerLine) {
            breakAfter.add(i - 1) // 音符行已满，断在段前
            joined = 0
          }
          const slots = n + joined
          // 行数取「不超上限的最少行」与「每行够下限的最多行」之间，均分后每行都落在 [下限,上限]
          const kMin = Math.ceil(slots / restMax)
          const kMax = Math.max(1, Math.floor(slots / restMinFit))
          const k = Math.min(kMin, kMax)
          const base = Math.floor(slots / k)
          const extra = slots % k // 前 extra 行各多 1 节，凑不满下限的行留给下一段合并
          let pos = i - joined
          for (let r = 0; r < k; r += 1) {
            const size = base + (r < extra ? 1 : 0)
            pos += size
            if (pos < i + n) breakAfter.add(pos - 1) // 段内断行（段末那次统一补）
          }
          i += n
          if (i < total) breakAfter.add(i - 1)
          w = 0; count = 0
          rowSlots.length = 0
          continue
        }
        const bw = weights[i]
        // 唱词挤不挤看「最挤那一对相邻词」摊到的列距够不够（`lyrics.ts` 的 `lyricRowFits`）：
        // jpFun 不折行，一行装不下就把整行等比压缩，音符跟着词一起叠——《Mystic Mysty Lake》
        // 固定调 A4 实测带词后音符叠 3 对、唱词叠 55 对，同一份谱不开词 0 对。
        // 整行都是汉字／假名时这条一律放行（一个字宽＝音符列宽，实测挤不上），所以收紧只发生在拉丁词的行。
        const barSlots = sung ? sung.chunkSlots[i] ?? [] : []
        const lyricOver = rowSlots.length > 0 && !lyricRowFits(rowSlots.concat(barSlots))
        // 音符那半边的预算判据一个字没动（`count >= 2` 那道门槛照旧）：整节就超预算的密行
        // 由上面 `lyricOver` 自然收成一行一节——一行的唱词连一节都摊不开时，下一节必然顶出断行。
        if (lyricOver || (count >= 2 && (w + bw > LINE_BUDGET || count >= barsPerLine))) {
          breakAfter.add(i - 1)
          w = 0; count = 0
          rowSlots.length = 0
        }
        w += bw; count += 1
        for (const s of barSlots) rowSlots.push(s)
        i += 1
      }
    }
    return breakAfter
  }
  let breakAfter = planBreaks(options.barsPerLine ?? null)
  // 段落分界恰在谱面行首的小节（chunks 下标）：空行只落在这种行间，不拦腰截断谱面行
  const computeSectionStarts = (plan: Set<number>): Set<number> => {
    const starts = new Set<number>()
    const secMap = new Map((score.sectionsByBar ?? []).map((s) => [s.bar, s.label]))
    const bars0 = blocks[0]?.chunkBars ?? []
    for (let i = 1; i < bars0.length; i += 1) {
      if (secMap.has(bars0[i]) && plan.has(i - 1)) starts.add(i)
    }
    return starts
  }
  const sectionLineStarts = computeSectionStarts(breakAfter)

  // ---- 歌词行 ----
  // 槽按「谱面实际发出来的音符」收，所以删小节、补小节之后才是最终顺序
  const lyricBlock = blocks.find((b) => b.lyric) ?? null
  const lyricSlots = lyricBlock ? lyricBlock.chunkSlots.flat() : []
  const lyricText = lyricSlots.some((s) => s !== "") ? renderLyricLine(lyricSlots) : ""
  if (lyricStats) lyricStats.slots = lyricSlots.length

  // ---- 拼装 ----
  const chunks0 = blocks[0]?.bars ?? []
  const buildSingleBody = (plan: Set<number> = breakAfter): string[] => {
    const starts = computeSectionStarts(plan)
    const body: string[] = []
    if (lyricText) {
      // 有歌词就得把乐句包进 `N: { }`（`L:` 只认最近的 voice 节点）。块内换行不产生
      // 谱面行，原来的空行断行改成显式 @br()，与多声部同一套写法
      body.push("N: {")
      chunks0.forEach((chunk, index) => {
        const isBreak = plan.has(index) && index + 1 < chunks0.length
        const secBr = isBreak && starts.has(index + 1) ? " @br(2)" : " @br()"
        body.push(chunk + (isBreak ? secBr : ""))
      })
      body[body.length - 1] += "}"
      body.push(`L: ${lyricText}`)
    } else {
      for (let i = 0; i < chunks0.length; i += 1) {
        if (starts.has(i)) body.push("") // 段落分界恰在行首：整行之前空一行
        body.push(chunks0[i])
        if (plan.has(i) && i + 1 < chunks0.length) body.push("")
      }
    }
    return body
  }
  let bodyLines: string[]
  if (!multiVoice) {
    bodyLines = buildSingleBody()
  } else {
    // 多声部：按 @br() 同步换行（脚本换行在块内不产生谱面行）
    const maxBars = Math.max(...blocks.map((b) => b.bars.length))
    const lines: string[] = ["V{}:"]
    for (const block of blocks) {
      lines.push(`N(${block.name}): {`)
      block.bars.forEach((bar, index) => {
        const isBreak = breakAfter.has(index) && index + 1 < maxBars
        const secBr = isBreak && sectionLineStarts.has(index + 1) ? " @br(2)" : " @br()"
        lines.push(bar + (isBreak ? secBr : ""))
      })
      lines[lines.length - 1] += "}"
      // `L:` 紧跟在它所属声部的块后面（引擎往前找最近的 voice 节点）。不写 `L(声部名):`
      // ——`N(声部名):` 已经在谱上标过一次，歌词行再标一个是重复的噪音
      if (lyricText && block.lyric) lines.push(`L: ${lyricText}`)
    }
    bodyLines = lines
  }

  const notesLines: string[] = ["% SheetSage2 → jpFun 简谱 · 由插件 sheet2jp 生成"]
  if (keyLabel) notesLines.push(`% 调性：${keyLabel}`)
  if (bpm) notesLines.push(`% 速度：${Math.round(bpm)} BPM`)
  if (droppedBars.length > 0) {
    const shown = droppedBars.slice(0, 8).join("、")
    notesLines.push(`% 已删除与前一节音符完全相同的 ${droppedBars.length} 个小节：第 ${shown}${droppedBars.length > 8 ? " …" : ""} 小节`)
  } else if (repeatedBars.length > 0) {
    const shown = repeatedBars.slice(0, 8).join("、")
    notesLines.push(`% 有 ${repeatedBars.length} 处相邻小节音符完全相同（来自转写，可能是碎音重复）：第 ${shown}${repeatedBars.length > 8 ? " …" : ""} 小节`)
  }
  if (skippedChords.length > 0) {
    const head = skippedChords.slice(0, 3).join("、")
    const more = skippedChords.length > 3 ? ` …共 ${skippedChords.length} 处` : ""
    notesLines.push(`% 未挂上的和弦：${head}${more}`)
  }

  const headerText = header.join("\n").replace("@@VOICE_LABEL@@", labelFinal)
  const compose = (body: string[]): string =>
    [headerText, notesLines.join("\n"), body.join("\n"), ""]
      .filter((part) => part.trim())
      .join("\n\n")

  // ---- 短行兜底（只对无词的单声部）----
  // jpFun 的 @page 默认 fillRatio=0.5：一行自然宽不到版心一半（730/2 = 365px）就不拉伸，
  // 右侧空一片、下一行又是满行（《天気雨》2/4 的「预副歌」入口实排 340px）。分行器只按字符与
  // 小节数估宽，估不出「4 个长音/休止小节其实很窄」。所以排完用真实版面量一次：有短行就换一档
  // 「每行几小节」的网格重排（5 / 6 / 7 节一行）——整首同档，不会像逐行借小节那样把下一行
  // 借短；挑短行最少的方案，挤到一处的（最小列距 <4px）直接否掉。
  // 带词的不动：唱词挤不挤另有 `lyricRowFits` 判据，换一组槽进同一行会连锁收成一节一行。
  // 显式 `--bars-per-line` 也不动：用户已经指定了网格。
  const MIN_LINE_PX = 730 / 2
  const measureLayout = (src: string): { widths: number[]; minGap: number } => {
    const compiled = compileJpFun(src)
    const boxes = new Map<number, { x0: number; x1: number; bars: number; cols: { x: number; w: number }[] }>()
    const objects = layoutNodes(compiled) as Array<{
      layoutLine?: number
      box?: { x: number; w: number }
      ast?: { constructor?: { name?: string } }
    }>
    for (const obj of objects) {
      if (obj.layoutLine === undefined || !obj.box) continue
      const cur = boxes.get(obj.layoutLine) ?? { x0: Infinity, x1: -Infinity, bars: 0, cols: [] }
      cur.x0 = Math.min(cur.x0, obj.box.x)
      cur.x1 = Math.max(cur.x1, obj.box.x + obj.box.w)
      const name = obj.ast?.constructor?.name ?? ""
      if (name === "BarNode") cur.bars += 1
      else if (/^(Note|Dash|Rest)Node$/.test(name) && obj.box.w > 0) cur.cols.push({ x: obj.box.x, w: obj.box.w })
      boxes.set(obj.layoutLine, cur)
    }
    const lines = [...boxes.keys()].sort((a, b) => a - b)
      .map((k) => boxes.get(k)!)
      .filter((b) => b.bars > 0)
    let minGap = Infinity
    for (const line of lines) {
      const cols = line.cols.sort((a, b) => a.x - b.x)
      for (let i = 1; i < cols.length; i += 1) {
        minGap = Math.min(minGap, cols[i].x - (cols[i - 1].x + cols[i - 1].w))
      }
    }
    return { widths: lines.map((b) => b.x1 - b.x0), minGap: Number.isFinite(minGap) ? minGap : 999 }
  }
  const shortStats = (body: string[]): { shorts: number; minGap: number; widths: number[] } => {
    try {
      const { widths, minGap } = measureLayout(compose(body))
      return { shorts: widths.slice(0, -1).filter((w) => w < MIN_LINE_PX).length, minGap, widths }
    } catch {
      return { shorts: 0, minGap: 999, widths: [] }
    }
  }
  if (!multiVoice && !lyricText && options.barsPerLine == null) {
    const base = shortStats(bodyLines)
    if (base.shorts > 0) {
      let best = { shorts: base.shorts, plan: breakAfter, body: bodyLines }
      for (const grid of [5, 6, 7]) {
        const plan = planBreaks(grid)
        const body = buildSingleBody(plan)
        const { shorts, minGap } = shortStats(body)
        if (minGap < 4) continue                     // 这一档把音符挤到一起了
        if (shorts < best.shorts) best = { shorts, plan, body }
        if (best.shorts === 0) break
      }
      if (best.plan !== breakAfter) {
        breakAfter = best.plan
        bodyLines = best.body
      }
      // 局部微调：把还窄的那行的断点往后挪一节（从下一行借），只有「借完这一行够宽、下一行也
      // 依然够宽」才保留——这样不会像逐行贪心那样把下一行借短、再把短行一路推下去。
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const measured = shortStats(bodyLines)
        if (measured.shorts === 0) break
        const ends: number[] = []
        let idx = -1
        let pending = false
        for (const line of bodyLines) {
          if (line.includes("|")) { idx += 1; pending = true }
          else if (!line.trim() && pending) { ends.push(idx); pending = false }
        }
        if (pending) ends.push(idx)
        let improved = false
        for (let k = 0; k + 1 < ends.length; k += 1) {
          const end = ends[k]
          if (!(measured.widths[k] < MIN_LINE_PX)) continue
          if (end + 1 >= chunks0.length) break
          if (ends[k + 1] <= end + 1) continue                      // 下一行只一节：并进来会把那行吞掉
          if (isWholeBarRestLine(chunks0[end + 1] ?? "")) continue   // 不从整小节休止借
          breakAfter.delete(end)
          breakAfter.add(end + 1)
          const candidate = buildSingleBody(breakAfter)
          const after = shortStats(candidate)
          const donorOk = after.widths[k + 1] === undefined || after.widths[k + 1] >= MIN_LINE_PX
          if (after.widths[k] !== undefined && after.widths[k] >= MIN_LINE_PX && donorOk) {
            bodyLines = candidate
            improved = true
            break
          }
          breakAfter.add(end)                                       // 回滚
          breakAfter.delete(end + 1)
        }
        if (!improved) break
      }
    }
  }

  const source = compose(bodyLines)

  return {
    source,
    warnings,
    stats: {
      voice: labelFinal,
      multiVoice,
      bars: Math.max(...blocks.map((b) => b.bars.length)),
      notes: counters.notes,
      chords: counters.chords,
      key: keyLabel,
      notation,
      octaveShift,
      octaveShiftReason: shiftInfo.reason,
      repeatedBars,
      droppedBars,
      meter: `${score.meter[0]}/${score.meter[1]}`,
      bpm,
      paddedBars: counters.padded,
    chordsDropped: counters.chordsDropped,
      skippedChords,
      lyrics: lyricStats,
    },
    lyricPlan: lyricByEvent && lyricVoiceName
      ? { voice: lyricVoiceName, byEvent: lyricByEvent }
      : undefined,
    lyricLineStarts: lyricLineStartKeys ?? undefined,
  }
}

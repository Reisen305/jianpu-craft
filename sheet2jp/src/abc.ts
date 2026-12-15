/**
 * ABC 记谱解析器（SheetSage2 输出子集）
 *
 * 支持：X/T/M/L/Q/V/K 头字段、`%` 注释、`"和弦"` 行内标注、
 *       音符（升降号 / 八度标记 / 时值后缀）、休止 `z`/`Z`、小节线、连音 `-`。
 * 不支持：多连音 `(n`、和音 `[...]`、装饰记号（遇到会记录警告并尽量降级处理）。
 */
import { add, eq, frac, mul, type Fraction } from "./fraction.ts"

export interface AbcEvent {
  kind: "note" | "rest"
  /** 绝对音高（MIDI 音符号），休止为 null */
  midi: number | null
  /** 音名字母 A–G */
  letter: string | null
  /** 音名升降：-1 降、0 本位、1 升（未写升降号时为 0，需按调号补） */
  accidental: number
  /** ABC 里是否显式写了升降号（`^` / `_` / `=`） */
  explicitAcc: boolean
  /** 音名八度（C4 = 中央 C）；休止为 0 */
  octave: number
  /** 时值，单位为四分音符（QN） */
  dur: Fraction
  /** 本音之前出现的和弦标注（ABC 行内 "C" 之类） */
  chords: string[]
  /**
   * 只有「完整单旋律」（Vocal+Ins 合并声部）会标：这个音是否来自人声段。
   * 配词只配唱这些音；前奏/间奏/尾奏的器乐音只占空槽，不能分到歌词。
   */
  singable?: boolean
  /** ABC 里写了 `音-` 且延音跨到下一小节（简谱里要靠连音弧表达） */
  tieToNext?: boolean
  /** 本音生效的调号（途中 `K:` / `[K:]` 会换） */
  key?: KeyInfo
  /** 该音在脚本（.jp）里的字符区间：网页端「谱面 ↔ 脚本」定位用，来自 ABC 时为 undefined */
  sp?: [number, number]
  /**
   * 谱面原样写法（音级 1–7 / 升降 / 八度点）。数字谱要跟纸面一致：C 写成 `#7,`（B#）
   * 是等音改写的结果，按 MIDI 重新拼写会变回 `1`，所以从 .jp 来的音把写法一起带出来。
   */
  written?: { degree: number; accidental: number; octave: number }
  /**
   * 这个音唱的歌词槽（一字一音；`-` 表示上一字延音，空＝没配上）。
   * 五线谱渲染时按它拼 ABC 的 `w:` 行——只有发声的音入列，休止不占词。
   */
  lyric?: string
  /** abcjs 装饰记号名（`trill`、`fermata`、`crescendo(`…），按书写顺序 */
  decorations?: string[]
  /** 写在音符之后的装饰记号（渐强/渐弱括线的收尾） */
  postDecorations?: string[]
  /** 文字标注（`"8va"`、`"gliss."`、段落名…） */
  annotations?: string[]
  /** 倚音音高（MIDI），写在主音前的 `{…}` */
  graces?: number[]
  /** 和弦里其余的绝对音高（主音仍在 midi 上） */
  chordMidis?: number[]
  /** 琶音记号：`up` 正琶音，`down` 逆琶音（abcjs 只有 up，down 会附警告） */
  arpeggio?: "up" | "down"
  /** 连音组：p 个音占 q 个正常时值，共 r 个音；`tupletStart` 的那一个带 `(p:q:r` 前缀 */
  tuplet?: { p: number; q: number; r: number }
  tupletStart?: boolean
  /** 谱面书写时值（连音组内是还原后的名义时值），缺省同 dur */
  writtenDur?: Fraction
  /** 显式符杠分组号（`@beam`）：同号相邻音之间不留空格、不按拍拆 */
  beamGroup?: number
}

export interface AbcBar {
  index: number
  /** 小节线类型：0 普通 1 双竖线 2 终止 3 反复起点 4 反复终点 5 左右反复 */
  barType: number
  /** 本小节开头的小节线类型（只有第一小节或 `:|:` 之后用得上，0 = 无） */
  startType?: number
  /** 本小节上方的反复房号（`[1` / `[1,2`），来自 `@volta` */
  volta?: number[]
  events: AbcEvent[]
  /** 本小节生效的拍号（ABC 途中可能出现 `M:6/4`） */
  meter?: [number, number]
  /** 本小节生效的调号（ABC 途中可能出现 `K:Db`） */
  key?: KeyInfo
  /** 小节真实起点秒数（只有从 .lab / events JSON 来的谱子有；歌词配槽要用） */
  startSec?: number
  /** 小节真实终点秒数，通常就是下一小节起点 */
  endSec?: number
  /** 拍网格实测这一小节就没有声明那么多拍：尾部不补休止（补了会把连贯乐句截断） */
  noPad?: boolean
  /**
   * 本小节实际的音乐长度（四分音符）。`events` 只补音与音之间的空隙、尾部不补休止，
   * 整小节静音时甚至一个事件都没有。
   */
  lengthQN?: number
}

export interface AbcVoice {
  /** ABC 中的声部 id，如 Vocal / Ins；也是 `V:` 的引用名 */
  name: string
  /** 谱面左侧显示的真实声部名（`N("**Violin I**")` 这层）；多声部才写进 ABC */
  display?: string
  bars: AbcBar[]
  /** 非休止音数量，用于自动挑选主旋律声部 */
  noteCount: number
}

export interface KeyInfo {
  /** 主音字母 A–G */
  tonic: string
  /** 主音升降 */
  tonicAcc: number
  minor: boolean
  /** 调号中各字母的升降（A–G → -1/0/1） */
  signature: Record<string, number>
}

export interface AbcScore {
  title: string
  meter: [number, number]
  /** L: 默认音符时值，单位为整音符的分数 */
  unitLen: Fraction
  bpm: number | null
  key: KeyInfo
  voices: AbcVoice[]
  warnings: string[]
  /** structure.lab 的段落起点：`t` 是回扩到弱起之后的秒数，`bar` 是它落在的小节 */
  sectionsByBar?: { bar: number; label: string; t?: number }[]
  /**
   * 只有 lab 路径会提供：Vocal + Ins 的并集（`melody_full.lab`）。
   * 模型只出一条单旋律线，两条 lab 的时间几乎不重叠——它就是「一条完整单旋律按标签切段」。
   * 不混进 `voices`（默认选声部仍挑 Vocal），只在多声部入口检测到零重叠时拿来合并输出。
   */
  mergedVoice?: AbcVoice
  /**
   * lab 路径：Vocal / Ins 两条 melody 的时间重叠占比（分母是并集）。
   * 伪双声部实测 0.6%~1.2%（同一条旋律按标签切段），stem 双声部 40%+。
   * 按「小节两边都有音」判断会被小节内交错抬高（夜明けと蛍小节级 >5% 但时间只 0.6%），所以用时间。
   */
  voiceOverlapShare?: number
}

const LETTERS = ["C", "D", "E", "F", "G", "A", "B"] as const
const SEMITONE: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

/** 常见调号：主音 → 调号内各字母的升降 */
const MAJOR_SIGNATURE: Record<string, Record<string, number>> = {
  C: {}, G: { F: 1 }, D: { F: 1, C: 1 }, A: { F: 1, C: 1, G: 1 },
  E: { F: 1, C: 1, G: 1, D: 1 }, B: { F: 1, C: 1, G: 1, D: 1, A: 1 },
  "F#": { F: 1, C: 1, G: 1, D: 1, A: 1, E: 1 },
  "C#": { F: 1, C: 1, G: 1, D: 1, A: 1, E: 1, B: 1 },
  F: { B: -1 }, Bb: { B: -1, E: -1 }, Eb: { B: -1, E: -1, A: -1 },
  Ab: { B: -1, E: -1, A: -1, D: -1 },
  Db: { B: -1, E: -1, A: -1, D: -1, G: -1 },
  Gb: { B: -1, E: -1, A: -1, D: -1, G: -1, C: -1 },
}

const MINOR_SIGNATURE: Record<string, Record<string, number>> = {
  A: {}, E: { F: 1 }, B: { F: 1, C: 1 }, "F#": { F: 1, C: 1, G: 1 },
  "C#": { F: 1, C: 1, G: 1, D: 1 }, "G#": { F: 1, C: 1, G: 1, D: 1, A: 1 },
  "D#": { F: 1, C: 1, G: 1, D: 1, A: 1, E: 1 },
  D: { B: -1 }, G: { B: -1, E: -1 }, C: { B: -1, E: -1, A: -1 },
  F: { B: -1, E: -1, A: -1, D: -1 },
  Bb: { B: -1, E: -1, A: -1, D: -1, G: -1 },
  Eb: { B: -1, E: -1, A: -1, D: -1, G: -1, C: -1 },
}

/** 简谱友好的等音拼写：首调按「主音字母」推音级，主音必须落在调号表里。
 *  D#、A#、G# 等不在表里（调号表最重只到 C#/Cb），按等音归一到 Eb/Bb/Ab，
 *  否则 signature 为空 + 音级按错误字母计算，首调谱全体偏差半音。 */
const MAJOR_TONIC_NORMALIZE: Record<number, string> = {
  0: "C", 1: "Db", 2: "D", 3: "Eb", 4: "E", 5: "F",
  6: "F#", 7: "G", 8: "Ab", 9: "A", 10: "Bb", 11: "B",
}
const MINOR_TONIC_NORMALIZE: Record<number, string> = {
  0: "Cm", 1: "C#m", 2: "Dm", 3: "Ebm", 4: "Em", 5: "Fm",
  6: "F#m", 7: "Gm", 8: "G#m", 9: "Am", 10: "Bbm", 11: "Bm",
}

/** 解析 K: 字段，如 C、Am、Bb、F#m、Gmaj */
export function parseKey(raw: string, warnings: string[]): KeyInfo {
  const text = raw.trim().replace(/\s+/g, "")
  const m = /^([A-G])([#b]?)(m(in)?|maj|major)?$/i.exec(text)
  if (!m) {
    warnings.push(`无法识别的调号「${raw}」，按 C 大调处理`)
    return { tonic: "C", tonicAcc: 0, minor: false, signature: {} }
  }
  let tonic = m[1].toUpperCase()
  let tonicAcc = m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0
  const minor = (m[3] ?? "").toLowerCase().startsWith("m") && (m[3] ?? "").toLowerCase() !== "maj"
  const table = minor ? MINOR_SIGNATURE : MAJOR_SIGNATURE
  const nameOf = (letter: string, acc: number): string =>
    letter + (acc === 1 ? "#" : acc === -1 ? "b" : "")
  let keyName = nameOf(tonic, tonicAcc)
  // 只把调号表里没有的主音拼写（D#/A#/G#/C# 大调等）换成有调号的等音写法。
  // 表里已有的必须保留原样：把 Gb 改写成 F# 会让降号调的音级全变，凭空多出还原号。
  if (!(keyName in table)) {
    const pc = ((SEMITONE[tonic] + tonicAcc) % 12 + 12) % 12
    const friendly = (minor ? MINOR_TONIC_NORMALIZE : MAJOR_TONIC_NORMALIZE)[pc]
    const fm = friendly ? /^([A-G])([#b]?)(m?)$/.exec(friendly) : null
    if (fm) {
      warnings.push(`调号「${keyName}」按等音拼写「${friendly}」处理`)
      tonic = fm[1]
      tonicAcc = fm[2] === "#" ? 1 : fm[2] === "b" ? -1 : 0
      keyName = nameOf(tonic, tonicAcc)
    }
  }
  return { tonic, tonicAcc, minor, signature: { ...(table[keyName] ?? {}) } }
}

/** 按音高类别取调号表里存在的同调式调（转调换主音用，等音按惯例归一） */
export function keyForPitchClass(pc: number, minor: boolean): KeyInfo {
  const p = ((pc % 12) + 12) % 12
  const name = (minor ? MINOR_TONIC_NORMALIZE : MAJOR_TONIC_NORMALIZE)[p]
  return parseKey(name, [])
}

/** 把 ABC 时值后缀解析为「整音符的倍数」 */
function parseLength(spec: string): Fraction {
  if (!spec) return { num: 1, den: 1 }
  const slash = /^(\d*)\/(\d*)$/.exec(spec)
  if (slash) {
    const num = slash[1] === "" ? 1 : Number(slash[1])
    const den = slash[2] === "" ? 2 : Number(slash[2])
    return { num, den }
  }
  return { num: Number(spec), den: 1 }
}

const mulFrac = (a: Fraction, b: Fraction): Fraction => mul(a, b)

/** ABC 音名 → 八度（ABC 中 C 为 C4，c 为 C5） */
function pitchOf(letter: string, marks: string): { octave: number; up: number; acc: number } {
  const upper = letter === letter.toUpperCase()
  let octave = upper ? 4 : 5
  let up = 0
  for (const ch of marks) up += ch === "'" ? 1 : -1
  octave += up
  const acc = LETTERS.includes(letter.toUpperCase() as any) ? SEMITONE[letter.toUpperCase()] : 0
  return { octave, up, acc }
}

export function parseAbc(source: string): AbcScore {
  const warnings: string[] = []
  const lines = source.split(/\r?\n/)
  const header: Record<string, string> = {}
  const voicesInOrder: { name: string; lines: string[] }[] = []
  let currentVoice: string | null = null
  /** 已经读到过音符行：之后的 K:/M: 才算「中途」指令 */
  let seenMusic = false

  for (const rawLine of lines) {
    const line = rawLine.replace(/%.*$/, "")
    if (!line.trim()) continue
    const field = /^([A-Za-z]):\s*(.*)$/.exec(line)
    if (field) {
      const tag = field[1].toUpperCase()
      const value = field[2].trim()
      if (tag === "V") {
        currentVoice = value.split(/\s+/)[0]
        // ABC 里同一份声部会在多个位置重复声明，按名字合并
        if (!voicesInOrder.some((v) => v.name === currentVoice)) {
          voicesInOrder.push({ name: currentVoice, lines: [] })
        }
        continue
      }
      if (!header[tag]) header[tag] = value
      // 声部里中途出现的 `K:` / `M:` 是真指令（转调、变拍号），要留给解析器；
      // 头部的同名行只是初值，已经进了 header。
      if ((tag === "K" || tag === "M") && currentVoice !== null && seenMusic) {
        voicesInOrder.find((v) => v.name === currentVoice)!.lines.push(line.trim())
      }
      continue
    }
    if (/^[A-Za-z]:/.test(line)) continue
    if (currentVoice === null) {
      currentVoice = "default"
      voicesInOrder.push({ name: currentVoice, lines: [] })
    }
    voicesInOrder.find((v) => v.name === currentVoice)!.lines.push(line.trim())
    seenMusic = true
  }

  const meterRaw = (header["M"] ?? "4/4").split("/")
  const meter: [number, number] = [Number(meterRaw[0]) || 4, Number(meterRaw[1]) || 4]
  const unitLen = parseLength(header["L"] ?? "1/8")
  const bpmMatch = /=\s*(\d+(?:\.\d+)?)/.exec(header["Q"] ?? "")
  const bpm = bpmMatch ? Number(bpmMatch[1]) : null
  const key = parseKey(header["K"] ?? "C", warnings)

  const voices: AbcVoice[] = []
  for (const v of voicesInOrder) {
    const bar = parseVoice(v.lines, unitLen, meter, key, warnings, v.name)
    if (bar.tiedCount > 0) {
      warnings.push(`${v.name}: 合并了 ${bar.tiedCount} 处小节内延音（\`音-音\` → 一个长音）`)
    }
    // 转调段落的音名要按主调重新拼：ABC 的字母是相对调号读的，
    // 直接拿 `K:Db` 段的字母配主调调号会整体错半音。
    for (const b of bar.bars) {
      for (const ev of b.events) respellToKey(ev, key)
    }
    voices.push({ name: v.name, bars: bar.bars, noteCount: bar.noteCount })
  }

  return { title: (header["T"] ?? "").trim(), meter, unitLen, bpm, key, voices, warnings }
}

function parseVoice(
  lines: string[],
  unitLen: Fraction,
  meter: [number, number],
  headerKey: KeyInfo,
  warnings: string[],
  voiceName: string,
): { bars: AbcBar[]; noteCount: number; tiedCount: number; keyChanges: string[]; meterChanges: string[] } {
  /** 当前生效的拍号 / 调号（ABC 途中可以改） */
  let curMeter: [number, number] = meter
  let curKey: KeyInfo = headerKey
  const keyChanges: string[] = []
  const meterChanges: string[] = []
  const newBar = (barType: number): AbcBar => ({
    index: 0, barType, events: [], meter: curMeter, key: curKey,
  })
  const bars: AbcBar[] = [newBar(0)]
  let pendingChords: string[] = []
  let noteCount = 0
  /** 刚读到一个连音 `-`，下一个音要并进前一个音的时值 */
  let pendingTie = false
  /** 连音跨小节线：两端本来就在不同小节，合并会让上一小节超拍，只能各写一个音 */
  let tieAcrossBar = 0
  /** 小节内成功合并的连音数 */
  let tiedCount = 0
  const text = lines.join(" ").replace(/\\\s*$/gm, " ")

  /** 最近一个已写入的事件（可能在上一个小节） */
  const lastEvent = (): AbcEvent | null => {
    for (let b = bars.length - 1; b >= 0; b -= 1) {
      const evs = bars[b].events
      if (evs.length > 0) return evs[evs.length - 1] as AbcEvent
    }
    return null
  }

  let i = 0
  while (i < text.length) {
    const ch = text[i]

    if (ch === '"') {
      const close = text.indexOf('"', i + 1)
      if (close < 0) { i++; continue }
      pendingChords.push(text.slice(i + 1, close).trim())
      i = close + 1
      continue
    }

    // `K:Db` / `M:6/4` / `[K:C#m]`：SheetSage2 会写中途转调与变拍号
    const inline = /^\[(K|M):([^\]]+)\]/.exec(text.slice(i))
    const bare = /^(K|M):([^\s|\]]+)/.exec(text.slice(i))
    const dir = inline ?? (i === 0 || /[\s|]/.test(text[i - 1]) ? bare : null)
    if (dir) {
      const kind = dir[1]
      const value = dir[2].trim()
      i += dir[0].length
      if (kind === "M") {
        const mm = /^(\d+)\s*\/\s*(\d+)$/.exec(value)
        if (mm) {
          curMeter = [Number(mm[1]), Number(mm[2])]
          // SheetSage2 把 `M:6/4` 写在上一小节线之后、新小节音符之前，
          // 意图是「接下来的音符属于 6/4 小节」，所以空的当前小节直接换拍号
          const cur = bars[bars.length - 1]
          if (cur.events.length === 0) cur.meter = curMeter
          meterChanges.push(value)
          warnings.push(`${voiceName}: 中途变拍号 {0}`.replace("{0}", value))
        } else {
          warnings.push(`${voiceName}: 无法识别的拍号「${value}」，沿用 ${curMeter[0]}/${curMeter[1]}`)
        }
      } else {
        const parsed = parseKey(value, warnings)
        curKey = parsed
        const cur = bars[bars.length - 1]
        if (cur.events.length === 0) cur.key = parsed
        keyChanges.push(value)
        warnings.push(`${voiceName}: 中途转调 ${value}（该段按新调号记谱）`)
      }
      continue
    }

    if (ch === "|" || ch === ":" || ch === "[" || ch === "]" || ch === "!") {
      // 小节线（含 |: :| || ||| [| |] 等组合）
      const match = /^(\|{1,3}|:\||\|:|:\|:|\[\||\|\])/.exec(text.slice(i))
      if (match) {
        let type = 0
        if (match[1].includes("|||")) type = 2
        else if (match[1].includes("||")) type = 1
        else if (match[1].startsWith("|:")) type = 3
        else if (match[1].endsWith(":|")) type = 4
        if (pendingTie) {
          // `c2- | c2`：延音跨小节线，合并会让上一小节超拍，
          // 所以两个音各留原处，只在后一个音上画连音弧（渲染层出 @tie）
          const prev = lastEvent()
          if (prev && prev.kind === "note") prev.tieToNext = true
          tieAcrossBar += 1
          pendingTie = false
        }
        bars.push({ ...newBar(type), index: bars.length })
        i += match[1].length
        continue
      }
      if (ch === "!" || ch === "[") { warnings.push(`${voiceName}: 忽略不支持的记号「${ch}」`); i++; continue }
      i++
      continue
    }

    const note = /^(\^+|_+|=)?([A-Ga-gzxZ])([',]*)(\d*\/?\d*)/.exec(text.slice(i))
    if (note) {
      const [, accStr, letter, marks, lenSpec] = note
      const mult = parseLength(lenSpec ?? "")
      const dur = mulFrac(mulFrac(unitLen, mult), frac(4, 1)) // 整音符单位 → 四分音符
      // 连音 `c2-c2`：把后一段的时值并进前一个音，谱面才不会出现两个同音高的短音
      if (pendingTie) {
        pendingTie = false
        const prev = lastEvent()
        const tieIsNote = letter !== "z" && letter !== "x" && letter !== "Z"
        if (prev && prev.kind === "note" && tieIsNote) {
          const tieAcc = accStr
            ? accStr.startsWith("^") ? accStr.length : accStr.startsWith("_") ? -accStr.length : 0
            : (curKey.signature[(letter ?? "").toUpperCase()] ?? 0)
          const tieMidi = 12 * (pitchOf(letter, marks ?? "").octave + 1)
            + SEMITONE[letter.toUpperCase()] + tieAcc
          prev.dur = add(prev.dur, dur)
          // 中间夹着的和弦标注（`B2B2-"Eb"B6`）不挪到前一个音上：
          // 保留原样交给后面的音符，避免把小节首个和弦的挂载位置改错
          tiedCount += 1
          if (prev.midi !== tieMidi) {
            warnings.push(
              `${voiceName}: 连音两端音高不同（接在 ${prev.letter} 后面的是 ${letter.toUpperCase()}），已按时值并入前一个音`,
            )
          }
          i += note[0].length
          continue
        }
        warnings.push(`${voiceName}: 连音「-」后面不是音符，「-」已忽略`)
      }
      // Z / Z4：整小节休止，数字是"几小节"，不受 L: 影响
      if (letter === "Z") {
        const measures = lenSpec ? Math.max(1, parseInt(lenSpec, 10) || 1) : 1
        for (let k = 0; k < measures; k += 1) {
          bars[bars.length - 1].events.push({
            kind: "rest",
            midi: null,
            letter: null,
            accidental: 0,
            explicitAcc: false,
            octave: 0,
            dur: frac(curMeter[0] * 4, curMeter[1]),
            chords: k === 0 ? pendingChords : [],
          })
          if (k < measures - 1) bars.push({ index: bars.length, barType: 0, events: [] })
        }
        pendingChords = []
        i += note[0].length
        continue
      }

      const isRest = letter === "z" || letter === "x"
      const letterUpper = (letter ?? "").toUpperCase()
      // 调号里的升降也算进绝对音高：ABC 的裸字母是按调号读的（`K:Db` 里的 d 是 Db）
      const signatureAcc = isRest ? 0 : (curKey.signature[letterUpper] ?? 0)
      let accidental = signatureAcc
      if (accStr) accidental = accStr.startsWith("^") ? accStr.length : accStr.startsWith("_") ? -accStr.length : 0
      const { octave } = pitchOf(letter, marks ?? "")
      const base = isRest ? 0 : SEMITONE[(letter ?? "C").toUpperCase()]
      const current = bars[bars.length - 1]
      current.events.push({
        kind: isRest ? "rest" : "note",
        midi: isRest ? null : 12 * (octave + 1) + base + accidental,
        letter: isRest ? null : letterUpper,
        accidental,
        // 已按调号解析成绝对音高，下游不必再查调号
        explicitAcc: isRest ? false : true,
        octave,
        dur,
        chords: pendingChords,
        key: curKey,
      })
      if (!isRest) noteCount++
      pendingChords = []
      i += note[0].length
      continue
    }

    if (/\s/.test(ch)) { i++; continue }
    // 连音 '-'：标记下一段要并进前一个音的时值
    if (ch === "-") {
      const prev = lastEvent()
      if (prev && prev.kind === "note") pendingTie = true
      else warnings.push(`${voiceName}: 连音「-」前面不是音符，已忽略`)
      i++
      continue
    }
    warnings.push(`${voiceName}: 忽略无法解析的字符「${ch}」`)
    i++
  }

  if (tieAcrossBar > 0) {
    warnings.push(
      `${voiceName}: ${tieAcrossBar} 处延音跨小节线（\`音- | 音\`），` +
      `合并会让上一小节超拍，已改用连音弧 @tie(...) 表达`,
    )
  }

  return { bars: bars.filter((b, idx) => b.events.length > 0 || idx === 0), noteCount, tiedCount }
}

const LETTER_ORDER = ["C", "D", "E", "F", "G", "A", "B"]

/** 本调更常写哪一边：调号里升降号多的一边；无调号（C 大调 / A 小调）不偏向任何一边 */
function keySide(key: KeyInfo): number {
  let side = 0
  for (const acc of Object.values(key.signature)) side += acc
  return side
}

/** 与调号反着边的写法罚 10 分：只在前两项打平（同样要多写一个升降号）时才起作用，
 *  压过「离原拼写的字母距离」这个旧裁决，但不会把 F♭ 这种两重降抢过来。 */
function sidePenalty(key: KeyInfo, acc: number): number {
  const side = keySide(key)
  if (side === 0) return 0
  return side > 0 ? (acc < 0 ? 1 : 0) : (acc > 0 ? 1 : 0)
}

/**
 * 把音符重新拼成「主调调号下最省升降号」的写法，保持绝对音高不变。
 *
 * ABC 的裸字母是按当时的调号读的：`K:Db` 段里写 `d` 实际是 Db。若仍用主调
 * （比如 C#m）的调号去读，就会得到 D#，整体错半音——必须先按各自调号算出绝对
 * 音高（`midi`），再回到主调框架里重新拼写。
 */
function respellToKey(ev: AbcEvent, mainKey: KeyInfo): void {
  if (ev.kind !== "note" || ev.midi === null) return
  const pc = ((ev.midi % 12) + 12) % 12
  const from = ev.key ?? mainKey
  const sameKey =
    from.tonic === mainKey.tonic && from.tonicAcc === mainKey.tonicAcc && from.minor === mainKey.minor
  // 同一调内也修一种情况：模型用 `^e` 写 F 这种「本可用调内音、却写了升降号」的拼法
  const hasDiatonic = LETTER_ORDER.some((letter) => {
    const sig = mainKey.signature[letter] ?? 0
    let need = (pc - SEMITONE[letter] - sig) % 12
    if (need > 6) need -= 12
    if (need < -6) need += 12
    return sig + need === 0   // 这个音级在本调里正好不用任何升降号
  })
  if (sameKey && !(ev.explicitAcc && hasDiatonic)) return
  const originalIndex = LETTER_ORDER.indexOf((ev.letter ?? "C").toUpperCase())
  let best: { letter: string; acc: number; cost: number; dist: number } | null = null
  for (const letter of LETTER_ORDER) {
    const sig = mainKey.signature[letter] ?? 0
    let need = (pc - SEMITONE[letter] - sig) % 12
    if (need > 6) need -= 12
    if (need < -6) need += 12
    const acc = sig + need
    const dist = Math.min(
      Math.abs(LETTER_ORDER.indexOf(letter) - originalIndex),
      7 - Math.abs(LETTER_ORDER.indexOf(letter) - originalIndex),
    )
    // 优先级：少偏移调号 > 少写升降号（固定调看 acc、首调看 need）> 不跟调号反着边 > 离原拼写近
    const cost = Math.abs(need) * 100 + Math.abs(acc) * 20 + sidePenalty(mainKey, acc) * 10 + dist
    if (best === null || cost < best.cost) best = { letter, acc, cost, dist }
  }
  if (best === null) return
  ev.letter = best.letter
  ev.accidental = best.acc
  ev.explicitAcc = true
  ev.octave = (ev.midi - (SEMITONE[best.letter] + best.acc)) / 12 - 1
  ev.key = mainKey
}

/** 把一个绝对音高按指定调号拼成「最省升降号」的音名写法 */
export function spellPitch(
  midi: number,
  key: KeyInfo,
  preferLetter?: string,
): { letter: string; accidental: number; octave: number } {
  const pc = ((midi % 12) + 12) % 12
  const originalIndex = preferLetter ? LETTER_ORDER.indexOf(preferLetter.toUpperCase()) : 0
  let best: { letter: string; acc: number; cost: number } | null = null
  for (const letter of LETTER_ORDER) {
    const sig = key.signature[letter] ?? 0
    let need = (pc - SEMITONE[letter] - sig) % 12
    if (need > 6) need -= 12
    if (need < -6) need += 12
    const acc = sig + need
    const dist = Math.min(
      Math.abs(LETTER_ORDER.indexOf(letter) - originalIndex),
      7 - Math.abs(LETTER_ORDER.indexOf(letter) - originalIndex),
    )
    const cost = Math.abs(need) * 100 + Math.abs(acc) * 20 + sidePenalty(key, acc) * 10 + dist
    if (best === null || cost < best.cost) best = { letter, acc, cost }
  }
  const letter = best?.letter ?? "C"
  const accidental = best?.acc ?? 0
  return { letter, accidental, octave: (midi - (SEMITONE[letter] + accidental)) / 12 - 1 }
}

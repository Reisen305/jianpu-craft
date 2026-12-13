/**
 * 数字谱（JE 风格）输出。
 *
 * 规则（按使用方给的谱例确定）：
 *   · 固定调记谱：1 恒等于 C，音级按 C 大调换算；
 *   · 没有时值信息，只有音高序列；
 *   · 延音（连音线两端同音高）只写一次：跨小节的长音在谱面里被拆成两段、
 *     用连音弧连着，数字谱若把两段都写出来，会被读成"同一个音弹两下"；
 *   · `( … )` 表示低一个八度，`[ … ]` 表示高一个八度（连续同八度的音合成一组，可嵌套）；
 *   · 变化音写成 `#4` / `b7` 这种前缀形式；
 *   · 空格**不代表节奏**，只用于读谱分组（把 `45454545` 拆成 `4545 4545` 之类）；
 *   · `---` 也不代表节奏，它表示"这里时间比较宽裕"：
 *       - 旋律长静音（≥ `interludeSilence` 秒）→ 输出**两层** `---`（间奏/可调整窗口）；
 *       - `structure.lab` 的大段落切换 → 输出一层 `---`；
 *   · 换行按乐句：`phraseBars`（歌词行首，最准）→ 换气（休止 ≥ `phraseRestBeats` 拍，断在
 *     该小节**之后**）→ 行长兜底（`maxNotesPerLine` 个音或 `maxBarsPerLine` 小节）。
 *     末行只剩 1–2 个音时并回上一行，不留孤字行。
 */
import { add, frac, toNumber, type Fraction } from "./fraction.ts"
import type { AbcEvent, AbcScore, KeyInfo, AbcVoice } from "./abc.ts"
import { degreeOf } from "./jpfun-source.ts"

export interface JeStructure {
  start: number
  end: number
  value: string
}

export interface JeOptions {
  voice?: string
  allVoices?: boolean
  /** 谱面整体八度偏移（与简谱保持一致） */
  octaveShift?: number
  /** 一行最多几个音（软上限：撞线的那一小节仍会整节留在本行） */
  maxNotesPerLine?: number
  /** 一行最多几小节，缺省 4；与 maxNotesPerLine 一起作行长兜底 */
  maxBarsPerLine?: number
  /** 歌词行首所在的 `bar.index`（配词链路的 `lineStartKeys` 换算）：每句歌词开头硬断行 */
  phraseBars?: number[]
  /**
   * 真实换气点（秒），来自 `melody_vocal.lab` 的相邻音符间隙。
   * 量化后的 ABC 会把整段休止拆成小节内 0.5 拍碎休止，`pendingRest` 遇音符即清零，
   * 达不到 `phraseRestBeats`；这里用 lab 原始间隙补断句，写法仍走本函数（保住等音/调性/tie）。
   * 每个点映射到它之后最近的小节线（断在该小节之前）。
   */
  breathPoints?: number[]
  /** 休止达到多少拍就断句 */
  phraseRestBeats?: number
  /** 旋律静音达到多少秒就算间奏（输出两层 ---） */
  interludeSilence?: number
  /** 行内每多少个音插一个空格（纯读谱用，不表示节奏） */
  groupPerSpace?: number
  /** 括号风格：ascii 用 ()/[]，full 用（）/【】 */
  brackets?: "ascii" | "full"
  /** 真实下拍时间（秒），用于把结构段落映射到小节 */
  downbeats?: number[]
  /** 要跳过的小节（1 基，与简谱的 dedupe 保持一致） */
  dropBars?: number[]
}

/** 合并连续同八度的音，并每 groupPerSpace 个音切成一组（纯读谱用） */
function renderChunks(tokens: { text: string; shift: number }[], groupPerSpace: number,
  brackets: "ascii" | "full" = "ascii"): string[] {
  const chunks: string[] = []
  let current: { text: string; shift: number }[] = []
  let count = 0
  const flushChunk = () => {
    if (current.length > 0) {
      chunks.push(renderGrouped(current, brackets))
      current = []
      count = 0
    }
  }
  for (const token of tokens) {
    current.push(token)
    count += 1
    if (groupPerSpace > 0 && count >= groupPerSpace) flushChunk()
  }
  flushChunk()
  return chunks
}

export interface JeResult {
  text: string
  stats: { voice: string; notes: number; lines: number; sections: number; wraps: number; tied?: number }
}

const BASE_SEMITONE = [0, 0, 2, 4, 5, 7, 9, 11] // 索引 1..7 = 1..7 音级

/**
 * 变化音归一：优先写成升降号最少的同音异名。
 * 例如 C# 小调里 G 自然音，模型按 F## 记 → 输出 `##4`，这里改写成 `5`。
 */
function simplifyAccidental(degree: number, alt: number, shift: number): { degree: number; alt: number; shift: number } {
  if (Math.abs(alt) <= 1) return { degree, alt, shift }
  const absolute = BASE_SEMITONE[degree] + alt + 12 * shift
  let best = { degree, alt, shift }
  let bestCost = Math.abs(alt) * 10 + Math.abs(shift)
  for (let deg = 1; deg <= 7; deg += 1) {
    for (let acc = -2; acc <= 2; acc += 1) {
      const rest = absolute - BASE_SEMITONE[deg] - acc
      if (rest % 12 !== 0) continue
      const oct = rest / 12
      const cost = Math.abs(acc) * 10 + Math.abs(oct)
      if (cost < bestCost) {
        best = { degree: deg, alt: acc, shift: oct }
        bestCost = cost
      }
    }
  }
  return best
}

/** 一个音 → 数字谱记号 + 八度偏移 */
function jeToken(ev: AbcEvent, key: KeyInfo, octaveShift: number, simplify = true): { text: string; shift: number } | null {
  if (ev.kind !== "note") return null
  // 从 .jp 来的音带着谱面原样写法（等音改写 `#7,` 不能被归一成 `1`）
  const w = ev.written
  if (w) {
    const acc = w.accidental > 0 ? "#".repeat(w.accidental) : w.accidental < 0 ? "b".repeat(-w.accidental) : ""
    return { text: `${acc}${w.degree}`, shift: w.octave + octaveShift }
  }
  // 逐音调性（key.lab 分段）：转调段的记号按段内调号拼写
  const raw = degreeOf(ev.key ?? key, ev.letter!, ev.accidental, ev.explicitAcc, ev.octave, "fixed", octaveShift)
  const { degree, alt, shift } = simplify ? simplifyAccidental(raw.degree, raw.alt, raw.shift) : raw
  const acc = alt > 0 ? "#".repeat(alt) : alt < 0 ? "b".repeat(-alt) : ""
  return { text: `${acc}${degree}`, shift }
}

/** 把一组 (音, 八度) 组织成带括号的记号，连续同八度的音合并 */
function renderGrouped(tokens: { text: string; shift: number }[], brackets: "ascii" | "full" = "ascii"): string {
  const OPEN = brackets === "full" ? { low: "（", up: "【" } : { low: "(", up: "[" }
  const CLOSE = brackets === "full" ? { low: "）", up: "】" } : { low: ")", up: "]" }
  const parts: string[] = []
  let index = 0
  while (index < tokens.length) {
    const shift = tokens[index].shift
    if (shift === 0) {
      parts.push(tokens[index].text)
      index += 1
      continue
    }
    let end = index
    while (end < tokens.length && tokens[end].shift === shift) end += 1
    const inner = tokens.slice(index, end).map((t) => t.text).join("")
    const depth = Math.min(3, Math.abs(shift))
    const open = shift > 0 ? OPEN.up : OPEN.low
    const close = shift > 0 ? CLOSE.up : CLOSE.low
    parts.push(open.repeat(depth) + inner + close.repeat(depth))
    index = end
  }
  return parts.join("")
}

/** 选出要排的声部：与简谱同样的规则 */
function pickVoice(score: AbcScore, voice: string | undefined, allVoices: boolean): AbcVoice {
  if (allVoices) {
    const singable = score.voices.filter((v) => v.noteCount > 0)
    if (singable.length > 0) return singable[0]
  }
  const named = (voice ?? "auto").trim()
  if (named && named.toLowerCase() !== "auto") {
    const hit = score.voices.find((v) => v.name.toLowerCase() === named.toLowerCase())
    if (hit) return hit
  }
  const vocal = score.voices.find((v) => /vocal/i.test(v.name) && v.noteCount > 0)
  return vocal ?? [...score.voices].sort((a, b) => b.noteCount - a.noteCount)[0]
}

export function generateJe(score: AbcScore, structure: JeStructure[], options: JeOptions = {}): JeResult {
  const key: KeyInfo = score.key
  const octaveShift = Math.round(options.octaveShift ?? 0)
  const phraseRestBeats = options.phraseRestBeats ?? 2
  const maxNotesPerLine = Math.max(4, options.maxNotesPerLine ?? 12)
  const interludeSilence = options.interludeSilence ?? 2.5
  const groupPerSpace = Math.max(0, options.groupPerSpace ?? 4)
  const brackets = options.brackets ?? "ascii"
  // 每拍秒数（用来把"静音秒数"换算成拍）
  const secondsPerBeat = score.bpm && score.bpm > 0 ? 60 / score.bpm : null
  const voice = pickVoice(score, options.voice, options.allVoices === true)
  const dropSet = new Set((options.dropBars ?? []).map((n) => n - 1))

  // 每个小节属于哪个结构段落（用 downbeat 时间 + structure.lab 区间判断）
  const downbeats = options.downbeats ?? []
  const sectionOf: string[] = []
  for (let bar = 0; bar < voice.bars.length; bar += 1) {
    const t = downbeats.length > bar ? downbeats[bar] : null
    const hit = t === null ? null : structure.find((s) => t >= s.start - 0.05 && t < s.end + 0.05)
    sectionOf.push(hit?.value ?? "")
  }

  // 只在"进入"这些段落时给一层 ---（进入副歌/间奏/桥段/尾奏才是明显的换段）
  // 只在这些段落入口给一层 ---；进入 bridge/outro 之类的细碎切换不再单独标
  const ENTER_SECTIONS = new Set(["chorus", "interlude"])

  const lines: string[] = []
  let lineChunks: string[] = []
  let lineNotes = 0
  let lineBars = 0
  let pendingRest: Fraction = { num: 0, den: 1 }
  let lastSection = sectionOf[0] ?? ""
  let notes = 0
  let wraps = 0
  let sectionBreaks = 0
  /** 上一音标了 tieToNext：紧随其后的同音只是它的延续，不再当新音写出 */
  let tieCarry: { text: string; shift: number } | null = null
  let tiedNotes = 0
  /** 换气落在本小节的音**之后**：断行放在这一小节之后（原来放在它前面，会把本句收尾音推到下一行开头） */
  let phraseEnded = false
  /** 换气落在本小节的音**之前**（或整小节休止）：断在这一小节之前 */
  let phraseBefore = false
  const maxBarsPerLine = Math.max(1, options.maxBarsPerLine ?? 4)
  const phraseAt = new Set(options.phraseBars ?? [])
  // 真实换气点 → 小节号：映射到呼吸之后的第一条小节线（断在该小节之前）。
  // 用 bar.startSec 而不是 downbeats[i] 索引——@rest(n) 把连续休止小节折叠后，
  // voice.bars 的下标和 downbeats 的下标不再对齐。
  for (const breath of options.breathPoints ?? []) {
    if (!Number.isFinite(breath)) continue
    // 找第一个起始秒 > breath 的小节 → 呼吸在它之前结束，断在这条小节线上。
    let target = voice.bars.findIndex((b) => b.startSec !== undefined && b.startSec > breath + 0.05)
    if (target < 0) target = voice.bars.length - 1
    if (target > 0) phraseAt.add(voice.bars[target].index)
  }

  const flushLine = (withSectionBreak = false) => {
    if (lineChunks.length > 0) {
      lines.push(lineChunks.filter((c) => c.length > 0).join(" "))
      lineChunks = []
      lineNotes = 0
      lineBars = 0
    }
    if (withSectionBreak) {
      lines.push("---")
      sectionBreaks += 1
    }
  }

  for (let barIndex = 0; barIndex < voice.bars.length; barIndex += 1) {
    // 被删掉的重复小节会把延音链断开，别把标记带到后面的同音上
    if (dropSet.has(barIndex)) { tieCarry = null; continue }
    const bar = voice.bars[barIndex]
    const section = sectionOf[barIndex] ?? ""

    // 长静音（间奏）：输出两层 ---，表示这里时间宽裕、可调整
    const silenceSeconds = secondsPerBeat === null ? 0 : toNumber(pendingRest) * secondsPerBeat
    const lastEmitted = lines[lines.length - 1]
    if (silenceSeconds >= interludeSilence && lines.length > 0 && lastEmitted !== "---") {
      flushLine(false)
      lines.push("---", "---")
      sectionBreaks += 2
      pendingRest = { num: 0, den: 1 }
      phraseEnded = false
    } else if (
      lines.length > 0 && section !== "" && section !== lastSection &&
      ENTER_SECTIONS.has(section) && toNumber(pendingRest) >= phraseRestBeats
    ) {
      // 进入副歌/间奏，且前面有换气 → 一层 ---
      flushLine(true)
      sectionBreaks += 1
      phraseEnded = false
    }
    if (section !== "") lastSection = section

    // 上一小节句尾换气（或换气铺满的小节）→ 断在这一小节之前
    if (phraseEnded && lineChunks.length > 0) {
      flushLine()
      phraseEnded = false
    }
    if (phraseBefore && lineChunks.length > 0) {
      flushLine()
      phraseBefore = false
    }
    // 歌词行首（`.lrc` 每行一句）→ 硬断行：这是最贴「乐句」的信号。
    // 但本行连 3 个音都还没攒够时不断——`.lrc` 里「ah」「oh」这种短句、以及一行词跨多个音的
    // 情形会让行首彼此挨得很近，硬断只会切出一堆 1–2 个音的行。
    if (phraseAt.has(bar.index) && lineChunks.length > 0 && lineNotes >= 3) {
      flushLine()
      wraps += 1
    }

    const barTokens: { text: string; shift: number }[] = []
    for (const ev of bar.events) {
      if (ev.kind === "rest") {
        pendingRest = add(pendingRest, ev.dur)
        // 只记「句读」，断行按位置分两种：这一小节的音还没开始 → 断在本小节之前；
        // 已经写过音 → 断在本小节之后（原来的写法一律断在前面，把本句收尾音推到了下一行）
        if (toNumber(pendingRest) >= phraseRestBeats) {
          if (barTokens.length === 0) phraseBefore = true
          else phraseEnded = true
        }
        continue
      }
      const token = jeToken(ev, key, octaveShift)
      if (!token) continue
      // 延音的延续端：音还连着，写出来会被读成再弹一次，只把连音标记往下传
      if (tieCarry && tieCarry.text === token.text && tieCarry.shift === token.shift) {
        tieCarry = ev.tieToNext ? token : null
        pendingRest = { num: 0, den: 1 }
        tiedNotes += 1
        continue
      }
      tieCarry = ev.tieToNext ? token : null
      pendingRest = { num: 0, den: 1 }
      barTokens.push(token)
      notes += 1
    }
    if (barTokens.length === 0) {
      // 整小节无声：lab 直接生成时，长休止段常是一串「没有事件」或「只有一个 1 拍 0」的小节
      // （2/4 里一整节休止只记 1 拍），拿事件时长去比 `phraseRestBeats=2` 永远够不到，
      // 整段长休止就被当没有换气。这里按拍号补成「一整小节」再判句读。
      const m = bar.meter ?? [4, 4]
      const barQuarter = frac(m[0] * 4, m[1])
      if (toNumber(pendingRest) < toNumber(barQuarter)) pendingRest = barQuarter
      if (toNumber(pendingRest) >= phraseRestBeats) phraseBefore = true
      continue
    }
    // 同一小节里「先休止后音符」：句读在这一小节的音之前，断在本小节之前
    if (phraseBefore) {
      flushLine()
      phraseBefore = false
    }

    lineChunks.push(...renderChunks(barTokens, groupPerSpace, brackets))
    lineNotes += barTokens.length
    lineBars += 1
    // 句尾换气：断在这一小节之后
    if (phraseEnded) {
      flushLine()
      phraseEnded = false
      continue
    }
    // 行长兜底：撞上限就断在「刚装进来的这一小节」之后，而不是等下一小节超限再断
    // （原来先判断再入行，会切出一行 12 个音、下一行 1 个音的孤字行）
    if (lineNotes >= maxNotesPerLine || lineBars >= maxBarsPerLine) {
      flushLine()
      wraps += 1
    }
  }
  flushLine()

  // 短行并拢：只剩 1–2 个音的行并回上一行（`---` 两侧不并），别让读者看到孤零零的音。
  // 从后往前扫：并完的行还会被再看一次，所以不会留下「2 音行接 1 音行」这种尾巴。
  {
    const countNotes = (line: string) => (line.match(/[0-9]/g) ?? []).length
    for (let k = lines.length - 1; k > 0; k -= 1) {
      const cur = lines[k]
      const prev = lines[k - 1]
      if (cur === "---" || prev === "---") continue
      const n = countNotes(cur)
      if (n > 0 && n <= 2 && countNotes(prev) > 0) {
        lines.splice(k - 1, 2, `${prev} ${cur}`)
        wraps = Math.max(0, wraps - 1)
      }
    }
  }

  const text = lines.join("\n").replace(/\n+/g, "\n").trimEnd() + "\n"
  return {
    text,
    stats: {
      voice: voice.name,
      notes,
      lines: lines.filter((l) => l !== "---").length,
      sections: sectionBreaks + 1,
      wraps,
      tied: tiedNotes,
    },
  }
}


/** MIDI 音高 → 固定调记号（1=C，含八度偏移与升降号） */
function midiToToken(midi: number, octaveShift: number): { text: string; shift: number; pc: number } {
  const pc = ((midi % 12) + 12) % 12
  // C 大调音级：0→1, 2→2, 4→3, 5→4, 7→5, 9→6, 11→7；其余用升降号
  const table: [number, number, number][] = [
    [0, 1, 0], [1, 1, 1], [2, 2, 0], [3, 2, 1], [4, 3, 0], [5, 4, 0],
    [6, 4, 1], [7, 5, 0], [8, 5, 1], [9, 6, 0], [10, 6, 1], [11, 7, 0],
  ]
  const [deg, alt] = (() => {
    const [d, a] = table.find(([p]) => p === pc)!.slice(1) as [number, number]
    return [d, a]
  })()
  // 八度：以 C4=60 为基准，再叠加整体偏移
  const steps = Math.floor((midi - 60) / 12) + octaveShift
  const acc = alt > 0 ? "#".repeat(alt) : ""
  return { text: `${acc}${deg}`, shift: steps, pc }
}

export interface JeLabNote {
  start: number
  end: number
  pitch: number
}

/** 直接从转写产物（melody_*.lab + key.lab）生成数字谱，不需要 ABC */
export function generateJeFromLab(
  notes: JeLabNote[],
  options: JeOptions & { bpm?: number | null; meter?: [number, number] } = {},
): JeResult {
  const octaveShift = Math.round(options.octaveShift ?? 0)
  const groupPerSpace = Math.max(0, options.groupPerSpace ?? 4)
  const brackets = options.brackets ?? "ascii"
  const maxNotesPerLine = Math.max(4, options.maxNotesPerLine ?? 12)
  const secondsPerBeat = options.bpm && options.bpm > 0 ? 60 / options.bpm : 0.44
  const phraseRestBeats = options.phraseRestBeats ?? 2
  const interludeSilence = options.interludeSilence ?? 2.5

  const sorted = [...notes].sort((a, b) => a.start - b.start)
  const lines: string[] = []
  let chunks: string[] = []
  let lineNotes = 0
  let tokenBuf: { text: string; shift: number }[] = []
  let prevEnd: number | null = null
  let count = 0

  const flushBuf = () => {
    if (tokenBuf.length === 0) return
    chunks.push(...renderChunks(tokenBuf, groupPerSpace, brackets))
    lineNotes += tokenBuf.length
    tokenBuf = []
  }
  const flushLine = () => {
    flushBuf()
    if (chunks.length > 0) {
      lines.push(chunks.filter((c) => c.length > 0).join(" "))
      chunks = []
      lineNotes = 0
    }
  }

  for (const note of sorted) {
    if (prevEnd !== null) {
      const gap = note.start - prevEnd
      const silence = gap * (secondsPerBeat > 0 ? 1 / secondsPerBeat : 0) // 拍
      if (gap >= interludeSilence) {
        flushLine()
        if (lines.length > 0 && lines[lines.length - 1] !== "---") lines.push("---", "---")
      } else if (silence >= phraseRestBeats) {
        flushLine()
      }
    }
    tokenBuf.push(midiToToken(note.pitch, octaveShift))
    count += 1
    prevEnd = Math.max(prevEnd ?? 0, note.end)
    if (lineNotes + tokenBuf.length >= maxNotesPerLine) flushLine()
  }
  flushLine()

  // 与 generateJe 一致：只剩 1–2 个音的行并回上一行（`---` 两侧不并），不留孤字行。
  // 从后往前扫：并完的行还会被再看一次，所以不会留下「2 音行接 1 音行」这种尾巴。
  let merges = 0
  {
    const countNotes = (line: string) => (line.match(/[0-9]/g) ?? []).length
    for (let k = lines.length - 1; k > 0; k -= 1) {
      const cur = lines[k]
      const prev = lines[k - 1]
      if (cur === "---" || prev === "---") continue
      const n = countNotes(cur)
      if (n > 0 && n <= 2 && countNotes(prev) > 0) {
        lines.splice(k - 1, 2, `${prev} ${cur}`)
        merges += 1
      }
    }
  }

  return {
    text: lines.join("\n").trimEnd() + "\n",
    stats: {
      voice: "lab",
      notes: count,
      lines: lines.filter((l) => l !== "---").length,
      sections: lines.filter((l) => l === "---").length + 1,
      wraps: merges,
    },
  }
}

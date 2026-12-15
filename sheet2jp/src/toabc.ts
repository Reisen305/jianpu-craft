/**
 * 把内部的 `AbcScore` 反向序列化成 ABC 文本 —— 用来给**没有 score.abc 的曲子**出五线谱。
 *
 * 为什么需要它：五线谱渲染（模型自带的 abcjs 渲染器）只吃 ABC。分段转写产不出
 * `score.abc` 时（合并后的旋律有音落不进子拍网格），我们手里其实还有完整的小节/事件/
 * 拍号/调号结构（`fromlab.ts` 建出来的 `AbcScore`），把它写回 ABC 就能补上五线谱。
 *
 * 设计取舍：
 *   · `L:1/4`（以四分音符为单位）—— 内部时值本来就是「几个四分音符」，直接映射；
 *   · 升降号**每条都显式写**（相对本小节调号判断），不依赖 ABC 的「同小节记一次」状态，
 *     避免中途换调号时 spelled 错位；
 *   · 中途变拍号/转调用行内 `[M:...]` / `[K:...]`；
 *   · 只导出**有音符**的声部；单声部时不写 `V:`（abcjs 对单声部最稳）。
 *
 * 符杠（beaming）：abcjs 把**相邻且没有空格**的音符自动连成一条符杠，所以空格布局
 * 就是分组决策。规则按通行记谱规范（Gould《Behind Bars》/ ABC 标准 2.1）：
 *   · 按拍分组，组不跨小节线、不跨拍边界（4/4 里八分满一拍一组；6/8 以附点四分
 *     （=三个八分）为一拍；分子可被 3 整除且 ≥6 的复拍子都按附点四分走）；
 *   · 时值 ≥ 一拍的音符**不入场**（四分及更长独立成组，前后留空格；ABC 惯例允许
 *     它们跨拍，不拆——只有入场的碎音才需要在拍边界断开）；
 *   · 入场的碎音若跨过拍边界（如后半拍起的两个八分接下一拍），**拆成连音线两段**，
 *     分段发生在拍边界——宁可多一条连线，也不让一条杠跨拍；
 *   · 休止当普通事件参与分组（短休止并入同拍组、长休止断开），跨小节连音线
 *     （`tieToNext`）处断开（前后组本就被时值/拍界分开，无需特判）。
 */
import { add, div, frac, gt, lt, mul, sub, ZERO, type Fraction } from "./fraction.ts"
import { spellPitch, type AbcEvent, type AbcScore, type AbcVoice, type KeyInfo } from "./abc.ts"

export interface ToAbcOptions {
  /** 曲名（T:） */
  title?: string
  /** 副标题，写成 `P:`? 不用，直接忽略或写进 `S:`（来源说明） */
  subtitle?: string
  /** 强制指定的声部名（默认所有含音符的声部） */
  voices?: string[]
  /** 是否带和弦符号（事件里的 chords 字段） */
  chords?: boolean
  /** 拍号覆盖（默认 score.meter） */
  meter?: [number, number]
  /** 速度覆盖（默认 score.bpm） */
  bpm?: number | null
}

const ACC_MARK: Record<number, string> = { "-2": "__", "-1": "_", "0": "=", "1": "^", "2": "^^" }

/** 分数时值 → ABC 时值后缀（L:1/4 为 1 个四分音符） */
function durToken(dur: Fraction): string {
  const { num, den } = dur
  if (num <= 0) return ""
  if (den === 1) return num === 1 ? "" : String(num)
  if (num === 1) return `/${den}`
  return `${num}/${den}`
}

/**
 * 把时值拆成「标准音符值」序列（1·4、附点、二分、四分、八分…）。
 *
 * abcjs 只接受能用**单个音符值**表达的时值：像 3.5 拍（=7/2）这种既不是整数倍也不是附点的，
 * 会报 `Duration not representable`。所以拆成「3 拍 + 半拍」再用连音线接起来。
 */
const STANDARD_VALUES: Fraction[] = [
  frac(4, 1), frac(3, 1), frac(2, 1), frac(3, 2), frac(1, 1),
  frac(3, 4), frac(1, 2), frac(3, 8), frac(1, 4), frac(3, 16),
  frac(1, 8), frac(3, 32), frac(1, 16), frac(3, 64), frac(1, 32), frac(1, 64),
]
function splitDuration(dur: Fraction): Fraction[] {
  const total = dur.num / dur.den
  if (!(total > 0)) return []
  const out: Fraction[] = []
  let left = total
  for (const v of STANDARD_VALUES) {
    const value = v.num / v.den
    while (left >= value - 1e-9) {
      out.push(v)
      left -= value
    }
  }
  // 剩下的是 1/64 拍以下的零头：并入最后一段，宁可长一点点也不要丢音
  if (left > 1e-9) {
    if (out.length === 0) out.push(frac(1, 32))
    else {
      const last = out[out.length - 1]
      out[out.length - 1] = frac(Math.round((last.num / last.den + left) * 64), 64)
    }
  }
  return out
}

/** 音名 + 八度 → ABC 记号（不含升降号前缀） */
function letterToken(letter: string, octave: number): string {
  if (octave >= 5) return letter.toLowerCase() + "'".repeat(octave - 5)
  return letter.toUpperCase() + ",".repeat(Math.max(0, 4 - octave))
}

/** 调号 → ABC 的 K: 值 */
export function keyToAbc(key: KeyInfo): string {
  const acc = key.tonicAcc === 1 ? "#" : key.tonicAcc === -1 ? "b" : ""
  return `${key.tonic}${acc}${key.minor ? "m" : ""}`
}

/** 符杠分组的「拍」：默认四分音符；复拍子（分子可被 3 整除且 ≥6，如 6/8、9/4、12/8）按附点四分 */
function beatDuration(meter: [number, number]): Fraction {
  return meter[0] >= 6 && meter[0] % 3 === 0 ? frac(3, 2) : frac(1, 1)
}

interface Piece {
  /** 音符头（含升降号与八度标记，不含时值后缀与和弦标注） */
  head: string
  dur: Fraction
  /** 本事件之前的和弦标注（只挂在拆分段的第一片上） */
  chord?: string
  /** 文字标注 `"8va"` / `"gliss."` / 段落名 */
  annotations?: string[]
  /** abcjs 装饰记号 `!trill!` 等 */
  decorations?: string[]
  /** abcjs 断奏点前缀 `.` */
  dot?: boolean
  /** 倚音 `{d e}` */
  graces?: string
  /** 连音组前缀 `(5:4:3` */
  tuplet?: string
  /** 写在 token 之后的记号（渐强/渐弱括线收尾） */
  postDecorations?: string[]
  /** 是否允许与相邻片段无空格相连（= 符杠入场）；时值 ≥ 一拍的音/休止不入 */
  beamable: boolean
  /** 显式符杠分组号：同号片段绝不插空格、也不按拍拆 */
  beamGroup?: number
  /** 时值不拆分（连音组/显式符杠要求一个音一个 token） */
  noSplit?: boolean
  /** 本片段后面要接连音线（同一事件被拆开时，除最后一段外都带） */
  tie?: boolean
}

/** 标注文本里的双引号会提前结束 ABC 的 `"…"`；换行同理 */
function annotationText(text: string): string {
  return text.replace(/"/g, "'").replace(/\s+/g, " ").trim()
}

/** 和弦里的每个音都要显式写升降号（相对本小节调号），与主音同一条规则 */
function pitchToken(letter: string, accidental: number, octave: number, key: KeyInfo): string {
  const expected = key.signature[letter] ?? 0
  return (accidental !== expected ? (ACC_MARK[accidental] ?? "") : "") + letterToken(letter, octave)
}

/** 一个事件 → 若干「音符值片段」：先按标准音符值拆（abcjs 只认标准值），尚未按拍边界拆 */
function evPieces(ev: AbcEvent, barKey: KeyInfo, useChords: boolean, beat: Fraction): Piece[] {
  const chord = useChords && ev.chords.length > 0 ? `"${annotationText(ev.chords[0])}"` : undefined
  const annotations = ev.annotations?.length
    ? ev.annotations.map((text) => `"${annotationText(text)}"`).filter((text) => text !== `""`)
    : undefined
  const dot = Boolean(ev.decorations?.includes("."))
  const decorations = ev.decorations?.filter((name) => name !== ".")
  const allDecorations = ev.arpeggio ? [...(decorations ?? []), "arpeggio"] : decorations
  const graces = ev.graces?.length
    ? `{${ev.graces.map((midi) => {
        const spelled = spellPitch(midi, barKey)
        return pitchToken(spelled.letter, spelled.accidental, spelled.octave, barKey)
      }).join("")}}`
    : undefined
  const tuplet = ev.tupletStart && ev.tuplet ? `(${ev.tuplet.p}:${ev.tuplet.q}:${ev.tuplet.r}` : undefined
  const noSplit = Boolean(ev.tuplet || ev.beamGroup !== undefined)
  const written = ev.writtenDur ?? ev.dur

  let head = "z"
  if (ev.kind !== "rest") {
    if (ev.chordMidis?.length && ev.midi !== null) {
      const pitches = [ev.midi, ...ev.chordMidis]
        .sort((a, b) => a - b)
        .map((midi) => {
          const spelled = spellPitch(midi, barKey)
          return pitchToken(spelled.letter, spelled.accidental, spelled.octave, barKey)
        })
      head = `[${pitches.join("")}]`
    } else {
      const letter = ev.letter ?? "C"
      head = pitchToken(letter, ev.accidental, ev.octave, barKey)
    }
  }
  // 能单 token 表达的时值（整数倍或附点，如 z2/C3/A,3/2）就别拆：整小节休止拆成
  // zzzz 会把一个事件变成四个，破坏与源谱的对应；不规则时值仍走标准值贪心拆
  const mk = (dur: Fraction): Piece => ({
    head, dur,
    beamable: lt(dur, beat),
    beamGroup: ev.beamGroup,
    noSplit,
  })
  const single = written.den === 1 && written.num >= 1
  const dotted = written.den === 2 && written.num % 3 === 0 && written.num >= 3
  const pieces = noSplit || single || dotted ? [mk(written)] : splitDuration(written).map(mk)
  if (pieces.length === 0) pieces.push(mk(written))
  // 标注与记号的语义是「这一个音」：拆成多片时只挂第一片，否则 `A,- A,/4`
  // 会把段落名印两遍
  Object.assign(pieces[0], { annotations, decorations: allDecorations, dot, graces })
  if (chord) pieces[0].chord = chord
  if (tuplet) pieces[0].tuplet = tuplet
  if (ev.postDecorations?.length) pieces[pieces.length - 1].postDecorations = ev.postDecorations
  // 事件内部拆出来的段之间用连音线相接（abcjs 把 `C3- C/2` 当一个 3.5 拍音）。
  // 注意 `tie` 只在**事件级拆分**（不规则时值）时为真；拍边界拆出的片段不带 tie。
  for (let i = 0; i < pieces.length - 1; i += 1) pieces[i].tie = true
  return pieces
}


/** 上一片段结束处是否为拍边界（pos 与 beat 都是有理数，用整数判等避免浮点误差） */
function atBeat(pos: Fraction, beat: Fraction): boolean {
  const q = (pos.num * beat.den) / (pos.den * beat.num)
  return Number.isInteger(q)
}

/** 把「入场的碎音」按拍边界再拆一刀：符杠组绝不跨拍，跨界写成连音线两段（同 sp，两段都算同一个音）。
 *  ≥ 一拍的音本来就不入场（前后有空格），ABC 惯例允许它跨过拍边界，不拆。 */
function splitAtBeats(pieces: Piece[], pos: Fraction, beat: Fraction): Piece[] {
  const out: Piece[] = []
  let p = pos
  for (const piece of pieces) {
    const end = add(p, piece.dur)
    if (!piece.beamable || piece.noSplit) { out.push(piece); p = end; continue }
    // 逐拍切：剩余时值 = 本拍内还能占的 room，超过就断开接 tie
    let cur = piece
    let curP = p
    for (;;) {
      const curEnd = add(curP, cur.dur)
      const bp = (curP.num * beat.den) / (curP.den * beat.num)
      if (Number.isInteger(bp) || !gt(curEnd, mul(frac(Math.floor(bp) + 1, 1), beat))) {
        out.push(cur)
        break
      }
      const boundary = mul(frac(Math.floor(bp) + 1, 1), beat)
      const room = sub(boundary, curP)
      out.push({ ...cur, dur: room, tie: true })
      cur = {
        ...cur, dur: sub(curEnd, boundary), chord: undefined, tie: cur.tie,
        annotations: undefined, decorations: undefined, dot: undefined, graces: undefined,
      }
      curP = boundary
    }
    p = end
  }
  return out
}

/** 一个音符在 ABC 文本里的位置（字符偏移）→ 脚本区间 */
export interface AbcSourceMark {
  /** 音符字符在整份 ABC 里的偏移（与 abcjs 元素的 startChar 对得上） */
  at: number
  /** 导出声部的序号（0 = 第一个声部）：网页端按声部把音符元素和标记对齐 */
  voice: number
  sp: [number, number]
}

interface BarText {
  text: string
  /** 音符相对小节文本的偏移 */
  marks: { at: number; sp: [number, number] }[]
  /** 与发声音符一一号对上的词（含连音线分段），休止不入列 */
  words: string[]
}

/** 一小节的写入单元：一个事件（或一条行内声明） */
interface BarAtom {
  /** 行内声明 `[M:6/8]` / `[K:Db]`，本身不入杠 */
  directive?: string
  pieces?: Piece[]
  sp?: [number, number]
  /** ABC 写了 `音-` 且延音跨到下一小节 */
  tieNext?: boolean
  /** 这个事件唱的歌词槽（休止不带） */
  word?: string
  /** 完整单旋律里这条音是否来自人声：false＝器乐段，`w:` 写 `*` 而不是 `_`（不延音） */
  singable?: boolean
}

/**
 * 一个歌词槽 → ABC `w:` 里的一个词。
 *
 * abcjs 按「词与音符一一号对上」排版（实测 2026-11-02）：休止**不占**词，
 * 但被连音线拆成两段的**同一个音**占两个（第二段也得给一个），所以调用方
 * 只在事件的第一段发词，其余段交 `_`。这几个字符在 `w:` 里有语法含义，
 * 出现在唱词里必须转义，否则会把后面的词整体错位。
 */
function lyricToken(word: string | undefined): string {
  // `*` = 这个音没有词（跳过它），`_` = 空槽占位/延音（把前一个词拉长）。
  // 器乐音（完整单旋律里的 Ins 段）必须写 `*`：写 `_` 会把前一个词延到间奏/尾奏，
  // 完整单旋律和 Vocal 的五线谱唱词就对不上了。第二段拆分仍由调用方写 `_`。
  if (word === "*") return "*"
  if (word === undefined || word === "") return "_"
  if (word === "-") return "-" // 延音：abcjs 会把连字符接到前一个词后面
  return word.replace(/\\/g, "\\\\").replace(/([-_*~])/g, "\\$1").replace(/\s+/g, "~")
}

/** 小节线类型 → ABC 记号（0 普通 1 双竖线 2 终止 3 反复起点 4 反复终点 5 左右反复） */
const BAR_TOKEN = ["|", "||", "|]", "|:", ":|", "::"]

/** 符杠分组写一条小节：同一组的片段无空格相连（abcjs 自动连杠），组与组之间一个空格。
 *  分组边界（`startsGroup`）：小节首音、上一片段不入杠或带连音线、本片段不入杠、
 *  本片段落在拍边界上、或本片段带和弦标注（标注按惯例「"X" 音符」带空格）。 */
function writeBar(
  atoms: BarAtom[],
  beat: Fraction,
  endToken: string,
  startToken = "",
  volta?: number[],
): { text: string; marks: { at: number; sp: [number, number] }[]; words: string[] } {
  // 1) 展开成扁平片段序列，顺带算出每片在小节里的起点（拍边界拆分的依据）
  type Item = { piece: Piece; pos: Fraction; sp?: [number, number]; barTie?: boolean; word?: string; singable?: boolean; first: boolean }
  const items: Item[] = []
  const directives: string[] = []
  let pos = ZERO
  for (const atom of atoms) {
    if (atom.directive) { directives.push(atom.directive); continue }
    const pieces = splitAtBeats(atom.pieces ?? [], pos, beat)
    pieces.forEach((piece, i) => {
      items.push({ piece, pos, sp: atom.sp, barTie: atom.tieNext && i === pieces.length - 1, word: atom.word, singable: atom.singable, first: i === 0 })
      pos = add(pos, piece.dur)
    })
  }
  // 2) 逐片段写文本：只在分组边界补一个空格，连音线紧贴前一个音符值
  let text = directives.length > 0 ? directives.map((d) => d + " ").join("") : ""
  if (startToken) text += startToken + " "
  if (volta && volta.length > 0) text += `[${volta.join(",")} `
  const marks: { at: number; sp: [number, number] }[] = []
  const words: string[] = []
  items.forEach((item, k) => {
    const prev = k > 0 ? items[k - 1].piece : undefined
    const { piece } = item
    const explicitBeam = prev && piece.beamGroup !== undefined && piece.beamGroup === prev.beamGroup && !prev.tie
    const startsGroup = explicitBeam ? false : (!prev || !prev.beamable || Boolean(prev.tie) ||
      !piece.beamable || Boolean(piece.chord) || atBeat(item.pos, beat))
    if (startsGroup && text.length > 0 && !text.endsWith(" ")) text += " "
    if (piece.annotations) for (const note of piece.annotations) text += note
    if (piece.decorations) for (const deco of piece.decorations) text += `!${deco}!`
    if (piece.dot) text += "."
    if (piece.chord) text += piece.chord + " "
    if (item.sp) marks.push({ at: text.length, sp: item.sp })
    // 连音线拆出的第二段沿用前一个词（`_`）；器乐音写 `*`（无词、不延音），其余按槽写词/`_`/`-`
    if (piece.head !== "z") {
      words.push(item.first ? (item.singable === false ? "*" : lyricToken(item.word)) : "_")
    }
    if (piece.tuplet) text += piece.tuplet
    if (piece.graces) text += piece.graces
    text += piece.head + durToken(piece.dur)
    if (piece.postDecorations) for (const deco of piece.postDecorations) text += `!${deco}!`
    // 事件内/拍边界拆出的段：`C3- C/2`、`C/2- C/2`（杠跨不过连音线，下一段自然另起一组）
    if (piece.tie) text += "-"
    else if (item.barTie) text += " -"
  })
  return { text: text + " " + endToken, marks, words }
}

/** 声部正文：按小节输出，遇中途变拍/转调插行内声明。
 *  同时把每个音符的字符偏移记下来（相对正文行），供 `scoreToAbc` 换成全局偏移 */
function voiceBody(voice: AbcVoice, scoreMeter: [number, number], scoreKey: KeyInfo,
                   useChords: boolean, voiceIndex: number, out: string[],
                   marks: { line: number; at: number; voice: number; sp: [number, number] }[]): void {
  let lastMeter = scoreMeter
  let lastKey = scoreKey
  const bars: BarText[] = []
  let hasLyric = false
  for (const bar of voice.bars) {
    const atoms: BarAtom[] = []
    if (bar.meter && (bar.meter[0] !== lastMeter[0] || bar.meter[1] !== lastMeter[1])) {
      atoms.push({ directive: `[M:${bar.meter[0]}/${bar.meter[1]}]` })
      lastMeter = bar.meter
    }
    const barKey = bar.key ?? lastKey
    if (keyToAbc(barKey) !== keyToAbc(lastKey)) {
      atoms.push({ directive: `[K:${keyToAbc(barKey)}]` })
      lastKey = barKey
    }
    const beat = beatDuration(lastMeter)
    bar.events.forEach((ev) => {
      if (ev.kind === "note" && ev.lyric !== undefined) hasLyric = true
      atoms.push({
        pieces: evPieces(ev, barKey, useChords, beat), sp: ev.sp,
        tieNext: Boolean(ev.tieToNext), word: ev.kind === "note" ? ev.lyric : undefined,
        singable: ev.kind === "note" ? ev.singable : undefined,
      })
    })
    const wrote = writeBar(
      atoms,
      beat,
      BAR_TOKEN[bar.barType] ?? "|",
      bar.startType ? (BAR_TOKEN[bar.startType] ?? "") : "",
      bar.volta,
    )
    // 空小节也要占位，否则小节数会变少
    bars.push({ text: wrote.text, marks: wrote.marks, words: wrote.words })
  }
  // 每行 4 小节，便于阅读（abcjs 会按版面重排）
  for (let i = 0; i < bars.length; i += 4) {
    let line = ""
    const lineMarks: { at: number; sp: [number, number] }[] = []
    const lineWords: string[] = []
    bars.slice(i, i + 4).forEach((bar, k) => {
      if (k > 0) line += " "
      for (const m of bar.marks) lineMarks.push({ at: line.length + m.at, sp: m.sp })
      for (const w of bar.words) lineWords.push(w)
      line += bar.text
    })
    const lineIndex = out.length
    out.push(line)
    // 歌词行紧跟乐谱行（`w:` 的空白有排版含义，逐词一个空格）；整条声部没词就不写，
    // 产物与从前逐字一致。一行里一个发声音都没有（前奏的空小节）也不写——
    // 空 `w:` 会让 abcjs 在那里留一行词高，把第一句字往下顶。
    if (hasLyric && lineWords.length > 0) out.push(`w: ${lineWords.join(" ")}`)
    for (const m of lineMarks) marks.push({ line: lineIndex, at: m.at, voice: voiceIndex, sp: m.sp })
  }
}

export interface ToAbcResult {
  abc: string
  /** 实际导出的声部名 */
  voices: string[]
  /** 音符字符位（ABC 里的偏移）→ 脚本区间；`AbcEvent.sp` 缺失时为空 */
  map: AbcSourceMark[]
}

/** ABC 的 `name="..."` 只能单行：显示名里的引号/换行压成空格 */
function abcName(s: string): string {
  return String(s).replace(/["\\\r\n\t]/g, " ").replace(/\s+/g, " ").trim()
}

/**
 * 声部谱号：低音乐器必须用低音谱号，否则像大提琴 D3/G2 这种音域会被写成一大排下加线。
 * 优先认乐器/声部名（大提琴、低音提琴、大管、男低音…），认不出再按音域兜底：
 * 中位音高低于 G3（55）→ 低音谱号；Viola 用中音谱号；其余高音谱号。
 */
function clefOf(voice: AbcVoice): string {
  const label = `${voice.name} ${voice.display ?? ""}`
  if (/violoncello|cello|contrabass|double\s*bass|bass|tuba|bassoon|大提琴|低音|巴松/i.test(label)) return "bass"
  if (/viola|中提琴/i.test(label)) return "alto"
  const pitches: number[] = []
  for (const bar of voice.bars)
    for (const ev of bar.events) if (ev.kind === "note" && ev.midi !== null) pitches.push(ev.midi)
  if (pitches.length === 0) return "treble"
  pitches.sort((a, b) => a - b)
  return pitches[Math.floor(pitches.length / 2)] < 55 ? "bass" : "treble"
}

export function scoreToAbc(score: AbcScore, options: ToAbcOptions = {}): ToAbcResult {
  const meter = options.meter ?? score.meter
  const bpm = options.bpm === undefined ? score.bpm : options.bpm
  const useChords = options.chords !== false

  let picked = score.voices.filter((v) => v.noteCount > 0)
  if (options.voices && options.voices.length > 0) {
    const wanted = new Set(options.voices.map((n) => n.toLowerCase()))
    const filtered = picked.filter((v) => wanted.has(v.name.toLowerCase()))
    if (filtered.length > 0) picked = filtered
  }
  if (picked.length === 0) picked = score.voices.slice(0, 1)

  const head: string[] = ["X:1"]
  head.push(`T:${options.title ?? score.title ?? ""}`)
  head.push(`M:${meter[0]}/${meter[1]}`)
  head.push("L:1/4")
  if (bpm && Number.isFinite(bpm)) head.push(`Q:1/4=${Math.round(bpm)}`)
  if (picked.length > 1) {
    for (const v of picked) {
      // 声部 id 保持 V1/V2（不放空格），真实乐器名放 name=，abcjs 会标在谱表左侧
      const label = v.display ? ` name="${abcName(v.display)}"` : ""
      head.push(`V:${v.name} clef=${clefOf(v)}${label}`)
    }
    // 多声部必须编组：不加 %%score 时 abcjs 只是把几条谱表叠在一起，没有括号、不像总谱。
    // 方括号 = 括号组（共享小节线）；圆括号在 abcjs 里不画括号，{ } 是钢琴大谱表用的花括号。
    head.push(`%%score [${picked.map((v) => v.name).join(" ")}]`)
  }
  head.push(`K:${keyToAbc(score.key)}`)

  const body: string[] = []
  const bodyMarks: { line: number; at: number; voice: number; sp: [number, number] }[] = []
  picked.forEach((v, voiceIndex) => {
    if (picked.length > 1) body.push(`V:${v.name}`)
    voiceBody(v, meter, score.key, useChords, voiceIndex, body, bodyMarks)
  })

  // 注意：ABC 里**空行表示「一首曲子结束」**，头部与正文之间、声部之间都不能留空行，
  // 否则 abcjs 会报 `ABC contains no music to render`（这条踩过一次）。
  const abc = [...head, ...body].join("\n").trimEnd() + "\n"

  // 正文行的行首偏移（头部 + 1 个换行后开始），把行内偏移换成整份 ABC 的偏移
  const lineStart: number[] = []
  let offset = head.join("\n").length + 1
  for (const line of body) {
    lineStart.push(offset)
    offset += line.length + 1
  }
  const map = bodyMarks
    .map((m) => ({ at: lineStart[m.line] + m.at, voice: m.voice, sp: m.sp }))
    .sort((a, b) => a.at - b.at)

  return { abc, voices: picked.map((v) => v.name), map }
}

/** 供测试：把一个事件渲染成 ABC 记号（单事件视角，四分=一拍、不掺拍边界拆分） */
export function abEventToken(ev: AbcEvent, key: KeyInfo, chords = true): string {
  const pieces = evPieces(ev, key, chords, frac(1, 1))
  let text = ""
  pieces.forEach((piece) => {
    if (piece.annotations) for (const note of piece.annotations) text += note
    if (piece.decorations) for (const deco of piece.decorations) text += `!${deco}!`
    if (piece.dot) text += "."
    if (piece.chord) text += piece.chord + " "
    if (piece.tuplet) text += piece.tuplet
    if (piece.graces) text += piece.graces
    text += piece.head + durToken(piece.dur)
    if (piece.postDecorations) for (const deco of piece.postDecorations) text += `!${deco}!`
    if (piece.tie) text += " -"
    text += " "
  })
  return text.trimEnd()
}

export { frac }

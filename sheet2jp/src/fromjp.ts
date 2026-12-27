/**
 * 从 jpFun 脚本（.jp）构造 `AbcScore` —— 让五线谱跟着编辑后的简谱走。
 *
 * 语义都由 jpFun 的 lowering 提供，这里只做搬运，不重新解释简谱：
 *   音高  `resolvedMidi`（已按调号展开成绝对 MIDI）
 *   时值  `T`（单位四分音符）；增时线 `-` 并进前一个音
 *   小节  `BarTemporalNode` 的时间点（每个 `|` 的落点 = 上一小节结束）
 *   连音  `TieLayoutAttachment.endPoints`
 *   声部  按 `track` 对象分组
 *
 * 拿到 AbcScore 后五线谱复用 `toabc.ts` + `render_staff.py`，不引入新渲染器。
 */
import { compileScore } from "jpfun"
import { pluginFunctions } from "./plugin.ts"
import { layoutNodes } from "./jpfun-layout.ts"
import { beatOf, buildBarGrid, findVoiceBlocks } from "./webbars.ts"
import { keyToAbc } from "./toabc.ts"
import { add, frac, type Fraction } from "./fraction.ts"
import {
  parseKey,
  spellPitch,
  type AbcBar,
  type AbcEvent,
  type AbcScore,
  type AbcVoice,
  type KeyInfo,
} from "./abc.ts"

const ZERO: Fraction = frac(0, 1)
const DEFAULT_METER: [number, number] = [4, 4]

const asFrac = (value: unknown): Fraction => {
  const v = value as { numerator?: number; denominator?: number } | null
  if (!v || !Number.isFinite(v.numerator) || !Number.isFinite(v.denominator) || v.denominator === 0) {
    return ZERO
  }
  return frac(v.numerator!, v.denominator!)
}

const cmp = (a: Fraction, b: Fraction): number => a.num * b.den - b.num * a.den
const toNumber = (a: Fraction): number => a.num / a.den

/** jpFun AST 节点在脚本里的字符区间（网页端定位用）；没有就返回 undefined */
function sourceSpanOf(node: any): [number, number] | undefined {
  const span = node?.ast?.sourceSpan
  const start = Number(span?.start)
  const end = Number(span?.end)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return undefined
  return [start, end]
}

/** 和弦标注：`Dm`、`Fmaj7`、`Gsus4`、`D/3` 这类以 A–G 开头的短标记。
 *  只认已知的修饰词，`N`（无和弦）和 `主歌`/`Chorus` 这类段落文字不会命中。 */
const looksLikeChord = (text: string): boolean =>
  /^[A-G][#b]?(?:maj|min|dim|aug|sus|add|m|M|°|ø|\+|\d|[#b]|\/)*$/.test(text.trim())

interface RawEvent {
  t: Fraction
  dur: Fraction
  kind: "note" | "rest"
  midi: number | null
  chords: string[]
  dash: boolean
  order: number
  node: unknown
  sp?: [number, number]
  tieToNext?: boolean
  written?: { degree: number; accidental: number; octave: number }
  /** 这个音在 `L:` 里占的那个歌词槽 */
  lyric?: string
  decorations: string[]
  postDecorations: string[]
  annotations: string[]
  graces: number[]
  arpeggio?: "up" | "down"
  /** 和弦里其余的绝对音高 */
  chordMidis: number[]
  tuplet?: { p: number; q: number; r: number }
  tupletStart?: boolean
  writtenDur?: Fraction
  beamGroup?: number
}

/** 零时长的 `$记号` 落在时间游标上，jpFun 把它画在前一个音的右上方——这里照同一判据挂到前一个事件 */
interface SymbolMark {
  t: Fraction
  order: number
  track: unknown
  name: string
}

/** 文字节点（`@sec` / `@chord` / `@text`）：画在所在时间列的左缘，属于后面那个音 */
interface TextMark {
  t: Fraction
  order: number
  track: unknown
  lines: string[]
}

/**
 * jpFun `$记号` → abcjs 装饰记号。文字类近似（`trem.` / `To Coda`）走标注，
 * `staccato` 是 abcjs 的 `.` 前缀而不是 `!…!`。
 */
function symbolMark(name: string): { decorations: string[]; annotations: string[]; dot: boolean } {
  const key = name.toLowerCase()
  const plain = (decorations: string[] = [], annotations: string[] = [], dot = false) => ({ decorations, annotations, dot })
  if (/^p+$/.test(key) || /^f+$/.test(key) || key === "mp" || key === "mf") return plain([key])
  if (/^tr\+*$/.test(key)) return plain(["trill"])
  switch (key) {
    case "prall": return plain(["pralltriller"])
    case "mordent": return plain(["mordent"])
    case "turn": return plain(["turn"])
    case "iturn": return plain(["turn"])
    case "accent": return plain(["accent"])
    case "marcato": return plain(["marcato"])
    case "tenuto": return plain(["tenuto"])
    case "fermata": return plain(["fermata"])
    case "staccato": return plain([], [], true)
    case "harmonic": return plain(["0"])
    case "wheel": return plain([], ["trem."])
    case "dc": return plain(["D.C."])
    case "ds": return plain(["D.S."])
    case "segno": return plain(["segno"])
    case "fine": return plain(["fine"])
    case "coda": return plain(["coda"])
    case "tocoda": return plain([], ["To Coda"])
    default: return plain()
  }
}

/** 八度括线的文字近似（abcjs 不支持 `!8va(!`）：正数 va，负数 vb */
function ottavaLabel(shift: number): string {
  if (shift === 1) return "8va"
  if (shift === -1) return "8vb"
  if (shift === 2) return "15ma"
  if (shift === -2) return "15mb"
  return shift > 0 ? `${shift * 8}va` : `${-shift * 8}vb`
}


/**
 * `L:` 的词表摊成「AST 节点 → 词」。
 *
 * 占槽的顺序由 jpFun 定（有 `ports.lyric` 的谱面节点，按声部内出现顺序吃
 * `VoiceFunction.lyrics` 的 tokens：音符与写在谱面上的休止各吃一个，
 * 增时线/小节线/`@rest(n)` 不吃）。所以这里不重算顺序，只照抄它的判据。
 * `@up({1'}, @text("Dm"))` 那种折音：占槽的是外面那个节点，真正发声的音在
 * 里面的 `NoteFunction` 上，两个都登记，才能和音符事件对上。
 */
function lyricWordsByNode(compiled: any): Map<unknown, string> {
  const out = new Map<unknown, string>()
  const cursor = new Map<unknown, number>()
  const typeName = (node: any): string => String(node?.constructor?.name ?? "").replace(/^_/, "")
  const firstNote = (node: any, depth = 0): any => {
    if (!node || typeof node !== "object" || depth > 4) return undefined
    if (typeName(node) === "NoteNode") return node
    for (const key of ["content", "members", "children"]) {
      const kids = node[key]
      if (!Array.isArray(kids)) continue
      for (const child of kids) {
        const hit = firstNote(child, depth + 1)
        if (hit) return hit
      }
    }
    return undefined
  }
  for (const o of layoutNodes(compiled)) {
    if (!o?.ports || !("lyric" in o.ports) || !o.ast) continue
    // 声部节点靠「有没有 lyrics 数组」认，不拼类名（esbuild 打包会把类名改成 `_VoiceFunction`）
    let fn = o.ast
    while (fn && !Array.isArray(fn.lyrics)) fn = fn.parent
    // 一个槽是富文本 runs（`LyricSlot = RichTextRun[] | null`），拼回文字才是那个词；
    // null 是被 `{词@@}` 跨槽覆盖的后续槽，占位但不给字，不能塌掉否则后面全体错位
    const tokens: string[] = fn
      ? fn.lyrics.flatMap((l: any) => (Array.isArray(l?.tokens)
          ? l.tokens.map((slot: any) => (slot ?? []).map((r: any) => r?.text ?? "").join(""))
          : []))
      : []
    if (tokens.length === 0) continue
    const i = cursor.get(fn) ?? 0
    cursor.set(fn, i + 1)
    const word = tokens[i]
    if (word === undefined) continue
    out.set(o.ast, word)
    const inner = firstNote(o.ast)
    if (inner && inner !== o.ast) out.set(inner, word)
  }
  return out
}

/** jpFun 音符节点上的原样写法：`name` = 音级，`acc` = 升降号串，`octave` = 八度点（, = -1） */
function writtenOf(node: any): { degree: number; accidental: number; octave: number } | undefined {
  const degree = Number(node?.name)
  if (!Number.isInteger(degree) || degree < 1 || degree > 7) return undefined
  const acc = String(node?.acc ?? "")
  const accidental = (acc.match(/#/g) ?? []).length - (acc.match(/b/g) ?? []).length
  const octave = Number(node?.octave)
  return { degree, accidental, octave: Number.isFinite(octave) ? Math.round(octave) : 0 }
}

interface RawVoice {
  track: unknown
  events: RawEvent[]
}

interface MeterChange {
  t: Fraction
  meter: [number, number]
}

interface KeyChange {
  t: Fraction
  raw: string
}

interface BarLine {
  t: Fraction
  type: number
}

/** 多声部谱每个声部都会写一遍同一条小节线，合并时取「信息最多」的类型：
 *  3/4 同时出现＝左右反复 `:|:`；其余取较大值（5>4>3>2>1>0）。 */
function mergeBarType(a: number, b: number): number {
  if (a === b) return a
  if ((a === 3 && b === 4) || (a === 4 && b === 3)) return 5
  return Math.max(a, b)
}

/** 最后一个满足 `t <= at` 的变更；没有则用第一项（`@key` / `@meter` 通常就在 0） */
function changeAt<T extends { t: Fraction }>(list: T[], at: Fraction): T | null {
  let hit: T | null = null
  for (const item of list) if (cmp(item.t, at) <= 0) hit = item
  if (hit === null && list.length > 0 && cmp(list[0].t, ZERO) === 0) hit = list[0]
  return hit
}

/** 五线谱的调性底稿：两个 lab 都由调用方读文件、解析好（与和弦注入同一份解析结果） */
export interface StaffKeyInput {
  /** `key.lab` 的分段调性（起点秒 + 调） */
  keySegs?: { start: number; key: KeyInfo }[] | null
  /** `downbeat.lab` 每小节起点秒数；对不上就不按 lab 换调，只换起始调号 */
  downbeat?: number[] | null
}

const SIGNATURE_LETTERS = ["C", "D", "E", "F", "G", "A", "B"]

/** 调号相同＝谱面上一个升降号都不差（C 大调与 A 小调、F 大调与 D 小调都是这样） */
const sameSignature = (a: KeyInfo, b: KeyInfo): boolean =>
  SIGNATURE_LETTERS.every((letter) => (a.signature[letter] ?? 0) === (b.signature[letter] ?? 0))

/**
 * `key.lab` 的分段调性 → 拍位时间线。小节起点秒取自 `webbars.ts` 的网格（弱起往前错一位、
 * 整小节静音折叠还原都在那儿——折叠把小节线合并过，《星愿》57 对 76，按下标硬对会整首错开）。
 *
 * 段起点先按生成器同一判据吸附到 50ms 内最近的小节线（`fromlab.ts:439`）；吸不上的不丢，
 * 取「起点不早于它的第一小节」——生成器那边是保留原始秒数再按小节起点查，效果相同。
 * 谱面第一小节之前没有段时补一段，与生成器 `keyRows[0]` 兜默认调的写法一致（弱起小节就靠它）。
 */
function labKeyTimeline(source: string, compiled: ReturnType<typeof compileScore>,
                        input: StaffKeyInput | undefined, warnings: string[]): KeyChange[] | null {
  const segs = input?.keySegs
  if (!segs || segs.length === 0) return null
  // 多声部脚本每个块各写一遍小节线，不裁到一块里会把小节数算成两遍（全库 12 份是这种）
  const target = findVoiceBlocks(source)[0] ?? null
  const inBlock = (offset: number) => !target || (offset > target.start && offset < target.end)
  // lastSlotBeat 只数占槽节点：小节线节点也算拍位，但末尾静音小节没有槽，
  // 把结尾小节线当「最后一个槽」会让弱起曲 lab 少一行时 fitsLab 误判对不上。
  const slotBeats = layoutNodes(compiled)
    .filter((o: any) => o.ports && "lyric" in o.ports && o.ast?.sourceSpan && inBlock(o.ast.sourceSpan.start))
    .map((o) => beatOf(o.t))
    .filter((v) => Number.isFinite(v))
  const noteBeats = layoutNodes(compiled)
    .filter((o: any) => o.ast?.constructor?.name !== "BarNode" && o.ast?.sourceSpan && inBlock(o.ast.sourceSpan.start))
    .map((o) => beatOf(o.t))
    .filter((v) => Number.isFinite(v))
  const lastSlotBeat = slotBeats.length > 0
    ? Math.max(...slotBeats)
    : noteBeats.length > 0 ? Math.max(...noteBeats) : 0
  const grid = buildBarGrid({
    compiled, source, target, downbeat: input?.downbeat ?? null,
    lastSlotBeat,
  })
  if (!grid?.lab) {
    if (segs.length > 1) {
      warnings.push(`key.lab 有 ${segs.length} 段调性，但小节网格对不上 downbeat.lab，五线谱只按原调出调号`)
    }
    return null
  }
  const startBeat = (k: number) => frac(Math.round((k === 0 ? 0 : grid.barEnds[k - 1]) * 1e6), 1e6)
  const out: KeyChange[] = []
  for (const seg of segs) {
    if (!Number.isFinite(seg.start) || !seg.key) continue
    let beat: Fraction | null = null
    for (let k = 0; k <= grid.barEnds.length; k += 1) {
      const sec = grid.barStart(k)
      if (sec !== undefined && Math.abs(sec - seg.start) <= 0.05) { beat = startBeat(k); break }
    }
    if (beat === null) {
      for (let k = 0; k <= grid.barEnds.length; k += 1) {
        const sec = grid.barStart(k)
        if (sec !== undefined && sec >= seg.start) { beat = startBeat(k); break }
      }
    }
    if (beat === null) continue // 段起点在谱面之后，这一段用不上
    out.push({ t: beat, raw: keyToAbc(seg.key) })
  }
  out.sort((a, b) => cmp(a.t, b.t))
  if (out.length === 0) return null
  if (cmp(out[0].t, ZERO) > 0) out.unshift({ t: ZERO, raw: out[0].raw })
  return out
}

/**
 * 固定调脚本的 `1=` 恒为 C，真调写在 `H.left: {@key(C) @meter(...) @text("（调性 X）")}`
 * （旧稿是单独的 `H.left: 原调 X` 一行），照 `1=` 出五线谱就是 `K:C` 加满谱临时记号。
 * 这里换回调性，中途转调按 `key.lab` 分段补上：
 * 固定调那支生成器不写 `@key`（`jpfun-source.ts:534` 的 directive 是 null），只留一个「转X调」
 * 标记，光换起始调会把转到别的调的段落钉死在原调上、每个音都写还原号（实测 14 首反而更糟）。
 *
 * 首调脚本一般不动，判据不认目录名只认谱面：它的 `1=` 已经是调号（小调写关系大调，调号相同），
 * 转调还自带 `@key`。整条时间线与脚本声明的调号逐段同调号就原样交回，所以 C 大调/A 小调的
 * 首调曲不会被改写成 `K:Am`。脚本漏写转调、`key.lab` 段数更多时才补行内 `[K:]`（音高不变）。
 *
 * 只改拼写与 `K:`、不改音高：音高取 `resolvedMidi`（已按 `1=` 展开成绝对 MIDI）。
 */
function realKeyTimeline(source: string, compiled: ReturnType<typeof compileScore>,
                         existing: KeyChange[], input: StaffKeyInput | undefined,
                         warnings: string[]): KeyChange[] {
  if (existing.length > 1) return [] // 脚本自己写了中途 `@key`，照它的
  const left = /^H\.left:.*?(?:原调|调性)\s*([A-G][#b]?m?)/m.exec(source)?.[1]
  if (!left) return []
  const declared = parseKey(changeAt(existing, ZERO)?.raw ?? "C", [])
  const timeline = labKeyTimeline(source, compiled, input, warnings) ?? [{ t: ZERO, raw: left }]
  // 转调谱（`·C大调` 之类）另存了一份：H.left 已换成目标调，key.lab 还是原调的。
  // 照 lab 换调会把几千个音都写成临时记号（《没那么简单·C大调》实测 2 → 488）。
  // 起点调号对不上就只认 H.left，转调段补不上，但不把谱面写坏。
  if (!sameSignature(parseKey(timeline[0].raw, []), parseKey(left, []))) return []
  return timeline.every((k) => sameSignature(parseKey(k.raw, []), declared)) ? [] : timeline
}

export function fromJp(source: string, warnings: string[] = [], keyInput?: StaffKeyInput): AbcScore | null {
  let compiled: ReturnType<typeof compileScore>
  try {
    compiled = compileScore(source, { functions: pluginFunctions })
  } catch (error) {
    warnings.push(`jpFun 编译失败：${error instanceof Error ? error.message : String(error)}`)
    return null
  }

  const errors = compiled.diagnostics.filter((d) => String((d as { severity?: string }).severity ?? "").includes("error"))
  for (const d of compiled.diagnostics) {
    const message = (d as { message?: string }).message ?? String(d)
    if (errors.includes(d)) warnings.push(`jpFun：${message}`)
  }

  const voicesByTrack = new Map<unknown, RawVoice>()
  const seen = new Set<unknown>()
  const lyricByNode = lyricWordsByNode(compiled)
  const barLines: BarLine[] = []
  /** jpFun 的 `N("**Violin I**")` 声部名，按轨道记；五线谱左侧要显示它，而不是 V1/V2 */
  const voiceNames = new Map<unknown, string>()
  const meters: MeterChange[] = []
  const keys: KeyChange[] = []
  const symbolMarks: SymbolMark[] = []
  const textMarks: TextMark[] = []
  const foldLabelMarks: { nodes: unknown[]; lines: string[] }[] = []
  const graceByHost = new Map<unknown, number[]>()
  const arpByHost = new Map<unknown, "up" | "down">()
  const arpByMember = new Map<unknown, "up" | "down">()
  const foldMembers = new Map<unknown, unknown[]>()
  const consumedTexts = new Set<unknown>()
  let bpm: number | null = null
  let postGraces = 0
  let trilledTails = 0
  let arpDownCount = 0
  let invertedTurns = 0

  const voiceOf = (track: unknown): RawVoice => {
    let voice = voicesByTrack.get(track)
    if (!voice) {
      voice = { track, events: [] }
      voicesByTrack.set(track, voice)
    }
    return voice
  }

  // 和弦/标注文本：0.9.0 之前挂在 `ast.lines`（一行一条），上游改成单个 `ast.text`（可含 `\n`）
  const textLines = (node: any): string[] => {
    const ast = node?.ast
    if (Array.isArray(ast?.lines)) return ast.lines.map((x: unknown) => String(x))
    return typeof ast?.text === "string" ? ast.text.split("\n") : []
  }

  // 先扫一遍 `@up({音}, @text("Dm"))`：和弦里的音也可能作为独立列被访问，
  // 文本必须提前挂到音符上，否则会和音符的访问顺序赛跑
  const foldTexts = new Map<unknown, string[]>()
  const preScanned = new Set<unknown>()
  const preScan = (node: any, texts: string[]): void => {
    if (!node || typeof node !== "object" || preScanned.has(node)) return
    preScanned.add(node)
    if (node.constructor?.name === "FoldTemporal") {
      const inner = [...texts]
      for (const member of node.members ?? []) {
        if (member?.constructor?.name === "TextTemporalNode") inner.push(...textLines(member))
      }
      for (const member of node.members ?? []) {
        if (member?.constructor?.name === "NoteTemporalNode") foldTexts.set(member, inner)
        preScan(member, inner)
      }
      return
    }
    for (const member of node.members ?? []) preScan(member, texts)
    for (const child of node.children ?? []) preScan(child, texts)
  }
  const lowering = compiled.lowering as any
  for (const column of lowering.columns ?? []) for (const node of column) preScan(node, [])

  /** 文字节点的祖先里有 `Head*`（`H.title` / `H.left` 之类）就不是谱面标注 */
  const isHeaderText = (node: any): boolean => {
    let parent = node?.ast?.parent
    let guard = 0
    while (parent && guard++ < 12) {
      if (String(parent.constructor?.name ?? "").includes("Head")) return true
      parent = parent.parent
    }
    return false
  }

  /** `@ruby` 是给简谱/配词用的小字，不进五线谱 */
  const isLyricSugar = (node: any): boolean => {
    const raw = node?.ast?.constructor?.def?.name
    const names = Array.isArray(raw) ? raw : [raw]
    return names.includes("ruby")
  }

  const walk = (node: any, texts: string[]): void => {
    if (!node || typeof node !== "object" || seen.has(node)) return
    seen.add(node)
    const name = node.constructor?.name ?? ""
    const t = node.t?.numerator !== undefined ? asFrac(node.t) : null

    if (name === "FoldTemporal") {
      // `@up({旋律音}, @text("Dm"))`：文本挂在和弦节点上，音符在 members 里
      const inner = [...texts]
      const members: unknown[] = []
      for (const member of node.members ?? []) {
        if (member?.constructor?.name === "TextTemporalNode") {
          // 折叠体里的和弦名算这一列的标注；段落名（@sec 并进 @up）仍要单独出字
          const lines = textLines(member)
          if (lines.some((line) => looksLikeChord(line.trim()))) {
            inner.push(...lines)
            consumedTexts.add(member)
          }
        } else if (member?.constructor?.name === "NoteTemporalNode") {
          members.push(member)
        }
      }
      foldMembers.set(node, members)
      for (const member of node.members ?? []) {
        if (member?.constructor?.name !== "TextTemporalNode") continue
        const lines = textLines(member).map((line) => line.trim()).filter((line) => line && !looksLikeChord(line))
        if (lines.length > 0) {
          foldLabelMarks.push({ nodes: members, lines })
          consumedTexts.add(member)
        }
      }
      const arp = arpByHost.get(node)
      if (arp) for (const member of members) arpByMember.set(member, arp)
      for (const member of node.members ?? []) walk(member, inner)
      return
    }

    if (name === "TextTemporalNode") {
      if (t && !consumedTexts.has(node) && !isHeaderText(node) && !isLyricSugar(node)) {
        const lines = textLines(node).filter((line) => line.trim().length > 0)
        if (lines.length > 0) {
          textMarks.push({ t, order: Number(node.order) || 0, track: node.track, lines })
        }
      }
      return
    }

    if (name === "SymbolTemporal" && t) {
      const mark = String(node.ast?.definition?.name ?? "")
      if (mark && /^tr\+/.test(mark)) trilledTails += 1
      if (mark) symbolMarks.push({ t, order: Number(node.order) || 0, track: node.track, name: mark })
      return
    }

    if (name === "GraceTemporal") {
      // 倚音不占位：真正的宿主音符在 `host` 里，得先记下音高再继续走宿主
      const graces: number[] = []
      for (const grace of node.graces ?? []) {
        if (typeof grace?.resolvedMidi === "number") graces.push(grace.resolvedMidi)
      }
      if (graces.length > 0 && node.host) {
        const list = graceByHost.get(node.host) ?? []
        list.push(...graces)
        graceByHost.set(node.host, list)
        if (String(node.ast?.side ?? node.side ?? "pre") === "post") postGraces += 1
      }
      if (node.host) walk(node.host, texts)
      return
    }

    if (name === "ArpeggioTemporal") {
      const dir = String(node.direction ?? node.ast?.direction ?? "up").toLowerCase() === "down" ? "down" : "up"
      if (dir === "down") arpDownCount += 1
      if (node.host) {
        arpByHost.set(node.host, dir)
        walk(node.host, texts)
      }
      return
    }

    if (name === "VoiceNameTemporal") {
      // `N("**Violin I**")`：jpFun 的声部名是 Markdown 粗体写法，去掉星号就是谱面左侧的名字
      const raw = String((node as { ast?: { name?: unknown } }).ast?.name ?? "").trim()
      const clean = raw.replace(/^\*+|\*+$/g, "").trim()
      if (clean && node.track && !voiceNames.has(node.track)) voiceNames.set(node.track, clean)
      return
    }

    if (name === "NoteTemporalNode" && t) {
      const midi = typeof node.resolvedMidi === "number" ? (node.resolvedMidi as number) : null
      voiceOf(node.track).events.push({
        t,
        dur: asFrac(node.T),
        kind: midi === null ? "rest" : "note",
        midi,
        chords: (foldTexts.get(node) ?? texts).filter(looksLikeChord).slice(0, 1),
        dash: false,
        order: Number(node.order) || 0,
        node,
        sp: sourceSpanOf(node),
        written: midi === null ? undefined : writtenOf(node),
        lyric: lyricByNode.get(node.ast),
        decorations: [],
        postDecorations: [],
        annotations: [],
        graces: graceByHost.get(node) ?? [],
        arpeggio: arpByMember.get(node),
        chordMidis: [],
      })
      return
    }

    if (name === "DashTemporalNode" && t) {
      voiceOf(node.track).events.push({
        t,
        dur: asFrac(node.T),
        kind: "rest",
        midi: null,
        chords: [],
        dash: true,
        order: Number(node.order) || 0,
        node,
        sp: sourceSpanOf(node),
        decorations: [],
        postDecorations: [],
        annotations: [],
        graces: [],
        chordMidis: [],
      })
      return
    }

    if (name.endsWith("BarTemporalNode") && t) {
      barLines.push({ t, type: Number(node.ast?.type) || 0 })
      return
    }

    if (name === "MeterTemporal" && t) {
      const num = Number(node.ast?.numerator)
      const den = Number(node.ast?.denominator)
      if (num > 0 && den > 0) meters.push({ t, meter: [num, den] })
      return
    }

    if (name === "KeyTemporalNode" && t) {
      // jpFun 把调号拆成 `tonality`（含升降号，可能带八度如 `Eb4`）与 `displayName`/`displayAcc`
      // 两个显示字段；只取 displayName 会把 `F#` 读成 `F`、`Eb` 读成 `E`，整首按错调拼音名。
      const tonality = String(node.ast?.tonality ?? "").replace(/[0-9,']+$/, "")
      const display = typeof node.ast?.displayName === "string" ? node.ast.displayName.trim() : ""
      const acc = typeof node.ast?.displayAcc === "string" ? node.ast.displayAcc.trim() : ""
      const raw = tonality || (display ? display + (/[#b]$/.test(display) ? "" : acc) : "")
      if (raw) keys.push({ t, raw })
      return
    }

    if (name === "TempoTemporalNode") {
      const value = Number(node.ast?.bpm)
      if (bpm === null && Number.isFinite(value) && value > 0) bpm = value
      return
    }

    for (const member of node.members ?? []) walk(member, texts)
    for (const child of node.children ?? []) walk(child, texts)
  }

  for (const column of lowering.columns ?? []) for (const node of column) walk(node, [])

  // 增时线并进前一个音；同一时间点的音合成和弦（@up 折叠体 / @arp）
  const merged = new Map<unknown, RawEvent[]>()
  const nodeToEvent = new Map<unknown, RawEvent>()
  for (const voice of voicesByTrack.values()) {
    voice.events.sort((a, b) => cmp(a.t, b.t) || a.order - b.order)
    const out: RawEvent[] = []
    for (const event of voice.events) {
      if (event.dash) {
        const prev = out[out.length - 1]
        if (prev) {
          prev.dur = add(prev.dur, event.dur)
          if (event.node) nodeToEvent.set(event.node, prev)
        } else warnings.push("增时线前面没有可延续的音，已忽略")
        continue
      }
      const last = out[out.length - 1]
      if (last && cmp(last.t, event.t) === 0) {
        if (last.kind === "note" && event.kind === "note" && event.midi !== null) {
          last.chordMidis.push(event.midi)
          if (event.arpeggio) last.arpeggio = event.arpeggio
          if (event.node) nodeToEvent.set(event.node, last)
        }
        continue
      }
      if (toNumber(event.dur) <= 0) continue
      out.push(event)
      if (event.node) nodeToEvent.set(event.node, event)
    }
    merged.set(voice.track, out)
  }

  // 折叠体里的段落名（`@up({音}, @chord("C"), @sec("主歌"))`）跟着宿主音走：
  // 它的 order 在宿主之后，按「后一个音」的规则会飘到下一列去
  for (const mark of foldLabelMarks) {
    let target: RawEvent | undefined
    for (const node of mark.nodes) {
      target = nodeToEvent.get(node)
      if (target) break
    }
    if (target) target.annotations.push(...mark.lines)
  }

  // `$记号` / 文字标注落到具体事件上：记号跟前一个音，标注跟所在列的后面那个音
  const fallbackTrack = [...merged.keys()][0]
  for (const mark of symbolMarks) {
    const events = merged.get(mark.track) ?? (merged.size === 1 ? merged.get(fallbackTrack) : undefined)
    if (!events || events.length === 0) continue
    let target: RawEvent | undefined
    for (const ev of events) {
      if (cmp(ev.t, mark.t) < 0 || (cmp(ev.t, mark.t) === 0 && ev.order < mark.order)) target = ev
      else break
    }
    if (!target) target = events.find((ev) => cmp(ev.t, mark.t) >= 0)
    if (!target) target = events[events.length - 1]
    if (!target) continue
    const deco = symbolMark(mark.name)
    if (mark.name.toLowerCase() === "iturn") invertedTurns += 1
    target.decorations.push(...deco.decorations)
    target.annotations.push(...deco.annotations)
    if (deco.dot) target.decorations.push(".")
  }

  for (const mark of textMarks) {
    const events = merged.get(mark.track) ?? (merged.size === 1 ? merged.get(fallbackTrack) : undefined)
    if (!events || events.length === 0) continue
    let target = events.find((ev) => cmp(ev.t, mark.t) === 0 && ev.order > mark.order)
      ?? events.find((ev) => cmp(ev.t, mark.t) > 0)
      ?? events[events.length - 1]
    for (const line of mark.lines) {
      const text = line.trim()
      if (!text) continue
      if (looksLikeChord(text)) target.chords.push(text)
      else target.annotations.push(text)
    }
  }

  /** 端点节点 → 事件：和弦折叠体会把成员音并到一个事件上，端点也可能是折叠体本身 */
  const eventOf = (node: unknown): RawEvent | undefined => {
    const direct = nodeToEvent.get(node)
    if (direct) return direct
    for (const member of foldMembers.get(node) ?? []) {
      const hit = nodeToEvent.get(member)
      if (hit) return hit
    }
    return undefined
  }

  // 连音：端点两两配对，标记较早的那个音
  for (const attachment of lowering.attachments ?? []) {
    if (attachment?.constructor?.name !== "TieLayoutAttachment") continue
    const points: unknown[] = attachment.endPoints ?? []
    for (let i = 0; i + 1 < points.length; i += 1) {
      const a = eventOf(points[i])
      const b = eventOf(points[i + 1])
      if (!a || !b || a === b) continue
      const [first, second] = cmp(a.t, b.t) <= 0 ? [a, b] : [b, a]
      if (first.kind === "note" && second.kind === "note") first.tieToNext = true
    }
  }

  /** jpFun 的 tuplet 把时值乘了 normal/actual；ABC 会再乘回去，所以书写时值要先还原 */
  const tupletNormal = (node: unknown): number => {
    let parent = (node as any)?.ast?.parent
    let guard = 0
    while (parent && guard++ < 12) {
      if (parent.constructor?.name === "TupletNode") {
        const normal = Number(parent.normal)
        if (Number.isFinite(normal) && normal > 0) return normal
      }
      parent = parent.parent
    }
    return 0
  }

  const approximated = new Set<string>()
  const noteApprox = (text: string): void => { approximated.add(text) }
  const voltaRanges: { from: RawEvent; to: RawEvent; passes: number[] }[] = []
  let beamGroupSeq = 0

  for (const attachment of lowering.attachments ?? []) {
    const kind = attachment?.constructor?.name
    if (kind === "DynAttachment") {
      // jpFun 2.1 起 DynAttachment 与其它关系型附件统一用 endPoints；旧版是 fromHost / toHost
      const [fromHost, toHost] = attachment.endPoints ?? []
      const from = eventOf(fromHost)
      const to = eventOf(toHost)
      if (!from || !to || from === to) continue
      const strong = Number(attachment.dv ?? attachment.ast?.dv) >= 0
      from.decorations.push(strong ? "crescendo(" : "diminuendo(")
      to.postDecorations.push(strong ? "crescendo)" : "diminuendo)")
      continue
    }
    if (kind === "GlissAttachment") {
      const [a, b] = attachment.endPoints ?? []
      const first = eventOf(a)
      const second = eventOf(b)
      const to = first && second ? (cmp(first.t, second.t) <= 0 ? second : first) : undefined
      if (to) {
        to.annotations.push("gliss.")
        noteApprox("滑音线改用 `gliss.` 文字标注（abcjs 不支持滑音线）")
      }
      continue
    }
    if (kind === "SlideAttachment") {
      const host = eventOf(attachment.endPoints?.[0] ?? attachment.host)
      if (host) {
        host.annotations.push("gliss.")
        noteApprox("滑音线改用 `gliss.` 文字标注（abcjs 不支持滑音线）")
      }
      continue
    }
    if (kind === "OttavaAttachment") {
      const [a, b] = attachment.endPoints ?? []
      const first = eventOf(a)
      const last = eventOf(b)
      const shift = Number(attachment.ast?.shift)
      if (first && last && Number.isFinite(shift) && shift !== 0) {
        first.annotations.push(ottavaLabel(shift))
        last.annotations.push("loco")
        noteApprox("八度记号改用 `8va`/`loco` 文字标注（abcjs 不支持八度括线）")
      }
      continue
    }
    if (kind === "VoltaAttachment") {
      const from = eventOf(attachment.from)
      const to = eventOf(attachment.to)
      const passes = (attachment.ast?.passes ?? []).map(Number).filter((n: number) => Number.isFinite(n) && n > 0)
      if (from && to && passes.length > 0) voltaRanges.push({ from, to, passes })
      continue
    }
    if (kind === "BeamLayoutAttachment" && attachment.explicit) {
      const targets = [...new Set((attachment.endPoints ?? []).map(eventOf).filter(Boolean))] as RawEvent[]
      if (targets.length < 2) continue
      const group = ++beamGroupSeq
      for (const target of targets) target.beamGroup = group
      continue
    }
    if (kind === "TremoloAttachment") {
      const nodes = [...(attachment.nodes ?? []), ...(attachment.endPoints ?? [])]
      const targets = [...new Set(nodes.map(eventOf).filter(Boolean))] as RawEvent[]
      const target = targets.find((ev) => ev.kind === "note") ?? targets[0]
      if (target) {
        target.annotations.push("trem.")
        noteApprox("震音改用 `trem.` 文字标注（abcjs 不支持震音记号）")
      }
      continue
    }
    if (kind === "TupletLayoutAttachment") {
      const endpoints: unknown[] = attachment.endPoints ?? []
      const events: RawEvent[] = []
      for (const node of endpoints) {
        const ev = eventOf(node)
        if (ev && !events.includes(ev)) events.push(ev)
      }
      if (events.length === 0) continue
      const actual = Number(attachment.actual) || events.length
      const normal = tupletNormal(endpoints[0]) || events.length
      const r = events.length
      events.forEach((ev, i) => {
        ev.tuplet = { p: actual, q: normal, r }
        ev.tupletStart = i === 0
        ev.writtenDur = frac(ev.dur.num * actual, ev.dur.den * normal)
      })
      continue
    }
  }

  for (const text of approximated) warnings.push(text)
  if (arpDownCount > 0) warnings.push(`有 ${arpDownCount} 处向下琶音，ABC 只有向上琶音记号，已按向上记谱`)
  if (invertedTurns > 0) warnings.push(`有 ${invertedTurns} 处回音，abcjs 画不出反向回音，已按普通回音记谱`)
  if (postGraces > 0) warnings.push(`有 ${postGraces} 处后倚音，ABC 没有后倚音写法，已按前倚音记谱`)
  if (trilledTails > 0) warnings.push(`有 ${trilledTails} 处带波浪尾的颤音，五线谱只画普通颤音记号`)

  // 小节线是共用网格：4 个声部各写一遍 `|`/`:|` 时，同一时刻会有 4 条重复记录。
  // 不合并的话每小节会被拆成 N 个空小节，反复线也跟着复制成 `:| :| :| :|`。
  const mergedBars = new Map<string, BarLine>()
  for (const line of barLines) {
    const key = `${line.t.num}/${line.t.den}` // Fraction 已约分，等价时间必同键
    const prev = mergedBars.get(key)
    if (prev) prev.type = mergeBarType(prev.type, line.type)
    else mergedBars.set(key, { t: line.t, type: line.type })
  }
  const sortedBars = [...mergedBars.values()].sort((a, b) => cmp(a.t, b.t))
  const sortedMeters = [...meters].sort((a, b) => cmp(a.t, b.t))
  const sortedKeys = [...keys].sort((a, b) => cmp(a.t, b.t))
  const realKeys = realKeyTimeline(source, compiled, sortedKeys, keyInput, warnings)
  const keyTimeline = realKeys.length > 0 ? realKeys : sortedKeys

  const keyCache = new Map<string, KeyInfo>()
  const keyAt = (at: Fraction): KeyInfo => {
    const raw = changeAt(keyTimeline, at)?.raw ?? "C"
    let key = keyCache.get(raw)
    if (!key) {
      key = parseKey(raw, warnings)
      keyCache.set(raw, key)
    }
    return key
  }
  const meterAt = (at: Fraction): [number, number] => changeAt(sortedMeters, at)?.meter ?? DEFAULT_METER

  // 落在 t=0 的小节线只是「开头画什么」，不是上一小节的终点；否则会凭空多一个空小节
  const opening = sortedBars.length > 0 && cmp(sortedBars[0].t, ZERO) === 0 ? sortedBars[0] : null
  const endLines = opening ? sortedBars.slice(1) : sortedBars
  const barIndexOf = (t: Fraction): number => {
    let count = 0
    for (const line of endLines) {
      if (cmp(line.t, t) <= 0) count += 1
      else break
    }
    return count
  }

  const voices: AbcVoice[] = []
  const lastLineT = endLines.length > 0 ? endLines[endLines.length - 1].t : null
  const hasTail = [...merged.values()].some((events) =>
    events.some((event) => lastLineT === null || cmp(event.t, lastLineT) > 0))
  const barCount = Math.max(endLines.length + (hasTail ? 1 : 0), 1)
  const assigned = new Map<unknown, Map<number, RawEvent[]>>()
  for (const [track, events] of merged) {
    const byBar = new Map<number, RawEvent[]>()
    for (const event of events) {
      const index = barIndexOf(event.t)
      const list = byBar.get(index) ?? []
      list.push(event)
      byBar.set(index, list)
    }
    assigned.set(track, byBar)
  }

  let index = 1
  const orderedTracks = [...merged.entries()].sort((a, b) => {
    const at = a[1][0]?.t ?? ZERO
    const bt = b[1][0]?.t ?? ZERO
    return cmp(at, bt)
  })
  for (const [track, events] of orderedTracks) {
    const byBar = assigned.get(track)!
    const bars: AbcBar[] = []
    let noteCount = 0
    for (let bar = 0; bar < barCount; bar += 1) {
      const start = bar === 0 ? ZERO : endLines[bar - 1].t
      const barKey = keyAt(start)
      const barEvents: AbcEvent[] = []
      for (const raw of byBar.get(bar) ?? []) {
        const event: AbcEvent = {
          kind: raw.kind,
          midi: raw.midi,
          letter: null,
          accidental: 0,
          explicitAcc: false,
          octave: 0,
          dur: raw.dur,
          chords: raw.chords,
          key: barKey,
          sp: raw.sp,
          written: raw.written,
          lyric: raw.kind === "note" ? raw.lyric : undefined,
        }
        if (raw.decorations.length > 0) event.decorations = [...raw.decorations]
        if (raw.postDecorations.length > 0) event.postDecorations = [...raw.postDecorations]
        if (raw.annotations.length > 0) event.annotations = [...raw.annotations]
        if (raw.graces.length > 0) event.graces = [...raw.graces]
        if (raw.chordMidis.length > 0) event.chordMidis = [...raw.chordMidis]
        if (raw.arpeggio) event.arpeggio = raw.arpeggio
        if (raw.tuplet) event.tuplet = raw.tuplet
        if (raw.tupletStart) event.tupletStart = true
        if (raw.writtenDur) event.writtenDur = raw.writtenDur
        if (raw.beamGroup !== undefined) event.beamGroup = raw.beamGroup
        if (raw.kind === "note" && raw.midi !== null) {
          const spelled = spellPitch(raw.midi, barKey)
          event.letter = spelled.letter
          event.accidental = spelled.accidental
          event.octave = spelled.octave
          event.explicitAcc = true
          noteCount += 1
        }
        if (raw.tieToNext) event.tieToNext = true
        barEvents.push(event)
      }
      const endQN = endLines[bar]?.t
      bars.push({
        index: bar,
        barType: bar < endLines.length ? endLines[bar].type : 0,
        startType: bar === 0 ? (opening?.type ?? 0) : 0,
        events: barEvents,
        meter: meterAt(start),
        key: barKey,
        // 小节线的落点就是这一小节的实际长度（弱起短、没写满短）；最后一小节没有下一条线，不填
        lengthQN: endQN ? endQN.num / endQN.den - start.num / start.den : undefined,
      })
    }
    const name = orderedTracks.length === 1 ? "Melody" : `V${index}`
    const display = orderedTracks.length > 1 ? (voiceNames.get(track) || "") : ""
    index += 1
    voices.push({ name, display, bars, noteCount })
  }

  // 反复房号 `[1` / `[1,2` 写在反复段的第一个小节上
  for (const range of voltaRanges) {
    const fromBar = barIndexOf(range.from.t)
    for (const voice of voices) {
      const bar = voice.bars[fromBar]
      if (bar) bar.volta = [...range.passes]
    }
  }

  if (voices.length === 0 || voices.every((v) => v.noteCount === 0)) {
    warnings.push("简谱里没有可排成五线谱的音符")
    return null
  }
  if (voices.length > 1) {
    const names = voices.map((v) => v.display || v.name)
    warnings.push(`简谱有 ${voices.length} 个声部，五线谱分谱表输出：${names.join(" / ")}`)
  }

  const title = /\bH\.title:\s*(.+)/.exec(source)?.[1]?.trim() ?? ""
  const unitLen: Fraction = frac(1, 4)
  return {
    title,
    meter: meterAt(ZERO),
    unitLen,
    bpm,
    key: keyAt(ZERO),
    voices,
    warnings,
  }
}

/**
 * 网页端「改简谱 → 五线谱跟着变」的入口：`.jp` 脚本 → 五线谱 SVG（主路）+ ABC 文本（回退）。
 *
 * 主路走 `@jpfun/staff` 的 `staff` 记谱法，直接由 jpfun 2.0 的 layout 渲染 SVG 页面；
 * ABC（`fromjp.ts` → `toabc.ts`）保留为回退和脚本选区映射底稿，不改动既有 `.abc` 产物链。
 * 由 `score-browser/compile.mjs` 打包成 `dist/webstaff.mjs` 后按需调用。
 */
import { compileScore, renderLayoutPagesToSvg } from "jpfun"
import { staff as staffNotation } from "@jpfun/staff"
import { pluginFunctions } from "./plugin.ts"
import { fromJp, type StaffKeyInput } from "./fromjp.ts"
import { parseKey, spellPitch, type AbcScore, type KeyInfo } from "./abc.ts"
import { layoutNodes } from "./jpfun-layout.ts"
import { scoreToAbc } from "./toabc.ts"

export type { StaffKeyInput }

export interface StaffBox {
  /** 脚本区间（与 notes 的 sp 同坐标系，compile.mjs 负责折回编辑器原文） */
  sp: [number, number]
  /** 页序号，从 0 开始 */
  pg: number
  /** 相对所在页左上角的坐标 */
  x: number
  y: number
  w: number
  h: number
}

export interface StaffPageSize {
  w: number
  h: number
}

export interface StaffInsertion {
  /** 原文偏移：在这之前插入了 len 个字符（配词注入表，用于把音符位置折到 renderSource） */
  at: number
  len: number
}

export interface StaffRenderOptions {
  /** 直接交给 @jpfun/staff 的脚本副本（通常带配词注入的 L:，映射用的 source 仍不带 L:） */
  renderSource?: string
  /** renderSource 相对 source 的纯插入表；固定调改写成实际调号字母音名时，用它对齐音符位置 */
  renderInsertions?: StaffInsertion[]
}

interface SourceEdit {
  start: number
  end: number
  text: string
}

interface KeyMark {
  at: number
  key: KeyInfo
}

export interface StaffPayload {
  /** @jpfun/staff 渲染出的 SVG 页面（主显示） */
  svgPages?: string[]
  pageSizes?: StaffPageSize[]
  boxes?: StaffBox[]
  /** ABC 回退文本；staff 渲染成功时仍保留给老路径/映射用 */
  abc?: string
  /** 音符字符位（ABC 偏移）→ 脚本区间，网页端双向定位用 */
  map?: { at: number; voice: number; sp: [number, number] }[]
  bars?: number
  notes?: number
  title?: string
  warnings?: string[]
  error?: string
}

/**
 * 网页端「改简谱 → 五线谱跟着变」的入口：`.jp` 脚本 → 五线谱。
 *
 * `words` 是配词结果按「音在脚本里的起点」给的表：ABC 回退编译的那一份脚本**不带** `L:`
 * （`staff.map` 的跨度要能对回编辑器原文），所以字得单独贴到事件上才能拼出 `w:` 行。
 * `@jpfun/staff` 主路用 `renderSource`（带注入的 `L:`）直接排出带歌词的五线谱；
 * 它的 `boxes` 的 sp 是 renderSource 坐标，由 compile.mjs 经 `fromAugmented` 折回。
 *
 * `keys` 是这首歌的 `key.lab` 分段与 `downbeat.lab` 小节起点秒：固定谱脚本的 `1=` 恒为 C，
 * 不给就只剩 `H.left: 原调` 能换起始调号，中途转调补不上（判据见 `fromjp.ts` 的 `realKeyTimeline`）。
 */
export function staffFromJp(source: string, fallbackTitle = "", words?: { at: number; word: string }[],
                            keys?: StaffKeyInput, options: StaffRenderOptions = {}): StaffPayload {
  const warnings: string[] = []
  try {
    const score = fromJp(source, warnings, keys)
    if (score === null) {
      return { error: warnings.join("；") || "简谱脚本解析不出小节", warnings }
    }
    const withLyric = words && words.length > 0 ? attachWords(score, words) : score
    const { abc, map } = scoreToAbc(withLyric, { title: score.title || fallbackTitle })
    const base: StaffPayload = {
      abc,
      map,
      title: score.title || fallbackTitle,
      bars: score.voices[0]?.bars.length ?? 0,
      notes: score.voices.reduce((sum, voice) => sum + voice.noteCount, 0),
      warnings,
    }

    const renderSource = options.renderSource ?? source
    const transformed = buildStaffSource(renderSource, score, options.renderInsertions ?? [])
    const attempts: { source: string; edits: SourceEdit[]; fallback?: boolean }[] = []
    if (transformed) attempts.push(transformed)
    attempts.push({ source: renderSource, edits: [], fallback: Boolean(transformed) })
    let failure = "jpfun 2.0 编译有错误"
    for (const attempt of attempts) {
      try {
        const compiled = compileScore(attempt.source, {
          notation: staffNotation as never,
          functions: pluginFunctions as never,
        })
        const failed = (compiled.diagnostics ?? []).some(
          (d: { constructor?: { name?: string } }) => d?.constructor?.name === "ErrorDiagnostic",
        )
        if (failed) continue
        const svgPages = renderLayoutPagesToSvg(compiled.layout as never) as string[]
        if (svgPages.length === 0) {
          failure = "jpfun staff 没有生成页面"
          continue
        }
        const rawBounds = ((compiled.layout as { pages?: { bounds: StaffPageSize & { x?: number; y?: number } }[] }).pages ?? [])
          .map((page) => page.bounds)
        const pageSizes = rawBounds.length === svgPages.length
          ? rawBounds.map((b) => ({ w: b.w, h: b.h }))
          : svgPages.map(() => ({ w: 794, h: 1123 }))
        const boxes = mapBoxesBack(collectBoxes(compiled.layout, rawBounds), attempt.edits)
        if (attempt.fallback) warnings.push("调号改写后的五线谱编译失败，已按原脚本渲染")
        return { ...base, svgPages, pageSizes, boxes }
      } catch (error) {
        failure = `jpfun staff 渲染失败：${(error as Error)?.message ?? String(error)}`
      }
    }
    warnings.push(`${failure}，五线谱回退 ABC 渲染`)
    return base
  } catch (error) {
    return { error: (error as Error)?.message ?? String(error), warnings }
  }
}

const KEY_LETTERS = "CDEFGAB"

function sameKeySignature(a: KeyInfo, b: KeyInfo): boolean {
  return KEY_LETTERS.split("").every((letter) => (a.signature[letter] ?? 0) === (b.signature[letter] ?? 0))
}

function keyName(key: KeyInfo): string {
  return key.tonic + (key.tonicAcc > 0 ? "#".repeat(key.tonicAcc) : key.tonicAcc < 0 ? "b".repeat(-key.tonicAcc) : "")
}

/** 配词纯插入后的偏移 → renderSource 偏移（与原 insertions 的 fromAugmented 互为逆映射） */
function mapSourceToRender(at: number, insertions: StaffInsertion[], inclusive: boolean): number {
  let shift = 0
  for (const ins of insertions) {
    if (inclusive ? ins.at <= at : ins.at < at) shift += ins.len
    else break
  }
  return at + shift
}

/** 越过小节线后的空白与 `@br()`，让 `@key(...)` 落在下一小节内容（含 `@up({@rest(n)})`）之前 */
function afterBarline(source: string, at: number, limit: number): number {
  let pos = at
  while (pos < limit) {
    const rest = source.slice(pos, limit)
    const ws = /^\s+/.exec(rest)
    if (ws) {
      pos += ws[0].length
      continue
    }
    if (rest.startsWith("@br()")) {
      pos += 5
      continue
    }
    break
  }
  return pos
}

/**
 * 从 ABC 的逐小节调号反推脚本里每个调号切换点（源坐标 → renderSource 坐标）。
 * 有完整小节线时落在**小节起点**（小节线之后、内容之前）——没有音符的 `@rest(n)` 小节也要切调号，
 * 和首调谱写成 `@key(D4) \n @up({@rest(8)}, @mod("1=D")) |` 的位置一致；
 * 起点不在内容里（例如多声部小节线数量对不上）才退回该小节/后续第一颗音符前。
 */
function documentKeyMarks(score: AbcScore, insertions: StaffInsertion[], barlines: number[] | null): KeyMark[] {
  const voices = score.voices ?? []
  const barCount = voices.reduce((n, v) => Math.max(n, v.bars.length), 0)
  const marks: KeyMark[] = []
  for (let i = 0; i < barCount; i += 1) {
    let barKey: KeyInfo | undefined
    for (const voice of voices) {
      const key = voice.bars[i]?.key
      if (key) {
        barKey = key
        break
      }
    }
    if (!barKey) continue
    const prevKey = marks.length > 0 ? marks[marks.length - 1].key : score.key
    if (sameKeySignature(barKey, prevKey)) continue
    let at: number | undefined
    if (barKey && i > 0 && barlines && barlines[i] !== undefined) {
      at = barlines[i]
    }
    if (at === undefined) {
      for (let j = i; j < barCount && at === undefined; j += 1) {
        for (const voice of voices) {
          const sp = voice.bars[j]?.events.find((event) => event.sp)?.sp
          if (!sp) continue
          const pos = mapSourceToRender(sp[0], insertions, true)
          at = at === undefined ? pos : Math.min(at, pos)
        }
      }
    }
    if (at === undefined) continue
    if (marks.length > 0 && marks[marks.length - 1].at === at) marks[marks.length - 1] = { at, key: barKey }
    else marks.push({ at, key: barKey })
  }
  return marks
}

function keyAt(start: KeyInfo, marks: KeyMark[], at: number): KeyInfo {
  let key = start
  for (const mark of marks) {
    if (mark.at <= at) key = mark.key
    else break
  }
  return key
}

/**
 * 固定调脚本的 `1=` 恒为 C、真调在 H.left/调性里；直接交给 @jpfun/staff 会按 C 调出调号并满谱写临时记号。
 * 这里只在「脚本 1= 的调号 ≠ fromJp 算出的实际调号」时改写一份渲染副本：
 * 所有纯数字音名换成按实际调号拼写的字母音名（绝对音高不变），调号声明换成实际调号，
 * 中途换调按 key.lab 的有效时间线补 `@key(...)`。返回原文偏移映射，供 boxes.sp 折回 renderSource。
 */
export function buildStaffSource(
  renderSource: string,
  score: AbcScore,
  rawInsertions: StaffInsertion[],
): { source: string; edits: SourceEdit[] } | null {
  let base: ReturnType<typeof compileScore>
  try {
    base = compileScore(renderSource, { functions: pluginFunctions as never })
  } catch {
    return null
  }
  const hosts = ((base.layout as { hosts?: unknown[] }).hosts ?? []) as {
    node?: {
      ast?: { constructor?: { name?: string }; sourceSpan?: { start: number; end: number } }
      resolvedMidi?: number | null
      keySignature?: string
    }
  }[]
  const notes = hosts
    .filter((host) => host.node?.ast?.constructor?.name === "NoteNode" && host.node.ast.sourceSpan)
    .sort((a, b) => (a.node!.ast!.sourceSpan!.start) - (b.node!.ast!.sourceSpan!.start))
  if (notes.length === 0) return null
  const pitched = notes.find((host) => host.node?.resolvedMidi != null)
  if (!pitched) return null
  const defaultRaw = String(pitched.node?.keySignature ?? "C4").replace(/[0-9,']+$/, "") || "C"
  let defaultKey: KeyInfo
  try {
    defaultKey = parseKey(defaultRaw, [])
  } catch {
    return null
  }
  if (sameKeySignature(defaultKey, score.key)) return null

  const insertions = [...rawInsertions].sort((a, b) => a.at - b.at)
  const barCount = (score.voices ?? []).reduce((n, v) => Math.max(n, v.bars.length), 0)
  const layoutBars = layoutNodes(base)
    .filter((o: any) => o.ast?.constructor?.name === "BarNode" && o.ast.sourceSpan)
    .map((o: any) => ({ start: o.ast.sourceSpan.start, end: o.ast.sourceSpan.end }))
    .sort((a, b) => a.start - b.start)
  const barStarts = layoutBars.length === barCount
    ? layoutBars.map((b, i) => i === 0 ? b.start : afterBarline(renderSource, layoutBars[i - 1].end, b.start))
    : null
  const marks = documentKeyMarks(score, insertions, barStarts)
  const edits: SourceEdit[] = []
  let skipped = 0
  for (const host of notes) {
    const node = host.node!
    const ast = node.ast!
    if (node.resolvedMidi == null) continue
    const span = ast.sourceSpan!
    const token = renderSource.slice(span.start, span.end)
    if (!/^[#b]*[1-7][#b]*[,']*$/.test(token)) {
      skipped += 1
      continue
    }
    const spelled = spellPitch(node.resolvedMidi, keyAt(score.key, marks, span.start))
    const accidental = spelled.accidental > 0
      ? "#".repeat(spelled.accidental)
      : spelled.accidental < 0 ? "b".repeat(-spelled.accidental) : ""
    edits.push({ start: span.start, end: span.end, text: `${spelled.letter}${accidental}${spelled.octave}` })
  }
  if (skipped > 0) return null

  const firstStart = notes[0].node!.ast!.sourceSpan!.start
  const header = renderSource.slice(0, firstStart)
  const keyMatch = /^(?![ \t]*%).*?@key\(([^)]*)\)/m.exec(header)
  if (keyMatch) {
    const argStart = (keyMatch.index ?? 0) + keyMatch[0].lastIndexOf("@key(") + "@key(".length
    edits.push({ start: argStart, end: argStart + keyMatch[1].length, text: keyName(score.key) })
  } else {
    edits.push({ start: firstStart, end: firstStart, text: `@key(${keyName(score.key)}) ` })
  }
  for (const mark of marks) {
    edits.push({ start: mark.at, end: mark.at, text: `@key(${keyName(mark.key)}) ` })
  }
  edits.sort((a, b) => a.start - b.start || (a.end - a.start) - (b.end - b.start))
  let built = ""
  let prev = 0
  for (const edit of edits) {
    if (edit.start < prev) return null
    built += renderSource.slice(prev, edit.start) + edit.text
    prev = edit.end
  }
  built += renderSource.slice(prev)
  return { source: built, edits }
}

/** 改写后脚本偏移 → renderSource 偏移（与 weblyric.fromEdited 同规则，插入也按零长替换折叠） */
function mapEditedPosition(at: number, edits: SourceEdit[]): number {
  let delta = 0
  for (const edit of edits) {
    const start = edit.start + delta
    if (at <= start) break
    if (at < start + edit.text.length) {
      const origLen = edit.end - edit.start
      if (origLen === 0) return edit.start
      return edit.start + Math.min(origLen, Math.round(((at - start) / edit.text.length) * origLen))
    }
    delta += edit.text.length - (edit.end - edit.start)
  }
  return at - delta
}

function mapBoxesBack(boxes: StaffBox[], edits: SourceEdit[]): StaffBox[] {
  if (edits.length === 0) return boxes
  return boxes.map((box) => ({
    ...box,
    sp: [mapEditedPosition(box.sp[0], edits), mapEditedPosition(box.sp[1], edits)] as [number, number],
  }))
}

/** 从 staff layout 的 hosts 收集音符盒子（只收真实发声音符，坐标折算到页内） */
function collectBoxes(layout: unknown, bounds: (StaffPageSize & { x?: number; y?: number })[]): StaffBox[] {
  const hosts = ((layout as { hosts?: unknown[] }).hosts ?? []) as {
    node?: { ast?: { constructor?: { name?: string }; sourceSpan?: { start: number; end: number } } }
    box?: { x: number; y: number; w: number; h: number }
  }[]
  const out: StaffBox[] = []
  const seen = new Set<string>()
  for (const host of hosts) {
    const ast = host.node?.ast
    if (ast?.constructor?.name !== "NoteNode" || !ast.sourceSpan) continue
    const b = host.box
    if (!b || !(b.w > 0) || !(b.h > 0)) continue
    const cx = b.x + b.w / 2
    const cy = b.y + b.h / 2
    const pg = bounds.findIndex((r) => {
      const px = r.x ?? 0
      const py = r.y ?? 0
      return cx >= px && cx <= px + r.w && cy >= py && cy <= py + r.h
    })
    if (pg < 0) continue
    const px = bounds[pg].x ?? 0
    const py = bounds[pg].y ?? 0
    const box: StaffBox = {
      sp: [ast.sourceSpan.start, ast.sourceSpan.end],
      pg,
      x: b.x - px,
      y: b.y - py,
      w: b.w,
      h: b.h,
    }
    const key = `${box.sp[0]}:${box.sp[1]}:${box.pg}:${Math.round(box.x)}:${Math.round(box.y)}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(box)
  }
  return out
}

/** 按 `ev.sp[0]`（这个音在脚本里的起点）把唱词贴到事件上 */
function attachWords(score: AbcScore, words: { at: number; word: string }[]): AbcScore {
  const byStart = new Map<number, string>()
  for (const w of words) if (!byStart.has(w.at)) byStart.set(w.at, w.word)
  const voices = score.voices.map((voice) => ({
    ...voice,
    bars: voice.bars.map((bar) => ({
      ...bar,
      events: bar.events.map((ev) => {
        if (ev.kind !== "note" || ev.lyric !== undefined || !ev.sp) return ev
        const word = byStart.get(ev.sp[0])
        return word === undefined ? ev : { ...ev, lyric: word }
      }),
    })),
  }))
  return { ...score, voices }
}
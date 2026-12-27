/**
 * 把 .jp 脚本整体或文本选区范围内的音符上下移若干八度。
 *
 * 只改音符末尾的八度记号（`'` 升、`,` 降），其余字符一个不动：
 * 脚本是唯一的真源，改完再走同一条渲染链，svg/png/pdf/je 才会一起跟着变。
 *
 * 位置靠 jpFun 的 AST span 拿，不用正则扫全文——`@rest(5)` / `@text("主歌")` /
 * `1=C` / 和弦名里的数字都不是音符，正则一改就中招。
 */
import { compileScore } from "jpfun"
import { pluginFunctions } from "./plugin.ts"

export interface ShiftRange {
  start: number
  end: number
}

export interface ShiftResult {
  source: string
  /** 实际改写的音数 */
  count: number
  /** 传入选区时：改写后仍落在原选区所覆盖音符上的选区范围；未传选区时不返回 */
  range?: ShiftRange
  error?: string
}

/** 音符 token 末尾的八度记号：`#5,,` → 前缀 `#5` + `,,` */
const TRAILING_MARKS = /^([^,']*)([,']*)$/

function marksFor(octave: number): string {
  return octave > 0 ? "'".repeat(octave) : ",".repeat(-octave)
}

function isNoteNode(node: any): boolean {
  const degree = Number(node?.name)
  return node?.constructor?.name === "NoteTemporalNode"
    && Number.isInteger(degree) && degree >= 1 && degree <= 7
}

/**
 * 把 .jp 脚本上下移若干八度。
 * 传 `range` 时只改该文本选区覆盖到的音符（部分覆盖某枚音符时扩到整枚 token），
 * 并在结果里返回改写后的映射选区。
 */
export function shiftOctaveInSource(source: string, octaves: number, range?: ShiftRange): ShiftResult {
  if (!Number.isInteger(octaves) || octaves === 0) {
    return { source, count: 0, error: "八度偏移必须是非零整数" }
  }
  if (range) {
    if (!Number.isInteger(range.start) || !Number.isInteger(range.end)) {
      return { source, count: 0, error: "选区范围必须是整数" }
    }
    if (range.start < 0 || range.end < range.start || range.end > source.length) {
      return { source, count: 0, error: "选区范围超出脚本长度" }
    }
    if (range.start === range.end) {
      return { source, count: 0, range: { ...range } }
    }
  }
  let score: any
  try {
    score = compileScore(source, { functions: pluginFunctions })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return { source, count: 0, error: `脚本编译失败：${msg}` }
  }

  const edits: { start: number; end: number; text: string }[] = []
  const seen = new Set<unknown>()
  const walk = (node: any): void => {
    if (!node || typeof node !== "object" || seen.has(node)) return
    seen.add(node)
    if (isNoteNode(node)) {
      const span = node.ast?.sourceSpan
      const start = Number(span?.start)
      const end = Number(span?.end)
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        // 选区按“碰到就整枚改”处理：避免只改半个音符 token，或选区边界落在 ,/' 上漏改。
        const selected = !range || (end > range.start && start < range.end)
        const token = source.slice(start, end)
        const m = TRAILING_MARKS.exec(token)
        // 对不上就跳过：宁可少改一个音，也不要把 token 改坏
        if (selected && m) {
          const octave = Math.round(Number(node.octave) || 0) + octaves
          edits.push({ start, end, text: m[1] + marksFor(octave) })
        }
      }
    }
    for (const key of Object.keys(node)) {
      if (key === "ast" || key === "parent" || key === "track") continue
      const value = node[key]
      if (Array.isArray(value)) value.forEach(walk)
      else if (value && typeof value === "object") walk(value)
    }
  }
  walk(score)

  // 同一个 span 可能被 AST 上两条路径指到，去重后按起点排序，一次性替换
  const uniq = new Map<number, { start: number; end: number; text: string }>()
  for (const e of edits) uniq.set(e.start, e)
  const list = [...uniq.values()].sort((a, b) => a.start - b.start)
  let out = ""
  let cursor = 0
  for (const e of list) {
    out += source.slice(cursor, e.start) + e.text
    cursor = e.end
  }
  out += source.slice(cursor)

  let mappedRange: ShiftRange | undefined
  if (range) {
    // 选区边界落在被改写的音符里时，吸到该音符整枚 token 的边界（与“碰到就整枚改”一致）。
    const mapBoundary = (pos: number, side: "start" | "end"): number => {
      let delta = 0
      for (const e of list) {
        if (e.end <= pos) {
          delta += e.text.length - (e.end - e.start)
        } else if (e.start < pos) {
          return side === "start" ? e.start + delta : e.start + delta + e.text.length
        } else {
          break
        }
      }
      return pos + delta
    }
    mappedRange = { start: mapBoundary(range.start, "start"), end: mapBoundary(range.end, "end") }
  }

  return { source: out, count: list.length, ...(mappedRange ? { range: mappedRange } : {}) }
}

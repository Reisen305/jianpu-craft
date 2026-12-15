/**
 * 把 .jp 脚本整体上下移若干八度。
 *
 * 只改音符末尾的八度记号（`'` 升、`,` 降），其余字符一个不动：
 * 脚本是唯一的真源，改完再走同一条渲染链，svg/png/pdf/je 才会一起跟着变。
 *
 * 位置靠 jpFun 的 AST span 拿，不用正则扫全文——`@rest(5)` / `@text("主歌")` /
 * `1=C` / 和弦名里的数字都不是音符，正则一改就中招。
 */
import { compileScore } from "jpfun"
import { pluginFunctions } from "./plugin.ts"

export interface ShiftResult {
  source: string
  /** 实际改写的音数 */
  count: number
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

export function shiftOctaveInSource(source: string, octaves: number): ShiftResult {
  if (!Number.isInteger(octaves) || octaves === 0) {
    return { source, count: 0, error: "八度偏移必须是非零整数" }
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
        const token = source.slice(start, end)
        const m = TRAILING_MARKS.exec(token)
        // 对不上就跳过：宁可少改一个音，也不要把 token 改坏
        if (m) {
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

  // 同一个 span 可能被 AST 上两条路径指到，去重后再从后往前替换
  const uniq = new Map<number, { start: number; end: number; text: string }>()
  for (const e of edits) uniq.set(e.start, e)
  const list = [...uniq.values()].sort((a, b) => b.start - a.start)
  let out = source
  for (const e of list) out = out.slice(0, e.start) + e.text + out.slice(e.end)
  return { source: out, count: list.length }
}

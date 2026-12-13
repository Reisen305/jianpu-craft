/**
 * 谱面小字标注的「拓展函数简写」↔ jpFun 内置函数双向翻译。
 *
 * 和弦名、段落名、转调提示、汉字注音本质都是 `@text("…", size=…em)`，
 * 展开写法每个标注多花十几个字符，一首歌两百行里有大半行被它撑长。
 * 本插件把这些字号注册成短名函数（`@chord` / `@sec` / `@mod` / `@ruby`），
 * 盘上的 score.jp 用简写；要贴进 jpFun 在线编辑器时用 expandSugar 逐字翻译回
 * 只用内置函数的等价写法——简写与展开写法渲染逐字节相同，只是短名函数在线编辑器里没注册。
 */
import { defaultFunctions } from "jpfun"

/** 一种简写：短名（含别名）＋它代表的那档 @text 字号 */
export interface SugarDef {
  kind: SugarKind
  /** 注册的函数名，第一个是规范名（contract 时只写它） */
  names: string[]
  /** 等价写法里的 size 实参，逐字节照抄 */
  size: string
  /** 中文说明，进 jpFun 的函数文档 */
  label: string
}

export type SugarKind = "chord" | "sec" | "mod" | "ruby"

export const SUGARS: SugarDef[] = [
  { kind: "chord", names: ["chord", "cn"], size: "0.62em", label: "和弦标记" },
  { kind: "sec", names: ["sec"], size: "0.66em", label: "段落名上标" },
  { kind: "mod", names: ["mod"], size: "0.66em", label: "转调提示上标" },
  { kind: "ruby", names: ["ruby"], size: "0.55em", label: "歌词汉字注音" },
]

const BY_KIND = new Map(SUGARS.map((s) => [s.kind, s]))
/** 短名 → 定义（含别名） */
const BY_NAME = new Map(SUGARS.flatMap((s) => s.names.map((n) => [n, s] as const)))
// 同一档字号只留规范名给反向映射：0.66em 段落/转调共用，靠内容再分
const BY_SIZE = new Map<string, SugarDef>()
for (const s of SUGARS) if (!BY_SIZE.has(s.size)) BY_SIZE.set(s.size, s)
/** 转调上标写成 `1=G` 或 `转G调`；其余 0.66em 小字按段落名处理 */
const MODULATION = /^(?:1=[#b]?[A-G]|转[#b]?[A-G]调)$/

/** jpFun 内置函数名（在线编辑器可用的全部能力） */
export const builtinFunctionNames: Set<string> = new Set(
  (defaultFunctions as any[]).flatMap((f) => (f?.def?.name as string[] | undefined) ?? []),
)

/** 简写函数名（规范名 + 别名） */
export const sugarFunctionNames: Set<string> = new Set(BY_NAME.keys())

/**
 * 一个标注的写法：`sugar=true` 用短名，`false` 展开成内置 `@text`。
 * 两种写法渲染一致，差别只在脚本可不可读、能不能粘进在线编辑器。
 */
export function annotation(kind: SugarKind, text: string, sugar: boolean): string {
  const def = BY_KIND.get(kind)
  if (!def) throw new Error(`未知的标注种类：${kind}`)
  const quoted = JSON.stringify(text)
  return sugar ? `@${def.names[0]}(${quoted})` : `@text(${quoted}, size=${def.size})`
}

interface Call {
  /** `@` 的位置 */
  start: number
  /** 函数名（不含 `@`） */
  name: string
  /** 左括号位置 */
  open: number
  /** 右括号位置（实参区间是 (open, close) ） */
  close: number
}

const isSpace = (c: string) => c === " " || c === "\t" || c === "\r"

/**
 * 从 `(` 找到配对的 `)`：字符串、花括号、`%` 行注释里的括号不算。
 * 顶层括号没配上就返回 -1（宁可不翻译，也不能把脚本剪断）。
 * 只有双引号是字符串——jpFun 里 `'` 是音的高八度记号（preprocess.js 只认 CHAR_QUOTE_DOUBLE）。
 */
function matchParen(source: string, open: number): number {
  let depth = 0
  let inString = false
  let esc = false
  let cmt = false
  for (let p = open; p < source.length; p += 1) {
    const c = source[p]
    if (cmt) {
      if (c === "\n") cmt = false
      continue
    }
    if (inString) {
      if (esc) esc = false
      else if (c === "\\") esc = true
      else if (c === '"') inString = false
      continue
    }
    if (c === "%") cmt = true
    else if (c === '"') inString = true
    else if (c === "(") depth += 1
    else if (c === ")") { depth -= 1; if (depth === 0) return p }
    else if (c === "\n") return -1
  }
  return -1
}

/**
 * 扫出脚本里的函数调用（`@名(…)`），含嵌套在实参里的（`@up({1}, @chord("C"))` 里两层都要）。
 * 字符串与注释里的 `@` 不算——引擎自己也是这么判的（preprocess.js：引号内不认注释、
 * `%` 到行尾是注释）。音符尾部的延音覆盖位 `@`、连音标签 `@t18` 后面不跟 `(`，天然排除。
 */
function scanCalls(source: string): Call[] {
  const calls: Call[] = []
  let inString = false
  let escaped = false
  let inComment = false
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]
    if (inComment) {
      if (ch === "\n") inComment = false
      continue
    }
    if (inString) {
      if (escaped) escaped = false
      else if (ch === "\\") escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === "%") { inComment = true; continue }
    if (ch === '"') { inString = true; continue }
    if (ch !== "@") continue
    let j = i + 1
    while (j < source.length && !' \t\r\n(){}[],"'.includes(source[j])) j += 1
    const name = source.slice(i + 1, j)
    let k = j
    while (k < source.length && isSpace(source[k])) k += 1
    if (!name || source[k] !== "(") continue
    const close = matchParen(source, k)
    if (close < 0) continue
    calls.push({ start: i, name, open: k, close })
    i = k - 1 // 从左括号继续扫，实参里的嵌套调用才不会漏
  }
  return calls
}

/** 一个顶层实参在脚本里的位置（`from..to` 是去掉首尾空白后的区间） */
export interface ArgRange {
  text: string
  from: number
  to: number
}

/** 按顶层逗号切开实参，并给出每段在脚本里的字符区间（嵌套括号、花括号、引号内的逗号不算分隔） */
export function splitArgRanges(source: string, open: number, close: number): ArgRange[] {
  const base = open + 1
  const raw = source.slice(base, close)
  const ranges: { start: number; end: number }[] = []
  let depth = 0
  let q = false
  let esc = false
  let from = 0
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw[i]
    if (q) {
      if (esc) esc = false
      else if (c === "\\") esc = true
      else if (c === '"') q = false
      continue
    }
    if (c === '"') { q = true; continue }
    if ("([{".includes(c)) depth += 1
    else if (")]}".includes(c)) depth -= 1
    else if (c === "," && depth === 0) { ranges.push({ start: from, end: i }); from = i + 1 }
  }
  ranges.push({ start: from, end: raw.length })
  if (!raw.trim()) return []
  return ranges.map((r) => {
    const lead = raw.slice(r.start, r.end).length - raw.slice(r.start, r.end).trimStart().length
    const text = raw.slice(r.start, r.end).trim()
    return { text, from: base + r.start + lead, to: base + r.start + lead + text.length }
  })
}

/** 按顶层逗号切开实参（嵌套括号、花括号、引号内的逗号不算分隔） */
function splitArgs(source: string, open: number, close: number): string[] {
  return splitArgRanges(source, open, close).map((a) => a.text)
}

/** 实参里是不是已经给出 size：具名 `size=…`，或者第二位是位置实参（@text("A", 1em)） */
function hasSizeArg(args: string[]): boolean {
  if (args.some((a) => /^size\s*=/.test(a))) return true
  return args.length >= 2 && args[1] !== undefined && !/^\w+\s*=/.test(args[1])
}

/** 双引号串按 JSON 反转义（jpFun 只认双引号字符串，`'` 是音的高八度记号） */
function unquote(literal: string): string | null {
  if (!/^".*"$/.test(literal)) return null
  try { return JSON.parse(literal) as string } catch { return null }
}

interface Edit { start: number; end: number; text: string }

function applyEdits(source: string, edits: Edit[]): string {
  if (edits.length === 0) return source
  const sorted = [...edits].sort((a, b) => b.start - a.start)
  let out = source
  for (const e of sorted) out = out.slice(0, e.start) + e.text + out.slice(e.end)
  return out
}

export interface ExpandResult {
  source: string
  /** 翻译掉的简写个数 */
  expanded: number
  /** 在线编辑器不认识的函数（`第 N 行 @xxx(...)`），导出时该提醒用户 */
  nonPortable: string[]
}

/**
 * 简写 → 内置函数：`@chord("Am")` 变 `@text("Am", size=0.62em)`。
 * 顺带挑出其余插件注册不了的函数——这份脚本要粘进 jpFun 在线编辑器，
 * 自定义函数在那边不存在，会被当未知函数跳过（`@up` 会因此报 E_UP_INVALID_CHILD）。
 */
export function expandSugar(source: string): ExpandResult {
  const edits: Edit[] = []
  const nonPortable: string[] = []
  let expanded = 0
  const lineOf = (at: number) => source.slice(0, at).split("\n").length
  for (const call of scanCalls(source)) {
    const def = BY_NAME.get(call.name)
    if (!def) {
      if (!builtinFunctionNames.has(call.name) && !sugarFunctionNames.has(call.name)) {
        nonPortable.push(`第 ${lineOf(call.start)} 行 @${call.name}(...)`)
      }
      continue
    }
    const args = splitArgs(source, call.open, call.close)
    if (!hasSizeArg(args)) args.splice(1, 0, `size=${def.size}`)
    edits.push({ start: call.start, end: call.close + 1, text: `@text(${args.join(", ")})` })
    expanded += 1
  }
  return { source: applyEdits(source, edits), expanded, nonPortable }
}

/**
 * 内置函数 → 简写：`@text("Am", size=0.62em)` 变 `@chord("Am")`，用来把老谱面
 * （以及从在线编辑器那边写回来的脚本）迁到短名写法。
 * 0.66em 这一档段落名与转调提示共用，按内容判别（`1=G`／`转G调` 算转调）；
 * 判错只影响读感——两种短名展开后逐字节相同，版面不会变。
 */
export function contractSugar(source: string): { source: string; contracted: number } {
  const edits: Edit[] = []
  let contracted = 0
  for (const call of scanCalls(source)) {
    if (call.name !== "text") continue
    const args = splitArgs(source, call.open, call.close)
    const text = args.length > 0 ? unquote(args[0]) : null
    if (text === null) continue
    const sizeArg = args.find((a) => /^size\s*=/.test(a))
    if (!sizeArg) continue
    const def = BY_SIZE.get(sizeArg.replace(/^size\s*=\s*/, "").trim())
    if (!def) continue
    const rest = args.filter((a) => a !== sizeArg)
    // 除字符串和 size 之外只留具名实参；出现第二个位置实参说明字号是被位置给的，不猜
    if (rest.slice(1).some((a) => !/^\w+\s*=/.test(a))) continue
    const name = def.kind === "sec" && MODULATION.test(text) ? "mod" : def.names[0]
    edits.push({
      start: call.start,
      end: call.close + 1,
      text: `@${name}(${rest.join(", ")})`,
    })
    contracted += 1
  }
  return { source: applyEdits(source, edits), contracted }
}

/** 这份脚本是不是已经在用简写（改写、注入标注时照它的风格走，别混两套） */
export function sourceUsesSugar(source: string): boolean {
  return scanCalls(source).some((c) => BY_NAME.has(c.name))
}

/**
 * 调用点 + 每个顶层实参的字符区间：注入/剥离标注要在原文里就地改写，
 * 只知道「第几个实参」不够，得知道它在脚本里的位置。
 */
export interface CallSite {
  /** `@` 的位置 */
  start: number
  name: string
  /** 左括号位置 */
  open: number
  /** 右括号位置 */
  close: number
  args: ArgRange[]
}

export function scanCallSites(source: string): CallSite[] {
  return scanCalls(source).map((c) => ({
    start: c.start, name: c.name, open: c.open, close: c.close,
    args: splitArgRanges(source, c.open, c.close),
  }))
}

/**
 * 这个调用是不是和弦标注：短名 `@chord("Am")`／`@cn("Am")`，或内置等价写法
 * `@text("Am", size=0.62em)`。和弦注入要先把盘上烤好的摘掉再按 `chord.lab` 现挂，
 * 两种写法都得认——同一档字号只有 `@chord` 用（见 SUGARS），所以按 size 判定不会误伤段落/转调。
 */
export function isChordCall(source: string, call: CallSite): boolean {
  const def = BY_NAME.get(call.name)
  if (def) return def.kind === "chord"
  if (call.name !== "text" || call.args.length < 2) return false
  const sizeArg = call.args.find((a) => /^size\s*=/.test(a.text))
  if (!sizeArg || sizeArg.text.replace(/^size\s*=\s*/, "").trim() !== CHORD_SIZE) return false
  return /^".*"$/.test(call.args[0].text)
}

/** 和弦那一档 @text 字号（SUGARS 里 `chord` 的 size，判定内置写法时用） */
const CHORD_SIZE = SUGARS.find((s) => s.kind === "chord")?.size ?? "0.62em"
/** 注音那一档 @text 字号（SUGARS 里 `ruby` 的 size） */
const RUBY_SIZE = SUGARS.find((s) => s.kind === "ruby")?.size ?? "0.55em"

/**
 * 这个调用是不是汉字注音：短名 `@ruby("漢")`，或内置等价写法 `@text("漢", size=0.55em)`。
 * 0.55em 这一档只有注音用（见 SUGARS），所以按 size 判定不会误伤别的标注。
 */
export function isRubyCall(call: CallSite): boolean {
  const def = BY_NAME.get(call.name)
  if (def) return def.kind === "ruby"
  if (call.name !== "text" || call.args.length < 2) return false
  const sizeArg = call.args.find((a) => /^size\s*=/.test(a.text))
  if (!sizeArg || sizeArg.text.replace(/^size\s*=\s*/, "").trim() !== RUBY_SIZE) return false
  return /^".*"$/.test(call.args[0].text)
}

const TOKEN_SUFFIX = /(?:[./']+|@[A-Za-z0-9_]+)/y

/**
 * 把音 token 的右端点扩到含这些后缀。`NoteFunction.sourceSpan` 只到数字＋八度记号（实测
 * `#1'//` 给 `#1'`、`7,/` 给 `7,`、`5@t1` 给 `5`），照原区间包进 `@up({…})`／`@down({…})`
 * 会把后缀甩到括号外，写出生成器不会写的 `@down({7,}, @ruby("続"))/`。
 * 增时线 `-` 不在这里：它是空格分隔的独立 token，本来就该留在宿主外面。
 */
export function extendTokenEnd(source: string, at: number): number {
  let p = at
  for (;;) {
    TOKEN_SUFFIX.lastIndex = p
    if (!TOKEN_SUFFIX.test(source)) return p
    p = TOKEN_SUFFIX.lastIndex
  }
}

/**
 * 剥掉小字标注、把 `@up({音}, 标注…)`／`@down({音}, 标注…)` 还原成宿主音符。
 * 行宽估算（noteOnly）用它：估算只认音符骨架，短名版和内置版必须量出同一个宽度，
 * 否则同一份谱会因为「写法不同」而分行不同——那是版面变化，不是可读性改造。
 * 必须走同一套词法扫描（scanCalls/matchParen）：`@chord("G#m7(9)")` 里的括号会让非贪婪正则提前截断，
 * 两种写法截出的残串长度不同（`")` vs `", size=0.62em)`），行宽立刻差一截。
 */
/** 标注名（短名 + 内置 @text）：行宽估算时整段剥掉 */
const ANNOTATION_NAMES = new Set<string>([...BY_NAME.keys(), "text"])

/**
 * 找到宿主花括号 `{…}` 的内部区间（`@up({5}, @chord("C"))` 的 `{5}` → "5"）。
 * 顶层花括号没配上就返回 null——宁可不剥，也不能把脚本剪断。
 */
function braceInner(source: string, open: number, close: number): [number, number] | null {
  let i = open + 1
  while (i < close && isSpace(source[i])) i += 1
  if (source[i] !== "{") return null
  let depth = 0
  let q = false
  let esc = false
  for (let p = i; p < close; p += 1) {
    const c = source[p]
    if (q) {
      if (esc) esc = false
      else if (c === "\\") esc = true
      else if (c === '"') q = false
      continue
    }
    if (c === '"') { q = true; continue }
    if (c === "{") depth += 1
    else if (c === "}") { depth -= 1; if (depth === 0) return [i + 1, p] }
  }
  return null
}

/**
 * 剥掉 [from, to) 区间里的小字标注，递归处理嵌套调用。
 *
 * 一次线性扫描就地重建，不用「按原始下标批量替换」：`@up({0}, @chord("CM7"))` 的外层
 * 与内层区间重叠，先换内层会把字符串缩短，外层 end 随之越界，行尾 ` - - - |` 会被整段吃掉。
 */
function stripSpan(source: string, from: number, to: number): string {
  let out = ""
  let i = from
  while (i < to) {
    const ch = source[i]
    if (ch === "%") break // 行注释：后面的内容不是脚本
    if (ch === '"') {
      let j = i + 1
      let esc = false
      while (j < to) {
        const c = source[j]
        if (esc) esc = false
        else if (c === "\\") esc = true
        else if (c === '"') { j += 1; break }
        j += 1
      }
      out += source.slice(i, j)
      i = j
      continue
    }
    if (ch !== "@") {
      out += ch
      i += 1
      continue
    }
    let j = i + 1
    while (j < to && !' \t\r\n(){}[],"'.includes(source[j])) j += 1
    const name = source.slice(i + 1, j)
    let k = j
    while (k < to && isSpace(source[k])) k += 1
    if (!name || source[k] !== "(") { out += source.slice(i, j); i = j; continue }
    const close = matchParen(source, k)
    if (close < 0 || close >= to) { out += source.slice(i, j); i = j; continue }
    if (ANNOTATION_NAMES.has(name)) { i = close + 1; continue }
    if (name === "up" || name === "down") {
      const inner = braceInner(source, k, close)
      if (inner) {
        out += stripSpan(source, inner[0], inner[1])
        i = close + 1
        continue
      }
    }
    out += `@${name}(` + stripSpan(source, k + 1, close) + ")"
    i = close + 1
  }
  return out
}

export function stripAnnotationMarks(line: string): string {
  return stripSpan(line, 0, line.length)
}

/**
 * 一行脚本只剩音符骨架：注解（`@up`／`@chord`／`@sec`…）、指令（`@key`／`@meter`／`@br`／`@tie`）、
 * 小节线和多余空白都去掉，剩下的长度就是「这行有多重」。分行器按它装行，网页配词补断行时
 * 要用同一个口径，所以放在这儿给两边共用（唱词那半边见 `lyrics.ts` 的 `lyricRowFits`）。
 */
export function noteOnlyText(line: string): string {
  return stripAnnotationMarks(line)
    .replace(/@(?:key|meter|br|tie)\([^)]*\)/g, "")
    .replace(/\|/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

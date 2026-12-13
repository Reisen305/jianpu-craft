/**
 * 反复候选报告（只读）
 *
 * 转写出来的每首歌都是「从头奏到尾」的线性谱，很多段落其实是同一段材料重复。
 * 加反复记号能省行，但不是越多越好：跳房子/远距离回跳会切断读谱流，歌词槽按
 * 下拍秒数对齐，压缩后还要重排。所以这里只做**分析**，列出可以压缩的块、
 * 预估省几行、会不会被段落边界或跳房子切开，不写任何谱面文件。
 *
 * 两档标准：
 *   严格 = 音高 + 时值逐小节相同（可以放心做成反复/跳房子）
 *   近似 = 只有音高序列相同、节奏不同（真实演奏的重复段往往这样，仅供人工判断）
 */
import type { AbcBar, AbcVoice } from "./abc.ts"
import type { LabEntry } from "./labels.ts"

export type RepeatKind = "exact" | "volta" | "return"
export type RepeatTier = "strict" | "near"

export interface RepeatCandidate {
  kind: RepeatKind
  tier: RepeatTier
  /** 第一遍起始小节（0 基） */
  first: number
  /** 第二遍起始小节（0 基） */
  second: number
  /** 相同的小节数 */
  length: number
  /** 第一遍尾句的小节数（跳房子时两侧尾句不同；完全重复为 0） */
  endingBars: number
  notes: number
  /** 第一遍所在段落名（structure.lab，未知为空） */
  section: string
  /** 块内或两遍之间跨了段落边界 */
  crossesSection: boolean
  /** 估算能省下的谱面行数 */
  savedLines: number
}

export interface RepeatReport {
  bars: number
  notes: number
  barsPerLine: number
  estimatedLines: number
  /** 严格匹配且不跨段落：推荐压缩 */
  suggested: RepeatCandidate[]
  /** 严格匹配但跨段落：需人工判断 */
  risky: RepeatCandidate[]
  /** 近似匹配（节奏不同）：只供判断，不计省行 */
  near: RepeatCandidate[]
  /** 远距离回跳：不建议 */
  returns: RepeatCandidate[]
  savedLines: number
}

export interface RepeatOptions {
  structure?: LabEntry[]
  /** downbeat.lab 的下拍时间：第 n 个小节的起点秒数 */
  downbeats?: number[]
  barsPerLine?: number
  /** 最短可压缩块（小节），默认 4 */
  minBars?: number
  /** 块内至少要有的音数，默认 8 */
  minNotes?: number
}

/**
 * 小节指纹。strict = 音高 + 时值（休止也算），near = 只看音高序列。
 * 两种都忽略和弦标注与小节线类型。
 */
function signature(bar: AbcBar, strict: boolean): string {
  const parts: string[] = []
  for (const ev of bar.events) {
    const head = ev.kind === "rest" ? "r" : String(ev.midi)
    if (!strict) parts.push(head)
    else parts.push(`${head}:${ev.dur.num}/${ev.dur.den}${ev.tieToNext ? "~" : ""}`)
  }
  return parts.join(",")
}

function notesOf(bars: AbcBar[], from: number, to: number): number {
  let n = 0
  for (let i = from; i < to; i += 1) for (const ev of bars[i].events) if (ev.kind === "note") n += 1
  return n
}

/** 第 bar 小节落在哪个 structure.lab 段（用下拍时间，其次用 bar.startSec） */
function sectionAt(voice: AbcVoice, structure: LabEntry[], downbeats: number[], bar: number): string {
  if (structure.length === 0) return ""
  const t = downbeats.length > bar ? downbeats[bar] : (voice.bars[bar]?.startSec ?? null)
  if (t === null) return ""
  const hit = structure.find((s) => t >= s.start - 0.05 && t < s.end + 0.05)
  return hit?.value ?? ""
}

interface RawCandidate extends RepeatCandidate {
  start: number
  end: number
}

export function buildRepeatReport(voice: AbcVoice, options: RepeatOptions = {}): RepeatReport {
  const bars = voice.bars
  const n = bars.length
  const minBars = Math.max(2, options.minBars ?? 4)
  const minNotes = Math.max(1, options.minNotes ?? 8)
  const barsPerLine = Math.max(1, Math.round(options.barsPerLine ?? 4))
  const structure = options.structure ?? []
  const downbeats = options.downbeats ?? []

  const sectionOfBar = Array.from({ length: n }, (_, b) => sectionAt(voice, structure, downbeats, b))
  const rank = (k: RepeatKind) => (k === "exact" ? 0 : k === "volta" ? 1 : 2)

  const collect = (strict: boolean): RawCandidate[] => {
    const sigs = bars.map((b) => signature(b, strict))
    // lcp[i][j]：从 i、j 两处起，最多连续多少小节完全相同
    const lcp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(n + 1).fill(0))
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= i; j -= 1) {
        lcp[i][j] = sigs[i] === sigs[j] ? lcp[i + 1][j + 1] + 1 : 0
      }
    }

    const out: RawCandidate[] = []
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const len = lcp[i][j]
        if (len < minBars) continue
        if (j < i + len) continue // 两段重叠（周期性重复），不是真的两遍
        const gap = j - (i + len)
        let kind: RepeatKind
        if (gap === 0) kind = "exact"
        else if (gap >= 1 && gap <= 2) kind = "volta"
        else {
          if (len < minBars * 2) continue // 远距离回跳只报确实值得看的长块
          kind = "return"
        }
        const notes = notesOf(bars, i, i + len)
        if (notes < minNotes) continue
        const endingBars = kind === "volta" ? gap : 0
        const end = j + len + endingBars
        const seenSections = new Set<string>()
        const scanTo = Math.min(n, kind === "volta" ? j + len + 2 : end)
        for (let b = i; b < scanTo; b += 1) {
          const s = sectionOfBar[b]
          if (s !== "") seenSections.add(s)
        }
        out.push({
          kind, tier: strict ? "strict" : "near",
          first: i, second: j, length: len, endingBars, notes,
          section: sectionOfBar[i] ?? "", crossesSection: seenSections.size > 1,
          savedLines: Math.max(1, Math.round(len / barsPerLine)),
          start: i, end,
        })
      }
    }
    return out
  }

  const sortCandidates = (list: RawCandidate[]) =>
    list.sort((a, b) =>
      b.length - a.length || rank(a.kind) - rank(b.kind) || a.first - b.first || a.second - b.second)

  // 贪心挑不重叠的块：被选中的区域（两遍加上尾句）整段占住，避免报一堆子块
  const occupied: boolean[] = new Array(n).fill(false)
  const take = (list: RawCandidate[], into: RepeatCandidate[], countLines: boolean): void => {
    for (const cand of list) {
      let clash = false
      for (let b = cand.start; b < Math.min(n, cand.end); b += 1) {
        if (occupied[b]) { clash = true; break }
      }
      if (clash) continue
      const { start, end, ...pub } = cand
      into.push(pub)
      if (countLines) savedLines += cand.savedLines
      for (let b = start; b < Math.min(n, end); b += 1) occupied[b] = true
    }
  }

  const strict = sortCandidates(collect(true))
  const near = sortCandidates(collect(false))
  const suggested: RepeatCandidate[] = []
  const risky: RepeatCandidate[] = []
  const returns: RepeatCandidate[] = []
  const nearOut: RepeatCandidate[] = []
  let savedLines = 0

  // 严格档先占位：不跨段落的进建议，跨段落的单列人工判断，远距离回跳只列出
  take(strict.filter((c) => c.kind !== "return" && !c.crossesSection), suggested, true)
  take(strict.filter((c) => c.kind !== "return" && c.crossesSection), risky, false)
  take(strict.filter((c) => c.kind === "return"), returns, false)
  // 近似档只补严格档没覆盖到的地方
  take(near.filter((c) => c.tier === "near" && c.kind !== "return"), nearOut, false)

  return {
    bars: n,
    notes: voice.noteCount,
    barsPerLine,
    estimatedLines: Math.ceil(n / barsPerLine),
    suggested,
    risky,
    near: nearOut,
    returns,
    savedLines,
  }
}

const KIND_LABEL: Record<RepeatKind, string> = {
  exact: "完全重复",
  volta: "跳房子",
  return: "远距离回跳",
}

function range(start: number, length: number): string {
  return length <= 1 ? `第 ${start + 1} 小节` : `第 ${start + 1}–${start + length} 小节`
}

function describe(c: RepeatCandidate): string {
  const head = `【${KIND_LABEL[c.kind]}】`
  if (c.kind === "exact") {
    return `${head}${range(c.first, c.length)} ≡ ${range(c.second, c.length)}` +
      `（${c.length} 小节 / ${c.notes} 音${c.section ? ` / ${c.section}` : ""}）`
  }
  if (c.kind === "volta") {
    return `${head}${range(c.first, c.length)} 反复两遍，尾句 ${c.endingBars} 小节不同` +
      `（${range(c.second, c.length)} 起再奏；${c.notes} 音${c.section ? ` / ${c.section}` : ""}）`
  }
  return `${head}${range(c.first, c.length)} ≡ ${range(c.second, c.length)}` +
    `（中间隔 ${c.second - (c.first + c.length)} 小节；${c.length} 小节 / ${c.notes} 音）`
}

export function formatRepeatReport(report: RepeatReport, title: string, structure: LabEntry[]): string {
  const lines: string[] = []
  lines.push(`🔁 反复候选报告（只读，不改任何谱面）`)
  lines.push(`   《${title || "未命名"}》 ${report.bars} 小节 · ${report.notes} 音` +
    ` · 每行按 ${report.barsPerLine} 小节估算（现约 ${report.estimatedLines} 行）`)
  if (structure.length > 0) {
    const names = [...new Set(structure.map((s) => s.value).filter(Boolean))]
    if (names.length > 0) lines.push(`   段落：${names.join(" / ")}`)
  }
  lines.push("")

  if (report.suggested.length === 0 && report.risky.length === 0 &&
      report.near.length === 0 && report.returns.length === 0) {
    lines.push("   没有找到 ≥ 4 小节的重复块：这首歌按线性谱排就是最合适的。")
    return lines.join("\n")
  }

  lines.push("   建议压缩（逐音逐拍相同，同段落内）：")
  if (report.suggested.length === 0) lines.push("   （无）")
  report.suggested.forEach((c, i) => {
    lines.push(`   ${i + 1}. ${describe(c)}  → 省约 ${c.savedLines} 行`)
  })
  lines.push("")

  if (report.risky.length > 0) {
    lines.push("   结构成立但跨段落边界（反复不能跨段，需人工判断）：")
    report.risky.forEach((c, i) => {
      lines.push(`   ${i + 1}. ${describe(c)}  → 若能用可省约 ${c.savedLines} 行  ⚠️ 跨段落`)
    })
    lines.push("")
  }

  if (report.near.length > 0) {
    lines.push("   近似重复（音高相同、节奏不同，未计入省行）：")
    report.near.forEach((c, i) => {
      lines.push(`   ${i + 1}. ${describe(c)}`)
    })
    lines.push("")
  }

  if (report.returns.length > 0) {
    lines.push("   远距离回跳（不建议做成记号）：")
    report.returns.forEach((c) => {
      lines.push(`   - ${describe(c)}  → 表面省 ${c.savedLines} 行，但回跳会打断读谱`)
    })
    lines.push("")
  }

  lines.push(`   合计：建议 ${report.suggested.length} 处，约省 ${report.savedLines} 行` +
    `（现约 ${report.estimatedLines} 行，约 ${Math.round((report.savedLines / Math.max(1, report.estimatedLines)) * 100)}%）`)
  lines.push("   标准：只把 ≥4 小节、逐小节音符时值完全相同的块做成反复；完全重复优先，跳房子次之；")
  lines.push("         跨段落和远距离回跳不做。压缩后歌词槽要按新小节重排，音级本身不变。")
  return lines.join("\n")
}

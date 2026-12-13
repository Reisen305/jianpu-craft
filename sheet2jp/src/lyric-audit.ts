/**
 * 歌词反查碎音（只读）
 *
 * 转写会把一个持续音切成若干同音高的短音（AMT 过分割）。谱面单看分不清
 * 「一个字拖长」和「同一个字唱两下」，但歌词可以当独立证据：一行里字比音少时，
 * 一个字必然要盖住 ≥2 个音；如果这些音同音高、首尾零间隔，就按碎音候选处理
 * （LRC 里延长记号很少见，所以不靠它分档，只把它当额外确认）。
 *
 * 只用歌词做**候选**，不自动改谱：普通 LRC 只有行级时间，字落在哪个音上带猜测；
 * 合并还会改变时值分配和歌词槽位。
 *
 * 报告末尾给一份**合并方案**（`planFragMerges`）：先把候选全合上跑一遍配词，再按
 * 「本行合完变成字多音少（挤槽 / 字落到下一行 / 段首孤字 / 跨休止借音）」把不合适的那几处撤回，
 * 撤回顺序是合并时长最短的先撤。方案只读，真正改谱要把后一个音写成增时线并补时值。
 */
import type { AbcBar, AbcVoice } from "./abc.ts"
import { planSlots, type LyricLine, type SlotDetail, type SlotPlan, type SlotTarget } from "./lyrics.ts"
import type { LabEntry } from "./labels.ts"

/** 认作「延长」的记号：全角/半角波浪、破折号、省略号。片假名长音符 `ー` 不算（ハート 这种是拼写） */
const ELONG = /[—―～~…]/
const DECOR = /[　、。！？・｜;；:：]/
const KANA = /[ぁ-んァ-ヶ]/
const CREDIT = /^(作词|作歌|作曲|编曲|制作人|监制|出品|发行|原曲|翻唱|调教|混音|录音|母带|曲绘|绘图|后期|配唱)/

export interface MarkedLine extends LyricLine {
  /** 与 `slots` 等长：这个槽里的字后面跟了延音记号 */
  marked: boolean[]
}

/**
 * 和 `parseLrc` 同一套清洗规则，额外记下「字后面有没有延音记号」（清洗时记号会被删掉）。
 * 双语一行、注音、制作名单、翻译半句的处理都与正式配词一致，否则候选会对不上谱。
 */
export function parseMarkedLrc(source: string): MarkedLine[] {
  const out: MarkedLine[] = []
  for (const raw of source.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)]
    if (stamps.length === 0) continue
    let text = raw.replace(/\[(\d+):(\d+(?:\.\d+)?)\]/g, "").replace(/\[[^\]]*\]/g, "")
      .replace(/[（(][^）)]*[）)]/g, "")
    if (KANA.test(text) && /[,，]/.test(text)) text = text.split(/[,，]/)[0]
    if (CREDIT.test(text.trim())) continue
    if (!/[\u3040-\u30ff\u3400-\u9fffA-Za-z0-9]/.test(text)) continue

    const slots: string[] = []
    const marked: boolean[] = []
    let run = ""
    const flush = () => {
      for (const word of run.split(/\s+/)) {
        if (word) for (const part of word.split(/(?<=-)/)) { slots.push(part); marked.push(false) }
      }
      run = ""
    }
    // 记号跟在前一个字后面：先把 ASCII 段收尾，再标刚入槽的那个字
    const markLast = () => {
      flush()
      if (slots.length > 0) marked[slots.length - 1] = true
    }
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i]
      if (ELONG.test(ch)) {
        // `不思議～？` 这种是语气，不是延长：后面紧跟问号/叹号就不算
        if (!/^[?？！!]/.test(text.slice(i + 1).replace(/\s+/g, ""))) markLast()
        continue
      }
      if (DECOR.test(ch)) continue
      if (ch.charCodeAt(0) < 128) {
        run += ch
      } else {
        flush()
        slots.push(ch)
        marked.push(false)
      }
    }
    flush()
    if (slots.length === 0) continue

    const clean = slots.join(" ")
    for (const m of stamps) {
      const start = Number(m[1]) * 60 + Number(m[2])
      if (Number.isFinite(start)) out.push({ start, text: clean, slots, marked })
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

export interface AuditNote {
  /** 小节号（0 基） */
  bar: number
  index: number
  /** 这个音在扁平 targets 里的下标（用来取歌词槽） */
  targetIndex: number
  t: number
  end: number
  durQN: number
  midi: number
  written?: { degree: number; accidental: number; octave: number }
}

export interface FragmentedRun {
  /** 歌词里这个字标了延长记号（额外确认；不影响是否进候选） */
  mark: boolean
  /** 歌词行（1 基，按时间戳行计） */
  line: number
  time: number
  syllable: string
  section: string
  bar: number
  endBar: number
  notes: AuditNote[]
  mergedSec: number
  mergedBeats: number
  startsOnDownbeat: boolean
  crossesSection: boolean
}

export interface LyricAuditReport {
  title: string
  voice: string
  bars: number
  lines: number
  markedLines: number
  marksMatched: number
  marksUnmatched: number
  /** 全部候选，按合并时长从长到短 */
  candidates: FragmentedRun[]
  /** 其中歌词标了延长的条数 */
  markedCandidates: number
  /** 每档实际列出的条数上限 */
  top: number
  /** 全部零间隔同音高接合数（不限时长）；合并这些能减掉的音头数 */
  mergeableRuns: number
  /** 按歌词行看：合并能修哪几行 */
  lineRows: AuditLineRow[]
  /** 合并方案：先全合，再按「本行因合并而字多音少」撤回（只读，不写谱面） */
  mergePlan: FragMergePlan
}

/** 一处同音高零间隔接合：合掉第二个音（时值并进第一个） */
export interface FragMergeDecision {
  /** 第一个音的起点（秒） */
  time: number
  /** 第二个音的终点（秒） */
  endTime: number
  mergedSec: number
  /** 1 基歌词行号（按合并后的配词归属） */
  line: number
  notes: [string, string]
  section: string
}

export interface FragMergePlan {
  candidates: number
  keep: FragMergeDecision[]
  /** 撤回的接合：合上会让配词变差（挤出跨行/孤字，或让字往后借音） */
  revert: FragMergeDecision[]
  /** 不合并时的配词结果 */
  before: MergePlanStats
  /** 按方案合并后的配词结果 */
  after: MergePlanStats
}

export interface MergePlanStats {
  exact: number
  melisma: number
  packed: number
  borrowed: number
  unmatched: number
  /** 字多音少、同一乐句内借不到音，只能留空槽的字数 */
  missing: number
  /** 字落到下一行第一个音上的行数 */
  spills: number
  /** 段首孤字（本行第一个字后面隔着休止）的行数 */
  loneHeads: number
  /** 跨休止借音（借来的音前面是休止、后面还接乐句）的行数 */
  crossRest: number
}

/** 一行歌词的配平情况：合掉本行内的碎音之后，音头数还差几个 */
export interface AuditLineRow {
  /** 1 基歌词行号 */
  line: number
  time: number
  text: string
  /** 字数（一个字的音节数，按歌词清洗后的槽算） */
  syllables: number
  /** 落在这行的音头数 */
  attacks: number
  /** 这行里能合掉的音头数（同音高、零间隔、两端都是起音） */
  mergeable: number
  /** 合并后的音头数 */
  after: number
  /** 合并后是否正好配平 */
  balanced: boolean
}

export interface AuditOptions {
  structure?: LabEntry[]
  /** 最短合并时长（秒），默认 0.5 */
  minSec?: number
  /** 最多列几条，默认 15 */
  top?: number
}

/** 把小节摊成带真实秒数的音符时间轴；小节缺锚点返回 null */
function timeline(voice: AbcVoice): { targets: SlotTarget[]; notes: AuditNote[] } | null {
  const notes: AuditNote[] = []
  const targets: SlotTarget[] = []
  let tiedInto = false
  for (const bar of voice.bars) {
    const sec = barSeconds(bar)
    if (!sec) return null
    let qn = 0
    for (const [index, ev] of bar.events.entries()) {
      const durQN = ev.dur.num / ev.dur.den
      const t = sec.start + qn * sec.secPerQN
      const targetIndex = targets.length
      targets.push({
        t,
        dur: durQN,
        durSec: durQN * sec.secPerQN,
        isRest: ev.kind !== "note",
        pitch: ev.midi === null ? undefined : String(ev.midi),
        isAttack: ev.kind !== "note" || !tiedInto,
      })
      if (ev.kind === "note" && ev.midi !== null) {
        notes.push({
          bar: bar.index,
          index,
          targetIndex,
          t,
          end: t + durQN * sec.secPerQN,
          durQN,
          midi: ev.midi,
          written: ev.written,
        })
      }
      tiedInto = ev.kind === "note" && ev.tieToNext === true
      qn += durQN
    }
  }
  return { targets, notes }
}

function barSeconds(bar: AbcBar): { start: number; secPerQN: number } | null {
  if (typeof bar.startSec !== "number" || typeof bar.endSec !== "number" || !bar.meter) return null
  const barQN = (bar.meter[0] * 4) / bar.meter[1]
  const span = bar.endSec - bar.startSec
  return span > 0 && barQN > 0 ? { start: bar.startSec, secPerQN: span / barQN } : null
}

function spell(note: AuditNote): string {
  if (!note.written) return String(note.midi)
  const { degree, accidental, octave } = note.written
  const acc = accidental > 0 ? "#".repeat(accidental) : "b".repeat(-accidental)
  const oct = octave > 0 ? "'".repeat(octave) : ",".repeat(-octave)
  return `${acc}${degree}${oct}`
}

function sectionAtTime(structure: LabEntry[], t: number): string {
  return structure.find((s) => t >= s.start - 0.05 && t < s.end + 0.05)?.value ?? ""
}

/** 一行歌词排完之后的问题：字压到下一行、段首孤字、一个字挤两个音、跨休止借音 */
function planIssues(lines: LyricLine[], detail: (SlotDetail | undefined)[], targets: SlotTarget[]) {
  const perLine: number[][] = lines.map(() => [])
  const packed: number[] = []
  const crossRest: number[] = []
  detail.forEach((d, i) => {
    if (!d || !d.word || d.word === "-") return
    perLine[d.line]?.push(i)
    if ([...d.word].length > 1 && !packed.includes(d.line)) packed.push(d.line)
    // 借来的音前面就是休止、后面还接着乐句：这是把字推进了下一句，不是借用孤立音
    const prevRest = i === 0 || targets[i - 1].isRest
    const nextRest = i + 1 >= targets.length || targets[i + 1].isRest
    if (d.borrowed && prevRest && !nextRest && !crossRest.includes(d.line)) crossRest.push(d.line)
  })
  const spills: number[] = []
  const loneHeads: number[] = []
  perLine.forEach((idx, li) => {
    if (idx.length === 0) return
    const next = perLine[li + 1]
    if (next?.length && idx.some((i) => targets[i].t >= targets[next[0]].t - 1e-6)) spills.push(li)
    if (idx.length < 2) return
    const secondT = targets[idx[1]].t
    for (let i = idx[0] + 1; i < targets.length && targets[i].t < secondT - 1e-6; i += 1) {
      if (targets[i].isRest) { loneHeads.push(li); break }
    }
  })
  return { spills, loneHeads, packed, crossRest }
}

/** 合掉 `removed` 里的音：时值并进前一个音，后面的音不动（保留原始下标映射） */
function mergedTargets(targets: SlotTarget[], removed: Set<number>) {
  const out: SlotTarget[] = []
  const index: number[] = []
  targets.forEach((t, i) => {
    if (removed.has(i) && out.length > 0) {
      const last = out[out.length - 1]
      out[out.length - 1] = { ...last, dur: last.dur + t.dur, durSec: last.durSec + t.durSec }
      index.push(-1)
      return
    }
    index.push(out.length)
    out.push({ ...t })
  })
  return { targets: out, index }
}

interface MergePair { a: number; b: number; t: number; end: number; mergedSec: number }

/**
 * 合并方案：按「同音高、零间隔、两端都是起音」收集接合，再从**合并时长最长**的开始
 * 逐个试探能不能合——合上后配词不能比不合并更差（挤槽 / 字落到下一行 / 段首孤字 /
 * 跨休止借音不能变多，借音、没配上的字也不能变多）。不更差就留下，更差就撤回。
 *
 * 这样只会修「音多字少」的行（合掉多余音头正好配平），本来一字一音的行不会被合掉
 * 一整个音、把字挤到下一行；字本来就多、只差一个音头的行反而是往后借音，不靠合并。
 *
 * 只给方案，不改谱：真正落盘要把音变成增时线 `-`（合并后时值变化），属于改谱操作。
 */
function planFragMerges(
  targets: SlotTarget[], lines: MarkedLine[], notes: AuditNote[], base: SlotPlan, structure: LabEntry[],
): FragMergePlan {
  const pairs: MergePair[] = []
  for (let i = 0; i + 1 < notes.length; i += 1) {
    const a = notes[i]
    const b = notes[i + 1]
    if (a.midi !== b.midi) continue
    if (b.t - a.end > 0.015) continue
    if (!targets[a.targetIndex].isAttack || !targets[b.targetIndex].isAttack) continue
    pairs.push({ a: a.targetIndex, b: b.targetIndex, t: a.t, end: b.end, mergedSec: b.end - a.t })
  }

  const stat = (plan: SlotPlan, issues: { spills: number[]; loneHeads: number[]; crossRest: number[] }): MergePlanStats => ({
    exact: plan.stats.exact,
    melisma: plan.stats.melisma,
    packed: plan.stats.packed,
    borrowed: plan.stats.borrowed,
    unmatched: plan.stats.unmatched,
    missing: plan.stats.missing,
    spills: issues.spills.length,
    loneHeads: issues.loneHeads.length,
    crossRest: issues.crossRest.length,
  })
  const baseIssues = planIssues(lines, base.detail, targets)

  /** 音没落到任何槽（段首留空、转音）时，按时间找它所在的歌词行 */
  const lineAt = (t: number) => {
    let k = -1
    lines.forEach((l, i) => { if (l.start <= t + 1e-6) k = i })
    return k
  }

  const removed = new Set<number>()
  const simulate = () => {
    const { targets: t2, index } = mergedTargets(targets, removed)
    const plan = planSlots(t2, lines)
    const issues = planIssues(lines, plan.detail, t2)
    const lineOf = (orig: number) => {
      const k = index[orig]
      const d = k >= 0 ? plan.detail[k] : undefined
      return d ? d.line : -1
    }
    return { plan, issues, lineOf }
  }

  let sim = simulate()
  const baseStat = stat(base, baseIssues)
  const badCount = (s: MergePlanStats) => s.packed + s.spills + s.loneHeads + s.crossRest
  const baseBad = badCount(baseStat)
  const noWorse = (s: MergePlanStats) =>
    badCount(s) <= baseBad && s.borrowed <= baseStat.borrowed && s.unmatched <= baseStat.unmatched &&
    s.missing <= baseStat.missing
  const order = [...pairs].sort((x, y) => y.mergedSec - x.mergedSec || x.t - y.t)
  for (const p of order) {
    removed.add(p.b)
    const next = simulate()
    if (noWorse(stat(next.plan, next.issues))) sim = next
    else removed.delete(p.b)
  }

  // 接合归哪一行：优先看第一个音落进哪个槽，没落槽就按时间归属
  const pairLine = (p: MergePair) => {
    const li = sim.lineOf(p.a)
    return li >= 0 ? li : lineAt(p.t)
  }

  const noteAt = new Map(notes.map((n) => [n.targetIndex, n]))
  const decide = (p: MergePair): FragMergeDecision => {
    const a = noteAt.get(p.a)
    const b = noteAt.get(p.b)
    return {
      time: p.t,
      endTime: p.end,
      mergedSec: p.mergedSec,
      line: pairLine(p) + 1,
      notes: [a ? spell(a) : "?", b ? spell(b) : "?"],
      section: sectionAtTime(structure, p.t),
    }
  }
  const keep = pairs.filter((p) => removed.has(p.b)).map(decide).sort((a, b) => a.time - b.time)
  const revert = pairs.filter((p) => !removed.has(p.b)).map(decide).sort((a, b) => a.time - b.time)
  return {
    candidates: pairs.length,
    keep,
    revert,
    before: stat(base, baseIssues),
    after: stat(sim.plan, sim.issues),
  }
}

export function auditLyrics(
  voice: AbcVoice,
  lines: MarkedLine[],
  structure: LabEntry[],
  options: AuditOptions = {},
): LyricAuditReport | null {
  const tl = timeline(voice)
  if (!tl) return null
  const { notes, targets } = tl
  const plan = planSlots(targets, lines)
  const minSec = options.minSec ?? 0.5
  const top = options.top ?? 15

  const detailOf = (note: AuditNote): SlotDetail | undefined => plan.detail[note.targetIndex]
  // 每个「标了延长」的槽单独计数；同一个字重复出现时按槽的序号认，不按文字认
  const markKeys = lines.map((l) => l.slots.map((s, k) => (l.marked[k] && s ? s : null)))
  const matchedMarks = new Set<string>()
  const markedLines = lines.filter((l) => l.marked.some(Boolean)).length

  const runs: FragmentedRun[] = []
  for (let i = 0; i < notes.length; i += 1) {
    const first = notes[i]
    const d = detailOf(first)
    if (!d || d.word === "" || d.word === "-") continue
    const line = lines[d.line]
    if (!line) continue

    const hitMarks: number[] = []
    markKeys[d.line].forEach((word, k) => {
      if (word && (d.word.includes(word) || word.includes(d.word))) hitMarks.push(k)
    })
    const strong = hitMarks.length > 0
    for (const k of hitMarks) matchedMarks.add(`${d.line}:${k}`)

    const cluster = [first]
    let last = first
    for (let j = i + 1; j < notes.length; j += 1) {
      const next = notes[j]
      const nd = detailOf(next)
      // 只有同一个字的延音槽才算这一字的范围
      if (!nd || nd.word !== "-" || nd.line !== d.line) break
      if (next.t - last.end > 0.015) break // 中间有缝：重新起音
      if (next.midi !== first.midi) break // 换音高：正常的字内走音
      cluster.push(next)
      last = next
    }
    if (cluster.length < 2) continue
    const mergedSec = last.end - first.t
    if (mergedSec < minSec) continue

    const section = sectionAtTime(structure, first.t)
    const sectionEnd = sectionAtTime(structure, last.end - 0.001)
    const barStart = voice.bars[first.bar]?.startSec
    runs.push({
      mark: strong,
      line: d.line + 1,
      time: first.t,
      syllable: d.word,
      section,
      bar: first.bar,
      endBar: last.bar,
      notes: cluster,
      mergedSec,
      mergedBeats: cluster.reduce((n, x) => n + x.durQN, 0),
      startsOnDownbeat: typeof barStart === "number" && Math.abs(first.t - barStart) < 0.06,
      crossesSection: section !== "" && sectionEnd !== "" && section !== sectionEnd,
    })
  }

  let marksTotal = 0
  for (const l of lines) marksTotal += l.marked.filter(Boolean).length

  // 按歌词行对账：字数 vs 音头数，以及合掉碎音之后还剩多少。
  // 只统计「两端都是起音」的接合：连音弧的后半段本来就不是新音头，合它没有意义。
  const attacksByLine = new Map<number, number>()
  for (const note of notes) {
    if (!targets[note.targetIndex].isAttack) continue
    const d = detailOf(note)
    if (!d) continue
    attacksByLine.set(d.line, (attacksByLine.get(d.line) ?? 0) + 1)
  }
  const mergeableByLine = new Map<number, number>()
  let mergeableRuns = 0
  for (let i = 0; i + 1 < notes.length; i += 1) {
    const a = notes[i]
    const b = notes[i + 1]
    if (b.midi !== a.midi) continue // 换音高：字内走音
    if (b.t - a.end > 0.015) continue // 有缝：重新起音
    if (!targets[a.targetIndex].isAttack || !targets[b.targetIndex].isAttack) continue
    const d = detailOf(a)
    if (!d) continue
    mergeableRuns += 1
    mergeableByLine.set(d.line, (mergeableByLine.get(d.line) ?? 0) + 1)
  }
  const lineRows: AuditLineRow[] = []
  lines.forEach((l, i) => {
    const attacks = attacksByLine.get(i) ?? 0
    if (attacks === 0) return
    const mergeable = mergeableByLine.get(i) ?? 0
    const syllables = l.slots.length
    lineRows.push({
      line: i + 1,
      time: l.start,
      text: l.slots.join(""),
      syllables,
      attacks,
      mergeable,
      after: attacks - mergeable,
      balanced: attacks - mergeable === syllables,
    })
  })

  const bySize = (a: FragmentedRun, b: FragmentedRun) => b.mergedSec - a.mergedSec
  const sorted = runs.sort(bySize)
  return {
    title: "",
    voice: voice.name,
    bars: voice.bars.length,
    lines: lines.length,
    markedLines,
    marksMatched: matchedMarks.size,
    marksUnmatched: Math.max(0, marksTotal - matchedMarks.size),
    candidates: sorted.slice(0, top),
    markedCandidates: sorted.filter((r) => r.mark).length,
    top,
    mergeableRuns,
    lineRows,
    mergePlan: planFragMerges(targets, lines, notes, plan, structure),
  }
}

export function formatLyricAudit(report: LyricAuditReport): string {
  const out: string[] = []
  out.push("🎤 歌词反查碎音候选（只读，不改谱面）")
  out.push(`   《${report.title || "未命名"}》 声部 ${report.voice} · ${report.bars} 小节` +
    ` · 歌词 ${report.lines} 行（带延音记号 ${report.markedLines} 行）`)
  out.push("")
  const describe = (r: FragmentedRun, i: number) => {
    const bars = r.bar === r.endBar ? `第 ${r.bar + 1} 小节` : `第 ${r.bar + 1}–${r.endBar + 1} 小节`
    const notes = r.notes.map(spell).join(" ")
    const flags = [
      r.startsOnDownbeat ? "从小节线起（可能是重音，先别合）" : "",
      r.crossesSection ? "跨段落" : "",
    ].filter(Boolean).join("；")
    return `   ${i + 1}. ${bars} \`${notes}\` → 合 ${r.mergedBeats.toFixed(2)} 拍 / ${r.mergedSec.toFixed(2)}s` +
      `｜歌词「${r.syllable}」${r.mark ? "（标了延长）" : ""}${r.section ? `｜${r.section}` : ""}` +
      (flags ? `\n      ⚠ ${flags}` : "")
  }
  const bucket = (title: string, runs: FragmentedRun[]) => {
    out.push(`   ${title}：`)
    if (runs.length === 0) out.push("   （无）")
    runs.forEach((r, i) => out.push(describe(r, i)))
    out.push("")
  }
  bucket("碎音候选（一个字压在 ≥2 个同音高、零间隔的音上）", report.candidates)
  const truncated = report.candidates.length >= report.top ? `；只列前 ${report.top} 条（按时长排序）` : ""
  out.push(`   合计：${report.candidates.length} 处（其中 ${report.markedCandidates} 处歌词标了延长）${truncated}` +
    (report.marksUnmatched > 0 ? `；另有 ${report.marksUnmatched} 个延音记号没对上音符` : ""))
  out.push("   判定：同音高、零间隔才进候选；换音高＝字内走音，有缝＝重新起音。")
  out.push("         没有歌词约束时，这种接合多数是真的一字唱两下（人工谱 69%）；这里多了「一行字比音少」")
  out.push("         的约束，仍要人耳确认，从小节线起/跨段落的先留着。")
  out.push("         合并只改音符时长（跨小节用连音弧），歌词槽要按新时值重排。")

  // 逐行对账：合并是「按行」起作用的，单看候选列表看不出它能修哪一句
  const rows = report.lineRows
  const nowBalanced = rows.filter((r) => r.attacks === r.syllables).length
  const afterBalanced = rows.filter((r) => r.balanced).length
  // 合并是「按行」起作用的：修好几行、弄坏几行要分开算，只看净数会被两边抵消
  const fixed = rows.filter((r) => r.attacks !== r.syllables && r.balanced).length
  const broken = rows.filter((r) => r.attacks === r.syllables && !r.balanced).length
  // 合并后正好配平的行优先列（那才是「这一行的问题就是碎音」），其次按还差多少排
  const fixable = rows.filter((r) => r.mergeable > 0)
    .sort((a, b) => Number(b.balanced) - Number(a.balanced)
      || Math.abs(a.after - a.syllables) - Math.abs(b.after - b.syllables)
      || a.line - b.line)
  out.push("")
  out.push(`   按歌词行看：${rows.length} 行有音，现在 ${nowBalanced} 行配平；` +
    `全部 ${report.mergeableRuns} 处同音高接合都合掉后 ${afterBalanced} 行配平` +
    `（会修好 ${fixed} 行，但也会弄坏 ${broken} 行）`)
  if (broken > fixed) {
    out.push(`   ⚠ 净亏（修好 ${fixed} 行 / 弄坏 ${broken} 行）：本行已经配平的同音相接` +
      "多半是真的「一个字一个音、音高正好相同」，别合；字多音少的行才是主要问题，合并帮不上")
  }
  if (fixable.length === 0) {
    out.push("   （没有一行能靠合碎音改善：缺音的行要拆/补音头，不在这一步的范围内）")
  } else {
    out.push(`   有同音相接的行（合并后正好配平的是「这一行差的就是碎音」）：`)
    const list = fixable.slice(0, 20)
    for (const r of list) {
      const gapNow = r.attacks - r.syllables
      const gapAfter = r.after - r.syllables
      const verdict = r.balanced ? "✅ 合并后配平" :
        gapAfter < 0 ? `仍少 ${-gapAfter} 个音头` :
          (gapAfter === gapNow ? "没变化" : `仍多 ${gapAfter} 个音头`)
      out.push(`    第 ${String(r.line).padStart(2)} 行 [${r.time.toFixed(1)}s] 「${r.text}」` +
        ` ${r.syllables} 字 / ${r.attacks} 音｜可合 ${r.mergeable} 处 → ${r.after} 音｜${verdict}`)
    }
    if (fixable.length > list.length) out.push(`     （另 ${fixable.length - list.length} 行同样可合，未列出）`)
    out.push("   注：合并不改字数，只改「有几个音能领字」，所以只能往「音变少」的方向修；")
    out.push("       本来就缺音的行（字多音少）合并帮不上，要拆/补音头。")
  }

  // 合并方案：从长到短逐个试探，合上不比不合差才留下
  const mp = report.mergePlan
  out.push("")
  out.push(`   🧩 合并方案（只读，不改谱面）：同音高零缝接合 ${mp.candidates} 处` +
    ` → 建议合 ${mp.keep.length}、保留 ${mp.revert.length}`)
  if (mp.keep.length === 0) {
    out.push("   （没有一处值得合：合上要么让字落到休止前/下一行，要么让这行多借一个音）")
  } else {
    for (const m of mp.keep.slice(0, 20)) {
      const where = m.line > 0 ? `第 ${m.line} 行` : "行外"
      out.push(`     合 ${where} [${m.time.toFixed(2)}s] \`${m.notes.join(" ")}\` → ${m.mergedSec.toFixed(2)}s` +
        (m.section ? `｜${m.section}` : ""))
    }
    if (mp.keep.length > 20) out.push(`     （另 ${mp.keep.length - 20} 处未列出）`)
  }
  const b = mp.before
  const a = mp.after
  out.push(`   配词对比：挤槽 ${b.packed}→${a.packed}、越下一行 ${b.spills}→${a.spills}、` +
    `段首孤字 ${b.loneHeads}→${a.loneHeads}、跨休止 ${b.crossRest}→${a.crossRest}、` +
    `借音 ${b.borrowed}→${a.borrowed}、缺字 ${b.missing}→${a.missing}、一对一 ${b.exact}→${a.exact}`)
  out.push("   注：合并要改音符（把后一个音变成增时线并补时值），这一步只出方案，不写任何文件。")
  return out.join("\n")
}

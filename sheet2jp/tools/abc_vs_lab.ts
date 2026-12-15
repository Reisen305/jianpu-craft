/**
 * 稽核：**绕过 ABC**（走 beat.lab / events.tsv）到底会让 jpFun 少了什么。
 *
 * 背景：有 ABC 的曲子默认走 ABC，没 ABC 的曲子走 lab 路径。两条路的产物**并不等价**，
 * 而差异以前只在文档里零散提过（变拍号、附点压平）。2026-10-22 又发现两处**静默丢失**：
 *
 *   1. **空小节的音符事件为空** → 那一小节的和弦标注挂不上去（`renderVoiceBars` 只把和弦
 *      挂到「小节里第一个事件」上，事件数组空就什么都不挂，连 skippedChords 都不报）。
 *      实测《眠れる森の王子》143 个和弦掉到 101 个。
 *   2. **量化挤到同一子拍的后一个音被直接丢弃**（`buildBarEvents` 里 `steps <= overlap` 就
 *      `continue`），既不报警也不顺延。同一首丢了 30 个音（6%）。
 *
 * 两条都在 2026-10-22 修掉了（和弦 101→144、音符 478→507），现在这个工具用来盯**回归**：
 * 修过的项应当只剩零星个位数，尤其是「挂不上的和弦」应当为 0。
 *
 * 这个工具把「同一首曲子两条路各排一遍」的差异列成表，用来盯这类退化。
 *
 * 用法：
 *   node tools/abc_vs_lab.ts [输出根目录]        # 默认取 SHEETSAGE2_OUT_ROOT / SHEET2JP_AI_ROOT，或显式传目录
 *   node tools/abc_vs_lab.ts <目录> --song 关键词  # 只看匹配的曲子
 */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { parseAbc } from "../src/abc.ts"
import { fixMeterGlitches, parseFromLab } from "../src/fromlab.ts"
import { generateSource } from "../src/jpfun-source.ts"

const ENV_ROOT = process.env.SHEETSAGE2_OUT_ROOT
  ?? (process.env.SHEET2JP_AI_ROOT ? join(process.env.SHEET2JP_AI_ROOT, "outputs", "audio", "sheetsage2") : "")
const ROOT = process.argv[2] && !process.argv[2].startsWith("--")
  ? process.argv[2]
  : ENV_ROOT
if (!ROOT) {
  console.error("用法：node abc_vs_lab.ts <输出根目录> [--song 关键词]（或设置 SHEETSAGE2_OUT_ROOT / SHEET2JP_AI_ROOT）")
  process.exit(2)
}
const FILTER = (() => {
  const i = process.argv.indexOf("--song")
  return i >= 0 ? process.argv[i + 1] ?? "" : ""
})()

function readLabRows(dir: string, name: string) {
  const p = join(dir, name)
  if (!existsSync(p)) return []
  return readFileSync(p, "utf8").trim().split(/\r?\n/).filter(Boolean).map((line) => {
    const [start, end, symbol] = line.split(/\s+/)
    return { start: Number(start), end: Number(end), symbol: symbol ?? "" }
  })
}

function downbeatsOf(dir: string): number[] {
  return readLabRows(dir, "downbeat.lab").map((r) => r.start)
}

/** 谱里「落在小节里」的音符事件数（不含休止） */
function placedNotes(score: ReturnType<typeof parseAbc>): number {
  let n = 0
  for (const v of score.voices) for (const bar of v.bars) for (const e of bar.events) if (e.kind === "note") n += 1
  return n
}

/** 空事件的小节数（这类的和弦会挂不上） */
function barsWithNoEvents(score: ReturnType<typeof parseAbc>): number {
  const v = score.voices[0]
  if (!v) return 0
  return v.bars.filter((b) => b.events.length === 0).length
}

function stats(score: ReturnType<typeof parseAbc>, dir: string) {
  const chords = readLabRows(dir, "chord.lab")
  const g = generateSource(score, {
    chordTimeline: chords,
    downbeats: downbeatsOf(dir),
    octaveShift: -1,
    notation: "fixed",
    sections: false,
    // 关掉一切可能删小节的开关，纯粹比「同一份网格排出来的东西」
    collapseRests: false,
    dedupeAdjacentBars: false,
  })
  const count = (re: RegExp) => (g.source.match(re) ?? []).length
  return {
    bars: g.stats.bars,
    notes: g.stats.notes,
    chords: g.stats.chords,
    chordsDropped: g.stats.chordsDropped,
    ties: count(/@tie\(/g),
    meterChanges: count(/@meter\(/g),
    padded: g.stats.paddedBars,
    restGroups: count(/@rest\(/g),
    skippedChords: g.stats.skippedChords.length,
  }
}

let bad = 0
let checked = 0
const rows: string[] = []

console.log("音符＝落在小节里的音符事件数；chords＝真挂到谱面上的和弦数")
console.log("「丢失」只统计 ABC 有、lab 没有的项（负数＝lab 反而更多）\n")
console.log("歌曲".padEnd(30) + "路".padEnd(5) + "小节".padStart(5) + "音符".padStart(6)
  + "和弦".padStart(6) + "连音弧".padStart(7) + "变拍".padStart(5) + "补休止".padStart(7) + "空事件小节".padStart(9))

for (const name of readdirSync(ROOT).sort()) {
  if (FILTER && !name.includes(FILTER)) continue
  const dir = join(ROOT, name)
  const abcPath = join(dir, "score.abc")
  if (!existsSync(abcPath)) continue
  if (!existsSync(join(dir, "beat.lab"))) continue
  checked += 1

  const abcScore = parseAbc(readFileSync(abcPath, "utf8"))
  const labScore = parseFromLab(dir, [], "")
  if (!labScore) continue
  fixMeterGlitches(labScore, dir, labScore.warnings)

  const A = stats(abcScore, dir)
  const B = stats(labScore, dir)
  const voiceNotes = labScore.voices[0]?.noteCount ?? 0
  const placed = placedNotes(labScore)

  const fmt = (label: string, s: ReturnType<typeof stats>, noEv: number) =>
    label.padEnd(30) + "".padEnd(5)
    + String(s.bars).padStart(5) + String(s.notes).padStart(6)
    + String(s.chords).padStart(6) + String(s.ties).padStart(7)
    + String(s.meterChanges).padStart(5) + String(s.padded).padStart(7)
    + String(noEv).padStart(9)

  console.log(fmt(name, A, barsWithNoEvents(abcScore)))
  console.log(fmt("  └ lab（绕过 ABC）", B, barsWithNoEvents(labScore)))

  const lostChords = A.chords - B.chords
  const lostTies = A.ties - B.ties
  const lostMeters = A.meterChanges - B.meterChanges
  const lostNotes = A.notes - B.notes
  const noEvBars = barsWithNoEvents(labScore)
  const flags: string[] = []
  if (lostChords > 0) flags.push(`和弦少 ${lostChords}（${Math.round((100 * lostChords) / Math.max(1, A.chords))}%）`)
  if (lostNotes > 0) flags.push(`音符少 ${lostNotes}`)
  if (B.chordsDropped > 0) flags.push(`${B.chordsDropped} 个和弦挂不上`)
  if (lostTies > 0) flags.push(`连音弧少 ${lostTies}`)
  if (lostMeters > 0) flags.push(`变拍号少 ${lostMeters}`)
  if (noEvBars > 0) flags.push(`${noEvBars} 个小节根本没有事件`)
  if (voiceNotes > placed) flags.push(`量化时丢 ${voiceNotes - placed} 个音（未落进任何小节）`)
  if (flags.length) { bad += 1; console.log("   ⚠️  " + flags.join(" · ")) }
  console.log("")
  rows.push(name)
}

console.log(`—— 共检查 ${checked} 首（有 ABC 的），其中 ${bad} 首在 lab 路径上有退化`)

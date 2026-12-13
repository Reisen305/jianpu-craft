/**
 * 只读：逐行列出「.lrc 时间戳 vs 谱面落位」的差值，并折算成小节，给出该行的处理建议。
 * 用于整体平移解释不了的歌（判定为「局部漂移」的）：那些歌不是整首齐刷刷早一小节，
 * 而是个别行自己歪，只能一行一行看。
 *
 * 用法：node tools/lrc-line-candidates.mjs <songDir> <lrcPath> [--bundle <weblyric.mjs>] [--all] [--json <out.jsonl>]
 *   --all  连「差值 ≤ 0.35 s（视为已对齐）」的行一起打印（默认只打印需要看的行）
 *   --json 把同一张表按行追加成 JSONL（给 tools/lrc-tifa-align.py 的逐行结果对拍用；歌名取 songDir 的目录名）
 */
import { readFileSync, existsSync, appendFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

const args = process.argv.slice(2)
const flag = (n) => args.includes(n) ? args[args.indexOf(n) + 1] : null
const pos = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--")))
const [songDir, lrcPath] = pos
if (!songDir || !lrcPath) {
  console.error("用法：node tools/lrc-line-candidates.mjs <songDir> <lrcPath> [--bundle <weblyric.mjs>] [--all]")
  process.exit(2)
}
const bundle = flag("--bundle") ?? join(import.meta.dirname, "..", "dist", "weblyric.mjs")
const mod = await import(pathToFileURL(bundle).href)

const scorePath = join(songDir, "固定调简谱", "score.jp")
if (!existsSync(scorePath)) { console.error("没有", scorePath); process.exit(1) }
const source = readFileSync(scorePath, "utf8").split("\n").filter((l) => !/^\s*L[(\s:]/.test(l)).join("\n")
const downbeat = existsSync(join(songDir, "downbeat.lab"))
  ? mod.parseDownbeatLab(readFileSync(join(songDir, "downbeat.lab"), "utf8"))
  : null
const lrc = mod.decodeLrc(readFileSync(lrcPath))
const lines = mod.parseLrc(lrc)
const r = mod.attachLyrics({ source, lrc, downbeat, voice: null })
if (!r.ok) { console.error("配词失败：", r.reason); process.exit(1) }

const ts = (downbeat ?? []).map((x) => (typeof x === "number" ? x : x.t ?? x.beat ?? x.time)).filter(Number.isFinite)
const diffs = ts.slice(1).map((t, i) => t - ts[i]).sort((a, b) => a - b)
const barLen = diffs.length ? diffs[Math.floor(diffs.length / 2)] : NaN

// 报告里的逐行告警（缺字、挤字）按行号取回来，好在这张表里一起看见
const perLine = new Map()
for (const w of r.report.warnings ?? []) {
  const m = w.match(/歌词第 (\d+) 行/)
  if (m) perLine.set(Number(m[1]), (perLine.get(Number(m[1])) ?? []).concat(w.trim()))
}

console.log(`${songDir}  小节长 ${Number.isFinite(barLen) ? barLen.toFixed(2) : "?"}s  `
  + `行 ${lines.length}  配上 ${r.report.lineMarks.length}  缺字 ${r.report.missing}  挤字 ${r.report.overflow}  借音 ${r.report.borrowed}`)
console.log("行   LRC戳    谱面落位    差值    折算        判定 / 建议")
let shown = 0
const jsonOut = flag("--json")
const jsonRows = []
for (const mk of r.report.lineMarks) {
  const stamp = lines[mk.line - 1]?.start
  if (stamp === undefined) continue
  const d = mk.t - stamp
  const k = Number.isFinite(barLen) ? Math.round(d / barLen) : 0
  const residual = d - k * barLen
  let verdict
  if (Math.abs(d) <= 0.35) verdict = "已对齐，无需动"
  else if (Number.isFinite(barLen) && Math.abs(residual) <= 0.35 && k !== 0) verdict = `整小节错位：戳该${k > 0 ? "+" : ""}${(k * barLen).toFixed(2)}s（差 ${k} 小节）`
  else if (Math.abs(d) <= 1.0) verdict = `不足一小节的漂移（${d > 0 ? "戳偏早" : "戳偏晚"} ${Math.abs(d).toFixed(2)}s）：要挪只能手动，自动平移会把整首带歪`
  else verdict = `大幅漂移 ${d.toFixed(2)}s：多半是这一行的断句和谱面乐句不是一一对应`
  if (jsonOut) {
    // 只存数，判定留到对拍时按同一套阈值现算，免得两边各写一份规则
    jsonRows.push(JSON.stringify({
      name: songDir.replace(/\/+$/, "").split("/").pop(),
      line: mk.line, text: lines[mk.line - 1]?.text ?? "",
      stamp: +stamp.toFixed(3), scoreT: +mk.t.toFixed(3), diff: +d.toFixed(3),
      barLen: Number.isFinite(barLen) ? +barLen.toFixed(3) : null,
    }))
  }
  const extra = perLine.get(mk.line)?.map((w) => w.replace(/\s+/g, " ")).join(" / ")
  if (!flag("--all") && verdict === "已对齐，无需动" && !extra) continue
  shown += 1
  console.log(
    `${String(mk.line).padStart(2)}  ${stamp.toFixed(2).padStart(7)}  ${mk.t.toFixed(2).padStart(9)}  `
    + `${(d >= 0 ? "+" : "") + d.toFixed(2)}  ${k === 0 ? "  —  " : `${k > 0 ? "+" : ""}${k} 小节`}  ${verdict}`
    + (extra ? `\n      ⚠ ${extra.slice(0, 120)}` : ""),
  )
}
console.log(shown ? `（共 ${shown} 行需要看；--all 可以连已对齐的行一起列）` : "没有需要处理的行")

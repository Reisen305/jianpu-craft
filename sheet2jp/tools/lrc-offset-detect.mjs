/**
 * 只读：批量检测「.lrc 时间戳 vs 谱面落位」的整体偏移，给每首一个判定。
 * 用途是决定「这首的 LRC 要不要整首平移」——只有整首恒定偏移的才安全，
 * 局部漂移的（多半是歌词自动对齐本身就一行行不准）平移会把好的也带歪。
 *
 * 用法：node tools/lrc-offset-detect.mjs [--bundle <weblyric.mjs>] [--root <产物目录>] [--out <a.jsonl>]
 * 输出 JSONL 给 tools/lrc-audio-check.py 当输入（音频裁判：判断错的到底是 LRC 还是谱面）。
 */
import { readFileSync, existsSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

const args = process.argv.slice(2)
const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d)
const BUNDLE = opt("--bundle", join(import.meta.dirname, "..", "dist", "weblyric.mjs"))
const DEFAULT_ROOT = process.env.SHEETSAGE2_OUT_ROOT
  || (process.env.SHEET2JP_AI_ROOT ? join(process.env.SHEET2JP_AI_ROOT, "outputs", "audio", "sheetsage2") : "")
const ROOT = opt("--root", DEFAULT_ROOT)
if (!ROOT) {
  console.error("缺少 --root：请传产物目录，或设置 SHEETSAGE2_OUT_ROOT / SHEET2JP_AI_ROOT 环境变量")
  process.exit(2)
}
const OUT = opt("--out", join(tmpdir(), "lrc-offset.jsonl"))
const mod = await import(pathToFileURL(BUNDLE).href)

const table = JSON.parse(readFileSync(join(ROOT, "audio_sources.json"), "utf8"))
const srcPath = (v) => (typeof v === "string" ? v : v?.posix ?? v?.win ?? null)
const med = (a) => (a.length ? a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)] : NaN)
const quant = (a, p) => {
  const s = a.slice().sort((x, y) => x - y)
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))] : NaN
}

const rows = []
for (const name of readdirSync(ROOT).sort()) {
  const dir = join(ROOT, name)
  if (name.startsWith(".") || !existsSync(join(dir, "固定调简谱", "score.jp"))) continue
  const audio = srcPath(table[name] ?? table[name.split("·")[0]] ?? null)
  const lrcPath = audio ? audio.replace(/\.[^./\\]+$/, ".lrc") : null
  if (!lrcPath || !existsSync(lrcPath)) continue
  const source = readFileSync(join(dir, "固定调简谱", "score.jp"), "utf8").split("\n").filter((l) => !/^\s*L[(\s:]/.test(l)).join("\n")
  const downbeat = existsSync(join(dir, "downbeat.lab")) ? mod.parseDownbeatLab(readFileSync(join(dir, "downbeat.lab"), "utf8")) : null
  const lrc = mod.decodeLrc(readFileSync(lrcPath))
  let r
  try { r = mod.attachLyrics({ source, lrc, downbeat, voice: null }) } catch { continue }
  if (!r.ok) { rows.push({ name, dir, lrcPath, skip: r.reason.slice(0, 60) }); continue }
  const ts = (downbeat ?? []).map((x) => (typeof x === "number" ? x : x.t ?? x.beat ?? x.time)).filter(Number.isFinite)
  const barLen = ts.length > 2 ? med(ts.slice(1).map((t, i) => t - ts[i])) : NaN
  const lines = mod.parseLrc(lrc)
  const d = []
  for (const mk of r.report.lineMarks) {
    const s = lines[mk.line - 1]?.start
    if (s !== undefined) d.push(mk.t - s)
  }
  if (d.length < 5) { rows.push({ name, dir, lrcPath, skip: `可对比的行只有 ${d.length}` }); continue }
  const median = med(d)
  const iqr = quant(d, 0.75) - quant(d, 0.25)
  const within = d.filter((x) => Math.abs(x - median) <= 0.6).length / d.length
  const k = Number.isFinite(barLen) ? Math.round(median / barLen) : 0
  const uniform = iqr <= 0.8 && within >= 0.8
  let verdict
  if (Math.abs(median) < 0.35) verdict = "基本对齐"
  else if (uniform && Math.abs(k) >= 1 && Math.abs(median - k * barLen) <= 0.6) verdict = `整首恒定 ${k > 0 ? "早" : "晚"} ${Math.abs(k)} 小节`
  else if (uniform) verdict = "整首恒定（非小节整数倍）"
  else if (Math.abs(median) >= 0.5 && within >= 0.55) verdict = "主体恒定 + 少数行漂移"
  else verdict = "局部漂移"
  rows.push({
    name, dir, lrcPath, audio: existsSync(audio) ? audio : null,
    lines: lines.length, compared: d.length, barLen: +Number(barLen).toFixed(3),
    median: +median.toFixed(2), iqr: +iqr.toFixed(2), within: +within.toFixed(2), k, verdict,
    missing: r.report.missing, overflow: r.report.overflow, exact: r.report.exact,
    borrowed: r.report.borrowed, unmatched: r.report.unmatched,
  })
}
writeFileSync(OUT, rows.map((x) => JSON.stringify(x)).join("\n"))
const byV = {}
for (const x of rows) { const key = x.verdict ?? x.skip; byV[key] = (byV[key] ?? 0) + 1 }
console.log(`共 ${rows.length} 首：`, JSON.stringify(byV, null, 0))
console.log("歌".padEnd(34), "小节长", "中位差", "IQR", "恒定%", "k", "缺字", "借音", "判定")
for (const x of rows.filter((y) => y.verdict).sort((a, b) => Math.abs(b.median) - Math.abs(a.median))) {
  console.log(
    x.name.slice(0, 32).padEnd(34), String(x.barLen).padStart(6), String(x.median).padStart(6),
    String(x.iqr).padStart(5), String(Math.round(x.within * 100) + "%").padStart(6), String(x.k).padStart(3),
    String(x.missing).padStart(5), String(x.borrowed).padStart(5), " ", x.verdict,
  )
}
console.log(`\n判定含义：整首恒定=可以整首平移（还要过音频裁判）；局部漂移=逐行不准，用 tools/lrc-line-candidates.mjs 出行级清单。`)
console.log(`JSONL → ${OUT}`)

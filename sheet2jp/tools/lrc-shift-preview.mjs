/**
 * 只读：预览「把 .lrc 整体平移 delta 秒」会怎么影响配词，并可顺手渲染出 SVG 给你听/看。
 * 不写真实 .lrc——平移后的歌词只落在 --scratch 目录里，确认无误再手工写回。
 *
 * 用法：node tools/lrc-shift-preview.mjs <songDir> <lrcPath> <delta1,delta,...>
 *         [--bundle <weblyric.mjs>] [--scratch <dir>] [--render <outRoot>]
 * 看什么：`行首落位` 是每行第一个字挂在第几秒那个音上。平移若不改变行首落位，
 * 说明谱面配词本来就靠借音硬撑到正确位置，平移只是让 LRC 的戳追上谱面；
 * 若 exact 掉、延音涨，那是行内分字变了，得逐行听。
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { renderToFiles } from "../src/render.ts"

const args = process.argv.slice(2)
const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d)
const pos = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--")))
const [songDir, lrcPath, deltasArg] = pos
if (!songDir || !lrcPath || !deltasArg) {
  console.error("用法：node tools/lrc-shift-preview.mjs <songDir> <lrcPath> <delta1,delta,...> [--bundle ...] [--scratch ...] [--render ...]")
  process.exit(2)
}
const mod = await import(pathToFileURL(opt("--bundle", join(import.meta.dirname, "..", "dist", "weblyric.mjs"))).href)
const scratch = opt("--scratch", join(tmpdir(), "xq-lrc-shift-preview"))
const renderRoot = opt("--render", null)
mkdirSync(scratch, { recursive: true })

/** 只动 [mm:ss.xx]；元数据行（[ti:] [by:] [offset:] 与 JSON 头）原样保留，负数夹到 0 */
const shift = (text, sec) => text.replace(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g, (w, m, s, cs) => {
  const t = Number(m) * 60 + Number(s) + (cs ? Number(cs.padEnd(3, "0")) / 1000 : 0)
  const n = Math.max(0, t + sec)
  let mm = Math.floor(n / 60), ss = Math.floor(n % 60), cc = Math.round((n - Math.floor(n)) * 100)
  if (cc === 100) { cc = 0; ss += 1 }
  if (ss === 60) { ss = 0; mm += 1 }
  return `[${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}.${String(cc).padStart(2, "0")}]`
})

const source = readFileSync(join(songDir, "固定调简谱", "score.jp"), "utf8").split("\n").filter((l) => !/^\s*L[(\s:]/.test(l)).join("\n")
const downbeat = existsSync(join(songDir, "downbeat.lab")) ? mod.parseDownbeatLab(readFileSync(join(songDir, "downbeat.lab"), "utf8")) : null
const tag = (d) => (Math.abs(d) < 0.001 ? "基准(0s)" : `${d > 0 ? "+" : ""}${d}s`)

for (const d of deltasArg.split(",").map(Number)) {
  const p = join(scratch, `preview${songDir.replace(/\W+/g, "").slice(-12)}${String(d).replace("-", "m").replace(".", "_")}.lrc`)
  writeFileSync(p, Math.abs(d) < 0.001 ? readFileSync(lrcPath, "utf8") : shift(readFileSync(lrcPath, "utf8"), d))
  const lrc = mod.decodeLrc(readFileSync(p))
  const r = mod.attachLyrics({ source, lrc, downbeat, voice: null })
  if (!r.ok) { console.log(tag(d).padEnd(12), "配词失败：", r.reason); continue }
  const rep = r.report
  const lines = mod.parseLrc(lrc)
  let sum = 0
  for (const mk of rep.lineMarks) { const s = lines[mk.line - 1]?.start; if (s !== undefined) sum += Math.abs(mk.t - s) }
  console.log(
    `${tag(d).padEnd(12)} 平均差 ${(sum / Math.max(1, rep.lineMarks.length)).toFixed(2).padStart(5)}s` +
    ` 一字一音 ${String(rep.exact).padStart(3)} 延音 ${String(rep.melisma).padStart(3)}` +
    ` 借音 ${String(rep.borrowed).padStart(3)} 缺字 ${String(rep.missing).padStart(3)}` +
    ` 挤字 ${String(rep.overflow).padStart(2)} 未配 ${String(rep.unmatched).padStart(2)}`,
  )
  console.log("             行首落位 →", rep.lineMarks.slice(0, 6)
    .map((mk) => `${mk.line}:${mk.t.toFixed(1)}(戳${(lines[mk.line - 1]?.start ?? NaN).toFixed(1)})`).join(" "))
  if (renderRoot) {
    const t = `d${String(d).replace("-", "m").replace(".", "_")}`
    const out = renderToFiles(r.source, { outDir: join(renderRoot, t), name: `cmp-${t}`, formats: ["svg"] })
    console.log("             渲染 →", join(renderRoot, t, `cmp-${t}-1.svg`), `（${out.files.length} 页）`)
  }
}
if (renderRoot === null) console.log("\n加 --render <目录> 可以给每档出一套 SVG。")

/**
 * 首页卡片标记用的配词体检（只读，不改任何产物）。
 * 服务器（server.py）先解析好每首歌的谱面与 .lrc 路径，写成清单交给这里；
 * 路径解析只留在 Python 一处，这个脚本不自己找文件。
 *
 * 用法：node lyric-scan.mjs <manifest.json> <out.json>
 *   manifest: [{ "name": 歌名, "score": score.jp 路径, "lrc": .lrc 路径, "kana": kana.lab 路径|null,
 *                "downbeat": downbeat.lab 路径|null }]
 *   out:      { "songs": { 歌名: { ok, t, exact, melisma, missing, overflow, packed, borrowed,
 *                                  unmatched, lines, marks } | { ok:false, t, reason } } }
 *
 * 与网页 /api/compile 走同一条配词链（同一个 dist/weblyric.mjs、同一份 attachLyrics 入参），
 * 所以卡片上的颜色就是用户点开这首歌在谱面上看到的配词结果。
 */
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

const [manifestPath, outPath] = process.argv.slice(2)
if (!manifestPath || !outPath) {
  console.error("用法：node lyric-scan.mjs <manifest.json> <out.json>")
  process.exit(2)
}
// sheet2jp 的网页配词模块：dist 是双系统共用的产物，缺了就直接报错，不静默出空标记
const mod = await import(pathToFileURL(
  process.env.XQ_WEBLYRIC_BUNDLE ?? join(import.meta.dirname, "..", "sheet2jp", "dist", "weblyric.mjs"),
).href)

const items = JSON.parse(readFileSync(manifestPath, "utf8"))
const stats = {}
for (const it of items) {
  // 每首歌单独记体检时刻：Python 端拿 score.jp / .lrc 的 mtime 和它比，
  // 体检之后又改过的谱在卡片上标成「待复检」，不用旧数字冒充现状
  const t = Date.now()
  try {
    const r = mod.attachLyrics({
      source: readFileSync(it.score, "utf8"),
      lrc: mod.decodeLrc(readFileSync(it.lrc)),
      kana: it.kana ? readFileSync(it.kana, "utf8") : null,
      downbeat: it.downbeat ? mod.parseDownbeatLab(readFileSync(it.downbeat, "utf8")) : null,
      voice: null,
    })
    stats[it.name] = r.ok
      ? {
        ok: true, t, exact: r.report.exact, melisma: r.report.melisma, missing: r.report.missing,
        overflow: r.report.overflow, packed: r.report.packed, borrowed: r.report.borrowed,
        unmatched: r.report.unmatched, lines: r.report.lines, marks: r.report.lineMarks.length,
      }
      : { ok: false, t, reason: String(r.reason).slice(0, 160) }
  } catch (e) {
    stats[it.name] = { ok: false, t, reason: `${e?.message ?? e}`.slice(0, 160) }
  }
  // 每首落盘一次：几十首要跑几秒，中途被杀也能保住已算出的部分
  writeFileSync(outPath, JSON.stringify({ songs: stats }))
}
console.log(`配词体检完成：${Object.keys(stats).length} 首（ok=${Object.values(stats).filter((s) => s.ok).length}）`)

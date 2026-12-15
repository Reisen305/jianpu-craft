/**
 * 把谱面上已经固化的 `L:` 反解成「每行一份固定槽」，写进该谱组目录的 `.lyric-lines.json`。
 *
 * 为什么要这一步：`L:` 是全曲一条扁平序列，槽与音严格 1:1。人工在两个音上合并出一个
 * `{なら}`，就得在别处补一个空槽，补的位置一换，后面每个句首都得重挪一遍。
 * 反解成「每行一份」之后，行与行互不影响——合并只动那一行，改完「重新固化」一次即可。
 *
 * 用法：
 *   node tools/lyric-lines-import.mjs --group "<产物目录>/<歌名>/固定调简谱" --lrc "<同名.lrc>"
 *   可加 --kana "<song>/kana.lab"（有就按读音摊，键与网页里一致）
 *   可加 --write 落盘（默认只打印统计与预览）；--json 只输出机器可读结果
 *   可加 --no-keep 丢掉表里原有的 skip 等条目（默认保留）
 */
import { readFileSync, writeFileSync, existsSync, readdirSync, renameSync } from "node:fs"
import { join, dirname, resolve } from "node:path"
import { pathToFileURL } from "node:url"

const args = process.argv.slice(2)
const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d)
const has = (n) => args.includes(n)
const BUNDLE = resolve(opt("--bundle", join(import.meta.dirname, "..", "dist", "weblyric.mjs")))

const group = opt("--group", "")
if (!group) {
  console.error("缺少 --group：请传某一组谱面的目录（里面有 score.jp）")
  process.exit(2)
}
const scorePath = join(group, "score.jp")
if (!existsSync(scorePath)) {
  console.error(`没有谱面：${scorePath}`)
  process.exit(2)
}

// .lrc：优先用给的；否则在歌曲目录里找唯一一份
let lrcPath = opt("--lrc", "")
if (!lrcPath) {
  const songDir = dirname(resolve(group))
  const cands = existsSync(songDir)
    ? readdirSync(songDir).filter((f) => f.toLowerCase().endsWith(".lrc"))
    : []
  if (cands.length === 1) lrcPath = join(songDir, cands[0])
  else if (cands.length > 1) {
    console.error(`歌曲目录里有 ${cands.length} 份 .lrc，请用 --lrc 指定：${cands.join(", ")}`)
    process.exit(2)
  }
}
if (!lrcPath || !existsSync(lrcPath)) {
  console.error("找不到 .lrc：请用 --lrc 指定")
  process.exit(2)
}

const kanaPath = opt("--kana", join(dirname(resolve(group)), "kana.lab"))
const source = readFileSync(scorePath, "utf8")
const lrc = readFileSync(lrcPath, "utf8")
const kana = existsSync(kanaPath) ? readFileSync(kanaPath, "utf8") : null

const mod = await import(pathToFileURL(BUNDLE).href)
const r = mod.importLyricLines(source, lrc, kana)
if (!r.ok) {
  console.error(`反解失败：${r.reason}`)
  process.exit(1)
}

const modesFile = join(group, ".lyric-lines.json")
let old = {}
if (existsSync(modesFile)) {
  try {
    const data = JSON.parse(readFileSync(modesFile, "utf8"))
    if (data && typeof data.lines === "object" && data.lines) old = data.lines
  } catch {
    old = {}
  }
}
const merged = has("--no-keep") ? { ...r.modes } : { ...old, ...r.modes }

if (has("--json")) {
  console.log(JSON.stringify({
    ok: true, group, lrc: lrcPath, kana: kana ? kanaPath : null,
    lines: r.lines, mergedSlots: r.merged, unaligned: r.unaligned, skipped: r.skipped,
    total: Object.keys(merged).length, modesFile,
  }))
} else {
  console.log(`谱面：${scorePath}`)
  console.log(`歌词：${lrcPath}${kana ? `（读音 ${kanaPath}）` : "（无读音底稿，按汉字摊）"}`)
  console.log(`反解：${r.lines} 行；不唱 ${r.skipped} 行；一槽多字 ${r.merged} 处；对不上的槽 ${r.unaligned} 个`)
  const keys = Object.keys(r.modes)
  for (const k of keys.slice(0, 8)) {
    console.log(`  ${k} → ${r.modes[k].slots.map((s) => (s === "" ? "{}" : `{${s}}`)).join(" ")}`)
  }
  if (keys.length > 8) console.log(`  … 另有 ${keys.length - 8} 行`)
  console.log(has("--write") ? `写入：${modesFile}（共 ${Object.keys(merged).length} 条）` : "（预览，未落盘；加 --write 写入）")
}

if (has("--write")) {
  const tmp = modesFile + ".tmp"
  writeFileSync(tmp, JSON.stringify({ v: 1, lines: merged }, null, 1), "utf8")
  renameSync(tmp, modesFile)
}
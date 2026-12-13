/**
 * 把音频裁判的差值写回 .lrc 时间戳（词行面板「🔧 应用偏移修复」的后半程）。
 *
 * 用法：
 *   node lyric-fix.mjs <lrc 路径> --mode uniform --shift <秒>
 *   node lyric-fix.mjs <lrc 路径> --mode lines --audio <逐行明细.json> [kana.lab 路径]
 *   出：{ ok, mode, changed, clamped, conflicts, keyMap, backup }
 *
 * uniform＝所有时间戳整体挪 shift 秒（裁判判「整首恒定偏移」才给得出 shift）；
 * lines＝只挪「过门且认得上」的行，每行 += 它自己的差值（attachAudioDeltas 与面板同一套认领，
 * 没过门／没认上／被跳过的行不进明细，自然不动）。同戳两行要挪去不同地方的冲突记 null＝不动。
 * 挪成负数的钳到 0。只改时间戳标签，正文、名单、注音一个字节不动；写回统一 UTF-8
 * （读侧 decodeLrc 认 GBK/Big5 等，写不回原编码——播放器都认 UTF-8，留档里保住原始字节）。
 * 改前留档 `<原名>.bak-时间戳`（与 score.jp 同一套命名，wx 占坑不覆盖），临时文件 + rename 原子落盘。
 *
 * keyMap 给状态表迁移用：词行键＝「百分秒|文本」（lyricLineKey），戳挪了键就变，
 * 不迁移的话人工「跳过/固定」全成孤儿。uniform 迁全部解析出的行，lines 只迁真挪了的行；
 * 键仍由 Node 一处算，Python 只拿映射照搬。名单/占位行没有键（parseLrc 滤掉了），
 * 它们的戳照挪、状态表里原有的孤儿键保持原样（本来就是孤儿）。
 */
import { readFileSync, writeFileSync, renameSync } from "node:fs"
import { basename, join } from "node:path"
import { pathToFileURL } from "node:url"

const argv = process.argv.slice(2)
const flags = {}
const rest = []
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i].startsWith("--")) {
    flags[argv[i].slice(2)] = argv[i + 1] ?? ""
    i += 1
  } else rest.push(argv[i])
}
const [lrcPath, kanaArg] = rest
const kanaPath = flags.kana || kanaArg
const mode = flags.mode
const shift = Number(flags.shift)
const usage = { error: "用法：node lyric-fix.mjs <lrc 路径> --mode uniform --shift <秒> | --mode lines --audio <明细.json> [kana.lab 路径]" }
if (!lrcPath || (mode !== "uniform" && mode !== "lines")
  || (mode === "uniform" && !Number.isFinite(shift)) || (mode === "lines" && !flags.audio)) {
  console.log(JSON.stringify(usage))
  process.exit(2)
}
const mod = await import(pathToFileURL(
  process.env.XQ_WEBLYRIC_BUNDLE ?? join(import.meta.dirname, "..", "sheet2jp", "dist", "weblyric.mjs"),
).href)

// 与 parseLrc 的 TIME_TAG 同一形状：全行匹配（一行可以有多个戳），[ti:] [offset:] 这类不沾
const TIME_TAG = /\[(\d+):(\d+(?:\.\d+)?)\]/g
const fmtTag = (cs) => `[${String(Math.floor(cs / 6000)).padStart(2, "0")}:`
  + `${String(Math.floor(cs / 100) % 60).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}]`

/** 与 server.py 的 bak_name 同一套：wx 占坑，同一秒连打两次挂 -2、-3，不盖上一份 */
function backup(path, bytes) {
  const t = new Date()
  const p = (n) => String(n).padStart(2, "0")
  const stamp = `${t.getFullYear()}${p(t.getMonth() + 1)}${p(t.getDate())}-${p(t.getHours())}${p(t.getMinutes())}${p(t.getSeconds())}`
  const stem = `${basename(path)}.bak-${stamp}`
  let cand = join(path, "..", stem)
  for (let n = 2; ; n += 1) {
    try {
      writeFileSync(cand, bytes, { flag: "wx" })
      return cand
    } catch (e) {
      if (e?.code !== "EEXIST") throw e
      cand = join(path, "..", `${stem}-${n}`)
    }
  }
}

try {
  const bytes = readFileSync(lrcPath)
  const text = mod.decodeLrc(bytes)
  const lines = mod.parseLrc(text, kanaPath ? mod.parseKanaLab(readFileSync(kanaPath, "utf8")) : undefined)
  const keyMap = {}
  let conflicts = 0
  let clamped = 0
  let pick // (旧百分秒) => 新百分秒 | null（null＝这个戳不动）
  if (mode === "uniform") {
    const shiftCs = Math.round(shift * 100)
    pick = (cs) => Math.max(0, cs + shiftCs)
    for (const l of lines) {
      const cs = Math.round(l.start * 100)
      const neo = Math.max(0, cs + shiftCs)
      if (neo !== cs) keyMap[mod.lyricLineKey(l)] = `${neo}|${l.text}`
    }
  } else {
    const detail = JSON.parse(readFileSync(flags.audio, "utf8"))
    const deltas = mod.attachAudioDeltas(lines, Array.isArray(detail) ? detail : null)
    const map = new Map()
    lines.forEach((l, i) => {
      const a = deltas[i]
      if (!a || !a.usable || typeof a.delta !== "number") return
      const cs = Math.round(l.start * 100)
      const raw = cs + Math.round(a.delta * 100)
      const neo = Math.max(0, raw)
      if (neo === cs) return
      if (raw < 0) clamped += 1
      if (map.has(cs) && map.get(cs) !== neo) {
        map.set(cs, null) // 同戳两行（如对唱）各认各的差值：说不清听谁的，这个戳不动
        conflicts += 1
      } else if (!map.has(cs)) map.set(cs, neo)
    })
    pick = (cs) => (map.has(cs) ? map.get(cs) : null)
    for (const l of lines) {
      const cs = Math.round(l.start * 100)
      const neo = map.get(cs)
      if (typeof neo === "number" && neo !== cs) keyMap[mod.lyricLineKey(l)] = `${neo}|${l.text}`
    }
  }
  let changed = 0
  const out = text.replace(TIME_TAG, (m, mm, ss) => {
    const cs = Math.round((Number(mm) * 60 + Number(ss)) * 100)
    const neo = pick(cs)
    if (typeof neo !== "number" || neo === cs) return m
    if (mode === "uniform" && cs + Math.round(shift * 100) < 0) clamped += 1
    changed += 1
    return fmtTag(neo)
  })
  if (!changed) {
    console.log(JSON.stringify({ ok: true, mode, changed: 0, clamped: 0, conflicts, keyMap: {}, backup: null }))
  } else {
    const bak = backup(lrcPath, bytes)
    const tmp = `${lrcPath}.tmp-${process.pid}`
    writeFileSync(tmp, out, "utf8")
    renameSync(tmp, lrcPath)
    console.log(JSON.stringify({ ok: true, mode, changed, clamped, conflicts, keyMap, backup: basename(bak) }))
  }
} catch (e) {
  console.log(JSON.stringify({ error: `${e?.message ?? e}`.slice(0, 300) }))
  process.exit(1)
}
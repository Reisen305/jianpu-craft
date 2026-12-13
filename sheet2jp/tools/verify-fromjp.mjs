#!/usr/bin/env node
/**
 * 验证「.jp → 五线谱」这条链：把 jpFun 脚本反解成 AbcScore，再和原始转写（beat.lab）
 * 逐音对账。用来确认编辑后的简谱没有在搬运过程中丢音、错拍。
 *
 * 用法:
 *   node tools/verify-fromjp.mjs [歌曲输出目录…]
 *   不带参数时跑默认样本（找不到就跳过），也可以设 SHEETSAGE2_OUT 指定产物根。
 */
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { tmpdir } from "node:os"
import { dirname, join, resolve, basename } from "node:path"
import { compileScore } from "jpfun"
import { pluginFunctions } from "../src/plugin.ts"
import { fromJp } from "../src/fromjp.ts"
import { parseFromLab } from "../src/fromlab.ts"
import { scoreToAbc } from "../src/toabc.ts"

const ROOT = resolve(import.meta.dirname, "..")
const OUT_DEFAULT = resolve(ROOT, "..", "..", "outputs", "audio", "sheetsage2")
const OUT_ROOT = process.env.SHEETSAGE2_OUT ? resolve(process.env.SHEETSAGE2_OUT) : OUT_DEFAULT
const SAMPLES = ["02 Hinagiku", "03. 第四十四次落日", "Kalafina - 夏の林檎", "Taz - 愛慾に光る"]

/** 每小节内的「起点(相对小节) + 音高」，时值用累计和换算 */
function noteGrid(score) {
  return score.voices.map((voice) => {
    const rows = []
    voice.bars.forEach((bar, index) => {
      let local = 0
      for (const ev of bar.events) {
        const dur = ev.dur.num / ev.dur.den
        if (ev.kind === "note" && ev.midi !== null) rows.push({ bar: index, local, midi: ev.midi })
        local += dur
      }
    })
    return { name: voice.name, rows, notes: voice.noteCount }
  })
}

function keyOf(row, barOffset, octaveOffset = 0) {
  return `${row.bar + barOffset}:${row.local.toFixed(4)}:${row.midi + octaveOffset}`
}

/** 小节编号可能有整体偏移（JP 不写开头的空小节），音高可能有 `--octave-shift` 的整体八度，
 *  在两个方向上都搜一遍，取命中最多的组合 */
function align(jpRows, abcRows) {
  let best = { barOffset: 0, octave: 0, matched: 0, onlyJp: jpRows.length, onlyAbc: abcRows.length }
  for (const octave of [0, -12, 12]) {
    for (let barOffset = -4; barOffset <= 4; barOffset += 1) {
      const abcSet = new Set(abcRows.map((r) => keyOf(r, 0)))
      const jpSet = new Set(jpRows.map((r) => keyOf(r, barOffset, octave)))
      const matched = jpRows.filter((r) => abcSet.has(keyOf(r, barOffset, octave))).length
      const onlyAbc = abcRows.filter((r) => !jpSet.has(keyOf(r, 0))).length
      if (matched > best.matched) best = { barOffset, octave, matched, onlyJp: jpRows.length - matched, onlyAbc }
    }
  }
  return best
}

function pickVoice(grids) {
  return [...grids].sort((a, b) => b.notes - a.notes)[0]
}

/** jpFun 自己算出的音高多重集：搬运的基准，不依赖 beat.lab */
function jpPitchCounts(source) {
  const { lowering } = compileScore(source, { functions: pluginFunctions })
  const seen = new Set()
  const counts = new Map()
  const visit = (node) => {
    if (!node || typeof node !== "object" || seen.has(node)) return
    seen.add(node)
    if (node.constructor?.name === "NoteTemporalNode" && typeof node.resolvedMidi === "number") {
      counts.set(node.resolvedMidi, (counts.get(node.resolvedMidi) ?? 0) + 1)
    }
    for (const member of node.members ?? []) visit(member)
    for (const child of node.children ?? []) visit(child)
  }
  for (const column of lowering.columns) for (const node of column) visit(node)
  return counts
}

function scorePitchCounts(score) {
  const counts = new Map()
  for (const voice of score.voices) {
    for (const bar of voice.bars) {
      for (const ev of bar.events) {
        if (ev.kind !== "note" || ev.midi === null) continue
        counts.set(ev.midi, (counts.get(ev.midi) ?? 0) + 1)
      }
    }
  }
  return counts
}

function compareCounts(want, got) {
  const missing = []
  const extra = []
  for (const [midi, n] of want) {
    const diff = n - (got.get(midi) ?? 0)
    if (diff > 0) missing.push(`${midi}×${diff}`)
  }
  for (const [midi, n] of got) {
    const diff = n - (want.get(midi) ?? 0)
    if (diff > 0) extra.push(`${midi}×${diff}`)
  }
  return { same: missing.length === 0 && extra.length === 0, missing, extra }
}

function readJp(path) {
  const warnings = []
  const source = readFileSync(path, "utf8")
  const score = fromJp(source, warnings)
  return { score, warnings, source }
}

function jpForSong(songDir, notation, tmp) {
  const expected = join(songDir, notation === "fixed" ? "固定调简谱" : "首调简谱", "score.jp")
  if (existsSync(expected)) return expected
  if (!existsSync(join(songDir, "beat.lab"))) return null
  const out = join(tmp, `${basename(songDir)}-${notation}`)
  execFileSync(process.execPath, [
    join(ROOT, "dist", "cli.mjs"), songDir, "-o", out, "-f", "jp",
    "--notation", notation, "--octave-shift", "0", "-q",
  ], { stdio: ["ignore", "pipe", "pipe"] })
  const generated = join(out, notation === "fixed" ? "固定调简谱" : "首调简谱", "score.jp")
  return existsSync(generated) ? generated : null
}

const args = process.argv.slice(2).filter((a) => !a.startsWith("-"))
const songs = args.length > 0 ? args.map((a) => resolve(a)) : SAMPLES.map((s) => join(OUT_ROOT, s))
const tmp = mkdtempSync(join(tmpdir(), "verify-fromjp-"))
let failures = 0

for (const songDir of songs) {
  if (!existsSync(songDir)) {
    console.log(`⏭  ${basename(songDir)}：目录不存在，跳过`)
    continue
  }
  console.log(`\n== ${basename(songDir)}`)
  let jpPath
  try {
    jpPath = jpForSong(songDir, "fixed", tmp)
  } catch (error) {
    console.log(`   ✗ 生成 .jp 失败：${String(error.stderr || error.message).split("\n")[0]}`)
    failures += 1
    continue
  }
  if (jpPath === null) {
    console.log("   ⏭  没有 beat.lab / .jp，跳过")
    continue
  }

  const { score: jpScore, warnings, source: jpSource } = readJp(jpPath)
  if (jpScore === null) {
    console.log(`   ✗ 反解失败：${warnings.join("；")}`)
    failures += 1
    continue
  }

  // 断言一：搬运保真 —— fromJp 的每个音都来自 jpFun 自己的 lowering，不丢不多
  const want = jpPitchCounts(jpSource)
  const got = scorePitchCounts(jpScore)
  const fidelity = compareCounts(want, got)
  if (!fidelity.same) failures += 1
  console.log(
    `   ${fidelity.same ? "✓" : "✗"} 搬运保真：jpFun ${[...want.values()].reduce((a, b) => a + b, 0)} 音` +
    ` ↔ fromJp ${[...got.values()].reduce((a, b) => a + b, 0)} 音` +
    (fidelity.same ? " · 音高多重集一致" : ` · 缺 ${fidelity.missing.join(" ")} 多 ${fidelity.extra.join(" ")}`),
  )

  const labScore = parseFromLab(songDir, [], "")
  if (labScore === null) {
    console.log("   ⏭  beat.lab 解不出小节，跳过对账")
    continue
  }

  // 断言二（参考）：.jp 是否忠实反映转写。不一致可能出在生成端（tojp），不算搬运失败
  const jpVoice = pickVoice(noteGrid(jpScore))
  const labVoice = pickVoice(noteGrid(labScore))
  const result = align(jpVoice.rows, labVoice.rows)
  const bars = jpScore.voices[0].bars.length
  const abcBars = labScore.voices[0].bars.length
  const matched = result.matched === jpVoice.rows.length && result.onlyAbc === 0
  console.log(
    `   ${matched ? "✓" : "⚠️"} 参考对账（vs beat.lab）：JP ${bars} 小节 / ${jpVoice.rows.length} 音` +
    ` ↔ 转写 ${abcBars} 小节 / ${labVoice.rows.length} 音（${labVoice.name}）`,
  )
  console.log(
    `     命中 ${result.matched}/${jpVoice.rows.length} · 只在 JP ${result.onlyJp} · 只在转写 ${result.onlyAbc}` +
    ` · 小节偏移 ${result.barOffset >= 0 ? "+" : ""}${result.barOffset} · 八度偏移 ${result.octave}`,
  )
  if (!matched) {
    const abcSet = new Set(labVoice.rows.map((r) => keyOf(r, 0)))
    const sample = jpVoice.rows.filter((r) => !abcSet.has(keyOf(r, result.barOffset, result.octave))).slice(0, 4)
    console.log(`     样本（JP 有、转写无）：${sample.map((r) => `${r.bar}:${r.local.toFixed(2)}:${r.midi}`).join("  ")}`)
    console.log("     注：这属于 .jp 生成端（tojp）与转写的差异，不是 fromJp 搬运丢音")
  }

  // 固定调 vs 首调：同一首曲子的绝对音高集合应当一致
  const movable = jpForSong(songDir, "movable", tmp)
  if (movable) {
    const { score: movableScore } = readJp(movable)
    if (movableScore) {
      const pitchSet = (score) =>
        new Set(score.voices.flatMap((v) =>
          v.bars.flatMap((bar) => bar.events.filter((e) => e.kind === "note" && e.midi !== null).map((e) => e.midi))))
      const fixedSet = pitchSet(jpScore)
      const movableSet = pitchSet(movableScore)
      const missing = [...fixedSet].filter((m) => !movableSet.has(m))
      const extra = [...movableSet].filter((m) => !fixedSet.has(m))
      const same = missing.length === 0 && extra.length === 0
      if (!same) failures += 1
      console.log(`   ${same ? "✓" : "✗"} 固定调 / 首调音高一致（${fixedSet.size} / ${movableSet.size} 种）${same ? "" : ` 缺失 ${missing.slice(0, 5)} 多出 ${extra.slice(0, 5)}`}`)
    }
  }

  // 输出 ABC 的骨架检查：头部、小节数、是否每小节都有内容
  const { abc } = scoreToAbc(jpScore, { title: jpScore.title || basename(songDir) })
  const head = abc.split("\n").find((line) => line.startsWith("K:"))
  const abcBarCount = (abc.match(/\|/g) ?? []).length
  console.log(`   ✓ ABC: ${head} · ${abcBarCount} 小节 · ${abc.length} 字符`)
  if (abcBarCount !== bars) {
    console.log(`      ⚠️ 小节数与 JP 不一致（${abcBarCount} ≠ ${bars}）`)
  }
  for (const warning of warnings) console.log(`      ⚠️  ${warning}`)

  // CLI 冒烟：直接吃 .jp 出五线谱目录（没装 playwright 时只落 staff.abc，不算失败）
  // 复制一份到临时目录再跑：-f 里的 svg 会就地重排简谱位图，别写进曲库产物
  const out = join(tmp, `staff-${basename(songDir)}`)
  const jpCopy = join(tmp, `smoke-${basename(songDir)}.jp`)
  try {
    copyFileSync(jpPath, jpCopy)
    execFileSync(process.execPath, [join(ROOT, "dist", "cli.mjs"), jpCopy, "-o", out, "-f", "staff,svg", "-q"], {
      stdio: ["ignore", "pipe", "pipe"],
    })
    const abcPath = join(out, "五线谱", "staff.abc")
    const okStaff = existsSync(abcPath) && readFileSync(abcPath, "utf8").includes("K:")
    if (!okStaff) failures += 1
    console.log(`   ${okStaff ? "✓" : "✗"} CLI 从 .jp 出五线谱：${abcPath}`)
  } catch (error) {
    failures += 1
    console.log(`   ✗ CLI 冒烟失败：${String(error.stderr || error.message).split("\n")[0]}`)
  }
}

rmSync(tmp, { recursive: true, force: true })
console.log(`\n${failures === 0 ? "全部通过" : `${failures} 项未通过`}`)
process.exit(failures === 0 ? 0 : 1)

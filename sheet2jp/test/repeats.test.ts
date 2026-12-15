/**
 * 反复候选报告：只读分析，分类（完全重复 / 跳房子 / 远距离）、省行估算、段落穿越。
 * 运行：node --test test/repeats.test.ts
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import type { AbcBar, AbcVoice } from "../src/abc.ts"
import { buildRepeatReport, formatRepeatReport } from "../src/repeats.ts"

/** 一小节 4 个四分音符，音高由 seed 决定，方便造「相同/不同」 */
function bar(seed: number): AbcBar {
  return {
    index: 0,
    barType: 0,
    events: [0, 1, 2, 3].map((k) => ({
      kind: "note" as const,
      midi: 60 + seed * 4 + k,
      letter: "C",
      accidental: 0,
      explicitAcc: false,
      octave: 4,
      dur: { num: 1, den: 1 },
      chords: [],
    })),
  }
}

function voice(seeds: number[]): AbcVoice {
  return { name: "Vocal", bars: seeds.map(bar), noteCount: seeds.length * 4 }
}

const A = [0, 1, 2, 3]

test("相邻完全重复：每行 4 小节时省 1 行", () => {
  const report = buildRepeatReport(voice([...A, ...A]), { barsPerLine: 4 })
  assert.equal(report.suggested.length, 1)
  const c = report.suggested[0]
  assert.equal(c.kind, "exact")
  assert.equal(c.first, 0)
  assert.equal(c.second, 4)
  assert.equal(c.length, 4)
  assert.equal(c.savedLines, 1)
  assert.equal(report.savedLines, 1)
})

test("跳房子：两遍主段相同、尾句不同", () => {
  const report = buildRepeatReport(voice([...A, 8, ...A, 9]), { barsPerLine: 4 })
  assert.equal(report.suggested.length, 1)
  const c = report.suggested[0]
  assert.equal(c.kind, "volta")
  assert.equal(c.first, 0)
  assert.equal(c.second, 5, "尾句占 1 小节，第二遍从第 6 小节（0 基 5）起")
  assert.equal(c.length, 4)
  assert.equal(c.endingBars, 1)
})

test("远距离回跳只列出、不计入建议", () => {
  const B8 = [0, 1, 2, 3, 4, 5, 6, 7]
  const report = buildRepeatReport(voice([...B8, 10, 11, 12, ...B8]), { barsPerLine: 4 })
  assert.equal(report.suggested.length, 0, "回跳不做成记号")
  assert.equal(report.returns.length, 1)
  assert.equal(report.returns[0].kind, "return")
  assert.equal(report.returns[0].length, 8)
  assert.equal(report.savedLines, 0)
})

test("块跨 structure.lab 段落边界时单列人工判断", () => {
  const report = buildRepeatReport(voice([...A, ...A]), {
    barsPerLine: 4,
    downbeats: [0, 2, 4, 6, 8, 10, 12, 14],
    structure: [
      { start: 0, end: 12, value: "verse" },
      { start: 12, end: 100, value: "chorus" },
    ],
  })
  assert.equal(report.suggested.length, 0, "跨段落不进建议")
  assert.equal(report.risky.length, 1)
  assert.equal(report.risky[0].crossesSection, true, "第一遍在 verse、第二遍在 chorus")
  assert.equal(report.savedLines, 0, "跨段落的不计入省行")
  const text = formatRepeatReport(report, "测", [
    { start: 0, end: 12, value: "verse" },
    { start: 12, end: 100, value: "chorus" },
  ])
  assert.match(text, /跨段落/)
})

/** 音高与 bar() 相同、但时值不同的小节：近似重复用 */
function barHalf(seed: number): AbcBar {
  const b = bar(seed)
  return { ...b, events: b.events.map((ev) => ({ ...ev, dur: { num: 1, den: 2 } })) }
}

test("近似重复：音高相同但节奏不同，只列出不计省行", () => {
  const bars = [...A.map(bar), ...A.map(barHalf)]
  const report = buildRepeatReport({ name: "Vocal", bars, noteCount: 32 }, { barsPerLine: 4 })
  assert.equal(report.suggested.length, 0, "节奏不同不能做成反复")
  assert.equal(report.near.length, 1)
  assert.equal(report.near[0].tier, "near")
  assert.equal(report.near[0].length, 4)
  assert.equal(report.savedLines, 0)
  const text = formatRepeatReport(report, "测", [])
  assert.match(text, /近似重复/)
})

test("太短的块不报（<4 小节）", () => {
  const report = buildRepeatReport(voice([0, 1, 0, 1, 5]), { barsPerLine: 4 })
  assert.equal(report.suggested.length, 0)
  assert.equal(report.returns.length, 0)
})

test("CLI --repeat-report 只读：只打报告，不落任何产物", (t) => {
  const [major, minor] = process.versions.node.split(".").map(Number)
  if (major < 22 || (major === 22 && minor < 18)) {
    t.skip("直接跑 TypeScript 需要 Node ≥ 22.18")
    return
  }
  const dir = mkdtempSync(join(tmpdir(), "sheet2jp-repeat-"))
  const jp = join(dir, "score.jp")
  writeFileSync(jp, `H.title: 反复测
@meter(4, 4)
@key(C4)
1 2 3 4 | 5 6 7 1' | 2' 1' 7 6 | 5 4 3 2 |
1 2 3 4 | 5 6 7 1' | 2' 1' 7 6 | 5 4 3 2 |
`)
  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
  const out = execFileSync(process.execPath, [cli, jp, "--repeat-report", "--bars-per-line", "4"],
    { encoding: "utf8" })
  assert.match(out, /反复候选报告/)
  assert.match(out, /完全重复/)
  assert.match(out, /省约 1 行/)
  assert.deepEqual(readdirSync(dir), ["score.jp"], "只读：不写任何产物")
  assert.ok(!existsSync(join(dir, "score.je.txt")))
  assert.ok(!existsSync(join(dir, "五线谱")))
})

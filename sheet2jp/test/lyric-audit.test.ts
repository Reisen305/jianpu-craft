/**
 * 歌词反查碎音：延音记号 → 同音高零间隔音符簇。
 * 运行：node --test test/lyric-audit.test.ts
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import type { AbcEvent, AbcVoice } from "../src/abc.ts"
import { auditLyrics, parseMarkedLrc } from "../src/lyric-audit.ts"

function note(midi: number, dur = 1): AbcEvent {
  return {
    kind: "note", midi, letter: "C", accidental: 0, explicitAcc: false,
    octave: 4, dur: { num: dur, den: 1 }, chords: [],
  }
}

const rest = (dur = 1): AbcEvent => ({
  kind: "rest", midi: null, letter: null, accidental: 0, explicitAcc: false,
  octave: 0, dur: { num: dur, den: 1 }, chords: [],
})

/** 一小节 4 拍，秒数固定 2s（120 BPM） */
function bar(index: number, events: AbcEvent[]): AbcVoice["bars"][number] {
  return {
    index, barType: 0, events, meter: [4, 4],
    startSec: index * 2, endSec: (index + 1) * 2,
  }
}

function voice(bars: AbcVoice["bars"], name = "Vocal"): AbcVoice {
  return {
    name,
    bars,
    noteCount: bars.reduce((n, b) => n + b.events.filter((e) => e.kind === "note").length, 0),
  }
}

// ---------- 记号解析 ----------

test("延音记号：波浪/破折号/省略号都算，片假名长音符不算", () => {
  const lines = parseMarkedLrc([
    "[00:00.00]ああ～",
    "[00:01.00]Woo~",
    "[00:02.00]ハート",
    "[00:03.00]あ…",
  ].join("\n"))
  assert.deepEqual(lines[0].slots, ["あ", "あ"])
  assert.deepEqual(lines[0].marked, [false, true])
  assert.deepEqual(lines[1].slots, ["Woo"])
  assert.deepEqual(lines[1].marked, [true])
  assert.deepEqual(lines[2].marked, [false, false, false], "ハート 的 ー 是拼写，不是延长")
  assert.deepEqual(lines[3].marked, [true])
})

test("语气记号不算延长：不思議～？", () => {
  const [line] = parseMarkedLrc("[00:00.00]不思議～？")
  assert.deepEqual(line.slots, ["不", "思", "議"])
  assert.deepEqual(line.marked, [false, false, false])
})

test("记号只标它前面那个字，不污染后面的字", () => {
  const [line] = parseMarkedLrc("[00:00.00]Woo~ あい")
  assert.deepEqual(line.slots, ["Woo", "あ", "い"])
  assert.deepEqual(line.marked, [true, false, false])
})

// ---------- 碎音候选 ----------

const marked = (start: number, slots: string[], flags: boolean[]) =>
  ({ start, text: slots.join(" "), slots, marked: flags })

test("一个字 + 三个同音高零间隔音符 → 候选；歌词标了延长时带标记", () => {
  const score = voice([bar(0, [note(60), note(60), note(60), rest()])])
  const report = auditLyrics(score, [marked(0, ["あ"], [true])], [])
  assert.ok(report)
  assert.equal(report.candidates.length, 1)
  assert.equal(report.markedCandidates, 1)
  assert.equal(report.candidates[0].mergedBeats, 3)
  assert.equal(report.candidates[0].mergedSec, 1.5)
  assert.equal(report.candidates[0].startsOnDownbeat, true)
  assert.equal(report.marksMatched, 1)
  assert.equal(report.marksUnmatched, 0)
})

test("没标延长也进候选（LRC 很少写延长号）", () => {
  const score = voice([bar(0, [note(60), note(60), note(60), rest()])])
  const report = auditLyrics(score, [marked(0, ["あ"], [false])], [])
  assert.ok(report)
  assert.equal(report.candidates.length, 1)
  assert.equal(report.candidates[0].mark, false)
  assert.equal(report.markedCandidates, 0)
})

test("换音高不算碎音：字内走音", () => {
  const score = voice([bar(0, [note(60), note(62), note(60), rest()])])
  const report = auditLyrics(score, [marked(0, ["あ"], [true])], [])
  assert.ok(report)
  assert.equal(report.candidates.length, 0)
})

test("中间隔休止不算碎音：那是重新起音", () => {
  const score = voice([bar(0, [note(60), rest(), note(60), note(60)])])
  const report = auditLyrics(score, [marked(0, ["あ"], [true])], [])
  assert.ok(report)
  assert.equal(report.candidates.length, 0)
})

test("合并方案：合掉碎音正好配平这一行时就建议合", () => {
  // 4 个音里前两个同音高零缝（一个长音被切成两段），3 个字 → 合掉正好一对一
  const score = voice([bar(0, [note(60), note(60), note(62), note(64)])])
  const report = auditLyrics(score, [marked(0, ["あ", "い", "う"], [false, false, false])], [])
  assert.ok(report)
  assert.equal(report.mergeableRuns, 1)
  assert.equal(report.mergePlan.candidates, 1)
  assert.equal(report.mergePlan.keep.length, 1)
  assert.equal(report.mergePlan.revert.length, 0)
  assert.equal(report.mergePlan.after.exact, 1)
  assert.equal(report.mergePlan.after.packed, 0)
})

test("合并方案：本行本来就一字一音，合了会让字多出来 → 撤回", () => {
  const score = voice([bar(0, [note(60), note(60), note(62), note(64)])])
  const report = auditLyrics(score, [marked(0, ["あ", "い", "う", "え"], [false, false, false, false])], [])
  assert.ok(report)
  assert.equal(report.mergePlan.candidates, 1)
  assert.equal(report.mergePlan.keep.length, 0, "合了就少一个音，这行会挤槽")
  assert.equal(report.mergePlan.revert.length, 1)
  assert.equal(report.mergePlan.before.packed, 0)
  assert.equal(report.mergePlan.after.packed, 0)
})

test("合起来太短的不报（< 0.5s）", () => {
  const b = bar(0, [note(60), note(60), note(60), rest()])
  const score = voice([{ ...b, startSec: 0, endSec: 0.3 }])
  const report = auditLyrics(score, [marked(0, ["あ"], [true])], [])
  assert.ok(report)
  assert.equal(report.candidates.length, 0)
})

test("跨小节同音高也能认出，拍数跨小节累加", () => {
  const score = voice([
    bar(0, [note(60), note(60), note(60), note(60)]),
    bar(1, [note(60), rest(), rest(), rest()]),
  ])
  const report = auditLyrics(score, [marked(0, ["あ"], [true])], [])
  assert.ok(report)
  assert.equal(report.candidates.length, 1)
  assert.equal(report.candidates[0].bar, 0)
  assert.equal(report.candidates[0].endBar, 1)
  assert.equal(report.candidates[0].mergedBeats, 5)
})

test("标了延长却没有音符可落：计入未对上", () => {
  const score = voice([bar(0, [note(60), note(60), note(60), rest()])])
  const report = auditLyrics(score, [
    marked(0, ["あ"], [true]),
    marked(60, ["い"], [true]),
  ], [])
  assert.ok(report)
  assert.equal(report.marksMatched, 1)
  assert.equal(report.marksUnmatched, 1)
})

test("没有小节秒数锚点直接返回 null（不假装按 BPM 推）", () => {
  const b = bar(0, [note(60), note(60), note(60), rest()])
  const score = voice([{ ...b, startSec: undefined, endSec: undefined }])
  assert.equal(auditLyrics(score, [marked(0, ["あ"], [true])], []), null)
})

// ---------- CLI：只读 ----------

test("CLI --lyric-audit 用歌词反查，且不落任何产物", (t) => {
  const [major, minor] = process.versions.node.split(".").map(Number)
  if (major < 22 || (major === 22 && minor < 18)) {
    t.skip("直接跑 TypeScript 需要 Node ≥ 22.18")
    return
  }
  const dir = mkdtempSync(join(tmpdir(), "sheet2jp-lyric-audit-"))
  const jp = join(dir, "score.jp")
  writeFileSync(jp, `H.title: 碎音测
@meter(4, 4)
@key(C4)
1 1 1 - | 2 2 2 - |
`)
  writeFileSync(join(dir, "test.lrc"), "[00:00.00]あ—\n")
  writeFileSync(join(dir, "downbeat.lab"), "0.000\n2.000\n")
  const before = readdirSync(dir).sort()

  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
  const out = execFileSync(process.execPath, [cli, jp, "--lyric-audit"], { encoding: "utf8" })
  assert.match(out, /歌词反查碎音候选/)
  assert.match(out, /碎音候选/)
  assert.match(out, /标了延长/)
  assert.match(out, /第 1 小节/)
  assert.deepEqual(readdirSync(dir).sort(), before, "只读：不写任何产物")
  assert.ok(!existsSync(join(dir, "score.je.txt")))
  assert.ok(!existsSync(join(dir, "五线谱")))
})

/**
 * `.jp` → 数字谱：写法原样带出（等音改写不能归一），以及 CLI `-f je` 落盘。
 * 运行：node --test test/jefromjp.test.ts
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { fromJp } from "../src/fromjp.ts"
import { generateJe, generateJeFromLab } from "../src/je.ts"

const JP = `H.title: 小测
@meter(4, 4)
@key(C4)
#7, 1 2 3 |
4 5 6 7 |
1' - - - |
`

test("fromJp 保留谱面原样写法（`#7,` 不归一成 `1`）", () => {
  const warnings: string[] = []
  const score = fromJp(JP, warnings)
  assert.ok(score)
  assert.deepEqual(warnings, [])
  const events = score.voices[0].bars.flatMap((b) => b.events)
  assert.deepEqual(events[0].written, { degree: 7, accidental: 1, octave: -1 },
    "C 写成 `#7,` 是等音改写，写法要一起带出来")
  assert.deepEqual(events[1].written, { degree: 1, accidental: 0, octave: 0 })
  assert.equal(events[1].midi, 60, "两个音其实是同一个 MIDI")
  assert.deepEqual(events[8].written, { degree: 1, accidental: 0, octave: 1 }, "增时线不改写法")
})

test("generateJe 按原样写法出记号", () => {
  const score = fromJp(JP, [])!
  const je = generateJe(score, [], {})
  assert.match(je.text, /\(#7\)123/, "低八度的 `#7` 进括号，不当成 `1`")
  assert.match(je.text, /4567/, "第二小节照常")
  assert.match(je.text, /\[1\]/, "高八度 1' 一组")
  assert.equal(je.stats.notes, 9)
})

test("数字谱断行：句尾换气断在这一小节之后，本句收尾音不落到下一行", () => {
  // 第 3 小节是「两个音 + 2 拍休止」：换气属于这一句，断行必须在这一小节之后。
  // 改之前 flushLine() 在事件循环里执行，那一小节的音还没入行 → 断点在它前面。
  const jp = `H.title: 换气
@meter(4, 4)
@key(C4)
1 2 3 4 |
5 6 7 1' |
2' 3' 0 0 |
4' 5' |
6' 7' |
`
  const je = generateJe(fromJp(jp, [])!, [], {})
  assert.deepEqual(je.text.trimEnd().split("\n"), ["1234 567[1] [23]", "[45] [67]"],
    "含换气的那一小节留在本行末尾")
})

test("数字谱断行：整小节休止按拍号计换气（2/4 里一个 0 也要够 2 拍门槛）", async () => {
  // lab 直接生成时长休止段常是一串「没有事件」或「只有一个 1 拍 0」的小节；
  // 只拿事件时长比 phraseRestBeats=2 永远不够，整段长休止就被当成没有换气。
  const { parseAbc } = await import("../src/abc.ts")
  const score = parseAbc("M:2/4\nL:1/4\nK:C\nV:A\nC D E F|z|G A B c|")
  const je = generateJe(score, [], {})
  assert.deepEqual(je.text.trimEnd().split("\n"), ["1234", "567[1]"],
    "一整小节无声就算一次换气，断在休止之后")
})

test("数字谱断行：`phraseBars`（歌词行首）硬断行", () => {
  const jp = `H.title: 歌词行
@meter(4, 4)
@key(C4)
1 2 |
3 4 |
5 6 |
7 1' |
2' 3' |
`
  const score = fromJp(jp, [])!
  const bars = score.voices[0].bars.map((b) => b.index)
  const je = generateJe(score, [], { phraseBars: [bars[2]] })
  assert.deepEqual(je.text.trimEnd().split("\n"), ["12 34", "56 7[1] [23]"],
    "在第 3 小节（bar.index=2）之前断行")
})

test("数字谱断行：撞到 12 音上限时不切出只有 1 个音的末行", () => {
  const jp = `H.title: 尾巴
@meter(4, 4)
@key(C4)
1 2 3 |
4 5 6 |
7 1' 2' |
3' 4' 5' |
6' |
`
  const je = generateJe(fromJp(jp, [])!, [], { maxNotesPerLine: 12 })
  const lines = je.text.trimEnd().split("\n")
  assert.equal(lines.length, 1, "13 个音并成一行，不留孤字行")
  assert.equal(je.stats.notes, 13)
})

test("CLI：`.jp` 输入 `-f je` 只重建 score.je.txt，不排五线谱", (t) => {
  const [major, minor] = process.versions.node.split(".").map(Number)
  if (major < 22 || (major === 22 && minor < 18)) {
    t.skip("直接跑 TypeScript 需要 Node ≥ 22.18")
    return
  }
  const dir = mkdtempSync(join(tmpdir(), "sheet2jp-jefromjp-"))
  const jpPath = join(dir, "score.jp")
  writeFileSync(jpPath, JP)
  writeFileSync(join(dir, "score.je.txt"), "旧内容\n", "utf8")

  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
  execFileSync(process.execPath, [cli, jpPath, "-f", "je"], { encoding: "utf8" })

  const jePath = join(dir, "score.je.txt")
  const text = readFileSync(jePath, "utf8")
  assert.notEqual(text.trim(), "旧内容", "保存后 je 要跟着谱面重建")
  assert.match(text, /\(#7\)123/)
  assert.deepEqual(text.replace(/\s+/g, "").trim(), "(#7)1234567[1]", "数字与谱面一致")
  assert.ok(!existsSync(join(dir, "五线谱")), "只要数字谱时不排五线谱")
})

test("CLI：`.jp` 在产物目录里时，je 落在同一目录，歌词结构从歌曲根读", (t) => {
  const [major, minor] = process.versions.node.split(".").map(Number)
  if (major < 22 || (major === 22 && minor < 18)) {
    t.skip("直接跑 TypeScript 需要 Node ≥ 22.18")
    return
  }
  const root = mkdtempSync(join(tmpdir(), "sheet2jp-jesub-"))
  const sub = join(root, "固定调简谱")
  const dir = join(sub, "固定调简谱·C大调")
  execFileSync("mkdir", ["-p", dir])
  writeFileSync(join(dir, "score.jp"), JP)
  // 4 小节：两个下拍都落在第一段，不触发段落分隔
  writeFileSync(join(root, "downbeat.lab"), "0.000\n2.000\n4.000\n6.000\n")
  writeFileSync(join(root, "structure.lab"), "0.000\t100.000\tverse\n")

  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
  execFileSync(process.execPath, [cli, join(dir, "score.jp"), "-f", "je"], { encoding: "utf8" })

  const text = readFileSync(join(dir, "score.je.txt"), "utf8")
  assert.match(text, /\(#7\)123/)
  assert.ok(!text.includes("---"), "同一段落里不该有分隔线")
})

test("generateJeFromLab：1–2 音的孤字行并回上一行（`---` 两侧不并）", () => {
  // 每 2 拍一个音、行上限 4 音；第 5 个音前插 3 拍休止断行 → 尾部只剩 1 音，应并回上一行。
  const notes = [
    { start: 0.0, end: 0.4, pitch: 60 },
    { start: 0.8, end: 1.2, pitch: 62 },
    { start: 1.6, end: 2.0, pitch: 64 },
    { start: 2.4, end: 2.8, pitch: 65 },
    { start: 5.2, end: 5.6, pitch: 67 }, // gap 2.4s ≥ 2.5s? 否；≥2 拍 → 断行
  ]
  const je = generateJeFromLab(notes, { bpm: 60, maxNotesPerLine: 4, groupPerSpace: 0 })
  const lines = je.text.trim().split("\n")
  assert.equal(lines.length, 1, "4 音 + 1 音应并成一行")
  assert.equal((lines[0].match(/[0-9]/g) ?? []).length, 5, "尾音并入上一行，不单独成行")
  assert.equal(je.stats.wraps, 1, "并拢次数计入 wraps")

  // `---` 两侧不并：长间奏后的 1 音行保持独立
  const withGap = [
    ...notes.slice(0, 4),
    { start: 6.0, end: 6.4, pitch: 67 }, // gap 3.2s ≥ interludeSilence(2.5s)
  ]
  const je2 = generateJeFromLab(withGap, { bpm: 60, maxNotesPerLine: 4, groupPerSpace: 0 })
  const lines2 = je2.text.trim().split("\n")
  assert.ok(lines2.includes("---"), "长静音出两层 ---")
  assert.ok(lines2[lines2.length - 1].length > 0, "--- 后的孤音行不被合并掉")
})

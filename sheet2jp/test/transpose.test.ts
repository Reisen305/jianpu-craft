/**
 * 转调：主调 / 中途转调 / 和弦标注的一致性。
 * 运行：node --test test/transpose.test.ts
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { parseKey, type AbcScore } from "../src/abc.ts"
import { fromJp } from "../src/fromjp.ts"
import { generateSource } from "../src/jpfun-source.ts"
import {
  keyDelta, keyLabelCn, keyName, transposeChordSymbol, transposeKey, transposeScore,
} from "../src/transpose.ts"

const ws = () => [] as string[]

test("keyDelta / transposeKey：按调名算半音，调式不变", () => {
  const bb = parseKey("Bb", ws())
  assert.equal(keyDelta(bb, parseKey("C", ws())), 2)
  assert.equal(keyDelta(bb, parseKey("Ab", ws())), -2)
  assert.equal(keyDelta(bb, parseKey("B", ws())), 1)
  assert.equal(keyDelta(bb, parseKey("Bb", ws())), 0, "同名调不移动")

  const cm = transposeKey(parseKey("Am", ws()), 3)
  assert.equal(keyName(cm), "Cm")
  assert.ok(cm.minor, "小调转完还是小调")

  const f = transposeKey(parseKey("F#", ws()), -1)
  assert.equal(keyName(f), "F")
  assert.equal(keyLabelCn(f), "F大调")
  // Eb 小调（6 个降号）必须有调号，不能退化成空调号
  assert.equal(parseKey("Ebm", ws()).signature.E, -1)
})

test("chord 标注移调：根音与斜杠低音都搬，性质后缀不动", () => {
  const c = parseKey("C", ws())
  assert.equal(transposeChordSymbol("Dm", 2, c), "Em")
  assert.equal(transposeChordSymbol("C/E", 2, parseKey("D", ws())), "D/F#")
  assert.equal(transposeChordSymbol("F#m7", -2, parseKey("E", ws())), "Em7")
  assert.equal(transposeChordSymbol("Bbsus4", 2, parseKey("C", ws())), "Csus4")
})

test("整曲转调：音高 +2、按新调调号重拼、谱头写新原调", () => {
  const score = fromJp(`
@meter(4, 4)
@key(Bb4)
1 2 3 4 |
`)!
  const result = transposeScore(score, 2)
  const t = result.score
  assert.equal(keyName(t.key), "C")
  const evs = t.voices[0].bars[0].events
  assert.deepEqual(evs.map((e) => e.midi), [72, 74, 76, 77])
  assert.deepEqual(evs.map((e) => e.letter), ["C", "D", "E", "F"])
  assert.deepEqual(evs.map((e) => e.accidental), [0, 0, 0, 0], "C 大调音级不该带升降号")
  assert.ok(evs.every((e) => e.explicitAcc))

  const gen = generateSource(t, { notation: "fixed", chords: false })
  assert.match(gen.source, /H\.left: 原调 C/)
  assert.match(gen.source, /H\.signature: 1=C 4\/4/)
  // 固定调 1=C 下时值数字不变（音级整体平移后仍是 1 2 3 4 吗？不是——固定调按 C 记谱）
  assert.match(gen.source, /1 2 3 4 \|/, "C D E F 在 1=C 下就是 1 2 3 4")
})

test("中途转调跟着同一音程搬：C→G 在 +2 半音下变成 D→A", () => {
  const score = fromJp(`
@meter(4, 4)
@key(C4)
1 2 3 4 |
@key(G4)
1 2 3 4 |
`)!
  const t = transposeScore(score, 2, parseKey("D", ws())).score
  const bars = t.voices[0].bars
  assert.equal(keyName(bars[0].key!), "D")
  assert.equal(keyName(bars[1].key!), "A")
  assert.deepEqual(bars[1].events.map((e) => e.midi), [69, 71, 73, 74])
  // 首调：两段的主音关系不变（1=D 与 1=A）
  const movable = generateSource(t, { notation: "movable", chords: false })
  assert.match(movable.source, /@key\(A4, size=0px\)/)
})

test("和弦标注跟着转调（行内 ``\"Dm\"`` → ``\"Em\"``）", () => {
  const score = fromJp(`
@meter(4, 4)
@key(C4)
@up({1}, @text("Dm")) 2 3 4 |
`)!
  const t = transposeScore(score, 2).score
  assert.equal(t.voices[0].bars[0].events[0].chords[0], "Em")
})

test("转调不改原始乐谱（深拷贝）", () => {
  const score: AbcScore = fromJp(`
@meter(4, 4)
@key(C4)
1 2 3 |
`)!
  const before = score.voices[0].bars[0].events.map((e) => e.midi)
  transposeScore(score, 3)
  assert.deepEqual(score.voices[0].bars[0].events.map((e) => e.midi), before)
  assert.equal(keyName(score.key), "C")
})

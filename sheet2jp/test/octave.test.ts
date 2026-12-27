/**
 * 八度整体改写：只动音符尾部的 ,/' 记号，别的字符一个不碰；+1 再 -1 必须回到原文。
 * 运行：node --test test/octave.test.ts
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { shiftOctaveInSource } from "../src/octave.ts"
import { fromJp } from "../src/fromjp.ts"

const SRC = `H.title: 小测
H.signature: 1=C 4/4
@rest(4) |
@up({#1,}, @text("主歌", size=0.66em)) #5, #5, #4,/ #5,/ |
6,/ 6,// #5,// 6'/ 7,/ #5, 0/ 3,// #2,// |
1'' 2''' 1,, 1, |
`

const midis = (source: string) => {
  const score = fromJp(source, [])
  assert.ok(score)
  return score.voices.flatMap((v) => v.bars.flatMap((b) => b.events.map((e) => e.midi)))
}

test("+1 / -1 往返回到原文", () => {
  const up = shiftOctaveInSource(SRC, 1)
  assert.equal(up.error, undefined)
  assert.ok(up.count > 0)
  const back = shiftOctaveInSource(up.source, -1)
  assert.equal(back.source, SRC)
})

test("升八度：每个音 +12 半音，音数与顺序不变", () => {
  const before = midis(SRC).filter((m): m is number => m !== null)
  const up = shiftOctaveInSource(SRC, 1)
  const after = midis(up.source).filter((m): m is number => m !== null)
  assert.equal(after.length, before.length)
  for (let i = 0; i < before.length; i += 1) assert.equal(after[i], before[i] + 12)
  assert.equal(up.count, before.length)
})

test("休止、注释、段落标注、和弦文本一个字符都不变", () => {
  const src = `H.title: 小测
H.signature: 1=C 4/4
% 这是注释 123
@rest(4) |
@up({1}, @text("副歌2", size=0.7em)) 2 3 4 5 |
@chord(Cmaj7) 1 2 3 4 |
`
  const up = shiftOctaveInSource(src, -1)
  const changed = src.split("\n").filter((line, i) => line !== up.source.split("\n")[i])
  assert.equal(changed.length, 2)
  for (const line of changed) assert.match(line, /^@(up|chord)\(/)
  assert.match(up.source, /% 这是注释 123/)
  assert.match(up.source, /@rest\(4\)/)
  assert.match(up.source, /"副歌2", size=0\.7em/)
  assert.match(up.source, /@chord\(Cmaj7\)/)
})

test("非法输入与 0 偏移直接拒绝", () => {
  assert.ok(shiftOctaveInSource(SRC, 0).error)
  assert.ok(shiftOctaveInSource("H.signature: 1=C 4/4\n@tie(", 1).error) // 括号没闭合，编译不过
})

test("文本选区八度：只改选区覆盖到的音符，并映射选区", () => {
  const src = `H.title: 选区
H.signature: 1=C 4/4
1 2 3 4 | 5 6 7 1' |
`
  const start = src.indexOf("1 2 3 4")
  const end = start + "1 2 3 4".length
  const before = midis(src).filter((m): m is number => m !== null)
  const up = shiftOctaveInSource(src, 1, { start, end })
  assert.equal(up.error, undefined)
  assert.equal(up.count, 4)
  assert.ok(up.range)
  const after = midis(up.source).filter((m): m is number => m !== null)
  for (let i = 0; i < before.length; i += 1) {
    assert.equal(after[i], i < 4 ? before[i] + 12 : before[i])
  }
  // 4 枚音符各长一个 ' 字符，选区正好跟着拉长 4 格
  assert.equal(up.range!.start, start)
  assert.equal(up.range!.end, end + 4)
  const back = shiftOctaveInSource(up.source, -1, up.range!)
  assert.equal(back.source, src)
  assert.equal(back.range!.start, start)
  assert.equal(back.range!.end, end)
})

test("文本选区八度：只覆盖半个音符时扩到整枚 token", () => {
  const src = `H.title: 选区
H.signature: 1=C 4/4
1 2 3 4 |
`
  const start = src.indexOf("1 2")
  const firstEnd = start + 1 // 只碰第一个音符 '1'
  const mid = shiftOctaveInSource(src, -1, { start, end: firstEnd })
  assert.equal(mid.count, 1)
  assert.equal(mid.source, src.replace("1 2", "1, 2"))
  assert.deepEqual(mid.range, { start, end: firstEnd + 1 })
})

test("文本选区八度：选区内没有音符时原样返回", () => {
  const src = `H.title: 选区
H.signature: 1=C 4/4
@rest(4) | 1 2 |
`
  const start = src.indexOf("@rest(4)")
  const end = start + "@rest(4)".length
  const res = shiftOctaveInSource(src, 1, { start, end })
  assert.equal(res.error, undefined)
  assert.equal(res.count, 0)
  assert.equal(res.source, src)
  assert.deepEqual(res.range, { start, end })
})

test("文本选区八度：非法范围直接拒绝", () => {
  const src = "H.signature: 1=C 4/4\n1 2 |\n"
  assert.ok(shiftOctaveInSource(src, 1, { start: 0, end: src.length + 1 }).error)
  assert.ok(shiftOctaveInSource(src, 1, { start: -1, end: 1 }).error)
  assert.ok(shiftOctaveInSource(src, 1, { start: 2.5, end: 4 }).error)
})

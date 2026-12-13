/**
 * ABC 序列化（`src/toabc.ts`）的回归测试。
 *
 * 这个模块存在的理由：**没有 score.abc 的曲子也要能出五线谱**。做法是把内部结构
 * （`fromlab.ts` 建出来的小节/事件/拍号/调号）写回 ABC，再交给模型自带的 abcjs 渲染器。
 *
 * 两条踩过的坑都写成断言：
 *   1. ABC 里**空行 = 一首曲子结束**，所以头部与正文之间不能有空行，
 *      否则 abcjs 报 `ABC contains no music to render`；
 *   2. abcjs 只接受能用**标准音符值**表达的时值，3.5 拍这种必须拆成「3 拍 + 半拍」再用 `-` 连起来。
 */
import { test } from "node:test"
import assert from "node:assert/strict"

import { parseAbc, type AbcScore } from "../src/abc.ts"
import { frac } from "../src/fraction.ts"
import { scoreToAbc } from "../src/toabc.ts"

const TWO_VOICES = `X:1
T:测试
M:4/4
L:1/16
Q:1/4=90
V: Vocal clef=treble name="Vocal Melody"
V: Ins clef=treble name="Ins Melody"
K:Gm
V: Vocal
"Gm"z8 z8|"Cm"c'4b4a4g4|
V: Ins
z8 z8|d2e2f2g2a2b2c'2d'2|
V: Vocal
"Bb"f8 z8|
V: Ins
g2^f2e2d2c2B2A2G2|
`

function eventsOf(score: AbcScore) {
  const out: { voice: string; kind: string; midi: number | null; dur: string }[] = []
  for (const v of score.voices) {
    for (const bar of v.bars) {
      for (const e of bar.events) {
        // 休止符的时值也要对上，但音高为 null
        out.push({ voice: v.name, kind: e.kind, midi: e.midi, dur: `${e.dur.num}/${e.dur.den}` })
      }
    }
  }
  return out
}

test("ABC 序列化：往返后音高/时值/声部完全一致", () => {
  const original = parseAbc(TWO_VOICES)
  const { abc, voices } = scoreToAbc(original, { title: "测试" })
  const reparsed = parseAbc(abc)

  assert.deepEqual(voices.sort(), ["Ins", "Vocal"], "两个声部都要导出")
  const a = eventsOf(original)
  const b = eventsOf(reparsed)
  assert.equal(b.length, a.length, "事件数应一致")
  for (let i = 0; i < a.length; i += 1) {
    assert.equal(b[i].voice, a[i].voice, `第 ${i} 个事件的声部`)
    assert.equal(b[i].kind, a[i].kind, `第 ${i} 个事件的类型`)
    assert.equal(b[i].midi, a[i].midi, `第 ${i} 个事件的音高`)
    assert.equal(b[i].dur, a[i].dur, `第 ${i} 个事件的时值`)
  }
})

test("ABC 序列化：头部与正文之间不能有空行（abcjs 会把空行当曲终）", () => {
  const { abc } = scoreToAbc(parseAbc(TWO_VOICES))
  const lines = abc.split("\n")
  const kIndex = lines.findIndex((l) => l.startsWith("K:"))
  assert.ok(kIndex >= 0, "应有 K: 行")
  assert.notEqual(lines[kIndex + 1]?.trim(), "", "K: 之后的第一行不能是空行")
  // 正文中间也不许出现空行（多声部切换处同样不行）
  assert.ok(
    !abc.slice(lines[kIndex].length).includes("\n\n"),
    "正文里出现了空行，abcjs 会当成第二首曲子",
  )
})

test("ABC 序列化：非标准时值要拆成标准音符值并用连音线接起来", () => {
  // 3.5 拍（7/2）不是单个音符值，abcjs 会报 Duration not representable
  const abc = `X:1
T:t
M:4/4
L:1/4
K:C
C7/2 D/2 |
`
  const score = parseAbc(abc)
  const { abc: out } = scoreToAbc(score, { chords: false })
  const music = out.split("\n").find((l) => /^(?:[MKS]:)?\s*[Cc]/.test(l) && !l.startsWith("K:")) ?? ""
  assert.ok(
    !/[A-Ga-g]7\/2/.test(out),
    `不该出现 7/2 这种时值：${music}`,
  )
  assert.ok(
    /C3- C\/2/.test(out),
    `3.5 拍应拆成 3 拍 + 半拍：${music}`,
  )

  // 拆开后总时值仍然是 3.5 拍 + 0.5 拍 = 4 拍
  const reparsed = parseAbc(out)
  const total = reparsed.voices[0].bars[0].events.reduce((n, e) => n + e.dur.num / e.dur.den, 0)
  assert.equal(total, 4, "拆分后小节总时值不变")
})

test("ABC 序列化：中途变拍号与转调要写回行内声明", () => {
  const abc = `X:1
T:t
M:4/4
L:1/4
K:C
C D E F |
[M:2/4][K:Gm]G A |
`
  const score = parseAbc(abc)
  const { abc: out } = scoreToAbc(score, { chords: false })
  assert.ok(out.includes("[M:2/4]"), `应保留变拍号：\n${out}`)
  assert.ok(/\[K:Gm\]/.test(out), `应保留转调：\n${out}`)
})

test("符杠：同拍内的碎音无空格连杠，跨拍/≥一拍处断开", () => {
  // L:1/4 下 `X/2` = 半拍（八分），两个八分满一拍；`X2` = 2 拍（二分）不入杠
  const score = parseAbc(`X:1
T:t
M:4/4
L:1/4
K:C
E/2F/2G/2A/2 B,/2C/2D/2E/2 |
C2 D/2E/2 F/2G/2 |
`)
  const { abc } = scoreToAbc(score, { chords: false })
  const body = abc.split("\n").find((l) => l.includes("E/2F/2")) ?? ""
  // 4/4 按四分=一拍分组：八分两个一组，十六分四个一组
  assert.ok(body.includes("E/2F/2 G/2A/2 B,/2C/2 D/2E/2 |"), `每拍一组、组间一个空格：${body}`)
  assert.ok(body.includes("C2 D/2E/2 F/2G/2 |"), `≥一拍的音不入杠、后面留空格：${body}`)
  const total = score.voices[0].bars[0].events.reduce((n, e) => n + e.dur.num / e.dur.den, 0)
  assert.equal(total, 4, "样本小节应为 4 拍")
})

test("符杠：附点八分+十六分满一拍连成一组，短休止并入同拍组", () => {
  // L:1/4 下 `X3/4` = 0.75 拍（附点八分）、`X/4` = 0.25 拍（十六分）、`z/2` = 半拍休止
  const score = parseAbc(`X:1
T:t
M:4/4
L:1/4
K:C
C3/4D/4 z/2E/2 G/2A/2B/2c/2 |
`)
  const { abc } = scoreToAbc(score, { chords: false })
  const body = abc.split("\n").find((l) => l.includes("C3/4")) ?? ""
  assert.ok(body.includes("C3/4D/4 z/2E/2 "), `附点八分+十六分是一整个拍子，要连成一组；半拍休止与后面的音同组：${body}`)
  assert.ok(body.includes("G/2A/2 B/2c/2"), `下一拍起音另起一组：${body}`)
})

test("符杠：后半拍起、跨拍边界的碎音拆成连音线两段", () => {
  // 第一拍：A/4 B/4（各 0.25）+ C3/4（0.75，从 0.5 起、到 1.25 越过拍边界 1.0）
  // → C 拆成 C/2（拍末，与前音同组）+ C/4（下一拍开头，接 D/2 E/4）
  const score = parseAbc(`X:1
T:t
M:4/4
L:1/4
K:C
A/4B/4 C3/4 D/2 E/4 F2 |
`)
  const { abc } = scoreToAbc(score, { chords: false })
  const body = abc.split("\n").find((l) => l.includes("A/4")) ?? ""
  assert.ok(/C\/2- C\/4/.test(body), `跨拍边界的碎音要拆成连音线两段：${body}`)
  assert.ok(/A\/4B\/4C\/2-/.test(body), `拍内的碎音连成一组、组末接连音线：${body}`)
  assert.ok(/C\/4D\/2E\/4 F2/.test(body), `后半段与同拍碎音连杠，≥一拍的音独立：${body}`)
  const total = score.voices[0].bars[0].events.reduce((n, e) => n + e.dur.num / e.dur.den, 0)
  assert.equal(total, 4)
})

test("符杠：复拍子（6/8）按附点四分=三个八分分组", () => {
  const score = parseAbc(`X:1
T:t
M:6/8
L:1/4
K:C
C/2D/2E/2 F/2G/2A/2 |
`)
  const { abc } = scoreToAbc(score, { chords: false })
  const body = abc.split("\n").find((l) => l.includes("C/2")) ?? ""
  assert.ok(body.includes("C/2D/2E/2 F/2G/2A/2 |"), `六个八分分两组，每组三拍：${body}`)
})

test("符杠：map 偏移要正对着 ABC 里的音符字符（拆组/连音线都不影响）", () => {
  // sp 只有从 .jp 来的事件才有，这里手工搭一个带 sp 的单声部谱
  const key = parseAbc("X:1\nT:t\nM:4/4\nL:1/4\nK:C\nz |\n").key
  const mk = (letter: string, num: number, den: number, sp: [number, number]) => ({
    kind: "note" as const, midi: 60, letter, accidental: 0, explicitAcc: false,
    octave: 4, dur: frac(num, den), chords: ["C"], tieToNext: false, sp,
  })
  const score = {
    title: "t", meter: [4, 4] as [number, number], unitLen: frac(1, 4), bpm: null, key,
    voices: [{ name: "V", noteCount: 6, bars: [
      { index: 0, barType: 0, events: [
        mk("C", 1, 2, [0, 1]), mk("D", 1, 2, [2, 3]), mk("E", 3, 2, [4, 5]), mk("F", 1, 2, [6, 7]),
        mk("G", 2, 1, [8, 9]), mk("A", 1, 1, [10, 11]),
      ], startSec: undefined, endSec: undefined },
    ] }],
    warnings: [],
  }
  const { abc, map } = scoreToAbc(score as never)
  assert.equal(map.length, 6, `每个音（含拆分段）都要有映射，实际 ${map.length} 个：\n${abc}`)
  for (const m of map) {
    const ch = abc[m.at]
    assert.ok(/[A-Ga-g]/.test(ch), `偏移 ${m.at} 上应是音符字符，实际是「${ch}」：\n${abc}`)
  }
})

/** 搭一个单声部 4/4 谱：每小节 4 个事件（传音名＝音，传 null＝休止），唱词按音的顺序给 */
function oneVoice(bars: (string | null)[][], lyrics?: (string | undefined)[]) {
  const key = parseAbc("X:1\nT:t\nM:4/4\nL:1/4\nK:C\nz |\n").key
  const noteCount = bars.flat().filter((c) => c !== null).length
  let n = 0
  const eventOf = (cell: string | null) => cell === null
    ? { kind: "rest" as const, midi: null, letter: "z", accidental: 0, explicitAcc: false,
        octave: 4, dur: frac(1, 4), chords: [], tieToNext: false }
    : { kind: "note" as const, midi: 60 + (n % 7), letter: cell, accidental: 0, explicitAcc: false,
        octave: 4, dur: frac(1, 4), chords: [], tieToNext: false, lyric: lyrics?.[n++] }
  const voice = {
    name: "V", noteCount, bars: bars.map((row, index) => ({
      index, barType: 0, startSec: undefined, endSec: undefined, events: row.map(eventOf),
    })),
  }
  return { title: "t", meter: [4, 4] as [number, number], unitLen: frac(1, 4), bpm: null, key,
    voices: [voice], warnings: [] }
}

test("唱词：w: 与发声音符一一号对上，休止不占词，延音写 -、特殊字符转义", () => {
  // 第一小节：休止 + 你 + 好 + 延音 + 没配上；第二小节：带连字符的词 + 带空格的词
  const score = oneVoice(
    [[null, "C", "D", "E", "F"], [null, "G", "A", null, null]],
    ["你", "好", "-", undefined, "a-b", "x y"])
  const { abc } = scoreToAbc(score as never)
  const w = abc.split("\n").filter((l) => l.startsWith("w: "))
  assert.equal(w.length, 1, `只有一行唱词：\n${abc}`)
  assert.equal(w[0], "w: 你 好 - _ a\\-b x~y", `词与音错位或转义不对：${w[0]}`)
})

test("唱词：只有空小节的那一行不写空 w:（abcjs 会多出一点词高），全程没词则一个字都不写", () => {
  const empty = [[null, null, null, null], [null, null, null, null], [null, null, null, null], [null, null, null, null],
    [null, "C", null, null], [null, "D", null, null], [null, "E", null, null], [null, "F", null, null]]
  const withLyric = scoreToAbc(oneVoice(empty, ["一", "二", "三", "四"]) as never)
  const lines = withLyric.abc.split("\n")
  assert.deepEqual(lines.filter((l) => l === "w: "), [], "空小节那一行不该写空 w:")
  assert.equal(lines.filter((l) => l.startsWith("w: ")).length, 1)
  assert.ok(lines.includes("w: 一 二 三 四"), `后半页的词要成行：\n${withLyric.abc}`)
  const noLyric = scoreToAbc(oneVoice(empty) as never)
  assert.equal(noLyric.abc.split("\n").filter((l) => l.startsWith("w")).length, 0, "没配词时产物里不该有 w: 行")
})

/** 单声部手工谱：给小节数组，key 按调名解析（和弦拼写要用真实调号） */
function manual(bars: Record<string, unknown>[], keyName = "C") {
  const key = parseAbc(`X:1\nT:t\nM:4/4\nL:1/4\nK:${keyName}\nz |\n`).key
  return {
    title: "t", meter: [4, 4] as [number, number], unitLen: frac(1, 4), bpm: null, key,
    voices: [{ name: "V", noteCount: 1, bars }], warnings: [],
  }
}

const note = (over: Record<string, unknown> = {}) => ({
  kind: "note", midi: 60, letter: "C", accidental: 0, explicitAcc: false,
  octave: 4, dur: frac(1, 1), chords: [], tieToNext: false, ...over,
})

test("记号：和弦、标注、装饰、断奏点、倚音、琶音都写进音符前面", () => {
  const score = manual([{
    index: 0, barType: 0, events: [
      note({ midi: 60, chordMidis: [64, 67], arpeggio: "up", dur: frac(1, 1) }),
      note({ midi: 62, letter: "D", annotations: ["8va"], decorations: ["trill"], dur: frac(1, 1) }),
      note({ midi: 64, letter: "E", decorations: ["."], dur: frac(1, 1) }),
      note({ midi: 65, letter: "F", graces: [62], dur: frac(1, 1) }),
    ],
  }])
  const { abc } = scoreToAbc(score as never)
  const body = abc.split("\n").find((l) => l.includes("[CEG]")) ?? ""
  assert.ok(body.includes("!arpeggio![CEG]"), `和弦 + 琶音：${body}`)
  assert.ok(body.includes('"8va"!trill!D'), `标注在装饰前：${body}`)
  assert.ok(body.includes(".E"), `断奏点紧贴音符：${body}`)
  assert.ok(body.includes("{D}F"), `倚音写在宿主音前：${body}`)
})

test("记号：连音组写 (p:q:r，并把书写时值换回缩放前", () => {
  // 五连音：jpFun 已把每个音乘了 normal/actual（4/5），ABC 会再乘回去，所以写 4/5 前的值
  const score = manual([{
    index: 0, barType: 0, events: [
      note({ dur: frac(2, 5), writtenDur: frac(1, 2), tuplet: { p: 5, q: 4, r: 3 }, tupletStart: true }),
      note({ midi: 62, letter: "D", dur: frac(4, 5), writtenDur: frac(1, 1), tuplet: { p: 5, q: 4, r: 3 } }),
      note({ midi: 64, letter: "E", dur: frac(4, 5), writtenDur: frac(1, 1), tuplet: { p: 5, q: 4, r: 3 } }),
      note({ midi: 65, letter: "F", dur: frac(2, 1) }),
    ],
  }])
  const { abc } = scoreToAbc(score as never)
  const body = abc.split("\n").find((l) => l.includes("(5:4:3")) ?? ""
  assert.ok(body.includes("(5:4:3C/2 D E"), `连音组前缀与书写时值：${body}`)
})

test("小节线：|: :| :: || |] 按 barType 写出，反复段起始不凭空多一小节", () => {
  const bars = [
    { index: 0, barType: 4, startType: 3, events: [note()] },
    { index: 1, barType: 5, events: [note()] },
    { index: 2, barType: 1, events: [note()] },
    { index: 3, barType: 2, events: [note()] },
    { index: 4, barType: 0, events: [note()] },
  ]
  const { abc } = scoreToAbc(manual(bars) as never)
  const body = abc.split("\n").find((l) => l.startsWith("|:")) ?? ""
  assert.ok(body.startsWith("|:"), `开头是反复起点：${body}`)
  assert.ok(body.includes(":|") && body.includes("::"), `左右反复 / 双竖线反复：${body}`)
  assert.ok(body.includes("||"), `双竖线：${body}`)
  assert.ok(body.includes("|]"), `终止线：${body}`)
})

test("反复段括号：volta [1,2 写在小节开头", () => {
  const bars = [
    { index: 0, barType: 0, events: [note()] },
    { index: 1, barType: 0, volta: [1, 2], events: [note()] },
  ]
  const { abc } = scoreToAbc(manual(bars) as never)
  const body = abc.split("\n").find((l) => l.includes("[1,2")) ?? ""
  assert.ok(body.includes("|[1,2 C") || body.includes("[1,2 C"), `反复段括号：${body}`)
})

test("显式符杠：同组片段不插空格，跨拍也不拆", () => {
  const bars = [
    { index: 0, barType: 0, events: [
      note({ beamGroup: 1 }), note({ midi: 62, letter: "D", beamGroup: 1 }),
      note({ midi: 64, letter: "E" }), note({ midi: 65, letter: "F" }),
    ] },
  ]
  const { abc } = scoreToAbc(manual(bars) as never)
  const body = abc.split("\n").find((l) => l.startsWith("CD")) ?? ""
  assert.ok(body.startsWith("CD E F"), `同组无空格、组外有空格：${body}`)
})

test("多声部：声部名进 name=、并用 %%score 方括号编组", () => {
  const bars = [{ index: 0, barType: 0, events: [note()] }]
  const score = {
    ...manual(bars),
    voices: [
      { name: "V1", display: "Violin I", noteCount: 1, bars },
      { name: "V2", display: 'Violin "II"\n高音', noteCount: 1, bars },
    ],
  }
  const { abc } = scoreToAbc(score as never)
  const lines = abc.split("\n")
  assert.ok(lines.includes('V:V1 clef=treble name="Violin I"'), `第一个声部：\n${abc}`)
  // name= 只能单行，引号/换行要压成空格，否则 ABC 头被截断
  assert.ok(lines.includes('V:V2 clef=treble name="Violin II 高音"'), `显示名要净化：\n${abc}`)
  assert.ok(lines.includes("%%score [V1 V2]"), `必须编组才有括号与小节线共享：\n${abc}`)
})

test("单声部：不写 name= 也不写 %%score", () => {
  const score = { ...manual([{ index: 0, barType: 0, events: [note()] }]), voices: [
    { name: "V1", display: "Violin I", noteCount: 1, bars: [{ index: 0, barType: 0, events: [note()] }] },
  ] }
  const { abc } = scoreToAbc(score as never)
  assert.ok(!abc.includes("%%score"), `单声部不该有编组行：\n${abc}`)
  assert.ok(!abc.includes("name="), `单声部不该写声部名：\n${abc}`)
  assert.ok(!/^V:/m.test(abc), `单声部不该出现 V: 头：\n${abc}`)
})

test("和弦拼写跟着调号：D 大调里 F♯ 不写升降号、C 写还原号", () => {
  const score = manual([{
    index: 0, barType: 0, events: [note({ midi: 60, chordMidis: [66] })],
  }], "D")
  const { abc } = scoreToAbc(score as never)
  const body = abc.split("\n").find((l) => l.includes("[=CF]")) ?? ""
  assert.ok(body.includes("[=CF]"), `和弦按调号拼写：${body}`)
})

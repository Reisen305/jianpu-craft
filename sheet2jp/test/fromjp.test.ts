/**
 * `.jp` → `AbcScore` 的搬运测试：音高/时值/小节/连音/声部。
 * 运行：node --test test/fromjp.test.ts
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { fromJp } from "../src/fromjp.ts"
import { parseKey, type AbcBar, type AbcScore } from "../src/abc.ts"
import { scoreToAbc } from "../src/toabc.ts"
import { frac, type Fraction } from "../src/fraction.ts"
import { generateSource } from "../src/jpfun-source.ts"

const QN = (a: Fraction, b: Fraction) => a.num * b.den === b.num * a.den
const midis = (bar: AbcBar) => bar.events.map((e) => e.midi)

test("基础：音高、附点/增时线时值、小节数", () => {
  const score = fromJp(`
H.title: 小测
@meter(3, 4)
@key(C4)
@tempo(90)
1 2 3 |
4 - - |
`)
  assert.ok(score)
  assert.equal(score.title, "小测")
  assert.deepEqual(score.meter, [3, 4])
  assert.equal(score.bpm, 90)
  assert.equal(score.voices.length, 1)
  const bars = score.voices[0].bars
  assert.equal(bars.length, 2)
  assert.deepEqual(midis(bars[0]), [60, 62, 64])
  for (const ev of bars[0].events) assert.ok(QN(ev.dur, frac(1, 1)), "每音 1 QN")
  assert.deepEqual(midis(bars[1]), [65])
  assert.ok(QN(bars[1].events[0].dur, frac(3, 1)), "增时线 `- -` 并入前一个音")
  assert.equal(score.voices[0].noteCount, 4)
})

test("休止 `0` 与空拍保留为 rest 事件", () => {
  const score = fromJp(`
@meter(4, 4)
@key(C4)
1 0 0 0 |
1 2 3 4 |
`)
  assert.ok(score)
  const kinds = score.voices[0].bars[0].events.map((e) => e.kind)
  assert.deepEqual(kinds, ["note", "rest", "rest", "rest"])
  assert.equal(score.voices[0].noteCount, 5)
})

test("连音 `@tie` 标到较早的那个音上", () => {
  const score = fromJp(`
@meter(4, 4)
@key(C4)
1@a 2@b 3 4 | @tie(a, b)
`)
  assert.ok(score)
  const events = score.voices[0].bars[0].events
  assert.equal(events.length, 4)
  assert.equal(events[0].tieToNext, true)
  for (const ev of events.slice(1)) assert.notEqual(ev.tieToNext, true)
})

test("首调：调号决定音高与调性", () => {
  const score = fromJp(`
@meter(3, 4)
@key(D4)
1 2 3 |
`)
  assert.ok(score)
  assert.equal(score.key.tonic, "D")
  assert.deepEqual(midis(score.voices[0].bars[0]), [62, 64, 66])
})

test("调号带升降号：F# 不能退化成 F、Eb 不能退化成 E", () => {
  const score = fromJp(`
@key(F#4)
1 2 3 |
@key(Eb4)
1 2 3 |
`)
  assert.ok(score)
  assert.equal(score.key.tonic, "F")
  assert.equal(score.key.tonicAcc, 1)
  const bars = score.voices[0].bars
  assert.deepEqual(midis(bars[0]), [66, 68, 70])
  assert.equal(bars[1].key?.tonic, "E")
  assert.equal(bars[1].key?.tonicAcc, -1)
})

test("首调拼音名：调内音级不写升降号，只有真变化音才写", () => {
  const score = fromJp(`
@key(F#4)
1 2 3 4 5 6 7 |
#4 1 2 3 |
`)
  assert.ok(score)
  const { abc } = scoreToAbc(score)
  assert.match(abc, /^K:F#$/m)
  const body = abc.split("\n").filter((l) => !/^[A-Z]:/.test(l)).join("\n")
  assert.equal((body.match(/(\^{1,2}|_{1,2}|=)[A-Ga-g]/g) ?? []).length, 1)
})

test("parseKey：调号表内的 Gb 保留原拼写，表外的 D# 才等音改写", () => {
  const warnings: string[] = []
  const gb = parseKey("Gb", warnings)
  assert.equal(gb.tonic, "G")
  assert.equal(gb.tonicAcc, -1)
  assert.equal(warnings.length, 0)
  const ds = parseKey("D#", warnings)
  assert.equal(ds.tonic, "E")
  assert.equal(ds.tonicAcc, -1)
  assert.equal(warnings.length, 1)
})

test("和弦标注 `@up({…}, @text(\"Dm\"))` 只取音符、文本进和弦符号", () => {
  const score = fromJp(`
@meter(4, 4)
@key(C4)
@up({1}, @text("Dm")) 2 3 4 |
`)
  assert.ok(score)
  const events = score.voices[0].bars[0].events
  assert.equal(events.length, 4)
  assert.deepEqual(events[0].chords, ["Dm"])
  assert.deepEqual(events[1].chords, [])
})

test("空脚本返回 null 并给出原因", () => {
  const warnings: string[] = []
  const score = fromJp("H.title: 空\n", warnings)
  assert.equal(score, null)
  assert.ok(warnings.length > 0)
})

test("回环：AbcScore → .jp → AbcScore 保持一致", () => {
  const key = parseKey("C", [])
  const bar = (index: number, events: AbcBar["events"]): AbcBar => ({ index, barType: 0, events, meter: [3, 4], key })
  const note = (midi: number, letter: string, dur: Fraction, tieToNext = false) => ({
    kind: "note" as const,
    midi,
    letter,
    accidental: 0,
    explicitAcc: true,
    octave: 4,
    dur,
    chords: [] as string[],
    ...(tieToNext ? { tieToNext: true } : {}),
  })
  const original: AbcScore = {
    title: "回环",
    meter: [3, 4],
    unitLen: frac(1, 4),
    bpm: 100,
    key,
    warnings: [],
    voices: [
      {
        name: "Melody",
        noteCount: 6,
        bars: [
          bar(0, [note(60, "C", frac(1, 1)), note(62, "D", frac(1, 1)), note(64, "E", frac(1, 1), true)]),
          bar(1, [note(64, "E", frac(2, 1)), note(67, "G", frac(1, 1))]),
        ],
      },
    ],
  }
  const jp = generateSource(original, {
    voice: "Melody",
    notation: "fixed",
    octaveShift: 0,
    chords: false,
  }).source
  const back = fromJp(jp)
  assert.ok(back, "生成的 .jp 应能反解")
  assert.equal(back.voices[0].bars.length, 2)
  for (let i = 0; i < 2; i += 1) {
    const before = original.voices[0].bars[i].events
    const after = back.voices[0].bars[i].events
    assert.deepEqual(after.map((e) => e.midi), before.map((e) => e.midi), `第 ${i + 1} 小节音高`)
    for (let k = 0; k < before.length; k += 1) {
      assert.ok(QN(after[k].dur, before[k].dur), `第 ${i + 1} 小节第 ${k + 1} 个音时值`)
    }
  }
  assert.equal(back.voices[0].bars[0].events[2].tieToNext, true, "跨小节连音保留")
})

test("五线谱记号：符号 / 倚音 / 连音组 / 琶音 / 八度 / 力度 / 滑音 / 震音 / 反复线都落到 ABC", () => {
  const warnings: string[] = []
  const score = fromJp(`
@meter(4, 4)
@key(C4)
@tempo(120)

|: 1 $pp 2 $tr 3 $fermata 4 :| 5 6 7 1' |
2>1 2 3 4 | @arp({5 ^ 7 ^ 2'}) 0 0 0 |
@tuplet({5/ 6 7}, 4) 0 - | 5@x 6@y @gliss(x, y) 7 1' |
1@o1 2 3 4@o2 @ottava(o1, o2, 1) | 5 6 7 1' |
1@c 2 3@d 4 @dyn(c, d, 24) | 1 2 3 4 |
@tremolo(1-, n=3) 2 3 4 | 1 2 3 4 || 1 2 3 4 |||
`, warnings)
  assert.ok(score, `应能编译：${warnings.join(" / ")}`)
  const { abc } = scoreToAbc(score!)
  assert.ok(abc.includes("|:") && abc.includes(":|"), `反复线：\n${abc}`)
  assert.ok(abc.includes("!pp!"), `力度符号：\n${abc}`)
  assert.ok(abc.includes("!trill!") && abc.includes("!fermata!"), `装饰符号：\n${abc}`)
  assert.ok(abc.includes("{D}"), `倚音：\n${abc}`)
  assert.ok(abc.includes("!arpeggio![GBd]"), `琶音 + 和弦：\n${abc}`)
  assert.ok(abc.includes("(5:4:3"), `连音组：\n${abc}`)
  assert.ok(abc.includes('"gliss."'), `滑音近似：\n${abc}`)
  assert.ok(abc.includes('"8va"') && abc.includes('"loco"'), `八度括线近似：\n${abc}`)
  assert.ok(abc.includes("!crescendo(!") && abc.includes("!crescendo)!"), `渐强：\n${abc}`)
  assert.ok(abc.includes('"trem."'), `震音近似：\n${abc}`)
  assert.ok(abc.includes("||") && abc.includes("|]"), `双竖线与终止线：\n${abc}`)
  assert.ok(warnings.some((w) => w.includes("滑音线")), "滑音近似要有警告")
  assert.ok(warnings.some((w) => w.includes("八度记号")), "八度近似要有警告")
  assert.ok(warnings.some((w) => w.includes("震音")), "震音近似要有警告")
})

test("多声部：N(\"**…**\") 的声部名保留到 display，并写进 ABC 的 name=", () => {
  const warnings: string[] = []
  const score = fromJp(`
@meter(4, 4)
@key(C4)
@tempo(120)

N("**Violin I**"): 1 2 3 4 |
N("**Violin II**"): 5 6 7 1' |

N: 1' 7 6 5 |
N: 4 3 2 1 |
`, warnings)
  assert.ok(score, `应能编译：${warnings.join(" / ")}`)
  assert.deepEqual(score!.voices.map((v) => v.display), ["Violin I", "Violin II"])
  const { abc } = scoreToAbc(score!)
  assert.ok(abc.includes('V:V1 clef=treble name="Violin I"'), `第一个声部名：\n${abc}`)
  assert.ok(abc.includes("%%score [V1 V2]"), `多声部要编组：\n${abc}`)
  assert.ok(warnings.some((w) => w.includes("Violin I / Violin II")), `提示里要报真实声部名：${warnings.join(" / ")}`)
})

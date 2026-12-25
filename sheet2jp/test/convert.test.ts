/**
 * 纯逻辑层测试：ABC 解析、音级换算、时值分解、jpfFun 脚本生成。
 * 运行：node --test test/
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { parseAbc } from "../src/abc.ts"
import { generateSource, degreeOf, durationToToken, isRestOnly, numberingTonic } from "../src/jpfun-source.ts"
import { frac } from "../src/fraction.ts"
import { parseKey } from "../src/abc.ts"
import { layoutNodes } from "../src/jpfun-layout.ts"

const ABC = `X:1
T:测试
M:4/4
L:1/16
Q:1/4=100
V: Vocal clef=treble
V: Ins clef=treble
K:C
V: Vocal
"C"z16|"G6"z16|
V: Ins
c2E2G2c2e2g2C2E2|G2B,2D2G2B2d2G,2B,2|
V: Vocal
"C"z16|"Am"z16|
V: Ins
G2E2G2c2e2g2C2E2|A2B,2D2G2B2d2G,2B,2|`

test("ABC 解析：同名声部跨块合并", () => {
  const score = parseAbc(ABC)
  const names = score.voices.map((v) => v.name)
  assert.deepEqual(names, ["Vocal", "Ins"])
  const ins = score.voices.find((v) => v.name === "Ins")!
  assert.equal(ins.bars.length, 4, "两段各 2 小节，合计 4 小节")
  assert.equal(ins.noteCount, 32)
})

test("ABC 解析：时值、八度与和弦标注", () => {
  const score = parseAbc(ABC)
  const ins = score.voices.find((v) => v.name === "Ins")!
  const first = ins.bars[0].events[0]
  assert.equal(first.letter, "C")
  assert.equal(first.octave, 5, "小写 c 是 C5")
  assert.equal(first.dur.num, 1, "L=1/16 × 2 = 八分音符")
  assert.equal(first.dur.den, 2)

  const vocal = score.voices.find((v) => v.name === "Vocal")!
  assert.equal(vocal.bars[0].events[0].chords[0], "C")
  assert.equal(vocal.bars[0].events[0].kind, "rest")
})

test("音级换算：C 大调八度与变化音", () => {
  const key = parseKey("C", [])
  assert.deepEqual(degreeOf(key, "C", 0, false, 4), { degree: 1, shift: 0, alt: 0 })
  assert.deepEqual(degreeOf(key, "C", 0, false, 5), { degree: 1, shift: 1, alt: 0 })
  assert.deepEqual(degreeOf(key, "G", 0, false, 4), { degree: 5, shift: 0, alt: 0 })
  // B♭ 在 C 大调里是降 7
  assert.deepEqual(degreeOf(key, "B", -1, true, 4), { degree: 7, shift: 0, alt: -1 })
  // F♯ 在 C 大调里是升 4
  assert.deepEqual(degreeOf(key, "F", 1, true, 4), { degree: 4, shift: 0, alt: 1 })
  // 未写升降号时按调号补：G 大调里的 F 是升 4
  const gKey = parseKey("G", [])
  assert.deepEqual(degreeOf(gKey, "F", 0, false, 5), { degree: 7, shift: 0, alt: 0 })
})

test("音级换算：小调折算成关系大调", () => {
  const amKey = parseKey("Am", [])
  assert.deepEqual(numberingTonic(amKey), { letter: "C", acc: 0 })
  // A 在 C 大调里是 6
  assert.equal(degreeOf(amKey, "A", 0, false, 4).degree, 6)
})

test("时值分解：常见时值都能精确表示", () => {
  const cases: [number, number, string, number][] = [
    [1, 4, "//", 0],   // 十六分
    [1, 2, "/", 0],    // 八分
    [3, 4, "/.", 0],   // 附点八分
    [1, 1, "", 0],     // 四分
    [3, 2, ".", 0],    // 附点四分
    [7, 4, "..", 0],   // 双附点四分
    [2, 1, "", 1],     // 二分 = 四分 + 一条增时线
    [3, 1, "", 2],
  ]
  for (const [num, den, suffix, dashes] of cases) {
    const token = durationToToken(frac(num, den))
    assert.ok(token, `${num}/${den} 应可分解`)
    assert.equal(token!.suffix, suffix, `${num}/${den} 的后缀`)
    assert.equal(token!.dashes, dashes, `${num}/${den} 的增时线数量`)
  }

  // 2.5 拍允许「附点四分 + 1 条增时线」或「八分 + 2 条增时线」，只要总值对得上
  const twoAndHalf = durationToToken(frac(5, 2))!
  const suffixValue = (suffix: string) =>
    suffix === ".." ? 1.75 : suffix === "." ? 1.5 : suffix === "/." ? 0.75 : suffix === "/" ? 0.5 : suffix === "//" ? 0.25 : 1
  assert.equal(suffixValue(twoAndHalf.suffix) + twoAndHalf.dashes, 2.5)
})

/** 按 jpFun 的语义把分解结果读回时值：本体原子 + 整拍增时线 + 带后缀的增时线 */
function tokenValue(t: { suffix: string; dashes: number; extra: string }): number {
  const atom = (suffix: string) => {
    const divs = (suffix.match(/\//g) ?? []).length
    const dots = (suffix.match(/\./g) ?? []).length
    return (1 / 2 ** divs) * (dots === 0 ? 1 : dots === 1 ? 1.5 : 1.75)
  }
  let v = atom(t.suffix) + t.dashes
  for (const dash of t.extra.split(" ").filter(Boolean)) {
    assert.match(dash, /^-[/.]*$/, `增时线必须是「-」带减时线/附点：${dash}`)
    v += atom(dash.slice(1))
  }
  return v
}

test("时值分解：三十二分以内一个音都不许丢，且总时值精确相等", () => {
  // 回归的是「候选表只有 9 项，7/8 和 5/8 被判无法表示 → 静默少音符」
  // （2026-10-28 实测：03. 第四十四次落日 丢了 4 个音）
  for (let k = 1; k <= 128; k += 1) {
    const token = durationToToken(frac(k, 32))
    assert.ok(token, `${k}/32 拍应可分解，丢音就是谱面少音符`)
    assert.ok(Math.abs(tokenValue(token!) - k / 32) < 1e-9, `${k}/32 分解后总时值不等于原值`)
  }
  // 真·非 2 的幂分母（三连音那一类）仍然表示不了，交回调用方告警：
  // 转写的子拍网格是二进制的，模型本身给不出三连音时值，要连音得先改上游
  assert.equal(durationToToken(frac(1, 3)), null)
  assert.equal(durationToToken(frac(2, 3)), null)
})

test("时值分解：双附点走单原子，零头走带后缀的增时线", () => {
  assert.deepEqual(durationToToken(frac(7, 8)), { suffix: "/..", dashes: 0, extra: "" })
  assert.deepEqual(durationToToken(frac(5, 8)), { suffix: "/", dashes: 0, extra: "-///" })
  assert.deepEqual(durationToToken(frac(7, 4)), { suffix: "..", dashes: 0, extra: "" })
  assert.deepEqual(durationToToken(frac(2, 1)), { suffix: "", dashes: 1, extra: "" })
  assert.deepEqual(durationToToken(frac(11, 4)), { suffix: "/.", dashes: 2, extra: "" })
})

test("脚本生成：自动挑选有声部，和弦挂在每小节首音", () => {
  const score = parseAbc(ABC)
  const chordTimeline = [
    { start: 0, symbol: "C" },
    { start: 2.4, symbol: "G6" },
    { start: 4.8, symbol: "Am" },
    { start: 7.2, symbol: "F" },
  ]
  const result = generateSource(score, { voice: "auto", barsPerLine: 2, chordTimeline })
  assert.match(result.stats.voice, /Ins/, "Vocal 全是休止，应自动选 Ins")
  assert.equal(result.stats.bars, 4)
  assert.equal(result.stats.chords, 4, "4 个小节各挂一个 chord.lab 和弦")
  assert.equal(result.stats.paddedBars, 0, "小节本来就满，不应补休止")
  assert.deepEqual(result.warnings, [])
  assert.match(result.source, /H\.left: \{@key\(C\) @meter\(4,4\) @text\("（调性 C）"\)\}/)
  assert.match(result.source, /H\.tempo: 100/)
  assert.match(result.source, /@up\(\{1'\/\}, @chord\("C"\)\)/)
})

test("脚本生成：整小节休止写成 0 + 增时线（与有无和弦一致）", () => {
  const score = parseAbc(ABC) // 4/4，Vocal 全是整小节休止
  // 关闭折叠才能看到逐个休止小节；折叠行为另有测试
  const plain = generateSource(score, { voice: "Vocal", chords: false, collapseRests: false })
  const restBars = plain.source.split("\n").filter((l) => l.trim() === "0 - - - |")
  assert.equal(restBars.length, 4, "4 个整小节休止都写成 0 - - -")
  assert.doesNotMatch(plain.source, /@rest\(\)/, "不再使用 @rest() 特例")

  // 有和弦时形状一致：和弦挂在那个 0 上，后面仍是同样的增时线
  const chorded = generateSource(score, { voice: "Vocal", chords: true, collapseRests: false })
  assert.match(
    chorded.source,
    /@up\(\{0\}, @chord\("C"\)\) - - - \|/,
    "有和弦时是「和弦 + 0 + 增时线」，与无和弦同形",
  )
})

test("脚本生成：短小节用休止补齐、长小节给出警告", () => {
  const shortAbc = `M:4/4\nL:1/4\nK:C\nV: A\nC D|\nC D E|\nC D E F G|\n`
  const score = parseAbc(shortAbc)
  const result = generateSource(score, { chords: false })
  assert.equal(result.stats.paddedBars, 1, "第一小节是弱起不补，第二小节补 2 拍")
  assert.ok(result.warnings.some((w) => w.includes("多")), "第三小节超拍应警告")
})

test("脚本生成：每小节都满时 jpFun 侧无拍号警告（端到端）", async () => {
  const { compileScore } = await import("jpfun")
  const { pluginFunctions } = await import("../src/plugin.ts")
  const score = parseAbc(ABC)
  const result = generateSource(score)
  const compiled = compileScore(result.source, { functions: pluginFunctions })
  assert.deepEqual(compiled.diagnostics.map((d: any) => d.code), [])
})

const DUAL_ABC = `X:1
T:双声部
M:4/4
L:1/8
Q:1/4=90
V: Vocal clef=treble
V: Ins clef=treble
K:G
V: Vocal
"C"d2 e2 f2 g2|a2 g2 f2 e2|
V: Ins
G,4 B,4|C4 D4|`

test("多声部：allVoices 输出 V{} 与两个 N(声部)", async () => {
  const score = parseAbc(DUAL_ABC)
  const result = generateSource(score, { allVoices: true })
  assert.equal(result.stats.multiVoice, true)
  assert.equal(result.stats.voice, "人声旋律 + 器乐旋律")
  assert.match(result.source, /^V\{\}:$/m)
  assert.match(result.source, /N\(人声旋律\): \{/)
  assert.match(result.source, /N\(器乐旋律\): \{/)
  // 多声部时不能用 @rest()（要求所有声部同时使用）
  assert.doesNotMatch(result.source, /@rest\(\)/)

  const { compileScore } = await import("jpfun")
  const { pluginFunctions } = await import("../src/plugin.ts")
  const compiled = compileScore(result.source, { functions: pluginFunctions })
  assert.deepEqual(compiled.diagnostics.map((d: any) => d.code), [])
})

test("多声部：只有 1 个有声部时退回单声部并给出提示", () => {
  const score = parseAbc(ABC) // Vocal 全是休止
  const result = generateSource(score, { allVoices: true })
  assert.equal(result.stats.multiVoice, false)
  assert.match(result.stats.voice, /Ins/)
  assert.ok(result.warnings.some((w) => w.includes("1 个含音符的声部")))
})

test("多声部：声部小节数不一致时补齐", () => {
  const uneven = `M:4/4\nL:1/4\nK:C\nV: A\nC D E F|G A B C|\nV: B\nC D E F|\n`
  const score = parseAbc(uneven)
  const result = generateSource(score, { allVoices: true })
  assert.equal(result.stats.multiVoice, true)
  assert.equal(result.stats.paddedBars, 1, "短的那个声部补 1 小节")
})

test("ABC 解析：Z4 是多小节休止", () => {
  const score = parseAbc(`M:3/4\nL:1/16\nK:Am\nV: A\nZ4|\nC,12|\n`)
  const voice = score.voices[0]
  assert.equal(voice.bars.filter((b) => b.events.length > 0).length, 5, "Z4 = 4 小节 + 1 小节音符")
  const first = voice.bars[0].events[0]
  assert.equal(first.kind, "rest")
  assert.equal(first.dur.num, 3, "3/4 拍整小节休止 = 3 个四分音符")
})

test("ABC 解析：小节内连音 `音-音` 合并成一个长音", () => {
  // SheetSage2 会把跨拍的持续音写成 c2-c2，丢掉连音符就会变成两个同音高的短音
  const score = parseAbc(`M:4/4\nL:1/8\nK:C\nV: A\nC2-C2 D E2|\n`)
  const events = score.voices[0].bars[0].events
  assert.equal(events.length, 3, "连音两段只算一个音")
  assert.equal(events[0].kind, "note")
  assert.equal(events[0].dur.num, 2, "C2 + C2 = 2 个四分音符（L:1/8 下每段 1 拍）")
  assert.equal(events[1].letter, "D")
})

test("ABC 解析：连音合并后仍能撑满整小节", () => {
  const score = parseAbc(`M:4/4\nL:1/8\nK:C\nV: A\nC2-C2 D2-D2|\n`)
  const result = generateSource(score, { chords: false })
  const bar = result.source.split("\n").find((l) => l.trim().endsWith("|"))!
  assert.match(bar, /^1 - 2 - \|$/, "两个两拍的音写成 1 - 和 2 -")
  assert.doesNotMatch(bar, /\b0\b/, "小节已满，不该补休止")
})

test("ABC 解析：跨小节的延音不合并（合并会让上一小节超拍）", () => {
  const score = parseAbc(`M:4/4\nL:1/4\nK:C\nV: A\nC2-|C2 z2|\n`)
  const bars = score.voices[0].bars.filter((b) => b.events.length > 0)
  assert.equal(bars[0].events.length, 1, "延音两端各留在自己的小节里")
  assert.equal(bars[0].events[0].dur.num, 2, "第一个小节只有一拍")
  assert.equal(bars[1].events[0].letter, "C", "第二小节从同一个音起头")
  assert.ok(
    score.warnings.some((w) => w.includes("延音跨小节线")),
    `应提示跨小节延音，实际警告：${JSON.stringify(score.warnings)}`,
  )
})

test("脚本生成：跨小节延音写成两端都带标签的 @tie（播放才会合并成一个音）", () => {
  const score = parseAbc(`M:4/4\nL:1/4\nK:C\nV: A\nC2-|C2 z2|\n`)
  assert.equal(score.voices[0].bars[0].events[0].tieToNext, true, "解析层要给前一个音打标记")
  const result = generateSource(score, { chords: false })
  const first = result.source.split("\n").find((l) => l.trim().endsWith("|"))!
  assert.match(first, /1@t1 - \|$/, `延音前段要挂标签，实际：${first}`)
  // 关键：两端都挂标签。单端点的 @tie(t1) 只画线，jpFun 播放时仍按两个音发声
  assert.match(result.source, /^1@t2 - @tie\(t1, t2\) /m, `后段也要挂标签，实际：\n${result.source}`)
})

test("播放：@tie 两端都有标签时合并成一个长音（单端点不合并）", async () => {
  const eng = await import("../node_modules/jpfun/dist/index.js") as unknown as {
    compileScore: (s: string) => { errors?: unknown[]; lowering: unknown }
    compilePlayback: (l: unknown) => { events: { kind: string; midi?: number; at: { _numerator: number; _denominator: number } }[] }
  }
  const notesOf = (src: string): string => {
    const r = eng.compileScore(src)
    assert.equal(r.errors?.length ?? 0, 0)
    const pb = eng.compilePlayback(r.lowering)
    return pb.events
      .filter((e) => e.kind === "note-on" || e.kind === "note-off")
      .map((e) => `${e.kind === "note-on" ? "ON" : "OFF"}(${e.midi})@${e.at._numerator}`)
      .join(" ")
  }
  const head = "H.title: t\nH.signature: 1=C 4/4\n5@a - - - |\n"
  // 两端标签 → 一个 8 拍长音
  assert.equal(notesOf(`${head}5@b - - - |\n@tie(a, b)\n`), "ON(67)@0 OFF(67)@8", "双端点应合并")
  // 单端点 → 仍是两个音（这是 jpFun 的行为，所以生成时不能省第二个标签）
  assert.equal(notesOf(`${head}5 - - - @tie(a) |\n`), "ON(67)@0 OFF(67)@4 ON(67)@4 OFF(67)@8")
})

test("脚本生成：@tie 连音弧在两个引擎下都能编译", async () => {
  const score = parseAbc(`M:4/4\nL:1/4\nK:C\nV: A\nC2-|C2 z2|E4|\n`)
  const result = generateSource(score, { chords: false })
  const npm = await import("../node_modules/jpfun/dist/index.js")
  const compiled = (npm as { compileScore: (s: string) => { errors?: unknown[] } })
    .compileScore(result.source)
  assert.equal(compiled.errors?.length ?? 0, 0)
})

test("脚本生成：休止用 0 + 增时线写，跑满小节", () => {
  const score = parseAbc(`M:4/4\nL:1/4\nK:C\nV: A\nC D z2|\n`)
  const result = generateSource(score, { chords: false })
  const bars = result.source.split("\n").filter((l) => l.trim().endsWith("|"))
  assert.match(bars[0], /1 2 0 - \|/, "两拍休止写成 0 -")
})

test("脚本生成：和弦优先挂在第一个音符，纯休止小节挂到休止上", () => {
  // 120 BPM 下 4/4 一小节 = 2 秒
  const score = parseAbc(`M:4/4\nL:1/4\nQ:1/4=120\nK:C\nV: A\nC2 D2|\nC4|\nE4|\n`)
  const timeline = [
    { start: 0, symbol: "C" },
    { start: 2, symbol: "Am" },
    { start: 4, symbol: "F" },
  ]
  const result = generateSource(score, { chordTimeline: timeline, chords: true, notation: "movable" })
  const bars = result.source.split("\n").filter((l) => l.trim().endsWith("|"))
  assert.match(bars[0], /@up\(\{1\}, @chord\("C"\)\)/, "挂到第一个音符")
  assert.match(bars[1], /@up\(\{1\}, @chord\("Am"\)\)/, "第二个小节的和弦")
  assert.match(bars[2], /@up\(\{3\}, @chord\("F"\)\)/, "第三个小节的和弦")
  assert.equal(result.stats.chords, 3)
})

test("记谱方式：首调把 1= 落到调式主音，小调取关系大调", () => {
  const am = parseAbc(`M:4/4\nL:1/4\nK:Am\nV: A\nA C B E|\n`)
  const amMovable = generateSource(am, { notation: "movable" })
  assert.equal(amMovable.stats.notation, "movable")
  assert.match(amMovable.source, /H\.left: \{@key\(C\) @meter\(4,4\) @text\("（调性 Am）"\)\}/)
  assert.equal(amMovable.stats.key, "Am（首调 1=C）")
  assert.match(
    amMovable.source.split("\n").filter((l) => l.trim().endsWith("|"))[0],
    /6 1 7 3 \|/,
    "A 小调在首调里以关系大调 C 为 1，A 记作 6",
  )

  const g = parseAbc(`M:4/4\nL:1/4\nK:G\nV: A\nG A B c|\n`)
  const gMovable = generateSource(g, { notation: "movable", octaveShift: 0 })
  assert.match(gMovable.source, /H\.signature: 1=G 4\/4/)
  const bars = gMovable.source.split("\n").filter((l) => l.trim().endsWith("|"))
  assert.match(bars[0], /1 2 3 4 \|/, "首调下 G 大调的音阶是 1 2 3 4")
})

test("记谱方式：固定调一律 1=C，调号里的升降要写成 #/b", () => {
  const g = parseAbc(`M:4/4\nL:1/4\nK:G\nV: A\nG A B c|d e f g|\n`)
  const fixed = generateSource(g, { notation: "fixed", octaveShift: 0 })
  assert.equal(fixed.stats.notation, "fixed")
  assert.match(fixed.source, /H\.left: \{@key\(C\) @meter\(4,4\) @text\("（调性 G）"\)\}/)
  assert.equal(fixed.stats.key, "固定调 1=C（调性 G）")
  const bars = fixed.source.split("\n").filter((l) => l.trim().endsWith("|"))
  assert.match(bars[0], /5 6 7 1' \|/, "固定调下 G 大调的音阶是 5 6 7 1'")
  assert.match(bars[1], /2' 3' #4' 5' \|/, "F# 在固定调里写成 #4'（小写字母是上八度）")
})

test("记谱方式：默认是固定调", () => {
  const score = parseAbc(`M:4/4\nL:1/4\nK:D\nV: A\nD E F G|\n`)
  const result = generateSource(score)
  assert.equal(result.stats.notation, "fixed")
  assert.match(result.source, /H\.left: \{@key\(C\) @meter\(4,4\) @text\("（调性 D）"\)\}/)
})

test("多声部：每个小节都以小节线结尾（补齐的小节也不例外）", () => {
  const uneven = `M:3/4\nL:1/4\nK:C\nV: A\nC D E|\nF G A|\nV: B\nC D E|\n`
  const score = parseAbc(uneven)
  const result = generateSource(score, { allVoices: true, barsPerLine: 2 })
  const barLines = result.source.split("\n").filter((l) => /^(0|@up|\d|#|b|-)/.test(l.trim()))
  assert.ok(barLines.length > 0)
  for (const line of barLines) {
    assert.match(line.trim(), /\|( @br\(\))?\}$|\|( @br\(\))?$/, `小节行缺少小节线：${line}`)
  }
})

test("拓展函数简写：短名要注册插件表才编得动，翻回内置函数后可直接粘进在线编辑器", async () => {
  const { compileScore, defaultFunctions } = await import("jpfun")
  const { pluginFunctions } = await import("../src/plugin.ts")
  const { expandSugar } = await import("../src/jpfun-sugar.ts")
  const score = parseAbc(DUAL_ABC)
  const codes = (source: string, functions: any[]) =>
    compileScore(source, { functions }).diagnostics.map((d: any) => d.code)
  // 只给内置表时，未知短名会被当成 @up 的非法子节点（jpFun 直接抛 E_UP_INVALID_CHILD）
  const builtinOnlyFails = (source: string) => {
    try {
      return compileScore(source, { functions: defaultFunctions }).diagnostics.length > 0
    } catch {
      return true
    }
  }
  for (const options of [{}, { allVoices: true }]) {
    const result = generateSource(score, options)
    assert.match(result.source, /@chord\("/, `默认就该写短名：${JSON.stringify(options)}`)
    assert.deepEqual(codes(result.source, pluginFunctions), [], `插件表下短名脚本应干净：${JSON.stringify(options)}`)
    assert.ok(builtinOnlyFails(result.source), "内置表不认短名——这正是在线编辑器粘贴会报错的原因")

    const portable = expandSugar(result.source)
    assert.ok(portable.expanded > 0, "应有短名被翻回 @text")
    assert.deepEqual(codes(portable.source, defaultFunctions), [], "翻译后只用内置函数，可粘进在线编辑器")
    assert.equal(portable.nonPortable.length, 0, `翻译后不该残留不认识的函数：${JSON.stringify(portable.nonPortable)}`)
  }
})

test("@key(..., size=0px) 兼容旧谱：只换 1= 基准，不再回退成可见的大号调号标记", async () => {
  const { compileScore, renderLayoutPagesToSvg } = await import("jpfun")
  const { pluginFunctions } = await import("../src/plugin.ts")
  const src = `H.title: 隐藏调号
H.left: {@key(D) @meter(4,4)}
1 2 3 4 |
@key(F4, size=0px)
5 6 7 1' |
`
  const compiled = compileScore(src, { functions: pluginFunctions })
  assert.deepEqual(compiled.diagnostics.map((d: any) => d.code), [])
  const svg = renderLayoutPagesToSvg(compiled.layout).join("\n")
  assert.ok(!svg.includes("NaN"), "0px 调号不能把布局尺寸算成 NaN")
  const keyGroups = [...svg.matchAll(/<g data-kind="key">[\s\S]*?<\/g>/g)].map((m) => m[0])
  assert.equal(keyGroups.length, 2, svg)
  assert.ok(keyGroups[0].includes('font-size="18"'), "开头调号仍正常显示")
  assert.ok(keyGroups[1].includes('font-size="0"'), `中途隐藏调号应保持不可见：${keyGroups[1]}`)
})

test("标注写法两可：--sugar off 直接产出内置函数写法", () => {
  const score = parseAbc(DUAL_ABC)
  const sugar = generateSource(score, { notation: "movable", octaveShift: 0 })
  assert.match(sugar.source, /@up\(\{5\}, @chord\("C"\)\)/, "默认：拓展函数简写")
  const plain = generateSource(score, { notation: "movable", octaveShift: 0, sugar: false })
  assert.match(plain.source, /@up\(\{5\}, @text\("C", size=0\.62em\)\)/, "关闭：只用内置 @text")
})

test("两种写法同一版面：短名译回内置函数后逐字节相同，行宽估算量出同一副骨架", async () => {
  const { expandSugar, contractSugar, stripAnnotationMarks, annotation } =
    await import("../src/jpfun-sugar.ts")
  // 带括号的合作名：正则派剥离会在 `C(9)` 的括号上截断，两种写法残串长度就不同
  const score = parseAbc(`M:4/4\nL:1/8\nQ:1/4=90\nK:C\nV: Vocal\n"C(9)"d2 e2 f2 g2|a2 g2 f2 e2|\n"C"d2 e2 f2 g2|`)
  const sugar = generateSource(score)
  const plain = generateSource(score, { sugar: false })
  assert.match(sugar.source, /@chord\("C\(9\)"\)/, "和弦名带括号")

  const translated = expandSugar(sugar.source)
  assert.equal(translated.source, plain.source, "短名逐字译回内置函数，应与 --sugar off 的产物完全一致")
  assert.equal(contractSugar(plain.source).source, sugar.source, "反方向：内置写法收拢成短名")

  const onLines = sugar.source.split("\n")
  const offLines = plain.source.split("\n")
  assert.equal(onLines.length, offLines.length, "行数（分行）不该随写法变")
  for (let i = 0; i < onLines.length; i += 1) {
    assert.equal(
      stripAnnotationMarks(onLines[i]),
      stripAnnotationMarks(offLines[i]),
      `第 ${i + 1} 行音符骨架随写法变了（分行会跟着变）：${onLines[i]}`,
    )
  }

  // 嵌套调用的行尾必须留住：@up 包住宿主音，标注剥掉后 ` - - - |` 还在
  assert.equal(stripAnnotationMarks(`@up({0}, ${annotation("chord", "CM7", true)}) - - - |`), "0 - - - |")
  for (const kind of ["chord", "sec", "mod", "ruby"]) {
    const text = kind === "chord" ? "G#m7(11)" : kind === "sec" ? "主歌" : kind === "mod" ? "1=G" : "は"
    const wrap = kind === "ruby" ? "down" : "up"
    assert.equal(
      stripAnnotationMarks(`@${wrap}({5}, ${annotation(kind, text, true)}) 5 - |`),
      stripAnnotationMarks(`@${wrap}({5}, ${annotation(kind, text, false)}) 5 - |`),
      `${kind}：两种写法该剥出同一个骨架`,
    )
    assert.equal(stripAnnotationMarks(`@${wrap}({5}, ${annotation(kind, text, true)}) 5 - |`), "5 5 - |")
  }
})

test("八度偏移：中位音高 ≥ C5 时按模型高八度处理，整体下移一个八度", () => {
  // d e f g 都在 C5 附近，中位音高 ≥ C5
  const high = parseAbc(`M:4/4\nL:1/4\nK:C\nV: A\nd e f g|c5 d5 e5 f5|\n`)
  const auto = generateSource(high, { notation: "fixed" })
  assert.equal(auto.stats.octaveShift, -1)
  assert.match(auto.stats.octaveShiftReason, /高八度/)
  const bars = auto.source.split("\n").filter((l) => l.trim().endsWith("|"))
  assert.match(bars[0], /2 3 4 5 \|/, "d5 e5 f5 g5 下移一个八度后是 2 3 4 5")

  // 中低音区不动
  const low = parseAbc(`M:4/4\nL:1/4\nK:C\nV: A\nC D E F|\n`)
  const keep = generateSource(low, { notation: "fixed" })
  assert.equal(keep.stats.octaveShift, 0)

  // 手工指定优先
  const manual = generateSource(high, { notation: "fixed", octaveShift: 0 })
  assert.equal(manual.stats.octaveShift, 0)
  assert.match(manual.stats.octaveShiftReason, /手工指定/)
})

test("八度偏移：多声部只看人声的中位音高，不被器乐线拖下去", () => {
  // 人声在 C4 一带，器乐线在高音区：合起来算中位数会 ≥ C5，只看人声就该是 0
  const duo = parseAbc(`M:4/4\nL:1/4\nK:C\nV: Vocal\nC D E F|\nV: Ins\nc' c' c' c'|\n`)
  const auto = generateSource(duo, { notation: "fixed", allVoices: true })
  assert.equal(auto.stats.octaveShift, 0)
  assert.match(auto.stats.octaveShiftReason, /人声部中位音高/)

  // 认不出人声部（没有 vocal/人声/主唱 的名字）时退回看全部声部
  const anon = parseAbc(`M:4/4\nL:1/4\nK:C\nV: A\nd e f g|\nV: B\nc' c' c' c'|\n`)
  const fallback = generateSource(anon, { notation: "fixed", allVoices: true })
  assert.equal(fallback.stats.octaveShift, -1)
  assert.match(fallback.stats.octaveShiftReason, /旋律中位音高/)
})

test("CLI 默认同时产出 固定调简谱/ 与 首调简谱/", (t) => {
  const [major, minor] = process.versions.node.split(".").map(Number)
  if (major < 22 || (major === 22 && minor < 18)) {
    t.skip("直接跑 TypeScript 需要 Node ≥ 22.18")
    return
  }
  const dir = mkdtempSync(join(tmpdir(), "sheet2jp-cli-"))
  // Refined 产物夹具：beat.lab + melody lab + key.lab（没有 score.abc——base 已退役）
  makeBeatLab(dir, 2, 4, 0.5)
  writeFileSync(join(dir, "downbeat.lab"), "0.000\n2.000\n")
  writeFileSync(join(dir, "melody_vocal.lab"),
    "0.000\t0.500\t67\n0.500\t1.000\t69\n1.000\t1.500\t71\n1.500\t2.000\t74\n")
  writeFileSync(join(dir, "key.lab"), "0.000\t100.000\tG:major\n")
  writeFileSync(join(dir, "chord.lab"), "0.00\t2.00\tG:maj\n2.00\t4.00\tD:maj\n")

  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
  const out = join(dir, "out")
  execFileSync(process.execPath, [cli, dir, "-o", out, "-f", "jp,svg"], { encoding: "utf8" })

  for (const sub of ["固定调简谱", "首调简谱"]) {
    for (const file of ["score.jp", "score.svg", "report.json"]) {
      assert.ok(existsSync(join(out, sub, file)), `${sub}/${file} 应存在`)
    }
  }
  const fixed = readFileSync(join(out, "固定调简谱", "score.jp"), "utf8")
  const movable = readFileSync(join(out, "首调简谱", "score.jp"), "utf8")
  assert.match(fixed, /H\.left: \{@key\(C\) @meter\(4,4\) @text\("（调性 G）"\)\}/, "固定调 1=C，调性并到调号行")
  assert.match(movable, /H\.signature: 1=G 4\/4/, "首调 1=主音")
})

test("相邻重复小节：默认只提示，--dedupe 才删，且多声部同步删", () => {
  // 4/4：第 2 小节与第 1 小节音符相同（和弦标记不同也算重复）
  const abc = `M:4/4\nL:1/4\nQ:1/4=120\nK:C\nV: A\nC D E F|C D E F|G A B c|\n`
  const score = parseAbc(abc)

  const keep = generateSource(score, { notation: "fixed", octaveShift: 0, chordTimeline: [] })
  const bars = keep.source.split("\n").filter((l) => l.trim().endsWith("|") && !l.startsWith("%"))
  assert.equal(bars.length, 3, "默认不删小节")
  assert.deepEqual(keep.stats.repeatedBars, [2], "第 2 小节被识别为与前一节相同")
  assert.deepEqual(keep.stats.droppedBars, [])

  const drop = generateSource(score, { notation: "fixed", octaveShift: 0, chordTimeline: [], dedupeAdjacentBars: true })
  assert.deepEqual(drop.stats.droppedBars, [2])
  const left = drop.source.split("\n").filter((l) => l.trim().endsWith("|") && !l.startsWith("%"))
  assert.equal(left.length, 2, "删掉后只剩 2 小节")
  assert.doesNotMatch(drop.source, /% 有 \d+ 处相邻小节/, "删除后不再重复提示")

  // 多声部：两个声部必须删同一批小节，否则会错位
  const dual = `M:4/4\nL:1/4\nQ:1/4=120\nK:C\nV: A\nC D E F|C D E F|G A B c|\nV: B\nC, D, E, F,|A, B, C D|E, F, G, A,|\n`
  const multi = generateSource(parseAbc(dual), { allVoices: true, octaveShift: 0, chordTimeline: [], dedupeAdjacentBars: true })
  // 多声部里每个声部的最后一小节形如 `… |}`，要一并算上
  const lines = multi.source.split("\n").filter((l) => /\|\}?$/.test(l.trim()) && !l.startsWith("%"))
  assert.equal(lines.length, 4, "两个声部各剩 2 小节（共 4 行）")
  assert.deepEqual(multi.stats.droppedBars, [2])
})

test("相邻重复小节：连续整小节休止不算重复", () => {
  const abc = `M:4/4\nL:1/4\nK:C\nV: A\nz4|z4|C D E F|\n`
  const r = generateSource(parseAbc(abc), { notation: "fixed", octaveShift: 0, chordTimeline: [] })
  assert.deepEqual(r.stats.repeatedBars, [], "两小节整休止是正常静音，不算重复乐句")
})

test("isRestOnly：带减时线/附点的休止与增时线都算纯休止", () => {
  assert.equal(isRestOnly("0 - -"), true, "整小节休止")
  assert.equal(isRestOnly("0/ -///"), true, "八分休止 + 带减时线的增时线（5/8）")
  assert.equal(isRestOnly("0.. -/. "), true, "双附点休止 + 附点增时线")
  assert.equal(isRestOnly("0/ 1/ -"), false, "掺了音高就不算")
  assert.equal(isRestOnly(""), false, "空串不算休止")
})

// ---- 歌词通道 ----

/** 歌词要按真实秒数圈住音，所以测试里给小节手工打上秒数锚点（正式路径由 fromlab 填） */
const withSeconds = <T extends { voices: { bars: { startSec?: number; endSec?: number }[] }[] }>(
  score: T, secPerBar: number,
): T => {
  for (const v of score.voices) {
    v.bars.forEach((b, i) => { b.startSec = i * secPerBar; b.endSec = (i + 1) * secPerBar })
  }
  return score
}

test("parseLrc：注音、双语一行、多个时间戳、装饰标点、制作名单", async () => {
  const { parseLrc, splitSlots } = await import("../src/lyrics.ts")
  const lrc = [
    `[ti:テスト]`,
    `[00:00.00] 作曲 : Kide`,
    `[00:01.00] 作词 : 易家扬`,
    `[00:02.00] 吉他 : Mike`,
    `[00:38.00]词/曲/编/调：COP`,
    `[00:39.00]曲／編曲：松本文紀`,
    `[00:03.00] 吉他弦断了`,
    `[00:10.00][00:50.00]春が来る`,
    `[01:00.00]続(つづ)く愛,持续的爱`,
    `[02:00.00]hel-lo world`,
  ].join("\n")
  const lines = parseLrc(lrc)
  assert.equal(lines.length, 5, "元数据行、制作名单行都不算歌词；两个时间戳出一行两遍")
  assert.deepEqual(lines.map((l) => l.start), [3, 10, 50, 60, 120], "从「吉他弦断了」开始才是唱词")
  assert.deepEqual(lines.map((l) => l.text), ["吉他弦断了", "春が来る", "春が来る", "続く愛", "hel-lo world"])
  assert.equal(lines[3].text, "続く愛", "行内注音要去掉，翻译半句要丢掉")
  assert.deepEqual(lines[3].slots, ["つ", "づ", "く", "愛"], "有读音的「続」成假名槽，没读音的「愛」照旧一字一槽")
  assert.deepEqual(lines[3].ruby, ["続", undefined, undefined, undefined], "原字挂在它自己那段假名的第一个 mora 上")
  assert.deepEqual(lines[3].weights, [1, 1, 1, 1], "假名一槽一音")
  assert.deepEqual(lines[3].stretch, [false, false, false, true], "mora 槽不拖长，没读音的汉字照旧可以")
  assert.deepEqual(splitSlots("hel-lo world"), ["hel-", "lo", "world"], "连字符留在前一个音节尾")
  assert.equal(splitSlots("").length, 0)

  const { renderLyricLine } = await import("../src/lyrics.ts")
  assert.equal(renderLyricLine(["你", "", "a}b", "-"]), "{你} {} {a\\}b} {-}", "空槽写 {}，右花括号要转义")
  assert.equal(renderLyricLine(["挤两字"]), "{挤两字}", "一个字以上的槽写成一整组")
})

test("lyricSlotSpans：L: 行 → 逐槽字符区间（点谱面字选回脚本用）", async () => {
  const { renderLyricLine, lyricSlotSpans } = await import("../src/lyrics.ts")
  const line = `L: ${renderLyricLine(["你", "", "a}b", "挤两字", "-"])}`
  const spans = lyricSlotSpans(line)
  assert.deepEqual(spans.map((s) => s.text), ["你", "", "a}b", "挤两字", "-"],
    "槽文本走 slotsFromFragment 同一套还原：转义掉的反斜杠不留在词里")
  assert.deepEqual(spans.map((s) => line.slice(s.start, s.end)),
    ["{你}", "{}", "{a\\}b}", "{挤两字}", "{-}"], "区间含花括号，切片就是脚本上那一格")
  assert.equal(spans[1].start, spans[0].end + 1, "槽之间正好隔一个空格，区间不会重叠也不会吞字")
  const bare = lyricSlotSpans(`L: 你 好`)
  assert.deepEqual(bare.map((s) => s.text), ["你", "好"], "手写谱的裸文本空格分词也认（与引擎 parseLyric 同套规则）")
  assert.deepEqual(bare.map((s) => s.start), [3, 5], "行头 L: 加空白不占区间，第一个字就在第 4 格")
})

test("lyricSlotSpans：与包内 parseLyric 逐槽对拍", async () => {
  const { lyricSlotSpans, lyricStatementHead } = await import("../src/lyrics.ts")
  // 0.9.0 之前 parseLyric 是声部函数上的方法，上游把它抽成 functions/voice/lyrics.js 的模块函数
  const { parseLyric } = (await import("../node_modules/jpfun/dist/functions/voice/lyrics.js")) as any
  assert.equal(typeof parseLyric, "function", "jpfun 包里要能拿到歌词分词函数 parseLyric")
  // 新版槽是富文本 run 数组（覆盖槽为 null），拼回纯文本才跟我们的槽文本同口径
  const engineSlots = (fragment: string): string[] =>
    (parseLyric(fragment) as any[]).map((slot: any) => (slot ?? []).map((run: any) => run.text).join(""))
  const samples = [
    `L: 你 好`,
    `L: 海浪无声将夜幕深@深淹没`,
    `L: hel-lo world`,
    `L: {你\\好} 啊 @ 呢`,
    `L: 那）一（天`,
    `L: 大鱼在梦境的缝隙@里游过`,
    `L: a}b \\|: 反复`,
    `L(男): ha ha ha`,
  ]
  // 引擎收到的 value 是「行头之后到换行」这一段（deSugarAtom: 冒号后 skipSpaces，行尾才截断）
  const unescape = (slice: string) => {
    const head = slice.startsWith("{") ? 1 : 0
    const tail = slice.endsWith("}") && head ? slice.length - 1 : slice.length
    return slice.slice(head, tail).replace(/\\([\{}@-])/g, "$1")
  }
  for (const line of samples) {
    const spans = lyricSlotSpans(line)
    assert.deepEqual(spans.map((s) => s.text), engineSlots(line.slice(lyricStatementHead(line))),
      `槽序列要与引擎一致：${line}`)
    assert.ok(spans.every((s) => (s.text === "" || unescape(line.slice(s.start, s.end)) === s.text)
      && s.start < s.end), `每格区间要正好罩住自己的词：${line}`)
  }
})

test("parseLrc：对答式二重唱的歌手名前缀不占槽（同名 ≥3 次才剥）", async () => {
  const { parseLrc } = await import("../src/lyrics.ts")
  // 实测《灼之花》「洛天依：沿着风的轨迹」：从前「洛天依」三个字各占一个音符槽，
  // 真词「沿」被挤后一位，19 行吃掉 49 个槽。
  const lrc = [
    `[00:00.00]洛天依：沿着风的轨迹`,
    `[00:01.00]洛天依：乱舞蹁跹`,
    `[00:02.00]洛天依：谁在倒数`,
    `[00:03.00]乐正绫：沿着你的温度`,
    `[00:04.00]合：请点燃灼之花`,
    `[00:05.00]合：烧成灰`,
    `[00:06.00]合：别回头`,
    `[00:07.00]协助调教：某人`,
    `[00:08.00]Sa:心多软`,
    `[00:09.00]Sa：再软一点`,
    `[00:10.00]Sa：软到什么程度`,
  ].join("\n")
  const lines = parseLrc(lrc)
  assert.deepEqual(
    lines.map((l) => l.text),
    ["沿着风的轨迹", "乱舞蹁跹", "谁在倒数", "乐正绫沿着你的温度", "请点燃灼之花", "烧成灰", "别回头", "协助调教某人", "心多软", "再软一点", "软到什么程度"],
    "洛天依×3、合×3、Sa×3 剥；只出现一次的乐正绫与漏网名单行「协助调教：」照旧",
  )
  assert.deepEqual(lines[0].slots, ["沿", "着", "风", "的", "轨", "迹"], "名字剥掉后行首第一音落回真词")
  assert.deepEqual(lines[8].slots, ["心", "多", "软"], "半角冒号同样认")
})

test("parseLrc：行首全角【…】对唱标记与歌手名一起不占槽（同名 ≥3 次才剥）", async () => {
  const { parseLrc } = await import("../src/lyrics.ts")
  // 实测《祈愿之歌》「【洛天依】灿烂夜空…」：`BRACKET` 只删 ASCII 方括号、`DECOR_CHAR` 不含【】，
  // 括号连名字一起占掉行首的音，18 行吃掉 70 个槽，首句「灿」被推到第 6 个音上唱。
  const lrc = [
    `[00:27.98]【洛天依】灿烂夜空随风携手来到这欢乐的土地之上`,
    `[00:34.75]【IA】あちこちに溢れているの懐かしいキレイな唄`,
    `[00:41.62]【洛天依】星光闪耀澄澈的微风轻轻地拂过清楚的脸庞`,
    `[00:48.31]【IA】僕らはその唄の声とともに踊ってはじめた`,
    `[00:55.10]【洛天依】祈愿满布在天空中颂赞回荡在小巷`,
    `[01:02.07]【IA】あの空が清く神様も見える 金色の海に無限の唄`,
    `[01:08.94]【星尘】这一行不该剥`,
  ].join("\n")
  const lines = parseLrc(lrc)
  assert.deepEqual(
    lines.map((l) => l.text),
    [
      "灿烂夜空随风携手来到这欢乐的土地之上",
      "あちこちに溢れているの懐かしいキレイな唄",
      "星光闪耀澄澈的微风轻轻地拂过清楚的脸庞",
      "僕らはその唄の声とともに踊ってはじめた",
      "祈愿满布在天空中颂赞回荡在小巷",
      "あの空が清く神様も見える 金色の海に無限の唄",
      "【星尘】这一行不该剥",
    ],
    "洛天依×3、IA×3 剥；只出现一次的【星尘】照旧留作唱词",
  )
  assert.deepEqual(lines[0].slots.slice(0, 3), ["灿", "烂", "夜"], "括号和名字都不占槽，行首第一音落回真词")
  assert.ok(!lines.slice(0, 6).some((l) => l.slots.some((s) => /[【】]/.test(s))), "剥掉的对唱行里不能残留全角方括号")
  assert.deepEqual(lines[1].slots.slice(0, 2), ["あ", "ち"], "拉丁字母的歌手名（IA）同样剥掉")
})

test("parseLrc：全角引号是装饰不占槽，ASCII/弯单引号留在英文词里", async () => {
  const { parseLrc } = await import("../src/lyrics.ts")
  // 实测《灼之花》「“丹青晕染的花瓣」：`“` `”` 从前各占一个音符槽
  assert.deepEqual(parseLrc("[00:00.00]“丹青晕染的花瓣”")[0].slots, ["丹", "青", "晕", "染", "的", "花", "瓣"])
  assert.deepEqual(parseLrc("[00:00.00]「凉薄如水的月光」")[0].slots, ["凉", "薄", "如", "水", "的", "月", "光"], "直角引号同样丢掉")
  assert.deepEqual(parseLrc("[00:00.00]don’t stop")[0].slots, ["don’t", "stop"], "弯单引号是英文缩写的一部分，不能当装饰吃掉")
})

test("parseLrc：半角波浪号 `~` 是延音装饰，不占歌词槽", async () => {
  const { parseLrc } = await import("../src/lyrics.ts")
  // 实测《灰烬》LRC「啊~」：ASCII `~` 从前不是装饰字符，被切成一个独立槽，
  // 多出来的槽抢走下一个音，下一句整体错位一格。
  const [line] = parseLrc("[01:27.47]啊~")
  assert.equal(line.text, "啊")
  assert.deepEqual(line.slots, ["啊"])
  assert.deepEqual(parseLrc("[00:00.00]啊~啊")[0].slots, ["啊", "啊"], "行中的 `~` 也直接丢掉")
  assert.deepEqual(parseLrc("[00:00.00]love~")[0].slots, ["love"], "英文词尾的 `~` 同理")
})

test("parseLrc：半角延长线 `-` 不占槽，英文词内的连字符照旧", async () => {
  const { parseLrc } = await import("../src/lyrics.ts")
  // 实测《为了你唱下去》首行 `--为了你唱下去--`：前后各两个半角横线从前各占一个音，
  // 「为」被推到第 3 个音上唱，行尾还多挂两个拖音。
  const [line] = parseLrc("[00:01.44]--为了你唱下去--")
  assert.equal(line.text, "为了你唱下去")
  assert.deepEqual(line.slots, ["为", "了", "你", "唱", "下", "去"])
  assert.deepEqual(parseLrc("[00:00.00]-卿知否")[0].slots, ["卿", "知", "否"], "行首挂一个横线的译文行同样丢掉")
  assert.deepEqual(parseLrc("[00:00.00]想-像-以-上")[0].slots, ["想", "像", "以", "上"], "字中间的横线也丢掉：音不够时配词自己补 `-`")
  assert.equal(parseLrc("[00:00.00]------").length, 0, "整行只有横线（如《終わりなき空の果て》的间奏行）清洗后为空，直接不进歌词")
  assert.deepEqual(parseLrc("[00:00.00]hel-lo world")[0].slots, ["hel-", "lo", "world"], "两边都是 ASCII 字母时是英文音节分隔，不能当延长线吃掉")
})

test("词行状态表：跳过整行、固定摊法，坏数据一律退回自动", async () => {
  const { parseLrc, applyLineModes, parseLyricModes, lyricLineKey, renderLyricLine, slotsFromFragment } = await import("../src/lyrics.ts")
  const lines = parseLrc("[00:13.67]为了你唱下去\n[00:16.82]在这里歌唱")
  assert.deepEqual(lines.map(lyricLineKey), ["1367|为了你唱下去", "1682|在这里歌唱"],
    "键＝百分秒|清洗后的行文本：`.lrc` 前后增删句子不会让状态挪到别的句子上")

  assert.deepEqual(applyLineModes(lines, { "1367|为了你唱下去": { mode: "skip" } }).map((l) => l.text),
    ["在这里歌唱"], "「这行不注入」是歌词层面的决定，摘在分槽之前")

  const fixedSlots = ["为", "了", "你", "-", "唱", "下", "去"]
  const fixed = applyLineModes(lines, { "1367|为了你唱下去": { mode: "fixed", slots: fixedSlots } })
  assert.deepEqual(fixed[0].slots, fixedSlots, "固定行照用存下来的摊法：拖音 `-`、空槽都原样")
  assert.equal(renderLyricLine(fixed[0].slots), "{为} {了} {你} {-} {唱} {下} {去}")
  assert.equal(fixed[1].slots.length, 5, "没动过的行还是自动分槽")

  // 副表（权重／注音）只在长度对得上时跟着走：手改过字数的行，旧权重只会把摊词引偏
  const withAux = parseLyricModes(JSON.stringify({
    lines: {
      "1367|为了你唱下去": {
        mode: "fixed", slots: ["为", "了", "-", "你", "唱", "下", "去"],
        weights: [1, 1, 1, 1, 1, 1, 1], stretch: [false, false, true, false, false, false, false],
        ruby: [null, null, null, null, null, null, null],
      },
    },
  }))
  const aux = applyLineModes(lines, withAux)[0]
  assert.deepEqual(aux.weights, [1, 1, 1, 1, 1, 1, 1], "等长的权重照带")
  assert.equal(aux.ruby, undefined, "一个注音都没有就别挂 ruby 数组（调用方按有没有它决定写不写 @down）")
  const short = applyLineModes(lines, parseLyricModes(JSON.stringify({
    "1682|在这里歌唱": { mode: "fixed", slots: ["在", "这", "里", "歌", "唱"], weights: [1, 1] },
  })))[1]
  assert.deepEqual(short.slots, ["在", "这", "里", "歌", "唱"])
  assert.equal(short.weights, undefined, "字数对不上就丢掉权重，退回一字一槽")

  assert.deepEqual(parseLyricModes("{不是 json"), {}, "读不懂的 sidecar 当没有：配词照常，别让坏文件卡住产物")
  assert.deepEqual(
    parseLyricModes(JSON.stringify({
      lines: { "1|x": { mode: "skip" }, "2|y": { mode: "fixed", slots: [] }, "3|z": { mode: "fixed", slots: [1] } },
    })),
    { "1|x": { mode: "skip" } }, "空槽、非字符串槽都不收",
  )

  const roundTrip = ["为", "{", "}", "a\\b", "-", ""]
  assert.deepEqual(slotsFromFragment(renderLyricLine(roundTrip)), roundTrip,
    "面板里的槽输入框与 `L:` 文本同一套写法（转义互逆）")
})

test("attachAudioDeltas：音频裁判的逐行明细贴到词行上", async () => {
  const { parseLrc, attachAudioDeltas } = await import("../src/lyrics.ts")
  const lines = parseLrc([
    "[00:05.91]いきなりでごめんね,这么突然不好意思",
    // 注音行：清洗后是「続く愛」，明细里那一行去字后是「続つづく愛持续的爱」——连着的前缀根本没有
    "[01:00.00]続(つづ)く愛,持续的爱",
    "[00:11.09]没有实测到的句子",
  ].join("\n"))
  const detail = [
    { line: 1, text: "「いきなりでごめんね,「这么突然不好意思", stamp: 5.91, audio: 5.91, audioEnd: 9.24, delta: 0.0, block: "B01", conf: 0.446, usable: true, why: "" },
    { line: 2, text: "続(つづ)く愛,持续的爱", stamp: 60.0, audio: 61.27, audioEnd: 62.6, delta: 1.27, block: "B01", conf: 0.51, usable: false, why: "块头第 2 行" },
    { line: 3, text: "这一句在 .lrc 里被当成名单丢了", stamp: 11.09, audio: 12.0, delta: 0.91, block: "B01", conf: 0.6, usable: true, why: "" },
  ]
  const got = attachAudioDeltas(lines, detail)
  assert.equal(got[0]?.delta, 0, "同一句两边文本写法不同也能认领（去字后互相包含）")
  assert.equal(got[0]?.usable, true)
  assert.equal(got[1], null, "明细里的文本对不上这句唱词就不贴，别把别的句子的差值拿过来")
  // parseLrc 按起唱时间排序，所以注音行排在最后
  assert.equal(got[2]?.delta, 1.27, "注音行按字序认领，不看是不是连着的前缀")
  assert.equal(got[2]?.usable, false, "被硬门踢掉的行照贴，why 交给界面说明")
  assert.equal(got[2]?.why, "块头第 2 行")
  assert.deepEqual(attachAudioDeltas(lines, null), [null, null, null], "没跑过裁判＝整列空着")
  assert.deepEqual(attachAudioDeltas(lines, []), [null, null, null])
})

test("parseLrc：英文按音节成槽，一个音节占一个音；整词吃掉的音符总数不变", async () => {
  const { parseLrc } = await import("../src/lyrics.ts")
  const [l] = parseLrc("[00:00.00]beautiful table love")
  assert.deepEqual(l.slots, ["beau-", "ti-", "ful", "ta-", "ble", "love"], "切在元音组之间；词尾不发音的 e 不单独成槽")
  assert.deepEqual(l.weights, [1, 1, 1, 1, 1, 1], "拆开后每槽一音，总权重仍是 3+2+1，和原来整词一样")
  assert.deepEqual(parseLrc("[00:00.00]hel-lo world")[0].slots, ["hel-", "lo", "world"], "连字符分好的不再细切，也不重复挂")
  assert.deepEqual(parseLrc("[00:00.00]Shine on, you")[0].slots, ["Shine", "on,", "you"], "一个音节的词保持整块，大小写不动")
  // 切不准宁可退回整词：多切一槽会多抢一个音，整句错位
  assert.deepEqual(parseLrc("[00:00.00]I've")[0].slots, ["I've"], "撇号让元音组计数和切分对不上，退回整词")
  assert.deepEqual(parseLrc("[00:00.00]L-O-V-E")[0].slots, ["L-", "O-", "V-", "E"], "字母拼词照旧一个字母一槽")
  // 谱面上得看得出 `O-` `ver` 是同一个词：非末截一律挂连字符，末截不挂
  assert.deepEqual(parseLrc("[00:00.00]Over wanted")[0].slots, ["O-", "ver", "wan-", "ted"],
    "自动切开的音节要粘回词：只有末截干净")
  assert.deepEqual(parseLrc("[00:00.00]O-ver")[0].slots, ["O-", "ver"], "已经带连字符的再读一遍不变（幂等）")
})

test("parseLrc：日文行按假名成槽、汉字读音挂到首槽；缺读音的汉字段退回汉字槽", async () => {
  const { parseLrc, parseKanaLab } = await import("../src/lyrics.ts")
  const lines = parseLrc([
    "[00:01.00]横顔(よこがお)を見(み)てた",
    "[00:02.00]花道（はなみち）を薄（うす）く",
    "[00:03.00]きょうは晴れ",
    "[00:04.00](Instrumental)",
    "[00:05.00]続(つづ)く",
  ].join("\n"))
  assert.deepEqual(lines.map((l) => l.text), ["横顔を見てた", "花道を薄く", "きょうは晴れ", "続く"])
  assert.deepEqual(lines[0].slots, ["よ", "こ", "が", "お", "を", "み", "て", "た"], "假名 mora 一槽")
  assert.deepEqual(lines[0].ruby, ["横", undefined, "顔", undefined, undefined, "見", undefined, undefined],
    "整段读音按 mora 均摊，每个汉字挂在自己那段假名的第一个 mora 上")
  assert.deepEqual(lines[1].slots, ["は", "な", "み", "ち", "を", "う", "す", "く"])
  assert.deepEqual(lines[1].ruby, ["花", undefined, "道", undefined, undefined, "薄", undefined, undefined])
  // 晴 没注音：整行退回旧的一字一槽，谱面照常出词，只是没有小字汉字
  assert.deepEqual(lines[2].slots, ["きょ", "う", "は", "晴", "れ"], "拗音和前面合成一个槽")
  assert.deepEqual(lines[2].ruby, undefined)
  assert.deepEqual(lines[3].slots, ["つ", "づ", "く"], "`(Instrumental)` 照旧丢掉")
  assert.deepEqual(lines[3].ruby, ["続", undefined, undefined])

  // 一行里只有一段缺读音：那一段原样一字一槽，其余照常假名化（以前整行退回，一个简体字赔掉全句）
  const mixed = parseLrc("[00:06.00]花道を薄(うす)く")
  assert.deepEqual(mixed[0].slots, ["花", "道", "を", "う", "す", "く"], "花道 没读音只影响它自己那段")
  assert.deepEqual(mixed[0].ruby, [undefined, undefined, undefined, "薄", undefined, undefined])

  // kana.lab 只补 .lrc 没写括号的汉字段（按出现顺序），括号读音仍优先
  const lab = parseKanaLab(`# きょうは晴れ\n[00:03.00]は\n# 横顔を見てた\n[00:01.00]よこがお み\n`)
  const filled = parseLrc([
    "[00:01.00]横顔(よこがお)を見てた",
    "[00:03.00]きょうは晴れ",
  ].join("\n"), lab)
  assert.deepEqual(filled[1].slots, ["きょ", "う", "は", "は", "れ"], "`晴(は)` 由 kana.lab 补上")
  assert.deepEqual(filled[1].ruby, [undefined, undefined, undefined, "晴", undefined])
  assert.deepEqual(filled[0].slots, ["よ", "こ", "が", "お", "を", "み", "て", "た"], "括号读音不被 lab 覆盖")
})

test("parseLrc：汉字读音拆出的拗音整 mora 不再并进前一个槽", async () => {
  const { parseLrc, parseKanaLab } = await import("../src/lyrics.ts")
  const lab = parseKanaLab("[01:16.72]だれ いま しゅんかん\n[01:20.00]りょうて")
  const lines = parseLrc([
    "[01:16.72]きっと谁もが今この瞬间を",
    "[01:20.00]この両手",
  ].join("\n"), lab)
  assert.deepEqual(lines[0].slots,
    ["き", "っ", "と", "だ", "れ", "も", "が", "い", "ま", "こ", "の", "しゅ", "ん", "か", "ん", "を"],
    "瞬间 的读音拆成 しゅ/ん/か/ん，しゅ 是整 mora，不能和前面的 の 合并")
  assert.deepEqual(lines[1].slots, ["こ", "の", "りょ", "う", "て"], "两 的 りょ 同理")
})

test("歌词通道：日文汉字按 mora 数成假名槽，汉字注音挂在对应槽上方；没读音退回汉字槽", async () => {
  const { parseLrc } = await import("../src/lyrics.ts")
  // 4 个不同音高的音、2 个汉字：横顔(よこがお) = 4 mora → 四个假名槽，一音一 mora
  const score = withSeconds(parseAbc(`M:4/4\nL:1/4\nK:C\nV: Vocal\nC D E F|\n`), 2)
  const [line] = parseLrc("[00:00.00]横顔(よこがお)")
  const r = generateSource(score, {
    notation: "fixed", octaveShift: 0, chordTimeline: [], lyrics: [line],
  })
  const groups = /^L: (.+)$/m.exec(r.source)![1].match(/\{[^}]*\}/g)!.map((g) => g.slice(1, -1))
  assert.deepEqual(groups, ["よ", "こ", "が", "お"], "谱面歌词行写假名")
  assert.ok(r.source.includes('@down({1}, @ruby("横"))'), "横 挂在「よ」那个音上方")
  assert.ok(r.source.includes('@down({3}, @ruby("顔"))'), "顔 挂在「が」那个音上方")
  assert.equal(r.stats.lyrics?.packed, 0, "一音两字的哨兵计数")
  assert.equal(r.stats.lyrics?.melisma, 0, "四个 mora 对上四个音，没有延音槽")

  // 没有注音的日文行退回汉字槽，权重全 1：换音高的多余音不挂延音（旧行为）
  const [plain] = parseLrc("[00:00.00]春が")
  const p = generateSource(score, {
    notation: "fixed", octaveShift: 0, chordTimeline: [], lyrics: [plain],
  })
  assert.equal(p.stats.lyrics?.melisma, 0, "权重全 1 时保持「换音高不写延音」的旧行为")
  assert.ok(!p.source.includes("@down({"), "没有读音就不挂小字汉字")
})

test("parseLrc：制作名单的繁简／单字栏／符号行都丢，唱词不误伤", async () => {
  const { parseLrc } = await import("../src/lyrics.ts")
  const drop = [
    "[00:01.00]混缩：CO P 橘か苗",
    "[00:02.00]作詞：ゴゴ",
    "[00:03.00]編曲emon",
    "[00:04.00]制作人皎月",
    "[00:05.00]制作团队KingStar音乐社团/柏鸿工作室",
    "[00:06.00]词：杨千嬅",
    "[00:06.50]詞·曲:黒うさ",
    "[00:06.80]呗:赤ティン",
    "[00:07.00]唄：ゆいこんぬ",
    "[00:08.00]演唱 あよ",
    "[00:09.00]和声 王菲",
    "[00:10.00]► 原曲「科学世紀の少年少女」",
    "[00:11.00]lrc制作五月风色",
    "[00:12.00]yossi制作",
    "[00:13.00]Vocal：millie",
    "[00:14.00]******",
    "[00:15.00]……",
    "[00:16.00]~ Music ~",
    "[00:17.00]>>> Music <<<",
    "[00:18.00]Publisher : What's Music Int'l Inc",
    "[00:19.00]END",
    "[00:20.00]绘图 牛牛",
    "[00:21.00]绘图：牛牛",
    "[00:22.00]曲绘：牛牛",
  ].join("\n")
  assert.deepEqual(parseLrc(drop).map((l) => l.text), [], "名单行与纯符号行都不算歌词")

  const keep = [
    "[00:21.00]制作出的复制品已经无法复原",
    "[00:22.00]演唱着美丽的语言",
    "[00:23.00]和声之中",
    "[00:24.00]词不达意",
    "[00:25.00]视频里的频道",
    "[00:26.00]PV语到底是什么时候",
    "[00:27.00]吉他弦断了",
    "[00:28.00]绘图板灵敏度如何",
  ].join("\n")
  assert.deepEqual(parseLrc(keep).map((l) => l.text), [
    "制作出的复制品已经无法复原", "演唱着美丽的语言", "和声之中", "词不达意",
    "视频里的频道", "PV语到底是什么时候", "吉他弦断了", "绘图板灵敏度如何",
  ], "职务词后面跟动词／助词的是唱词，不是名单")
})

test("parseLrc：标题／专辑／上传者水印行丢掉，唱到歌名的副歌保留", async () => {
  const { parseLrc } = await import("../src/lyrics.ts")

  // 《リセエンヌ》：元信息标题被打上时间戳贴在开头
  assert.deepEqual(parseLrc([
    "[ti:リセエンヌ]",
    "[al:交响乐之雨]",
    "[00:00.52]リセエンヌ（SR插曲）",
    "[00:11.45]作词：冈崎律子",
    "[00:34.57]教室の隅に",
  ].join("\n")).map((l) => l.text), ["教室の隅に"])

  // 《涙がほおを流れても》：标题、专辑、编辑署名都带时间戳
  assert.deepEqual(parseLrc([
    "[ti:涙がほおを流れても]",
    "[al:FOR RITZ]",
    "[00:00]涙がほおを流れても",
    "[00:03]FOR RITZ",
    "[00:18]编辑:LZH",
    "[00:27.82]いつもそこにいた",
  ].join("\n")).map((l) => l.text), ["いつもそこにいた"])

  // 《いつでも微笑みを》：标题＋译文、专辑＋插曲说明、唱、by、QQ、末尾上传者水印
  assert.deepEqual(parseLrc([
    "[ti:いつでも微笑みを]",
    "[al:交響樂之雨]",
    "[by:草帽仔]",
    "[00:03.40]いつでも微笑みを(永远微笑面对)",
    "[00:05.74]「交響樂之雨 插曲」",
    "[00:12.39]唱:トルティニタ/フィーネ(中原麻衣)",
    "[00:13.67]by:草帽仔^_^",
    "[00:14.94]QQ:465190996",
    "[00:34.20]もう行くね",
    "[03:53.54]いつでも微笑みを",
    "[04:07.09]草帽仔^_^",
    "[04:17.92]QQ465190996",
    "[04:24.92]END",
  ].join("\n")).map((l) => l.text), ["もう行くね", "いつでも微笑みを"],
  "开头的标题行丢掉，副歌里真正唱到歌名的那句要留")

  // 标题后接歌手名属于头部信息；同时间戳的标题译文也一并丢
  assert.deepEqual(parseLrc([
    "[ti:机械舞者]",
    "[ar:泠鸢yousa]",
    "[00:00.60]机械舞者-泠鸢yousa",
    "[00:08.00]翻腾碰撞蒸汽的云朵",
  ].join("\n")).map((l) => l.text), ["翻腾碰撞蒸汽的云朵"])
  assert.deepEqual(parseLrc([
    "[ti:Let it all out of you]",
    "[00:00.00]Let it all out of you",
    "[00:00.00]让它离开你的身体",
    "[00:16.59]A ray of light begins to shine alone.",
  ].join("\n")).map((l) => l.text), ["A ray of light begins to shine alone."])

  // 不误伤：17 秒才开唱的副歌、以歌名开头的唱词、带冒号但普通的英文/中文句子
  assert.deepEqual(parseLrc([
    "[ti:KilLove Fireproof!]",
    "[00:17.21]KilLove Fireproof!",
  ].join("\n")).map((l) => l.text), ["KilLove Fireproof!"], "超过开头 15 秒不再当标题行")
  assert.deepEqual(parseLrc([
    "[ti:乌合之众]",
    "[00:10.00]乌合之众的梦",
    "[00:11.00]by the way",
    "[00:12.00]QQ里的消息",
  ].join("\n")).map((l) => l.text), ["乌合之众的梦", "by the way", "QQ里的消息"])
})

test("parseLrc：纯音乐占位整行丢掉，唱词里的「请欣赏」保留", async () => {
  const { parseLrc } = await import("../src/lyrics.ts")
  const drop = [
    "[00:05.00]纯音乐，请欣赏",
    "[00:06.00]此歌曲为纯音乐请欣赏",
    "[00:07.00]純音樂，請欣賞",
    "[00:08.00]♪ 纯音乐 nuyi 请欣赏 ♪",
    "[00:09.00]纯音乐",
  ].join("\n")
  assert.deepEqual(parseLrc(drop).map((l) => l.text), [], "整行只有纯音乐提示的不算歌词")

  const keep = [
    "[00:09.00]纯音乐，请欣赏你的美",
    "[00:10.00]我站在这里请你欣赏",
  ].join("\n")
  assert.deepEqual(parseLrc(keep).map((l) => l.text), [
    "纯音乐，请欣赏你的美", "我站在这里请你欣赏",
  ], "「请欣赏」后面还有唱词时不能按占位行吞掉")
})

test("parseLrc：感谢…授权是名单行，只有「感谢」的唱词保留", async () => {
  const { parseLrc } = await import("../src/lyrics.ts")
  const drop = [
    "[00:00.00]郑重感谢Yonder Voice的授权",
    "[00:01.00]感謝某社群的授權",
  ].join("\n")
  assert.deepEqual(parseLrc(drop).map((l) => l.text), [], "授权致谢不唱，两侧（配词/音频裁判）都要剔")

  const keep = [
    "[00:02.00]感谢你予我希望",
    "[00:03.00]感谢你给予跨越未来的希望",
    "[00:04.00]却连一句简单感谢",
  ].join("\n")
  assert.deepEqual(parseLrc(keep).map((l) => l.text), [
    "感谢你予我希望", "感谢你给予跨越未来的希望", "却连一句简单感谢",
  ], "没有「授权」同现的感谢是唱词（驭风少年/为了你唱下去/愿い呗实测）")
})

test("parseLrc：同一时间戳的原词＋译文只留原词", async () => {
  const { parseLrc } = await import("../src/lyrics.ts")
  // 日文原词在后、中文翻译在前（真实 .lrc 两种顺序都有）
  const jp = parseLrc([
    "[00:13.67]不论重叠了多长的时间",
    "[00:13.67]どれくらい時が折り重ねば",
    "[00:16.82]ここからお唱えと",
    "[00:16.82]也要在这里歌唱",
  ].join("\n"))
  assert.deepEqual(jp.map((l) => l.text), ["どれくらい時が折り重ねば", "ここからお唱えと"],
    "译文不唱；留着它会占掉一个窗口、把原词的音抢走")
  assert.deepEqual(jp.map((l) => l.start), [13.67, 16.82])

  // 英文原词 + 中文翻译（翻译在前），留英文
  assert.deepEqual(parseLrc("[00:03.78]于森林中仿徨\n[00:03.78]Stand alone in forest").map((l) => l.text),
    ["Stand alone in forest"])

  // 译文行开头带字母（《L-O-V-E》的 acrostic 翻译「l是你看着我的时候」），仍要认成中文、丢掉
  assert.deepEqual(parseLrc(
    "[00:29.32]L is for the way you look at me\n[00:29.32]l是你看着我的时候",
  ).map((l) => l.text), ["L is for the way you look at me"],
    "语种看主导文字，不是看有没有字母")

  // 同语种同时间戳可能是两人同时唱的两句，不能折
  assert.deepEqual(parseLrc("[00:05.00]第一句\n[00:05.00]第二句").map((l) => l.text), ["第一句", "第二句"])
  // 同一行挂两个戳（副歌重复）不是译文
  assert.equal(parseLrc("[00:01.00][00:03.00]副歌").length, 2)
  // 完全相同的时间戳行只留一行（这里的 `---` 现在按延长线清洗掉，留 `END`）
  assert.deepEqual(parseLrc("[09:00.00]---END---\n[09:00.00]---END---").map((l) => l.text), ["END"])
})

/**
 * 「英文原词,中文翻译」写在同一行：译文不唱，但和原词一起分槽会翻倍占音。
 * 实测《Mystic Mysty Lake》32 行 607 槽对 325 音，10 行整行落空。
 */
test("parseLrc：行内「英文原词,中文翻译」切掉译文栏", async () => {
  const { parseLrc } = await import("../src/lyrics.ts")
  const bilingual = [
    "[00:20.00]The misty lake, reflects your smile,这雾湖,映出你的笑",
    "[00:24.00]A lost dream, still calls my name,失落的梦,仍唤我名",
    "[00:28.00]This misty lake, please tell me your tragedy,这雾湖,告诉我你的悲剧",
  ].join("\n")
  const kept = parseLrc(bilingual)
  assert.deepEqual(kept.map((l) => l.text), [
    "The misty lake, reflects your smile",
    "A lost dream, still calls my name",
    "This misty lake, please tell me your tragedy",
  ], "切在最后一个英文栏之后；行内多个逗号取「后面纯中文」的那个")
  for (const line of kept) {
    assert.equal((line.weights?.length ?? 0), line.slots.length, "译文切掉后权重与槽仍等长")
    assert.ok(!/[\u3400-\u9fff]/.test(line.slots.join("")), "槽里不许留中文")
  }

  // 护栏一：形状不足 3 行 → 不切（可能是中文歌里夹的英文 hook）
  const two = parseLrc([
    "[00:20.00]The misty lake, reflects your smile,这雾湖,映出你的笑",
    "[00:24.00]A lost dream, still calls my name,失落的梦,仍唤我名",
  ].join("\n"))
  assert.equal(two[0].text.split(",这雾湖").length, 2, "只两行不切，留着整行")

  // 护栏二：切点形状不到一半 → 整首不切
  const mixedFile = [
    "[00:20.00]The misty lake, reflects your smile,这雾湖,映出你的笑",
    "[00:24.00]A lost dream, still calls my name,失落的梦,仍唤我名",
    "[00:28.00]Baby 我爱你, don't go away",
    "[00:32.00]Welcome 深处, 别再走了",
  ].join("\n")
  const hook = parseLrc(mixedFile)
  assert.ok(hook[0].text.includes("这雾湖"), "带英文 hook 的中文歌不切，正文不能削掉")

  // 形状本身：前栏带汉字、后栏带字母，都不算译文栏
  assert.equal(parseLrc([
    "[00:20.00]Baby 我爱你, don't go away",
    "[00:24.00]Baby 我爱你, don't go away",
    "[00:28.00]Baby 我爱你, don't go away",
  ].join("\n"))[0].text, "Baby 我爱你, don't go away")

  // 反写的「中文翻译,英文原词」：库里只有 9 行，代价太大，一律不动
  assert.equal(parseLrc([
    "[00:20.00]这雾湖,映出你的笑, The misty lake reflects your smile",
    "[00:24.00]失落的梦,仍唤我名, A lost dream still calls my name",
    "[00:28.00]告诉我你的悲剧, This misty lake tells your tragedy",
  ].join("\n"))[0].text, "这雾湖,映出你的笑, The misty lake reflects your smile")

  // 日文行的行内逗号归假名那条规则，这里不掺和
  const jp = parseLrc([
    "[00:20.00]ここからお唱えと,也要在这里歌唱",
    "[00:24.00]霧の湖,あなたの微笑みを映す",
    "[00:28.00]失われた夢,まだ私を呼ぶ",
  ].join("\n"))
  assert.deepEqual(jp.map((l) => l.text), ["ここからお唱えと", "霧の湖", "失われた夢"],
    "假名行仍按原来的逗号规则切，走不到拉丁分栏那条路")

  // 纯英文歌：一格汉字没有，整首原样
  const en = parseLrc([
    "[00:20.00]The misty lake reflects your smile",
    "[00:24.00]A lost dream still calls my name",
  ].join("\n"))
  assert.deepEqual(en.map((l) => l.text), [
    "The misty lake reflects your smile", "A lost dream still calls my name",
  ])
})

test("parseLrc：日文原词与中文翻译同行的斜杠、多空格写法", async () => {
  const { parseLrc } = await import("../src/lyrics.ts")
  // 斜杠分隔（《リセエンヌ》《涙がほおを流れても》）：译文内部还有逗号也要整段丢掉
  const slash = parseLrc([
    "[00:10.00]教室の隅に　まるで　そこにいないみたいに/在教室的一角，宛如不存在一般",
    "[00:14.00]いつも　そこにいた/一直都是在那里",
    "[00:18.00]いいの？　…いいの/可以吗……可以吗？可以的",
    "[00:22.00]もういいよ/,受够了",
  ].join("\n"))
  assert.deepEqual(slash.map((l) => l.text), [
    "教室の隅にまるでそこにいないみたいに", "いつもそこにいた", "いいのいいの", "もういいよ",
  ], "斜杠后是中文译文就切掉；译文自己的逗号不影响分界")
  for (const line of slash) {
    assert.equal(line.weights?.length ?? line.slots.length, line.slots.length, "切完权重与槽仍等长")
  }

  // 两个以上半角空格分隔（《いつでも微笑みを》）：整首投票通过才启用
  const space = parseLrc([
    "[00:26.00]もう行くね　きりがないでしょう   要走了 这样下去的话我会不舍得的",
    "[00:30.00]でも   但是 我们还会再见的",
    "[00:34.00]いつでも微笑みを",
  ].join("\n"))
  assert.deepEqual(space.map((l) => l.text), [
    "もう行くねきりがないでしょう", "でも", "いつでも微笑みを",
  ], "多空格前是日文原词、后面是带中文虚词的译文，只留原词")

  // 护栏：普通日文歌里的多空格只是词组停顿，不能切
  const guard = parseLrc([
    "[00:10.00]開けちゃダメ  玉手箱",
    "[00:12.00]少し歩き疲れたんだ 少し歩き疲れたんだ,有些走累了呢  有些走累了呢",
    "[00:14.00]共に踊りましょ  Let's dancing...",
  ].join("\n"))
  assert.deepEqual(guard.map((l) => l.text), [
    "開けちゃダメ 玉手箱", "少し歩き疲れたんだ 少し歩き疲れたんだ", "共に踊りましょ Let's dancing...",
  ], "没有整首双语投票时不动多空格；真译文由逗号规则切掉")

  // 斜杠前有逗号：逗号后仍是日文原词就留给斜杠切；只剩标点/译文才在逗号切
  const commaBeforeSlash = parseLrc([
    "[00:10.00]時々に いや,毎日/不是偶尔 而是每天",
    "[00:12.00]*僕は 夢を視続けるだろう,*/我继续做着梦 不会醒来的梦",
    "[00:14.00]【君の声は届いているから,】/因为你的声音在传达着",
    "[00:16.00]【君の声は届いているから】,/因为你的声音在传达着",
  ].join("\n"))
  assert.deepEqual(commaBeforeSlash.map((l) => l.text), [
    "時々に いや,毎日", "*僕は 夢を視続けるだろう", "【君の声は届いているから】", "【君の声は届いているから】",
  ], "原词里的逗号不截断日文；切在逗号时补回紧跟的右括号")
})

/**
 * 译文栏里照抄英文专名是本曲副歌的写法：`Blusters and darling to cry,Blusters和Darling`
 * 的「和」就是 `and` 的翻译，只有人名没翻。判据放宽成「后栏的拉丁词必须是前栏回显」。
 */
test("parseLrc：译文栏里的英文专名回显也一起切掉", async () => {
  const { parseLrc } = await import("../src/lyrics.ts")
  const echo = parseLrc([
    "[01:22.66]Blusters and darling to cry,Blusters和Darling",
    "[02:01.43]Blusters and darling to cry,Blusters和Darling",
    "[03:44.24]Blusters and darling to cry,Blusters和Darling",
    "[04:02.48]Blusters and darling to cry,Blusters和Darling",
  ].join("\n"))
  assert.deepEqual([...new Set(echo.map((l) => l.text))], ["Blusters and darling to cry"],
    "后栏只有一个汉字（和）＋回显专名，仍是译文")
  for (const line of echo) {
    assert.equal((line.weights?.length ?? 0), line.slots.length, "切完权重与槽仍等长")
    assert.ok(!/[\u3400-\u9fff]/.test(line.slots.join("")), "槽里不许留「和」")
  }

  // 后栏出现前栏没有的英文就不是回显，那一行整行留着（同首的其他行照切）
  const partial = parseLrc([
    "[00:20.00]The misty lake, please tell me your tragedy,这雾湖,告诉我你的悲剧",
    "[00:24.00]A lost dream, still calls my name,失落的梦,仍唤我名",
    "[00:28.00]Bloody, thirsty, anyway your memories,无论如何,你的记忆",
    "[00:32.00]Maybe cagey, you open not your heart,也许太过谨慎,你不会打开心扉",
    "[00:36.00]So far away,我们的距离好遥远 and so cold",
  ].join("\n"))
  assert.deepEqual(partial.map((l) => l.text), [
    "The misty lake, please tell me your tragedy",
    "A lost dream, still calls my name",
    "Bloody, thirsty, anyway your memories",
    "Maybe cagey, you open not your heart",
    "So far away,我们的距离好遥远 and so cold",
  ], "回显以外的真英文出现时那一行不切")

  // 已知代价：「译文＋英文回声」整栏被削（全库实测只有本曲副歌这 4 行落进来）
  assert.equal(parseLrc([
    "[00:20.00]Blusters and darling to cry,Blusters和Darling",
    "[00:24.00]Blusters and darling to cry,Blusters和Darling",
    "[00:28.00]I love you,我爱你 I love you",
  ].join("\n"))[2].text, "I love you")

  // 护栏口径跟着降到「有汉字就算候选行」：整首只有一行这种形状仍然不切
  assert.equal(parseLrc([
    "[00:20.00]Blusters and darling to cry,Blusters和Darling",
    "[00:24.00]就让我 LA LA LA,唱完这一场",
    "[00:28.00]就让我 LA LA LA,唱完这一场",
    "[00:32.00]就让我 LA LA LA,唱完这一场",
  ].join("\n"))[0].text, "Blusters and darling to cry,Blusters和Darling",
    "候选 4 行只切得动 1 行，不到一半 → 整首放行")
})

/**
 * 用例表照着 LRCGET `src-tauri/src/parser/lrc.rs` 那套搬来的（它把小数分成「1 位=十分秒、
 * 2 位=厘秒、3 位=毫秒」三种换算）。我们用 `Number(m[2])`，位数任意都落到同一个值。
 */
test("parseLrc：时间戳格式表——小数位数、多位分钟、多戳、乱序", async () => {
  const { parseLrc } = await import("../src/lyrics.ts")
  const cases: Array<[string, number]> = [
    ["[00:01.5]A", 1.5], // 1 位小数
    ["[00:01.50]A", 1.5], // 2 位
    ["[00:01.500]A", 1.5], // 3 位
    ["[01:35.4]A", 95.4],
    ["[01:35.49]A", 95.49],
    ["[01:35.492]A", 95.492], // 毫秒级：字多音少时贴字靠它
    ["[100:00.00]A", 6000], // 分钟超过两位（它的 `\d{1,2}` 会少读一位）
  ]
  for (const [lrc, start] of cases) {
    const lines = parseLrc(lrc)
    assert.equal(lines.length, 1, lrc)
    // 秒数是浮点，60+n 与字面量可能差 1 ulp
    assert.ok(Math.abs(lines[0].start - start) < 1e-9, `${lrc} → ${lines[0].start} ≠ ${start}`)
    assert.equal(lines[0].text, "A", lrc)
  }

  // 同一行挂多个时间戳＝这段词在这个时刻又出现一次（副歌重复），各出一趟
  const multi = parseLrc("[00:01.00][00:03.25]副歌")
  assert.deepEqual(multi.map((l) => l.start), [1, 3.25])
  assert.deepEqual(multi.map((l) => l.text), ["副歌", "副歌"])

  const shuffled = parseLrc("[00:03.00]第三\n[00:01.00]第一\n[00:02.00]第二")
  assert.deepEqual(shuffled.map((l) => l.text), ["第一", "第二", "第三"], "源文件乱序也要按演唱先后排")
})

test("parseLrc：增强型逐字时间戳 <mm:ss.xx> 剥掉不当词", async () => {
  const { parseLrc } = await import("../src/lyrics.ts")
  const lines = parseLrc("[00:12.00] <00:12.00>君<00:12.30>の<00:12.60>知らない物語")
  assert.equal(lines.length, 1)
  assert.equal(lines[0].start, 12)
  assert.equal(lines[0].text, "君の知らない物語", "逐字时间戳漏进唱词就会变成一坨尖括号槽")
  assert.deepEqual(lines[0].slots, ["君", "の", "知", "ら", "な", "い", "物", "語"])
  // 形状不像时间戳的尖括号是唱词本体，别误剥
  assert.equal(parseLrc("[00:01.00]R<3>")[0].text, "R<3>")
  // 剥完只剩壳的行照旧丢弃
  assert.equal(parseLrc("[00:01.00] <00:01.00>").length, 0)
})

test("decodeLrc：GBK 整份能解，UTF-8 里混一个坏字节也不误判成 GBK", async () => {
  const { decodeLrc } = await import("../src/lyrics.ts")
  // 「作词」的 GBK 字节（D7F7 B4CA）严格 UTF-8 解不动，退回 GBK
  const gbk = new Uint8Array([...new TextEncoder().encode("[00:12.00]"), 0xd7, 0xf7, 0xb4, 0xca])
  assert.equal(decodeLrc(gbk).trim(), "[00:12.00]作词")
  // UTF-8 正文里夹一个坏字节：替换符只有 1 个，要认成 UTF-8 并把坏字节丢掉，
  // 误判成 GBK 会整行变「浣滄洸…」这种乱码
  const broken = new Uint8Array([...new TextEncoder().encode("[00:01.00]你好"), 0xff, ...new TextEncoder().encode("世界")])
  assert.equal(decodeLrc(broken).trim(), "[00:01.00]你好世界")
})

test("歌词通道：字数＝音数，休止占空槽，多出来的音写延音", async () => {
  // 4 小节 × 4 音，每行 2 小节 → 行间要有 @br()
  const score = withSeconds(
    parseAbc(`M:4/4\nL:1/4\nK:C\nV: Vocal\nC D E F|G A B c|d e f g|a b c' d'|\n`),
    2,
  )
  const words = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "春", "夏", "秋", "冬", "明", "月"]
  const r = generateSource(score, {
    notation: "fixed", octaveShift: 0, chordTimeline: [], barsPerLine: 2,
    lyrics: [{ start: 0, text: words.join(""), slots: words }],
  })
  assert.match(r.source, /^N: \{/m, "配了歌词就得把乐句包进 N: { }")
  assert.match(r.source, /@br\(\)/, "块内换行不分行，断行点要写成显式 @br()")
  const l = /^L: (.+)$/m.exec(r.source)
  assert.ok(l, "要有一行 L:")
  assert.deepEqual(l[1].split(" "), words.map((w) => `{${w}}`), "槽的顺序与音符一一对应，@br() 不占槽")
  assert.equal(r.stats.lyrics?.exact, 1, "16 个字 16 个音＝一对一")
  assert.equal(r.stats.lyrics?.slots, 16)

  // 休止也占一个槽，不给空槽后面的字会整体错位
  const restScore = withSeconds(parseAbc(`M:4/4\nL:1/4\nK:C\nV: Vocal\nC D z F|\n`), 2)
  const withRest = generateSource(restScore, {
    notation: "fixed", octaveShift: 0, chordTimeline: [],
    lyrics: [{ start: 0, text: "一二三", slots: ["一", "二", "三"] }],
  })
  assert.match(withRest.source, /^L: \{一\} \{二\} \{\} \{三\}$/m, "第三个音是休止 → 空槽")
  assert.equal(withRest.stats.lyrics?.slots, 4)

  // 音多字少：多出来、且和上一个音同音高零间隔的音写延音 {-}（转写把长音切碎的形态）
  const held = withSeconds(parseAbc(`M:4/4\nL:1/4\nK:C\nV: Vocal\nC C C z|\n`), 2)
  const melisma = generateSource(held, {
    notation: "fixed", octaveShift: 0, chordTimeline: [],
    lyrics: [{ start: 0, text: "一二", slots: ["一", "二"] }],
  })
  assert.match(melisma.source, /\{-}/, "同音高接下去的音写延音槽")
  assert.ok((melisma.stats.lyrics?.melisma ?? 0) > 0)

  // 休止后面的音是新起音，前面没有正在唱的字可延长 → 空槽。
  // 从前只比「前一个被选中的起音」，休止看不见，于是《酸酸甜甜就是我》行1 的「叭」
  // 被拖过 27.73 的休止、挂在 28.69 的间奏音上（26 首实测 213 处这种孤儿延音）。
  const afterRest = withSeconds(parseAbc(`M:4/4\nL:1/4\nK:C\nV: Vocal\nC C z C|\n`), 2)
  const orphan = generateSource(afterRest, {
    notation: "fixed", octaveShift: 0, chordTimeline: [],
    lyrics: [{ start: 0, text: "一二", slots: ["一", "二"] }],
  })
  assert.doesNotMatch(orphan.source, /\{-}/, "休止后面的音不挂延音")
  assert.equal(orphan.stats.lyrics?.melisma, 0)

  // 换音高的多余音不挂延音：那不是拖长，是另一个音，留空槽让人看得见缺字
  const changed = generateSource(restScore, {
    notation: "fixed", octaveShift: 0, chordTimeline: [],
    lyrics: [{ start: 0, text: "一二", slots: ["一", "二"] }],
  })
  assert.doesNotMatch(changed.source, /\{-}/, "换音高/有缝的音不写延音")
  assert.equal(changed.stats.lyrics?.melisma, 0)

  // 字多音少：一个音只唱一个字，多出来的字没有落点（留空槽），不挤在同一个槽上
  const over = generateSource(restScore, {
    notation: "fixed", octaveShift: 0, chordTimeline: [],
    lyrics: [{ start: 0, text: "一二三四五六七八", slots: ["一", "二", "三", "四", "五", "六", "七", "八"] }],
  })
  assert.equal(over.stats.lyrics?.overflow, 1)
  const groups = /^L: (.+)$/m.exec(over.source)![1].match(/\{[^}]*\}/g)!.map((g) => g.slice(1, -1))
  assert.deepEqual(groups, ["一", "二", "", "三"], "3 个音只唱 3 个字，其余留空槽")
  assert.equal(over.stats.lyrics?.packed, 0, "不许一个字挤两个音")
  assert.equal(over.stats.lyrics?.missing, 5, "5 个字没有落点，要报出来")
  assert.ok(over.warnings.some((w) => w.includes("没有落点")), "缺音要有人能看见的警告")

  // 时间落在没有音符的地方（前奏的曲名行、片尾的 END）：字上不了谱，但要报出来
  const stray = generateSource(score, {
    notation: "fixed", octaveShift: 0, chordTimeline: [],
    lyrics: [{ start: 999, text: "尾奏", slots: ["尾", "奏"] }],
  })
  assert.equal(stray.stats.lyrics, undefined, "一个字都没配上就不写 stats.lyrics")
  assert.ok(stray.warnings.some((w) => w.includes("上不了谱")), "要有「字没处放」的提示")
})

test("歌词通道：慢速（40 BPM）下同音高碎音仍写延音——时值判据用秒，不用四分音符个数", async () => {
  // 小节 4 拍 × 1.5 秒/拍。从前 `b.t − (a.t + a.dur)` 拿「四分音符个数」当秒减，
  // 40 BPM 时算出 1.5 − 1 ＝ 0.5 s 的假缝，同音高的碎音不再挂延音（快歌 secPerQN<1 才没暴露）。
  const held = withSeconds(parseAbc(`M:4/4\nL:1/4\nK:C\nV: Vocal\nC C C z|\n`), 6)
  const slow = generateSource(held, {
    notation: "fixed", octaveShift: 0, chordTimeline: [],
    lyrics: [{ start: 0, text: "一二", slots: ["一", "二"] }],
  })
  assert.match(slow.source, /\{-}/, "同音高、接着唱的音要写延音，不能因为速度放慢就变空槽")
  assert.equal(slow.stats.lyrics?.melisma, 1)
  assert.equal(slow.stats.lyrics?.packed, 0, "一音两字的哨兵计数")

  // 同样的旋律放在 120 BPM（0.5 秒/拍）：老写法是负的假缝，照样通过——两种速度结论要一致
  const fast = generateSource(withSeconds(parseAbc(`M:4/4\nL:1/4\nK:C\nV: Vocal\nC C C z|\n`), 2), {
    notation: "fixed", octaveShift: 0, chordTimeline: [],
    lyrics: [{ start: 0, text: "一二", slots: ["一", "二"] }],
  })
  assert.equal(fast.stats.lyrics?.melisma, slow.stats.lyrics?.melisma, "延音不该随速度变")
})

test("歌词通道：不传歌词时脚本一个字节都不变，小节没有秒数时跳过并提示", async () => {
  const abc = `M:4/4\nL:1/4\nK:C\nV: Vocal\nC D E F|G A B c|\n`
  const plain = generateSource(parseAbc(abc), { notation: "fixed", octaveShift: 0, chordTimeline: [] })
  const empty = generateSource(parseAbc(abc), { notation: "fixed", octaveShift: 0, chordTimeline: [], lyrics: [] })
  assert.equal(plain.source, empty.source, "空歌词数组不该改动产物")
  assert.doesNotMatch(plain.source, /^N: \{/m, "没歌词就保持原来的裸小节写法")

  // parseAbc 出来的小节没有真实秒数（那是 .lab 路径才有的），配不上词
  const noAnchor = generateSource(parseAbc(abc), {
    notation: "fixed", octaveShift: 0, chordTimeline: [],
    lyrics: [{ start: 0, text: "一二", slots: ["一", "二"] }],
  })
  assert.equal(noAnchor.stats.lyrics, undefined, "配不上就不写 stats.lyrics")
  assert.ok(noAnchor.warnings.some((w) => w.includes("歌词通道跳过")), "跳过要说原因")
  assert.equal(noAnchor.source, plain.source, "跳过之后产物与不配歌词完全一致")
})

test("dropBars：可精确指定删除哪些相邻重复小节", () => {
  const abc = `M:4/4\nL:1/4\nQ:1/4=120\nK:C\nV: A\nC D E F|C D E F|C D E F|G A B c|\n`
  const score = parseAbc(abc)
  const all = generateSource(score, { notation: "fixed", octaveShift: 0, chordTimeline: [] })
  assert.deepEqual(all.stats.repeatedBars, [2, 3], "连续三段相同 → 第 2、3 节都算重复")

  // 只删第 3 节（模拟"音频核对后只删某些"）
  const one = generateSource(score, { notation: "fixed", octaveShift: 0, chordTimeline: [], dropBars: [3] })
  assert.deepEqual(one.stats.droppedBars, [3])
  const lines = one.source.split("\n").filter((l) => l.trim().endsWith("|") && !l.startsWith("%"))
  assert.equal(lines.length, 3, "4 节里删掉 1 节")
})

test("数字谱：固定调音级、八度括号、变化音", async () => {
  const { generateJe } = await import("../src/je.ts")
  const score = parseAbc(`M:4/4\nL:1/4\nK:C\nV: A\nC D E F|G A B c|\nc C,,|^F _B|\n`)
  const je = generateJe(score, [], { octaveShift: 0, brackets: "ascii" })
  // 同一小节内音符直接相连，小节之间用空格
  const text = je.text.trim()
  assert.match(text, /1234/, "C 大调音阶应对应 1 2 3 4")
  assert.match(text, /567\[1\]/, "高八度的 c 用 [] 括起")
  assert.match(text, /\[1\]\(\(1\)\)/, "低八度用 () 括起，降两个八度套两层")
  assert.match(text, /#4b7/, "变化音写成 #4 / b7 前缀")
})

test("数字谱：连续同八度的音合并成一组", async () => {
  const { generateJe } = await import("../src/je.ts")
  const score = parseAbc(`M:4/4\nL:1/4\nK:C\nV: A\nc d e|C D E|\n`)
  const je = generateJe(score, [], { octaveShift: 0, brackets: "ascii" })
  const text = je.text.trim().split("\n")[0]
  assert.match(text, /\[123\]/, "高八度的连续音合成 [123]")
})

test("数字谱：休止断句，无时值信息", async () => {
  const { generateJe } = await import("../src/je.ts")
  const score = parseAbc(`M:4/4\nL:1/4\nK:C\nV: A\nC D E F|G A B C|z2 C D E F|\n`)
  const je = generateJe(score, [], { octaveShift: 0, brackets: "ascii" })
  const lines = je.text.trim().split("\n").filter((l) => l && l !== "---")
  assert.equal(lines.length, 2, "整小节休止应把乐句断开成两行")
  assert.equal(je.stats.notes, 12, "只数音符（8 + 4）")
  assert.doesNotMatch(je.text, /[0-9]\s*[./-]/, "不应出现任何时值记号")
})

test("数字谱：全角括号（默认）与变化音归一", async () => {
  const { generateJe } = await import("../src/je.ts")
  const score = parseAbc(`M:4/4\nL:1/4\nK:Am\nV: A\nc d e|C, D, E,|^G A B|\n`)
  const je = generateJe(score, [], { octaveShift: 0, brackets: "full" })
  assert.match(je.text, /【123】/, "高八度用全角【】并合并")
  assert.match(je.text, /（123）/, "低八度用全角（）")
  // G# 在固定调里是 #5，不应出现双升号
  assert.doesNotMatch(je.text, /##/, "不输出双升号")
})

test("ABC 解析：中途 K: 换调号后音高按新调号读", () => {
  // C#m 里 c=C#、f=F#；Db 大调里 d=Db、f=F（自然音）
  const score = parseAbc(
    `M:4/4\nL:1/4\nK:C#m\nV: A\nc f g b|\nK:Db\nd f a b|\n`,
  )
  const bars = score.voices[0].bars.filter((b) => b.events.length > 0)
  assert.deepEqual(bars[0].events.map((e) => e.midi), [73, 78, 80, 83], "C#m: C#5 F#5 G#5 B5")
  assert.deepEqual(bars[1].events.map((e) => e.midi), [73, 77, 80, 82], "Db: Db5 F5 Ab5 Bb5")
  assert.ok(
    score.warnings.some((w) => w.includes("中途转调 Db")),
    `应提示中途转调，实际：${JSON.stringify(score.warnings)}`,
  )
})

test("ABC 解析：行内 [K:...] 也生效", () => {
  const score = parseAbc(`M:4/4\nL:1/4\nK:C#m\nV: A\nc d[K:Db]d d d|\n`)
  const midis = score.voices[0].bars[0].events.map((e) => e.midi)
  assert.equal(midis[0], 73, "转调前 c = C#5")
  assert.equal(midis[1], 75, "C#m 里的 d = D#5")
  assert.equal(midis[2], 73, "转调后 d = Db5（不是 D5/D#5）")
})

test("ABC 解析＋生成：转调段落按主调重新拼写，音高不变", () => {
  const score = parseAbc(`M:4/4\nL:1/4\nK:C#m\nV: A\nc f g b|\nK:Db\nd f a b|\n`)
  const bar2 = score.voices[0].bars.filter((b) => b.events.length > 0)[1]
  // Db(=C#) 在主调 C#m 里拼成 C#，而不是 D 加降号
  assert.equal(bar2.events[0].letter, "C")
  assert.equal(bar2.events[0].accidental, 1)
  assert.equal(bar2.events[0].midi, 73)
  const result = generateSource(score, { chords: false, notation: "fixed", octaveShift: 0 })
  const bars = result.source.split("\n").filter((l) => l.trim().endsWith("|"))
  // 首个音被「转Db调」提示上标包进 @up（固定调转调提示），数字本体不变
  assert.match(bars[1], /^@up\(\{#1'?\}, @mod\("转Db调"\)/, `Db 应写成 #1，实际：${bars[1]}`)
})

test("ABC 解析＋生成：中途 M: 变拍号写进 @meter 且小节按新拍号铺满", () => {
  const score = parseAbc(`M:4/4\nL:1/4\nK:C\nV: A\nC D E F|\nM:6/4\nC D E F G A|\nC D E F|\n`)
  const bars = score.voices[0].bars.filter((b) => b.events.length > 0)
  assert.deepEqual(bars[1].meter, [6, 4])
  const result = generateSource(score, { chords: false, octaveShift: 0 })
  const lines = result.source.split("\n").filter((l) => l.trim().endsWith("|"))
  assert.match(lines[1], /^@meter\(6, 4\)/, `应声明新拍号，实际：${lines[1]}`)
  assert.equal(
    result.warnings.filter((w) => w.includes("少")).length, 0,
    "6/4 小节不该被判少拍",
  )
})

test("从标注直接生成：beat.lab + melody lab 绕开 ABC", async () => {
  const { parseFromLab } = await import("../src/fromlab.ts")
  const dir = mkdtempSync(join(tmpdir(), "fromlab-"))
  // 两小节 4/4，拍长 0.5s（120 BPM），强拍在 0 和 2.0
  const beats: string[] = []
  for (let bar = 0; bar < 2; bar += 1) {
    for (let b = 1; b <= 4; b += 1) beats.push(`${(bar * 2 + (b - 1) * 0.5).toFixed(3)}\t${b}\t4\t4`)
  }
  writeFileSync(join(dir, "beat.lab"), beats.join("\n") + "\n")
  writeFileSync(join(dir, "melody_vocal.lab"), [
    "0.000\t0.500\t60", // C4 一拍
    "0.500\t1.500\t62", // D4 两拍
    "1.500\t2.000\t64", // E4 一拍
    "2.000\t3.000\t65", // F4 两拍（第二小节）
    "3.000\t4.000\t67", // G4 两拍
  ].join("\n") + "\n")
  writeFileSync(join(dir, "key.lab"), "0.000\t10.000\tC:major\n")

  const warnings: string[] = []
  const score = parseFromLab(dir, warnings, "t")
  assert.ok(score, "应能从标注构造成功")
  const voice = score!.voices[0]
  assert.equal(voice.bars.filter((b) => b.events.length > 0).length, 2)
  assert.equal(voice.noteCount, 5)
  assert.equal(score!.bpm, 120, "拍长 0.5s → 120 BPM")
  const durs = voice.bars.flatMap((b) => b.events.map((e) => e.dur.num / e.dur.den))
  assert.deepEqual(durs, [1, 2, 1, 2, 2], "时值按拍数还原")

  const result = generateSource(score!, { chords: false, octaveShift: 0 })
  assert.equal(result.warnings.filter((w) => w.includes("多 ") || w.includes("少 ")).length, 0, "小节应刚好填满")
})

/** 4 小节 4/4、拍长 0.5s 的 lab 夹具；vocal/ins 各自的时间段由调用方给 */
function writeDualLab(dir: string, vocalEnd: number, insStart: number, insEnd: number): void {
  const beats: string[] = []
  for (let bar = 0; bar < 4; bar += 1) {
    for (let b = 1; b <= 4; b += 1) beats.push(`${(bar * 2 + (b - 1) * 0.5).toFixed(3)}\t${b}\t4\t4`)
  }
  writeFileSync(join(dir, "beat.lab"), beats.join("\n") + "\n")
  writeFileSync(join(dir, "key.lab"), "0.000\t10.000\tC:major\n")
  const rows = (start: number, end: number, pitch: number) => {
    const out: string[] = []
    for (let k = Math.round(start / 0.5); k * 0.5 < end; k += 1) {
      out.push(`${(k * 0.5).toFixed(3)}\t${((k + 1) * 0.5).toFixed(3)}\t${pitch}`)
    }
    return out
  }
  const v = rows(0, vocalEnd, 60)
  const i = rows(insStart, insEnd, 72)
  writeFileSync(join(dir, "melody_vocal.lab"), v.join("\n") + "\n")
  writeFileSync(join(dir, "melody_instrumental.lab"), i.join("\n") + "\n")
  writeFileSync(join(dir, "melody_full.lab"), [...v, ...i].join("\n") + "\n")
}

test("多声部：Vocal/Ins 零重叠（伪双声部）自动合并成完整旋律", async () => {
  const { parseFromLab } = await import("../src/fromlab.ts")
  const dir = mkdtempSync(join(tmpdir(), "merged-"))
  writeDualLab(dir, 2, 4, 6) // Vocal 第 1-2 小节、Ins 第 3 小节，互不重叠
  const score = parseFromLab(dir, [], "t")
  assert.ok(score?.mergedVoice, "melody_full 应构造出合并声部")
  const result = generateSource(score!, { chords: false, allVoices: true, octaveShift: 0 })
  assert.equal(result.stats.multiVoice, false, "零重叠应合并成单声部")
  assert.doesNotMatch(result.source, /^V\{\}:$/m, "不再输出两行互斥声部")
  assert.match(result.stats.voice, /完整单旋律/)
  assert.ok(result.warnings.some((w) => w.includes("合并")), "应说明已合并")
})

test("多声部：两条声部显著重叠时仍按双声部排（stem 路径）", async () => {
  const { parseFromLab } = await import("../src/fromlab.ts")
  const dir = mkdtempSync(join(tmpdir(), "merged2-"))
  writeDualLab(dir, 2, 0, 4) // Vocal/Ins 在前两小节同时有音，重叠 50%
  const score = parseFromLab(dir, [], "t")
  assert.ok(score?.mergedVoice)
  const result = generateSource(score!, { chords: false, allVoices: true, octaveShift: 0 })
  assert.equal(result.stats.multiVoice, true, "真双声部应保留两行")
  assert.match(result.source, /^V\{\}:$/m)
})

test("从标注直接生成：有 events.tsv 时优先用它（量化取自模型网格）", async () => {
  const { parseFromLab } = await import("../src/fromlab.ts")
  const dir = mkdtempSync(join(tmpdir(), "fromevents-"))
  // 两小节 4/4；小节起点标记和该小节第一个音合在同一行（真实格式就是这样）
  writeFileSync(join(dir, "events.tsv"), [
    "time\tglobal_subbeat\tfields",
    "0.000\t0\trhythm=meter:(4, 4),eighth_position:0; key=C:major; chord=C:maj; melody=[pitch=60:track=0:dur_bin=0:dur_steps=8]",
    "1.000\t8\trhythm=eighth_position:8; melody=[pitch=62:track=0:dur_bin=0:dur_steps=8]",
    "2.000\t16\trhythm=eighth_position:0; chord=G:maj; melody=[pitch=64:track=0:dur_bin=0:dur_steps=4]",
    "2.500\t20\trhythm=eighth_position:4; melody=[pitch=67:track=0:dur_bin=0:dur_steps=12]",
  ].join("\n") + "\n")

  const warnings: string[] = []
  const score = parseFromLab(dir, warnings, "t")
  assert.ok(score)
  const voice = score!.voices[0]
  assert.equal(voice.bars.length, 2, "两小节")
  assert.equal(voice.noteCount, 4)
  // dur_steps=8 个十六分音符 → 2 个四分音符
  assert.deepEqual(
    voice.bars.flatMap((b) => b.events.map((e) => e.dur.num / e.dur.den)),
    [2, 2, 1, 3],
    "时值直接取自 dur_steps，不需要从秒反推",
  )
  assert.deepEqual(
    voice.bars.map((b) => b.events[0].chords[0]),
    ["C", "G"],
    "和弦按小节起点取自事件里的 chord 字段",
  )
  assert.ok(warnings.some((w) => w.includes("events.tsv")))
})

test("脚本生成：连续整小节休止折成 @rest(n)（不丢和弦才自动折）", () => {
  // 两段各 2 小节的全休止
  const abc = `M:4/4\nL:1/4\nK:C\nV: A\nC4|z4|z4|D4|E4|z4|z4|\n`
  const score = parseAbc(abc)

  const auto = generateSource(score, { chords: false })
  const rests = auto.source.split("\n").filter((l) => l.includes("@rest("))
  assert.equal(rests.length, 2, `两段连续空小节各折一条，实际：${rests.join(" | ")}`)
  assert.match(rests[0], /@rest\(2\)/)

  const off = generateSource(score, { chords: false, collapseRests: false })
  assert.equal(off.source.includes("@rest("), false, "关掉折叠就逐小节写")

  // 和弦会变的时候不自动折（否则会丢和弦标注）
  const chorded = generateSource(score, {
    chords: true,
    chordTimeline: [{ start: 0, symbol: "C" }, { start: 4, symbol: "F" }, { start: 8, symbol: "G" }],
  })
  assert.equal(chorded.warnings.some((w) => w.includes("丢掉的和弦")), false)

  // 强制折叠时会给出「丢了哪些和弦」的警告
  const forced = generateSource(score, {
    chords: true,
    collapseRests: true,
    chordTimeline: [{ start: 0, symbol: "C" }, { start: 4, symbol: "F" }, { start: 8, symbol: "G" }],
  })
  assert.ok(forced.source.includes("@rest("), "强制折叠应生效")
})

test("拍号变化落在空小节/折叠休止上：@meter 仍要发出（不丢拍号，2026-12-04）", () => {
  // 3/4 → 空小节(4/4) → 4/4 内容；空小节会被折进 @rest，但拍号变化不能丢
  const abc = `M:3/4\nL:1/4\nK:C\nV: A\nC3|M:4/4\nz4|C4|\n`
  const score = parseAbc(abc)
  const out = generateSource(score, { chords: false, collapseRests: true })
  // 折叠休止小节上的 @meter(4,4) 必须出现（否则后面 4 拍内容在 3/4 下超拍）
  assert.match(out.source, /@meter\(4, 4\)/, `应在折叠休止处发 @meter(4,4)：\n${out.source}`)
})

test("连音弧：隔了休止符就不连（不能跨过休止）", () => {
  // 第一小节 C2- 连到第二小节的开头，但第二小节开头是休止
  const score = parseAbc(`M:4/4\nL:1/4\nK:C\nV: A\nC2-|z2 C2|\n`)
  const result = generateSource(score, { chords: false })
  assert.equal(
    result.source.includes("@tie("), false,
    `跨休止的连音弧必须作废，实际输出：\n${result.source}`,
  )
  assert.ok(
    result.warnings.some((w) => w.includes("连音弧未接上")),
    `应给出丢弃提示，实际：${JSON.stringify(result.warnings)}`,
  )
})

test("连音弧：隔了空小节就不连（不能拉出超长弧）", () => {
  // C2- 之后隔一个整小节休止，再出现同音高的 C
  const score = parseAbc(`M:4/4\nL:1/4\nK:C\nV: A\nC2- C2|z4|C4|\n`)
  const result = generateSource(score, { chords: false, collapseRests: false })
  assert.equal(result.source.includes("@tie("), false, "空小节之后的同音高音不应被连上")
  const source = result.source
  // 更狠一点：连音弧的两个端点之间不该跨小节线
  for (const line of source.split("\n")) {
    const m = /@tie\((t\d+)\)/.exec(line)
    if (!m) continue
    const label = `${m[1]}`
    assert.ok(
      source.split("\n").some((l) => l.includes(`@${label}`) && !l.includes("@tie(")),
      `连音弧 ${label} 必须有端点标签`,
    )
  }
})

test("连音弧：跨小节且紧邻时仍然要连（正常情况不受影响）", () => {
  const score = parseAbc(`M:4/4\nL:1/4\nK:C\nV: A\nC2-|C2 z2|\n`)
  const result = generateSource(score, { chords: false })
  assert.ok(result.source.includes("@tie("), "相邻小节的延音仍应画弧")
  assert.match(result.source.split("\n").find((l) => l.trim().endsWith("|"))!, /1@t1/)
})

test("拍号校验：模型抖出来的假变拍会按拍网格改回主导拍号", async () => {
  const { fixMeterGlitches } = await import("../src/fromlab.ts")
  const dir = mkdtempSync(join(tmpdir(), "meter-"))
  // 三个声部都不重要，只构造「全曲 4/4 网格 + 谱面声明了一个 6/4 小节」
  const beats: string[] = []
  for (let bar = 0; bar < 8; bar += 1) {
    for (let b = 1; b <= 4; b += 1) beats.push(`${(bar * 2 + (b - 1) * 0.5).toFixed(3)}\t${b}\t4\t4`)
  }
  writeFileSync(join(dir, "beat.lab"), beats.join("\n") + "\n")

  const score = parseAbc(`M:4/4\nL:1/4\nK:C\nV: A\nC D E F|C D E F|M:6/4\nC D E F G A|C D E F|\n`)
  const voice = score.voices[0]
  assert.deepEqual(voice.bars[2].meter, [6, 4], "谱面确实声明了 6/4")
  const warnings: string[] = []
  const fixed = fixMeterGlitches(score, dir, warnings)
  assert.ok(fixed > 0, "应识别出与拍网格矛盾的变拍")
  assert.deepEqual(voice.bars[2].meter, [4, 4], "按主导拍号改回 4/4")
  assert.ok(warnings.some((w) => w.includes("拍号校验")))
})

test("拍号校验：真的在变拍的曲子不动（5 拍小节占多数时保守处理）", async () => {
  const { fixMeterGlitches } = await import("../src/fromlab.ts")
  const dir = mkdtempSync(join(tmpdir(), "meter2-"))
  const beats: string[] = []
  let t = 0
  for (let bar = 0; bar < 10; bar += 1) {
    const per = bar < 4 ? 4 : 5 // 前 4 小节 4/4，后面 6 小节 5/4
    for (let b = 1; b <= per; b += 1) {
      beats.push(`${t.toFixed(3)}\t${b}\t${per}\t4`)
      t += 0.5
    }
  }
  writeFileSync(join(dir, "beat.lab"), beats.join("\n") + "\n")

  const score = parseAbc(`M:4/4\nL:1/4\nK:C\nV: A\nC D E F|C D E F|C D E F|C D E F|\nM:5/4\nC D E F G|C D E F G|C D E F G|C D E F G|C D E F G|C D E F G|\n`)
  const warnings: string[] = []
  fixMeterGlitches(score, dir, warnings)
  const odd = score.voices[0].bars.filter((b) => b.meter && b.meter[0] !== 4).length
  assert.ok(odd >= 5, `真的变拍要保留，实际只剩 ${odd} 个 5/4 小节`)
})

/** 造一首 4/4、拍长 0.5s 的歌：shortBars（1 起）里的小节模型只切出 2 拍，谱行也只有 2 音 */
function nopadFixture(dir: string, bars: number, shortBars: number[]) {
  const beats: string[] = []
  let t = 0
  for (let bar = 0; bar < bars; bar += 1) {
    const per = shortBars.includes(bar + 1) ? 2 : 4
    for (let b = 1; b <= per; b += 1) {
      beats.push(`${t.toFixed(3)}\t${b}\t4\t4`)
      t += 0.5
    }
  }
  writeFileSync(join(dir, "beat.lab"), beats.join("\n") + "\n")
  return () => {
    const abc = Array.from({ length: bars }, (_, i) =>
      shortBars.includes(i + 1) ? "C D" : "C D E F").join("|")
    const score = parseAbc(`M:4/4\nL:1/4\nK:C\nV: A\n${abc}|\n`)
    let s = 0
    score.voices[0].bars.forEach((b, i) => {
      b.startSec = s
      s += (shortBars.includes(i + 1) ? 2 : 4) * 0.5
      b.endSec = s
    })
    return score
  }
}

/** 谱面里第 n 小节那一行（0 起） */
const barLineAt = (src: string, n: number) => src.split("\n").filter((l) => l.trim().endsWith("|"))[n]

test("拍号留白：拍网格实测不满一小节的中段小节不补长休止", async () => {
  const { markShortBars } = await import("../src/fromlab.ts")
  const dir = mkdtempSync(join(tmpdir(), "nopad-"))
  const build = nopadFixture(dir, 12, [3])      // 偏短 1/12 小节，在护栏内
  const score = build()
  const warnings: string[] = []
  assert.equal(markShortBars(score, dir, warnings), 1, "只有实测偏短的那个小节被标记")
  assert.equal(score.voices[0].bars[2].noPad, true)
  assert.notEqual(score.voices[0].bars[1].noPad, true, "实测满一小节的不动")
  assert.ok(warnings.some((w) => w.includes("拍号留白") && w.includes("第 3 小节")), warnings.join(";"))

  assert.ok(/\b0\b/.test(barLineAt(generateSource(build(), { chords: false }).source, 2)),
    "对照组：不标记时补得出休止")
  assert.ok(!/(^|\s)0(\s|-|$)/.test(barLineAt(generateSource(score, { chords: false }).source, 2)),
    "标记后不该再补尾休止")
})

test("拍号留白：偏短小节铺满全曲（网格整体错位）时一条都不动", async () => {
  const { markShortBars } = await import("../src/fromlab.ts")
  const dir = mkdtempSync(join(tmpdir(), "nopad2-"))
  const build = nopadFixture(dir, 12, [3, 5, 7])   // 偏短 3/12 = 25%，超护栏
  const score = build()
  const warnings: string[] = []
  assert.equal(markShortBars(score, dir, warnings), 0)
  assert.ok(score.voices[0].bars.every((b) => b.noPad !== true), "一条都不标")
  assert.ok(warnings.some((w) => w.includes("上限") && w.includes("不改动")), warnings.join(";"))
  assert.ok(/\b0\b/.test(barLineAt(generateSource(score, { chords: false }).source, 2)),
    "护栏拦下后照旧补休止")
})

// ---------------------------------------------------------------- 网格一致性自检

/** 造一个 beat.lab：bars 个小节、每小节 per 拍、拍长 beatSec 秒 */
function makeBeatLab(dir: string, bars: number, per: number, beatSec: number, startAt = 0): string[] {
  const rows: string[] = []
  for (let bar = 0; bar < bars; bar += 1) {
    for (let b = 1; b <= per; b += 1) {
      rows.push(`${(startAt + bar * per * beatSec + (b - 1) * beatSec).toFixed(3)}\t${b}\t${per}\t4`)
    }
  }
  writeFileSync(join(dir, "beat.lab"), rows.join("\n") + "\n")
  return rows
}

test("网格自检：小节数与 downbeat 对得上时不报警", async () => {
  const { parseFromLab } = await import("../src/fromlab.ts")
  const { checkGridConsistency } = await import("../src/gridcheck.ts")
  const dir = mkdtempSync(join(tmpdir(), "grid-ok-"))
  makeBeatLab(dir, 8, 4, 0.5)
  // 8 个小节 = 8 个下拍
  const down: string[] = []
  for (let bar = 0; bar < 8; bar += 1) down.push((bar * 2).toFixed(3))
  writeFileSync(join(dir, "downbeat.lab"), down.join("\n") + "\n")
  writeFileSync(join(dir, "melody_vocal.lab"), "0.000\t0.500\t72\n0.500\t1.000\t74\n")
  writeFileSync(join(dir, "key.lab"), "0.000\t100.000\tC:major\n")

  const score = parseFromLab(dir, [], "t")!
  const g = checkGridConsistency(score, dir)
  assert.equal(g.scoreBars, 8)
  assert.equal(g.downbeats, 8)
  assert.equal(g.ok, true)
  assert.equal(g.issues.filter((i) => i.severity !== "info").length, 0, "不该有 warning/error")
})

test("网格自检：谱面凭空多出小节会当场报出来（复现分段合并的老 bug）", async () => {
  const { parseFromLab } = await import("../src/fromlab.ts")
  const { checkGridConsistency } = await import("../src/gridcheck.ts")
  const dir = mkdtempSync(join(tmpdir(), "grid-extra-"))
  // 拍网格 9 小节，但真实下拍只有 3 个 —— 相当于合并时把段边界的小节起点都留下了
  makeBeatLab(dir, 9, 4, 0.5)
  writeFileSync(join(dir, "downbeat.lab"), ["0.000", "2.000", "4.000"].join("\n") + "\n")
  writeFileSync(join(dir, "melody_vocal.lab"), "0.000\t0.500\t72\n0.500\t1.000\t74\n")
  writeFileSync(join(dir, "key.lab"), "0.000\t100.000\tC:major\n")

  const score = parseFromLab(dir, [], "t")!
  const g = checkGridConsistency(score, dir)
  assert.equal(g.scoreBars, 9)
  assert.equal(g.downbeats, 3)
  const issue = g.issues.find((i) => i.code === "bars-exceed-downbeats")
  assert.ok(issue, `应报出多出小节，实际：${g.issues.map((i) => i.code).join(",")}`)
  assert.equal(issue!.severity, "warning")
  assert.match(issue!.message, /多出 6 小节/)
})

test("网格自检：beat.lab 时间列不递增＝error", async () => {
  const { parseFromLab } = await import("../src/fromlab.ts")
  const { checkGridConsistency } = await import("../src/gridcheck.ts")
  const dir = mkdtempSync(join(tmpdir(), "grid-badbeat-"))
  const rows = makeBeatLab(dir, 4, 4, 0.5)
  // 把第 5 行的时间改小，制造一处回退
  const t = Number(rows[4].split("\t")[0]) - 1.0
  rows[4] = `${t.toFixed(3)}\t${rows[4].split("\t").slice(1).join("\t")}`
  writeFileSync(join(dir, "beat.lab"), rows.join("\n") + "\n")
  writeFileSync(join(dir, "melody_vocal.lab"), "0.000\t0.500\t72\n")
  writeFileSync(join(dir, "key.lab"), "0.000\t100.000\tC:major\n")

  const score = parseFromLab(dir, [], "t")!
  const g = checkGridConsistency(score, dir)
  assert.ok(g.issues.some((i) => i.code === "beat-time-not-increasing" && i.severity === "error"))
  assert.equal(g.ok, false, "有 error 时 ok 应为 false")
})

test("网格自检：跳号提示带 file/line，行号是物理行（跳过注释）", async () => {
  const { parseFromLab } = await import("../src/fromlab.ts")
  const { checkGridConsistency } = await import("../src/gridcheck.ts")
  const dir = mkdtempSync(join(tmpdir(), "grid-beatline-"))
  const rows = makeBeatLab(dir, 4, 4, 0.5)
  // 第 2 小节第 2 拍改成「第 3 拍」：1→3 跳号
  rows[5] = `${rows[5].split("\t")[0]}\t3\t4\t4`
  // 文件头插一行注释：报告的行号必须跟着物理行走，不能拿数据下标 +1
  writeFileSync(join(dir, "beat.lab"), "# comment\n" + rows.join("\n") + "\n")
  writeFileSync(join(dir, "melody_vocal.lab"), "0.000\t0.500\t72\n")
  writeFileSync(join(dir, "key.lab"), "0.000\t100.000\tC:major\n")

  const score = parseFromLab(dir, [], "t")!
  const g = checkGridConsistency(score, dir)
  const issue = g.issues.find((i) => i.code === "beat-grid-irregular")
  assert.ok(issue, `应报出跳号，实际：${g.issues.map((i) => i.code).join(",")}`)
  assert.equal(issue!.file, "beat.lab")
  assert.equal(issue!.line, 7, "注释占第 1 行，坏行是第 7 物理行")
  assert.match(issue!.message, /第 7 行/)
})

test("网格自检：events.tsv 的 global_subbeat 回退＝error，time 回退只算 warning", async () => {
  const { parseFromLab } = await import("../src/fromlab.ts")
  const { checkGridConsistency } = await import("../src/gridcheck.ts")

  // 只有 time 回退（分段拼接处的小节起点行）：不影响量化 → warning
  const dirA = mkdtempSync(join(tmpdir(), "grid-evtime-"))
  writeFileSync(join(dirA, "events.tsv"), [
    "time\tglobal_subbeat\tfields",
    "0.000\t0\trhythm=meter:(4, 4),eighth_position:0; key=C:major; melody=[pitch=60:track=0:dur_bin=0:dur_steps=8]",
    "1.000\t8\trhythm=eighth_position:0; melody=[pitch=62:track=0:dur_bin=0:dur_steps=8]",
    "0.500\t16\trhythm=eighth_position:0; melody=[pitch=64:track=0:dur_bin=0:dur_steps=8]",
  ].join("\n") + "\n")
  const scoreA = parseFromLab(dirA, [], "t")!
  const gA = checkGridConsistency(scoreA, dirA)
  const timeIssue = gA.issues.find((i) => i.code === "events-time-not-monotonic")
  assert.ok(timeIssue, "应报出 time 回退")
  assert.equal(timeIssue!.severity, "warning", "time 列不影响量化，只算 warning")
  assert.equal(gA.ok, true)

  // subbeat 回退：量化依据坏了 → error
  const dirB = mkdtempSync(join(tmpdir(), "grid-evsub-"))
  writeFileSync(join(dirB, "events.tsv"), [
    "time\tglobal_subbeat\tfields",
    "0.000\t0\trhythm=meter:(4, 4),eighth_position:0; key=C:major; melody=[pitch=60:track=0:dur_bin=0:dur_steps=8]",
    "1.000\t8\trhythm=eighth_position:0; melody=[pitch=62:track=0:dur_bin=0:dur_steps=8]",
    "1.500\t4\trhythm=eighth_position:0; melody=[pitch=64:track=0:dur_bin=0:dur_steps=8]",
  ].join("\n") + "\n")
  const scoreB = parseFromLab(dirB, [], "t")!
  const gB = checkGridConsistency(scoreB, dirB)
  assert.ok(gB.issues.some((i) => i.code === "events-subbeat-not-monotonic" && i.severity === "error"))
  assert.equal(gB.ok, false)
})

test("网格自检：没有 downbeat.lab 时给 info，不误报小节数", async () => {
  const { parseFromLab } = await import("../src/fromlab.ts")
  const { checkGridConsistency } = await import("../src/gridcheck.ts")
  const dir = mkdtempSync(join(tmpdir(), "grid-nodown-"))
  makeBeatLab(dir, 4, 4, 0.5)
  writeFileSync(join(dir, "melody_vocal.lab"), "0.000\t0.500\t72\n")
  writeFileSync(join(dir, "key.lab"), "0.000\t100.000\tC:major\n")

  const score = parseFromLab(dir, [], "t")!
  const g = checkGridConsistency(score, dir)
  assert.equal(g.downbeats, null)
  const issue = g.issues.find((i) => i.code === "no-downbeat")
  assert.ok(issue)
  assert.equal(issue!.severity, "info")
  assert.equal(g.issues.filter((i) => i.severity !== "info").length, 0)
})

test("网格自检：真变速曲子（全局低、局部高）报 tempo-wandering 而不是冤枉网格", async () => {
  const { parseFromLab } = await import("../src/fromlab.ts")
  const { checkGridConsistency } = await import("../src/gridcheck.ts")
  const dir = mkdtempSync(join(tmpdir(), "grid-rubato-"))
  // 三段速度（2.0s/3.0s/4.0s 一小节）：全局规律必然低，但每段内部完全稳
  const secs = [2.0, 3.0, 4.0]
  const down: string[] = ["0.000"]
  let t = 0
  for (const s of secs) for (let i = 0; i < 6; i += 1) { t += s; down.push(t.toFixed(3)) }
  makeBeatLab(dir, down.length, 4, 0.5)
  writeFileSync(join(dir, "downbeat.lab"), down.join("\n") + "\n")
  writeFileSync(join(dir, "melody_vocal.lab"), "0.000\t0.500\t72\n")
  writeFileSync(join(dir, "key.lab"), "0.000\t100.000\tC:major\n")

  const score = parseFromLab(dir, [], "t")!
  const g = checkGridConsistency(score, dir)
  const wander = g.issues.find((i) => i.code === "downbeat-tempo-wandering")
  assert.ok(wander, `应识别出真变速，实际：${g.issues.map((i) => i.code).join(",")}`)
  assert.equal(wander!.severity, "info")
  assert.match(wander!.message, /局部规律 \d+%/)
  assert.ok(!g.issues.some((i) => i.code === "downbeat-grid-jitter"), "局部稳就不该报抖动")
  assert.equal(g.ok, true)
})

test("网格自检：小节长度局部抖动（全局也低）报 grid-jitter warning", async () => {
  const { parseFromLab } = await import("../src/fromlab.ts")
  const { checkGridConsistency } = await import("../src/gridcheck.ts")
  const dir = mkdtempSync(join(tmpdir(), "grid-jitter-"))
  // 无周期的伪随机间隔（2.0±0.2）：既没有速度段结构，局部中位也罩不住 → 局部规律低
  // （注意不能用 2.0/2.3 交替——交替模式在 5 元局部窗口里中位恰好总等于中心，会被判成局部稳定）
  const down: string[] = ["0.000"]
  let t = 0
  for (let i = 0; i < 18; i += 1) {
    t += 2.0 + (((i * 7919) % 100) - 50) / 50 * 0.2
    down.push(t.toFixed(3))
  }
  makeBeatLab(dir, down.length, 4, 0.5)
  writeFileSync(join(dir, "downbeat.lab"), down.join("\n") + "\n")
  writeFileSync(join(dir, "melody_vocal.lab"), "0.000\t0.500\t72\n")
  writeFileSync(join(dir, "key.lab"), "0.000\t100.000\tC:major\n")

  const score = parseFromLab(dir, [], "t")!
  const g = checkGridConsistency(score, dir)
  const jitter = g.issues.find((i) => i.code === "downbeat-grid-jitter")
  assert.ok(jitter, `应报出局部抖动，实际：${g.issues.map((i) => i.code).join(",")}`)
  assert.equal(jitter!.severity, "warning")
  assert.ok(!g.issues.some((i) => i.code === "downbeat-tempo-wandering"), "局部不稳不该说成真变速")
})

// ---------------------------------------------------------------- 绕过 ABC 的静默退化

test("绕过 ABC：空小节（没有事件）也要把和弦挂上，不能静默丢掉", async () => {
  const { parseFromLab } = await import("../src/fromlab.ts")
  const dir = mkdtempSync(join(tmpdir(), "emptychord-"))
  // 4 小节、每小节 4 拍、拍长 0.5s；第 2、3 小节完全没音（lab 路径就是空 events 数组）
  makeBeatLab(dir, 4, 4, 0.5)
  const down: string[] = []
  for (let bar = 0; bar < 4; bar += 1) down.push((bar * 2).toFixed(3))
  writeFileSync(join(dir, "downbeat.lab"), down.join("\n") + "\n")
  writeFileSync(join(dir, "melody_vocal.lab"), "0.000\t0.500\t60\n4.000\t4.500\t62\n")
  writeFileSync(join(dir, "key.lab"), "0.000\t100.000\tC:major\n")

  const score = parseFromLab(dir, [], "t")!
  // 第 2 小节（1 基）确实没有事件——这正是和弦挂不上的现场
  assert.equal(score.voices[0].bars[1].events.length, 0)

  const result = generateSource(score, {
    octaveShift: 0,
    notation: "fixed",
    sections: false,
    collapseRests: false,
    chordTimeline: [
      { start: 0.0, end: 2.0, symbol: "C" },
      { start: 2.0, end: 4.0, symbol: "Am" },
      { start: 4.0, end: 6.0, symbol: "F" },
      { start: 6.0, end: 8.0, symbol: "G" },
    ],
    downbeats: down.map(Number),
  })
  assert.equal(result.stats.chordsDropped, 0, "空小节的和弦不该被丢掉")
  assert.equal(result.stats.chords, 4, "四个小节各挂一个和弦")
  for (const sym of ["C", "Am", "F", "G"]) {
    assert.ok(result.source.includes(`"${sym}"`), `谱面里应有和弦 ${sym}`)
  }
})

test("绕过 ABC：量化挤到同一子拍的音是顺延、不是丢弃", async () => {
  const { parseFromLab } = await import("../src/fromlab.ts")
  const dir = mkdtempSync(join(tmpdir(), "nudge-"))
  makeBeatLab(dir, 1, 4, 0.5)            // 1 小节 4 拍，拍长 0.5s → 子拍 0.125s
  writeFileSync(join(dir, "downbeat.lab"), "0.000\n")
  // 两个音被量化到同一个子拍，且后一个短到被前一个完全盖住（steps <= overlap）
  writeFileSync(join(dir, "melody_vocal.lab"), "0.000\t0.125\t60\n0.050\t0.175\t64\n")
  writeFileSync(join(dir, "key.lab"), "0.000\t100.000\tC:major\n")

  const warnings: string[] = []
  const score = parseFromLab(dir, warnings, "t")!
  const notes = score.voices[0].bars.flatMap((b) => b.events.filter((e) => e.kind === "note"))
  assert.equal(notes.length, 2, "两个音都要留在谱面上")
  assert.deepEqual(notes.map((e) => e.midi), [60, 64], "音高按原顺序保留")
  assert.ok(
    warnings.some((w) => w.includes("顺延")),
    "顺延要留痕（以前是静默丢弃）",
  )
})

// ---------------------------------------------------------------- meter.lab（外部逐小节拍号）

test("meter.lab：逐小节拍号能改写 beat.lab 写死的 4/4", async () => {
  const { parseFromLab } = await import("../src/fromlab.ts")
  const dir = mkdtempSync(join(tmpdir(), "meterlab-"))
  // 4 小节、每小节 4 拍（beat.lab 写死 4/4）
  makeBeatLab(dir, 4, 4, 0.5)
  writeFileSync(join(dir, "melody_vocal.lab"), "0.000\t0.500\t60\n2.000\t2.500\t62\n")
  writeFileSync(join(dir, "key.lab"), "0.000\t100.000\tC:major\n")
  // 外部标注：小节起点跟 beat.lab 对齐（0/2/4/6s），第 3 小节是 3/4、第 4 小节是 2/4
  writeFileSync(join(dir, "meter.lab"), [
    "0.000\t4\t4",
    "2.000\t4\t4",
    "4.000\t3\t4",
    "6.000\t2\t4",
  ].join("\n") + "\n")

  const warnings: string[] = []
  const score = parseFromLab(dir, warnings, "t")!
  const meters = score.voices[0].bars.map((b) => b.meter?.join("/"))
  assert.deepEqual(meters, ["4/4", "4/4", "3/4", "2/4"], "按 meter.lab 改写拍号")
  assert.ok(warnings.some((w) => w.includes("meter.lab")), "改写要留痕")

  // 拍号改了，小节长度也要跟着改（3/4 = 3 拍、2/4 = 2 拍）
  const lengths = score.voices[0].bars.map((b) => (b.meter![0] * 4) / b.meter![1])
  assert.deepEqual(lengths, [4, 4, 3, 2])
})

test("meter.lab：不存在时不影响原有的 4/4 推断", async () => {
  const { parseFromLab } = await import("../src/fromlab.ts")
  const dir = mkdtempSync(join(tmpdir(), "notmeter-"))
  makeBeatLab(dir, 3, 4, 0.5)
  writeFileSync(join(dir, "melody_vocal.lab"), "0.000\t0.500\t60\n")
  writeFileSync(join(dir, "key.lab"), "0.000\t100.000\tC:major\n")
  const warnings: string[] = []
  const score = parseFromLab(dir, warnings, "t")!
  assert.deepEqual(score.voices[0].bars.map((b) => b.meter?.join("/")), ["4/4", "4/4", "4/4"])
  assert.ok(!warnings.some((w) => w.includes("meter.lab")))
})

test("3/8 曲：beat.lab 的八分拍速必须换算成四分 BPM（否则快一倍）", async () => {
  const { parseFromLab } = await import("../src/fromlab.ts")
  const { generateSource } = await import("../src/jpfun-source.ts")
  const dir = mkdtempSync(join(tmpdir(), "meter38-"))
  // 8 小节 3/8：每拍 0.5s（八分 120/分），beat.lab 第 4 列写分母 8
  const rows: string[] = []
  const down: string[] = []
  let t = 0
  for (let bar = 0; bar < 8; bar += 1) {
    down.push(t.toFixed(3))
    for (let b = 1; b <= 3; b += 1) {
      rows.push(`${t.toFixed(3)}\t${b}\t3\t8`)
      t += 0.5
    }
  }
  writeFileSync(join(dir, "beat.lab"), rows.join("\n") + "\n")
  writeFileSync(join(dir, "downbeat.lab"), down.join("\n") + "\n")
  writeFileSync(join(dir, "melody_vocal.lab"), "0.000\t0.500\t67\n")
  writeFileSync(join(dir, "key.lab"), "0.000\t100.000\tG:minor\n")

  const score = parseFromLab(dir, [], "t")!
  assert.deepEqual(score.meter, [3, 8], "拍号应为 3/8")
  // 八分 120/分 → 四分 60/分（jpFun 的 H.tempo 语义）
  assert.equal(score.bpm, 60, `bpm 应换算为四分单位，实际 ${score.bpm}`)

  const result = generateSource(score, { octaveShift: 0, notation: "fixed", sections: false, collapseRests: false })
  assert.match(result.source, /H\.tempo: 60/, "谱头速度应写 60（四分单位）")
  assert.match(result.source, /@meter\(3,8\).*（调性 Gm）/, "谱头应显示 3/8 拍号及调性")
})

test("和弦重拼：等音都不在调号内时按调性方向破平手（Gm 里 G#maj7→Abmaj7）", async () => {
  const { parseFromLab } = await import("../src/fromlab.ts")
  const { generateSource } = await import("../src/jpfun-source.ts")
  const dir = mkdtempSync(join(tmpdir(), "respellgm-"))
  makeBeatLab(dir, 4, 4, 0.5)
  const down = [0, 2, 4, 6].map((s) => s.toFixed(3))
  writeFileSync(join(dir, "downbeat.lab"), down.join("\n") + "\n")
  writeFileSync(join(dir, "melody_vocal.lab"), "0.000\t0.500\t67\n")
  // Gm：调号只有 Bb/Eb——Ab 与 G# 都不在调号内，旧逻辑平手时按字母序误保 G#
  writeFileSync(join(dir, "key.lab"), "0.000\t100.000\tG:minor\n")

  const score = parseFromLab(dir, [], "t")!
  const result = generateSource(score, {
    octaveShift: 0, notation: "fixed", sections: false, collapseRests: false,
    chordTimeline: [
      { start: 0.0, end: 2.0, symbol: "G#maj7" },
      { start: 2.0, end: 4.0, symbol: "D#maj7/A#" },
      { start: 4.0, end: 8.0, symbol: "Gm" },
    ],
    downbeats: down.map(Number),
  })
  assert.ok(result.source.includes('"Abmaj7"'), "G#maj7 在降号调 Gm 里应重拼为 Abmaj7")
  assert.ok(result.source.includes('"Ebmaj7/Bb"'), "D#maj7/A# 应重拼为 Ebmaj7/Bb")
  assert.ok(!result.source.includes("G#maj7"), "不应残留 G#maj7")
})

test("谱头：超长标题与文件名截断，不溢出叠印", async () => {
  const { parseFromLab } = await import("../src/fromlab.ts")
  const { generateSource } = await import("../src/jpfun-source.ts")
  const dir = mkdtempSync(join(tmpdir(), "longtitle-"))
  makeBeatLab(dir, 2, 4, 0.5)
  writeFileSync(join(dir, "melody_vocal.lab"), "0.000\t0.500\t60\n")
  writeFileSync(join(dir, "key.lab"), "0.000\t100.000\tC:major\n")

  const score = parseFromLab(dir, [], "t")!
  const long = "【超长标题测试】这是一首名字特别特别特别长的歌，长到谱头一行根本放不下（Av12345678,P9）"
  const result = generateSource(score, {
    octaveShift: 0, notation: "fixed", sections: false, collapseRests: false,
    title: long,
    // 音频文件名不再进副标题（用户反馈），改用超长专辑名验证分行/截断
    meta: { audio: `${long}.mp3`, album: long },
  })
  const titleLine = result.source.split("\n").find((l) => l.startsWith("H.title:"))!
  assert.ok(titleLine.length <= 32 + "H.title: ".length + 1, `标题行应截断，实际 ${titleLine.length} 字`)
  assert.ok(titleLine.endsWith("…"))
  assert.ok(!result.source.includes("音频："), "副标题不再写音频文件名")
  // 副标题分行写：任何一行都不许装下整条超长专辑名，行数 ≤ 3
  const subLines = result.source.split("\n").filter((l) => l.startsWith("H.subtitle:"))
  assert.ok(subLines.length >= 2 && subLines.length <= 3, `副标题应分行（实际 ${subLines.length} 行）`)
  for (const l of subLines) assert.ok(!l.includes(long), "单行不许装下超长文件名")
  assert.ok(subLines.every((l) => l.length <= 38 + "H.subtitle: ".length), "每行不许超长")
})



test("转调：首调 @key 静默 + 1=X 上标，固定调不换 1= 但按段拼写", () => {
  // lab 路径形状（fillVoice 产出的逐小节/逐音调性）：C 大调一小节后转 G 大调。
  // G 段的 #F 在调号内：首调应记 7（不再满谱升号），固定调记 #4。
  // （ABC 路径不走这条：respellToKey 会把事件归一到主调，段信息保留在 bar.key 上）
  const qn = frac(1, 1)
  const kC = parseKey("C", [])
  const kG = parseKey("G", [])
  const note = (letter: string, accidental: number, octave: number, midi: number, key: typeof kC) => ({
    kind: "note" as const, midi, letter, accidental, explicitAcc: false, octave, dur: qn, chords: [], key,
  })
  const score = {
    title: "转调测试", meter: [4, 4] as [number, number], unitLen: frac(1, 16), bpm: 120,
    key: kC, warnings: [] as string[],
    voices: [{
      name: "A", noteCount: 8,
      bars: [
        { index: 0, barType: 0, meter: [4, 4] as [number, number], key: kC, events: [
          note("C", 0, 4, 60, kC), note("D", 0, 4, 62, kC), note("E", 0, 4, 64, kC), note("F", 0, 4, 65, kC),
        ] },
        { index: 1, barType: 0, meter: [4, 4] as [number, number], key: kG, events: [
          note("G", 0, 4, 67, kG), note("A", 0, 4, 69, kG), note("B", 0, 4, 71, kG),
          note("F", 1, 5, 78, kG),
        ] },
      ],
    }],
  }
  const barsOf = (src: string) => src.split("\n").filter((l) => l.trim().endsWith("|"))

  const movable = generateSource(score as never, { notation: "movable", octaveShift: 0 })
  const mBars = barsOf(movable.source)
  assert.match(mBars[0], /1 2 3 4 \|/, "转调前按 1=C 记谱")
  assert.match(movable.source, /@key\(G4, size=0px\)\n/, "转调处写 @key 换 1= 基准（独立成行、size=0 不渲染，播放依赖它）")
  assert.match(mBars[1], /@up\(\{1\}, @mod\("1=G"\)\)/, "转调小节挂可见 1=G 上标（0.66em，常规简谱写法）")
  assert.match(mBars[1], /\) 2 3 7 \|/, "G 段的 G A B #F5 → 1 2 3 7（不再满谱升号）")

  const fixed = generateSource(score as never, { notation: "fixed", octaveShift: 0 })
  const fBars = barsOf(fixed.source)
  assert.doesNotMatch(fixed.source, /^@key\(/m, "固定调 1=C 不变，中途不写 @key")
  assert.match(fBars[1], /@up\(\{5\}, @mod\("转G调"\)\)/, "固定调转调处挂「转G调」提示上标")
  assert.match(fBars[1], /\) 6 7 #4' \|/, "固定调按段内调号拼写：G4 A4 B4 F#5 → 5 6 7 #4'")
})

test("转调：关系大小调的等音写法（C# 大调 ↔ Bbm 小调）不挂转调记号", () => {
  // 大鱼实测：key.lab 先 C#:major 后 A#:minor，后段归一成 Bbm（关系调），
  // 两者 1= 都是 C#/Db。旧代码按字符串比较 C# ≠ Db，在同一调性上凭空挂「转Db调」。
  const qn = frac(1, 1)
  const keyWarnings: string[] = []
  const kCsharp = parseKey("C#", keyWarnings)
  const kBbm = parseKey("A#m", keyWarnings)
  const note = (letter: string, accidental: number, octave: number, midi: number, key: typeof kCsharp) => ({
    kind: "note" as const, midi, letter, accidental, explicitAcc: false, octave, dur: qn, chords: [], key,
  })
  const score = {
    title: "关系调测试", meter: [4, 4] as [number, number], unitLen: frac(1, 16), bpm: 120,
    key: kCsharp, warnings: keyWarnings,
    voices: [{
      name: "A", noteCount: 8,
      bars: [
        { index: 0, barType: 0, meter: [4, 4] as [number, number], key: kCsharp, events: [
          note("C", 0, 4, 61, kCsharp), note("E", 0, 4, 65, kCsharp),
          note("G", 0, 4, 68, kCsharp), note("C", 0, 5, 73, kCsharp),
        ] },
        { index: 1, barType: 0, meter: [4, 4] as [number, number], key: kBbm, events: [
          note("B", 0, 4, 70, kBbm), note("D", 0, 4, 61, kBbm),
          note("F", 0, 4, 65, kBbm), note("B", 0, 4, 70, kBbm),
        ] },
      ],
    }],
  }
  const fixed = generateSource(score as never, { notation: "fixed", octaveShift: 0 })
  assert.doesNotMatch(fixed.source, /@mod\(/, "固定调：同一调性不该挂转调记号")
  assert.ok(!fixed.warnings.some((w) => w.includes("转调")), `固定调：不该报转调警告，实际：${JSON.stringify(fixed.warnings)}`)

  const movable = generateSource(score as never, { notation: "movable", octaveShift: 0 })
  assert.doesNotMatch(movable.source, /@key\(/, "首调：同一个 1= 基准，不需要 @key")
  assert.doesNotMatch(movable.source, /@mod\(/, "首调：同一调性不该挂转调记号")
  assert.ok(!movable.warnings.some((w) => w.includes("转调")), `首调：不该报转调警告，实际：${JSON.stringify(movable.warnings)}`)
})

test("分行：缺省密度自适应（方案 D）——密行 2 小节、疏行保持 4，显式 --bars-per-line 固定", () => {
  // dur 的单位是四分音符：16 分 = 1/4 QN、全音符 = 4 QN
  const qn = frac(4, 1), s16 = frac(1, 4)
  const kC = parseKey("C", [])
  // 4 个密小节（整小节 16 分）+ 4 个疏小节（全音符）
  const dense = Array.from({ length: 16 }, (_, i) => ({
    kind: "note" as const, midi: 60 + (i % 7), letter: "CDEFGAB"[i % 7], accidental: 0,
    explicitAcc: false, octave: 4, dur: s16, chords: [], key: kC,
  }))
  const sparse = [{ kind: "note" as const, midi: 60, letter: "C", accidental: 0,
    explicitAcc: false, octave: 4, dur: qn, chords: [], key: kC }]
  const bar = (events: object[], i: number) => ({ index: i, barType: 0, meter: [4, 4] as [number, number], key: kC, events })
  const score = {
    title: "自适应分行", meter: [4, 4] as [number, number], unitLen: frac(1, 16), bpm: 90,
    key: kC, warnings: [] as string[],
    voices: [{ name: "A", noteCount: 68, bars: [
      bar(dense, 0), bar(dense.map(n => ({ ...n })), 1), bar(dense.map(n => ({ ...n })), 2), bar(dense.map(n => ({ ...n })), 3),
      bar(sparse, 4), bar(sparse.map(n => ({ ...n })), 5), bar(sparse.map(n => ({ ...n })), 6), bar(sparse.map(n => ({ ...n })), 7),
    ] }],
  }
  const linesOf = (src: string) => {
    const groups: string[][] = []; let cur: string[] = []
    for (const l of src.split("\n")) {
      if (l.trim().endsWith("|")) cur.push(l)
      else if (cur.length) { groups.push(cur); cur = [] }
    }
    if (cur.length) groups.push(cur)
    return groups.map(g => g.length)
  }
  // 密小节 noteOnly ≈ 16×"n//" ≈ 63；两小节 126 > 预算 115，但最少 2 小节 → [2,2,4]
  const adaptive = generateSource(score as never, { chords: false, octaveShift: 0 })
  assert.deepEqual(linesOf(adaptive.source), [2, 2, 4], "密行 2 小节、疏行保持 4")
  // 显式 barsPerLine=4 → 回到固定 4/行
  const fixed = generateSource(score as never, { chords: false, octaveShift: 0, barsPerLine: 4 })
  assert.deepEqual(linesOf(fixed.source), [4, 4], "显式 --bars-per-line 固定分行")
})

test("分行：稀疏小节排不满半版心时整首换网格（短行兜底）", async () => {
  const kC = parseKey("C", [])
  // 2/4 每小节一个二分音符：谱面只有 2 列（≈57px），4 小节 ≈ 240px，够不到版心一半（365px）。
  // jpFun 的 @page 默认 fillRatio=0.5，这种行不会被拉伸，右侧空一片（《天気雨》就是这毛病）。
  const half = {
    kind: "note" as const, midi: 60, letter: "C", accidental: 0,
    explicitAcc: false, octave: 4, dur: frac(2, 1), chords: [], key: kC,
  }
  const bar = (i: number) => ({ index: i, barType: 0, meter: [2, 4] as [number, number], key: kC, events: [{ ...half }] })
  const score = {
    title: "短行兜底", meter: [2, 4] as [number, number], unitLen: frac(1, 8), bpm: 100,
    key: kC, warnings: [] as string[],
    voices: [{ name: "A", noteCount: 20, bars: Array.from({ length: 20 }, (_, i) => bar(i)) }],
  }
  const groupsOf = (src: string) => {
    const groups: string[][] = []; let cur: string[] = []
    for (const l of src.split("\n")) {
      if (l.trim().endsWith("|")) cur.push(l)
      else if (cur.length) { groups.push(cur); cur = [] }
    }
    if (cur.length) groups.push(cur)
    return groups
  }
  const widthsOf = async (src: string) => {
    const { compileJpFun } = await import("../src/render.ts")
    const compiled = compileJpFun(src)
    const boxes = new Map<number, { x0: number; x1: number; bars: number }>()
    for (const obj of layoutNodes(compiled) as Array<{
      layoutLine?: number; box?: { x: number; w: number }; ast?: { constructor?: { name?: string } }
    }>) {
      if (obj.layoutLine === undefined || !obj.box) continue
      const cur = boxes.get(obj.layoutLine) ?? { x0: Infinity, x1: -Infinity, bars: 0 }
      cur.x0 = Math.min(cur.x0, obj.box.x)
      cur.x1 = Math.max(cur.x1, obj.box.x + obj.box.w)
      if (obj.ast?.constructor?.name === "BarNode") cur.bars += 1
      boxes.set(obj.layoutLine, cur)
    }
    return [...boxes.keys()].sort((a, b) => a - b)
      .filter((k) => (boxes.get(k)?.bars ?? 0) > 0)
      .map((k) => boxes.get(k)!.x1 - boxes.get(k)!.x0)
  }
  const generated = generateSource(score as never, { chords: false, octaveShift: 0 })
  const groups = groupsOf(generated.source)
  const widths = await widthsOf(generated.source)
  // 换网格后每行小节数必须多于缺省的 4（5/6/7 里够宽的那一档），且除收尾行外都不再是窄行
  assert.ok(groups[0].length > 4, `稀疏行应换更宽的网格（实际每行 ${groups[0].length} 小节）`)
  assert.ok(widths.slice(0, -1).every((w) => w >= 365), `除收尾行外不该有窄行：${widths.map(Math.round).join(",")}`)
  // 收尾行剩下的不足一行，允许窄
  assert.ok(widths.at(-1)! < 365 || groups.at(-1)!.length === groups[0].length)
})

test("唱词估宽模型：拉丁逐字符、宽字符整宽、空槽与延长线托到列距下限", async () => {
  const { lyricSlotWidthPx, lyricColumnNeedPx, lyricRowFits, LYRIC_SLOT_MIN_PX, LYRIC_PX_PER_LATIN,
    LYRIC_PX_PER_WIDE, LYRIC_GAP_PX, LYRIC_CONTENT_PX } = await import("../src/lyrics.ts")
  // 空槽和 `-` 延长线只占列距下限：它们没字，宽度由相邻列的天然间距决定
  assert.equal(lyricSlotWidthPx(""), LYRIC_SLOT_MIN_PX)
  assert.equal(lyricSlotWidthPx("-"), LYRIC_SLOT_MIN_PX, "延长线按列距下限，别按字宽算")
  assert.equal(lyricSlotWidthPx("---"), LYRIC_SLOT_MIN_PX)
  assert.equal(lyricSlotWidthPx("you@"), lyricSlotWidthPx("you"), "词尾的 @（延音标记）不占字宽")
  // 拉丁 11.5px/字符：新引擎谱面上逐个词量真实墨宽只有 5.9~9.9px/字符（中位 7.4，`please` 46.84px、
  // `wouldn't` 58.18px）。留到 11.5 是拿同 7 首在新引擎上投票的：按墨宽 7.8 要剩 47 对唱词重叠
  // （最坏 13.16px），10.1 剩 12 对（6.7px），11.5 剩 6 对（2.83px）且音符 0 对，再宽到 13.0/15.0
  // 只少 0~1 对却多切 7/14 行。
  assert.ok(Math.abs(lyricSlotWidthPx("please") - 6 * LYRIC_PX_PER_LATIN) < 1e-9)
  assert.ok(lyricSlotWidthPx("wouldn't") > 58.18, "模型要对实际最宽的词留余量")
  // 汉字 15.84px = 唱词字号（18 × 0.88）的整宽，落在音符的天然间距里
  assert.equal(lyricSlotWidthPx("你好吗"), 3 * LYRIC_PX_PER_WIDE)

  // 列距需求看最挤的一对相邻词：长词挨着短词时只摊一半
  assert.equal(lyricColumnNeedPx(["wouldn't", "I"]), (lyricSlotWidthPx("wouldn't") + lyricSlotWidthPx("I")) / 2 + LYRIC_GAP_PX)
  // 两个都是全角字的一对不抬高需求：一个字宽就是音符列本来留着的宽，压不动也叠不上
  assert.equal(lyricColumnNeedPx(["你", "好"]), LYRIC_GAP_PX, "整行全角字不该被这条判据收紧")
  assert.ok(lyricRowFits([]), "没有唱词的声部不抬高要求")
  assert.equal(LYRIC_CONTENT_PX, 730, "版心＝页面 794 减左右各 32")
  // 汉字行再密也不断行：《世末歌者》最密一行 40 槽（列距 18.3px）实测开词前后都 0 重叠，
  // 早先没有这条免断行时它被白多切了 6 行
  assert.ok(lyricRowFits(Array.from({ length: 60 }, () => "你")), "汉字排到 60 槽仍算装得下")
  // 可汉字里夹一个拉丁词就不算了：那一对要摊到 (15.84+69)/2 + 4 = 46.4px，40 槽的行只有 18.3px 列距
  assert.ok(!lyricRowFits([...Array.from({ length: 39 }, () => "你"), "please"]),
    "密集汉字行里的拉丁词照样要断行")
  // 拉丁一个词 69px 加字距 = 需求 73px：12 槽摊到的列距只有 60.8px，挤不动，必须少装
  assert.ok(!lyricRowFits(Array.from({ length: 12 }, () => "please")))
  assert.ok(lyricRowFits(Array.from({ length: 10 }, () => "please")))
})

test("分行按唱词宽收紧：拉丁词曲多断行、整节超预算时一节一行，汉字曲不变", () => {
  const perSystem = (src: string) =>
    src.slice(src.indexOf("N: {") + 4, src.indexOf("\nL: ")).split("@br()")
      .map((p) => (p.match(/\|/g) ?? []).length)
  const lyricize = (bars: number, notesPerBar: number, slots: string[]) => {
    const bar = Array.from({ length: notesPerBar }, (_, i) => "C D E F G A B c d e f g a b c' d'".split(" ")[i]).join(" ")
    const abc = `M:4/4\nL:1/${notesPerBar === 4 ? 4 : 16}\nK:C\nV: Vocal\n` +
      Array.from({ length: bars }, () => `${bar}|`).join("") + "\n"
    return generateSource(withSeconds(parseAbc(abc), 2) as never, {
      notation: "fixed", octaveShift: 0, chordTimeline: [],
      lyrics: [{ start: 0, text: slots.join(" "), slots }],
    } as never).source
  }
  // 8 小节 × 4 音：骨架每节 7 行重，本来 4 节一行
  const latin4 = Array.from({ length: 32 }, (_, i) => `please${i % 3}`)
  const han4 = Array.from({ length: 32 }, () => "你")
  // 拉丁一槽 69px ⇒ 列距需求 73px，2 节 8 槽摊到 91px 装得下、3 节 12 槽只有 60.8px 挤不动 ⇒ 2 节一行
  assert.deepEqual(perSystem(lyricize(8, 4, latin4)), [2, 2, 2, 2],
    "唱词比音符宽时按唱词宽多断行（jpFun 装不下会整行等比压缩，音符跟着词一起叠）")
  // 汉字整对豁免：一对全角字的需求只有字距 4px，多密都算装得下，分行仍由 barsPerLine=4 封顶，和改动前一致
  assert.deepEqual(perSystem(lyricize(8, 4, han4)), [4, 4], "中文曲的分行不该被唱词抬高")

  // 整节十六分音符 + 拉丁词：16 槽摊到的列距只有 45.6px，一个词就要 73px，硬凑两节压得更狠
  const latin16 = Array.from({ length: 64 }, (_, i) => `please${i % 3}`)
  assert.deepEqual(perSystem(lyricize(4, 16, latin16)), [1, 1, 1, 1], "一节就超预算时不硬凑两节")
  // 同样密度的汉字谱行重由骨架决定（每节 64），改动前后都是 2 节一行
  assert.deepEqual(perSystem(lyricize(4, 16, Array.from({ length: 64 }, () => "你"))), [2, 2])
})

test("分行：连续整小节休止按贴墙线装行——不孤立窄休止行、不吞成一行、不超版心", () => {
  // jpFun 的 @page 默认 fillRatio=0.5（页头没写也是这个值）：行自然宽够到版心一半（730/2=365px）
  // 才拉伸贴墙。休止节固有宽实测拟合 66.5·√(小节拍数)−19.7 ⇒ 4/4 每节 113px（下限 4 节、上限 6 节）、
  // 3/4 每节 95px（下限 4、上限 7）。和弦逐节换名，故意不走 @rest(n) 折叠，让休止段真去占行。
  const skeleton = (line: string): string => line
    .replace(/@(?:up|down)\(\{([^}]*)\}(?:, @(?:chord|text)\([^)]*\))*\)/g, "$1")
    .replace(/@[a-zA-Z]+\([^)]*\)/g, "")
    .replace(/[|{}]/g, "").trim()
  const wholeRestBar = (line: string): boolean => {
    const s = skeleton(line)
    return isRestOnly(s) && /^0[ .\-]*$/.test(s)
  }
  const rowsOf = (src: string) => {
    const groups: string[][] = []; let cur: string[] = []
    for (const l of src.split("\n")) {
      if (l.trim().endsWith("|")) cur.push(l)
      else if (cur.length) { groups.push(cur); cur = [] }
    }
    if (cur.length) groups.push(cur)
    return groups.map((g) => ({
      bars: g.length,
      rests: g.filter(wholeRestBar).length,
      restOnly: g.every(wholeRestBar),
    }))
  }
  const SYMS = ["C", "Dm", "Em", "F", "G7", "Am", "Bm", "C#dim", "E7", "A7", "D7", "G", "Cm", "Fsus4", "Bb", "Em7"]
  const build = (meter: string, bars: number, rests: number, bpm = 90) => {
    const [num] = meter.split("/").map(Number)
    const notes = "C D E F".split(" ").slice(0, num).join(" ")
    const abc = `M:${meter}\nL:1/4\nQ:1/4=${bpm}\nK:C\nV: Vocal\n${notes}|${notes}|${`z${num}|`.repeat(rests)}${notes}|\n`
    const score = parseAbc(abc)
    const barSec = (num * 4 / Number(meter.split("/")[1])) * (60 / bpm)
    const timeline = Array.from({ length: rests + 3 }, (_, i) => ({ start: i * barSec, symbol: SYMS[i % SYMS.length] }))
    const result = generateSource(score, { chords: true, octaveShift: 0, chordTimeline: timeline })
    assert.equal(score.voices[0].bars.length, bars, "建出来的小节数要对得上")
    assert.doesNotMatch(result.warnings.join(" "), /@rest/, "这段休止不该被折成 @rest(n)，否则测不到分行")
    return rowsOf(result.source)
  }
  // 2 节音符 + 13 节整小节休止 + 1 节音符 = 16 节
  const four = build("4/4", 16, 13)
  assert.equal(four.reduce((s, r) => s + r.bars, 0), 16, "小节一节都不能丢")
  assert.deepEqual(four.map((r) => r.bars), [5, 5, 5, 1], "段前音符并进首行，15 节槽位均分三行，尾行收单个音符")
  assert.ok(four.every((r) => Number.isInteger(r.bars) && r.bars >= 1), "每行小节数必须是有限正整数（NaN 会让整段挤成一行）")
  assert.ok(four.every((r) => r.bars <= 6), "4/4 一行最多 6 节，否则超版心")
  assert.ok(four.filter((r) => r.restOnly).every((r) => r.bars >= 4), "纯休止行不足 4 节就填不满 365px 贴墙线")

  const three = build("3/4", 16, 13)
  assert.ok(three.every((r) => r.bars <= 7), "3/4 一行最多 7 节")
  assert.ok(three.filter((r) => r.restOnly).every((r) => r.bars >= 4), "3/4 纯休止行同样要够到贴墙线")

  // 段长够不上下限（3 节 < 4）：不该单独立一行休止行，要并回邻行靠音符撑宽
  const short = build("4/4", 6, 3)
  assert.ok(short.every((r) => !r.restOnly), `3 节的短休止段不该孤立成纯休止行（实际 ${JSON.stringify(short)}）`)
})


test("脚本生成：段落标签挂在小节第一个音，不挂在行首休止上", () => {
  const score = parseAbc("M:4/4\nL:1/4\nK:C\nV: Vocal\nC D E F|\nz C D E|\n")
  score.sectionsByBar = [{ bar: 1, label: "chorus" }]
  const result = generateSource(score, { chords: false, sectionsBlank: false })
  assert.match(result.source, /@up\(\{1\}, @sec\("副歌"\)\)/, "标签应挂在第 2 小节的第一个音 C 上")
  assert.doesNotMatch(result.source, /@up\(\{0\}, @sec\("副歌"/, "不能挂在小节开头的休止上")
})

test("脚本生成：段标锚点落进和弦宿主音 → 并到同一行 @up（不再分行挂）", () => {
  const kC = parseKey("C", [])
  const one = frac(1, 1)
  const note = (letter: string, midi: number) => ({
    kind: "note" as const, midi, letter, accidental: 0,
    explicitAcc: false, octave: 4, dur: one, chords: [], key: kC,
  })
  // 4/4、60 BPM：每小节 4 秒、每个四分音符 1 秒；第 2 小节的音依次在 4/5/6/7 秒
  const bar = (index: number, start: number, letters: string[]) => ({
    index, barType: 0, meter: [4, 4] as [number, number], key: kC,
    startSec: start, endSec: start + 4, events: letters.map((l, i) => note(l, 67 + i)),
  })
  const score = {
    title: "段标吸附", meter: [4, 4] as [number, number], unitLen: frac(1, 4), bpm: 60,
    key: kC, warnings: [] as string[],
    voices: [{
      name: "Vocal", noteCount: 8,
      bars: [bar(0, 0, ["C", "D", "E", "F"]), bar(1, 4, ["G", "A", "B", "C"])],
    }],
  }
  const chordTimeline = [{ start: 0, symbol: "C" }, { start: 4, symbol: "G" }]

  // 锚点 4.4s 落在首音 G（4–5 秒）之内：结构标签的秒数差这 0.4 秒，
  // 段标仍属这个小节的首音，必须与和弦同一个 @up，否则两行小字上下堆、把行距顶开
  ;(score as any).sectionsByBar = [{ bar: 1, label: "chorus", t: 4.4 }]
  const snapped = generateSource(score as never, { chords: true, chordTimeline, sectionsBlank: false })
  assert.match(snapped.source, /@up\(\{5\}, @chord\("G"\), @sec\("副歌"\)\)/, `段标要并进和弦那一行：\n${snapped.source}`)
  assert.equal((snapped.source.match(/@sec\(/g) ?? []).length, 1, "段的标签只出现一次")

  // 锚点 6s 真落在第三拍：首音只到 5 秒，超出容差 → 照旧单独挂到那个音上
  ;(score as any).sectionsByBar = [{ bar: 1, label: "chorus", t: 6 }]
  const apart = generateSource(score as never, { chords: true, chordTimeline, sectionsBlank: false })
  assert.match(apart.source, /@up\(\{5\}, @chord\("G"\)\)/, "和弦仍在首音上")
  assert.match(apart.source, /@up\(\{7\}, @sec\("副歌"\)\)/, `小节中间的段标不吸附：\n${apart.source}`)

  // 中间夹着休止：首音之后先空一拍再起唱，谱面本来就拉开了空档，两行字不压 → 保持分行
  const rest = { kind: "rest" as const, midi: null, dur: one, chords: [], key: kC }
  const withRest = {
    ...score,
    voices: [{
      name: "Vocal", noteCount: 8,
      bars: [bar(0, 0, ["C", "D", "E", "F"]),
        { ...bar(1, 4, []), events: [note("G", 67), rest, note("A", 69), note("B", 71)] }],
    }],
  }
  ;(withRest as any).sectionsByBar = [{ bar: 1, label: "chorus", t: 4.4 }]
  const gapped = generateSource(withRest as never, { chords: true, chordTimeline, sectionsBlank: false })
  assert.match(gapped.source, /@up\(\{5\}, @chord\("G"\)\)/, "有休止时隔开挂，不并进和弦")
})

test("脚本生成：段落标签跟着本句第一个字，弱起上那句尾字不算段首", async () => {
  const { parseLrc } = await import("../src/lyrics.ts")
  const kC = parseKey("C", [])
  const one = frac(1, 1)
  const note = (letter: string, midi: number, octave: number) => ({
    kind: "note" as const, midi, letter, accidental: 0,
    explicitAcc: false, octave, dur: one, chords: [], key: kC,
  })
  // 每小节 4 个四分音符、secPerQN = 1s：第 2 小节的音依次在 4/5/6/7 秒
  const bar = (index: number, start: number, events: object[]) => ({
    index, barType: 0, meter: [4, 4] as [number, number], key: kC,
    startSec: start, endSec: start + 4, events,
  })
  const score = {
    title: "弱起段首", meter: [4, 4] as [number, number], unitLen: frac(1, 4), bpm: 60,
    key: kC, warnings: [] as string[],
    voices: [{
      name: "Vocal", noteCount: 8,
      bars: [
        bar(0, 0, [note("C", 60, 4), note("D", 62, 4), note("E", 64, 4), note("F", 65, 4)]),
        bar(1, 4, [note("G", 67, 4), note("A", 69, 4), note("B", 71, 4), note("C", 72, 5)]),
      ],
    }],
  }
  // 段边界回扩到弱起的 5s，可 5s 那个音唱的是上一句尾字「六」；
  // 本段第一句「七八」从 6s 起唱 → 标签要往后推到 6s 的音（B4 = 7）
  ;(score as any).sectionsByBar = [{ bar: 1, label: "chorus", t: 5 }]
  const lines = parseLrc("[00:00.00]一二三四五六\n[00:06.00]七八\n")
  const anchor = generateSource(score as never, {
    chords: false, sectionsBlank: false, lyrics: lines, lyricAnchorOnly: true,
  })
  assert.match(anchor.source, /@up\(\{7\}, @sec\("副歌"\)\)/, "标签挂在 6s 那个音（首字「七」）上")
  assert.doesNotMatch(anchor.source, /@up\(\{6\}, @sec\("副歌"/, "不能挂在 5s 的上一句尾字「六」上")
  assert.doesNotMatch(anchor.source, /^L:/m, "只当证据时谱面不写 `L:` 行")
  // 真配词时同一落点，且歌词照常发槽
  const withLyrics = generateSource(score as never, { chords: false, sectionsBlank: false, lyrics: lines })
  assert.match(withLyrics.source, /@up\(\{7\}, @sec\("副歌"/, "配词模式下标签位置与只当证据时一致")
  assert.match(withLyrics.source, /^L:/m, "配词模式要写 `L:` 行")
})

// ---- 补唱名（十二音唱名法，`--solfa`）----

const solfaTarget = (pitch: number, extra: Record<string, unknown> = {}) => ({
  t: 0, dur: 1, durSec: 1, isRest: false, pitch: String(pitch), ...extra,
})

test("补唱名：半音阶上行取升名、下行取降名", async () => {
  const { planSlots } = await import("../src/lyrics.ts")
  const ascend = Array.from({ length: 13 }, (_, i) => solfaTarget(60 + i, { t: i }))
  const up = planSlots(ascend, [], { solfa: true })
  assert.deepEqual(up.slots,
    ["do", "di", "re", "ri", "mi", "fa", "fi", "sol", "si", "la", "li", "ti", "do"],
    "C→c 上行：黑音用升名")
  assert.equal(up.solfaFilled, 13, "没有唱词时每个起音都领一个唱名")

  const descend = Array.from({ length: 13 }, (_, i) => solfaTarget(72 - i, { t: i }))
  const down = planSlots(descend, [], { solfa: true })
  assert.deepEqual(down.slots,
    ["do", "ti", "te", "la", "le", "sol", "se", "fa", "mi", "me", "re", "ra", "do"],
    "c→C 下行：黑音用降名")
})

test("补唱名：黑音拼法优先按谱面写法，同音重复沿用上一个拼法", async () => {
  const { planSlots } = await import("../src/lyrics.ts")
  // 同一个音（61＝C♯/D♭）：谱面写升号取升名、写降号取降名；本位音就是自然名
  assert.equal(planSlots([solfaTarget(61, { writtenAcc: 1 })], [], { solfa: true }).slots[0], "di")
  assert.equal(planSlots([solfaTarget(61, { writtenAcc: -1 })], [], { solfa: true }).slots[0], "ra")
  assert.equal(planSlots([solfaTarget(62, { writtenAcc: 0 })], [], { solfa: true }).slots[0], "re")
  // 写法优先于走向：Re→Do♯ 是往下走，但谱面写成升号就唱升名
  const sharpOnTheWayDown = [solfaTarget(62, { t: 0 }), solfaTarget(61, { t: 1, writtenAcc: 1 })]
  assert.deepEqual(planSlots(sharpOnTheWayDown, [], { solfa: true }).slots, ["re", "di"])
  // 同音重复：没有写法可比走向（差 0），沿用上一个，别在同一口气里换拼法
  const repeated = [solfaTarget(62, { t: 0 }), solfaTarget(61, { t: 1 }), solfaTarget(61, { t: 2 })]
  assert.deepEqual(planSlots(repeated, [], { solfa: true }).slots, ["re", "ra", "ra"])
})

test("补唱名：真唱词优先，只补空着的起音；同口气延音写 -，休止留空", async () => {
  const { planSlots } = await import("../src/lyrics.ts")
  const targets = [
    solfaTarget(60, { t: 0, isRest: true }),                        // 休止：占槽不发声
    solfaTarget(60, { t: 1 }),                                      // 没人唱的起音 → 唱名
    solfaTarget(62, { t: 2, isAttack: false }),                     // 它自己那口气的延音 → -
    solfaTarget(64, { t: 5 }),                                      // 唱「一」
    solfaTarget(65, { t: 6, isAttack: false }),                     // 「一」的延音，配词已写 -
  ]
  const lines = [{ start: 5.0, text: "一", slots: ["一"] }]
  const plain = planSlots(targets, lines)
  assert.deepEqual(plain.slots, ["", "", "", "一", "-"], "不补唱名时空着的就是空槽")
  assert.equal(plain.solfaFilled, 0, "不给 solfa 就一个唱名都不补（默认行为不变）")
  const p = planSlots(targets, lines, { solfa: true })
  assert.deepEqual(p.slots, ["", "do", "-", "一", "-"], "休止留空、真词与它的延音不动")
  assert.equal(p.solfaFilled, 1)
})

test("stripSolfa：撤掉的只有补进去的唱名和它们的延音，撤完等于从没补过", async () => {
  const { planSlots, stripSolfa } = await import("../src/lyrics.ts")
  const targets = [
    solfaTarget(60, { t: 0, isRest: true }),
    solfaTarget(60, { t: 1 }),
    solfaTarget(62, { t: 2, isAttack: false }),
    solfaTarget(64, { t: 5 }),
    solfaTarget(65, { t: 6, isAttack: false }),
  ]
  const lines = [{ start: 5.0, text: "一", slots: ["一"] }]
  const plain = planSlots(targets, lines).slots
  const filled = planSlots(targets, lines, { solfa: true }).slots
  assert.notDeepEqual(filled, plain, "先确认真的补过")
  const copy = filled.slice()
  assert.equal(stripSolfa(copy), 2, "唱名 + 它自己的延音，共撤两格")
  assert.deepEqual(copy, plain, "撤干净后要和不补唱词时逐格相同")
})

test("脚本生成：solfa 时没有唱词的谱整条 L: 按起音填，关掉则一个字都不写", async () => {
  const { slotsFromFragment } = await import("../src/lyrics.ts")
  const kC = parseKey("C", [])
  const one = frac(1, 1)
  const note = (letter: string, midi: number, octave: number) => ({
    kind: "note" as const, midi, letter, accidental: 0,
    explicitAcc: false, octave, dur: one, chords: [], key: kC,
  })
  const bar = (index: number, start: number, events: object[]) => ({
    index, barType: 0, meter: [4, 4] as [number, number], key: kC,
    startSec: start, endSec: start + 4, events,
  })
  const score = {
    title: "唱名", meter: [4, 4] as [number, number], unitLen: frac(1, 4), bpm: 60,
    key: kC, warnings: [] as string[],
    voices: [{
      name: "Vocal", noteCount: 8,
      bars: [
        bar(0, 0, [note("C", 60, 4), note("D", 62, 4), note("E", 64, 4), note("F", 65, 4)]),
        bar(1, 4, [note("G", 67, 4), note("A", 69, 4), note("B", 71, 4), note("C", 72, 5)]),
      ],
    }],
  }
  const off = generateSource(score as never, { chords: false, sectionsBlank: false })
  assert.doesNotMatch(off.source, /^L[:(]/m, "默认不补唱名：谱面上没有 L: 行")

  const on = generateSource(score as never, { chords: false, sectionsBlank: false, solfa: true })
  const line = (on.source.split("\n").find((l) => /^L[:(]/.test(l)) ?? "").replace(/^L[^:]*:/, "")
  assert.deepEqual(slotsFromFragment(line),
    ["do", "re", "mi", "fa", "sol", "la", "ti", "do"], "C 大调整条按起音填自然音唱名")
  assert.equal(on.stats.lyrics?.solfa, 8, "补了几个唱名要记进统计")
})

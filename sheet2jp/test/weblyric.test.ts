/**
 * 网页端歌词注入器测试。跑法：npm test（需要 node ≥ 22.18，直接 import jpfun）。
 *
 * 三条回归线都是 2026-10-28 实测踩过的坑：
 *   · 连音弧后半段（`1@t1` 那种）playback 不再发 note-on，按 note-on 反推会把唱词丢掉
 *   · 增时线（`3 -`）不占歌词槽，音符自己的 `T` 只有第一段，摊字要按完整时值加权
 *   · flat 脚本包成 `N: { }` 后空行不再断行，得换成显式 `@br()`，且只能补一次
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { compileScore } from "jpfun"
import { attachLyrics, fromAugmented, fromEdited, applyOctaveShift, parseDownbeatLab, parseStructureLab, stripLyricLines, stripRubyMarks } from "../src/weblyric.ts"
import { findVoiceBlocks, buildBarGrid } from "../src/webbars.ts"
import { pluginFunctions } from "../src/plugin.ts"
import { lyricBounds, planSlots, slotsFromFragment } from "../src/lyrics.ts"
import { layoutNodes } from "../src/jpfun-layout.ts"

const FLAT = `H.title: 测试
H.signature: 1=C 4/4
H.tempo: 120

1 1 1 1 |
2 2 2 2 |

3 - 0 3 |
1@t1 2 3 4 |
`

const LRC = `[00:00.00]一二三四五六七八
[00:04.00]九十东南西北中
`

/** 每小节 2 秒（120 BPM、4/4），最后一行是收口 */
const DOWNBEAT = [0, 2, 4, 6, 8]

/** 读 `L:` 行的槽序列：直接用生产的 `slotsFromFragment`（延音覆盖位 `@` 的折法跟它一致，别在测试里另写一套） */
const lyricSlots = (source: string): string[] =>
  slotsFromFragment(/^L: (.*)$/m.exec(source)?.[1] ?? "")

const slotBoxes = (source: string) =>
  layoutNodes(compileScore(source))
    .filter((o: any) => o.ports && "lyric" in o.ports && o.ast?.sourceSpan)
    .map((o: any) => ({ x: +o.box.x.toFixed(2), y: +o.box.y.toFixed(2) }))

test("flat 脚本配词：休止不给字、延音按完整时值、多出来的字留空槽", () => {
  const r = attachLyrics({ source: FLAT, lrc: LRC, downbeat: DOWNBEAT })
  assert.equal(r.ok, true, r.reason)
  assert.equal(r.report?.anchor, "downbeat")
  assert.equal(r.report?.slots, 15)
  // 第二句 7 个字只有 6 个起音：一个音只唱一个字，第 7 个「中」没有落点
  assert.deepEqual(lyricSlots(r.source), [
    "一", "二", "三", "四", "五", "六", "七", "八",
    "九", "", "十", "东", "南", "西", "北",
  ])
  assert.equal(r.report?.missing, 1)
  assert.equal(r.report?.packed, 0)
})

test("行号标记：每行第一处落字的槽，at 指回原文里那个音，编号与警告里的「第 N 行」一致", () => {
  const r = attachLyrics({ source: FLAT, lrc: LRC, downbeat: DOWNBEAT })
  assert.equal(r.ok, true, r.reason)
  const marks = r.report?.lineMarks ?? []
  assert.deepEqual(marks.map((m) => m.line), [1, 2])
  assert.deepEqual(marks.map((m) => m.t), [0, 4])
  assert.equal(marks[0].text, "一二三四五六七八")
  assert.equal(FLAT.slice(marks[0].at, marks[0].at + 1), "1") // 原文第一个音
  assert.equal(FLAT.slice(marks[1].at, marks[1].at + 1), "3") // 第二行窗口的第一个音（戳 4s 落在第三小节）
})

test("只包结构不配词时版面一个像素都不动；空行换成 @br() 而不是重复断行", () => {
  const r = attachLyrics({ source: FLAT, lrc: LRC, downbeat: DOWNBEAT })
  assert.equal(r.ok, true, r.reason)
  const wrapOnly = r.source.split("\n").filter((l) => !/^L: /.test(l)).join("\n")
  // 谱面里那个 `@tie` 之前是两段音符，包进声部块后小节线数量不变
  assert.deepEqual(slotBoxes(wrapOnly), slotBoxes(FLAT))
  assert.match(wrapOnly, /2 2 2 2 \| @br\(\)/)
  assert.doesNotMatch(wrapOnly, /^\s*@br\(\)/m) // 空行自己不该再补一个 @br()
})

test("注入是纯追加：每个音符的脚本区间都能靠插入表反查回原文的同一个 token", () => {
  const r = attachLyrics({ source: FLAT, lrc: LRC, downbeat: DOWNBEAT })
  assert.equal(r.ok, true, r.reason)
  let checked = 0
  for (const o of layoutNodes(compileScore(r.source))) {
    if (!o.ports || !("lyric" in o.ports) || !o.ast?.sourceSpan) continue
    // 延音槽不数：它已被词尾的 `@` 折回前一个音（老引擎根本不给延音发 lyric 端口）
    if (String(o.ast?.constructor?.name ?? "").startsWith("Dash")) continue
    const sp = o.ast.sourceSpan
    const aug = r.source.slice(sp.start, sp.end).replace(/\s+/g, "")
    const orig = FLAT.slice(fromAugmented(sp.start, r.insertions), fromAugmented(sp.end, r.insertions)).replace(/\s+/g, "")
    assert.equal(orig, aug)
    checked += 1
  }
  assert.equal(checked, 15)
})

test("已经有 L: 的脚本不重复配词；没有可配音符的脚本原样退回并说明原因", () => {
  const withLyric = `${FLAT}N: {\n1 1 1 1 |\n}\nL: {一} {二} {三} {四}\n`
  const a = attachLyrics({ source: withLyric, lrc: LRC, downbeat: DOWNBEAT })
  assert.equal(a.ok, false)
  assert.match(a.reason ?? "", /已经有 L:/)
  const empty = "H.title: 只有标题\n"
  const b = attachLyrics({ source: empty, lrc: LRC, downbeat: DOWNBEAT })
  assert.equal(b.ok, false)
  assert.equal(b.source, empty)
  assert.match(b.reason ?? "", /没有占歌词槽的音符/)
  const noStamp = attachLyrics({ source: FLAT, lrc: "没有时间戳的歌词\n", downbeat: DOWNBEAT })
  assert.equal(noStamp.ok, false)
  assert.match(noStamp.reason ?? "", /没有带时间戳的行/)
})

test("词行状态：跳过整行不唱、固定行用人工摊好的槽，面板清单两行都在", () => {
  const skip = attachLyrics({
    source: FLAT, lrc: LRC, downbeat: DOWNBEAT,
    lineModes: { "400|九十东南西北中": { mode: "skip" } },
  })
  assert.equal(skip.ok, true, skip.reason)
  assert.deepEqual(lyricSlots(skip.source).filter((s) => s !== ""), ["一", "二", "三", "四", "五", "六", "七", "-", "八"],
    "第二行整个摘掉、它的字一个都不唱；第一行成了最后一行，多出来的那个音按延音填，谱尾剩下的音留空槽")
  assert.deepEqual(skip.report?.rows.map((r) => [r.key, r.mode]),
    [["0|一二三四五六七八", "auto"], ["400|九十东南西北中", "skip"]],
    "跳过的行照样列进清单——不然没有地方把它改回来")
  assert.equal(skip.report?.rows[1].laid, undefined)
  assert.match(skip.report?.warnings.join("\n") ?? "", /跳过了 1 行/)

  // 自动摊出来是「九 (空) 十 东 南 西 北」＋一个落不下的「中」；人工摊成六个音各一字、把「中」并掉
  const fixed = attachLyrics({
    source: FLAT, lrc: LRC, downbeat: DOWNBEAT,
    lineModes: { "400|九十东南西北中": { mode: "fixed", slots: ["九", "十", "东", "南", "西", "北"] } },
  })
  assert.equal(fixed.ok, true, fixed.reason)
  assert.deepEqual(lyricSlots(fixed.source).slice(8), ["九", "", "十", "东", "南", "西", "北"],
    "六个字摊到六个音上，中间那个休止不领字、留空槽")
  assert.equal(fixed.report?.missing, 0, "字少了就没有缺音的了")
  assert.deepEqual(fixed.report?.rows[1].laid, ["九", "十", "东", "南", "西", "北"], "清单给的是实际摊到音上的槽")
  assert.equal(fixed.report?.rows[1].slots.length, 6, "固定行的 slots 显示存下来的那份，不是 `.lrc` 自动分的")
  assert.match(fixed.report?.warnings.join("\n") ?? "", /固定了 1 行/)
})

test("重新固化：先剥掉盘上的 L: 再配一遍，一行只留一条 L:", () => {
  const first = attachLyrics({ source: FLAT, lrc: LRC, downbeat: DOWNBEAT })
  assert.equal(first.ok, true, first.reason)
  assert.equal(attachLyrics({ source: first.source, lrc: LRC, downbeat: DOWNBEAT }).ok, false,
    "不带 replace 仍然不重复配词：预览时盘上的 L: 就是真相")

  const again = attachLyrics({ source: first.source, lrc: LRC, downbeat: DOWNBEAT, replace: true })
  assert.equal(again.ok, true, again.reason)
  assert.equal(again.source.split("\n").filter((l) => /^\s*L:/.test(l)).length, 1)
  assert.deepEqual(lyricSlots(again.source), lyricSlots(first.source), "同一份词重放一次，结果一个字不差")
})

test("注音包裹幂等：重新固化不会把同一个音再包一层 @down", () => {
  const jp = `[00:00.00]横(よこ)顔(がお)
[00:04.00]九
`
  const first = attachLyrics({ source: FLAT, lrc: jp, downbeat: DOWNBEAT })
  assert.equal(first.ok, true, first.reason)
  const n = (first.source.match(/@down\(\{/g) ?? []).length
  assert.ok(n > 0, "这份词该挂出注音小字")
  const again = attachLyrics({ source: first.source, lrc: jp, downbeat: DOWNBEAT, replace: true })
  assert.equal(again.ok, true, again.reason)
  const downs = (again.source.match(/@down\(\{/g) ?? []).length
  assert.equal(downs, n, "双层 @down 会把同一个汉字印两遍（两层都是 9.9px，上下错开 12.06px）")
  assert.match(again.report?.warnings.join("\n") ?? "", /没有重复包裹/)
})

/** 带时值后缀的谱：`NoteFunction.sourceSpan` 只到 `7,`／`5`，`/`、`//`、`.` 落在区间外面 */
const SUFFIXED = `H.title: 后缀
H.signature: 1=C 4/4
H.tempo: 120

N: {
1 2 3 4 |
5. 5. 5/ 5/ |
3, 4/ 5/ 6 7 |
@up({1'}, @chord("C")) - 0 2 |
}
`

/** 括号读音写在整段汉字之后（`extractFurigana` 往回吃掉紧邻的连续汉字，逐字写会互相覆盖） */
const SUFFIX_LRC = `[00:00.00]一二三四(あいうえ)
[00:02.00]五六七八(あいうえ)
[00:04.00]甲乙丙丁戊(あいうえお)
`

test("注音幂等：音带 / . 后缀时也不双包（旧守卫按 sourceSpan 右端点比对，整批漏判）", () => {
  const first = attachLyrics({ source: SUFFIXED, lrc: SUFFIX_LRC, downbeat: DOWNBEAT })
  assert.equal(first.ok, true, first.reason)
  assert.equal((first.source.match(/@down\(\{/g) ?? []).length, 13, "前三小节 13 颗音都该挂上注音")
  assert.match(first.source, /@down\(\{5\.\}, @ruby/, "附点要包进宿主，不能甩到括号外")
  assert.match(first.source, /@down\(\{4\/\}, @ruby/, "八分音符同理")
  assert.match(first.source, /@down\(\{3,\}, @ruby/, "低八度记号本来就在 sourceSpan 里，照旧包着")

  const again = attachLyrics({ source: first.source, lrc: SUFFIX_LRC, downbeat: DOWNBEAT, replace: true })
  assert.equal(again.ok, true, again.reason)
  assert.equal((again.source.match(/@down\(\{/g) ?? []).length, 13, "重固化一颗都不许多包")
  assert.equal(again.source.includes("@down({@down"), false, "不许出现双层")
  assert.equal(again.source, first.source, "同一份词重放一次，脚本逐字节相同")
  assert.match(again.report?.warnings.join("\n") ?? "", /13 个音已经有注音小字/)
})

test("剥注音：还原成音本身，后缀一个不丢，别的标注不动", () => {
  const first = attachLyrics({ source: SUFFIXED, lrc: SUFFIX_LRC, downbeat: DOWNBEAT })
  assert.equal(first.ok, true, first.reason)
  const stripped = stripRubyMarks(first.source)
  assert.equal(stripped.removed, 13)
  assert.equal(stripped.source.includes("@ruby("), false)
  assert.equal(stripped.source.includes("@down("), false)
  assert.ok(stripped.source.includes('@up({1\'}, @chord("C"))'), "和弦标注不在剥离范围内")
  for (const token of ["5. 5. 5/ 5/", "3, 4/ 5/ 6 7"]) {
    assert.ok(stripped.source.includes(token), `剥完 ${token} 还得原样在`)
  }
  assert.equal(stripRubyMarks(stripped.source).removed, 0, "再剥一次没有可剥的")

  // 剥完再配一遍，与第一次逐字节相同（「关掉注音」→「字→かな」→「固化」这条回路）
  const re = attachLyrics({ source: stripLyricLines(stripped.source), lrc: SUFFIX_LRC, downbeat: DOWNBEAT })
  assert.equal(re.ok, true, re.reason)
  assert.equal(re.source, first.source)
})

test("剥注音：双层、展开写法、宿主里嵌和弦（括号套括号）都剥得干净", () => {
  const cases: [string, string, number][] = [
    ['@down({@down({7,}, @ruby("続"))/}, @ruby("続"))', "7,/", 2],
    ['@down({5/}, @text("漢", size=0.55em))', "5/", 1],
    ['@down({@up({5/}, @chord("G#m7(9)"))}, @ruby("漢"))', '@up({5/}, @chord("G#m7(9)"))', 1],
    ['@down({5}, @sec("主歌"))', '@down({5}, @sec("主歌"))', 0],
    ['1 2 @down({3}, @ruby("三")) 4', "1 2 3 4", 1],
  ]
  for (const [input, want, removed] of cases) {
    const got = stripRubyMarks(input)
    assert.equal(got.source, want, input)
    assert.equal(got.removed, removed, input)
  }
})

test("剥注音：旧守卫写坏的双层谱，剥完回到生成器原来那颗音", () => {
  const broken = 'N: {\n@up({2.}, @chord("Gadd9")) @down({@down({7,}, @ruby("続"))/}, @ruby("続")) 1// 2//@t1 |\n}\n'
  const got = stripRubyMarks(broken)
  assert.equal(got.removed, 2)
  assert.equal(got.source, 'N: {\n@up({2.}, @chord("Gadd9")) 7,/ 1// 2//@t1 |\n}\n')
})

test("带声部块的产物只在块尾追加 L:，不重新包裹；块名认不出人声时报清楚", () => {
  const blocked = `H.title: 二声部
H.signature: 1=C 4/4
H.tempo: 120

N(人声旋律): {
1 1 1 1 |
2 2 2 2 |
}

N(器乐旋律): {
3 3 3 3 |
4 4 4 4 |
}
`
  const r = attachLyrics({ source: blocked, lrc: "[00:00.00]一二三四五六七八\n" })
  assert.equal(r.ok, true, r.reason)
  assert.equal(r.report?.voice, "人声旋律")
  assert.equal(r.report?.anchor, "tempo") // 没给 downbeat.lab 就按谱面速度映射
  assert.equal(r.report?.slots, 8)
  assert.deepEqual(r.report?.warnings, []) // 占槽自检只数目标声部，不误报 16
  assert.equal(findVoiceBlocks(blocked).length, 2)
  assert.doesNotMatch(r.source, /N\(人声旋律\): \{\nN:/, "已有声部块不该再套一层 N: {")
  assert.deepEqual(lyricSlots(r.source), ["一", "二", "三", "四", "五", "六", "七", "八"])

  const ambiguous = attachLyrics({ source: blocked.replace("人声旋律", "钢琴旋律"), lrc: LRC })
  assert.equal(ambiguous.ok, false)
  assert.match(ambiguous.reason ?? "", /认不出哪个是人声/)
})

test("音比字多时，行内第一个音必须领第一个字（休止后的音不能空着）", () => {
  // 《星愿》第 12 行的实测形态：一个休止 + 四个音唱「去发现」三个字。
  // 从前按时长中点取位置，第一个字落到第 2 个音上，行首那个音空槽、整行往后错一格。
  const targets = [
    { t: 42.25, dur: 1, durSec: 1, isRest: true },
    { t: 43.25, dur: 0.25, durSec: 0.25, isRest: false },
    { t: 43.5, dur: 0.5, durSec: 0.5, isRest: false },
    { t: 44, dur: 0.5, durSec: 0.5, isRest: false },
    { t: 44.5, dur: 0.5, durSec: 0.5, isRest: false },
  ]
  const lines = [{ start: 43.2, text: "去发现", slots: ["去", "发", "现"] }]
  const p = planSlots(targets, lines)
  assert.equal(p.slots[1], "去", "行内第一个音要领第一个字")
  assert.equal(p.slots.filter((s, i) => !targets[i].isRest && s === "").length, 0,
    "唱词的音不许有空槽，多出来的音写成延音")
  assert.equal(p.slots[0], "", "休止不给字（但照样占槽）")
  assert.equal(p.slots.filter((s) => s === "-").length, 1, "多出来的那个音是延音")
})

test("音比字多时，字优先落在换音高的音上：同音高碎音只领一次字", () => {
  // 转写把持续音拆成同音高的碎音（AMT 过分割）：五个 60 是一根音，后面才是换音高的音。
  // 从前按时值中点摊字，第 2 个字会落到 60 的第二个音上——谱面上看着就是「词右移一格、左边挂延音」。
  const targets = [
    ...Array.from({ length: 5 }, (_, i) => ({ t: 10 + i * 0.5, dur: 0.5, durSec: 0.5, isRest: false, pitch: "60" })),
    ...[62, 64, 65, 67].map((pitch, i) => ({ t: 12.5 + i * 0.5, dur: 0.5, durSec: 0.5, isRest: false, pitch: String(pitch) })),
  ]
  const lines = [{ start: 10, text: "一二三四", slots: ["一", "二", "三", "四"] }]
  const p = planSlots(targets, lines)
  assert.equal(p.slots[0], "一")
  assert.deepEqual(p.slots.slice(1, 5), ["-", "-", "-", "-"], "同音高的碎音是延音，不另领字")
  assert.deepEqual(p.slots.slice(5, 8), ["二", "三", "四"], "后面的字落在换音高的音上")
})

test("行首短尾巴被休止隔开时从休止后开口，不把上一句的收尾当成首字", () => {
  // 《一个像夏天》行8 实测形态：行 7 收在 56.62，56.90 是它多出来的一个音，57.18 休止，
  // 真正开口在 57.46。旧行为把 56.90 当成「原」，整行往后错一位。
  const targets = [
    { t: 0, dur: 0.5, durSec: 0.5, isRest: false, pitch: "60" },
    { t: 0.5, dur: 0.5, durSec: 0.5, isRest: false, pitch: "62" },
    { t: 1, dur: 0.5, durSec: 0.5, isRest: true },
    { t: 1.5, dur: 0.5, durSec: 0.5, isRest: false, pitch: "64" },
    { t: 2, dur: 0.5, durSec: 0.5, isRest: false, pitch: "65" },
    { t: 2.5, dur: 0.5, durSec: 0.5, isRest: false, pitch: "67" },
    { t: 3, dur: 0.5, durSec: 0.5, isRest: false, pitch: "69" },
  ]
  const p = planSlots(targets, [{ start: 0, text: "一二三四", slots: ["一", "二", "三", "四"] }])
  assert.deepEqual(p.slots, ["", "", "", "一", "二", "三", "四"])
})

test("首行 own-head：句首长音高潮后的短换气是同一句气口，不把句首让给换气后", () => {
  // 《渚 ~君と目指した高み、愿いが叶う场所~》首句实测（2026-12）：lrc 戳 22.22、首个人声音
  // 22.50，开头 22.5/22.96/23.42 短音后一个 3 拍长音（23.73–25.57，本句高潮，起于戳之后），
  // 长音后 25.57–25.88 仅 0.31s 换气，换气后是更密的同句延续，一行 10 字跨过这口气到 32.07。
  // 旧 pickWords 把短换气当跨休止分裂、换气后又装得下整行，DP 为躲 50 罚把换气前句首整段让掉，
  // 首字从戳 22.22 晚到 25.88（lineMarks 实测），看着像第一句唱词空着、整体晚一句。
  // 与《一个像夏天》短尾巴的区别：这里换气前是戳之后才起的本句长音高潮、且词没唱完要跨过去；
  // 短尾巴（无长音）与 carry 长音（起于戳前）仍走旧的休止后开口，见上面两条回归。
  const targets = [
    { t: 0.28, dur: 0.5, durSec: 0.46, isRest: false, pitch: "63" },
    { t: 0.74, dur: 0.5, durSec: 0.46, isRest: false, pitch: "63" },
    { t: 1.2, dur: 0.5, durSec: 0.31, isRest: false, pitch: "65" },
    { t: 1.51, dur: 3, durSec: 1.84, isRest: false, pitch: "63" },
    { t: 3.35, dur: 0.5, durSec: 0.31, isRest: true },
    { t: 3.66, dur: 0.5, durSec: 0.31, isRest: false, pitch: "65" },
    { t: 3.97, dur: 0.5, durSec: 0.31, isRest: false, pitch: "67" },
    { t: 4.28, dur: 0.5, durSec: 0.31, isRest: false, pitch: "68" },
    { t: 4.59, dur: 0.5, durSec: 0.31, isRest: false, pitch: "67" },
    { t: 4.9, dur: 0.5, durSec: 0.31, isRest: false, pitch: "65" },
    { t: 5.21, dur: 0.5, durSec: 0.31, isRest: false, pitch: "63" },
    { t: 5.52, dur: 0.5, durSec: 0.31, isRest: false, pitch: "62" },
    { t: 5.83, dur: 0.5, durSec: 0.31, isRest: false, pitch: "63" },
    { t: 6.14, dur: 0.5, durSec: 0.31, isRest: false, pitch: "65" },
    { t: 6.45, dur: 0.5, durSec: 0.31, isRest: false, pitch: "67" },
  ]
  const slots = [..."见上げた桜并木坂の下"]
  const lines = [{ start: 0, text: "见上げた桜并木 坂の下", slots }]
  const p = planSlots(targets, lines)
  assert.equal(p.slots[0], "见", "戳后 0.28s 的句首唱音领第一个字，不被长音后的换气让到后面")
  const preBreath = [0, 1, 2, 3]
  assert.ok(preBreath.some((i) => p.slots[i] && p.slots[i] !== "-"), "换气前的句首 run 要分到唱词，不是整段空槽")
  assert.equal(p.slots[4], "", "换气休止本身不给字")
  assert.equal(p.stats.unmatched, 0)
  assert.equal(p.stats.missing, 0, "整行字都有落点，不丢字")
})

test("断音开头：休止前那个音就在戳上时，它就是首字，不能当上一句的尾巴丢掉", () => {
  // 《灰烬》行5 实测形态：39.52 的戳上正好有 39.43 的短音，39.72 休止，40.00 是前后都被休止
  // 隔开的短孤音，40.43 才起来长音。旧行为把 39.43 当上一句尾巴丢掉、又把 40.00 当转音尾音，
  // 首字晚 0.91 秒落到 40.43；现在 39.43 领「凉」、40.00 领「薄」。
  const targets = [
    { t: 35.43, dur: 0.75, durSec: 0.32, isRest: false, pitch: "60" },
    { t: 35.86, dur: 0.75, durSec: 0.32, isRest: false, pitch: "60" },
    { t: 36.28, dur: 0.5, durSec: 0.21, isRest: false, pitch: "60" },
    { t: 36.57, dur: 0.5, durSec: 0.21, isRest: false, pitch: "60" },
    { t: 36.86, dur: 0.5, durSec: 0.21, isRest: false, pitch: "57" },
    { t: 37.14, dur: 2, durSec: 0.86, isRest: false, pitch: "64" },
    { t: 38.28, dur: 1.5, durSec: 0.64, isRest: false, pitch: "62" },
    { t: 39.43, dur: 0.5, durSec: 0.21, isRest: false, pitch: "60" },
    { t: 39.715, dur: 0.5, durSec: 0.21, isRest: true },
    { t: 40, dur: 0.5, durSec: 0.21, isRest: false, pitch: "60" },
    { t: 40.285, dur: 0.25, durSec: 0.11, isRest: true },
    { t: 40.43, dur: 0.75, durSec: 0.32, isRest: false, pitch: "60" },
    { t: 40.86, dur: 0.5, durSec: 0.21, isRest: false, pitch: "60" },
    { t: 41.14, dur: 0.5, durSec: 0.21, isRest: false, pitch: "60" },
    { t: 41.42, dur: 0.5, durSec: 0.21, isRest: false, pitch: "57" },
    { t: 41.71, dur: 0.5, durSec: 0.21, isRest: false, pitch: "67" },
    { t: 42, dur: 0.5, durSec: 0.21, isRest: true },
    { t: 42.285, dur: 0.5, durSec: 0.21, isRest: false, pitch: "67" },
    { t: 42.57, dur: 0.25, durSec: 0.11, isRest: true },
    { t: 42.71, dur: 0.75, durSec: 0.32, isRest: false, pitch: "67" },
    { t: 43.14, dur: 0.5, durSec: 0.21, isRest: false, pitch: "67" },
    { t: 43.43, dur: 0.5, durSec: 0.21, isRest: false, pitch: "67" },
    { t: 43.71, dur: 0.5, durSec: 0.21, isRest: false, pitch: "69" },
    { t: 44, dur: 0.5, durSec: 0.21, isRest: false, pitch: "60" },
    { t: 44.285, dur: 0.25, durSec: 0.11, isRest: true },
  ]
  const lines = [
    { start: 35.36, text: "令人爱怜地凋谢", slots: [..."令人爱怜地凋谢"] },
    { start: 39.52, text: "凉薄如水的月光在寂静子夜中", slots: [..."凉薄如水的月光在寂静子夜中"] },
  ]
  const p = planSlots(targets, lines)
  assert.equal(p.slots[7], "凉", "戳上的音要领首字")
  assert.equal(p.slots[8], "", "休止不给字")
  assert.equal(p.slots[9], "薄", "实音不够整行时，短孤音要补位")
  assert.equal(p.slots[11], "如", "后面的字照常落在长音上")
  assert.equal(p.stats.missing, 0, "这一行一个字都不该丢")
})

test("休止前只剩一个 2 拍长音拖到休止、戳落在它里面：本行从休止后起唱", () => {
  // 《一个像夏天》行26「如果不是你」实测形态：戳 132.88 落在 132.59–133.71 的 2 拍长音里，
  // 起点只差 0.01 秒就够不着 holdOver 的容差线，`ownHead` 会把这个拖长的尾音当成首字。
  // 那是上一句留下的拖长，整行应该在休止后开口。1 拍音不算：那是正常弱起
  // （《上弦之月》行19「鮮」就是 1 拍音顶着戳，留下才和同旋律的行对上）。
  const mk = (heldQn: number) => [
    { t: -1.2, dur: 1, durSec: 0.5, isRest: false, pitch: "60" },
    { t: -0.7, dur: 1, durSec: 0.5, isRest: false, pitch: "62" },
    { t: 0.02, dur: heldQn, durSec: 1.12, isRest: false, pitch: "64" },
    { t: 1.14, dur: 0.5, durSec: 0.28, isRest: true },
    { t: 1.42, dur: 0.5, durSec: 0.28, isRest: false, pitch: "65" },
    { t: 1.7, dur: 1, durSec: 0.56, isRest: false, pitch: "67" },
    { t: 2.26, dur: 1, durSec: 0.56, isRest: false, pitch: "69" },
    { t: 2.82, dur: 0.5, durSec: 0.28, isRest: false, pitch: "71" },
    { t: 3.1, dur: 0.5, durSec: 0.28, isRest: false, pitch: "72" },
  ]
  const lines = [
    { start: -1.3, text: "一二", slots: ["一", "二"] },
    { start: 0.29, text: "三四五", slots: ["三", "四", "五"] },
    { start: 1.9, text: "六", slots: ["六"] },
  ]
  const p = planSlots(mk(2), lines)
  assert.equal(p.slots[2], "", "2 拍长音是上一句的尾巴，不领字")
  assert.equal(p.slots[3], "", "休止不给字")
  assert.equal(p.slots[4], "三", "首字从休止后开口")
  assert.equal(p.stats.missing, 0, "后面的字借音补齐，一个都不丢")
  const q1 = planSlots(mk(1), lines)
  assert.equal(q1.slots[2], "三", "1 拍音顶着戳是弱起，留下")
})

test("休止前那一段正好是整行、戳又落在段内：不跨休止，字留在休止前", () => {
  // 《酸酸甜甜》行10「这就是真的我」实测形态（LRC 去掉行9多出来的「我」之后）：
  // 57.49 起的 6 个起音正好是这一行，戳 59.39 就在休止 59.41 前 0.02 秒；旧行为嫌
  // 「残音太短」，把整行推到休止后的 59.89，下一行跟着错一句。
  const raw: Array<[number, number, number, boolean, string | null, boolean]> = [
    [55.81, 0.5, 0.24, true, null, true],
    [56.05, 0.5, 0.24, false, "71", false],
    [56.29, 0.5, 0.24, false, "69", false],
    [56.53, 0.5, 0.24, false, "68", false],
    [56.77, 0.5, 0.24, false, "66", false],
    [57.01, 1, 0.48, false, "68", false],
    [57.49, 0.5, 0.24, false, "59", false],
    [57.73, 0.5, 0.24, false, "68", false],
    [57.97, 0.5, 0.24, false, "68", true],
    [58.21, 0.5, 0.24, false, "69", false],
    [58.45, 0.5, 0.24, false, "68", false],
    [58.69, 0.5, 0.24, false, "66", false],
    [58.93, 1, 0.48, false, "68", false],
    [59.41, 1, 0.48, true, null, true],
    [59.89, 0.5, 0.24, false, "71", false],
    [60.13, 0.5, 0.24, false, "69", false],
    [60.37, 0.5, 0.24, false, "68", false],
    [60.61, 0.5, 0.24, false, "66", false],
    [60.85, 1, 0.48, false, "68", false],
    [61.33, 0.5, 0.24, false, "59", false],
    [61.57, 0.5, 0.24, false, "68", false],
    [61.81, 0.5, 0.24, false, "68", true],
  ]
  const targets = raw.map(([t, dur, durSec, isRest, pitch, tail]) => ({
    t, dur, durSec, isRest,
    ...(isRest ? {} : { pitch: pitch as string }),
    ...(tail ? { isAttack: false } : {}),
  }))
  const lines = [
    { start: 57.3, text: "喜欢酸的甜", slots: [..."喜欢酸的甜"] },
    { start: 59.39, text: "这就是真的我", slots: [..."这就是真的我"] },
    { start: 61.2, text: "每一天", slots: [..."每一天"] },
  ]
  const p = planSlots(targets, lines)
  assert.equal(p.slots[5], "甜", "上一行只占休止前那段的前 5 个音")
  assert.equal(p.slots[6], "这", "整行正好装进休止前那段，字不从休止后开口")
  assert.equal(p.slots[12], "我", "行末字落在休止前最后一个起音")
  assert.equal(p.slots[13], "", "休止不给字")
  assert.equal(p.slots[14], "每", "下一行接着休止后的乐句")
  assert.equal(p.stats.missing, 0, "一个字都不丢")
})

test("行首那个音在戳后 0.5 秒、休止后又不够整行时，照样从休止后开口", () => {
  // 《一个像夏天》行4 形态：行首那个音在戳后 0.53 秒（不在 ±0.3 容差里），休止前只是上一句的
  // 收尾；不能因为它离戳近就把它当首字，否则整行劈在休止上、还少一个起音。
  const tgt = (t: number, pitch: string | null) => ({ t, dur: 0.3, durSec: 0.3, isRest: pitch === null, ...(pitch === null ? {} : { pitch }) })
  const targets = [
    tgt(-0.2, "60"), tgt(0.1, "62"), tgt(0.5, "64"), tgt(0.8, null),
    tgt(1.1, "65"), tgt(1.4, "67"), tgt(1.7, "69"), tgt(2, "71"), tgt(2.3, null),
    tgt(2.6, "72"), tgt(2.9, "74"),
  ]
  const lines = [
    { start: -0.3, text: "一二", slots: ["一", "二"] },
    { start: 0, text: "三四五六七", slots: ["三", "四", "五", "六", "七"] },
    { start: 2.6, text: "八", slots: ["八"] },
  ]
  const p = planSlots(targets, lines)
  assert.equal(p.slots[2], "", "戳后 0.5 秒的那个音是上一句的收尾，不领字")
  assert.equal(p.slots[4], "三", "首字从休止后开口")
})

test("戳贴着上一行借走的那个音、休止后装得下整行：窗口里第一个音只是过门，本行从休止后开口", () => {
  // 《一个像夏天》行28「朋友比情人还死心塌地」实测形态（同旋律的行11 戳 66.17 落在 66.43 之前，
  // 本来就跳过休止开口）：行27 的「信」借到 138.20，行28 的戳 138.25 紧贴着它，比窗口里第一个
  // 音 138.48 更近；138.48/138.76 是两个 16 分过门，139.04 休止，整行 10 个字在休止后正好 10 个音。
  // 旧行为把 138.48 当首字（在 ±0.3 容差里），整行劈在休止上。
  const n = (t: number, qn: number, sec: number, pitch: string | null) =>
    ({ t, dur: qn, durSec: sec, isRest: pitch === null, ...(pitch === null ? {} : { pitch }) })
  const targets = [
    n(6.51, 1, 0.56, "71"), n(6.79, 1, 0.56, "71"), n(7.07, 1, 0.56, "71"),
    n(7.63, 1, 0.56, "71"), n(8.20, 0.5, 0.28, "71"),
    n(8.48, 0.5, 0.28, "66"), n(8.76, 0.5, 0.28, "66"),
    n(9.04, 0.5, 0.28, null),
    n(9.32, 0.5, 0.28, "68"), n(9.60, 0.5, 0.28, "69"), n(9.88, 0.5, 0.28, "68"),
    n(10.16, 0.5, 0.28, "66"), n(10.44, 1, 0.56, "64"), n(11.00, 0.5, 0.28, "63"),
    n(11.28, 0.5, 0.28, "61"), n(11.56, 0.5, 0.28, "64"), n(11.84, 0.5, 0.28, "66"),
    n(12.12, 0.5, 0.28, "64"), n(12.41, 0.5, 0.28, null),
  ]
  const lines = [
    { start: 5.89, text: "我不会相信", slots: [..."我不会相信"] },
    { start: 8.25, text: "朋友比情人还死心塌地", slots: [..."朋友比情人还死心塌地"] },
  ]
  const p = planSlots(targets, lines)
  assert.equal(p.slots[4], "信", "上一行借到 8.20 的那个音照常领字")
  assert.deepEqual([p.slots[5], p.slots[6]], ["", ""], "休止前两个音是过门，不给字")
  assert.equal(p.slots[7], "", "休止不给字")
  assert.equal(p.slots[8], "朋", "首字从休止后开口")
  assert.equal(p.slots[17], "地", "休止后 10 个音正好装下整行")
  assert.equal(p.stats.missing, 0)
})

test("两个分句碰上乐句休止：第二句从休止后起唱，第一句在休止前的富余音留空", () => {
  // 《四季折の羽》行1「远山着素衣 寒梅冷香袭」实测形态（整体平移 −12 秒）：乐句 6 个起音 + 休止 +
  // 6 个起音，10 个字。行边界原本按第 10 个起音切在 17.65（平移后 5.65），把第二句切成
  // 「寒梅冷」，分配器只能把「寒」放到休止前那个富余音上。两个分句的字数正好对上休止两侧的
  // 起音数时，边界应该推到休止处，让第二句整体落在休止后。
  // 行2「皑皑净如洗 纷纷扬漫山脊」（5+6）同理：休止前 6 个起音只够 5 个字，多出来的留空。
  const n = (t: number, qn: number, sec: number, pitch: string | null) =>
    ({ t, dur: qn, durSec: sec, isRest: pitch === null, ...(pitch === null ? {} : { pitch }) })
  const targets = [
    n(0.96, 1, 0.55, "60"), n(1.51, 1.5, 0.78, "67"), n(2.29, 0.5, 0.26, "65"),
    n(2.55, 0.5, 0.26, "65"), n(2.81, 0.5, 0.26, "67"), n(3.07, 1, 0.52, "70"),
    n(3.59, 1, 0.52, null),
    n(4.10, 1, 0.52, "60"), n(4.62, 1.5, 0.78, "67"), n(5.40, 0.5, 0.26, "65"),
    n(5.65, 0.5, 0.26, "65"), n(5.91, 0.5, 0.26, "67"), n(6.17, 1, 0.52, "70"),
    n(6.69, 1, 0.52, null),
    n(7.21, 1, 0.52, "60"), n(7.73, 1.5, 0.78, "67"), n(8.51, 0.5, 0.26, "65"),
    n(8.76, 0.5, 0.26, "65"), n(9.02, 0.5, 0.26, "67"), n(9.28, 1, 0.52, "70"),
    n(9.80, 1, 0.52, null),
    n(10.31, 0.5, 0.26, "65"), n(10.57, 0.5, 0.26, "63"), n(10.83, 2, 1.03, "62"),
    n(11.86, 0.5, 0.26, "62"), n(12.12, 0.5, 0.26, "63"), n(12.38, 1, 0.52, "58"),
    n(12.90, 1, 0.52, null),
  ]
  const lines = [
    { start: 0.42, text: "远山着素衣 寒梅冷香袭", slots: [..."远山着素衣寒梅冷香袭"] },
    { start: 6.81, text: "皑皑净如洗 纷纷扬漫山脊", slots: [..."皑皑净如洗纷纷扬漫山脊"] },
  ]
  const b = lyricBounds(targets, lines)
  assert.equal(b[1], 6.69, "行边界推到休止处，不切在第二句中间")
  const p = planSlots(targets, lines)
  assert.deepEqual(p.slots.slice(0, 5), ["远", "山", "着", "素", "衣"])
  assert.equal(p.slots[5], "", "第一句后面的富余音留空，不硬塞第二句的首字")
  assert.deepEqual(p.slots.slice(7, 13), ["寒", "梅", "冷", "-", "香", "袭"], "第二句从休止后起唱")
  assert.deepEqual(p.slots.slice(14, 19), ["皑", "皑", "净", "如", "洗"])
  assert.equal(p.slots[21], "纷", "下一行第二句也从休止后起唱")
  assert.equal(p.stats.missing, 0)
})

test("前后都是休止的短孤音是转音尾音：不领字也不写延音；真正拉长的孤立音照样唱字", () => {
  // 《一个像夏天》187.26s 那个高音 1 是「密」滑上去的 i 尾音（该行戳在 188.25，离它 0.99s）；
  // 《疑神疑鬼》236.55s 那种 3 拍的孤立音是正常长音（那句的「尝」），不能一起吞掉。
  // 戳改到 1.4s：离孤音 0.9s，超出 `LYRIC_ORNAMENT_PICKUP_SEC`，这才是要保的那种尾巴。
  const lone = (dur: number) => [
    { t: 0, dur: 0.5, durSec: 0.5, isRest: true },
    { t: 0.5, dur, durSec: dur, isRest: false, pitch: "72" },
    { t: 2, dur: 0.5, durSec: 0.5, isRest: true },
  ]
  const short = planSlots(lone(1), [{ start: 1.4, text: "甲", slots: ["甲"] }])
  assert.deepEqual(short.slots, ["", "", ""])
  assert.equal(short.stats.unmatched, 1)
  const long = planSlots(lone(3), [{ start: 1.4, text: "甲", slots: ["甲"] }])
  assert.equal(long.slots[1], "甲")
})

test("戳指着孤转音时首字不落在转音上：跳过「休止—孤转音—休止」后从真乐句起唱", () => {
  // 《一个像夏天》行43 实测形态（整体平移 −186.26 秒）：1.00 那个前后都是休止的 1 拍转音是
  // 上一句「密」的 i 尾音，本行戳 2.25（＝原 188.25）离它 0.99s、超出 `LYRIC_ORNAMENT_PICKUP_SEC`，
  // 所以不算起唱音；真正的乐句从 2.80 起。同旋律的行9／行26 都把「如」放在休止后的第一个实音上。
  // 旧行为把「如」钉在转音上、跨过 2.24 的休止，整行还提前一个音。
  const n = (t: number, qn: number, sec: number, pitch: string | null, tail = false) =>
    ({ t, dur: qn, durSec: sec, isRest: pitch === null, ...(pitch === null ? {} : { pitch }), ...(tail ? { isAttack: false } : {}) })
  const targets = [
    n(0.00, 0.5, 0.28, "71"), n(0.28, 0.5, 0.28, "71"), n(0.56, 0.5, 0.28, "71"),
    n(0.84, 1.5, 0.84, "71", true),
    n(1.40, 0.5, 0.28, null),
    n(1.68, 1, 0.56, "72"),
    n(2.24, 1, 0.56, null),
    n(2.80, 0.5, 0.28, "69"), n(3.08, 1, 0.56, "72"), n(3.64, 1, 0.56, "72"),
    n(4.20, 0.5, 0.28, "72"), n(4.48, 0.5, 0.28, "65"),
    n(4.76, 0.5, 0.28, "65"), n(5.04, 0.5, 0.28, "67"), n(5.32, 1, 0.56, "72"),
    n(5.88, 1, 0.56, "72"), n(6.44, 0.5, 0.28, "72"),
  ]
  const lines = [
    { start: 0, text: "甲乙丙", slots: ["甲", "乙", "丙"] },
    { start: 2.25, text: "如果不是你", slots: [..."如果不是你"] },
    { start: 3.53, text: "我不会相信", slots: [..."我不会相信"] },
  ]
  const p = planSlots(targets, lines)
  assert.equal(p.slots[5], "", "转音尾音不领字")
  assert.deepEqual(p.slots.slice(7, 12), ["如", "果", "不", "是", "你"], "首字从休止后的真乐句起唱")
  assert.equal(p.detail[7].line, 1, "五个字都归第二行")
  assert.equal(p.slots[12], "我", "下一行紧接着自己的音，不丢一个音")
  assert.equal(p.stats.missing, 0, "一个字都不丢")
})

test("孤音离行戳 0.46s、中间不发声音：算这一句的起唱音，不再当上一句的转音尾巴", () => {
  // 《单翼飞翔》预副歌实测形态（整体平移 −41.33 秒）：休止 0.66 → 孤音 1.33（四分之二拍）→
  // 休止 1.66 → 乐句从 2.00 起。行戳 0.87（原 42.20）落在休止里，离孤音只差 0.46s，
  // 中间没有任何发声——那句的起唱就是这个孤音。从前按转音尾音排除，整行「拖着残破身躯」
  // 晚一个音开口（拖 落在 2.00），TIFA 对齐给的音频起点是 42.55s。
  // 认领之后还要放过它后面那口气：起唱音与正拍之间那个休止是换气，不是乐句边界，
  // 照收「跨休止」的罚会让整行还是从 2.00 开口（判据见 `pickWords`）。
  const n = (t: number, qn: number, sec: number, pitch: string | null) =>
    ({ t, dur: qn, durSec: sec, isRest: pitch === null, ...(pitch === null ? {} : { pitch }) })
  const targets = [
    n(0.00, 1.5, 1.00, "5"),
    n(0.66, 1, 0.67, null),
    n(1.33, 0.5, 0.33, "3"),
    n(1.66, 0.5, 0.33, null),
    n(2.00, 0.5, 0.33, "7"), n(2.33, 0.5, 0.33, "3"), n(2.66, 0.5, 0.33, "5"),
    n(2.99, 0.5, 0.33, "4"), n(3.32, 1, 0.67, "5"), n(3.99, 0.5, 0.33, "6"),
  ]
  const lines = [{ start: 0.87, text: "拖着残破身躯", slots: [..."拖着残破身躯"] }]
  const p = planSlots(targets, lines)
  assert.equal(p.slots[2], "拖", "孤音领本行首字")
  assert.equal(p.slots[3], "", "休止不占字")
  assert.deepEqual(p.slots.slice(4, 10), ["着", "残", "破", "身", "躯", ""], "其余字跟着自己的音，一个字不丢；行末那个换了音高的音不写延音（《单翼飞翔》实测它是下一句的起唱）")
  assert.equal(p.stats.missing, 0)
})

test("第一行窗口向前吸起拍音，但吸到休止为止，不越过休止", () => {
  // 《星愿》实测形态：休止 9.44 → 起拍音 9.64 → 第一个正拍 9.86。
  // 歌词戳 10.00、窗口起点 9.70，起拍音只差 60 ms 就掉在外面，成了「有音无词」。
  const targets = [
    { t: 9.3, dur: 0.14, durSec: 0.14, isRest: false, pitch: "57" },
    { t: 9.44, dur: 0.2, durSec: 0.2, isRest: true },
    { t: 9.64, dur: 0.22, durSec: 0.22, isRest: false, pitch: "60" },
    { t: 9.86, dur: 0.22, durSec: 0.22, isRest: false, pitch: "60" },
    { t: 10.08, dur: 0.22, durSec: 0.22, isRest: false, pitch: "62" },
    { t: 10.3, dur: 0.22, durSec: 0.22, isRest: false, pitch: "60" },
  ]
  const lines = [{ start: 10, text: "穿越过浩", slots: ["穿", "越", "过", "浩"] }]
  const p = planSlots(targets, lines)
  assert.equal(p.slots[2], "穿", "起拍音要吸进第一行并领第一个字")
  assert.equal(p.slots[0], "", "休止前面的音（前一句尾巴）不许被吸进来")
  assert.deepEqual(p.slots.slice(2), ["穿", "越", "过", "浩"], "吸进来的起拍音后面一字一音")
})

test("第一行的起拍句在戳前 1.7 秒也吸进来：《酸酸甜甜》「耳」从 24.61 起唱", () => {
  // 休止 2.5 拍收在 24.61 → `5# 5# 6 7` 上行四个起拍音 → 25.81 才是原来吸到的位置。
  // 歌词戳 26.32（窗口起点 26.02），旧上限 0.6 秒只吸到 25.81，前四个音成了纯空槽。
  const targets = [
    { t: 23.41, dur: 1.2, durSec: 1.2, isRest: true },
    { t: 24.61, dur: 0.24, durSec: 0.24, isRest: false, pitch: "56" },
    { t: 24.85, dur: 0.24, durSec: 0.24, isRest: false, pitch: "56" },
    { t: 25.09, dur: 0.24, durSec: 0.24, isRest: false, pitch: "57" },
    { t: 25.33, dur: 0.48, durSec: 0.48, isRest: false, pitch: "59" },
    { t: 25.81, dur: 0.24, durSec: 0.24, isRest: false, pitch: "59" },
    { t: 26.05, dur: 0.48, durSec: 0.48, isRest: false, pitch: "59" },
    { t: 26.53, dur: 0.48, durSec: 0.48, isRest: false, pitch: "57" },
    { t: 27.01, dur: 0.72, durSec: 0.72, isRest: false, pitch: "56" },
  ]
  const lines = [{ start: 26.32, text: "耳朵里塞着小喇叭", slots: ["耳", "朵", "里", "塞", "着", "小", "喇", "叭"] }]
  const p = planSlots(targets, lines)
  assert.equal(p.slots[0], "", "休止不占字")
  assert.deepEqual(p.slots.slice(1, 9), ["耳", "朵", "里", "塞", "着", "小", "喇", "叭"], "起拍句从第一个音开始领字")
  assert.equal(p.stats.exact, 1)
})

test("第一行往前吸音有 2 秒上限：前奏连成一片时不整段抢进来", () => {
  const targets = [
    { t: 6.0, dur: 0.5, durSec: 0.5, isRest: false, pitch: "60" },
    { t: 6.5, dur: 0.5, durSec: 0.5, isRest: false, pitch: "62" },
    { t: 9.7, dur: 0.3, durSec: 0.3, isRest: false, pitch: "64" },
    { t: 10.0, dur: 0.3, durSec: 0.3, isRest: false, pitch: "64" },
    { t: 10.3, dur: 0.3, durSec: 0.3, isRest: false, pitch: "62" },
  ]
  const lines = [{ start: 10, text: "甲乙丙", slots: ["甲", "乙", "丙"] }]
  const p = planSlots(targets, lines)
  assert.deepEqual(p.slots, ["", "", "甲", "乙", "丙"], "只吸 2 秒内的起拍音")
})

test("第二行也往前吸，但只吸上一行用不完的音", () => {
  // `0.6/0.8` 落在第二行戳前容差线（0.85）之外，过去归第一行的窗口却没人领（第一行只有 2 个字），
  // 成了「有音无词」；现在按「上一行的字数留底」吸给第二行开口，两行都一字一音。
  const targets = [
    { t: 0, dur: 0.2, durSec: 0.2, isRest: true },
    { t: 0.2, dur: 0.2, durSec: 0.2, isRest: false, pitch: "60" },
    { t: 0.4, dur: 0.2, durSec: 0.2, isRest: false, pitch: "62" },
    { t: 0.6, dur: 0.2, durSec: 0.2, isRest: false, pitch: "64" },
    { t: 0.8, dur: 0.2, durSec: 0.2, isRest: false, pitch: "65" },
    { t: 1, dur: 0.2, durSec: 0.2, isRest: false, pitch: "67" },
  ]
  const lines = [
    { start: 0.2, text: "甲乙", slots: ["甲", "乙"] },
    { start: 1.15, text: "丙丁戊", slots: ["丙", "丁", "戊"] },
  ]
  const p = planSlots(targets, lines)
  assert.deepEqual(p.slots, ["", "甲", "乙", "丙", "丁", "戊"], "上一行拿满自己的字后，剩下的音归下一行开口")
  assert.equal(p.detail[3].line, 1, "0.6 那个音改由第二行领字")
  assert.equal(p.stats.exact, 2, "两行都是一字一音")
})

test("上一行本来就音不够时，下一行一个都不吸：吸的量只按上一行的字数留底", () => {
  // `absorbFrom` 会一路退回 0.0（2 秒内没休止），但上一行要 6 个字、窗口里只有 3 个音，
  // 底数不够就不许开口——否则上一行连现有的音都被抢走，缺口只是换个地方空着。
  const targets = [
    { t: 0, dur: 0.2, durSec: 0.2, isRest: false, pitch: "60" },
    { t: 0.2, dur: 0.2, durSec: 0.2, isRest: false, pitch: "62" },
    { t: 0.4, dur: 0.2, durSec: 0.2, isRest: false, pitch: "64" },
    { t: 1.6, dur: 0.2, durSec: 0.2, isRest: false, pitch: "65" },
    { t: 1.9, dur: 0.2, durSec: 0.2, isRest: false, pitch: "67" },
  ]
  const lines = [
    { start: 0, text: "甲乙丙丁戊己", slots: ["甲", "乙", "丙", "丁", "戊", "己"] },
    { start: 1.9, text: "庚辛", slots: ["庚", "辛"] },
  ]
  const p = planSlots(targets, lines)
  assert.deepEqual(p.slots.slice(0, 3), ["甲", "乙", "丙"], "上一行现有的 3 个音一个都不许被吸走")
  assert.equal(p.detail[0].line, 0, "0.0 仍属第一行")
  assert.equal(p.stats.unmatched, 0, "第二行有音，不该整行落空")
})

test("「往后收」按起音计数：上一行槽够、起音不够时，边界照样收到戳本身", () => {
  // 上一行 3 个字，戳前容差线（0.9）以内数「占槽」有 3 个（0.4 那个是连音线后半段），
  // 数「起音」只有 2 个。按占槽数会算成「够」→ 边界不收 → 第三个字没落点（0.92 有休止，借也借不到）。
  // 它该拿的那个音在 0.95，正好落在 [戳 − 容差, 戳) 里，按起音数就该把边界收到戳本身。
  const targets = [
    { t: 0, dur: 0.2, durSec: 0.2, isRest: false, pitch: "60" },
    { t: 0.2, dur: 0.2, durSec: 0.2, isRest: false, pitch: "62" },
    { t: 0.4, dur: 0.2, durSec: 0.2, isRest: false, pitch: "62", isAttack: false },
    { t: 0.92, dur: 0.03, durSec: 0.03, isRest: true },
    { t: 0.95, dur: 0.25, durSec: 0.25, isRest: false, pitch: "64" },
    { t: 1.2, dur: 0.2, durSec: 0.2, isRest: false, pitch: "65" },
    { t: 1.4, dur: 0.2, durSec: 0.2, isRest: false, pitch: "67" },
  ]
  const lines = [
    { start: 0, text: "甲乙丙", slots: ["甲", "乙", "丙"] },
    { start: 1.2, text: "丁戊", slots: ["丁", "戊"] },
  ]
  assert.equal(lyricBounds(targets, lines)[1], 1.2, "边界收到第二行的戳本身")
  const p = planSlots(targets, lines)
  assert.deepEqual(p.slots, ["甲", "乙", "-", "", "丙", "丁", "戊"])
  assert.equal(p.stats.missing, 0, "三个字都有落点，不再丢一个")
  assert.equal(p.stats.exact, 2)
})

test("「休止后装得下整行」也只数起音：连音线后半段凑不出槽，就不从休止后开口", () => {
  // 休止后面 2 个槽里有 1 个是连音线后半段（不领字），按占槽数看「装得下」、按起音数看装不下。
  // 按占槽数就会跳过休止，把戳上那三个音（本行真正的起唱）整段丢掉，第二个字也跟着没落点。
  const targets = [
    { t: 0, dur: 0.3, durSec: 0.3, isRest: false, pitch: "60" },
    { t: 0.3, dur: 0.3, durSec: 0.3, isRest: false, pitch: "62" },
    { t: 0.6, dur: 0.4, durSec: 0.4, isRest: false, pitch: "64" },
    { t: 1, dur: 0.2, durSec: 0.2, isRest: true },
    { t: 1.2, dur: 0.2, durSec: 0.2, isRest: false, pitch: "65" },
    { t: 1.4, dur: 0.2, durSec: 0.2, isRest: false, pitch: "65", isAttack: false },
  ]
  const p = planSlots(targets, [{ start: 0, text: "甲乙", slots: ["甲", "乙"] }])
  assert.deepEqual([p.slots[0], p.slots[1]], ["甲", "乙"], "从本行自己的起唱开口，不跳到休止后面")
  assert.equal(p.stats.missing, 0)
})

test("上一行借了音：它的字数不能再当成「还要给它留几个音」", () => {
  // 第一行 4 个字、窗口里只有 2 个起音，往后借走 0.5 / 0.7（认领到 0.7 为止）。
  // 算第二行下界时，旧行为仍按「第一行的字数 4」从它的下界 0.3 数起，把已经被借走的
  // 0.5 / 0.7 又当成要留给它的音 → 边界落在 0.7，第二行一个音都不剩，只能再借一次。
  // 现在从「上一行认领结束的地方」起算，边界落在 1.1，第二行自己就有音。
  const targets = [0, 0.2, 0.5, 0.7, 0.9, 1.1, 1.3, 1.5].map((t, i) =>
    ({ t, dur: 0.2, durSec: 0.2, isRest: false, pitch: String(60 + i) }))
  const lines = [
    { start: 0, text: "甲乙丙丁", slots: ["甲", "乙", "丙", "丁"] },
    { start: 0.6, text: "戊己", slots: ["戊", "己"] },
    { start: 1.6, text: "庚辛", slots: ["庚", "辛"] },
  ]
  assert.ok(Math.abs(lyricBounds(targets, lines)[2] - 1.1) < 1e-3, "边界落在上一行借完之后的下一个音上")
  const p = planSlots(targets, lines)
  assert.deepEqual(p.slots, ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛"], "一个字都没挪窝")
  assert.equal(p.stats.borrowed, 1, "只有第一行借了音；第二行自己窗口里有音，不再借")
  assert.equal(p.stats.unmatched, 0)
})

test("吸来的前奏音不能把「休止前的短尾巴」撑过 0.6 秒：行首照样跳过休止开口", () => {
  // 《昔巷旧梦》行4 实测形态：窗口往前吸到 0.3，休止在 1.0。按吸来的下界算尾巴是 0.7 秒（>0.6，
  // 于是整行从休止前起唱、被休止劈成两截）；按戳前容差线算只有 0.1 秒，就该从休止后开口。
  const targets = [
    { t: 0, dur: 0.2, durSec: 0.2, isRest: false, pitch: "60" },
    { t: 0.2, dur: 0.2, durSec: 0.2, isRest: false, pitch: "62" },
    { t: 0.3, dur: 0.2, durSec: 0.2, isRest: false, pitch: "64" },
    { t: 0.5, dur: 0.2, durSec: 0.2, isRest: false, pitch: "65" },
    { t: 1, dur: 0.2, durSec: 0.2, isRest: true },
    { t: 1.2, dur: 0.2, durSec: 0.2, isRest: false, pitch: "67" },
    { t: 1.5, dur: 0.2, durSec: 0.2, isRest: false, pitch: "69" },
    { t: 1.8, dur: 0.2, durSec: 0.2, isRest: false, pitch: "72" },
  ]
  const lines = [
    { start: 0, text: "甲乙", slots: ["甲", "乙"] },
    { start: 1.2, text: "丙丁戊己", slots: ["丙", "丁", "戊", "己"] },
  ]
  const p = planSlots(targets, lines)
  assert.equal(p.slots[2], "", "吸来的 0.3 不能变成第二行的首字")
  assert.equal(p.slots[3], "", "休止前的 0.5 同理")
  assert.deepEqual([p.slots[5], p.slots[6], p.slots[7]], ["丙", "丁", "戊"], "第二行从休止后起唱")
  assert.equal(p.stats.missing, 1, "休止后只剩 3 个音，第 4 个字缺音留空槽")
})

test("downbeat.lab 行数只多「小节收口」那一行；再多就退回谱面速度并写进警告", () => {
  assert.deepEqual(parseDownbeatLab("0.4\t1\n2.0\n"), [0.4, 2])
  const ok = attachLyrics({ source: FLAT, lrc: LRC, downbeat: [0, 2, 4, 6] })
  assert.equal(ok.report?.anchor, "downbeat")
  const off = attachLyrics({ source: FLAT, lrc: LRC, downbeat: [0, 2, 4, 6, 8, 10, 12] })
  assert.equal(off.report?.anchor, "tempo")
  assert.ok((off.report?.warnings ?? []).some((w) => w.includes("downbeat.lab 对不上")))
})

test("段落分界：分界前还剩一个音时，本行首字落到分界上，不能把上一句的尾巴当首字", () => {
  // 《两人的画像》第 9 行实测形态：戳 44.81、预副歌分界 45.00，上一行在 44.66 还剩一个音。
  // 旧行为本行从 44.66 开口 → 「一」在分界前、「个」正好落在分界那个音上（TIFA 判「个」错、应为「一」）。
  const targets = [44.0, 44.6, 45.0, 45.5, 46.0].map((t) =>
    ({ t, dur: 0.2, durSec: 0.2, isRest: false, pitch: "60" }))
  const lines = [
    { start: 40, text: "甲", slots: ["甲"] },
    { start: 45, text: "乙丙丁", slots: ["乙", "丙", "丁"] },
  ]
  assert.ok(Math.abs(lyricBounds(targets, lines)[1] - 44) < 1e-3, "不传段落分界时仍从上一行剩下的音开口")
  assert.equal(lyricBounds(targets, lines, undefined, [45])[1], 45, "分界落在戳后 0.3s 内、分界后装得下整行 → 下界收到分界")
  assert.deepEqual(planSlots(targets, lines, { sectionStarts: [45] }).slots, ["甲", "", "乙", "丙", "丁"],
    "首字乙落在分界那个音上，分界前的音空着")
})

test("段界只比本小节第一个唱音晚几毫秒（模型舍入）：那是本行起唱音，不能让回去", () => {
  // 《夜桜街道》行1 实测：戳 2.40、第一个唱音 2.4100（= beat.lab 的拍点），而 structure.lab
  // 把 chorus 段界写成 2.4129。旧判据是不等号的 `firstAtk < b`，2.9 毫秒的噪声就把首字从第一个音
  // 上踢掉，谱面留下一个有音无词的空槽（「副歌」挂在第一个音下面，字却在第二个音下面）。
  const targets = [
    { t: 0, dur: 4, durSec: 4, isRest: true },
    { t: 2.41, dur: 1, durSec: 1, isRest: false, pitch: "68" },
    { t: 3.01, dur: 1, durSec: 1, isRest: false, pitch: "66" },
    { t: 3.61, dur: 1, durSec: 1, isRest: false, pitch: "71" },
    { t: 4.21, dur: 1, durSec: 1, isRest: false, pitch: "63" },
    { t: 4.81, dur: 1, durSec: 1, isRest: false, pitch: "70" },
    { t: 5.41, dur: 1, durSec: 1, isRest: false, pitch: "73" },
  ]
  const lines = [{ start: 2.4, text: "永き有限", slots: ["永", "き", "有", "限"] }]
  assert.ok(Math.abs(lyricBounds(targets, lines, undefined, [2.4129])[0] - 2.1) < 1e-3,
    "下界留在戳前容差线，不推到段界")
  assert.deepEqual(planSlots(targets, lines, { sectionStarts: [2.4129] }).slots,
    ["", "永", "き", "有", "限", "", ""], "首字回到 2.410 那个音上")
  // 容差外的差（一拍 1 秒 → 容差 0.05 秒）照旧让回去：那条判据本来是防上一句的尾巴被本行当首字
  assert.equal(lyricBounds(targets, lines, undefined, [2.47])[0], 2.47, "差 0.06 秒 > 容差：下界收到段界")
})

test("段落分界后装不下整行：不挪，宁可让本行从分界前开口", () => {
  // 强硬收下界会把字挤到分界后更少的音上（丢字），所以只在「分界后起音数 ≥ 本行字数」时挪。
  const targets = [44.0, 44.6, 45.0, 45.5, 46.0].map((t) =>
    ({ t, dur: 0.2, durSec: 0.2, isRest: false, pitch: "60" }))
  const lines = [
    { start: 40, text: "甲", slots: ["甲"] },
    { start: 45, text: "乙丙丁戊", slots: ["乙", "丙", "丁", "戊"] },
  ]
  assert.ok(Math.abs(lyricBounds(targets, lines, undefined, [45])[1] - 44) < 1e-3, "分界后只有 3 个起音，本行要 4 个")
})

test("段落分界前的音离戳超过 0.5s：那是上一句的收尾，不动", () => {
  const targets = [43.9, 44.4, 45.0, 45.5, 46.0].map((t) =>
    ({ t, dur: 0.2, durSec: 0.2, isRest: false, pitch: "60" }))
  const lines = [
    { start: 40, text: "甲", slots: ["甲"] },
    { start: 45, text: "乙丙丁", slots: ["乙", "丙", "丁"] },
  ]
  assert.ok(lyricBounds(targets, lines, undefined, [45])[1] < 44.5, "44.4 离戳 0.6s，不当首字")
})

test("分界不在戳后 0.3s 内：不当作本行的段落分界", () => {
  const targets = [44.0, 44.6, 45.0, 45.5, 46.0].map((t) =>
    ({ t, dur: 0.2, durSec: 0.2, isRest: false, pitch: "60" }))
  const lines = [
    { start: 40, text: "甲", slots: ["甲"] },
    { start: 45, text: "乙丙丁", slots: ["乙", "丙", "丁"] },
  ]
  assert.ok(Math.abs(lyricBounds(targets, lines, undefined, [45.5])[1] - 44) < 1e-3, "分界 45.5 离戳 0.5s，太远")
})

test("structure.lab：相邻同名段合并到真正的切换点，坏行跳过", () => {
  assert.deepEqual(
    parseStructureLab("0.0 1.0 intro\n1.0 2.0 intro\n2.0 3.0 verse\n\nbad line\n3.0 4.0 verse\n4.0 5.0 chorus\n"),
    [{ t: 0, label: "intro" }, { t: 2, label: "verse" }, { t: 4, label: "chorus" }],
  )
})

test("段落分界只在 downbeat 锚点上启用：没有 downbeat.lab 时 report.sections 记 0", () => {
  const sections = [{ t: 0, label: "intro" }, { t: 4, label: "verse" }]
  const anchored = attachLyrics({ source: FLAT, lrc: LRC, downbeat: [0, 2, 4, 6], sections })
  assert.equal(anchored.ok, true)
  assert.equal(anchored.report?.anchor, "downbeat")
  assert.equal(anchored.report?.sections, 2)
  const tempo = attachLyrics({ source: FLAT, lrc: LRC, sections })
  assert.equal(tempo.report?.anchor, "tempo")
  assert.equal(tempo.report?.sections, 0, "structure.lab 与谱面速度不是同一时钟")
})

test("整小节静音折成 @rest(n) 的谱面（`chords:false` 生成时常见）：还原小节线后照样用 downbeat 配词", () => {
  // 《星愿》实测形态：76 小节的谱面只有 57 条小节线，前 4 小节静音写成 @rest(4)。
  // 不还原就退回速度映射，一对一从 34 行掉到 22 行；还原后与完整谱配出同样的词。
  const src = `H.title: 折叠
H.signature: 1=C 4/4
H.tempo: 120

@rest(4) |
1 1 1 1 |
2 2 2 2 |
`
  const db = [0, 2, 4, 6, 8, 10] // 6 小节，每小节 2 秒
  const r = attachLyrics({
    source: src,
    lrc: "[00:08.00]一二三四\n[00:10.00]五六七八\n",
    downbeat: db,
  })
  assert.equal(r.ok, true, r.reason)
  assert.equal(r.report?.anchor, "downbeat")
  assert.equal(r.report?.bars, 6)
  assert.equal(r.report?.slots, 8)
  assert.deepEqual(lyricSlots(r.source), ["一", "二", "三", "四", "五", "六", "七", "八"])
  assert.ok((r.report?.warnings ?? []).some((w) => w.includes("@rest")))
})

const HEAD_FOLD = `H.title: 头折叠
H.signature: 1=C 4/4
H.tempo: 120

@rest(2) |
1 1 1 1 |
2 2 2 2 |
3 3 3 3 |
`

test("开头 @rest(n) 折整小节静音：lab 多出的行在头不在尾，小节起点整体后错一行", () => {
  // 《千之缘》实测形态：@rest(2) 把 2 小节折成 1 条小节线，lab 181 行对 180 条线。
  // 按收口对会把第 k 小节映射到 lab[k]，整首时钟错前一行、配词落晚一小节
  // （与 melody_vocal.lab 交叉验证：只有 bar k ↔ lab[k+1] 音高 533/533 全中）。
  const db = [0, 2, 4, 6, 8] // 5 个真实小节（2 静音 + 3 记谱），谱面只有 4 条小节线
  const lrc = "[00:04.00]甲乙丙丁\n[00:06.00]戊己庚辛\n[00:08.00]壬癸子丑\n"
  const r = attachLyrics({ source: HEAD_FOLD, lrc, downbeat: db })
  assert.equal(r.ok, true, r.reason)
  assert.equal(r.report?.anchor, "downbeat")
  assert.deepEqual(lyricSlots(r.source), [..."甲乙丙丁戊己庚辛壬癸子丑"],
    "戳 4/6/8 对的是第 1/2/3 记谱小节（lab[2..4]），不是 lab[1..3]")
  assert.ok((r.report?.warnings ?? []).some((w) => w.includes("头多一行")))
})

test("头折叠判决可被词行戳否决：戳按老口径对齐明显更好时退回「收口」映射", () => {
  // 结构判据认出折叠，但戳 2/4/6 与 lab[k] 映射严丝合缝、与后错一行的映射差一整小节：
  // 参照说了算，退回老口径（没有参照时才只信结构判据）。
  const db = [0, 2, 4, 6, 8]
  const lrc = "[00:02.00]甲乙丙丁\n[00:04.00]戊己庚辛\n[00:06.00]壬癸子丑\n"
  const r = attachLyrics({ source: HEAD_FOLD, lrc, downbeat: db })
  assert.equal(r.ok, true, r.reason)
  assert.equal(r.report?.anchor, "downbeat")
  assert.deepEqual(lyricSlots(r.source), [..."甲乙丙丁戊己庚辛壬癸子丑"])
  assert.ok(!(r.report?.warnings ?? []).some((w) => w.includes("头多一行")),
    "被否决后不报「头多一行」")
})

test("头折叠网格的秒数：barStart(k)=lab[k+headExtra]，折叠小节跨头部 lab 行分段插值", () => {
  const compiled = compileScore(HEAD_FOLD, { functions: pluginFunctions })
  const grid = buildBarGrid({
    compiled, source: HEAD_FOLD, target: null,
    downbeat: [0, 2, 4, 6, 8], lastSlotBeat: 19,
  })
  assert.ok(grid)
  assert.equal(grid.pickupBar, false)
  assert.equal(grid.headExtra, 1)
  assert.equal(grid.barStart(0), 2, "折叠小节起点是 lab[1]，不是 lab[0]")
  assert.equal(grid.barStart(1), 4)
  assert.equal(grid.toSec(0), 0)
  assert.equal(grid.toSec(4), 2, "8 拍的折叠小节跨 lab[0..2]，半程在 lab[1]")
  assert.equal(grid.toSec(8), 4, "第一个记谱小节的头是 lab[2]")
})

test("真弱起不受头折叠影响：lab 比小节线少一行仍按 pickupBar 往前错一位", () => {
  // 《四季折の羽》形态：首小节只有引进的几拍，lab 第一行是第一个完整小节。
  // 弱起小节按首小节拍长往前外推（这里 -1s 起），戳 0 的行从弱起开口，与 CLI 生成器一致。
  const src = `H.title: 弱起
H.signature: 1=C 4/4
H.tempo: 120

1 1 |
1 1 1 1 |
2 2 2 2 |
`
  const r = attachLyrics({
    source: src,
    lrc: "[00:00.00]甲乙丙丁\n[00:02.00]戊己庚辛\n",
    downbeat: [0, 2],
  })
  assert.equal(r.ok, true, r.reason)
  assert.equal(r.report?.anchor, "downbeat")
  assert.deepEqual(lyricSlots(r.source), [..."甲乙丙丁戊己庚辛", "-", "-"],
    "完整小节起点在 0s（lab[0]），不是 2s；第二行 2s 起落在第二个记谱小节头")
  assert.ok((r.report?.warnings ?? []).some((w) => w.includes("弱起")))
})

test("N 块外的顶格 @rest(5) 仍计入小节网格：展开休止后 7 小节，弱起对齐不丢前奏", () => {
  // 配词把 N: { } 从第一个音符行包起时，开头的 @rest(5) 会留在块外（《リセエンヌ》形态）。
  // 之前只数目标块里的小节线，把前奏整段漏掉（3 条线对不上 6 行 lab），key.lab 网格随之作废。
  const src = `H.title: 顶格前奏
@meter(4, 4)
@key(C4)
@tempo(60)

@rest(5) |
N: {
1 2 3 4 |
5 6 7 1' |
}
`
  const compiled = compileScore(src, { functions: pluginFunctions })
  const target = findVoiceBlocks(src)[0]
  const grid = buildBarGrid({
    compiled, source: src, target, downbeat: [0, 4, 8, 12, 16, 20], lastSlotBeat: 27,
  })
  assert.ok(grid)
  assert.equal(grid.lab?.length, 6)
  assert.equal(grid.barEnds.length, 7, "5 小节前奏 + 2 小节正文")
  assert.equal(grid.pickupBar, true)
  assert.equal(grid.barStart(1), 0, "lab[0] 是第一个完整小节（bar1），不是弱起 bar0")
  assert.equal(grid.barStart(5), 16)
})

test("网页端八度偏移：只改音符写法的八度标记，整首音符 ±12 半音，休止不动", () => {
  const src = `H.title: 八度
H.signature: 1=C 4/4

#7, 1 2 0 3 |
`
  const midis = (s: string) => layoutNodes(compileScore(s))
    .filter((o: any) => o.ast?.constructor?.name === "NoteNode")
    .map((o: any) => [String(o.ast.name), o.resolvedMidi] as const)
  const base = midis(src)
  for (const shift of [1, -1] as const) {
    const r = applyOctaveShift(src, shift)
    assert.equal(r.skipped, 0)
    const after = midis(r.source)
    assert.equal(after.length, base.length)
    for (let i = 0; i < base.length; i += 1) {
      const [name] = base[i]
      if (name === "0") assert.equal(after[i][1], base[i][1], "休止不跟着移")
      else assert.equal(after[i][1], base[i][1] + 12 * shift, `第 ${i} 个音要移 ${shift} 个八度`)
    }
    // 映射：被替换的 token 整段映射回原区间（命中选择、播放高亮靠它）
    const e = r.edits[0]
    assert.equal(fromEdited(e.start, r.edits), e.start)
    assert.equal(fromEdited(e.start + e.text.length, r.edits), e.end)
  }
})

test("戳前那个音：上一行字多音少时边界收到戳本身，不再一边挤槽一边出延音", () => {
  // 《星愿》副歌首句的实测形态：12 个字正好 12 个音，但最后一个音（53.82s）落在下一行
  // 戳（54.04s）的 0.3s 容差里，被判给了下一行 —— 上一行「在不」挤槽，下一行多出一个 `-`。
  const src = `H.title: 边界
H.signature: 1=C 4/4
H.tempo: 120

1/ 1/ 1/ 1/ 1/ 1/ 1/ 1/ |
2/ 2/ 2/ 2/ 2/ 2/ 2/ 2/ |
0 0 0 0 |
0 0 0 0 |
`
  const r = attachLyrics({
    source: src,
    lrc: "[00:00.00]一二三四五六七八\n[00:02.00]九十东南西北中上\n",
    downbeat: [0, 2, 4, 6, 8],
  })
  assert.equal(r.ok, true, r.reason)
  assert.equal(r.report?.anchor, "downbeat")
  assert.equal(r.report?.packed, 0, "不该再有挤槽")
  assert.equal(r.report?.melisma, 0, "也不该凭空多出延音")
  assert.equal(r.report?.exact, 2)
  assert.deepEqual(lyricSlots(r.source).slice(0, 16), [..."一二三四五六七八九十东南西北中上"])
})

test("延音线后半段不领字：字不多于起音时写成 `-`", () => {
  // 《星愿》尾奏形态：3 个起音 + 1 个连音线后半段，歌词 3 个字。
  // 旧行为会占 4 个候选音，把最后一个字分给连音线的那一段。
  const targets = [0, 0.5, 1, 1.5].map((t, i) => ({
    t, dur: 0.5, durSec: 0.5, isRest: false, pitch: String(60 + i), isAttack: i < 3,
  }))
  const plan = planSlots(targets, [{ start: 0, text: "甲乙丙", slots: ["甲", "乙", "丙"] }])
  assert.deepEqual(plan.slots, ["甲", "乙", "丙", "-"])
  assert.equal(plan.stats.melisma, 1)
  assert.equal(plan.stats.packed, 0)
  assert.equal(plan.stats.exact, 1, "3 个字对 3 个起音")
})

test("连音线后半段一律不领字：字多出来的留空槽并告警", () => {
  // 2 个起音 + 1 个连音线后半段，歌词 3 个字。后半段不是重新起音，不能拿第三个字。
  const targets = [0, 0.5, 1].map((t, i) => ({
    t, dur: 0.5, durSec: 0.5, isRest: false, pitch: String(60 + i), isAttack: i < 2,
  }))
  const plan = planSlots(targets, [{ start: 0, text: "甲乙丙", slots: ["甲", "乙", "丙"] }])
  assert.deepEqual(plan.slots, ["甲", "乙", "-"])
  assert.equal(plan.stats.melisma, 1)
  assert.equal(plan.stats.packed, 0)
  assert.equal(plan.stats.missing, 1, "「丙」没有落点，留给谱面拆长音")
  assert.ok(plan.warnings.some((w) => w.includes("没有落点")), plan.warnings.join("\n"))
})

test("换音高的连音线（转音）后半段同样不领字：起音判据读 @tie 端点，不读 playback", () => {
  // 《没那么简单》固定调简谱第 35/36 行实测形态：`5 6 @tie(s1,e1)` 两个不同音高用连音线连起来。
  // jpFun 只在同轨、同音高、时间连续时合并发声，换音高的连音线尾端 playback 照发 note-on，
  // 从前按 note-on 判起音就把尾端当成新音、抢走一个字（「的」落在延音线前面，「叛」落在尾音上）。
  const out = attachLyrics({
    source: `H.title: 测试
H.signature: 1=C 4/4
H.tempo: 120

N: {
  5@s1 6@e1 @tie(s1, e1) 2 3 |
  1@t1 1@t2 @tie(t1, t2) 5 6 |
}
`,
    lrc: `[00:00.00]甲乙丙丁戊己
`,
  })
  assert.ok(out.ok, out.reason)
  const slots = lyricSlots(out.source ?? "")
  assert.deepEqual(slots, ["甲", "-", "乙", "丙", "丁", "-", "戊", "己"], "连音线首领字，后半段只写延长线")
  assert.equal(out.report?.melisma, 2, "转音尾和延音尾各一个延长线")
  assert.equal(out.report?.missing, 0, "6 个字对 6 个起音，不用借也不用留空")
})

test("连音线首优先领字：同音高也不算「碎音延长」", () => {
  // 《没那么简单》固定调简谱第 36 行：`{#6,/@s2} 7,// #5,/.@e2 @tie(s2,e2)`——
  // 转音首 s2 和上一小节末尾的 #6,/ 同音高、零间隔，`pickWords` 从前把它当「同音高碎音」跳过（跳它免费、
  // 跳簇首要 4），字就顺延到后面的音上。人工写了 @tie 就是重新起了一句：跳过它也要付 4。
  const SRC = `H.title: 测试
H.signature: 1=C 4/4
H.tempo: 120

N: {
  6@a 6@b 5@e @tie(b, e) 3 5 |
}
`
  const LRC = `[00:00.00]甲乙丙
`
  const out = attachLyrics({ source: SRC, lrc: LRC })
  assert.ok(out.ok, out.reason)
  // 3 个字对 4 个起音（`5@e` 是连音线后半段，不算起音）：最后一个音留空，中间的转音尾写延长线
  assert.deepEqual(lyricSlots(out.source ?? ""), ["甲", "乙", "-", "丙", ""], "转音首领字，转音尾只写延长线")
  assert.equal(out.report?.melisma, 1, "只有连音线后半段那一个延长线")
})

test("弧线压到的音一律不领字：一条弧连首尾、中间那个音也不算起音", () => {
  // 《没那么简单》固定调简谱第 36 行：`{#6,/@s2} 7,// #5,/.@e2 @tie(s2,e2)`——弧线从 57 拍到 57.75 拍，
  // 中间夹一个 16 分（57.5 拍），它根本不在 @tie 端点表里。只按「尾端那一点」判延音，
  // 它就会既不算首也不算尾、照样领走「叛」，字整排顺延一位。弧线段内的音（不含弧首）一律只写延长线。
  const SRC = `H.title: 测试
H.signature: 1=C 4/4
H.tempo: 120

N: {
  6@a 7@b 1@e @tie(a, e) 3 |
}
`
  const LRC = `[00:00.00]甲乙
`
  const plain = attachLyrics({ source: SRC, lrc: LRC })
  assert.ok(plain.ok, plain.reason)
  assert.deepEqual(lyricSlots(plain.source ?? ""), ["甲", "-", "-", "乙"], "弧首领字，弧线下的中间音和尾端都只写延长线")
  assert.equal(plain.report?.melisma, 2, "弧线内两个槽各一条延长线")
  // 弧首裹在装饰函数里（`@up({5@s1}, …)`）时端点对象和占槽的对象不是同一个，仍要按拍认出来
  const wrapped = attachLyrics({
    source: `H.title: 测试
H.signature: 1=C 4/4
H.tempo: 120

N: {
  @up({5@s1}, @text("B")) 6@m 7@e2 @tie(s1, e2) 1 |
}
`,
    lrc: LRC,
  })
  assert.ok(wrapped.ok, wrapped.reason)
  assert.deepEqual(lyricSlots(wrapped.source ?? ""), ["甲", "-", "-", "乙"], "裹进 @up 的弧首一样领字，中间那音不领")
})

test("延音只接在本行真唱着的字后面：空槽与休止都断链（《酸酸甜甜就是我》间奏实测形态）", () => {
  // 行1 只有一个字「叭」：叭 → 它的连音线后半段（合法 `-`）→ 1.5s 休止 → 间奏两个同音高的音。
  // 从前那两个间奏音因为「与前一个被选中的起音同音高、零间隔」被写成 `-`，可它们前面是个空槽，
  // 于是谱面上看着像「叭」拖过了休止。26 首实测：1072 个延音槽里 213 个是这种孤儿。
  const targets = [
    { t: 0, dur: 0.5, durSec: 0.5, isRest: false, pitch: "60" },
    { t: 0.5, dur: 0.5, durSec: 0.5, isRest: false, pitch: "60", isAttack: false }, // 连音线后半段
    { t: 1, dur: 1.5, durSec: 1.5, isRest: true },
    { t: 2.5, dur: 0.5, durSec: 0.5, isRest: false, pitch: "60" },
    { t: 3.0, dur: 0.5, durSec: 0.5, isRest: false, pitch: "60" },
  ]
  const plan = planSlots(targets, [{ start: 0, text: "叭", slots: ["叭"] }])
  assert.deepEqual(plan.slots, ["叭", "-", "", "", ""], "休止后面的音不挂延音")
  assert.equal(plan.stats.melisma, 1, "只剩连音线后半段那一个延音")
})

test("字多音少时往后借音，不把两个字挤进一个槽", () => {
  // 《一个像夏天》主歌实测形态：「我背你逃出一次梦的断裂」11 个字只有 8 个音，
  // 从前挤成 {我背}{你逃}{出一}；改成往后借下一句的音，每个音只领一个字。
  const targets = Array.from({ length: 12 }, (_, i) => ({
    t: i * 0.5, dur: 0.5, durSec: 0.5, isRest: false, pitch: String(60 + i),
  }))
  const plan = planSlots(targets, [
    { start: 0, text: "甲乙丙丁戊己", slots: [..."甲乙丙丁戊己"] },
    { start: 2.5, text: "庚辛壬癸", slots: [..."庚辛壬癸"] },
  ])
  assert.deepEqual(plan.slots.slice(0, 6), [..."甲乙丙丁戊己"], "每行一个字一个音，顺延到下一句的音上")
  assert.equal(plan.stats.borrowed, 1)
  assert.equal(plan.stats.packed, 0, "不再有挤两个字的槽")
  assert.equal(plan.stats.overflow, 0)
  assert.ok(plan.warnings.some((w) => w.includes("往后借音")), plan.warnings.join("\n"))
})

test("借音可以跨过换气休止，碰到 0.6 秒以上的真停顿才停", () => {
  // 《世末歌者》行22「或哽咽 或低泣 都融进了泡沫里」实测形态：这一行的窗口只到
  // 140.11 的 0.3 秒换气休止，后半句的 7 个字要跨过它落到 140.43 起的乐句上。
  // 从前「碰到休止就停」，7 个字全丢，下一行也跟着提前一句、一直到行 37 全是错位。
  const targets = [
    { t: 0.0, dur: 1, durSec: 0.5, isRest: false, pitch: "60", isAttack: true },
    { t: 0.5, dur: 1, durSec: 0.5, isRest: false, pitch: "62", isAttack: true },
    { t: 1.0, dur: 0.5, durSec: 0.4, isRest: true },
    { t: 1.4, dur: 1, durSec: 0.5, isRest: false, pitch: "64", isAttack: true },
    { t: 1.9, dur: 1, durSec: 0.5, isRest: false, pitch: "65", isAttack: true },
    { t: 2.4, dur: 1, durSec: 0.5, isRest: false, pitch: "67", isAttack: true },
  ]
  const lines = [
    { start: 0.0, text: "甲乙丙", slots: ["甲", "乙", "丙"] },
    { start: 1.2, text: "丁戊", slots: ["丁", "戊"] },
  ]
  const p = planSlots(targets, lines)
  assert.equal(p.slots[3], "丙", "第三个字跨过 0.4 秒的换气休止，落到下一句开头那个音上")
  assert.equal(p.stats.missing, 0, "一个字都不丢")
  assert.equal(p.slots[4], "丁", "下一行从它自己的音开始，没有被挤走")
  assert.equal(p.slots[5], "戊")

  // 反例：0.8 秒的真停顿仍是乐句边界，不能跨。判据量的是休止起点到下一个起音的
  // 秒数，所以要把后面的起音真正推后，光改 durSec 不动 t 构不出长停顿。
  const long = targets.map((x, i) => (i >= 3 ? { ...x, t: x.t + 0.4 } : x))
  const q = planSlots(long, lines)
  assert.equal(q.stats.missing, 1, "0.8 秒停顿是乐句边界，借音不能跨")
  assert.ok(!q.slots.includes("丙"), "跨休止的那个字没有落点")
})

test("慢速（40 BPM）下同音高零缝的音仍写延音：判据用的是秒，不是四分音符个数", () => {
  // `dur` 是四分音符、`t` 是秒，两者不能直接相减。40 BPM 时一个四分音符＝1.5 s，
  // 按 `dur` 算「缝」会得出 1.5 − 1 ＝ 0.5 s 的假缝，延音链被误判成断链（26 首里只有
  // 一首踩到，因为都是 60 BPM 以上；低于 60 BPM 就会成批丢掉合法的 `-`）。
  const targets = [
    { t: 0, dur: 1, durSec: 1.5, isRest: false, pitch: "60", isAttack: true },
    { t: 1.5, dur: 1, durSec: 1.5, isRest: false, pitch: "60", isAttack: true },
  ]
  const plan = planSlots(targets, [{ start: 0.2, text: "甲", slots: ["甲"] }])
  assert.deepEqual(plan.slots, ["甲", "-"], "第二个音同音高、接着唱，该是延音而不是空槽")
  assert.equal(plan.stats.melisma, 1)
})

test("缺音的字留空槽时，总数要报出来（逐行告警只列前 8 行）", () => {
  // 10 行、每行 3 个字只有 1 个起音：逐行只列 8 条，但合计必须能看见。
  const targets = Array.from({ length: 10 }, (_, i) => [
    { t: i * 2, dur: 2, durSec: 2, isRest: false, pitch: "60", isAttack: true },
    { t: i * 2 + 1, dur: 0.5, durSec: 0.5, isRest: true },
  ]).flat()
  const lines = Array.from({ length: 10 }, (_, i) => ({ start: i * 2, text: "甲乙丙", slots: ["甲", "乙", "丙"] }))
  const plan = planSlots(targets, lines)
  assert.equal(plan.stats.missing, 20)
  assert.ok(plan.warnings[0].includes("有 20 个字"), plan.warnings.slice(0, 3).join("\n"))
  assert.equal(plan.stats.packed, 0, "一音两字的哨兵计数必须是 0")
})

test("日文注音：歌词槽写假名，汉字用 @down 小字挂在对应音上方，槽数不变", () => {
  const src = `H.title: 测试
H.signature: 1=C 4/4
H.tempo: 120

1 2 3 4 |
`
  const r = attachLyrics({
    source: src,
    lrc: "[00:00.00]横顔(よこがお)\n",
    downbeat: [0, 2],
  })
  assert.equal(r.ok, true, r.reason)
  assert.equal(r.report?.slots, 4)
  assert.deepEqual(lyricSlots(r.source), ["よ", "こ", "が", "お"], "谱面歌词行写假名")
  assert.ok(r.source.includes('@down({1}, @text("横", size=0.55em))'), "横 挂在 1 上")
  assert.ok(r.source.includes('@down({3}, @text("顔", size=0.55em))'), "顔 挂在 3 上")
  const errors = compileScore(r.source).diagnostics.filter((d: any) => d.severity === "error")
  assert.deepEqual(errors, [], "注入后仍编译无错")
  // 注音不能多占槽：占槽对象仍是 4 个
  assert.equal(slotBoxes(r.source).length, 4)
})

test("唱词表 words：每个有字的槽给出它那个音在原脚本里的起点，五线谱按偏移贴字", () => {
  const r = attachLyrics({ source: FLAT, lrc: LRC, downbeat: DOWNBEAT })
  assert.equal(r.ok, true, r.reason)
  const words = r.words ?? []
  const filled = lyricSlots(r.source).filter((s) => s !== "")
  assert.equal(words.length, filled.length, "表里的字数要等于 L: 行里非空的槽数（延音也算一个）")
  assert.deepEqual(words.map((w) => w.word), filled, "顺序一致")
  for (const w of words) {
    assert.match(FLAT.slice(w.at, w.at + 1), /[0-9]/, `偏移 ${w.at} 应落在一个音符数字上，实际是「${FLAT.slice(w.at, w.at + 1)}」`)
  }
  // 空小节（休止）不发字：偏移不许指到 `0`
  assert.ok(words.every((w) => FLAT[w.at] !== "0"), "休止不该进唱词表")
})

// ---- 补唱名（网页端「🎵 补唱名」＝ `--solfa`，规则见 lyrics.ts 的 `fillSolfa`）----

test("网页补唱名：没有 .lrc 也出一条唱名 L:，休止留空、绝对音高按 C 调取数", () => {
  const r = attachLyrics({ source: FLAT, downbeat: DOWNBEAT, solfa: true })
  assert.equal(r.ok, true, r.reason)
  assert.equal(r.report?.lines, 0, "没有歌词行也照跑")
  assert.equal(r.report?.solfaFilled, 14)
  assert.deepEqual(lyricSlots(r.source),
    ["do", "do", "do", "do", "re", "re", "re", "re", "mi", "", "mi", "do", "re", "mi", "fa"],
    "1=C 里 1=do、2=re、3=mi；休止那格留空，连音弧后半段不重复起音")
})

test("网页补唱名与配词同开：唱词和它的延音线一个字不动，只补没人唱的空槽", () => {
  const sparse = "[00:00.00]一二三四五六\n"
  const wordsOnly = attachLyrics({ source: FLAT, lrc: sparse, downbeat: DOWNBEAT })
  const withSolfa = attachLyrics({ source: FLAT, lrc: sparse, downbeat: DOWNBEAT, solfa: true })
  assert.equal(withSolfa.report?.solfaFilled, 5, "词占掉的槽不再补，只补后面 5 个空起的音")
  assert.deepEqual(lyricSlots(withSolfa.source),
    ["一", "二", "三", "四", "五", "-", "-", "-", "六", "", "mi", "do", "re", "mi", "fa"])
  const laid = lyricSlots(wordsOnly.source)
  const both = lyricSlots(withSolfa.source)
  laid.forEach((word, i) => {
    if (word === "") return
    assert.equal(both[i], word, `第 ${i} 格的真唱词「${word}」被改写了`)
  })
})

test("补唱名开关关掉时网页一行都不写：没有 .lrc 就退回原样", () => {
  const off = attachLyrics({ source: FLAT, downbeat: DOWNBEAT })
  assert.equal(off.ok, false)
  assert.match(off.reason ?? "", /没有带时间戳的行/)
  assert.equal(off.source, FLAT, "脚本原样")
  assert.doesNotMatch(off.source, /^L:/m)
})

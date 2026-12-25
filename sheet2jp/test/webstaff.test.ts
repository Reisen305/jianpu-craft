/**
 * 网页端「简谱脚本 → 五线谱」（`src/webstaff.ts`）的回归测试。
 *
 * 主显示走 `@jpfun/staff` 的 SVG 页面，同时保留 ABC 文本（回退 + 脚本选区映射底稿）。
 * `renderSource` 是带注入 `L:` 的脚本副本，只给 @jpfun/staff 排带词五线谱；
 * `words` 表仍按「音在脚本里的起点」贴给 ABC 回退路径——这里盯住：
 *   · 一一号对上：没字的音补 `_`，休止不占词；
 *   · 延音 `-` 原样写下去（abcjs 把它接到前一个字后面）；
 *   · 没传 `words` 时产物里一个字都不该多出来（存量五线谱不受扰动）；
 *   · @jpfun/staff 主路能出 SVG 页面、可点击音符盒子与页尺寸。
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { buildStaffSource, staffFromJp } from "../src/webstaff.ts"
import { fromJp } from "../src/fromjp.ts"
import { parseKey } from "../src/abc.ts"

const SRC = `H.title: 小测
@meter(4, 4)
@key(C4)
@tempo(120)

1 2 3 4 |
5 - 0 6 |
`

/** 音符 token 在脚本里的起点：按小节行的列位置算，免得数错 */
const row1 = SRC.indexOf("1 2 3 4 |")
const row2 = SRC.indexOf("5 - 0 6 |")
const noteAt = (row: number, col: number) => (row === 1 ? row1 : row2) + col

test("唱词按偏移贴到五线谱：休止不占词，没字的音补 _", () => {
  const r = staffFromJp(SRC, "", [
    { at: noteAt(1, 0), word: "你" },
    { at: noteAt(1, 2), word: "好" },
    { at: noteAt(2, 0), word: "哈" }, // 第二小节 `5 -`（增时线并进同一个音）
    { at: noteAt(2, 6), word: "喔" }, // 第二小节 `6`（前面的 `0` 是休止，不占词）
  ])
  assert.equal(r.error, undefined, JSON.stringify(r))
  const w = (r.abc ?? "").split("\n").filter((l) => l.startsWith("w:"))
  assert.equal(w.length, 1, `只该有一行唱词：\n${r.abc}`)
  assert.equal(w[0], "w: 你 好 _ _ 哈 喔", `词与音没对上：${w[0]}`)
})

test("没传唱词表时五线谱产物里不出现 w: 行", () => {
  const bare = staffFromJp(SRC, "")
  assert.ok((bare.abc ?? "").length > 0)
  assert.equal((bare.abc ?? "").split("\n").filter((l) => l.startsWith("w")).length, 0)
})

test("@jpfun/staff 主路返回 SVG 页面、页尺寸与可点击音符盒子", () => {
  const r = staffFromJp(SRC, "")
  assert.equal(r.error, undefined, JSON.stringify(r))
  assert.ok((r.svgPages?.length ?? 0) > 0, "应当生成至少一页 SVG")
  assert.match(r.svgPages?.[0] ?? "", /<svg[\s>]/)
  assert.ok((r.pageSizes?.[0]?.w ?? 0) > 0 && (r.pageSizes?.[0]?.h ?? 0) > 0)
  assert.ok((r.boxes?.length ?? 0) > 0, "应当收集到可点击的音符盒子")
  const page = r.pageSizes?.[0]
  for (const b of r.boxes ?? []) {
    assert.ok(b.w > 0 && b.h > 0, `盒子尺寸无效：${JSON.stringify(b)}`)
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= (page?.w ?? 0) + 1 && b.y + b.h <= (page?.h ?? 0) + 1,
      `盒子超出页面：${JSON.stringify(b)}`)
  }
})

test("renderSource 带 L: 时 @jpfun/staff 的 SVG 直接排出唱词", () => {
  const r = staffFromJp(VOICED, "", [], undefined, { renderSource: `${VOICED}L: 你 好 世 界 哈 _ 喔 呵\n` })
  assert.equal(r.error, undefined, JSON.stringify(r))
  assert.ok(r.svgPages?.[0]?.includes("你"), "SVG 里应当出现唱词文字")
})

// 脚本里烤着 `L:` 时走的是另一条路：jpfun 1.0.0 起每个槽是富文本 runs 而不是字符串
const VOICED = `H.title: 小测
@meter(4, 4)
@key(C4)
@tempo(120)

N(人声旋律): {
1 2 3 4 |
5 6 7 1' |
}
`

test("脚本自带的 L: 拼回文字，不是 [object Object]", () => {
  const r = staffFromJp(`${VOICED}L: 你 好 **世** 界\nL: 哈 @ 喔 呵\n`, "")
  assert.equal(r.error, undefined, JSON.stringify(r))
  const w = (r.abc ?? "").split("\n").filter((l) => l.startsWith("w:"))
  assert.ok(!r.abc?.includes("[object"), `槽没拼回文字：\n${r.abc}`)
  assert.equal(w[0], "w: 你 好 世 界 哈 _ 喔 呵", `词与音没对上：${w[0]}`)
})

test("L: 的跨槽词只占首槽，后面的音不串位", () => {
  // `{哈@@}` 覆盖三个槽：哈 / null / null，第四个音才是「喔」
  const r = staffFromJp(`${VOICED}L: {哈@@} 喔 呵\n`, "")
  assert.equal(r.error, undefined, JSON.stringify(r))
  const w = (r.abc ?? "").split("\n").filter((l) => l.startsWith("w:"))
  assert.equal(w[0], "w: 哈 _ _ 喔 呵 _ _ _", `跨槽后面的词串位了：${w[0]}`)
})

// ---- 调号：固定调脚本的 `1=` 恒为 C，真调在 `H.left: 原调` 与 key.lab 分段里 ----

const FIXED = `H.title: 小测
H.left: 原调 G
@meter(4, 4)
@key(C4)
@tempo(120)

1 2 3 4 |
5 6 7 1' |
2' 3' 4' 5' |
6' 7' 1'' 2'' |
`

const KEYS = {
  keySegs: [{ start: 0, key: parseKey("G", []) }, { start: 4, key: parseKey("Eb", []) }],
  downbeat: [0, 2, 4, 6, 8],
}

const midis = (src: string, keys?: typeof KEYS) =>
  fromJp(src, [], keys)?.voices.flatMap((v) => v.bars.flatMap((b) =>
    b.events.filter((e) => e.kind === "note").map((e) => e.midi)))

test("固定调脚本按 H.left 的「原调」出起始调号，音高不动", () => {
  const r = staffFromJp(FIXED, "")
  assert.equal(r.error, undefined, JSON.stringify(r))
  const abc = r.abc ?? ""
  assert.equal((abc.match(/^K:(.+)$/m) ?? [])[1], "G", abc)
  assert.equal((abc.match(/\[K:/g) ?? []).length, 0, abc)
  assert.deepEqual(midis(FIXED), midis(FIXED, KEYS), "换调号不该改音高")
})

test("固定调新谱头：H.left 显式头里的「调性」也出起始调号", () => {
  const src = `H.title: 新谱头\nH.left: {@key(C) @meter(4,4) @text("（调性 Eb）")}\n1 2 3 4 |\n5 6 7 1' |\n`
  const r = staffFromJp(src, "")
  assert.equal(r.error, undefined, JSON.stringify(r))
  assert.equal((r.abc ?? "").match(/^K:(.+)$/m)?.[1], "Eb", r.abc)
})

test("key.lab 的分段按小节线插 [K:]：起点 4s 落在第 3 小节", () => {
  const r = staffFromJp(FIXED, "", [], KEYS)
  assert.equal(r.error, undefined, JSON.stringify(r))
  const abc = r.abc ?? ""
  assert.equal((abc.match(/^K:(.+)$/m) ?? [])[1], "G", abc)
  assert.deepEqual(abc.match(/\[K:[^\]]+\]/g), ["[K:Eb]"], abc)
  assert.deepEqual(midis(FIXED, KEYS), midis(FIXED), "转调只改拼写，不改音高")
})

test("downbeat.lab 对不上小节数时只换起始调号，并给警告", () => {
  const r = staffFromJp(FIXED, "", [], { ...KEYS, downbeat: [0, 2] })
  assert.equal(r.error, undefined, JSON.stringify(r))
  assert.equal((r.abc?.match(/\[K:/g) ?? []).length, 0, r.abc)
  assert.ok(r.warnings?.some((w) => w.includes("对不上 downbeat.lab")), JSON.stringify(r.warnings))
})

test("首调脚本没有 H.left：keys 传了也一个字不动", () => {
  const movable = FIXED.replace("H.left: 原调 G\n", "")
  const bare = staffFromJp(movable, "")
  const fed = staffFromJp(movable, "", [], KEYS)
  assert.equal(fed.abc, bare.abc)
})

test("转调谱的 H.left 与 key.lab 起点对不上：只认 H.left，不按原调 lab 重拼", () => {
  // `·C大调` 那种另存的谱：H.left 换成 C，key.lab 还是原调的 F#
  const transposed = FIXED.replace("H.left: 原调 G", "H.left: 原调 C")
  const keys = { keySegs: [{ start: 0, key: parseKey("F#", []) }], downbeat: [0, 2, 4, 6, 8] }
  const bare = staffFromJp(transposed, "")
  const fed = staffFromJp(transposed, "", [], keys)
  assert.equal((bare.abc ?? "").match(/^K:(.+)$/m)?.[1], "C")
  assert.equal(fed.abc, bare.abc, "原调 lab 不该套到转调谱上")
})

test("固定调脚本交给 @jpfun/staff 前按实际调号改写字母音名与调号声明", () => {
  const score = fromJp(FIXED, [], KEYS)
  assert.ok(score)
  const transformed = buildStaffSource(FIXED, score, [])
  assert.ok(transformed, "固定调脚本应当被改写")
  assert.match(transformed.source, /@key\(G\)/)
  assert.match(transformed.source, /@key\(Eb\)/)
  assert.match(transformed.source, /\bG[#b]?\d\b/) // 字母音名带绝对八度
  const r = staffFromJp(FIXED, "", [], KEYS)
  assert.equal(r.error, undefined, JSON.stringify(r))
  assert.ok((r.svgPages?.length ?? 0) > 0)
  for (const box of r.boxes ?? []) {
    const token = FIXED.slice(box.sp[0], box.sp[1])
    assert.match(token, /^[#b]*[0-7][#b]*[,']*$/, `盒子应折回原数字谱 token，实际：${JSON.stringify(token)}`)
  }
})

test("调号已和脚本 1= 一致的首调脚本不做改写", () => {
  const r = staffFromJp(VOICED, "", [], undefined, {
    renderSource: `${VOICED}L: 你 好 世 界 哈 _ 喔 呵\n`,
  })
  assert.equal(r.error, undefined, JSON.stringify(r))
  assert.ok((r.svgPages?.length ?? 0) > 0)
})

test("N 块外的顶格 @rest(2) 纳入网格后，key.lab 转调能落到正确小节", () => {
  const src = `H.title: 顶格前奏
H.left: {@key(C) @meter(4,4) @text("（调性 D）")}
H.tempo: 60

@rest(2) |
N: {
1 2 3 4 |
5 6 7 1' |
}
`
  const warnings: string[] = []
  const score = fromJp(src, warnings, {
    keySegs: [{ start: 0, key: parseKey("D", []) }, { start: 4, key: parseKey("F", []) }],
    downbeat: [0, 4, 8],
  })
  assert.ok(score)
  assert.deepEqual(warnings, [])
  assert.deepEqual(score.voices[0].bars.map((b) => b.key.tonic), ["D", "F", "F"])
})

test("转调落在整小节休止上时，@key 插在休止小节起点而不是下一颗音前", () => {
  const src = `H.title: 休止转调
H.left: {@key(C) @meter(4,4) @text("（调性 D）")}
H.tempo: 60

1 2 3 4 |
@up({@rest(4)}, @mod("转F调")) |
5 6 7 1' |
`
  const warnings: string[] = []
  const score = fromJp(src, warnings, {
    keySegs: [{ start: 0, key: parseKey("D", []) }, { start: 4, key: parseKey("F", []) }],
    downbeat: [0, 4, 8],
  })
  assert.ok(score)
  assert.deepEqual(warnings, [])
  const transformed = buildStaffSource(src, score, [])
  assert.ok(transformed)
  assert.match(transformed.source, /\|\n@key\(F\) @up\(\{@rest\(4\)\}/)
})

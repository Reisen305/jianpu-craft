/**
 * 网页端和弦注入器：给**已经排好的 `.jp` 脚本**现挂/现摘和弦标记，盘上那份不动。
 *
 * 与生成期的分工
 * --------------
 * CLI 排版时手里有 ABC 小节模型和 `chord.lab` 时间线，和弦是**烤进脚本**的
 * （`@up({2'}, @chord("GM7"), @sec("前奏"))`）。网页编辑器拿到的只是盘上那段文本，
 * 换了和弦源（Tsumugi 重跑出的 `chord.lab`）就得整首重排才能看见结果。
 * 这里做的是反过来的事：先把脚本里已有的和弦标注摘掉，再按 `chord.lab` 现挂一遍，
 * 只在编译副本上改——textarea、盘上的 `score.jp` 一个字都不动。
 *
 * 判据与生成期一致
 * ----------------
 *   · 挂哪儿：本节第一个**发声**的音符；整小节只有休止时才挂到第一个休止
 *     （`jpfun-source.ts` 的 `attachIndex`）；
 *   · 什么时候算这节的和弦：`chord.lab` 段起点不晚于「本节起点 + 半小节」的最后一段
 *     （`jpfun-source.ts` 的 chordsByBar 循环）；
 *   · 小节网格：从脚本里数小节线、和 `downbeat.lab` 对齐，弱起与休止折叠的还原跟配词
 *     共用 `webbars.ts`——两边错开一小节的话，和弦会和唱词各说一套；
 *   · 写法：`@chord("Am")` 还是内置 `@text("Am", size=0.62em)`，跟随脚本原有风格；
 *   · 等音拼写（`D#` 还是 `Eb`）：按「这一小节所在调」重拼。给了 `keySegs`（`key.lab` 的分段）
 *     就与生成器逐字同判据，没给才从脚本里的转调标记倒推——那条边界差半小节，见 `keyAt`。
 *
 * 为什么是「重排实参」而不是「追加一个」
 * ------------------------------------
 * 同一个宿主再塞一层和弦会变成上下两排小字。被改写的 `@up`/`@down` 一次重排实参：
 * 和弦固定在花括号后的**第一个标注位**，其余标注原样搬到它后面。实测过顺序的意义：
 * `@up({5}, @chord("Am"), @sec("副歌"))` 里 `Am` 在 y=165.8、副歌在 152.3，
 * 换成 `@sec` 在前则两层上下对调（`Am` 到 151.7）——和生成器写的顺序必须一样。
 *
 * 编辑表
 * ------
 * 注入会改正文（不像配词只在尾部追加 `L:`），所以返回 `[{at, del, text}]`，
 * 编译结果的 `sourceSpan` 靠 `fromChorded` 折回编辑器原文，点谱面定位脚本才不会选错音。
 */
import { compileScore } from "jpfun"
import { pluginFunctions } from "./plugin.ts"
import { layoutNodes } from "./jpfun-layout.ts"
import { annotation, extendTokenEnd, isChordCall, scanCallSites, sourceUsesSugar, type CallSite } from "./jpfun-sugar.ts"
import { beatOf, buildBarGrid, findVoiceBlocks } from "./webbars.ts"
import { parseKey, type KeyInfo } from "./abc.ts"
import { respellChordSymbol } from "./jpfun-source.ts"
import type { ChordSegment } from "./labels.ts"
import { keyToAbc, parseLabRows } from "./labels.ts"

export type { ChordSegment }
/** `chord.lab` 文本 → 时间线：归一化与生成器同一家（`G#:maj`→`G#`），读文件的调用方（compile.mjs）从这里拿 */
export { parseChordLab } from "./labels.ts"

export interface WebChordInput {
  /** 谱面脚本（注入前） */
  source: string
  /** `chord.lab` 时间线；`mode="off"` 时可以不给 */
  chords?: ChordSegment[] | null
  /** `downbeat.lab` 每小节起点秒数；给不上就退回谱面速度映射 */
  downbeat?: number[] | null
  /**
   * 词行戳（秒）：lab 比小节线多一行时，网格拿它校验「头多一行 vs 末小节收口」（见 webbars.ts）。
   * 必须与配词传同一份，否则两边判决不同、和弦与唱词错一节。和弦时间线本身按 abcRow
   * 还原折叠小节数，不受这个判决影响；受影响的是调性网格（genBarStart）与 beatSec 的兜底。
   */
  lyricStamps?: number[] | null
  /**
   * `key.lab` 的分段调性（起点秒 + 调）：给了就按生成器同一套（段起点吸附小节线、按小节起点查调）
   * 重拼等音；不给就只从脚本里的转调标记倒推（差半小节的边界，见 `keyAt`）。
   * 与 `chords`／`downbeat` 一样传解析好的数：注入器只管判据，读文件留给调用方（`parseKeySegLab`）。
   */
  keySegs?: { start: number; key: KeyInfo }[] | null
  /** lab＝剥掉盘上已有的再按 `chord.lab` 现挂；off＝只剥不挂（预览「不显示和弦」） */
  mode?: "lab" | "off"
  /** 挂给哪个声部；缺省认人声块名，认不出就用第一个块 */
  voice?: string | null
  /** 写法：true＝短名 `@chord`，false＝内置 `@text(..., size=0.62em)`；缺省跟随脚本风格 */
  sugar?: boolean
}

/** 一次就地改写：原文偏移 `at` 处删掉 `del` 个字符，换成 `text` */
export interface ChordEdit {
  at: number
  del: number
  text: string
}

export interface WebChordReport {
  /** 挂给了哪个声部（单声部脚本没有块名时为空串） */
  voice: string
  anchor: "downbeat" | "tempo"
  /** 这个声部在谱面上的小节数 */
  bars: number
  /** `chord.lab` 里落到某小节起点的段数 */
  planned: number
  /** 真挂上去的个数（本节找不到可挂的音时不计入） */
  attached: number
  /** 脚本里原本烤着的和弦标注个数 */
  existing: number
  /** lab 有、谱面这一节找不到落点 */
  dropped: number
  warnings: string[]
}

export interface WebChordResult {
  source: string
  ok: boolean
  reason?: string
  report?: WebChordReport
  edits: ChordEdit[]
}

const isVocalName = (name: string) => /vocal|人声|主唱/i.test(name)

/** 这颗音在谱面上的宿主节点（`@up({5}, …)` 要钻进花括号里找） */
function temporalOf(ast: any): any {
  const find = (a: any, name: string): any => {
    if (a?.constructor?.name === name) return a
    for (const c of a?.children ?? []) { const f = find(c, name); if (f) return f }
    for (const m of a?.members ?? []) { const f = find(m, name); if (f) return f }
    return null
  }
  // 休止不发声音，但整小节只有休止时它仍是生成器的落点（`@up({@rest(8)}, @chord("Dm7"))`），
  // 所以找不到发声音就退回 `0`／`@rest`——退回后两者都要认，否则补出来的空小节会丢和弦
  return find(ast, "NoteNode") ?? find(ast, "RestNode")
}

/** 休止（裸 `0` 或整小节 `@rest(4)`）只当兜底落点 */
function isRestTemporal(n: any): boolean {
  return n?.constructor?.name === "RestNode" || n?.name === "0"
}

/**
 * 等音拼写用的调：优先 H.left 里的「调性 X」（旧稿写「原调 X」）；没有就取
 * H.left 显式头里的 `@key(X)`，再退回 `H.signature: 1=X`。
 * 固定调谱的 `1=` 恒为 C，照它拼写会把盘上的 `Db` 重挂成 `C#`；关系大小调调号相同，
 * 首调小调即便没有提示，用 `1=` 的关系大调也拼得出同一批音名。
 */
function keyOfScript(source: string): KeyInfo | null {
  const hint = /^H\.left:.*?(?:原调|调性)\s*([A-G][#b]?m?)/m.exec(source)?.[1]
  const leftKey = /^H\.left:\s*\{[^}]*@key\(([A-G][#b]?)\)/m.exec(source)?.[1]
  const sig = /^H\.signature:\s*1=([A-G][#b]?)/m.exec(source)?.[1]
  const raw = hint ?? leftKey ?? sig
  return raw ? parseKey(raw, []) : null
}

/** 双引号实参 → 文本（不是串就原样返回，交给调用方的正则判不掉） */
function quotedText(literal: string): string {
  if (!/^"(?:[^"\\]|\\.)*"$/.test(literal)) return literal
  try { return JSON.parse(literal) as string } catch { return literal }
}

/** 编辑表升序、互不重叠；同一点上「插入 + 删除」合并成一条替换 */
function mergeEdits(edits: ChordEdit[]): ChordEdit[] {
  const out: ChordEdit[] = []
  for (const e of [...edits].sort((a, b) => a.at - b.at || b.del - a.del)) {
    if (out.length > 0 && e.at < out[out.length - 1].at + out[out.length - 1].del) continue
    out.push({ at: e.at, del: e.del, text: e.text })
  }
  return out
}

function applyEdits(source: string, edits: ChordEdit[]): string {
  let out = source
  for (const e of [...edits].sort((a, b) => b.at - a.at))
    out = out.slice(0, e.at) + e.text + out.slice(e.at + e.del)
  return out
}

/** 注入后的偏移 → 原文偏移；落在改写进去的文本里就归到改写点 */
export function fromChorded(at: number, edits: ChordEdit[]): number {
  let shift = 0
  for (const e of edits) {
    const pos = e.at + shift
    if (at <= pos) break
    if (at < pos + e.text.length) return e.at
    shift += e.text.length - e.del
  }
  return at - shift
}

export function attachChords(input: WebChordInput): WebChordResult {
  const source = input.source
  const mode = input.mode ?? "lab"
  const fail = (reason: string): WebChordResult => ({ source, ok: false, reason, edits: [] })

  let compiled: ReturnType<typeof compileScore>
  try {
    compiled = compileScore(source, { functions: pluginFunctions })
  } catch (e: any) {
    return fail(`谱面当前编译不过，先修好语法再动和弦：${String(e?.message ?? e).slice(0, 160)}`)
  }

  // ---- 挂给哪个声部（小节线只数这个块里的，才不会把小节数算成两遍） ----
  const blocks = findVoiceBlocks(source)
  let target: { name: string; start: number; end: number } | null = null
  if (blocks.length > 0) {
    const wanted = input.voice?.trim()
    const hit = wanted
      ? blocks.find((b) => b.name === wanted) ?? blocks.find((b) => b.name.includes(wanted) || wanted.includes(b.name))
      : blocks.find((b) => isVocalName(b.name)) ?? blocks[0]
    if (!hit) return fail(`这首歌有 ${blocks.length} 个声部块，认不出哪个是人声`)
    target = hit
  }
  const inBlock = (offset: number) => !target || (offset > target.start && offset < target.end)

  const attachables = layoutNodes(compiled)
    .filter((o: any) => o.ast?.sourceSpan && temporalOf(o.ast) && Number.isFinite(beatOf(o.t)) && inBlock(o.ast.sourceSpan.start))
    .sort((a: any, b: any) => a.ast.sourceSpan.start - b.ast.sourceSpan.start)
  if (attachables.length === 0) return fail("谱面上找不到可挂和弦的音符")

  const grid = buildBarGrid({
    compiled, source, target, downbeat: input.downbeat ?? null,
    lastSlotBeat: Math.max(...attachables.map((o: any) => beatOf(o.t))),
    alignStamps: input.lyricStamps ?? null,
  })
  if (!grid) return fail("谱面里找不到小节线，挂不了和弦")

  // ---- 谱面小节线（不做休止折叠还原）：和弦的落点按这一份小节数来数 ----
  const barlines = layoutNodes(compiled)
    .filter((o: any) => o.ast?.constructor?.name === "BarNode" && o.ast?.sourceSpan && inBlock(o.ast.sourceSpan.start))
    .map((o: any) => ({ end: beatOf(o.t), at: o.ast.sourceSpan.start as number }))
    .filter((b: any) => Number.isFinite(b.end))
    .sort((a: any, b: any) => a.end - b.end)
  const barLines = barlines.map((b: any) => b.end)
  const atBar = (beat: number): number => {
    let k = 0
    for (; k < barLines.length && barLines[k] <= beat; k += 1);
    return k
  }
  /** 脚本里某个字符位置落在第几小节（数它前面的小节线，`||` 反复线不算） */
  const barAtOffset = (offset: number): number =>
    barlines.filter((b: any) => b.at <= offset).length

  // ---- 第 k 小节 ↔ `downbeat.lab` 的第几行：生成器按「ABC 小节序号↔行号」1:1 对时 ----
  // `@rest(n)` 把 n 个整小节静音折成谱面上的一节，谱面小节因此比 ABC 小节（也就是比
  // downbeat 行）少几个；按谱面小节数直接取 `lab[k]` 会把之后每一节都提前一行
  // （实测《第四十四次落日》126 节对 127 行：盘上第 1 节是 Em，按行号对会挂成 D/E，
  //  全库 96/228 首有这种折叠休止的前奏）。所以这里按拍长把折掉的小节数加回去。
  const headerQN = (() => {
    const m = /^H\.signature:\s*1=[A-G][#b]?\s+(\d+)\/(\d+)/m.exec(source)
      ?? /^H\.left:\s*\{[^}]*@meter\((\d+)\s*,\s*(\d+)\)/m.exec(source)
    return m ? (Number(m[1]) * 4) / Number(m[2]) : 0
  })()
  const meterRows = layoutNodes(compiled)
    .filter((o) => o.ast?.constructor?.name === "MeterNode" && Number.isFinite(beatOf(o.t)))
    .map((o) => ({ at: beatOf(o.t), qn: (Number(o.ast.numerator) * 4) / Number(o.ast.denominator) }))
    .filter((r) => r.qn > 0)
    .sort((a, b) => a.at - b.at)
  const qnAt = (beat: number): number => {
    let qn = headerQN
    for (const r of meterRows) if (r.at <= beat + 1e-9) qn = r.qn
    return qn
  }
  const abcRow = new Map<number, number>()
  let abcEnd = 0
  {
    let idx = 0
    let prev = 0
    for (let k = 0; k < barLines.length; k += 1) {
      abcRow.set(k, idx)
      const qn = qnAt(prev)
      idx += qn > 0 ? Math.max(1, Math.round((barLines[k] - prev) / qn)) : 1
      prev = barLines[k]
    }
    abcEnd = idx
  }
  const lab = grid.lab
  const lastSpan = lab && lab.length > 1 ? lab[lab.length - 1] - lab[lab.length - 2] : 0
  /** 第 i 个 ABC 小节的起点秒；超出 downbeat 覆盖范围按最后一段小节长度外推（同生成器） */
  const rowSec = (i: number): number | undefined => {
    if (!lab) return undefined
    if (i < lab.length) return lab[i]
    return lab[lab.length - 1] + (i - lab.length + 1) * lastSpan
  }
  // ---- 第 k 节：起点秒 + 下一个「ABC 小节」起点秒 ----
  // 容差要按 ABC 小节算，不能按谱面小节：`@rest(n)` 那一节在谱面上有 n 节那么长，
  // 生成器却只把「半节」当容差（downbeat 的行间距）。实测《第四十四次落日》第 1 节
  // 是 @rest(2)、起点 0.00s、下一行 downbeat 0.50s，和弦段 D/E 起在 0.48s：
  // 生成器算 0.48 > 0+0.25 判不进去（盘上第 1 节空），按谱面小节宽就成了 0.48 ≤ 1.49（多挂一个 D/E）。
  const barSpan = (k: number): { t: number; nt: number } | undefined => {
    if (k >= barLines.length) return undefined
    if (lab) {
      const i = abcRow.get(k) ?? k
      const t = rowSec(i)
      if (t === undefined) return undefined
      const nt = rowSec(i + 1)
      return { t, nt: nt !== undefined && nt > t ? nt : t }
    }
    const start = k === 0 ? 0 : barLines[k - 1]
    const t = grid.toSec(start)
    if (!Number.isFinite(t)) return undefined
    const qn = qnAt(start)
    const nt = grid.toSec(start + (qn > 0 ? qn : 1))
    return { t, nt: Number.isFinite(nt) && nt > t ? nt : t }
  }
  /** 谱面某一拍的秒数：先找它在谱面第几节，再按这一节跨的 ABC 小节数在 downbeat 行距里插值。
   *  转调标记的生效点要用这把连续的尺子量，不能只用小节号（见下 keyRows 的说明）。 */
  const startBeat = (k: number): number => (k <= 0 ? 0 : barLines[Math.min(k, barLines.length) - 1])
  const abcAt = (k: number): number => (k < barLines.length ? abcRow.get(k) ?? k : abcEnd)
  const beatSec = (beat: number): number => {
    if (barLines.length === 0) return 0
    const k = Math.min(atBar(beat), barLines.length - 1)
    const b0 = startBeat(k), b1 = barLines[k]
    const s0 = lab ? rowSec(abcAt(k)) ?? 0 : grid.toSec(b0)
    const s1 = lab ? rowSec(abcAt(k + 1)) ?? s0 : grid.toSec(b1)
    return b1 > b0 ? s0 + ((beat - b0) / (b1 - b0)) * (s1 - s0) : s0
  }
  // ---- chord.lab → 第几小节：段起点不晚于「本节起点 + 半小节」的最后一段 ----
  const timeline = mode === "lab" ? (input.chords ?? []).filter((c) => Number.isFinite(c.start) && c.symbol) : []
  const chordsByBar = new Map<number, string>()
  for (let k = 0; k < barLines.length; k += 1) {
    const span = barSpan(k)
    if (!span) break
    const tolerance = (span.nt - span.t) / 2
    let hit: string | null = null
    for (const c of timeline) {
      if (c.start <= span.t + tolerance) hit = c.symbol
      else break
    }
    if (hit) chordsByBar.set(k, hit)
  }

  // ---- 每节的落点：第一个发声的音；整小节只有休止时才用休止 ----
  const firstByBar = new Map<number, any>()
  for (const o of attachables as any[]) {
    const k = atBar(beatOf(o.t))
    const stored = firstByBar.get(k)
    if (!stored) { firstByBar.set(k, o); continue }
    if (isRestTemporal(temporalOf(stored.ast)) && !isRestTemporal(temporalOf(o.ast))) firstByBar.set(k, o)
  }

  const sites = scanCallSites(source)
  const chordSites = sites.filter((s) => isChordCall(source, s))
  const useSugar = input.sugar ?? sourceUsesSugar(source)
  const baseKey = keyOfScript(source)

  // ---- 有 `key.lab` 就照生成器那一套算调性，没有才从脚本里的转调标记倒推 ----
  // 生成器重拼等音用的是 `bar.key`，来自 `pickKey(keyRows, b.start)`（`fromlab.ts:372`）：
  // key.lab 的段起点先吸附到 50ms 内最近的小节线（`fromlab.ts:439`），再按**小节起点**查调。
  // 这里的「小节起点」是生成器自己的 beat.lab 网格（`grid.barStart`，弱起那节没有 downbeat 行、
  // 按拍长往前外推），**不是**和弦时间线用的 `downbeats[i]`：弱起曲两者整体差一节，实测《灰烬》
  // downbeat 第 98 行 224.569s 正是生成器第 99 节的头，按行号吸附会把 C# 调的边界提前一节，
  // 第 98 节的 Ab 就拼成了 G#。
  const genBarStart = (i: number): number | undefined => {
    if (!lab) return undefined
    const last = lab[lab.length - 1]
    const span = lab.length > 1 ? last - lab[lab.length - 2] : 0
    // 头折叠形态：生成器按 ABC 小节数（折掉的静音已数回去），与 lab 行 1:1；
    // grid.barStart 数的是谱面小节（含折叠），这里不能借用
    if (grid.headExtra > 0) {
      if (i < lab.length) return lab[i]
      return last + (i - lab.length + 1) * span
    }
    // lab 覆盖得住就交给 `grid.barStart`（弱起那节它按首小节拍长往前外推），超出部分才自己补
    if (grid.pickupBar ? i <= lab.length : i < lab.length) return grid.barStart(i)
    return last + (i - lab.length + (grid.pickupBar ? 0 : 1)) * span
  }
  const labKeyRows = (() => {
    if (!input.keySegs || !lab) return null
    const rows: { start: number; key: KeyInfo }[] = []
    for (const e of input.keySegs) {
      if (!Number.isFinite(e.start) || !e.key) continue
      let start = e.start
      for (let i = 0; i <= abcEnd; i += 1) {
        const b = genBarStart(i)
        // 取第一个满足容差的（＝较早那节），与生成器 `bars.find` 同判据
        if (b !== undefined && Math.abs(b - start) <= 0.05) { start = b; break }
      }
      rows.push({ start, key: e.key })
    }
    rows.sort((a, b) => a.start - b.start)
    return rows.length > 0 ? rows : null
  })()

  // 没有 key.lab 时只能从脚本倒推：转调标记烤成固定调的 `@mod("转Eb调")`、首调的 `@mod("1=Eb")` +
  // `@key(Eb4,…)`，关系大小调同调号，用标记里的「首调主音」查大调调号表即可与生成器同拼写。
  // 生效点取「标记那个音的秒数」而不是标记所在的小节：可见标记按的是**小节里第一个有调的音**
  // （jpfun-source.ts:610-617），小节开头是一段休止时（弱起、回扩后的边界都这样）标记印在第 k 节、
  // 第 k 节的和弦却按旧调拼。实测《Place》97 节、《半月亮 Halbmond》98 节、《灰烬》98 节盘上都是
  // 旧调拼写（D#、D#、Ab），按小节号换调会把这三处拼成新调；但反过来《たった、されど。》等 6 份
  // 又要求按小节号——两种写法在脚本里长得一模一样，差别只有 key.lab 能分。
  const keyRows: { at: number; bar: number; key: KeyInfo; fromMod: boolean }[] = []
  /** 标注挂在哪个音上：脚本里它前面最近的那个可挂对象 */
  const hostBeat = (offset: number): number => {
    let beat = -1
    for (const o of attachables as any[]) {
      if ((o.ast.sourceSpan.start as number) <= offset) beat = beatOf(o.t)
      else break
    }
    return beat
  }
  for (const s of sites) {
    if (!inBlock(s.start)) continue
    const first = s.args.length > 0 ? s.args[0].text : ""
    const isMod = s.name === "mod"
    const name = isMod
      ? (/转([A-G][#b]?)调/.exec(quotedText(first)) ?? /1=([A-G][#b]?)/.exec(quotedText(first)))?.[1]
      : s.name === "key" ? /^\s*([A-G][#b]?)\d/.exec(first)?.[1] : null
    if (!name) continue
    const bar = barAtOffset(s.start)
    const beat = hostBeat(s.start)
    keyRows.push({
      at: beat >= 0 ? beatSec(beat) : beatSec(startBeat(bar)),
      bar, key: parseKey(name, []), fromMod: isMod,
    })
  }
  // 首调一次转调同时写 `@key`（整行生效，位置在小节头）和 `@mod`（挂在触发的那个音上）：
  // 前者会把生效点提前到本小节头，与生成器的 bar.key 相反。同一小节两者都在时只留 @mod。
  const modBars = new Set(keyRows.filter((r) => r.fromMod).map((r) => r.bar))
  keyRows.sort((a, b) => a.at - b.at
    || (a.fromMod === b.fromMod ? 0 : a.fromMod ? 1 : -1)
    || a.bar - b.bar)
  const rowsAt = keyRows.filter((r) => r.fromMod || !modBars.has(r.bar))
  const keyAt = (bar: number): KeyInfo | null => {
    if (labKeyRows) {
      // 与生成器同一个查法：这一节第一个 ABC 小节在 beat.lab 网格里的起点秒，取不晚于它的最后一段调性
      const t = genBarStart(abcAt(bar))
      if (t !== undefined) {
        let hit = labKeyRows[0].key
        for (const r of labKeyRows) if (r.start <= t) hit = r.key
        return hit
      }
    }
    let key = baseKey
    const t = beatSec(startBeat(bar))
    for (const r of rowsAt) {
      if (r.at > t + 1e-9) break
      key = r.key
    }
    return key
  }

  const edits: ChordEdit[] = []
  /** 被改写的宿主调用：它们里面的旧和弦由宿主重排时一并处理，不再单独剥 */
  const rewrittenHosts = new Map<number, CallSite>()
  let attached = 0
  let dropped = 0

  /** 最内层包住这颗音、且第一个实参是 `{…}` 音宿主的 `@up`／`@down`（由内到外排） */
  const wrappersAround = (tokenStart: number, tokenEnd: number): CallSite[] =>
    sites
      .filter((s) => (s.name === "up" || s.name === "down")
        && s.args.length > 0 && s.args[0].text.startsWith("{")
        && s.args[0].from <= tokenStart && tokenEnd <= s.args[0].to)
      .sort((a, b) => b.start - a.start)

  for (const [bar, symbol] of [...chordsByBar.entries()].sort((a, b) => b[0] - a[0])) {
    const obj = firstByBar.get(bar)
    if (!obj) { chordsByBar.delete(bar); dropped += 1; continue }
    const note = temporalOf(obj.ast)
    const chordKey = keyAt(bar)
    const chordText = annotation("chord", chordKey ? respellChordSymbol(symbol, chordKey) : symbol, useSugar)
    // 和弦只在音**上方**堆，所以只能挂 `@up`：挂在 `@down` 的实参表里会沉到音下面
    // （实测注音音符 `5` 在 y=72.7，`@down({5}, @chord("C"))` 把 C 放到 y=83.1，
    //  生成器的 `@down({@up({5}, @chord("C"))}, @ruby("_x"))` 才是 y=53.9）。
    const tokenEnd = extendTokenEnd(source, note.sourceSpan.end)
    const around = wrappersAround(note.sourceSpan.start, tokenEnd)
    const up = around.find((s) => s.name === "up")
    if (up) {
      // 现成的 `@up` 宿主：花括号后面重排成「和弦 + 其余标注原样」
      const keep = up.args.slice(1).filter((a) =>
        !chordSites.some((c) => c.start >= a.from && c.start < a.to))
      const rebuilt = `, ${chordText}` +
        (keep.length > 0 ? `, ${keep.map((a) => source.slice(a.from, a.to)).join(", ")}` : "") + ")"
      // 覆写区从第一个实参的末尾（正对着原有的 `,`）起到右括号后一个字符，
      // 起点若再往后挪一格就会把那个逗号留下，拼出 `@up({3},, @chord("C"))` 这种编译不过的残串
      edits.push({ at: up.args[0].to, del: up.close + 1 - up.args[0].to, text: rebuilt })
      rewrittenHosts.set(up.start, up)
    } else {
      // 没有 `@up`：把音本身（外面那层 `@down` 的音宿主也算「本身」）包一层新的 `@up`
      const holder = around[0]?.args[0]
      const from = holder?.from ?? note.sourceSpan.start
      const to = holder ? holder.to : tokenEnd
      edits.push({ at: from, del: to - from, text: `@up({${source.slice(from, to)}}, ${chordText})` })
    }
    attached += 1
  }

  // ---- 剥：剩下的旧和弦标注整段摘掉（连带一个分隔符，别留下 `@up({5}, )` 这种残串） ----
  const insideRewritten = (c: CallSite) =>
    [...rewrittenHosts.values()].some((h) => c.start > h.start && c.start < h.close)
  const stripOne = (from: number, to: number) => edits.push({ at: from, del: to - from, text: "" })
  for (const c of chordSites) {
    if (insideRewritten(c)) continue
    const before = source.slice(Math.max(0, c.start - 2), c.start)
    const after = source.slice(c.close + 1, c.close + 3)
    if (before === ", ") stripOne(c.start - 2, c.close + 1)
    else if (after === ", ") stripOne(c.start, c.close + 3)
    else stripOne(c.start, c.close + 1)
  }

  const merged = mergeEdits(edits)
  const built = applyEdits(source, merged)
  const report: WebChordReport = {
    voice: target?.name ?? "", anchor: grid.lab ? "downbeat" : "tempo",
    bars: barLines.length, planned: chordsByBar.size, attached, existing: chordSites.length, dropped,
    warnings: !grid.lab && timeline.length > 0
      ? [`没有可用的 downbeat.lab，小节按谱面速度折算（${barLines.length} 小节），和弦可能与音频差几小节`]
      : [],
  }
  if (built === source) return { source, ok: true, edits: [], report }

  // 自检：重编译一遍，小节线和音符一个都不能少，否则原样交回
  let checked: ReturnType<typeof compileScore>
  try {
    checked = compileScore(built, { functions: pluginFunctions })
  } catch (e: any) {
    return fail(`挂完和弦编译不过（${String(e?.message ?? e).slice(0, 120)}），已按原样交回`)
  }
  // 自检要在改写后的坐标里数，`inBlock` 用的是改写前的声部块边界，插进去的字符
  // 会把后面的偏移整体推后——按原边界数会把尾部小节/音符当成丢了（实测 4→2、15→9）。
  // 全文计数与坐标无关，够用来把「剪断脚本」这类事故挡在门外。
  const count = (c: ReturnType<typeof compileScore>) => ({
    bars: layoutNodes(c).filter((o: any) => o.ast?.constructor?.name === "BarNode").length,
    notes: layoutNodes(c).filter((o: any) => o.ast && temporalOf(o.ast)).length,
  })
  const before = count(compiled)
  const after = count(checked)
  if (before.bars !== after.bars || before.notes !== after.notes) {
    return fail(`改写后小节线或音符数变了（小节 ${before.bars}→${after.bars}、音符 ${before.notes}→${after.notes}），已按原样交回`)
  }
  return { source: built, ok: true, edits: merged, report }
}

/** `key.lab` 文本 → 分段调性（起点秒 + 调），喂给 `attachChords` 的 `keySegs`。
 *  坏行（认不出的调名、非数字起点）丢掉：宁可少一段按前一个调拼，也别把整首的拼写带跑。 */
export function parseKeySegLab(text: string): { start: number; key: KeyInfo }[] {
  const out: { start: number; key: KeyInfo }[] = []
  for (const e of parseLabRows(text)) {
    const name = keyToAbc(e)
    if (name && Number.isFinite(e.start)) out.push({ start: e.start, key: parseKey(name, []) })
  }
  return out
}

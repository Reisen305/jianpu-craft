/**
 * 网页端歌词通道：给**已经排好的 `.jp` 脚本**就地补上 `L:` 歌词行。
 *
 * 与 CLI 的分工
 * -------------
 * CLI（`--lyrics`）在排版时就知道每个音落在第几小节第几个事件，配词顺手写在渲染层；
 * 网页编辑器拿到的只是一段 `.jp` 文本（可能是转写产物，也可能是手工改过的），
 * 所以这里反过来做：先让 jpFun 把这段脚本编译一遍，从编译结果里取「谱面真正发槽的节点」，
 * 再把词写回文本。取槽用的判据与 CLI 完全一致（占槽 ⇔ 该对象有 `ports.lyric`），
 * 两边同一个槽序列，不会出现「网页里看到的词和 PNG 上的词错位」。
 *
 * 为什么必须把裸小节包进 `N: { }`
 * -------------------------------
 * `L:` 只认它前面最近的 voice 节点（jpFun `functions/voice` 的 deSugarRelation）。
 * 存量产物的谱面是裸小节（没有 `N:`），末尾追加 `L:` 会直接抛
 * `E_LYRICS_WITHOUT_VOICE_NOTES`（2026-10-28 实测《星愿》产物脚本）。所以单声部的
 * flat 脚本要包起来，包起来之后谱面断行不再由空行决定，得把原来的空行换成显式 `@br()`。
 * 空行本身留在块里不影响版面（实测「留空行」与「删空行」逐槽 x/y 完全相同），
 * 所以这里只追加字符、不删任何东西——编译结果的 sourceSpan 才能靠插入表逐字反查回原文。
 * 补 `@br()` 只补在「非空行且下一行是空行」处：给空行自己也补一次会断成两行，
 * 实测《星愿》493 个音符横向跑位。只包结构不配词时，539／734／661 个槽的 x/y 一动不动。
 * 配上歌词之后谱面确实会重排（system 提前断行、下面各段下移）：歌词文字参与宽度计算，
 * 这是 jpFun 的固有行为，CLI 那份产物「加 L: 前／后」的对照一模一样，不是网页路径的问题。
 *
 * 时间锚点
 * --------
 * `.lrc` 只有行级时间戳，配词要的是「每行歌词圈住哪些音」，所以需要秒数：
 *   · 首选歌曲目录里的 `downbeat.lab`（每小节真实起点，CLI 用的同一份地基）；
 *     用它的前提是小节线数与 lab 行数相等——手工增删过小节就不等了。
 *     行数为「小节数−1」时是弱起：lab 只从第一个完整小节记起，谱面首小节没有 downbeat，
 *     这时每条小节线要往前取一行（否则整首歌的词挪后一小节）。
 *   · 对不上就退回谱面自己的速度映射（`H.tempo` / `@tempo` 折算拍→秒），
 *     报告里写清用的是哪一种，不假装两边一样。
 *
 * 与 CLI 逐槽一致还靠两条谱面读法（2026-10-28 实测三首歌，同一份谱 0 差异）：
 *   · 休止按音符编号判（`0` 就是休止），不能用 playback 的 note-on 反推——
 *     连音弧的后半段不发 note-on，那样《星愿》9 个、《没那么简单》10 个唱词会被丢；
 *   · 时值仍以四分音符为 1（与模型的 `ev.dur` 同单位），并且要算上增时线：
 *     槽自己的 `T` 只有音符那一段，`3 -` 得算 2 拍，取「下一个槽的拍数 − 本槽的拍数」；
 *   · 音高取编译结果的 `resolvedMidi`（＝模型的 `ev.midi`）——「字优先落在换音高的音上」
 *     这条规则两边要用同一个音高口径，否则同一份谱网页和 CLI 会配出不同的词。
 */
import { compileScore, ErrorDiagnostic } from "jpfun"
import { pluginFunctions } from "./plugin.ts"
import { layoutNodes } from "./jpfun-layout.ts"
import { annotation, extendTokenEnd, isRubyCall, scanCallSites, sourceUsesSugar, type CallSite } from "./jpfun-sugar.ts"
import { beatOf, buildBarGrid, findVoiceBlocks, type VoiceBlock } from "./webbars.ts"
import {
  applyLineModes, attachAudioDeltas, decodeLrc, lyricLineKey, parseKanaLab, parseLrc, planSlots,
  pullSectionsToPickup, pickupSounding, renderLyricLine, slotsFromFragment, lyricSlotSpans,
  lyricRowFits, importLyricLines,
  type AudioLineRow, type LyricLine, type LyricLineModes,
} from "./lyrics.ts"

export {
  applyLineModes, attachAudioDeltas, decodeLrc, lyricLineKey, parseKanaLab, parseLrc, renderLyricLine,
  slotsFromFragment, lyricSlotSpans, importLyricLines,
}
export type { AudioLineRow, LyricLine, LyricLineModes, ImportLinesResult } from "./lyrics.ts"
export { parseLyricModes, type LyricLineMode } from "./lyrics.ts"

export interface WebLyricInput {
  /** 谱面脚本（未注入歌词） */
  source: string
  /** `.lrc` 原文（调用方用 decodeLrc 解好码）。开着「🎵 补唱名」时可以不给 */
  lrc?: string | null
  /** `kana.lab` 原文：汉字读音（`.lrc` 没写括号注音时兜底），可选 */
  kana?: string | null
  /** 每小节真实起点秒数（downbeat.lab）；给不上就退回速度映射 */
  downbeat?: number[] | null
  /** `structure.lab` 的段落起点（与 downbeat 同一时钟）；只在锚点确实是 downbeat 时生效 */
  sections?: { t: number; label: string }[] | null
  /** 指定配词的声部名；缺省自动认人声 */
  voice?: string | null
  /**
   * 词行状态表（`.lyric-lines.json`）：`skip` 的行不进配词、`fixed` 的行用存下来的槽。
   * 键由 `lyricLineKey` 算，所以 `.lrc` 里增删句子不会让状态挪到别的句子上。
   */
  lineModes?: LyricLineModes | null
  /**
   * 谱面上已经有 `L:` 时先剥掉再配（「重新固化」用）。
   * 默认 false——预览时不覆盖盘上已固化的唱词，剥掉重插会让插入表对不上编辑器原文。
   */
  replace?: boolean
  /**
   * 补唱名（十二音）：配完词还空着的起音槽按音高写唱名，同口气的延音写 `-`，休止留空。
   * 网页的「🎵 补唱名」开关走这一条；没有 `.lrc` 时整条 `L:` 就全是唱名。
   */
  solfa?: boolean
  /**
   * `melody_vocal.lab` 的时间区间（起止秒）。
   * 「完整单旋律」是 Vocal+Ins 合并的一条线，只有落在这些区间里的音能分到歌词；
   * 前奏/间奏/尾奏的器乐音只占空槽——否则词会从第一个器乐音开始、整首往后错。
   */
  vocalSpans?: [number, number][] | null
}

export interface WebLyricReport {
  /** 配给了哪个声部 */
  voice: string
  /** 秒数锚点的来源：downbeat＝真实小节秒数，tempo＝谱面速度映射 */
  anchor: "downbeat" | "tempo"
  bars: number
  lines: number
  /** 写进 `L:` 的槽数（＝谱面真正发槽的节点数） */
  slots: number
  exact: number
  melisma: number
  overflow: number
  packed: number
  /** 字多音少、往后借了同一乐句后面音的行数（不跨休止） */
  borrowed: number
  unmatched: number
  /** 字多音少、同一乐句里借不到音，只能留空槽的字数（谱面缺音） */
  missing: number
  /** 一个字都没配上的歌词行数所在时间窗提示 */
  warnings: string[]
  /** 每行歌词第一处落字的槽：网页编辑器在谱面上标「第 N 行」就钉在这里 */
  lineMarks: WebLyricMark[]
  /** 每一行 `.lrc`（含被跳过的）：网页的词行面板就按这张表列 */
  rows: WebLyricRow[]
  /** 真正参与配词的段落分界数（structure.lab 且锚点用 downbeat 时） */
  sections: number
  /** `solfa` 开时补进空槽的唱名格数（延音 `-` 不计）；没开／没补到 0 */
  solfaFilled: number
}

/** 词行面板里的一行 */
export interface WebLyricRow {
  /** 词行状态表的键：`百分秒|清洗后的行文本` */
  key: string
  /** `.lrc` 的起唱秒（不是第一个字实际落到的时间，那是 `lineMarks.t`） */
  t: number
  text: string
  /** `auto`＝按 `.lrc` 自动分；`skip`＝这句不唱；`fixed`＝用状态表里存的那份槽 */
  mode: "auto" | "skip" | "fixed"
  /** 进配词的槽（跳过的行给的是「取消跳过 would 用」的那份） */
  slots: string[]
  /** 实际摊到音上的槽，含补的拖音与空槽；跳过的行没有 */
  laid?: string[]
}

export interface WebLyricMark {
  /** 歌词行号（1 基，与 warnings 里的「歌词第 N 行」同一套编号） */
  line: number
  /** 本行第一个字的起唱秒数 */
  t: number
  /** 本行歌词原文（编辑器做悬停提示） */
  text: string
  /** 该槽在**配词输入脚本**里的偏移（注入前、八度偏移后）；compile.mjs 再折回编辑器坐标 */
  at: number
}

export interface Insertion {
  /** 原文偏移：在这之前插入了 len 个字符 */
  at: number
  len: number
}

/** 一个唱词落在谱面音符上的位置：`at` 是该音在**配词输入脚本**（注入前）里的起点偏移 */
export interface LyricWord {
  at: number
  word: string
}

export interface WebLyricResult {
  /** 注入后的脚本；失败时＝原文 */
  source: string
  ok: boolean
  reason?: string
  report?: WebLyricReport
  /** 原文 → 注入后的插入表，编译结果的 sourceSpan 要靠它反查回编辑器里的原文 */
  insertions: Insertion[]
  /**
   * 每个槽的唱词 + 它在**未注入歌词的脚本**里的音位置。
   * 五线谱那条链故意编译的是没注入 `L:` 的脚本（`staff.map` 的跨度要能对回编辑器原文），
   * 所以唱词不能靠脚本里的 `L:` 传过去——compile.mjs 拿这张表按偏移把字贴回五线谱，拼成 `w:` 行。
   */
  words?: LyricWord[]
}

/** `downbeat.lab` → 每小节起点秒数（第一个字段就是秒数，其余字段忽略；空行跳过） */
export function parseDownbeatLab(text: string): number[] {
  const out: number[] = []
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === "") continue // 文件末尾的换行不算一行，否则 `Number("")` 会混进一个 0
    const v = Number(line.trim().split(/\s+/)[0])
    if (Number.isFinite(v)) out.push(v)
  }
  return out
}

/** `structure.lab` → 段落起点（与 downbeat.lab 同一时钟）；相邻同名段合并到真正的切换点（同 CLI） */
export function parseStructureLab(text: string): { t: number; label: string }[] {
  const out: { t: number; label: string }[] = []
  for (const line of text.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 3) continue
    const t = Number(parts[0])
    if (!Number.isFinite(t)) continue
    if (out.length > 0 && out[out.length - 1].label === parts[2]) continue
    out.push({ t, label: parts[2] })
  }
  return out
}

/** 注入后的偏移 → 原文偏移；落在插入进去的文本里就归到插入点 */
export function fromAugmented(at: number, insertions: Insertion[]): number {
  let shift = 0
  for (const ins of insertions) {
    const pos = ins.at + shift
    if (at <= pos) break
    if (at < pos + ins.len) return ins.at
    shift += ins.len
  }
  return at - shift
}

/** 等长替换（网页端八度偏移）：把原文 [start,end) 换成 text */
export interface SourceEdit {
  start: number
  end: number
  text: string
}

/** 改写后脚本的偏移 → 原文偏移：落在被替换那段里按比例折算（整段正好映射回原区间） */
export function fromEdited(at: number, edits: SourceEdit[]): number {
  let delta = 0
  for (const e of edits) {
    const start = e.start + delta
    if (at <= start) break
    if (at < start + e.text.length) {
      const origLen = e.end - e.start
      return e.start + Math.min(origLen, Math.round(((at - start) / e.text.length) * origLen))
    }
    delta += e.text.length - (e.end - e.start)
  }
  return at - delta
}

/** 一个音符 token 的八度上下移：数字简谱增减尾部逗号/撇号，字母音名改绝对八度。
 *  其余写法（`@note(...)`、后置升降号）不猜，返回 null 让调用方计入 skipped。 */
function shiftOctaveToken(text: string, shift: number): string | null {
  const jianpu = /^([#b]*[1-7][#b]*)([,']*)$/.exec(text)
  if (jianpu) {
    // 记谱八度 = 撇号数 − 逗号数；整体加减后再按正负写回
    const n = (jianpu[2].match(/'/g)?.length ?? 0) - (jianpu[2].match(/,/g)?.length ?? 0) + shift
    if (n > 6 || n < -6) return null
    return jianpu[1] + (n >= 0 ? "'".repeat(n) : ",".repeat(-n))
  }
  const letter = /^([A-G][#b]*)(-?\d+)$/.exec(text)
  if (letter) {
    const octave = Number(letter[2]) + shift
    if (octave < -1 || octave > 9) return null
    return `${letter[1]}${octave}`
  }
  return null
}

/**
 * 网页端「手动八度偏移」：把整首谱的音符上下移若干八度，只改预览副本，textarea 一个字不动。
 * 休止/隐形占位/节拍记号没有八度，跳过；不认识的写法不猜，计入 skipped 由界面提示。
 * 与 CLI `--octave-shift` 的效果相同（写出来的简谱上下移），但不需要模型数据。
 */
export function applyOctaveShift(source: string, shift: number): {
  source: string
  edits: SourceEdit[]
  skipped: number
} {
  if (!Number.isInteger(shift) || shift === 0) return { source, edits: [], skipped: 0 }
  let compiled: ReturnType<typeof compileScore>
  try {
    compiled = compileScore(source, { functions: pluginFunctions })
  } catch {
    return { source, edits: [], skipped: 0 }
  }
  const edits: SourceEdit[] = []
  let skipped = 0
  // 用 lowering 里的音符节点，而不是 layout 对象：`@up({#5,.@t18}, @text(...))` 这类
  // 带标注的音符在版面上是 UpFunction，内层音符没有自己的布局对象；只看版面会漏掉它，
  // 八度只移一半、连音弧两端的音高就对不上了（实测《星愿》+1 时 250.37s 被拆成两音）
  const nodes = [...(compiled as any).lowering.astToTemporal.values()].flat() as any[]
  for (const node of nodes) {
    if (node.ast?.constructor?.name !== "NoteNode" || !node.ast.sourceSpan) continue
    if (/^[089]$/.test(String(node.ast.name ?? ""))) continue
    const { start, end } = node.ast.sourceSpan
    const text = source.slice(start, end)
    const next = shiftOctaveToken(text, shift)
    if (next === null) { skipped += 1; continue }
    if (next !== text) edits.push({ start, end, text: next })
  }
  let built = source
  for (const e of [...edits].sort((a, b) => b.start - a.start)) {
    built = built.slice(0, e.start) + e.text + built.slice(e.end)
  }
  return { source: built, edits, skipped }
}

const isVocalName = (name: string) => /vocal|人声|主唱/i.test(name)

/**
 * 找一个占槽对象「真正唱出来的那个音符」：音符槽的 ast 就是 NoteFunction，
 * 和弦／段落标注写成 `@up({b2//@t2}, @text("Fm7"))`，音符在里面的花括号里。
 */
function noteOf(ast: any): any {
  if (ast?.constructor?.name === "NoteNode") return ast
  for (const child of ast?.children ?? []) {
    const found = noteOf(child)
    if (found) return found
  }
  for (const member of ast?.members ?? []) {
    const found = noteOf(member)
    if (found) return found
  }
  return null
}

/**
 * 延音槽（增时线 `-`）判据。上游 `eb622ba3`「歌词支持一字多音」起，
 * `DashTemporalNode.finalizeLayout` 也发 `ports.lyric`，一个 `5 - -` 从 1 个占槽对象变成 3 个。
 * 0.8.0 不给延音发端口，这个判据对整份谱恒为 false。
 */
function isDashSlot(o: any): boolean {
  return String(o?.ast?.constructor?.name ?? "").startsWith("Dash")
}

/** 组内尾部「没被反斜杠转义的 `@`」个数（`\\@` 的 `@` 是覆盖位，`\@` 的是字面 at 号） */
function trailingCover(inner: string): { body: string; cover: number } {
  let end = inner.length
  while (end > 0 && inner[end - 1] === "@") {
    let bs = 0
    for (let k = end - 2; k >= 0 && inner[k] === "\\"; k -= 1) bs += 1
    if (bs % 2 === 1) break
    end -= 1
  }
  return { body: inner.slice(0, end), cover: inner.length - end }
}

/**
 * 给**已经写好 `L:` 的脚本**补延音覆盖位：编译一遍谱面，把每个声部块里的延音端口折回它
 * 前面那个唱音端口，再按折出来的个数在对应 `{…}` 词尾补 `@`。
 *
 * CLI 排版时按「一个唱出来的音＝一个槽」摊词（`jpfun-source.ts` 的 `chunkSlots`），写完脚本
 * 再走这一步，就不用把延音统计塞进小节生成、折空小节、多声部补齐那 6 个推送点里——
 * 判据（占槽 ⇔ 有 `ports.lyric`，延音 ⇔ `Dash*`）与网页 `attachLyrics` 用的是同一套。
 *
 * 只在「这一行 `L:` 的分组数＝该声部块真正发槽的唱音数」时改写；对不上就原样交回，
 * 宁可留旧写法，也不要把词挪到别的音上。从最后一行往前替换，前面的偏移不受长度变化影响。
 */
export function applyDashCoverage(source: string): { source: string; added: number } {
  let compiled: ReturnType<typeof compileScore>
  try {
    compiled = compileScore(source, { functions: pluginFunctions })
  } catch {
    return { source, added: 0 } // 语法本来就不过：交给后面的渲染流程报错，这里不猜
  }
  const ports = layoutNodes(compiled).filter(
    (o: any) => o.ports && "lyric" in o.ports && o.ast?.sourceSpan,
  )
  if (ports.length === 0) return { source, added: 0 }
  const blocks = findVoiceBlocks(source)

  const lines = [...source.matchAll(/^[ \t]*L(?:\([^)]*\))?:[ \t]*([^\n]*)/gm)]
  let out = source
  let added = 0
  for (let k = lines.length - 1; k >= 0; k -= 1) {
    const contentStart = lines[k].index + lines[k][0].length - lines[k][1].length
    const owner = blocks.filter((b) => b.start < contentStart).pop() ?? null
    // 单声部裸小节（没有 `N:` 块）时 `L:` 认的是全文的 voice 节点，端口不按块筛
    const own = owner
      ? ports.filter((o: any) => o.ast.sourceSpan.start > owner.start && o.ast.sourceSpan.start < owner.end)
      : ports
    const cover: number[] = []
    for (const o of own as any[]) {
      if (isDashSlot(o)) {
        if (cover.length) cover[cover.length - 1] += 1
        continue
      }
      cover.push(0)
    }
    const frags = [...lines[k][1].matchAll(/\{((?:[^}\\]|\\.)*)\}/g)]
    if (frags.length !== cover.length) continue
    let text = lines[k][1]
    for (let j = frags.length - 1; j >= 0; j -= 1) {
      const want = cover[j]
      const { body, cover: has } = trailingCover(frags[j][1])
      if (has === want) continue
      const at = contentStart + frags[j].index
      out = out.slice(0, at) + `{${body}${"@".repeat(want)}}` + out.slice(at + frags[j][0].length)
      added += Math.abs(want - has)
    }
  }
  return { source: out, added }
}

/**
 * 休止判定：看音符本身的编号，`0` 就是休止。
 * 不能用 playback 的 note-on 反推——连音弧的后半段（`@t2` 那种）不发 note-on，
 * 实测《星愿》9 个、《没那么简单》10 个带 @t 的音会被误判成休止，整句往后错一格。
 */
function slotIsRest(ast: any): boolean {
  const note = noteOf(ast)
  return !note || String(note.name) === "0"
}

/** 谱面写法上的升降（+1 升号／-1 降号／0 本位）：补唱名时定黑音拼法用；休止没有 */
function slotWrittenAcc(ast: any): number | undefined {
  const note = noteOf(ast)
  if (!note || String(note.name) === "0") return undefined
  const acc = String(note.acc ?? "")
  return acc.includes("b") ? -1 : acc.includes("#") ? 1 : 0
}

/**
 * 音高标识，给 `planSlots` 认「连续同音高的碎音」用。写音高（音级＋升降＋八度）而不是
 * `resolvedMidi`：和弦标注 `@up({1//@t2}, @text("Dm"))` 那种槽的 ast 是 UpFunction，
 * 外层对象上没有 `resolvedMidi`（实测《没那么简单》145 个发声槽），只有里层的音符节点上
 * 才有音级/八度，取外层会让整行退回老算法。休止返回 undefined。
 */
function slotPitch(o: any): string | undefined {
  const note = noteOf(o?.ast)
  return note && String(note.name) !== "0" ? `${note.octave ?? 0}|${note.acc ?? ""}|${note.name}` : undefined
}

/** 一行歌词的行尾插入点：跳过行尾空白，插在换行符之前 */
function lineEnd(source: string, index: number): number {
  let i = index
  while (i < source.length && source[i] !== "\n") i += 1
  let j = i
  while (j > 0 && /\s/.test(source[j - 1]) && source[j - 1] !== "\n") j -= 1
  return j === 0 ? i : j
}

/** 包含某偏移的行的起点 */
function lineStart(source: string, index: number): number {
  const nl = source.lastIndexOf("\n", index - 1)
  return nl < 0 ? 0 : nl + 1
}

/**
 * 剥掉谱面上的 `L:` 歌词行（「解除固化」与重新固化的第一步）。
 * 只删整行；注音的 `@down(…)` 包在音符外面，要另走 `stripRubyMarks`。
 * 行数变化会让后面的偏移整体前移，所以返回原文坐标给调用方对照。
 */
export function stripLyricLines(source: string): string {
  return source.split("\n").filter((line) => !/^\s*L[(\s:]/.test(line)).join("\n")
}

/** 一处注音包裹：`@down({音…}, @ruby("漢"))`，老谱上是展开写法 `@text("漢", size=0.55em)` */
interface RubyWrapper {
  /** 整个 `@down(…)` 调用 */
  site: CallSite
  /** 第一个实参 `{音…}` 的区间（含花括号） */
  host: { from: number; to: number }
}

/**
 * 扫出谱面上已有的注音包裹。走 `scanCallSites` 的词法扫描而不是正则：宿主里可能还嵌着
 * `@up({…}, @chord("G#m7(9)"))`，`[^{}]*?` 那类写法会在嵌套花括号上提前截断
 * （实测手工剥《横顔》84 处只剥掉 67 处）。只认「宿主＋一个注音」这两个实参的写法——
 * 生成器（`jpfun-source.ts`）与网页固化都只写这一种。
 */
function rubyWrappers(source: string): RubyWrapper[] {
  const sites = scanCallSites(source)
  const rubies = sites.filter((s) => isRubyCall(s))
  const out: RubyWrapper[] = []
  for (const s of sites) {
    if (s.name !== "down" || s.args.length !== 2) continue
    const host = s.args[0]
    if (!host.text.startsWith("{") || !host.text.endsWith("}")) continue
    if (!rubies.some((c) => c.start === s.args[1].from && c.close + 1 === s.args[1].to)) continue
    out.push({ site: s, host })
  }
  return out
}

/**
 * 剥掉注音包裹，把 `@down({音…}, @ruby("漢"))` 还原成音本身（「解除固化」「关掉注音」用）。
 * 双层也剥干净：旧版幂等守卫漏判时写出过 `@down({@down({7,}, …)/}, …)`，
 * 每轮只换最外层那些包裹，换进来的宿主文本里若还有包裹，下一轮接着剥。
 * 每轮至少剥掉一处，所以一定会停。
 */
export function stripRubyMarks(source: string): { source: string; removed: number } {
  let text = source
  let removed = 0
  for (;;) {
    const wrappers = rubyWrappers(text)
    if (wrappers.length === 0) return { source: text, removed }
    const outer = wrappers
      .filter((w) => !wrappers.some((v) => v.site.start < w.site.start && w.site.close < v.site.close))
      .sort((a, b) => a.site.start - b.site.start)
    let built = ""
    let prev = 0
    for (const w of outer) {
      built += text.slice(prev, w.site.start) + text.slice(w.host.from + 1, w.host.to - 1)
      prev = w.site.close + 1
    }
    text = built + text.slice(prev)
    removed += outer.length
  }
}

/**
 * 给脚本配歌词。全程只读脚本、只追加文本，任何一步不成立都原样返回并说明原因——
 * 网页里这一步失败不该让谱面渲染不出来。
 */
export function attachLyrics(input: WebLyricInput): WebLyricResult {
  let source = input.source
  const fail = (reason: string): WebLyricResult => ({ source, ok: false, reason, insertions: [] })

  // 盘上已经固化过词：预览按原样（`L:` 就是真相），重新固化才剥掉重配。
  // 剥掉之后偏移会整体前移，`insertions` 对的是剥后的脚本——所以这条只给落盘那条链用。
  if (/^\s*L[(\s:]/m.test(source)) {
    if (!input.replace) return fail("谱面里已经有 L: 歌词行，网页不重复配词")
    source = stripLyricLines(source)
  }
  const kana = input.kana?.trim() ? parseKanaLab(input.kana) : undefined
  // 只补唱名时可以没有 `.lrc`：那条路 `lines` 是空的，`planSlots` 把整条 `L:` 按起音填唱名
  const solfa = input.solfa === true
  const parsed = input.lrc?.trim() ? parseLrc(input.lrc, kana) : []
  if (parsed.length === 0 && !solfa) return fail("歌词文件里没有带时间戳的行")
  // 词行状态盖在 `.lrc` 的解析结果上：跳过的行整个摘掉，固定的行换成人工摊好的槽
  const lines = applyLineModes(parsed, input.lineModes)
  if (lines.length === 0 && !solfa) return fail("词行状态表把每一行都标成了不注入")

  let compiled: ReturnType<typeof compileScore>
  try {
    compiled = compileScore(source, { functions: pluginFunctions })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return fail(`谱面当前编译不过，先修好语法再配词：${message.slice(0, 160)}`)
  }

  // ---- 谱面真正发槽的节点（判据与 CLI 一致：有 ports.lyric 才占槽） ----
  const slotNodes = layoutNodes(compiled).filter(
    (o: any) => o.ports && "lyric" in o.ports && o.ast?.sourceSpan,
  )
  if (slotNodes.length === 0) return fail("谱面上没有占歌词槽的音符")

  // ---- 配给哪个声部 ----
  const blocks = findVoiceBlocks(source)
  const inBlock = (offset: number, b: VoiceBlock) => offset > b.start && offset < b.end
  let target: VoiceBlock | null = null
  let slots = slotNodes
  if (blocks.length > 0) {
    const wanted = input.voice?.trim()
    const hit = wanted
      ? blocks.find((b) => b.name === wanted) ?? blocks.find((b) => b.name.includes(wanted) || wanted.includes(b.name))
      : blocks.find((b) => isVocalName(b.name)) ?? (blocks.length === 1 ? blocks[0] : null)
    if (!hit) {
      return fail(`这首歌有 ${blocks.length} 个声部块，认不出哪个是人声（${blocks.map((b) => b.name || "无名").join("、")}）`)
    }
    target = hit
    slots = slotNodes.filter((o: any) => inBlock(o.ast.sourceSpan.start, hit))
    if (slots.length === 0) return fail(`声部「${hit.name}」里没有占歌词槽的音符`)
  }

  // ---- 延音槽折回它前面的音 ----
  // 新版引擎给每个 `-` 也发一个 lyric 端口，摊字的数学仍然「一个唱出来的音＝一个槽」，
  // 所以把延音槽从 slots 里摘掉、只记下它盖了几个位；写 `L:` 时在前一个词的词尾补同样
  // 个数的 `@`（grammar.md：花括号末尾每加一个 `@` 多覆盖一个槽位并与首位置左对齐）。
  // 0.8.0 不发延音端口 → coverage 全 0，`L:` 与折回前逐字节相同。
  const coverage: number[] = []
  {
    const sung: typeof slots = []
    for (const o of slots as any[]) {
      if (isDashSlot(o)) {
        // 前面没有音可挂的延音槽（理论上出现在声部块开头）丢掉，不产生 `@`
        if (coverage.length) coverage[coverage.length - 1] += 1
        continue
      }
      sung.push(o)
      coverage.push(0)
    }
    slots = sung
  }

  // 配词区间：第一个音符所在的行 → 最后一个音符所在的行，再往下延伸还在写小节的行
  // （末尾可能还有只挂增时线或指令的行，`}` 必须落在整段乐句之后，否则后面的小节会掉出声部块）
  const regionStart = lineStart(source, (slots[0] as any).ast.sourceSpan.start)
  let regionEnd = lineEnd(source, (slots[slots.length - 1] as any).ast.sourceSpan.end)
  for (;;) {
    const nl = source.indexOf("\n", regionEnd)
    if (nl < 0) break
    const nextNl = source.indexOf("\n", nl + 1)
    const row = source.slice(nl + 1, nextNl < 0 ? source.length : nextNl).trim()
    if (row === "" || !row.includes("|")) break
    regionEnd = lineEnd(source, nl + 1)
  }

  // ---- 小节网格：小节线还原、downbeat 对齐、拍→秒（与和弦注入共用同一套判据，见 webbars.ts） ----
  const lastSlotBeat = slots.length ? beatOf((slots[slots.length - 1] as any).t) : 0
  const labRaw = input.downbeat && input.downbeat.length > 0 ? input.downbeat : null
  const grid = buildBarGrid({ compiled, source, target, downbeat: labRaw, lastSlotBeat,
    alignStamps: lines.map((l) => l.start) })
  if (!grid) return fail("谱面里找不到小节线，配不了歌词")
  const { plan, barEnds, lab, pickupBar, headExtra, expandedRests, barStart, toSec, secPerBeat, atBar } = grid

  // 延音线后半段只占槽、不重新起音：playback 里只有起音有 note-on
  const attackBeats = new Set<number>()
  for (const e of plan.events as any[]) {
    if (e.kind === "note-on") attackBeats.add(Math.round(beatOf(e.at) * 1e6) / 1e6)
  }
  // ---- 补唱名要的绝对音高：拍 → MIDI ----
  // 槽对象上的 `resolvedMidi` 只有裸音符才有，`@up({#1}, @chord("G#m7"))` 包起来的音外层是
  // UpFunction、拿不到（实测《graduation》244 槽里只有 179 个有）。playback 的 note-on 带 `midi`，
  // 两种写法都覆盖，且两边同拍的值 100% 一致（《graduation》《告白予行練習》《没那么简单》三首
  // 共有 876 个 both 槽，0 处不符），所以优先用 playback，`resolvedMidi` 兜同拍没有 note-on 的音。
  // 同一拍多条 note-on（真和弦）取第一条：唱名认的是这条唱的那颗音。
  const midiByBeat = new Map<number, number>()
  for (const e of plan.events as any[]) {
    if (e.kind !== "note-on") continue
    if (target && !(e.sourceSpans ?? []).some((s: any) => s && inBlock(s.start, target))) continue
    const b = Math.round(beatOf(e.at) * 1e6) / 1e6
    if (!midiByBeat.has(b)) midiByBeat.set(b, Math.round(Number(e.midi)))
  }
  /** 这个槽唱到的绝对音高：playback 按拍取，取不到再用槽自己的 `resolvedMidi` */
  const slotMidi = (o: any, beat: number): number | undefined =>
    midiByBeat.get(beat) ?? (Number.isFinite(o.resolvedMidi) ? Math.round(o.resolvedMidi) : undefined)
  // 但「有 note-on」不等于「该领一个字」。jpFun 的 @tie 只在同轨、同音高、时间连续时合并发声，
  // 换音高的连音线（转音）playback 照样在尾端发 note-on，上面那条判据会把尾端当成新起音、抢走一个字。
  // 改成和 fromjp 读同一份 TieLayoutAttachment 端点表：弧线盖到的音一律不算起音。
  // 按「拍」认领，不按对象身份——`@up({5@t2}, …)` 这种包进装饰函数的音符，占歌词槽的是外层对象，
  // 连音线端点却是内层节点，实测两份谱里 12 对端点只有 2 对能和槽对象对上（比拍数会漏掉后半段）。
  // 取「弧线段」而不是「尾端那一点」：一条弧连首尾两端（`@tie(首, 尾)`）时，中间那个音根本不在端点表里，
  // 只认端点会漏它——它既不算首也不算尾，照样抢走一个字。中间那段和尾端一样只是延长。
  // 每对靠前那端的拍是弧首，人工在这里重新起了一句，`pickWords` 就不许把它
  // 当成「同音高碎音」让给前一格（否则连音线首会被写成延长线，字顺延到后面的音上）。
  // 连成链时（`@tie(a,b)` + `@tie(b,c)`）b 是后一段的弧首，但落在前一段弧线里：按后半段处理，不领字。
  // 只认目标声部块里的端点：两个声部在小节里同拍，别的声部有延音不代表这个声部这拍不起音。
  const tieArcs: { from: number; to: number }[] = []
  for (const attachment of ((compiled as any).lowering?.attachments ?? []) as any[]) {
    if (attachment?.constructor?.name !== "TieLayoutAttachment") continue
    const points: any[] = attachment.endPoints ?? []
    for (let i = 0; i + 1 < points.length; i += 1) {
      const a = points[i], b2 = points[i + 1]
      if (!a || !b2) continue
      const from = Math.round(Math.min(beatOf(a.t), beatOf(b2.t)) * 1e6) / 1e6
      const to = Math.round(Math.max(beatOf(a.t), beatOf(b2.t)) * 1e6) / 1e6
      if (target && !inBlock(from <= beatOf(a.t) ? a.ast?.sourceSpan?.start ?? -1 : b2.ast?.sourceSpan?.start ?? -1, target)) continue
      tieArcs.push({ from, to })
    }
  }
  /** 弧线里（不含弧首）的拍：尾端和弧线下压到的中间音都算，它们只延长、不起音 */
  const inTieArc = (beat: number) => tieArcs.some((arc) => beat > arc.from + 1e-9 && beat <= arc.to + 1e-9)
  const tieHeadBeats = new Set(tieArcs.map((arc) => arc.from))
  for (const beat of tieHeadBeats) if (inTieArc(beat)) tieHeadBeats.delete(beat)


  // ---- 摊词用的时间轴 ----
  // 起点换成秒（歌词窗口按秒比较），时值用「下一个槽的拍数 − 本槽的拍数」：
  // 谱面上的增时线（`5 - -`）不占槽，所以槽自己的 `T` 只是音符那一段，
  // 用下一个槽的位置才等于 CLI 模型里「增时线并进前一个音」之后的完整时值——
  // 摊字按这个时值加权（字多音少／音多字少时决定哪个音拿几个字），单位也和模型一样取四分音符。
  const beats = slots.map((o: any) => beatOf(o.t))
  // 完整单旋律：器乐段的音不能分到歌词。按 melody_vocal.lab 的区间把不在人声里的音当休止
  // （仍占一个空槽，但不能领字）。CLI 路径在 fromlab.ts 里用 `singable` 标记，这里是网页预览。
  const vocalSpans = input.vocalSpans?.length
    ? [...input.vocalSpans].sort((a, b) => a[0] - b[0])
    : null
  const singableAt = vocalSpans
    ? (sec: number) => {
        for (const [s, e] of vocalSpans) {
          if (sec < s - 0.05) return false
          if (sec < e + 0.05) return true
        }
        return false
      }
    : null
  const targets = slots.map((o: any, i: number) => {
    const next = i + 1 < beats.length ? beats[i + 1] - beats[i] : beatOf(o.T)
    const qn = Math.max(0.0625, next)
    const b = Math.round(beats[i] * 1e6) / 1e6
    const isRest = slotIsRest(o.ast) || (singableAt ? !singableAt(toSec(beats[i])) : false)
    return {
      t: toSec(beats[i]),
      dur: qn,
      // 同一个时值的秒数：走 toSec（有 downbeat 时是小节内插值），延音链的「零缝」判据要用它
      durSec: toSec(beats[i] + qn) - toSec(beats[i]),
      isRest,
      pitch: slotPitch(o),
      midi: slotMidi(o, b),
      writtenAcc: slotWrittenAcc(o.ast),
      isAttack: isRest || (attackBeats.has(b) && !inTieArc(b)),
      tieHead: tieHeadBeats.has(b),
    }
  })
  // 段落分界只在 downbeat 时钟上可用：structure.lab 与 downbeat.lab 来自同一份分析。
  // 边界压在小节线上而唱词在弱起上时先回扩（与 CLI/fromlab 走同一条规则，两边数字必须一致）。
  const sectionStarts = lab && input.sections?.length
    ? pullSectionsToPickup(
        input.sections.filter((s) => Number.isFinite(s.t)),
        {
          sounding: pickupSounding(targets),
          bars: barEnds.map((_: number, k: number) => {
            const start = barStart(k) ?? 0
            const end = (k + 1 < barEnds.length ? barStart(k + 1) : undefined) ?? toSec(barEnds[k])
            const qn = barEnds[k] - (k > 0 ? barEnds[k - 1] : 0)
            return { start, end, secPerQN: qn > 0 && end > start ? (end - start) / qn : 0.5 }
          }),
        },
        lines.map((l) => l.start),
      ).map((s) => s.t)
    : undefined
  const planned = planSlots(targets, lines, { sectionStarts, solfa })
  if (planned.slots.every((s) => s === "")) return fail(`${lines.length} 行歌词一个字都没配上（歌词时间与谱面对不上）`)

  // 每行第一处落字的槽：编辑器的「行号」标记、以及用户按报告里的「第 N 行」定位，
  // 都得有个谱面位置。`-` 是延音，不算落字；一行只记一次（detail 已按槽序排列）。
  const marks = new Map<number, WebLyricMark>()
  planned.detail.forEach((d, i) => {
    if (!d || d.word === "-" || marks.has(d.line)) return
    marks.set(d.line, {
      line: d.line + 1,
      t: Math.round(targets[i].t * 100) / 100,
      text: lines[d.line]?.text ?? "",
      at: (slots[i] as any).ast.sourceSpan.start,
    })
  })
  const lineMarks = [...marks.values()].sort((a, b) => a.line - b.line)

  // ---- 词行面板要的清单 ----
  // 每一行 `.lrc` 都要出现（连被跳过的也列出来），否则跳过的行没有地方改回去。
  // `lines` 是盖完状态的有效行，下标与 `parsed` 靠 effective 对上；
  // `laid` 是这一行实际摊到音上的槽（自动补的拖音、空槽都在里面），固化之后想核对「谱上到底是什么」看它。
  const effective = new Map<number, number>()
  parsed.forEach((l, i) => {
    if (input.lineModes?.[lyricLineKey(l)]?.mode !== "skip") effective.set(i, effective.size)
  })
  const laid: string[][] = [...effective.values()].map(() => [])
  planned.detail.forEach((d, i) => {
    if (d) (laid[d.line] ??= []).push(planned.slots[i])
  })
  const rows: WebLyricRow[] = parsed.map((l, i) => {
    const key = lyricLineKey(l)
    const j = effective.get(i)
    return {
      key,
      t: Math.round(l.start * 100) / 100,
      text: l.text,
      mode: input.lineModes?.[key]?.mode ?? "auto",
      slots: j === undefined ? l.slots : lines[j].slots,
      laid: j === undefined ? undefined : laid[j],
    }
  })

  // 与 `renderLyricLine` 同一套分组转义（组内只有 `\` 与 `}` 要转义），只是词尾多写 `@` 盖住延音槽
  const lyricText = planned.slots
    .map((slot, i) => {
      const text = slot.replace(/[\\}]/g, (c) => "\\" + c)
      // 实测（main 构建 parseLyric）：一个分组固定发 1＋尾部 `@` 个数 个槽，空正文也一样
      // （`{}`=1、`{@}`=2、`{a@@}`=3），所以空槽不多写也不少写，统一按 cover 补 `@`
      return `{${text}${"@".repeat(coverage[i] ?? 0)}}`
    })
    .join(" ")

  // ---- 汉字注音：歌词槽写假名，原字用 @down 小字挂在对应音符上方 ----
  // @down 折进宿主音符，一个谱面音符仍只发一个歌词槽（CLI 路径同一套写法）；
  // 包整个音 token（含 `/`、`.` 这些后缀），外面已有的 @up / 连音标注留在原地。
  // 上一次固化已经包过的音跳过：再包一层不会把字缩小（两层都是 9.9px），而是把同一个汉字
  // 印两遍、上下错开 12.06px（实测《横顔》重固化 84 → 163 处）。
  const rubySpans: { start: number; end: number; mark: string }[] = []
  let rubyKept = 0
  // 判「包过」看宿主区间盖不盖得住这颗音，不能拿 sourceSpan 的右端点逐字比对：
  // `7,/` 的 sourceSpan 只到 `7,`，后面隔着 `/` 才是 `}`，旧守卫因此整批漏判。
  const existingRuby = rubyWrappers(source)
  planned.ruby.forEach((mark, i) => {
    if (!mark) return
    const span = noteOf((slots[i] as any).ast)?.sourceSpan
    if (!span) return
    if (existingRuby.some((w) => w.host.from <= span.start && span.end <= w.host.to)) {
      rubyKept += 1
      return
    }
    rubySpans.push({ start: span.start, end: extendTokenEnd(source, span.end), mark })
  })

  // 五线谱用的唱词表：每个槽的唱词 + 它那个音在**未注入歌词的脚本**里的起点。
  // 五线谱编译的始终是没 `L:` 的那一份（`staff.map` 的跨度要能对回编辑器原文），
  // 字就只能按偏移从这张表贴过去；延音 `-` 也留着，`toabc` 会写成 ABC 的连字符。
  const words: LyricWord[] = []
  planned.slots.forEach((slot, i) => {
    const span = noteOf((slots[i] as any).ast)?.sourceSpan ?? (slots[i] as any).ast.sourceSpan
    if (!span) return
    // 器乐音（完整单旋律的 Ins 段）在五线谱 `w:` 里写 `*`：写 `_` 会把前一个词延到间奏/尾奏，
    // 唱词就和 Vocal 组对不上了（CLI 路径由 toabc 读 ev.singable 做同一件事）
    const instrumental = singableAt ? !singableAt(targets[i].t) : false
    if (!slot && !instrumental) return
    words.push({ at: span.start, word: slot || "*" })
  })

  // ---- 写回文本 ----
  // 只在行首、行尾插字符串，原有字符一个都不动、也不删空行：
  // 这样编译结果里的 sourceSpan 能靠插入表逐字反查回编辑器里的原文（光标定位、点击跳播都靠它）
  const chunks = new Map<number, string[]>()
  const add = (at: number, text: string) => {
    const list = chunks.get(at)
    if (list) list.push(text)
    else chunks.set(at, [text])
  }
  /** 同一偏移上要排在已有插入之前的（注音的右括号必须先于 `@br()`／块尾） */
  const addFirst = (at: number, text: string) => {
    const list = chunks.get(at)
    if (list) list.unshift(text)
    else chunks.set(at, [text])
  }
  if (target) {
    add(target.end + 1, `\nL: ${lyricText}`)
  } else {
    add(regionStart, "N: {\n")
    const rows: { start: number; at: number; breakHere: boolean }[] = []
    let cursor = regionStart
    for (;;) {
      const nl = source.indexOf("\n", cursor)
      const rowEnd = nl < 0 ? source.length : nl
      const nextNl = nl < 0 ? -1 : source.indexOf("\n", nl + 1)
      const row = source.slice(cursor, rowEnd)
      const nextRow = nl < 0 ? "" : source.slice(nl + 1, nextNl < 0 ? source.length : nextNl)
      rows.push({
        start: cursor,
        at: lineEnd(source, rowEnd),
        breakHere: row.trim() !== "" && nextRow.trim() === "",
      })
      if (rowEnd >= regionEnd) break
      cursor = rowEnd + 1
    }
    // 块内空行不产生谱面行（实测与删掉空行逐槽 x/y 完全相同），原来靠空行断的 system 换成显式 @br()。
    // 只在「非空行 + 下一行是空行」处补一次：给空行自己也补会断成两行，实测《星愿》493 个音符横向跑位。
    // 最后一行不补——那后面只是文件尾的空行。
    for (let i = 0; i + 1 < rows.length; i += 1) {
      if (rows[i].breakHere) add(rows[i].at, " @br()")
    }
    // 唱词比音符宽的那几行要单独成行：jpFun 不折行，一行摊到的列距（版心 730 ÷ 槽数）容不下
    // 最挤那一对相邻词时，它把整行等比压缩，音符跟着词一起叠（《Mystic Mysty Lake》固定调 A4
    // 实测带词后音符叠 3 对、唱词叠 55 对）。整行都是汉字／假名的行由 `lyricRowFits` 放行。
    // 判据与生成器共用；这里只加断行、不动已有断行，也不碰音符那边的行数——追加字符才保得住
    // sourceSpan 反查表，改行数会把网页的断行结果和「📌 固化」写盘的写法错开。
    const rowSlots: string[][] = rows.map(() => [])
    let r2 = 0
    for (let i = 0; i < planned.slots.length && i < slots.length; i += 1) {
      const text = planned.slots[i]
      if (!text) continue
      const span = noteOf((slots[i] as any).ast)?.sourceSpan ?? (slots[i] as any).ast.sourceSpan
      if (!span || span.start < rows[0].start) continue
      while (r2 + 1 < rows.length && span.start >= rows[r2 + 1].start) r2 += 1
      rowSlots[r2].push(text)
    }
    const cur: string[] = [] // 当前谱面行已经装下的唱词槽
    for (let i = 0; i + 1 < rows.length; i += 1) {
      if (rows[i].breakHere || rows[i + 1].breakHere) { cur.length = 0; continue } // 空行已经断开了
      for (const s of rowSlots[i]) cur.push(s)
      if (!lyricRowFits(cur.concat(rowSlots[i + 1]))) {
        add(rows[i].at, " @br()")
        cur.length = 0
      }
    }
    add(regionEnd, `}\nL: ${lyricText}\n`)
  }
  // 注音：开括号排在块头之后（同一偏移先有 `N: {`），闭括号排在该偏移已有插入之前
  // （`@br()`／块尾 `}` 都得在音符外面）
  // 写法跟着这份脚本原来的风格走：盘上用短名（@ruby）就继续用短名，用内置 @text 就照旧
  const useSugar = sourceUsesSugar(source)
  for (const r of rubySpans) {
    add(r.start, "@down({")
    addFirst(r.end, `}, ${annotation("ruby", r.mark, useSugar)})`)
  }
  const insertions: Insertion[] = []
  let built = ""
  let prev = 0
  for (const at of [...chunks.keys()].sort((a, b) => a - b)) {
    const text = (chunks.get(at) ?? []).join("")
    built += source.slice(prev, at) + text
    insertions.push({ at, len: text.length })
    prev = at
  }
  built += source.slice(prev)

  // 自检：注入后的脚本必须照样编译得过、目标声部的占槽数不变，否则宁可退回原样
  // ——网页里配词失败不该让谱面渲染不出来，也不该悄悄改变音符的排布
  let checked: ReturnType<typeof compileScore>
  try {
    checked = compileScore(built, { functions: pluginFunctions })
  } catch (error) {
    return fail(`注入歌词后编译失败，已保持原样：${(error instanceof Error ? error.message : String(error)).slice(0, 160)}`)
  }
  const hardErrors = checked.diagnostics.filter((d) => d instanceof ErrorDiagnostic)
  if (hardErrors.length > 0) {
    return fail(`注入歌词后谱面报错（${String(hardErrors[0].message ?? "").slice(0, 120)}），已保持原样`)
  }
  // 多声部只该数目标声部那几个槽：注入后偏移整体后移，先靠插入表映射回原文坐标再判归属。
  // 延音槽不参与比对——它已经被 `@` 折回前一个音，两边的「唱出来的音数」才该相等
  const slotsAfter = layoutNodes(checked).filter((o: any) => o.ports && "lyric" in o.ports && o.ast?.sourceSpan
    && !isDashSlot(o)
    && (!target || inBlock(fromAugmented(o.ast.sourceSpan.start, insertions), target))).length

  const fixedCount = rows.filter((r) => r.mode === "fixed").length
  const report: WebLyricReport = {
    voice: target?.name ?? "",
    anchor: lab ? "downbeat" : "tempo",
    bars: barEnds.length,
    lines: lines.length,
    slots: planned.slots.length,
    exact: planned.stats.exact,
    melisma: planned.stats.melisma,
    overflow: planned.stats.overflow,
    packed: planned.stats.packed,
    borrowed: planned.stats.borrowed,
    unmatched: planned.stats.unmatched,
    missing: planned.stats.missing,
    lineMarks,
    rows,
    sections: sectionStarts?.length ?? 0,
    solfaFilled: planned.solfaFilled,
    warnings: [
      ...planned.warnings,
      ...(parsed.length > lines.length
        ? [`词行状态表跳过了 ${parsed.length - lines.length} 行（${parsed.length} 行里只唱 ${lines.length} 行）`]
        : []),
      ...(fixedCount > 0 ? [`词行状态表固定了 ${fixedCount} 行的摊法`] : []),
      ...(rubyKept > 0
        ? [`${rubyKept} 个音已经有注音小字（上次固化写进谱面的），这次没有重复包裹`]
        : []),
      ...(expandedRests
        ? [`谱面把整小节静音折成 @rest，按拍长还原成 ${barEnds.length} 小节后与 downbeat.lab 对上`]
        : []),
      ...(pickupBar
        ? [`谱面首小节是弱起（downbeat.lab 的第一行是第一个完整小节），各小节起点已按 lab 往前错一位`]
        : []),
      ...(headExtra
        ? [`开头 @rest 把整小节静音折成一条小节线，downbeat.lab 在头多一行，各小节起点已按 lab 往后错一位`]
        : []),
      ...(labRaw && !lab
        ? [`小节数与 downbeat.lab 对不上（谱面 ${barEnds.length}／lab ${labRaw.length}），改按谱面自己的速度配词`]
        : []),
      ...(slotsAfter !== planned.slots.length
        ? [`注入后谱面占槽变成 ${slotsAfter}，与配词的 ${planned.slots.length} 不等，歌词可能有槽被引擎丢弃`]
        : []),
    ],
  }
  return { source: built, ok: true, report, insertions, words }
}

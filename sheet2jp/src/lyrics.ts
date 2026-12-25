/**
 * 歌词通道：把 .lrc 的文本切成「每个音符一个槽」，供 jpFun 的 `L:` 使用。
 *
 * 为什么不需要逐字时间戳（2026-10-28 实测 jpFun 的槽规则）
 * ----------------------------------------------------------
 * jpFun 的歌词按**音符顺序**发槽：第 i 个槽落在第 i 个音符上，槽多了被**静默丢弃**
 * （0 诊断），槽少了后面的音就没词。所以要做的不是字↔音的时间对齐，而是把每行歌词
 * 切成「刚好等于该行音符数」的槽：
 *
 *   · 汉字／假名一字一槽；ASCII 词按空格与连字符分槽
 *   · `{-}` 延音槽（一个词唱好几个音，谱面上是词下面那根短横）
 *   · `{}` 空槽——休止也占一个槽，不给空槽后面整行会错位（裸 `@` 也是空槽）
 *   · `{你好}` 两个字符挤进**一个**槽（一个音唱两字），不是跨音连音
 *
 * 时间只用来决定「哪一行歌词覆盖哪些音」，锚点是每小节自己的起止秒数（downbeat 实测），
 * 逐小节一段，所以自由速度（rubato）不会累积漂移。
 *
 * 哪些谱面节点占槽（2026-10-28 读 jpfun/functions/voice/index.js 的 VoiceLyricsAttachment
 * 并 dump 编译产物验证：占槽 = 该节点 `ports.lyric` 存在，只有 NoteTemporalNode 发布它）：
 *   · 音符 `1`、写在谱面上的休止 `0 - -` → 各占 1 槽
 *   · 增时线 `-`、小节线、`@meter`/`@tie`/`@key` 等指令 → 不占槽
 *   · `@rest(n)`（整段空小节折叠）→ 不占槽
 * 所以槽序列只能由渲染层在真正发出音符 token 的那一刻收集，不能按模型事件数推算。
 */
import type { AbcBar, AbcVoice } from "./abc.ts"

const TIME_TAG = /\[(\d+):(\d+(?:\.\d+)?)\]/g
/**
 * 增强型 LRC 的**逐字**时间戳 `<00:12.30>`。LRCLIB/LRCGET 的数据模型里带着
 * `has_word_synced_lyrics`，说明这种文件确实存在；它不吃「[...]」这一套清理，
 * 一旦喂进来整串尖括号会变成唱词槽，所以先按时间戳形状剥掉。
 * 剥掉就够用，时刻信息暂不使用——理由见文件头。
 */
const WORD_TAG = /<\d+:\d+(?:\.\d+)?>/g
const BRACKET = /\[[^\]]*\]/g
/** 假名：用来认出「日文原文＋中文翻译」双语一行 */
const KANA = /[ぁ-んァ-ヶ]/
/** 可以带注音的汉字（含重复记号 `々`） */
const KANJI = /[\u3400-\u9fff々]/
const KANA_MORA = /[ぁ-んァ-ヶー]/
/**
 * 拗音／促音外的「小写假名」：和前面的假名合起来才算一个 mora（`きょ` 一个音，
 * `きょう` 两个音）。从前逐字成槽，`きょ` 会被拆成两个槽，日文行的字数虚增。
 */
const SMALL_KANA = /[ぁぃぅぇぉゃゅょゎァィゥェォャュョヮ]/
/** 注音括号里的内容：只认纯假名（含长音符、中点），中文翻译的括号照旧丢掉 */
const READING = /^[\sぁ-んァ-ヶー・、，,]+$/
/**
 * 不成槽的装饰字符。空白与 `-` 都不在这里——ASCII 词靠空格和连字符分槽
 * （`hel-lo world` 拆成 `hel-` `lo` `world`），删掉空格就把词黏成一坨了。
 * 引号只清全角弯引号与直角引号（《灼之花》实测 `“` `”` 各占一槽）；
 * ASCII 撇号与弯单引号 `’` 都不进来——`I've`、`don’t` 里它是拼写的一部分。
 */
const DECOR_CHAR = /[　、。！？・｜〜～~—―…;；:：“”「」『』]/
/** 半角连字符夹在两个 ASCII 字母/数字中间时是英文音节分隔，不是延长线 */
const WORD_CHAR = /[A-Za-z0-9]/

export interface LyricLine {
  /** 本行起唱秒数 */
  start: number
  /** 清洗后的原文 */
  text: string
  /** 切好的槽，一个槽对应一个音 */
  slots: string[]
  /**
   * 日文/英文行的 mora／音节权重，与 `slots` 等长；中文行没有这个字段。
   * 行内注音 `続(つづ)く` 给出 2：`続` 要占两个音，写 `{続} {-} {く}`；
   * 英文按元音组分音节，一个词可以横跨几个音。缺省时退回原来的「一字一槽」算法。
   */
  weights?: number[]
  /** 与 `weights` 等长：这个槽可以拖长（汉字读作多个 mora／英文多音节词） */
  stretch?: boolean[]
  /**
   * 日文行：与 `slots` 等长。汉字读出来的假名占槽，原字写在这一槽上方的小字里
   * （`横(よこ)顔(がお)` → `{よ}` 上面挂「横」、`{が}` 上面挂「顔」）。
   * 没有注音的字（假名槽、外文槽）为 undefined。
   */
  ruby?: (string | undefined)[]
}

/**
 * 词内字符：ASCII，外加弯撇号 `’`——有的 .lrc 用 `don’t` 写英文缩写，
 * 它被单独切出来就等于一个引号吃掉一个音符槽。
 */
const isWordChar = (ch: string) => ch.charCodeAt(0) < 128 || ch === "’"

/**
 * 半角浊点/半浊点（`ﾞ`U+FF9E、`ﾟ`U+FF9F）与组合用浊点（U+3099/U+309A）粘回前一个假名。
 *
 * 真实 `.lrc` 里会有「一人てﾞ歩く日は」这种：浊点是独立字符，不是「で」。按字切槽时它
 * 不满足 isWordChar、也不是假名音节，于是自成一槽，整句凭空多一个字，假名数量跟音符对不上
 * （《さくら、もゆ。》第二句实测多 1 槽）。这里先合成再归一（て＋ﾞ → で）；合不成的
 * （比如前面不是假名）就把符号丢掉，也不许它占槽。
 */
export function foldDakuten(text: string): string {
  return text.replace(/([\u3041-\u30ff])([\u3099\u309a\uff9e\uff9f])/g, (_, kana: string, mark: string) => {
    const combining = mark === "\u309a" || mark === "\uff9f" ? "\u309a" : "\u3099"
    const composed = (kana + combining).normalize("NFC")
    return composed.length === 1 ? composed : kana
  })
}

/**
 * 非 ASCII 逐字符成槽，ASCII 段按空格与连字符切——连字符留在前一个音节尾，
 * 与 jpFun 自己的 `parseLyric` 一致（`hel-lo` → `hel-` + `lo`）。
 */
export function splitSlots(text: string): string[] {
  const slots: string[] = []
  let run = ""
  const flush = () => {
    for (const word of run.split(/\s+/)) {
      if (word) slots.push(...word.split(/(?<=-)/))
    }
    run = ""
  }
  for (const ch of text) {
    if (isWordChar(ch)) run += ch
    else { flush(); slots.push(ch) }
  }
  flush()
  return slots
}

/** 一行原文 → 可见文本 + 每个字的 mora 权重（注音先算进来） */
function extractFurigana(raw: string): {
  text: string
  weights: number[]
  /** 与 `text` 等长：汉字段首字上记着括号里的读音，其余为 undefined */
  readings: (string | undefined)[]
  has: boolean
} {
  let text = ""
  const weights: number[] = []
  const readings: (string | undefined)[] = []
  let has = false
  let i = 0
  while (i < raw.length) {
    const ch = raw[i]
    if (ch === "(" || ch === "（") {
      const close = raw.indexOf(ch === "(" ? ")" : "）", i + 1)
      if (close < 0) { text += ch; weights.push(1); readings.push(undefined); i += 1; continue }
      const reading = raw.slice(i + 1, close)
      // 注音只认紧挨在左括号前的连续汉字；`(Instrumental)`、`（中文翻译）` 照旧丢掉
      let start = text.length
      while (start > 0 && KANJI.test(text[start - 1])) start -= 1
      if (start < text.length && READING.test(reading) && KANA_MORA.test(reading)) {
        has = true
        readings[start] = reading.trim()
        const k = text.length - start
        const mora = moraCount(reading)
        // 每个汉字至少 1 个 mora；多出来的从右往左补（3 个 mora / 2 个汉字 → [1,2]）
        const extra = Math.max(0, mora - k)
        for (let q = 0; q < k; q += 1) weights[start + q] = 1
        for (let q = 0; q < extra; q += 1) weights[start + k - 1 - (q % k)] += 1
      }
      i = close + 1
      continue
    }
    text += ch
    weights.push(1)
    readings.push(undefined)
    i += 1
  }
  return { text, weights, readings, has }
}

/** 假名读音的 mora 数：小写假名并进前一个 mora，长音符与促音各算一个 */
function moraCount(reading: string): number {
  let n = 0
  for (const ch of reading) {
    if (SMALL_KANA.test(ch)) continue
    if (KANA_MORA.test(ch)) n += 1
  }
  return Math.max(1, n)
}

/**
 * 英文词粗略分音节：按元音组数，词尾不发音的 e 扣掉（`love` 1、`beautiful` 3）。
 * 只用来决定一个词该盖几个音，不显示在谱面上；算错了顶多多一两个延音。
 */
function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, "")
  if (!w) return 1
  const groups = w.match(/[aeiouy]+/g)?.length ?? 0
  let n = groups
  // 词尾 e 不发音（make 1）——除非是「辅音 + le」那种成音节的 le（table 2）
  if (n > 1 && /e$/.test(w) && !/[^aeiouy]le$/.test(w) && !/[aeiouy]e$/.test(w)) n -= 1
  return Math.max(1, n)
}

/**
 * 英文词切成音节，切出的段数必须等于 `syllables()` 的计数，否则整词回退一段。
 * 划分只用朴素元音组规则（元音之间的辅音按「最大首音」分给后一音节），
 * 数不对会让一个词多占或少占音符，所以宁可退回整词。
 */
function syllabify(word: string): string[] {
  const groups: { start: number; end: number }[] = []
  for (let i = 0; i < word.length; i += 1) {
    if (!/[aeiouy]/i.test(word[i])) continue
    if (i > 0 && /[aeiouy]/i.test(word[i - 1])) groups[groups.length - 1].end = i + 1
    else groups.push({ start: i, end: i + 1 })
  }
  const target = syllables(word)
  if (groups.length === 0 || groups.length < target) return [word]
  // 不发音的词尾元音不算音节核心，并进前一音节（`make` 一段、`every` 的 `y` 自己一段）
  const nuclei = groups.slice(0, target)
  const cuts: number[] = []
  for (let k = 0; k + 1 < nuclei.length; k += 1) {
    const from = nuclei[k].end
    const to = nuclei[k + 1].start
    // 交给后一音节做首音的辅音数：能成簇就留两个，否则留一个
    const pair = word.slice(Math.max(0, to - 2), to).toLowerCase()
    const keep = to - from <= 1 ? Math.min(1, to - from) : ONSET.test(pair) ? 2 : 1
    cuts.push(to - keep)
  }
  const parts: string[] = []
  let at = 0
  for (const cut of cuts) {
    parts.push(word.slice(at, cut))
    at = cut
  }
  parts.push(word.slice(at))
  return parts.every((p) => p.length > 0) && parts.length === target ? parts : [word]
}

/** 两个字母能整体当音节的开头（不拆开）：`ta-ble`、`shy-ne` */
const ONSET = /^(bl|br|ch|cl|cr|dr|fl|fr|gh|gl|gr|ph|pl|pr|sh|sl|sp|st|th|tr|tw|wh|qu)$/

/** 与 `splitSlots` 同一套切法，额外给出每个槽的权重与「可拖长」标记 */
function splitMeasured(text: string, charWeights: number[], japanese: boolean): {
  slots: string[]
  weights: number[]
  stretch: boolean[]
} {
  const slots: string[] = []
  const weights: number[] = []
  const stretch: boolean[] = []
  const push = (slot: string, weight: number, canStretch: boolean) => {
    // 日文小写假名并进前一个槽：`きょ` 一个 mora，不能拆成两个音。
    // 只并单字符的小写假名；`しゅ`/`きょ` 这种从汉字读音拆出的整 mora 已经是完整一槽，
    // 再按 SMALL_KANA 匹配就会糊进前一个槽（`この瞬間` → `のしゅ`）。
    if (japanese && slot.length === 1 && SMALL_KANA.test(slot) && slots.length > 0 && KANA.test(slots[slots.length - 1])) {
      slots[slots.length - 1] += slot
      return
    }
    slots.push(slot)
    weights.push(Math.max(1, weight))
    stretch.push(canStretch)
  }
  let run = ""
  const flush = () => {
    for (const word of run.split(/\s+/)) {
      if (!word) continue
      for (const part of word.split(/(?<=-)/)) {
        // 一个音节一个槽：整词压在一个音上时不会再和后面的词挤在一起。
        // `syllabify` 切出的段数恒等于 `syllables(part)`，所以每个词吃掉的音符总数不变
        const syls = syllabify(part)
        for (let k = 0; k < syls.length; k += 1) {
          // 拆开的音节要在谱面上粘回一个词：非末截尾部挂半角连字符（`O-` `ver`）。
          // 源文本自带的 `-` 已经留在段尾（`hel-lo` → `hel-`），末截永远干净，两种都别重复挂。
          push(syls[k] + (syls.length > 1 && k + 1 < syls.length && !syls[k].endsWith("-") ? "-" : ""), 1, true)
        }
      }
    }
    run = ""
  }
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (isWordChar(ch)) { run += ch; continue }
    flush()
    const w = charWeights[i] ?? 1
    push(ch, SMALL_KANA.test(ch) ? 1 : w, KANJI.test(ch))
  }
  flush()
  return { slots, weights, stretch }
}

/** 清洗（去装饰标点、压空白）时同步裁掉权重，保证与 `text` 逐字对齐 */
function cleanMeasured(text: string, weights: number[], readings?: (string | undefined)[]): {
  text: string
  weights: number[]
  readings: (string | undefined)[]
} {
  let out = ""
  const ws: number[] = []
  const rs: (string | undefined)[] = []
  let space = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (DECOR_CHAR.test(ch)) continue
    // `--为了你唱下去--`、`-卿知否`、`想-像` 这种手打的延长线/装饰不占槽；
    // 全角 `——～…` 早在 DECOR_CHAR 里，唯独半角 `-` 因为英文音节分隔要留才没进表
    if (ch === "-" && !(WORD_CHAR.test(text[i - 1] ?? "") && WORD_CHAR.test(text[i + 1] ?? ""))) continue
    if (/\s/.test(ch)) {
      if (!space) { out += " "; ws.push(1); rs.push(undefined); space = true }
      continue
    }
    out += ch
    ws.push(weights[i] ?? 1)
    rs.push(readings?.[i])
    space = false
  }
  while (out.startsWith(" ")) { out = out.slice(1); ws.shift(); rs.shift() }
  while (out.endsWith(" ")) { out = out.slice(0, -1); ws.pop(); rs.pop() }
  return { text: out, weights: ws, readings: rs }
}

/** 读音 → mora 序列：小写假名并进前一个 mora，长音符 `ー` 自己算一个 */
function splitKanaMorae(reading: string): string[] {
  const out: string[] = []
  for (const ch of reading) {
    if (SMALL_KANA.test(ch) && out.length > 0) out[out.length - 1] += ch
    else if (KANA_MORA.test(ch)) out.push(ch)
  }
  return out.length > 0 ? out : [reading]
}

/**
 * 日文行按「假名 mora 一槽」切：汉字用读音占槽、原字挂到首槽的注音上，
 * 假名照原文成槽。**没有读音的汉字段**原样一字一槽、不挂注音——
 * 曾经整行退回旧写法，于是一行里只要有一个字查不到读音（真实 `.lrc` 里的简体字
 * `闻`こえてない、`颜`、`约束` 就是这种），整句假名和小字全赔掉。
 */
function kanaMeasured(text: string, readings: (string | undefined)[]): {
  slots: string[]
  weights: number[]
  stretch: boolean[]
  ruby: (string | undefined)[]
} {
  const slots: string[] = []
  const weights: number[] = []
  const stretch: boolean[] = []
  const ruby: (string | undefined)[] = []
  const push = (slot: string, weight: number, canStretch: boolean, mark?: string) => {
    // 只并单字符的小写假名；`しゅ` 这类整 mora 不能糊进前一个槽
    if (slot.length === 1 && SMALL_KANA.test(slot) && slots.length > 0 && KANA.test(slots[slots.length - 1])) {
      slots[slots.length - 1] += slot
      return
    }
    slots.push(slot)
    weights.push(Math.max(1, weight))
    stretch.push(canStretch)
    ruby.push(mark)
  }
  let run = ""
  const flush = () => {
    for (const word of run.split(/\s+/)) {
      if (!word) continue
      for (const part of word.split(/(?<=-)/)) {
        if (part) push(part, syllables(part), true)
      }
    }
    run = ""
  }
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (isWordChar(ch)) { run += ch; continue }
    flush()
    if (KANJI.test(ch)) {
      let j = i
      while (j < text.length && KANJI.test(text[j])) j += 1
      const marks = [...text.slice(i, j)]
      let reading: string | undefined
      for (let q = i; q < j; q += 1) if (readings[q]) { reading = readings[q]; break }
      if (!reading) {
        // 汉字可以拖长（假名 mora 不行），所以这跟 splitMeasured 的口径一致
        for (const c of marks) push(c, 1, true)
        i = j - 1
        continue
      }
      // 读音是整段汉字的：按 mora 数均摊到每个字上，让每个汉字的小字落在它自己那段假名上方
      // （横顔(よこがお) → 横/よこ、顔/がお）。mora 比分段少时就退回整段挂首槽。
      const morae = splitKanaMorae(reading)
      if (marks.length <= morae.length) {
        const base = Math.floor(morae.length / marks.length)
        const extra = morae.length % marks.length
        let m = 0
        for (let c = 0; c < marks.length; c += 1) {
          const take = base + (c < extra ? 1 : 0)
          for (let k = 0; k < take; k += 1) push(morae[m + k], 1, false, k === 0 ? marks[c] : undefined)
          m += take
        }
      } else {
        morae.forEach((mora, k) => push(mora, 1, false, k === 0 ? text.slice(i, j) : undefined))
      }
      i = j - 1
      continue
    }
    push(ch, 1, false)
  }
  flush()
  return { slots, weights, stretch, ruby }
}


/**
 * `.lrc` 的字节 → 文本。网上下的歌词编码五花八门，解错了整行都是乱码字，所以：
 * 按优先级逐个试严格解码（UTF-8 → GBK → GB18030 → Big5 → EUC-KR → Shift-JIS），
 * 全都不严格通过就取**替换符最少**的那个（实测能分开「UTF-8 里混进一个坏字节」
 * 和「整个文件是 GBK」——前者 utf-8 只有 1 个替换符，后者 utf-8 有 1396 个）。
 */
const LRC_ENCODINGS = ["utf-8", "gbk", "gb18030", "big5", "euc-kr", "shift_jis"]

export function decodeLrc(bytes: Uint8Array): string {
  let best: string | null = null
  let bestBad = Number.POSITIVE_INFINITY
  for (const encoding of LRC_ENCODINGS) {
    let text: string
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes).replace(/^\uFEFF/, "")
    } catch {
      text = new TextDecoder(encoding).decode(bytes)
    }
    const bad = (text.match(/\uFFFD/g) ?? []).length
    if (bad < bestBad) { bestBad = bad; best = text }
  }
  return (best ?? new TextDecoder("utf-8").decode(bytes)).replace(/\uFFFD/g, "").replace(/^\uFEFF/, "")
}

/**
 * `.lrc` 开头常把制作名单也打上时间戳（`[00:00.00] 作曲 : Kide`）——这些不唱，留在谱上就是怪词。
 * 只认「职务词打头」的名单：实词落在句中（「制作出的复制品」「正在演唱着」）的是唱词。
 * 会出现在唱词开头的职务词（制作／演唱／和声／视频／PV…）再要求后面不是动词或助词，
 * 「制作出 只属于我的」「演唱着美丽的语言」这种就留给配词。
 * 繁体（作詞／編曲）和日文写法在真实 .lrc 里很常见，和简体一起认。
 */
const CREDIT_LEAD = /^[\s►▶▸●○◆◇■□★☆♪♫·・\-–—_|/／※]+/
const CREDIT_ROLE = /^(作詞|作词|作歌|作曲|編曲|编曲|混縮|混缩|混音|母帶|母带|製作人|制作人|製作團隊|制作团队|製作公司|制作公司|製作組|制作组|製作|制作|監製|监制|出品人|出品|發行公司|发行公司|發行|发行|原曲|原唱|翻唱|調教|调教|錄音棚|录音棚|錄音師|录音师|錄音|录音|曲繪|曲绘|繪圖|绘图|後期|后期|配唱|演唱|和聲編寫|和声编写|和聲|和声|伴唱|伴奏|扒譜|扒谱|壓制|压制|剪輯|剪辑|編輯|编辑|美工|封面|翻譯|翻译|校對|校对|協力|协力|鳴謝|鸣谢|特別感謝|特别感谢|字幕|動畫|动画|視頻|视频|PV)/
const CREDIT_AMBIG = /^(製作|制作|演唱|和聲|和声|伴唱|伴奏|視頻|视频|字幕|封面|美工|動畫|动画|PV)/
const CREDIT_TAIL_VERB = /^[着了過过出起得地中里时時在是我你他她它也都就要會会不没沒很最更之语語]/
/** 绘画类职务词也是普通名词的开头（绘图板…），后面直接接汉字的是唱词，不当名单 */
const CREDIT_ART = /^(曲繪|曲绘|繪圖|绘图)$/
/** 单字栏必须带分隔符才认：「词：杨千嬅」是名单，「词不达意」是唱词。`呗` 是 `唄` 的简体写法
 * （《上弦之月》的 `.lrc` 就是 `呗:赤ティン`，漏了它那一句会被当成唱词摊到引子的音上） */
const CREDIT_FIELD = /^(词|詞|曲|歌|唄|呗|唱|歌手|词曲|詞曲|演唱者)\s*[:：]/
/**
 * 斜杠链名单：`词/曲/编/调：COP`、`曲／編曲：松本文紀`、`詞·曲:黒うさ`——从行首到冒号只有职务字
 * 和分隔符。`·` 也算分隔（《上弦之月》实际就是 `詞·曲:黒うさ`，漏了它这行 8 个字照样进配词）。
 * 《灼之花》实测这行没拦住，8 个字（连 `/` 都成槽）占了间奏 8 个音，正词全被往后挤。
 */
const CREDIT_CHAIN = /^(?:[词詞曲歌唄编編调調混縮缩]|作词|作曲|編曲|编曲|調教|调教)(?:\s*[/／、|，,·・]\s*(?:[词詞曲歌唄编編调調混縮缩]|作词|作曲|編曲|编曲|調教|调教|制作|製作))+\s*[:：]/
const CREDIT_EN = /^(lyrics?|words|music|composer?|compose[rd]?|arrange[rd]?|arrangement|arranger|vocal|mixing|mixed|mastering|mastered|producer?|produced|publishers?|published|licen[cs]ed|guitar|bass|drums?|piano|strings|chorus|recording|recorded)\s*[:：]/i
/** 上传 / 翻译 / 压制者署名：`by:草帽仔`、`编辑:LZH` 这类带冒号的常见写法。没有冒号的 `by the way` 是唱词 */
const CREDIT_UPLOADER = /^(?:by|credit|credits|upload(?:ed)?|uploader|edit(?:ed)?|editor|lrc\s*(?:by|make[rd]?)|qq|q群|微信群?)\s*[:：]/i
/** 无冒号的 QQ / 群号水印：`QQ465190996`、`Q群123456789`；纯数字够长，不会误伤「QQ里的消息」 */
const CREDIT_QQ = /^(?:qq|q群|qq群|微信号?|wechat)\s*[:：]?\s*\d{5,}\b/i
/** 纯占位：`~ Music ~`、`-Music-`、`Music...`、`END` 这类整行标记，没有可唱的字；`終わり` 是常见唱词，不认 */
const CREDIT_PLACEHOLDER = /^(?:[\s~～\-–—>»<«()（）[\]【】·・]*\s*(music|instrumental|inst\.?|off ?vocal|karaoke|间奏|間奏)\s*[\s~～\-–—>»<«()（）[\]【】·・.…!！]*|(end|fin|完|终|終)\.?)$/i
/**
 * 纯音乐占位：`纯音乐，请欣赏`（语料里 331 行）、`此歌曲为纯音乐请欣赏`。整行只有这句提示，
 * 要求从头到尾都匹配（前后只许标点），真正的唱词「…还请欣赏我等余生之焰」不会被吞。
 */
const CREDIT_INSTRUMENTAL = /^[\p{P}\p{S}\s]*(?:(?:此|本|这|這|该|該)(?:首|曲|歌曲|首歌)[\p{P}\p{S}\s]*(?:为|為|是)?[\p{P}\p{S}\s]*)?(?:纯|純|轻|輕)(?:音乐|音樂)(?:[\p{P}\p{S}\s]*(?:[A-Za-z]{1,10})?[\p{P}\p{S}\s]*(?:敬请|敬請)?(?:请欣赏|請欣賞|请聆听|請聆聽))?[\p{P}\p{S}\s]*$/u
const CREDIT_MADE = /(?:^|[\s/／|])(?:lrc|lyric|lyrics|歌词|歌詞)\s*制作/i
const CREDIT_NAME_MADE = /^\S{1,16}(?:制作|製作)$/
/** 授权致谢不唱：千之缘 `[00:00.00]郑重感谢Yonder Voice的授权`。必须两词同现——
 * 语料里「感谢你予我希望」「却连一句简单感谢」这类只有「感谢」的都是真唱词 */
const CREDIT_THANKS_AUTH = /(?:感谢|感謝).*(?:授权|授權)/u
/** 纯标点行（`******`、`……`、`,`）没有可唱的字，留着只会变成「上不了谱」的告警 */
const CREDIT_SYMBOL = /^[^\p{L}\p{N}]+$/u
const CREDIT_INSTR = /^(吉他|贝斯|鼓|钢琴|弦乐|Guitar|Bass|Drums|Piano|Strings|Rap)/

/** 名单／占位行判定；`spaced` 保留分隔符（`词：`），`text` 是最终文本（只用来判纯符号） */
function isCreditLine(spaced: string, text: string): boolean {
  if (CREDIT_SYMBOL.test(text)) return true
  const lead = spaced.replace(CREDIT_LEAD, "")
  if (CREDIT_FIELD.test(lead) || CREDIT_CHAIN.test(lead) || CREDIT_EN.test(lead) || CREDIT_MADE.test(lead)
    || CREDIT_UPLOADER.test(lead) || CREDIT_QQ.test(lead)
    || CREDIT_PLACEHOLDER.test(lead) || CREDIT_INSTRUMENTAL.test(lead) || CREDIT_THANKS_AUTH.test(lead)) return true
  const role = lead.match(CREDIT_ROLE)?.[0]
  if (role) {
    if (CREDIT_ART.test(role) && /^[\u3400-\u9fff]/.test(lead.slice(role.length))) return false
    if (!CREDIT_AMBIG.test(role)) return true
    const tail = lead.slice(role.length).replace(/^[\s:：/／·・,，]+/, "")
    if (!CREDIT_TAIL_VERB.test(tail)) return true
  }
  return CREDIT_NAME_MADE.test(lead) && lead.length <= 24
}

/** `.lrc` 的元数据标签：`[ti:]` / `[al:]` / `[by:]` 常被原样再打上时间戳贴进歌词开头或结尾 */
function readLrcMeta(source: string): Record<string, string> {
  const meta: Record<string, string> = {}
  for (const raw of source.split(/\r?\n/)) {
    const m = raw.match(/^\s*\[([a-zA-Z#]+)\s*:\s*([^\]]*)\]\s*$/)
    if (!m) continue
    const key = m[1].toLowerCase()
    const value = m[2].trim()
    if (value && !meta[key]) meta[key] = value
  }
  return meta
}

const metaSquash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")

/** 归一化时记下每个有效字符在原文里的位置，好把标题前缀之后的原文切出来看 */
function metaSquashIndexed(s: string): { text: string; at: number[] } {
  let text = ""
  const at: number[] = []
  for (let i = 0; i < s.length; i++) {
    const n = s[i].toLowerCase()
    if (/[\p{L}\p{N}]/u.test(n)) {
      text += n
      at.push(i)
    }
  }
  return { text, at }
}

/**
 * 标题 / 专辑 / 上传者水印行不是歌词。
 * - `[ti:]`、`[al:]` 只认开头 15 秒内的行，且只接受「整行等于标题」或「标题后面只跟括号补充、
 *   插曲/片尾曲之类标注、歌手名」；真正唱到歌名的副歌（如 17 秒处）和「乌合之众的梦」这类
 *   以歌名开头的唱词保持不动。
 * - `[by:]` 的署名去掉符号后完全相等时整行丢（`草帽仔^_^`），不管出现在开头还是片尾。
 */
function isMetaHeaderLine(spaced: string, at: number, meta: Record<string, string>): boolean {
  const raw = spaced.trim()
  const uploader = metaSquash(meta.by ?? "")
  const text = metaSquash(raw)
  if (!text) return false
  if (uploader && uploader.length >= 2 && text === uploader) return true
  if (!Number.isFinite(at) || at > 15) return false
  const artist = metaSquash(meta.ar ?? "")
  const indexed = metaSquashIndexed(raw)
  const looksLikeHeader = (target: string): boolean => {
    if (!target || target.length < 2) return false
    if (text === target) return true
    if (!indexed.text.startsWith(target)) return false
    const rest = raw.slice(indexed.at[target.length] ?? raw.length).trim()
    if (!rest) return true
    if (/^[（(\[【「『]/.test(rest)) return true
    const tail = metaSquash(rest)
    if (tail.length <= 10 && /(?:插曲|主题曲|主題曲|片头曲|片頭曲|片尾曲|ost|ed|op|bgm|原声|原聲)$/i.test(tail)) return true
    if (artist && tail === artist) return true
    return false
  }
  return looksLikeHeader(metaSquash(meta.ti ?? "")) || looksLikeHeader(metaSquash(meta.al ?? ""))
}

/** 拉丁词：`I've`、`don’t`、`rock-n-roll` 各算一个词（与 DECOR_CHAR 的口径一致） */
const LATIN_WORD = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g
/** 双语一行的栏分隔符：实测绝大多数用半角逗号，分号与竖线偶尔见到 */
const COLUMN_SEP = /[,，;；|｜]/g
const latinWords = (text: string) => (text.match(LATIN_WORD) ?? []).length
const hanChars = (text: string) => (text.match(/[\u3400-\u9fff]/g) ?? []).length

/**
 * 「英文原词,中文翻译」挤在同一行时的切断位置；不是这个形状返回 -1。
 *
 * 上面那条假名规则只管日文行，纯拉丁原词进不了那个分支，于是整行一起分槽：
 * 实测《Mystic Mysty Lake》32 行、607 个槽对 325 个音，10 行整行落空。
 * 只认「前半段全是拉丁且 ≥2 个词、后半段是译文」，译文这栏要求：
 * 有汉字、里面出现的拉丁词**全部在前栏出现过**（专名回显，`Blusters和Darling`
 * 是把 `and` 译成「和」而人名照抄），所以 `Baby 我爱你`（前栏带汉字）、
 * `…so far away,我们的距离好遥远 now`（回显以外的真英文）都不切；
 * 行内有多个逗号时取第一个满足条件的
 * （`This misty lake, please tell me your tragedy,这雾湖,…` 会切在 `tragedy` 后面）。
 * 代价写在测试里：`I love you,我爱你 I love you` 这种「译文＋英文回声」会被整栏削掉——
 * 全库实测只有 Mystic Mysty Lake 的 4 行落进这个形状。
 * 反写的「中文翻译,英文原词」留给整首投票之外——不做：库里只有 9 行，
 * 而误判的代价是把中文歌的正文削掉。
 */
function latinColumnCut(text: string): number {
  if (KANA.test(text)) return -1 // 日文行归假名那条规则
  if (latinWords(text) < 2 || hanChars(text) < 1) return -1
  for (const m of text.matchAll(COLUMN_SEP)) {
    const head = text.slice(0, m.index ?? 0)
    const tail = text.slice((m.index ?? 0) + m[0].length)
    if (!tail.trim()) continue
    if (latinWords(head) < 2 || hanChars(head) > 0) continue
    if (hanChars(tail) < 1 || !isEchoOfHead(tail, head)) continue
    return m.index ?? -1
  }
  return -1
}

/** 后栏的拉丁词是否只是前栏回显（大小写与 `don’t` 这类连字符形式都算同一个词） */
function isEchoOfHead(tail: string, head: string): boolean {
  const seen = new Set((head.match(LATIN_WORD) ?? []).map((w) => w.toLowerCase()))
  return (tail.match(LATIN_WORD) ?? []).every((w) => seen.has(w.toLowerCase()))
}

/** 中文译文的常见简体字 / 虚词（日文原词里的汉字几乎不用这些写法） */
const ZH_TRANSLATION_HINT = /[这那们吗呢吧啊呀哦哟啦嘛呐么为会说还过没给让把被从对着里泪梦风阳阴谁时爱]/g

/**
 * 两个以上空格作译文分栏的整首开关。
 * 日文原词常用多空格做词组停顿（`開けちゃダメ  玉手箱`），不能逐行见到多空格就切；
 * 只有整首里这种「日文前半段＋带中文虚词/简体字的译文」出现 ≥2 行且占候选行一半以上，
 * 才把多空格当栏分隔符。《いつでも微笑みを》整首都是这种写法；普通日文歌里偶尔的多空格
 * 不会触发。
 */
function japaneseSpaceColumnEnabled(source: string): boolean {
  let mixed = 0
  let hits = 0
  for (const raw of source.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(TIME_TAG)]
    if (stamps.length === 0) continue
    const text = raw.replace(TIME_TAG, "").replace(WORD_TAG, "").replace(BRACKET, "").trim()
    if (!KANA.test(text) || /[\/／,，]/.test(text)) continue
    for (const m of text.matchAll(/[ \t]{2,}/g)) {
      const head = text.slice(0, m.index ?? 0)
      const tail = text.slice((m.index ?? 0) + m[0].length).trim()
      if (!KANA.test(head) || !tail || KANA.test(tail) || hanChars(tail) < 1) continue
      mixed += 1
      if (new RegExp(ZH_TRANSLATION_HINT.source).test(tail)) hits += 1
      break
    }
  }
  return hits >= 2 && hits * 2 >= mixed
}

/**
 * 日文原词＋中文翻译挤在同一行时的切断位置；不是这个形状返回 -1。
 * 常见写法有三种：`原文/译文`、`原文,译文`（原来的规则）、以及原文和译文之间隔着
 * 两个以上半角空格。斜杠只认「前栏有假名（或原文带注音）、后栏有汉字且完全没有假名」；
 * 多空格仅在整首通过 japaneseSpaceColumnEnabled 投票后才启用。
 * 斜杠和逗号优先于多空格：日文原词自己可能带多空格停顿（`開けちゃダメ  玉手箱`），
 * 逗号后面的译文才是真正的分界（`原文  continue,译文`）。
 */
function japaneseInlineCut(text: string, hasFurigana: boolean, useSpaceColumn: boolean): number {
  const jpHead = (head: string) => KANA.test(head) || (hasFurigana && KANJI.test(head))
  const translationTail = (tail: string) => {
    const t = tail.trim()
    return Boolean(t) && !KANA.test(t) && hanChars(t) > 0
  }
  let best = -1
  const consider = (cut: number) => {
    if (cut > 0 && (best < 0 || cut < best)) best = cut
  }
  for (const m of text.matchAll(/[\/／]/g)) {
    const cut = m.index ?? -1
    if (cut > 0 && jpHead(text.slice(0, cut)) && translationTail(text.slice(cut + 1))) consider(cut)
  }
  // 原来的「首个逗号」规则：没有斜杠分界时照旧；有斜杠分界时，逗号后到斜杠之间
  // 若还是日文（如 `時々に いや,毎日/译文` 的 `毎日`）就归原词，交给斜杠切；
  // 若只剩标点（`原文,*/译文`）或中文译文（`ねえ/ねえ,（梅莉：）呐/译文`）才切逗号。
  if (KANA.test(text)) {
    const comma = text.search(/[,，]/)
    if (comma > 0) {
      let useComma = best < 0
      if (!useComma && comma < best) {
        const between = text.slice(comma + 1, best)
        const core = between.replace(/[\s\p{P}\p{S}]/gu, "")
        useComma = core === "" || (!KANA.test(between) && new RegExp(ZH_TRANSLATION_HINT.source).test(core))
      }
      if (useComma) consider(comma)
    }
  }
  if (best >= 0) return best
  if (useSpaceColumn) {
    for (const m of text.matchAll(/[ \t]{2,}/g)) {
      const cut = m.index ?? -1
      if (cut > 0 && jpHead(text.slice(0, cut)) && translationTail(text.slice(cut + m[0].length))) return cut
    }
  }
  return -1
}

/**
 * 这一整首要不要按行内分栏切：候选行（拉丁 ≥2 词、有汉字）里切得动的不到一半就整体放行。
 * 有的中文歌每句副歌都带一句英文 hook，按行切会把唱的那半削掉。
 */
function latinColumnEnabled(lines: string[]): boolean {
  let mixed = 0
  let hits = 0
  for (const text of lines) {
    if (latinWords(text) < 2 || hanChars(text) < 1) continue
    mixed += 1
    if (latinColumnCut(text) >= 0) hits += 1
  }
  return hits >= 3 && hits * 2 >= mixed
}

/**
 * 双语 .lrc 常见的另一种写法是「原词一行、中文翻译一行，两行共用同一个时间戳」。
 * 翻译不唱，留着它会占掉一个歌词窗口、抢走正词的音：实测《終わりなき空の果て》
 * 中文行先把间奏的音吃掉，日文原词那行反而没音（79 行里 34 行 unmatched、43 字没落点）。
 * 只折叠**同一时间戳、语种不同**的行——同语种同时间戳可能是两人同时唱的两句，不能动。
 * 语种看**主导文字**：假名（日文）> 汉字（中文）> 拉丁（英文）。
 * 不能只看「有没有字母」：《L-O-V-E》的翻译行是 acrostic 首字母开头
 * （`l是你看着我的时候`），按字母判就成了「两句英文」，谁也不折叠，20 行变 30 行、
 * 中文行把正词的音抢走。
 */
function dropTranslations(lines: LyricLine[]): LyricLine[] {
  const rank = (text: string) => (KANA.test(text) ? 0 : KANJI.test(text) ? 2 : /[A-Za-z]/.test(text) ? 1 : 2)
  const out: LyricLine[] = []
  for (let i = 0; i < lines.length; i += 1) {
    let j = i + 1
    while (j < lines.length && lines[j].start === lines[i].start) j += 1
    // 完全相同的行（`---END---` 写三遍）先并成一行
    const group = lines.slice(i, j).filter((line, k, all) => all.findIndex((x) => x.text === line.text) === k)
    i = j - 1
    const ranks = group.map((line) => rank(line.text))
    if (new Set(ranks).size === 1) { out.push(...group); continue }
    out.push(group[ranks.indexOf(Math.min(...ranks))])
  }
  return out
}

/**
 * `kana.lab`（`tools/lrc-kana.py` 生成、可人工改）：每行一条，时间戳与 `.lrc` 对齐，
 * 后面按**汉字段出现顺序**给读音；没有汉字的行不写。
 *
 *   [00:23.89] つづ そら
 *
 * 读音只用于「.lrc 自己没写括号注音」的字；两边都有时以 `.lrc` 为准。
 */
export function parseKanaLab(source: string): Map<number, string[]> {
  const out = new Map<number, string[]>()
  for (const raw of source.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(TIME_TAG)]
    if (stamps.length === 0) continue
    const body = raw.replace(TIME_TAG, "").replace(/#.*$/, "").trim()
    if (!body) continue
    const fields = body.split(/\s+/).filter(Boolean)
    if (fields.length === 0) continue
    for (const m of stamps) {
      const start = Number(m[1]) * 60 + Number(m[2])
      if (Number.isFinite(start)) out.set(Math.round(start * 100), fields)
    }
  }
  return out
}

/**
 * 对答式二重唱的歌手前缀两种写法：`洛天依：沿着风的轨迹`、`【洛天依】灿烂夜空…`——名字不唱。
 * 名单判定只看整行，拦不住「行首前缀＋后面还有唱词」，于是「洛天依」三个字各占一个音符槽，
 * 把真词「沿」挤后一位（《灼之花》实测 19 行吃掉 49 个槽）。
 * 冒号会被 cleanMeasured 当标点吃掉；`【】` 不在 DECOR_CHAR 里、`BRACKET` 又只删 ASCII 方括号，
 * 所以括号式那两个字符会一路活到分槽（《祈愿之歌》实测 18 行吃掉 70 个槽，首句「灿」被推到第 6 个音）。
 * 只剥**同一 `.lrc` 里出现 ≥3 次**的名字：反复出现才是对答花名册。
 * 一次的（`协助调教：…`、`钢琴：…`）多半是漏网名单行，剥了前缀剩下的人名反而变成唱词。
 */
const SPEAKER_PREFIX = /^\s*([^\[\]\d]{1,14}?)\s*[：:]\s*(.+)$/
const SPEAKER_BRACKET = /^\s*【([^\d【】]{1,14}?)】\s*(.+)$/
const SPEAKER_REPEAT = 3
/** 冒号会被 cleanMeasured 吃掉，比对与切槽都用「只留字母数字」的形式 */
const speakerKey = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, "")
const isSpeakerChar = (ch: string) => /[\p{L}\p{N}]/u.test(ch)
/** 名字后面跟着的收尾符：空白与右括号/后引号（`】」｣)`）。只吃这些，`｢「` 这类开引号留给唱词 */
const isSpeakerTail = (ch: string) => /[\s\p{Pe}\p{Pf}]/u.test(ch)
/**
 * 行首歌手名在清洗后的文本里切到第几位；对不上返回 -1。
 * 消耗名字时逐个字符比对字母/数字、跳过夹在中间的标点（`洛天依&IA` 的 `&` 不占音），
 * 切完再吃掉尾随的 `】`。定长 `slice(key.length)` 只对冒号式成立：括号式清洗后开头多了
 * `【` `】` 两个字符，照 key 长度切会把 `】` 留在唱词里。
 */
function speakerCut(text: string, key: string): number {
  let i = 0
  for (const ch of key) {
    while (i < text.length && !isSpeakerChar(text[i])) i += 1
    if (text[i] !== ch) return -1
    i += 1
  }
  while (i < text.length && isSpeakerTail(text[i])) i += 1
  return i
}

/** 解析 .lrc：去注音、丢翻译行（含行内「英文,中文」的译文栏）、丢制作名单与纯符号行、剥对答式歌手前缀、丢空行与元数据，按起唱时间排序 */
export function parseLrc(source: string, readings?: Map<number, string[]>): LyricLine[] {
  interface Pending {
    start: number
    text: string
    weights: number[]
    charReadings: (string | undefined)[]
    furigana: boolean
    /** 行首歌手名前缀（只留字母数字的形式），没有则 null */
    speaker: string | null
  }
  const pending: Pending[] = []
  const speakers = new Map<string, number>()
  const meta = readLrcMeta(source)
  /** 被认作标题/专辑/水印元数据的起唱时间：同一时间戳下的译文行（如标题的翻译）一并丢掉 */
  const metaStarts = new Set<number>()
  const useSpaceColumn = japaneseSpaceColumnEnabled(source)
  for (const raw of source.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(TIME_TAG)]
    if (stamps.length === 0) continue // [ti:] [ar:] 之类
    const at = Math.min(...stamps.map((m) => Number(m[1]) * 60 + Number(m[2])).filter(Number.isFinite))
    const furi = extractFurigana(
      foldDakuten(raw.replace(TIME_TAG, "").replace(WORD_TAG, "").replace(BRACKET, "")),
    )
    const rawText = furi.text
    // 名单判定要看分隔符（`词：`），所以在去装饰标点之前留一份；正文仍走原来的清洗顺序
    const forCredit = rawText.replace(/\s+/g, " ").trim()
    const cleaned = cleanMeasured(rawText, furi.weights, furi.readings)
    let text = cleaned.text
    if (!text) continue
    if (isCreditLine(forCredit, text)) continue
    if (isMetaHeaderLine(forCredit, at, meta)) {
      if (Number.isFinite(at)) metaStarts.add(at)
      continue
    }
    // 日文原词＋中文翻译同一行：先过制作名单 / 元数据判定，再切掉译文栏并重新清洗
    let finalWeights = cleaned.weights
    let finalReadings = cleaned.readings
    const inlineCut = japaneseInlineCut(rawText, furi.has, useSpaceColumn)
    if (inlineCut > 0) {
      // `【原文,】/译文`：切在逗号时把紧跟着的右括号捡回来，别留下半截括号
      let cutText = rawText.slice(0, inlineCut)
      let cutWeights = furi.weights.slice(0, inlineCut)
      let cutReadings = furi.readings.slice(0, inlineCut)
      const close = rawText.slice(inlineCut).match(/^[,，]\s*([】」）)]+)/)
      if (close) {
        const start = inlineCut + close[0].length - close[1].length
        const end = inlineCut + close[0].length
        cutText += rawText.slice(start, end)
        cutWeights = [...cutWeights, ...furi.weights.slice(start, end)]
        cutReadings = [...cutReadings, ...furi.readings.slice(start, end)]
      }
      const cutCleaned = cleanMeasured(cutText, cutWeights, cutReadings)
      text = cutCleaned.text
      finalWeights = cutCleaned.weights
      finalReadings = cutCleaned.readings
      if (!text) continue
    }
    const instr = text.match(CREDIT_INSTR)?.[0]
    // 乐器名后面只剩人名（没有一个中日韩字）才算名单；「吉他弦断了」这种是唱词
    if (instr && !/[\u3040-\u30ff\u3400-\u9fff]/.test(text.slice(instr.length))) continue
    let speaker: string | null = null
    const speakerSource = inlineCut > 0 ? rawText.slice(0, inlineCut).replace(/\s+/g, " ").trim() : forCredit
    const pm = speakerSource.match(SPEAKER_PREFIX) ?? speakerSource.match(SPEAKER_BRACKET)
    if (pm) {
      const key = speakerKey(pm[1])
      // 标记后还得有至少 2 个字，且清洗后的行文本确实以这个名字开头才认前缀
      if (key && speakerKey(pm[2]).length >= 2 && speakerCut(text, key) >= 0) {
        speaker = key
        speakers.set(key, (speakers.get(key) ?? 0) + 1)
      }
    }
    for (const m of stamps) {
      const start = Number(m[1]) * 60 + Number(m[2])
      if (!Number.isFinite(start)) continue
      pending.push({ start, text, weights: finalWeights, charReadings: finalReadings, furigana: furi.has, speaker })
    }
  }
  const out: LyricLine[] = []
  // 行内「英文原词,中文翻译」：先整首投票，通过了才逐行切
  const useColumn = latinColumnEnabled(pending.map((p) => p.text))
  for (const p of pending) {
    if (metaStarts.has(p.start)) continue
    let text = p.text
    let weights = p.weights
    let charReadings = p.charReadings
    if (useColumn) {
      const cut = latinColumnCut(text)
      if (cut > 0) {
        text = text.slice(0, cut)
        weights = weights.slice(0, cut)
        charReadings = charReadings.slice(0, cut)
      }
    }
    if (p.speaker && (speakers.get(p.speaker) ?? 0) >= SPEAKER_REPEAT) {
      const cut = speakerCut(text, p.speaker)
      if (cut > 0) {
        text = text.slice(cut)
        weights = weights.slice(cut)
        charReadings = charReadings.slice(cut)
      }
      if (!text) continue
    }
    // 日文行（有假名或注音）按 mora 分音；纯英文行按音节；中文行保持一字一槽
    const japanese = KANA.test(text) || p.furigana
    const english = !/[\u3040-\u30ff\u3400-\u9fff]/.test(text) && /[A-Za-z]/.test(text)
    // 日文行：汉字段没写括号读音时，按出现顺序取 kana.lab 的读音
    let measured: { slots: string[]; weights: number[]; stretch: boolean[]; ruby?: (string | undefined)[] } | null = null
    if (japanese) {
      const lineReadings = charReadings.slice()
      const external = readings?.get(Math.round(p.start * 100))
      if (external && external.length > 0) {
        let runIndex = 0
        for (let i = 0; i < text.length; i += 1) {
          if (!KANJI.test(text[i])) continue
          let j = i
          while (j < text.length && KANJI.test(text[j])) j += 1
          if (!lineReadings[i] && runIndex < external.length) lineReadings[i] = external[runIndex]
          runIndex += 1
          i = j - 1
        }
      }
      measured = kanaMeasured(text, lineReadings)
    }
    if (english) {
      measured = splitMeasured(text, weights, false)
    }
    const slots = measured ? measured.slots : splitSlots(text)
    const line: LyricLine = { start: p.start, text, slots }
    if (measured) {
      line.weights = measured.weights
      line.stretch = measured.stretch
      // 一个注音都没有就别挂 ruby 数组：调用方按「有没有 ruby」决定要不要写 @down 小字
      if (measured.ruby?.some(Boolean)) line.ruby = measured.ruby
    }
    out.push(line)
  }
  return dropTranslations(out.sort((a, b) => a.start - b.start))
}

/** 小节没有秒数锚点（走 score.abc 的老路）就配不了歌词 */
function barSeconds(bar: AbcBar): { start: number; secPerQN: number } | null {
  if (typeof bar.startSec !== "number" || typeof bar.endSec !== "number" || !bar.meter) return null
  const barQN = (bar.meter[0] * 4) / bar.meter[1]
  const span = bar.endSec - bar.startSec
  return span > 0 && barQN > 0 ? { start: bar.startSec, secPerQN: span / barQN } : null
}

export const lyricKey = (voice: string, bar: number, event: number) => `${voice}|${bar}|${event}`

/**
 * 唱词占多宽——分行要用的一套估算，生成器和网页配词共用，两边算出的断行点才一致。
 *
 * jpFun 把每个唱词块的实测字宽并进那一列的求解占用（`functions/voice/lyrics.js` 的
 * `prepareHorizontal`），一行装不下就**整行等比压缩**（`layout/model.js`：预排列宽度超过
 * limit 就乘 `limit/x0`）。压缩同时挤音符和唱词：新引擎（`1.0.0+main-9a61368`）上把 7 首曲目
 * ——含 4 首拉丁词最密的——只按音符预算分行，唱词叠 61 对（最坏 13.16px）、音符叠 2 对，
 * 《Mystic Mysty Lake》一首就占 26 对；按下面这组常量分行后剩 6 对（最坏 2.83px）、音符 0 对，
 * 代价是多切 34 行。所以断行必须知道唱词要多宽，光按音符排会把一行装得太满。
 *
 * 字号 15.84px：引擎换到 `1.0.0+main-9a61368` 后是 `18 × 0.88`，上一版 `22 × 0.82` = 18.04。
 * 再同步到 `1.0.0+main-55e22de` 时这组常量一个没动：同一支探针在两份引擎上输出逐字节相同。
 * 换引擎只动纵向——真实行的每骨架字符宽 旧/新 = 1.019、行边界比 0.986（分别是 77 行、53 行的
 * p50，单行塞进 4000 宽 @page 用数字层 x 量），所以 `LINE_BUDGET` 与休止行的 `restPitch`
 * 拟合都不用重标（休止节宽实测 +6%，但贴墙／不贴墙的断点仍落在同样的节数上，见 `jpfun-source.ts`）。
 * 只有「全角＝一个字号」这档跟着 1em 从 18.04 改成 15.84：7 首投票里改前改后断行数与残留
 * 重叠完全一样，只是口径对准新字号。下限 15.2 也一样——按新字号折算的 13.35 投票结果相同，
 * 空槽与 `-` 延线还靠它撑住列距下限，不缩。
 *
 * 拉丁这一档**不是**实测墨宽，是故意留了余量的估算：从渲染出的谱面上逐个词量 `getBBox`
 * （同 7 首、54 个不同拉丁词，字号 15.84、字体 sans-serif）是 5.9~9.9px/字符、中位 7.4
 * （`light` 5.93、`please` 46.84px=7.81/字符、全大写的 `ZYTOKINE` 9.86），但相邻两个词的墨
 * 会连着排、一对词的真实占用比「两半相加」更宽，而 `lyricColumnNeedPx` 摊的还是均匀列距。
 * 在新引擎上对这同 7 首逐档投票（看切出的行数／残留唱词重叠对数／最坏重叠 px）：7.8（原始墨宽）
 * → 47 对、最坏 13.16px；9.2 → 28 对；10.1 → 12 对、最坏 6.7px；11.5（沿用）→ 6 对、最坏
 * 2.83px 且音符 0 对；13.0／15.0 各只再少 0~1 对，代价是多切 7／14 行。残留那几对出在均匀列距
 * 的近似上，不是拉丁宽度给少了，所以这一档保持 11.5。
 * 汉字／假名是全角 15.84px，本来就落在音符的天然间距里（《灼之花》532 字、《世末歌者》最密的
 * 一行 40 槽都 0 重叠），所以下面那条判据只认「相邻两个词里有一个比全角字还宽」的行——
 * 纯汉字行一律不断行。
 */
export const LYRIC_SLOT_MIN_PX = 15.2
export const LYRIC_PX_PER_LATIN = 11.5
export const LYRIC_PX_PER_WIDE = 15.84
/** 行重预算：一行装到这么多「音符骨架字符数」就断行（按落日 6/8 ~84、藍月 4/4 ~155 标定取 115） */
export const LINE_BUDGET = 115
/** 版心宽度：页面 794 − 左右各 32（`render.ts` 注入的 @page 就是这个边距） */
export const LYRIC_CONTENT_PX = 730
/** 相邻两个唱词之间至少要留的字距；一个全角字加它仍在列距里，见 `lyricColumnNeedPx` 的免断行条件 */
export const LYRIC_GAP_PX = 4

const WIDE_CHAR = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/

/** 一个唱词槽占多宽：空槽与 `-` 延长线按列距下限，其余逐字符累加再托到下限上 */
export function lyricSlotWidthPx(slot: string): number {
  const text = slot.replace(/@+$/, "").trim()
  if (!text || /^-+$/.test(text)) return LYRIC_SLOT_MIN_PX
  let px = 0
  for (const ch of text) {
    if (/[A-Za-z]/.test(ch)) px += LYRIC_PX_PER_LATIN
    else if (WIDE_CHAR.test(ch)) px += LYRIC_PX_PER_WIDE
    else px += 4 // 空格与标点
  }
  return Math.max(LYRIC_SLOT_MIN_PX, px)
}

/**
 * 这一行最挤的那一对相邻词要多宽列距：相邻两槽的字宽各占一半，再加字距。
 * 一行摊到的列距是「版心 ÷ 槽数」，比这个需求窄时 jpFun 会把整行压下去，词与词（连带音符）
 * 互相叠——所以装不进就该少装几节，而不是指望它自己排开。
 *
 * 只认「至少有一个比全角字还宽的词」的那一对：整行都是汉字／假名时，一个字的宽度就是
 * 音符列本来就留着的宽度，压不动也叠不上（《世末歌者》最密一行 40 槽、列距 18.3px，
 * 开词前后都 0 重叠）。不加这条会把这种行白断开——实测白多 6 行。
 */
export function lyricColumnNeedPx(slots: string[]): number {
  let need = 0
  for (let i = 0; i < slots.length; i += 1) {
    const a = lyricSlotWidthPx(slots[i])
    const b = i + 1 < slots.length ? lyricSlotWidthPx(slots[i + 1]) : a
    if (Math.max(a, b) <= LYRIC_PX_PER_WIDE + LYRIC_GAP_PX) continue
    need = Math.max(need, (a + b) / 2)
  }
  return need + LYRIC_GAP_PX
}

/** 这一行唱词装得下吗：摊到的列距够不够最挤那一对词用 */
export function lyricRowFits(slots: string[]): boolean {
  if (slots.length === 0) return true
  return LYRIC_CONTENT_PX / slots.length >= lyricColumnNeedPx(slots)
}

/**
 * 槽文本 → `L:` 行。每个槽都用 `{…}` 写成显式分组，这样字数与音数一一咬死：
 * jpFun 默认会把 `你好吗` 逐字拆槽、把 `@` 当空槽、把 `-` 接到前一个词尾，
 * 歌词里真出现这些字符时会被误当控制符；分组内只有 `\` 与 `}` 需要转义。
 */
export function renderLyricLine(slots: string[]): string {
  return slots
    .map((slot) => `{${slot.replace(/[\\}]/g, (c) => "\\" + c)}}`)
    .join(" ")
}

/**
 * `L:` 片段 → 「一个唱出来的音一个元素」的槽数组（`renderLyricLine` 的逆操作）：
 * 网页的词行输入框与落盘文本用同一套写法。
 * 分组尾部的 `@` 是延音覆盖位，不算唱词：实测 main 的 `parseLyric` 里每个分组固定发
 * 1＋尾部 `@` 个数 个引擎槽（`{}`=1、`{@}`=2、`{a@@}`=3），这里把覆盖位折掉，只留正文那一个。
 */
export function slotsFromFragment(fragment: string): string[] {
  const out: string[] = []
  for (const m of fragment.matchAll(/\{((?:[^}\\]|\\.)*)\}/g)) {
    const text = m[1].replace(/\\([\\}])/g, "$1")
    out.push(text.replace(/@+$/, ""))
  }
  return out
}

/**
 * 一个 `L:` 槽在入参字符串里的字符区间。
 * `start`／`end` 是脚本原样（分组槽含花括号与转义符），`text` 是引擎认出来的词（转义已还原）；
 * 空槽（`@` 或 `{}`）的 `text` 是空串——它占一个音位但谱上没有字。
 */
export interface LyricSlotSpan {
  text: string
  start: number
  end: number
}

// 与包内同一套标点表（jpfun/dist/functions/voice/index.js:14）
const LYRIC_OPENING_PUNCTUATION = new Set("（([［｛〈《「『【〔〖〘〚‘“")
const LYRIC_SILENT_PUNCTUATION = new Set([
  ...LYRIC_OPENING_PUNCTUATION,
  ..."，。！？；：、,.!?;:）)]］｝〉》」』】〕〗〙〛’”\"'…—–",
])

/**
 * `L:` / `L(男):` 行头的长度（含冒号后的空白）。
 * 包里 `deSugarAtom` 就是这么切的：`L`、可选 `(名称)`、`:`（冒号前不允许空格）、然后跳过空白才是词
 * （jpfun/dist/functions/voice/index.js:91）。`L:` 本身不是唱词，得先摘掉。
 */
export function lyricStatementHead(line: string): number {
  const m = /^[ \t]*L(?:\([^)]*\))?:[ \t]*/.exec(line)
  return m ? m[0].length : 0
}

/**
 * `L:` 行 → 逐槽字符区间，给「点谱面上的字选回脚本」用。
 * 行头 `L(名称):` 先摘掉（见 `lyricStatementHead`），区间仍是相对整行算的。
 * 分词照抄包里的 `VoiceFunction.parseLyric`（jpfun/dist/functions/voice/index.js:360）：
 * 空格与连字符断词、非 ASCII 逐字拆、`@` 留一个空槽、`{…}` 整组一个槽、
 * 开首标点挂在它那个槽头上、静音标点并进前一个槽；区间是本函数额外加的。
 * 抄错也不会选错字：槽文本要跟引擎排出来的 region 文本逐个对上才用，对不上就整条不映射。
 */
export function lyricSlotSpans(fragment: string): LyricSlotSpan[] {
  const out: LyricSlotSpan[] = []
  let token = ""
  let tokenStart = 0, tokenEnd = 0
  let prefix = ""
  let prefixStart = 0, prefixEnd = 0

  const pushSlot = (text: string, start: number, end: number) => {
    out.push({ text: prefix + text, start: prefix ? prefixStart : start, end })
    prefix = ""
  }
  const pushToken = () => {
    if (token) pushSlot(token, tokenStart, tokenEnd)
    token = ""
  }
  const addToToken = (i: number, ch: string) => {
    if (!token) tokenStart = i
    token += ch
    tokenEnd = i + ch.length
  }
  const addPrefix = (i: number, ch: string) => {
    if (!prefix) prefixStart = i
    prefix += ch
    prefixEnd = i + ch.length
  }

  for (let i = lyricStatementHead(fragment); i < fragment.length; i += 1) {
    const ch = String.fromCodePoint(fragment.codePointAt(i) as number)
    i += ch.length - 1
    const next = i + 1 < fragment.length ? fragment[i + 1] : ""
    if (ch === "\\" && /[\\{}@-]/.test(next)) {
      // 转义对：`\}` 之类整体当一个字符，脚本里占两格
      addToToken(i, fragment[++i])
    } else if (ch === "{") {
      let close = i + 1
      let grouped = ""
      const fromEscape: boolean[] = []
      for (; close < fragment.length && fragment[close] !== "}"; close += 1) {
        if (fragment[close] === "\\" && /[\\{}@-]/.test(fragment[close + 1] ?? "")) {
          grouped += fragment[++close]
          fromEscape.push(true)
        } else {
          grouped += fragment[close]
          fromEscape.push(false)
        }
      }
      if (close < fragment.length) {
        pushToken()
        // 词尾没转义的 `@` 是延音覆盖位（`{九@}` 的「九」占两个槽），不是唱词本身：
        // 引擎给覆盖槽不发 region，所以区间仍整块罩住 `{九@}`，但文本要折成「九」才对得上
        let body = grouped.length
        while (body > 0 && grouped[body - 1] === "@" && !fromEscape[body - 1]) body -= 1
        pushSlot(grouped.slice(0, body), i, close + 1)
        i = close
      } else {
        addToToken(i, ch)
      }
    } else if (/\s/.test(ch)) {
      pushToken()
    } else if (ch === "-") {
      addToToken(i, ch)
      if (token.length > 1) pushToken()
    } else if (ch === "@") {
      if (token) {
        addToToken(i, ch)
        pushToken()
      }
      out.push({ text: "", start: i, end: i + 1 })
    } else if (LYRIC_OPENING_PUNCTUATION.has(ch)) {
      pushToken()
      addPrefix(i, ch)
    } else if (LYRIC_SILENT_PUNCTUATION.has(ch)) {
      const last = out[out.length - 1]
      if (token) addToToken(i, ch)
      else if (prefix || !last || last.text === "") addPrefix(i, ch)
      else {
        last.text += ch
        last.end = i + 1
      }
    } else if (ch.charCodeAt(0) > 0x7f) {
      pushToken()
      pushSlot(ch, i, i + ch.length)
    } else {
      addToToken(i, ch)
    }
  }
  pushToken()
  if (prefix) {
    const last = out[out.length - 1]
    if (last && last.text !== "") {
      last.text += prefix
      last.end = prefixEnd
    } else {
      out.push({ text: prefix, start: prefixStart, end: prefixEnd })
    }
  }
  return out
}

/**
 * 歌词行在词行状态表里的身份：`起唱秒（百分秒取整）|清洗后的行文本`。
 * 不用行号——`.lrc` 前面补一句、中间删一句，行号会整片挪到别的句子上；
 * 也不用 `lyricKey`（声部|小节|事件），那是**音**的坐标，重排一次版面就漂了。
 */
export const lyricLineKey = (line: LyricLine) => `${Math.round(line.start * 100)}|${line.text}`

/** `lrc-tifa-align.py` 逐行明细（`.lrc-audio-lines/<歌名>.lines.json`）里用到的一格 */
export interface AudioLineRow {
  /** `.lrc` 那一行的原样文本：注音、译文栏、标点都还在 */
  text: string
  /** `.lrc` 的戳（秒） */
  stamp: number
  /** 对齐量出来的开口时刻（秒） */
  audio: number
  /** 这一句唱完的时刻（秒） */
  audioEnd?: number
  /** 开口时刻减戳：正数＝实际比戳晚 */
  delta: number
  block?: string
  conf?: number | null
  usable?: boolean
  why?: string
}

/** 贴到词行上的音频实测；`usable` 为假时 `why` 给出被踢掉的原因（块头第几行／置信不够／贴着块起点） */
export interface AudioDelta {
  delta: number
  audio: number
  audioEnd: number | null
  stamp: number
  usable: boolean
  why: string
  block: string
  conf: number | null
}

/** 只留字（中日英数字都算字），丢掉注音括号、标点和空白 */
const lettersOnly = (s: string) => [...s].filter((ch) => /[\p{L}\p{N}]/u.test(ch)).join("").toLowerCase()

/** `needle` 的每个字按顺序出现在 `hay` 里（不必连着） */
const inOrder = (needle: string, hay: string) => {
  let i = 0
  for (const ch of hay) if (ch === needle[i]) i += 1
  return i === needle.length
}

/**
 * 把音频裁判的逐行明细贴到 `parseLrc` 的词行上，词行面板据此显示每句的差值。
 *
 * 明细那侧是 `.lrc` 的原样一行（译文栏、注音括号都在），配词这侧已经剥掉注音、切掉译文，
 * 两边不可能逐字相等，所以认领取「百分秒相同（±0.02 s）＋去字后一方按顺序含另一方」。
 * 注音那条决定了不能写成前缀：`続(つづ)く愛` 清洗后是 `続く愛`，去字后的明细是 `続つづく愛持续的爱`，
 * 「続く」在明细里并不连着。认领不上就返回 null——宁可这一格空着，也别把邻句的差值贴过来。
 */
export function attachAudioDeltas(
  rows: { start: number; text: string }[],
  detail: AudioLineRow[] | null | undefined,
): (AudioDelta | null)[] {
  if (!detail || detail.length === 0) return rows.map(() => null)
  return rows.map((r) => {
    const mine = lettersOnly(r.text)
    if (!mine) return null
    const key = Math.round(r.start * 100)
    let best: { row: AudioLineRow; gap: number } | null = null
    for (const d of detail) {
      const gap = Math.abs(Math.round(d.stamp * 100) - key)
      if (gap > 2) continue
      const theirs = lettersOnly(d.text)
      if (!theirs || !(inOrder(mine, theirs) || inOrder(theirs, mine))) continue
      if (!best || gap < best.gap) best = { row: d, gap }
    }
    if (!best) return null
    const d = best.row
    return {
      delta: d.delta, audio: d.audio, audioEnd: typeof d.audioEnd === "number" ? d.audioEnd : null,
      stamp: d.stamp, usable: d.usable !== false, why: d.why ?? "", block: d.block ?? "",
      conf: typeof d.conf === "number" ? d.conf : null,
    }
  })
}

/** 一行的配词状态 */
export interface LyricLineMode {
  /** `skip`＝这句不唱（合唱里的和声行、念白）；`fixed`＝用下面的槽，不再按 `.lrc` 自动分 */
  mode: "skip" | "fixed"
  /** `fixed`：一个槽一个音，`-` 是拖音、空串是空槽——与 `L:` 里的 `{…}` 一一对应 */
  slots?: string[]
  /** 以下三张副表只在长度与 `slots` 对上时才生效，见 `applyLineModes` */
  weights?: number[]
  stretch?: boolean[]
  ruby?: (string | null)[]
}

export type LyricLineModes = Record<string, LyricLineMode>

const sameLength = (list: unknown, n: number): list is unknown[] =>
  Array.isArray(list) && list.length === n

/**
 * 词行状态表 JSON → 表。读不懂就交回空表：配词照常按 `.lrc` 走，
 * 别让一个写坏/手改错的 sidecar 把整首歌的产物卡住。
 */
export function parseLyricModes(raw: string): LyricLineModes {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return {}
  }
  const lines = (data as any)?.lines ?? data
  if (!lines || typeof lines !== "object" || Array.isArray(lines)) return {}
  const out: LyricLineModes = {}
  for (const [key, value] of Object.entries(lines as Record<string, any>)) {
    if (!value || typeof value !== "object") continue
    if (value.mode === "skip") {
      out[key] = { mode: "skip" }
      continue
    }
    if (value.mode !== "fixed" || !Array.isArray(value.slots) || value.slots.length === 0) continue
    if (!value.slots.every((s: unknown) => typeof s === "string")) continue
    const mode: LyricLineMode = { mode: "fixed", slots: value.slots.slice() }
    const n = value.slots.length
    if (sameLength(value.weights, n) && value.weights.every((w: unknown) => typeof w === "number" && Number.isFinite(w)))
      mode.weights = (value.weights as number[]).slice()
    if (sameLength(value.stretch, n) && value.stretch.every((s: unknown) => typeof s === "boolean"))
      mode.stretch = (value.stretch as boolean[]).slice()
    if (sameLength(value.ruby, n) && value.ruby.every((s: unknown) => s === null || typeof s === "string"))
      mode.ruby = (value.ruby as (string | null)[]).slice()
    out[key] = mode
  }
  return out
}

/**
 * 把行状态盖在 `parseLrc` 的结果上：`skip` 整行摘掉、`fixed` 换成存下来的槽。
 * 摘行在分槽之前、按 `.lrc` 的行做，所以「不注入这行」是歌词层面的决定，与谱面几个音无关。
 * 手改过槽（字数变了）的行只带 `slots`：旧的权重／注音是按原来的字算的，
 * 留着只会把摊词算法引到错的地方，不如按一字一槽重来。
 */
export function applyLineModes(lines: LyricLine[], modes?: LyricLineModes | null): LyricLine[] {
  if (!modes) return lines
  const out: LyricLine[] = []
  for (const line of lines) {
    const mode = modes[lyricLineKey(line)]
    if (!mode) {
      out.push(line)
      continue
    }
    if (mode.mode === "skip") continue
    if (mode.mode === "fixed" && mode.slots && mode.slots.length > 0) {
      const next: LyricLine = { start: line.start, text: line.text, slots: mode.slots.slice() }
      const n = mode.slots.length
      if (mode.weights && mode.weights.length === n) next.weights = mode.weights.slice()
      if (mode.stretch && mode.stretch.length === n) next.stretch = mode.stretch.slice()
      if (mode.ruby && mode.ruby.length === n) {
        const ruby = mode.ruby.map((s) => s ?? undefined)
        if (ruby.some(Boolean)) next.ruby = ruby
      }
      out.push(next)
      continue
    }
    out.push(line)
  }
  return out
}

/** `L:` 行里的槽 token（`{…}` 的内容，已 trim） */
const L_SLOT_TOKEN = /\{([^}]*)\}/g

export interface ImportLinesResult {
  ok: boolean
  reason?: string
  /** 行键（与 `lyricLineKey` 同）→ fixed 状态 */
  modes: LyricLineModes
  lines: number
  /** 一个槽里罩了多个字（人工合并过的）的个数 */
  merged: number
  /** `L:` 里对不上期望字流、被丢掉的槽数 */
  unaligned: number
  /** `L:` 里一个字都没有、记成「不唱」的行数 */
  skipped: number
}

/**
 * 把谱面上已经固化的 `L:` 反解成「每行一份固定槽」，写进 `.lyric-lines.json` 的形态。
 *
 * 为什么不在索引上切：`L:` 是一条扁平序列，人工合并/挪空槽之后行首下标的对应关系就乱了。
 * 这里改成对字流——把 `.lrc` 每行按自己的槽摊成单字，`L:` 的每个槽按顺序去咬这些字；
 * 咬到哪一行的字就归哪一行（一槽多字＝合并，照原样保留），空槽/延音跟着当前行走。
 * 结果每行独立，之后再改动不会牵连别的行。
 */
export function importLyricLines(source: string, lrc: string, kana?: string | null): ImportLinesResult {
  const modes: LyricLineModes = {}
  const fail = (reason: string): ImportLinesResult =>
    ({ ok: false, reason, modes, lines: 0, merged: 0, unaligned: 0, skipped: 0 })
  const row = source.match(/^\s*L[(\s:].*$/m)
  if (!row) return fail("谱面里没有 L: 歌词行")
  const tokens = [...row[0].matchAll(L_SLOT_TOKEN)].map((x) => x[1].trim())
  if (tokens.length === 0) return fail("L: 行里没有 {…} 槽")
  const parsed = lrc.trim()
    ? parseLrc(lrc, kana && kana.trim() ? parseKanaLab(kana) : undefined)
    : []
  if (parsed.length === 0) return fail("歌词文件里没有带时间戳的行")

  // 每行的期望字串（空槽不占字），用来确认「这一段 token 是不是这一句」
  const lineChars = parsed.map((line) => line.slots.join(""))
  // `{は@}` / `{-@}` 这种：`@`/`-` 是槽尾的延音记号，不占字
  const cores = tokens.map((t) => t.replace(/[@-]+$/, ""))
  const N = tokens.length
  const M = parsed.length

  /** 贪心对上两个字串，返回「配上几个字」（顺序不能乱，错位就地丢一个） */
  const alignLen = (want: string, got: string) => {
    let i = 0
    let j = 0
    let match = 0
    while (i < want.length && j < got.length) {
      if (want[i] === got[j]) {
        match += 1
        i += 1
        j += 1
        continue
      }
      // 往后看两格，谁那边先能找到配对就丢谁
      let di = -1
      let dj = -1
      for (let k = 1; k <= 2 && di < 0 && dj < 0; k += 1) {
        if (i + k < want.length && want[i + k] === got[j]) di = k
        if (j + k < got.length && got[j + k] === want[i]) dj = k
      }
      if (di > 0) i += di
      else if (dj > 0) j += dj
      else {
        i += 1
        j += 1
      }
    }
    return match
  }

  // 行级对齐：哪一行吃哪一段 token，用「配上的字多、丢的字少」当分。
  // 不能用「行首前缀匹配」那种贪心——上一句少唱两个字时，它会去偷下一句开头，
  // 于是两边都错（实测「大切な言葉で」偷走「たい」，「伝えたくて」整行左移两格）。
  const dp: number[][] = Array.from({ length: M + 1 }, () => new Array<number>(N + 1).fill(Number.NEGATIVE_INFINITY))
  const pick: number[][] = Array.from({ length: M + 1 }, () => new Array<number>(N + 1).fill(0))
  for (let q = 0; q <= N; q += 1) dp[M][q] = 0
  for (let li = M - 1; li >= 0; li -= 1) {
    const want = lineChars[li]
    // 一句最多吃多少槽：按字数放大，够容纳空槽与合并，又不至于把邻句整段吞进来
    const span = Math.max(16, Math.min(64, want.length * 3))
    for (let q = 0; q <= N; q += 1) {
      let best = -3 + dp[li + 1][q] // 这一句不唱
      let bestEnd = q
      if (want.length > 0) {
        const last = Math.min(N, q + span)
        for (let e = q + 1; e <= last; e += 1) {
          let got = ""
          for (let p = q; p < e; p += 1) got += cores[p]
          if (got.length === 0) continue
          const match = alignLen(want, got)
          if (match === 0) continue
          // 配上 ×2，两边各丢一个字扣 1.1：宁可整句不唱，也别把别的句子的字吃进来
          const score = match * 2 - (want.length - match) * 1.1 - (got.length - match) * 1.1
          const v = score + dp[li + 1][e]
          if (v > best) {
            best = v
            bestEnd = e
          }
        }
      }
      dp[li][q] = best
      pick[li][q] = bestEnd
    }
  }

  let lines = 0
  let skipped = 0
  let merged = 0
  let consumed = 0
  {
    let q = 0
    for (let li = 0; li < M; li += 1) {
      const line = parsed[li]
      const key = lyricLineKey(line)
      const e = pick[li][q]
      const at = q
      q = e
      // 这一句的 token 段 [at, e)：只留带字的槽
      const slots: string[] = []
      for (let p = at; p < e; p += 1) {
        const core = cores[p]
        if (core === "") continue
        consumed += 1
        if (core.length > 1) merged += 1
        slots.push(core)
      }
      if (slots.length === 0) {
        // 这一句在 `L:` 里一个字都没有：记成不唱，固化后才不会又被塞回来
        // （同一「秒|文本」可能对应两行，已有 fixed 就别拿 skip 盖掉）
        if (!modes[key]) {
          modes[key] = { mode: "skip" }
          skipped += 1
        }
        continue
      }
      modes[key] = { mode: "fixed", slots }
      lines += 1
    }
  }
  // 没被任何一行认领的唱字槽（尾奏之后多出来的、或本该属于某句却没认出来）
  const unaligned = Math.max(0, cores.filter((c) => c !== "").length - consumed)
  return { ok: true, modes, lines, merged, unaligned, skipped }
}

export interface LyricStats {
  lines: number
  exact: number
  melisma: number
  overflow: number
  packed: number
  /** 字多音少、往后借了下一行的音的行数（不再挤槽） */
  borrowed: number
  unmatched: number
  notes: number
  /** 字多音少、同一乐句里又借不到音，只能留空槽的字数（谱面缺音） */
  missing: number
}

export interface LyricPlan {
  /** key = `声部|小节号|事件序号`；表里没有的音＝空槽（渲染层写 `{}`） */
  byEvent: Map<string, string>
  /** 与 `byEvent` 同键：该音歌词上方的小字（日文汉字），没有就不放进表 */
  rubyByEvent: Map<string, string>
  /** 每句唱词第一个字所在的那个音（同 `byEvent` 的键）：段落标签要挂在它上面 */
  lineStartKeys: Set<string>
  warnings: string[]
  stats: LyricStats
  /** `--solfa` 补进去的唱名个数（延音 `-` 不计）；没补时 0 */
  solfaFilled: number
}

/**
 * `.lrc` 的时间戳标的是「这句大概什么时候开始」，实测普遍比真正起唱晚 0.1～0.3 秒。
 * 窗口整体前移这么一点，每行的第一个音才不会被上一行抢走。
 */
const LYRIC_ONSET_TOL = 0.3

/**
 * 第一行的窗口再往前吸多少（见 `absorbFrom`）：真正起唱前的起拍音／抢拍音要吸进来，
 * 吸过头又会把前奏抢进来，所以给个上限。
 * 原来是两个时间戳容差（0.6 秒），实测不够：《酸酸甜甜就是我》第一句戳 26.32 s，
 * 「耳」其实从 24.61 s 就开唱（前面 2.5 拍的 `5# 5# 6 7` 上行起拍，正好接在休止后面，
 * 用户按音频确认），0.6 秒只够吸到 25.81，前面四个音成了纯空槽。
 */
const LYRIC_BACK_ABSORB = 2.0

/**
 * 谱面上的一个发槽位置：本音的起点秒数、时长（秒）、是不是休止、音高标识。
 * `pitch` 只用来认「连续同音高的碎音」（见 `planSlots` 的簇首规则）：CLI 给 MIDI 音号，
 * 网页给编译结果的 `resolvedMidi`，两边同一口径。缺了就退回按时值摊字。
 * `isAttack === false` 表示这是延音线的后半段：只占槽，不重新起音。
 * `tieHead === true` 表示谱面上这里是人工写的连音线首：它是新的一口气，
 * 哪怕前一格同音高、零间隔，也不该被当成「同音高碎音」而让给前一格。
 */
export interface SlotTarget {
  t: number
  /** 四分音符为单位：摊字按它加权、判「短孤音是转音」用它（`≤ 1.5` 个四分音符） */
  dur: number
  /** 同一个时值换算成秒。凡与 `t`（秒）作差的判据都必须用它，别拿 `dur` 当秒：
   *  慢于 60 BPM 时 `dur` 数值上比真实秒数短，「零缝」会被误判成「有缝」。 */
  durSec: number
  isRest: boolean
  pitch?: string
  /**
   * 绝对音高（MIDI 数）。补唱名要它定音级：CLI 从 `ev.midi` 给，
   * 网页从编译结果里音符节点的 `resolvedMidi` 给（`pitch` 在网页那边是「八度|升降|音级」
   * 这种字符串标识，数不出音高）。
   */
  midi?: number
  isAttack?: boolean
  tieHead?: boolean
  /**
   * 谱面写法上的升降（+1 升号／-1 降号／0 本位，含调号）。补唱名时用它定黑音的拼法；
   * 拿不到写法就缺省（网页端只有 `resolvedMidi`），那时改比前一个起音的走向。
   */
  writtenAcc?: number
}

export interface SlotPlan {
  /** 与 targets 等长：每个槽该写的词，空串＝空槽（休止、首字之前的音、没选中的空位） */
  slots: string[]
  /**
   * 与 `slots` 等长：该槽要显示在歌词上方的小字（日文汉字）。只挂在词的第一个槽上，
   * 延音 `-` 与空槽不重复挂。
   */
  ruby: (string | undefined)[]
  warnings: string[]
  stats: LyricStats
  /** 诊断用：每个槽最后落到的词来自哪一行歌词；空槽为 undefined */
  detail: (SlotDetail | undefined)[]
  /** `options.solfa` 时补进去的唱名个数（延音 `-` 不计）；没补时 0 */
  solfaFilled: number
}

export interface SlotDetail {
  /** 歌词行序号（0 基） */
  line: number
  /** 落在这个音上的词（可能是 `{你好}` 这种挤槽，也可能是 `-`） */
  word: string
  /** 这个音超出了本行原本的窗口（字多音少时往后借来的）：下一行本该从这里开口 */
  borrowed?: boolean
}

/**
 * 十二音唱名，下标＝半音音级（0＝C）。同一个黑音有两个拼法，按升降分向选：
 * 往上半音用升名（di ri fi si li），往下半音用降名（ra me se le te）；
 * 自然音（do re mi fa sol la ti）两表同名，所以只有黑音需要判方向。
 */
const SOLFA_UP = ["do", "di", "re", "ri", "mi", "fa", "fi", "sol", "si", "la", "li", "ti"]
const SOLFA_DOWN = ["do", "ra", "re", "me", "mi", "fa", "se", "sol", "le", "la", "te", "ti"]

/** 唱名一共这 17 个音节（`stripSolfa` 的判据，适用边界见那里） */
const SOLFA_NAMES = new Set([...SOLFA_UP, ...SOLFA_DOWN])

/** 上一个发声的起音：同音重复要沿用它已经定下的拼法 */
export interface SolfaPrev {
  midi: number
  name: string
}

/** 槽的绝对音高：`midi` 是正路，`pitch` 存成数字串的老口径（单测、CLI 之外的调用）也认 */
function targetMidi(target: SlotTarget): number | null {
  const raw = target.midi ?? Number(target.pitch)
  return Number.isFinite(raw) ? Math.round(raw as number) : null
}

/**
 * 一个发声音的十二音唱名。拼法按升降分向：谱面写法优先（升号取升名、降号取降名，
 * 本位＝自然音、两表同名），拿不到写法时比前一个起音的走向（往上取升名、往下取降名）。
 * 同音重复沿用上一个的名字——同一口气里来回换拼法看着像唱错了。
 */
export function solfaName(target: SlotTarget, prev: SolfaPrev | null): string | null {
  const midi = targetMidi(target)
  if (midi === null) return null
  const rounded = Math.round(midi)
  if (prev && prev.midi === rounded) return prev.name
  const pc = ((rounded % 12) + 12) % 12
  const acc = target.writtenAcc
  if (acc !== undefined) return (acc < 0 ? SOLFA_DOWN : SOLFA_UP)[pc]
  return (prev !== null && rounded < prev.midi ? SOLFA_DOWN : SOLFA_UP)[pc]
}

/**
 * 空槽按起音补唱名：一个起音一个唱名，同口气的延音槽写 `-`，休止留空。
 * 只动空槽——真唱词和 `.lrc` 带来的已有 `-`（延长线）一律不覆盖：词永远优先。
 * 就地改 `slots`，返回补了几个唱名（延音 `-` 不计）。
 */
export function fillSolfa(slots: string[], targets: SlotTarget[]): number {
  let filled = 0
  let prev: SolfaPrev | null = null
  // 上一个起音补的是唱名：它后面同口气的延音槽跟着写 `-`（真词的延音归配词管，不碰）
  let run = false
  for (let i = 0; i < targets.length && i < slots.length; i += 1) {
    const t = targets[i]
    if (t.isAttack === false) {
      if (run && !slots[i]) slots[i] = "-"
      continue
    }
    run = false
    if (t.isRest) continue
    const name = solfaName(t, prev)
    if (!name) continue
    prev = { midi: targetMidi(t) as number, name }
    if (!slots[i]) {
      slots[i] = name
      run = true
      filled += 1
    }
  }
  return filled
}

/**
 * 撤掉 `fillSolfa` 补进去的唱名（连它们自己的延音 `-` 一起撤），返回撤掉的格数。
 *
 * 判据只有形状：17 个唱名音节。罗马音唱词里同形的字（mi／ra／te…）会被一起撤掉，
 * 所以这个函数只用在「这条 `L:` 的唱名是补上去的」场合（整首没有唱词，或调用方知道补过）；
 * 手上还有 `.lrc` 时该走重算（`--lyric-replace`），别让这里猜。
 */
export function stripSolfa(slots: string[]): number {
  let removed = 0
  let run = false
  for (let i = 0; i < slots.length; i += 1) {
    if (slots[i] === "-") {
      if (run) {
        slots[i] = ""
        removed += 1
      }
      continue
    }
    if (!SOLFA_NAMES.has(slots[i])) {
      run = false
      continue
    }
    slots[i] = ""
    run = true
    removed += 1
  }
  return removed
}

/**
 * 在 U 个音里给 S 个字选位置（U ≥ S）：按累计时值均匀取点，
 * 并保证选完还留得下后面的字（`room` 那个夹子）。
 *
 * 第一个字**必须**落在行内第一个音上：`.lrc` 的时间戳就是起唱点，圈进来的第一个音
 * 就是唱第一个字的那个音。从前按中点取点，音数比字数多一个时（实测《星愿》7 行）
 * 第一个字会跳到第 2 个音，行首那个音空着、整行词往后错一格——休止符后面最明显。
 * 所以 j=0 直接取 0，其余的字在剩下的时长里均匀取点。
 */
function pickUnits(cum: number[], total: number, slots: number): number[] {
  const units = cum.length - 1
  const out: number[] = []
  let next = 0
  for (let j = 0; j < slots; j += 1) {
    const target = slots === 1 ? 0 : j === 0 ? 0 : ((j - 0.5) / (slots - 1)) * total
    let cand = next
    while (cand + 1 < units && cum[cand + 1] <= target) cand += 1
    cand = Math.max(next, Math.min(cand, units - (slots - j)))
    out.push(cand)
    next = cand + 1
  }
  return out
}

const LYRIC_SKIP_HEAD = 4 // 让一个簇首音不领字
const LYRIC_USE_NONHEAD = 6 // 让一个非簇首音（同音高碎音）领字
const LYRIC_USE_ORNAMENT = 8 // 字不够、只能让转音尾音领字
const LYRIC_CROSS_REST = 50 // 相邻两个字之间夹着休止
const LYRIC_BREATH_SEC = 0.6 // 短于此时长的休止是换气/气口，不是乐句边界（借音、乐句跳过、pickup 豁免同尺）
const LYRIC_LATE_START = 4 // 行首比窗口第一个音晚开始（每秒）
/** 转音尾音的时长上限（四分音符）：比它长的孤立音是真正拉长的音，照样要唱字 */
const LYRIC_ORNAMENT_QN = 1.5
/** 孤音离某行戳多近就算「那句的起唱音」而不是上一句的尾巴（秒，容差取法见 `ornamentPickups`） */
const LYRIC_ORNAMENT_PICKUP_SEC = 0.5
/** 边界推到「某个音的起点之后一丁点」：那个音仍留在前一行，不被两边同时认领 */
const LYRIC_EPS = 1e-6

/**
 * 音多字少（U > S）时选哪几个音领字，返回每个音的字数（0＝延音）。
 *
 * 用 DP 在这一行的窗口里挑 S 个音（一个音最多一个字），代价：
 *   · 让簇首音不领字 4 / 让非簇首音领字 6 —— 转写把持续音拆成同音高碎音是常态
 *     （AMT 过分割），碎音整段其实是一个字拖在一根音上，所以字优先落簇首；
 *   · 相邻两个字之间夹着休止 50 —— 一行被休止劈成两截说明选歪了，宁可跳开休止前那段；
 *   · 行首比窗口第一个音晚开始，每秒 4 —— `.lrc` 的戳就是起唱点，正常的行从第一个音开口；
 *   · 让转音尾音（前后都是休止的短孤音）领字 8 —— 它多半是上一句的滑音，
 *     实音够数时跳过；实音不够时才靠它补字（候选由 `planSlots` 决定，见那里的说明）。
 *     罚分一律按调用方传来的 `ornamentPickups` 掩码算，别再在这里复写一遍判据——
 *     「紧挨着某行戳的孤音算起唱音」那条例外只对掩码生效，复写会把它吃掉。
 *   · 起唱音后面那个休止不收「跨休止」的罚：被戳认领的孤音（`pickup` 掩码）本来就是
 *     弱起，它和正拍之间那口气是换气，不是乐句边界。收了罚，整行会避开这个音、
 *     从休止后的乐句开口（实测《单翼飞翔》42.66s 那个音，句子因此晚一个音起唱）。
 *
 * 从前是贪心：先按簇首挑、再按时值丢音，不看休止，实测 26 首跨休止 779 处；
 * 改成 DP 后 640 处（DP 已经证明是这一行代价最小的选择，剩下的都是窗口里音不够）。
 * 没有 `pitch`（旧调用方、或编译结果取不到音高）就退回 `pickUnits` 的按时值摊字。
 */
/**
 * own-head 换气判定（pickWords 的 headStamp 保护；每行都传行戳，仅本句自己的长音高潮后短换气才豁免）。
 * 窗口首音就在行戳 ±容差内（本句自己的起唱，前面没有上一行）、换气前的开头 run 里有
 * 本句自己的长音高潮（≥2 QN、起于戳之后，排除上一句拖到戳前的 carry）、换气短于 0.6s
 * 且词还没唱完（换气在句中、后面要接）——这口气是同一句的气口，DP 不该为躲跨休止罚把
 * 句首让给换气后。短尾巴（无长音高潮，《一个像夏天》单行夹具）、carry 长音（起于戳前，
 * 《如果不是你》）、换气前起音已够唱完的行都返回 false，旧的休止后开口行为不变。
 */
function isOwnHeadBreath(
  targets: SlotTarget[], sung: number[], k: number, restI: number, stamp: number, need: number,
): boolean {
  const first = sung[0]
  if (first === undefined || k >= need) return false
  const t0 = targets[first]?.t
  if (!Number.isFinite(t0) || Math.abs(t0 - stamp) > LYRIC_ONSET_TOL) return false
  const restStart = targets[restI]?.t
  if (!Number.isFinite(restStart)) return false
  let r = restI
  while (r < targets.length && targets[r].isRest) r += 1
  const nextT = r < targets.length ? targets[r].t : targets[sung[k]]?.t
  if (!Number.isFinite(nextT) || nextT - restStart >= LYRIC_BREATH_SEC) return false
  for (let j = 0; j < k; j += 1) {
    const x = targets[sung[j]]
    if (x && !x.isRest && (x.dur ?? 0) >= 2 && x.t >= stamp - LYRIC_EPS) return true
  }
  return false
}

function pickWords(
  targets: SlotTarget[], sung: number[], S: number, ornament: boolean[], pickup: boolean[],
  headStamp?: number,
): number[] {
  const U = sung.length
  if (S >= U) return sung.map(() => 1)
  const cum: number[] = [0]
  for (const i of sung) cum.push(cum[cum.length - 1] + targets[i].dur)
  if (!sung.every((i) => targets[i].pitch !== undefined)) {
    const chosen = new Set(pickUnits(cum, cum[cum.length - 1], S))
    return sung.map((_, k) => (chosen.has(k) ? 1 : 0))
  }
  // 簇首：换音高，或者中间隔着休止（休止把句子断开，同音高也不该共用一次字），
  // 或者谱面上这里写着连音线首（人工标的新一口气，别再按「同音高碎音」让它靠边）
  const isHead = sung.map((_, k) => k === 0 || sung[k] - sung[k - 1] > 1
    || targets[sung[k]].pitch !== targets[sung[k - 1]].pitch
    || targets[sung[k]].tieHead === true)
  const skipCost = new Float64Array(U)
  const useCost = new Float64Array(U)
  const restBetween = new Uint8Array(U)
  for (let k = 0; k < U; k += 1) {
    skipCost[k] = isHead[k] ? LYRIC_SKIP_HEAD : 0
    useCost[k] = isHead[k] ? 0 : LYRIC_USE_NONHEAD
    if (ornament[sung[k]]) useCost[k] += LYRIC_USE_ORNAMENT
    if (k > 0 && !pickup[sung[k - 1]]) {
      for (let i = sung[k - 1] + 1; i < sung[k]; i += 1) {
        if (!targets[i].isRest) continue
        // 首行 own-head：本句长音高潮后的短换气是句中气口，不记跨休止分裂（见 isOwnHeadBreath）
        if (headStamp !== undefined && isOwnHeadBreath(targets, sung, k, i, headStamp, S)) break
        restBetween[k] = 1
        break
      }
    }
  }
  const skipCum = new Float64Array(U + 1)
  for (let k = 0; k < U; k += 1) skipCum[k + 1] = skipCum[k] + skipCost[k]
  /**
   * `lastRest[j]`：j 之前（含 j）最后一个「中间隔着休止」的位置，-1 表示这一路没有休止。
   * 用它替掉原来的 `restCum[j+1] - restCum[p+1] > 0`：那个判据等价于 `p < lastRest[j]`。
   */
  const lastRest = new Int32Array(U)
  for (let j = 0, m = -1; j < U; j += 1) {
    if (restBetween[j]) m = j
    lastRest[j] = m
  }

  // dp[k][j]：已选 k+1 个音、最后一个是 j 的最小代价（含被跳过音的代价）
  const dp: Float64Array[] = []
  const from: Int32Array[] = []
  for (let k = 0; k < S; k += 1) {
    dp.push(new Float64Array(U).fill(Infinity))
    from.push(new Int32Array(U).fill(-1))
  }
  for (let j = 0; j < U; j += 1) {
    dp[0][j] = skipCum[j] + useCost[j] + (targets[sung[j]].t - targets[sung[0]].t) * LYRIC_LATE_START
  }
  /**
   * 内层原来是「对每个 (k, j) 回头枚举 p」，整段 O(S·U²)：一行几十音无感，
   * 但遇到超长行（几百音）会平方放大。这里把一层降到 O(S·U) —— 代价里只有两项跟
   * p 的位置有关，可以拆成两次 O(1) 查询。记 `G(p) = dp[k-1][p] - skipCum[p+1]`：
   *   · **跨休止**的一组 p ∈ [k-1, lastRest[j]-1]：窗口挪动时下界不动，是**前缀最小**，
   *     每层建一次表就能回答；
   *   · **不跨休止**的一组 p ∈ [max(k-1, lastRest[j]), j-1]：j 递增时上下界都只增不减，
   *     是个滑动窗口，用单调队列（G 递增）O(1) 摊还回答。
   * 两组各自的最小值再取一次 min 就是原来的 `best`；平局一律留**更早**的 p，与原内层
   * 「p 从小到大、严格 `<` 才换」一致，所以结果逐字不变。
   */
  const prefV = new Float64Array(U)
  const prefArg = new Int32Array(U)
  const queue = new Int32Array(U)
  for (let k = 1; k < S; k += 1) {
    const prev = dp[k - 1]
    const g = (p: number) => prev[p] - skipCum[p + 1]
    let pv = Infinity
    let pa = -1
    for (let t = k - 1; t < U; t += 1) {
      const v = g(t)
      if (v < pv) { pv = v; pa = t }
      prefV[t] = pv
      prefArg[t] = pa
    }
    let head = 0
    let tail = 0
    for (let j = k; j < U; j += 1) {
      const p = j - 1
      // 严格 `>`：同代价留更早的 p（原内层 `<` 的语义）
      while (tail > head && g(queue[tail - 1]) > g(p)) tail -= 1
      queue[tail] = p
      tail += 1
      const lo = Math.max(k - 1, lastRest[j])
      while (head < tail && queue[head] < lo) head += 1
      let best = Infinity
      let arg = -1
      if (lastRest[j] > k - 1) {
        best = prefV[lastRest[j] - 1] + LYRIC_CROSS_REST
        arg = prefArg[lastRest[j] - 1]
      }
      if (head < tail) {
        const v = g(queue[head])
        if (v < best) { best = v; arg = queue[head] }
      }
      dp[k][j] = best + skipCum[j] + useCost[j]
      from[k][j] = best === Infinity ? -1 : arg
    }
  }
  let bestJ = -1
  let bestV = Infinity
  for (let j = S - 1; j < U; j += 1) {
    if (dp[S - 1][j] === Infinity) continue
    const v = dp[S - 1][j] + (skipCum[U] - skipCum[j + 1])
    if (v < bestV) { bestV = v; bestJ = j }
  }
  if (bestJ < 0) return sung.map((_, k) => (k < S ? 1 : 0))
  const chosen = new Array<number>(U).fill(0)
  for (let k = S - 1, j = bestJ; k >= 0; k -= 1) {
    chosen[j] = 1
    j = from[k][j]
  }
  return chosen
}

/**
 * 中文行按空格切出的两个分句，各自几个字（`远山着素衣 寒梅冷香袭` → [5,5]）。
 * 只有「正好两段、两段字数之和等于槽数」才认：英文行按空格分词（槽是词不是字）、
 * 日文行带 `weights`，都不是句子边界。其余行返回 null，分配跟以前一样。
 */
function sentencePair(line: LyricLine): [number, number] | null {
  if (line.weights) return null
  const segs = line.text.split(/\s+/).filter(Boolean)
  if (segs.length !== 2) return null
  const a = [...segs[0]].length
  const b = [...segs[1]].length
  if (a + b !== line.slots.length || a === 0 || b === 0) return null
  return [a, b]
}

/**
 * 这一行的窗口被一个内部休止劈成两截，而两段的起音数正好对得上两个分句的字数（各差不超过 1）：
 * 返回第二个分句第一个起音在 `sung` 里的下标；对不上返回 -1。只认「一个内部休止」——
 * 两个以上说明这段更碎，别硬拆。
 */
function sentenceSplitAt(targets: SlotTarget[], sung: number[], a: number, b: number): number {
  const U = sung.length
  let restIdx = -1
  for (let i = sung[0] + 1; i < sung[U - 1]; i += 1) {
    if (!targets[i].isRest) continue
    if (restIdx >= 0) return -1
    restIdx = i
  }
  if (restIdx < 0) return -1
  let q = 0
  while (q < U && sung[q] < restIdx) q += 1
  const after = U - q
  if (q < a || after < b) return -1
  if (q - a > 1 || after - b > 1) return -1
  return q
}

/**
 * 第一行窗口的起点：`.lrc` 的戳只比真实起唱晚一点，但戳前的那几个音（起拍／抢拍／
 * 整句起拍句）会掉在窗口外，变成「有音无词」。第一个窗口之前的音本来没人认领，就把它们吸进来。
 * 只吸到上一个休止为止——休止说明那是前一句或前奏的收口，不是这句的开头；
 * 再远也不超过 `LYRIC_BACK_ABSORB`（前奏若无休止地连成一片，别整段抢进来）。
 */
/**
 * `targets` 按时间升序：第一个 `t >= x` 的下标（**二分**）。
 * 原来每个 li 都从头线性扫一遍，行数一多就成了 O(行数 × 音数) —— 现在每次 O(log 音数)。
 */
function firstAtOrAfter(targets: SlotTarget[], x: number): number {
  let lo = 0
  let hi = targets.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (targets[mid].t < x) lo = mid + 1
    else hi = mid
  }
  return lo
}

/**
 * 「能领字的音」的前缀和：`cum[i]` = targets[0, i) 里的**起音**数，查询见 `attacksIn`。
 *
 * 这个口径原本写着两遍——`lyricBounds` 里按**秒**（每次从数组头扫到 `until`）、
 * `planSlots` 里按**下标**（`attacksBetweenIdx`，把整个窗口走一遍）。规则其实一模一样
 * （`ok(i) && isAttack !== false`），但只要改一边忘另一边，「补算上一行够不够音」和
 * 「分配时的可用音数」就对不上，症状是行边界悄悄漂移。现在统一到这一处：
 * 构建 O(音数)、查询 O(1)，秒 → 下标由 `firstAtOrAfter` 换算。
 */
function attackCum(targets: SlotTarget[], ok: (i: number) => boolean): Int32Array {
  const cum = new Int32Array(targets.length + 1)
  for (let i = 0; i < targets.length; i += 1) {
    cum[i + 1] = cum[i] + (ok(i) && targets[i].isAttack !== false ? 1 : 0)
  }
  return cum
}

/**
 * 窗口 [a, b)（**下标**）里的起音数。倒过来的窗口（`b <= a`）按 0 算——
 * 时间窗版本当年靠「从头扫、扫到 `until` 就收工」天然返回 0，差分版必须显式裁掉。
 */
function attacksIn(cum: Int32Array, a: number, b: number): number {
  return b <= a ? 0 : cum[b] - cum[a]
}

function absorbFrom(targets: SlotTarget[], from: number): number {
  const floor = from - LYRIC_BACK_ABSORB
  // `first` 为「集合长度」＝所有音都在 `from` 之前，没人可吸。
  // 二分在这里和当年的 `findIndex` 不一样：后者给 -1、前者给末尾下标，别漏了这个口。
  const first = firstAtOrAfter(targets, from)
  if (first <= 0 || first >= targets.length) return from
  let out = from
  // 只退到 2 秒下限为止（等价于原来的 `t < floor` 早停），避免一退到底
  const stop = firstAtOrAfter(targets, floor)
  for (let i = first - 1; i >= stop; i -= 1) {
    if (targets[i].isRest) break
    out = targets[i].t
  }
  return out
}

/**
 * 前后都是休止的短孤音 = 多半是上一句的转音尾音（细节见 `planSlots`）。占槽，不写 `-`；
 * 实音够这一行的字数时不让它领字，实音不够时才拿它补位（候选与代价见 `planSlots`/`pickWords`）。
 * 时长按四分音符算（不按秒）：转音是相对这一句而言的短，跟速度无关。
 *
 * 例外（`lines` 传进来才生效）：孤音紧挨着某一行的戳——相距 ≤ `LYRIC_ORNAMENT_PICKUP_SEC`，
 * 且它和那枚戳之间没有别的发声音——那它就是**这一句的起唱音**，不是上一句的尾巴。
 * 这种音从 `ornament` 里摘掉，并在 `pickupStamp` 里记下认领它的那枚戳：`planSlots` 判行首
 * （`ownHead`）只认「离**本行**戳这么近」，不能拿别行的戳来认领。
 * 实测《单翼飞翔》42.66s 那个音：戳 42.20s（差 0.46s），前面 41.99s 是休止、后面 42.99s 还是休止，
 * 判成转音尾音以后整句「拖着残破身躯」晚一个音开口。
 * 容差只到 0.5 秒：这条规则当初要保的那类（《一个像夏天》187.26s 那个高音 1，是「密」滑上去的
 * i 尾音）离本行戳 0.99s（`[03:08.25]如果不是你`），放宽到 1 秒就会把它错认成起音、
 * 把上一句的尾音抢来当行首。
 * 全库 69 个孤音里，落在某行戳 ±0.5s 且中间不发声音的有 30 个，其中 23 个本来就领着字，
 * 只有 7 个空着——这条例外真正的活动范围就在这 7 个上（另 23 个只是不再吃罚分、不再被排除在借音算术外）。
 */
function ornamentPickups(targets: SlotTarget[], lines: LyricLine[] = []): {
  ornament: boolean[]
  pickupStamp: (number | undefined)[]
} {
  const isolated = targets.map((x, i) => !x.isRest && x.dur <= LYRIC_ORNAMENT_QN
    && targets[i - 1]?.isRest === true && targets[i + 1]?.isRest === true)
  const stamps = lines.map((l) => l.start).filter((t) => Number.isFinite(t))
  const pickupStamp = targets.map((_, i) => {
    if (!isolated[i] || !stamps.length) return undefined
    const t = targets[i].t
    return stamps.find((s) => Math.abs(s - t) <= LYRIC_ORNAMENT_PICKUP_SEC
      // 戳与本音之间还有别的发声音 → 那句的起唱音是它，不是这个孤音
      && !targets.some((q, j) => j !== i && !q.isRest && q.isAttack !== false
        && (q.t - t) * (q.t - s) < 0))
  })
  return { ornament: isolated.map((x, i) => x && pickupStamp[i] === undefined), pickupStamp }
}

/**
 * 每行歌词的时间窗下界（秒）。窗口首尾相接：第 li 行的上界就是第 li+1 行的下界。
 *
 * 两段调整**互斥**，靠「上一行到底够不够音」分流，不会在同一条边界上叠加：
 *   A 往前吸：上一行富余——把它用不完的音让给本行，起拍音（掉在戳前容差线之外）才进得来；
 *     再往前仍受 `absorbFrom` 的两条限制（到休止为止、2 秒上限）。
 *   B 往后收：上一行不够——本行下界从「戳 − 容差」放宽到戳本身，把戳前那个音还回上一行。
 * A 吸过的地方上一行必然够音，B 的触发条件就不成立；`absorbed` 把这个不变量写成代码
 * （而不是留给读者自己推），两段不会再互相推来推去。
 *
 * 数「可用的音」一律只数**起音**（`isAttack !== false`）：连音线后半段不重新起音，
 * 主循环也不给它领字。这里若按占槽数来数（含连音线后半段），上一行明明不够也会被数成够，
 * B 段就再也不触发了——借音那段算术踩过同一个坑（见 `planSlots`）。
 *
 * A 段预留多少，取的是**上一行在这段里真正会用掉的起音数** `need`，不是它的字数：
 *   上一行 unmatched（窗口里没有起音／开口被推后）→ 它一个都用不到，按字数留就是白留一堆音；
 *   上一行借了音 → 它已经把后面的音用掉了，按字数再留一遍等于重复预留。
 * 所以这里按行推进一个游标（`cursorSec`，等价于主循环的 `cursor`），从上一行的实际开口
 * 起算：它最多能拿到 `usable` 个起音，真正会占用 `need = min(字数, usable)` 个，
 * 只在它用完这些之后才把剩下的让给本行；不够的部分按主循环同一套规则往后借（碰到休止就停），
 * 借走的音下一行不能再认领。它本来就缺音时（`0 < need < 字数`）一个都不让。
 */
export function lyricBounds(
  targets: SlotTarget[],
  lines: LyricLine[],
  singable?: (i: number) => boolean,
  sectionStarts?: number[],
): number[] {
  const { ornament } = ornamentPickups(targets, lines)
  const ok = singable ?? ((i: number) => !targets[i].isRest && !ornament[i])
  const isAttack = (i: number) => ok(i) && targets[i].isAttack !== false
  const idxAtOrAfter = (t: number) => firstAtOrAfter(targets, t)
  /**
   * 整条 `targets` 只算一次的前缀和（O(音数)），A/B 段的三种查询都靠它：
   *   · `[from, until)` 里几个起音 → 两次二分 + 一次差分，O(log 音数)
   *   · 第 n 个起音的下标 → 在前缀和上二分，O(log 音数)
   * 原来每行都从头扫一遍，行数是主导项时就是 O(行数 × 音数)。
   */
  const attacks = attackCum(targets, isAttack)
  /**
   * 这一行「要几个音」：中文一行几个字就要几个音；日文／英文的 `weights` 是 mora／音节数，
   * 一个字可以占好几个音，所以按权重和算（`続(つづ)く` 三个槽要四个音）。缺 `weights` 时退回字数。
   * 借音／让音都按这个数算，否则上一行的多 mora 字会被当成「用不完」，音被下一行抢走。
   */
  const needOf = (line: LyricLine) => line.weights?.length === line.slots.length
    ? line.weights.reduce((a, b) => a + b, 0)
    : line.slots.length
  /**
   * 时间窗是**半开** `[from, until)`：下一行的窗口跟这一行首尾相接，`until` 就是下一行的
   * `from`，一般不会倒过来；但 A 段的 `prevFloor`（上一行的实际开口）被往前推进之后，
   * 有可能推到 `plain` 之后，那时算出来的窗口是倒的（`attacksIn` 里裁成 0）。
   */
  const attacksBetween = (from: number, until: number) =>
    attacksIn(attacks, idxAtOrAfter(from), idxAtOrAfter(until))
  /** 从 `fromIdx` 往后数第 `n` 个起音的下标（1 基），不够返回 -1 */
  const nthAttack = (fromIdx: number, n: number) => {
    if (n <= 0) return -1
    const base = attacks[fromIdx]
    if (attacks[targets.length] - base < n) return -1
    let lo = fromIdx
    let hi = targets.length - 1
    while (lo < hi) { // 最小的 mid 使 [fromIdx, mid] 里够 n 个起音
      const mid = (lo + hi) >> 1
      if (attacks[mid + 1] - base >= n) hi = mid
      else lo = mid + 1
    }
    return lo
  }

  // ---- A 段：往前吸上一行用不完的音 ----
  const bounds: number[] = []
  const absorbed: boolean[] = []
  // 上一行认领到哪儿的游标（等价于主循环的 `cursor`）。有了它，「上一行还差几个起音」
  // 才能从它的**实际开口**往后数：借走的音下一行不能再认领，从窗口下界数就把它们算重了。
  let cursorSec = Number.NEGATIVE_INFINITY
  lines.forEach((line, li) => {
    const plain = line.start - LYRIC_ONSET_TOL
    if (li === 0) { // 第一行前面没人认领，可以一路往前吸
      bounds.push(absorbFrom(targets, plain))
      absorbed.push(bounds[0] < plain)
      return
    }
    const words = needOf(lines[li - 1])
    const prevFloor = Math.max(bounds[li - 1], cursorSec) // 上一行的实际开口
    const usable = attacksBetween(prevFloor, plain) // 它在这段里最多能拿到几个起音
    const need = Math.min(words, usable) // 真正会占用几个（日文行按 mora 总数）
    let cand = plain
    let got = false
    const back = absorbFrom(targets, plain)
    if (back < plain) {
      // 它一个都用不到（窗口里没有起音／开口被前面的借音推后了）：整段都能让给本行
      if (need === 0) cand = back
      // 它刚好够：留够它要的起音，多出来的让给本行
      else if (need === words) {
        const j = nthAttack(idxAtOrAfter(prevFloor), need)
        if (j >= 0 && targets[j].t < plain) {
          let cut = targets[j].t + LYRIC_EPS
          // 上一行是「甲 乙」两句、而截点正切在第二句中间（休止前那一段装不下第二句），
          // 休止后整段又装得下下一行：把边界推到休止处，别把上一行的第二句劈成两截。
          // 《四季折の羽》行1「远山着素衣 寒梅冷香袭」：截点 17.65 把第二句切掉一半，
          // 十个音正好十个字，分配器没有余地，「寒」只能落进休止前那个 70 上。
          const pair = sentencePair(lines[li - 1])
          if (pair) {
            let rest = j + 1
            while (rest < targets.length && !targets[rest].isRest) rest += 1
            let prevRest = j
            while (prevRest >= 0 && !targets[prevRest].isRest) prevRest -= 1
            if (rest < targets.length && prevRest >= 0) {
              const after = attacksIn(attacks, prevRest + 1, j + 1)
              const nextPlain = li + 1 < lines.length ? lines[li + 1].start - LYRIC_ONSET_TOL : Number.POSITIVE_INFINITY
              if (after < pair[1] && attacksBetween(targets[rest].t, nextPlain) >= needOf(lines[li])) cut = targets[rest].t
            }
          }
          cand = Math.max(back, cut)
          got = true
        }
      }
      // 它本来就缺音（0 < need < 字数）：一个都不能让，再往前挪只会让它更缺
    }
    bounds.push(cand)
    absorbed.push(got)
    // 推进游标：上一行认领到哪儿；不够就按主循环同一套规则往后借（同一乐句内、碰到休止就停）
    let end = cand
    if (need > 0) {
      const j = nthAttack(idxAtOrAfter(prevFloor), need)
      if (j >= 0) end = targets[j].t + LYRIC_EPS
    }
    if (need < words) {
      let left = words - need
      for (let j = idxAtOrAfter(end); j < targets.length && left > 0 && !targets[j].isRest; j += 1) {
        if (!isAttack(j)) continue
        left -= 1
        end = targets[j].t + LYRIC_EPS
      }
    }
    cursorSec = end
  })

  // ---- B 段：上一行窗口里的起音不够它用，就把本行下界放宽到戳本身，把戳前那个音还回去 ----
  // 只收「正好补齐上一行」这一种：差得多说明是整行没音（时间轴问题），不是边界问题。
  for (let li = 1; li < lines.length; li += 1) {
    if (absorbed[li]) continue
    const prevWords = needOf(lines[li - 1])
    const prevNow = attacksBetween(bounds[li - 1], bounds[li])
    if (prevNow === 0 || prevNow >= prevWords) continue
    const cand = lines[li].start
    if (cand <= bounds[li]) continue
    if (attacksBetween(bounds[li - 1], cand) !== prevWords) continue
    // 下一行的下界在 B 段里可能还会被放宽（放宽＝下一行少一个音），所以按它**放宽之后**
    // 的样子估算，别依赖循环顺序。
    const nextUntil = li + 1 < lines.length
      ? Math.max(bounds[li + 1], lines[li + 1].start)
      : Number.POSITIVE_INFINITY
    if (attacksBetween(cand, nextUntil) < needOf(lines[li])) continue
    bounds[li] = cand
  }

  // ---- 段落分界：本行戳后紧接着换段时，把分界前的音让回去 ----
  // 上一行借音借到下一段的第一音上（实测《两人的画像》预副歌第一个音 #1' 被上一行拿去，
  // 第一句的「个」落在分界上、「一」反而在分界前）。只在分界落在戳后 0~0.3s、
  // 本行确实从分界前吸了音、且分界后装得下整行时才挪；分界前的音离戳超过 0.5s
  // 是上一句的收尾，不是本行首字（《疑神疑鬼》那种弱起不动）。
  // 「分界前的音」得真是分界**之前**的音：`structure.lab` 的段界常比 `beat.lab` 同一小节的拍点
  // 晚几毫秒（实测《夜桜街道》段界 2.4129、拍点与第一个唱音都在 2.4100），那种音就是分界这一句的
  // 起唱，让回去等于把首字从第一个音上踢掉、谱面留一个有音无词的空槽。容差与生成器侧段标落点
  // 同口径（jpfun-source 的 `sectionMarkIndexOf`：`min(0.05, 0.3 × 一拍秒数)`）。
  if (sectionStarts && sectionStarts.length > 0) {
    for (let li = 0; li < lines.length; li += 1) {
      const s = lines[li].start
      const b = sectionStarts.find((x) => x >= s - 1e-9 && x <= s + 0.3)
      if (b === undefined || bounds[li] >= b) continue
      const firstIdx = idxAtOrAfter(bounds[li])
      const head = firstIdx < targets.length ? targets[firstIdx] : null
      if (!head) continue
      const secPerQN = head.dur > 0 ? head.durSec / head.dur : 0
      const firstAtk = head.t
      if (!(firstAtk < b - Math.min(0.05, secPerQN * 0.3)) || firstAtk < s - 0.5) continue
      const nextPlain = li + 1 < lines.length ? lines[li + 1].start - LYRIC_ONSET_TOL : Number.POSITIVE_INFINITY
      if (attacksBetween(b, nextPlain) >= needOf(lines[li])) bounds[li] = b
    }
  }
  return bounds
}

/**
 * 一首歌的歌词行里，日文行的「字」和音不是一一对应：`続(つづ)く` 的 `続` 要唱两个 mora，
 * `横顔(よこがお)` 四个 mora 分给两个汉字。中文仍然一字一音——所以只有带 `weights`
 * 的行（日文／英文）可能走这个分配器，而且要有**真的多 mora／多音节**的字（权重 > 1）；
 * 权重全是 1 的行等于没有注音信息，仍回原来的 `pickWords`。
 *
 * 和 `pickWords` 的区别：`pickWords` 在 U 个音里挑 S 个「换音高点」，多出来的音只在
 * 同音高时才写延音；这里直接把 U 个音**切成 S 段**，每段长度尽量贴近这个字的 mora 数，
 * 段内除第一个音外都写 `-`（跨音高也写，因为那本来就是同一个字拖过去的）。
 * 汉字／英文词可以拖长，假名拖长的代价高一些（长音一般写在句尾）。
 */
const LYRIC_SPAN_CONT = 1 // 同音高、零间隔的连写音：写 `-` 本来就是这个意思，几乎免费
const LYRIC_SPAN_STRETCH = 3 // 可以拖长的字（汉字／英文词）多占一个音的代价
const LYRIC_SPAN_OVER = 8 // 假名多占一个音的代价
const LYRIC_SPAN_EMPTY = 4 // 行尾没盖住的音：比汉字拖长贵、比假名拖长便宜
const LYRIC_SPAN_SQUEEZE = 6 // 字比 mora 多（音不够）：一个 mora 挤掉的代价
const LYRIC_SPAN_SLACK = 8 // 一个字最多比 mora 多占几个音（防止超长行平方放大）

interface SpanPlan {
  /** 第 i 个字落在 `sung` 的哪个下标（0 基） */
  start: number[]
  /** 第 i 个字盖住几个音（≥1） */
  span: number[]
}

function weightedSpans(
  targets: SlotTarget[],
  sung: number[],
  weights: number[],
  stretch: boolean[],
): SpanPlan {
  const S = weights.length
  const U = sung.length
  const start = new Array<number>(S).fill(0)
  const span = new Array<number>(S).fill(1)
  if (S === 0 || U === 0 || S > U) return { start, span }
  if (S === 1) { span[0] = U; return { start, span } }
  const restCum = new Int32Array(targets.length + 1)
  for (let i = 0; i < targets.length; i += 1) restCum[i + 1] = restCum[i] + (targets[i].isRest ? 1 : 0)
  /** `sung[p]` 与 `sung[q]` 之间（不含两端）有没有休止 */
  const restBetween = (p: number, q: number) => restCum[sung[q]] - restCum[sung[p] + 1] > 0
  /** 一个字盖的 n 个音**内部**有没有休止：句中的呼吸落在两个字之间是正常的，落在字的延音里才是错的 */
  const restInside = (p: number, n: number) =>
    n > 1 && restCum[sung[p + n - 1]] - restCum[sung[p] + 1] > 0
  // 同音高、零间隔的连写音：`-` 挂在这里跟原写法一致，别让它因为「拖长要付代价」而留空
  const cont = new Array<boolean>(U).fill(false)
  for (let q = 1; q < U; q += 1) {
    const a = targets[sung[q - 1]]
    const b = targets[sung[q]]
    const same = a.pitch === undefined || b.pitch === undefined || a.pitch === b.pitch
    cont[q] = same && b.t - (a.t + a.durSec) <= 0.015 && !restBetween(q - 1, q)
  }

  /**
   * 第 i 个字从 `sung[p]` 起盖 n 个音：
   *   段内第 q 个音若还在这个字的 mora 数以内，是「一个 mora 摊在几个音上」，不要钱；
   *   超出 mora 才是拖长——汉字／英文词便宜，假名贵（长音通常写在句尾）；
   *   连写音（同音高零间隔）照旧最便宜，因为 `-` 在那里本来就是对的。
   * 盖不满 mora 数按每个 mora 罚 `LYRIC_SPAN_SQUEEZE`：宁可让汉字拖长，也别把 mora 挤掉。
   */
  const spanCost = (i: number, p: number, n: number) => {
    let c = n < weights[i] ? (weights[i] - n) * LYRIC_SPAN_SQUEEZE : 0
    for (let q = p + 1; q < p + n; q += 1) {
      if (cont[q]) c += LYRIC_SPAN_CONT
      else if (q - p < weights[i]) c += 0
      else c += stretch[i] ? LYRIC_SPAN_STRETCH : LYRIC_SPAN_OVER
    }
    return c
  }

  const dp: Float64Array[] = []
  const from: Int32Array[] = []
  for (let k = 0; k < S; k += 1) {
    dp.push(new Float64Array(U).fill(Number.POSITIVE_INFINITY))
    from.push(new Int32Array(U).fill(-1))
  }
  // 第一个字之前是空槽：晚开口按秒罚，和 `pickWords` 同一个口径
  for (let j = 0; j < U; j += 1) {
    dp[0][j] = (targets[sung[j]].t - targets[sung[0]].t) * LYRIC_LATE_START
  }
  for (let k = 1; k < S; k += 1) {
    for (let p = k - 1; p < U - 1; p += 1) {
      const base = dp[k - 1][p]
      if (!Number.isFinite(base)) continue
      const maxSpan = weights[k - 1] + LYRIC_SPAN_SLACK
      for (let j = p + 1; j < U && j - p <= maxSpan; j += 1) {
        const c = base + spanCost(k - 1, p, j - p) + (restInside(p, j - p) ? LYRIC_CROSS_REST : 0)
        if (c < dp[k][j]) { dp[k][j] = c; from[k][j] = p }
      }
    }
  }
  // 最后一个字可以停在任意音上：后面的音宁可空着，也不硬拖过休止
  let best = Number.POSITIVE_INFINITY
  let bestJ = -1
  let bestE = -1
  for (let j = S - 1; j < U; j += 1) {
    const base = dp[S - 1][j]
    if (!Number.isFinite(base)) continue
    for (let e = j; e < U; e += 1) {
      const c = base + spanCost(S - 1, j, e - j + 1)
        + (restInside(j, e - j + 1) ? LYRIC_CROSS_REST : 0)
        + (U - 1 - e) * LYRIC_SPAN_EMPTY
      if (c < best) { best = c; bestJ = j; bestE = e }
    }
  }
  if (bestJ < 0) {
    for (let i = 0; i < S; i += 1) start[i] = Math.min(i, U - 1)
    return { start, span }
  }
  start[S - 1] = bestJ
  for (let k = S - 1; k > 0; k -= 1) start[k - 1] = from[k][start[k]]
  for (let k = 0; k < S - 1; k += 1) span[k] = start[k + 1] - start[k]
  span[S - 1] = bestE - bestJ + 1
  return { start, span }
}

/**
 * 给一条扁平的发声时间轴排歌词槽。每行歌词先按时间圈住若干音，再把字数摊到这些音上：
 *   1. 音多字少：没选中的音写成延音 `{-}`（词尾拖长最常见）；行内第一个音必定领第一个字；
 *      有 `pitch` 时字优先落「换音高的那个音」（见 `pickWords`）；
 *   2. 字多音少：往后借音（这一行要几个音就往后拿几个，借走的下一行不再领）；整首剩下的音也不够
 *      才退回按音的时值**挤进同一个槽**（`{你好}`），一个字都不丢。
 *
 * 窗口首尾相接（`until` 就是下一行的 `from`），所以只有第一行允许往前吸音（见 `absorbFrom`）。
 * 窗口里的第一个休止是乐句边界：休止后装得下整行、或休止前只剩不到 0.6 秒短尾巴时，
 * 行首从休止后开始，不把上一句的收尾当成这一行的第一个字。
 * 前后都是休止的短孤音是上一句的转音尾音：占槽但既不领字也不写 `-`（见 `ornament`）。
 *
 * 连续同音高**不**并槽：中文流行里「同一音高连着唱几个字」太常见（一字一音），
 * 合并会把整句吃掉——实测《星愿》`穿越过浩瀚星间` 七个字落在 60·60·60·60·63·63·60 上。
 * 簇首规则只是在**音比字多**时决定谁不领字，不改槽的总数，所以那一行照旧一字一音。
 *
 * 休止只拿到空槽：休止占槽，但不给字（不给空槽后面整行会错位）。
 *
 * `options.solfa` 再走一道补唱名（十二音，规则见 `fillSolfa`）：配完词还没人唱的起音
 * 领一个唱名、它自己的延音槽写 `-`，休止留空。没有 `.lrc` 时整条谱就是这样按起音填的。
 */
export function planSlots(
  targets: SlotTarget[],
  lines: LyricLine[],
  options: { sectionStarts?: number[]; solfa?: boolean } = {},
): SlotPlan {
  const slots = targets.map(() => "")
  const ruby: (string | undefined)[] = targets.map(() => undefined)
  const detail: (SlotDetail | undefined)[] = targets.map(() => undefined)
  const warnings: string[] = []
  const stats: LyricStats = {
    lines: lines.length, exact: 0, melisma: 0, overflow: 0, packed: 0, borrowed: 0, unmatched: 0, notes: 0, missing: 0,
  }
  const homeless: string[] = []

  // 行边界默认是「下一行戳 − 容差」。容差会把戳前那一两个音判给下一行，代价是上一行少音；
  // 上一行因此挤槽、而下一行本来就够音时，把这个边界放宽到戳本身——那个音是上一句的收尾。
  // 实测《星愿》副歌首句 12 字 12 音，容差把最后一个音（53.82s，戳 54.04s）判给下一行，
  // 结果「在不」挤一个槽、下一行又多出一个延音 `-`；边界收到 54.04 后两行都一对一。
  // 只收「正好补齐上一行」这一种：差得多说明是整行没音（时间轴问题），不是边界问题。
  // 前后都是休止的孤音可能是上一句的转音尾音（《一个像夏天》187.26s 那个高音 1 是「密」滑上去的
  // i 尾音，发声不带声母）：它照样占时值、照样画音符，但**优先**不领字（见下面的候选筛选）。
  // 只有**短**孤音才这么算：两首歌实测分得很开——转音 1 拍，真正拉长的孤立音 3 拍
  // （《疑神疑鬼》236.55s 那句「尝」就是这种），长音照样要唱字。两侧也都得是真的休止：
  // 曲子最后一个音后面什么都没有，不能因此当成转音。
  // 紧挨着某一行戳的孤音不算尾巴，是这一句的起唱音（例外判据见 `ornamentPickups`）。
  const { ornament, pickupStamp } = ornamentPickups(targets, lines)
  // 休止之外的音都算「窗口里可用」：转音尾音也参与窗口与借音的算术——断音开头的
  // 短孤音（《灰烬》「凉薄」之间、126.86s 那句）本来就是唱词，把它们排除会让整行少音、
  // 首字被推到后面。领字时它们仍排在实音之后（见 `sung` 的筛选）。
  const singable = (i: number) => !targets[i].isRest

  // 每行的窗口都可以往前吸，不只第一行：起拍音掉在戳前容差线之外就成了「有音无词」。
  // 吸多少、什么时候反而要往后收，全在 `lyricBounds` 里，那里有完整的口径说明。
  const bounds = lyricBounds(targets, lines, singable, options.sectionStarts)

  // 字多音少时绝不把两个字挤进一个槽（`{你好}`）：那个音其实只唱一个字，挤槽还会把
  // 这一行后面的字全体往左挪一格。改成往后借音——同一乐句里（碰到休止就停）要几个音就拿几个音，
  // 借走的音下一行不能再领。乐句里借满了还差字，就是**谱面缺音**：那些字留空槽、不硬塞，
  // 计数进 `stats.missing`，并在末尾警告里报出总数（26 首实测 162 个字没有落点，全部来自缺音的行）。
  let cursor = 0
  const indexAtOrAfter = (t: number) => {
    let i = cursor
    while (i < targets.length && targets[i].t < t) i += 1
    return i
  }
  // 借音的算术必须和真正分配用的是同一个集合：分配时连音线后半段不领字（见下面 `sung`），
  // 所以这里只数起音。用 `singable` 数会把「5 - 5」这类弧算成可用的音，
  // 于是 `short` 偏小、该借的没借够，字白白留在谱外（26 首实测：缺字 202→162、上谱的字 9826→9848）。
  // 口径与 `lyricBounds` 共用同一个 `attackCum`（差别只是谓词：这里用 planSlots 的
  // `singable`，与那边的默认口径等价），窗口查询从 O(窗口) 降到 O(1)。
  const isAttack = (i: number) => singable(i) && targets[i].isAttack !== false
  const attacks = attackCum(targets, isAttack)
  const attacksBetweenIdx = (a: number, b: number) => attacksIn(attacks, a, b)
  // 延音段里夹没夹休止（权重分配写完 `-` 时要查）：一次前缀和，逐行 O(1)
  const restCum = new Int32Array(targets.length + 1)
  for (let i = 0; i < targets.length; i += 1) restCum[i + 1] = restCum[i] + (targets[i].isRest ? 1 : 0)

  for (let li = 0; li < lines.length; li += 1) {
    const line = lines[li]
    // 窗口下界可能已经往前吸过（见上面 bounds）；上界就是下一行的下界，窗口首尾相接
    let fromIdx = Math.max(cursor, indexAtOrAfter(bounds[li]))
    let untilIdx = li + 1 < lines.length ? indexAtOrAfter(bounds[li + 1]) : targets.length
    if (untilIdx < fromIdx) untilIdx = fromIdx
    const words = line.slots
    const S = words.length
    // 休止当乐句边界：本行的字若要跨到休止后面，而休止前那一段只是个「短尾巴」，就别从那里开口。
    // 否则一行会被休止劈成两截，开头那个音其实是上一句的收尾（实测《一个像夏天》行8
    // 「原来不是恋爱才有的情节」：原落在 56.90，57.18 是休止，来在 57.46）。
    // 判据两条，都不看「几个音」而看实际长度：休止后装得下整行，或者休止前只剩不到 0.6 秒
    // 的残音。行首长音＋休止＋下半句是正常写法，不能动（测试 FLAT）。
    //
    // 第一行不跳：它前面没有上一句，休止前那个音只可能是本行的弱起。从前照跳不误，
    // 把 lyricBounds 特意吸进来的首音又丢掉（实测《灰烬》行1：30.29 那个音被跳过，
    // 丹落到 30.86，而同一旋律的行3「凉薄」把首字放在休止前那个音上，两条谱面自相矛盾）。
    if (S > 1 && li > 0) {
      // 跳过一段休止后可以再跳一段：中间只隔着一个孤转音时（前后都是休止），
      // 那一段往往还是上一句的尾巴，真正的乐句在它后面（见下面的 `skipped` 判据）。
      let skipped = false
      for (let r = fromIdx; r < untilIdx; r += 1) {
        if (!targets[r].isRest) continue
        // 尾巴长度只从戳前容差线起算：行首窗口往前吸来的前奏音不能算进「休止前的短尾巴」，
        // 否则吸进来的音会把尾巴撑过 0.6 秒，本该跳过休止开口的行被拉到休止前面起唱
        // （实测《昔巷旧梦》行4：吸来 1.41 秒后尾巴 0→1.41，整行劈在休止上）。
        const ref = Math.max(targets[fromIdx].t, line.start - LYRIC_ONSET_TOL)
        const tail = targets[r].t - ref
        // 「休止后装得下整行」同样只数起音：连音线后半段不领字，把它算成可用的音会让本行
        // 跳到休止后面开口，把戳上那几个音（本行真正的起唱）整段丢掉
        // （实测《夏岚の夜》第13行：休止后 9 个槽里只有 8 个起音，跳过去就丢了戳上的 5 个音）。
        const have = attacksBetweenIdx(r + 1, untilIdx)
        // 借音能走的范围（碰到下一个休止就停）够不够装下整行。和 `have` 分开算：
        // 装得下不代表该跳（戳后那半句就是本行，见下面的 `holdOver`），装不下就一定不能跳。
        let after = r + 1
        let fits = 0
        while (after < targets.length && fits < S && !targets[after].isRest) {
          if (isAttack(after)) fits += 1
          after += 1
        }
        // 断音开头：休止前那个音正好落在戳上（±容差）时，它是本行第一个字，不是上一句的尾巴。
        // 只认戳上的音——戳前吸来的前奏音（《一个像夏天》行4 那个音在戳后 0.53s）和戳前
        // 1.5 秒的收尾音（《昔巷旧梦》行45）都在容差外，照样跳过休止开口。
        let firstBefore = -1
        for (let q = fromIdx; q < r; q += 1) if (isAttack(q)) { firstBefore = q; break }
        // 戳其实指着上一行那个音（它离戳更近），窗口里第一个音只是它后面的过门：
        // 只要休止后这一句装得下整行（含往后借音），就别把过门当本行首字。
        // 《一个像夏天》行28「朋友比情人还死心塌地」：戳 138.25 紧贴上一行借走的 138.20，
        // 后面两个 16 分音是过门；同旋律的行11 戳落在 66.43 之前，本来就跳过休止开口。
        const prevNearer = firstBefore >= 0 && fromIdx > 0 && !targets[fromIdx - 1].isRest
          && Math.abs(targets[fromIdx - 1].t - line.start) < Math.abs(targets[firstBefore].t - line.start)
        const ownHead = firstBefore >= 0
          && ((targets[firstBefore].t >= line.start - LYRIC_ONSET_TOL
            && targets[firstBefore].t <= line.start + LYRIC_ONSET_TOL)
            // 前后都是休止的孤音离本行戳 ≤ `LYRIC_ORNAMENT_PICKUP_SEC`、中间不发声：它就是本句
            // 的起唱音，容差比 `LYRIC_ONSET_TOL` 宽（判据见 `ornamentPickups`）。只认**本行**的戳，
            // 别行的戳认领过这个音就不能算本行首字。
            || pickupStamp[firstBefore] === line.start)
          && !(prevNearer && fits >= S)
          // 前后都是休止的孤转音是上一句的转音尾音（见 `ornamentPickups`）：戳正好指着它（《一个像夏天》
          // 行43 的「如」戳 187.11 指着 187.26 那个转音）也不能把它当本行首字——休止后的乐句
          // 装得下整行时，首字该落在真正的起唱上（188.38）。
          && !(ornament[firstBefore] && fits >= S)
        // 戳落在一个「从戳前就开始响、一直响到休止」的长音里：戳后休止前再没有别的起音，
        // 戳本身几乎就在休止上——那是上一句留下的拖长，不是本行第一个字。
        // 只要休止后装得下整行，本行就该从休止后开口（《一个像夏天》行9「如」落在 60.83
        // 那个 2 拍长音上，61.63 的戳就在它尾端、61.95 就休止，整句「如果不是你」其实在休止后）。
        let lastBefore = -1
        for (let q = r - 1; q >= fromIdx; q -= 1) if (isAttack(q)) { lastBefore = q; break }
        const holdOver = lastBefore >= 0 && fits >= S
          && targets[lastBefore].t < line.start - LYRIC_ONSET_TOL
          && targets[lastBefore].t + targets[lastBefore].durSec >= line.start - LYRIC_ONSET_TOL
          && targets[r].t - line.start < 0.6
        // 休止前只剩一个「从戳前就响、一直响到休止」的长音，休止后又装得下整行：这个长音是
        // 上一句留下的拖长，本行整个落在休止后（《一个像夏天》行26「如果不是你」：戳 132.88
        // 落在 132.59–133.71 那个 2 拍长音里，起点只差 0.01 秒就够不着 `holdOver` 的容差线，
        // `ownHead` 又把这个拖长的尾音当成了本行首字；同旋律的行9／行16 都从休止后起唱）。
        // 只认 2 拍以上的长音：1 拍音恰好顶着戳是正常的弱起（《上弦之月》行19「鮮」）。
        const heldTail = lastBefore >= 0 && fits >= S
          && targets[lastBefore].dur >= 2
          && targets[lastBefore].t <= line.start
          && targets[lastBefore].t + targets[lastBefore].durSec >= targets[r].t - LYRIC_EPS
          && attacksBetweenIdx(fromIdx, r) <= 1
        // 休止前这一段正好是整行（起音数不多不少等于字数），而且戳就落在这段里：本行根本
        // 不用跨休止，别被「残音太短」「戳在休止上」推到休止后（《酸酸甜甜》行10「这就是
        // 真的我」：57.49 起的 6 个起音正好是这一行，戳 59.39 就在休止 59.41 前 0.02 秒）。
        // 用「等于」不用「大于等于」：多出来的音说明这一段还带着上一句的尾巴，那种整行
        // （《酸酸甜甜》行12 窗口里 7 个起音、6 个字）本来就该跳。
        // 戳必须落在这段里：戳在休止后（《疑神疑鬼》行20–22，戳 139.90 在休止 139.65 后）
        // 或戳在休止上（"12. Silent love" 行7，戳 53.37 落在 53.19–53.63 的休止里）时，
        // 休止前那段属于上一句，不能因为正好装满整行就留下。
        const exactBefore = attacksBetweenIdx(fromIdx, r) === S
          && line.start >= targets[fromIdx].t - LYRIC_ONSET_TOL
          && line.start <= targets[r].t
        // 「残音」只量长度，不数音数：休止前那几个音算不算本行起唱由戳定（见 `ownHead`）。
        // 按音数兜底（容差线后挤着两个以上起音就当起唱）会把《一个像夏天》行11
        // 「朋友比情人还死心塌地」的「朋友」放到休止前那两个 16 分音上，同旋律的行18／行35
        // 也一样。去掉后这三行都从休止后起唱，与逐行吸音之前的版本一致。
        // 戳上就有起音时它就是本行第一个字，上面几条跳过休止的判据都不该生效：
        // 窗口变长（多 mora 的行会往前后多要几个音）会让「休止后装得下整行」突然成立，
        // 从前会把戳上的音整段丢掉、整行往后挪一句（实测《上弦之月》行18「降り続く」、
        // 行14「倾いた」，戳后的第一个音在 0.3 秒内，却被判成上一句的尾巴）。
        // `heldTail` 是唯一能压过 `ownHead` 的判据：戳落在这个长音里，它就不是本行首字。
        if (heldTail || (!ownHead && !exactBefore && (have >= S || tail < 0.6 || holdOver))) {
          // 再跳一段休止只允许两种落点：还在本行自己的窗口里、且离戳不超过 2 秒（与 A 段
          // 往前吸音同口径）。跳出窗口或跳得太远，说明那段乐句属于后面的行，把整行拽过去
          // 会把下一行挤走（实测《千葉紗子·ひかり》行13：连跳四段休止，整行被拖后 40 秒）。
          if (skipped && (r + 1 >= untilIdx || targets[r + 1].t - line.start > LYRIC_BACK_ABSORB)) break
          fromIdx = r + 1
          skipped = true
          continue
        }
        break
      }
    }
    let short = S - attacksBetweenIdx(fromIdx, untilIdx)
    let borrowFrom = Number.POSITIVE_INFINITY
    if (short > 0) {
      // 借音只在同一乐句里：碰到 0.6 s 以上的真停顿就停。跨真停顿借槽说明休止前那个长音
      // 把音吞了（实测《酸酸甜甜》行36「等」是 3 拍长音，把「待着」的音吃掉，后面六个字
      // 只能借过休止），那种账要回谱面拆音，不能靠借下一句的音掩盖。
      const before = untilIdx
      let stop = untilIdx
      // 0.6 s 以内的休止是换气，不是乐句边界：和上面「残音」用同一把尺。
      // 16 分休止（约 0.3 s）在转写里很密，把它当边界会让本来跨这一口气的一句
      // 借不到音、整句落到下一句的音上（实测《世末歌者》行 22「都融进了泡沫里」）。
      while (stop < targets.length) {
        if (!targets[stop].isRest) { stop += 1; continue }
        let next = stop
        while (next < targets.length && targets[next].isRest) next += 1
        if (next >= targets.length || targets[next].t - targets[stop].t >= 0.6) break
        stop = next
      }
      let j = untilIdx
      while (j < stop && short > 0) {
        if (isAttack(j)) short -= 1
        j += 1
      }
      if (short <= 0) {
        untilIdx = j
        borrowFrom = before
        stats.borrowed += 1
      }
    }
    cursor = untilIdx
    const own: number[] = []
    for (let i = fromIdx; i < untilIdx; i += 1) own.push(i)
    const sungAll = own.filter((i) => singable(i))
    // 连音线只有开端分配槽：后半段不是重新起音，一律不领字，只写成 `-`。
    // 一行剩几个字就对应几个起音；多出来的字留给谱面（拆长音／拆连音线），
    // 不再把字挤在起音上，也不跨休止借槽来凑。
    // 转音尾音先不进候选：实音够这一行的字数时它只是上一句的滑音；实音不够时才补进来，
    // 少丢几个字（《灰烬》的断音开头就是这种——「凉薄」之间那个短孤音其实是「薄」）。
    // 一个实音都没有的行不补：整行落在转音上说明本来就没配上音（测试见「短孤音」那条）。
    const attacksAll = sungAll.filter(isAttack)
    const realAttacks = attacksAll.filter((i) => !ornament[i])
    const sung = realAttacks.length >= S || realAttacks.length === 0 ? realAttacks : attacksAll
    const tieSlots = sungAll.length - sung.length
    const U = sung.length
    if (U === 0) {
      stats.unmatched += 1
      if (homeless.length < 3) homeless.push(`第 ${li + 1} 行（${line.start.toFixed(1)}s）「${line.text.slice(0, 12)}」`)
      continue
    }

    // 日文／英文行：字和音不是一一对应（汉字读多个 mora、英文词有多个音节）。
    // 带真实权重（有注音／多音节词，`weights > 1`）的行不走「一字一槽」，而是把这一行的
    // 起音切成 S 段（见 `weightedSpans`）：段首写字，段内其余音写 `-`，跨音高也写，
    // 因为那本来就是同一个字拖过去的。权重全是 1 的日文行等于没有注音信息，仍用 `pickWords`。
    const spans = U > S && line.weights?.length === S && line.stretch?.length === S
      && line.weights.some((w) => w > 1)
      ? weightedSpans(targets, sung, line.weights, line.stretch)
      : null


    // 1) 分字：每个音先领 1 个字，多出来的字按音的时值补（最大余数法，保证顺序单调）
    let counts: number[] = []
    // 中文行「甲 乙」两个分句碰上乐句里的休止：按休止切开，两句各管一段，第二句的首字
    // 就不会落到休止前那个音上（判据见 `sentencePair`/`sentenceSplitAt`）。
    const pair = spans ? null : sentencePair(line)
    const cut = pair ? sentenceSplitAt(targets, sung, pair[0], pair[1]) : -1
    // 本行的戳认领的那个孤音（弱起）：它后面那个休止不算乐句边界（判据见 `ornamentPickups`、`pickWords`）
    const pickupHere = pickupStamp.map((s) => s === line.start)
    if (spans) {
      // 每个字占几个音由 `spans` 决定，槽位在下面按段填写；这里不走「一音几个字」
    } else if (cut > 0) {
      // 第一句只认前 `head` 个音，休止前多出来的音挨着休止丢掉——它是第二句的起拍／转音尾巴。
      // 让 DP 自己挑会挑到中间的同音高碎音，把第一句的末字推到休止前最后一个音上
      // （《没那么简单》「相愛沒有那麼容易 每個人有他的脾氣」：9 个音 8 个字）。
      const head = pair![0]
      counts = [
        ...new Array(head).fill(1),
        ...new Array(cut - head).fill(0),
        ...pickWords(targets, sung.slice(cut), pair![1], ornament, pickupHere),
      ]
      if (U === S) stats.exact += 1
    } else if (U === S) {
      counts = sung.map(() => 1)
      stats.exact += 1
    } else if (U > S) {
      // 行戳每行都传：isOwnHeadBreath 内部按 own-head＋戳后长音高潮＋短换气＋词跨句中自判，
      // 短尾巴/carry 长音/换气前已够唱完的行返回 false；li>0 的 fromIdx 跳过块仍是拖尾/carry 主判据。
      counts = pickWords(targets, sung, S, ornament, pickupHere, line.start)
    } else {
      // 一个音只唱一个字：多出来的字留空槽，让人一眼看见这里缺音，不再挤在同一音上。
      counts = sung.map(() => 1)
      stats.missing += S - U
      stats.overflow += 1
      if (stats.overflow <= 8) {
        warnings.push(`歌词第 ${li + 1} 行（${line.start.toFixed(1)}s）${S} 个字只有 ${U} 个起音，多出的 ${S - U} 个字没有落点：${line.text.slice(0, 24)}`)
      }
    }

    // 权重分配的结果摊成每个起音槽的文本：段首是那个字，段内其余音是延音。
    // 段里夹了休止就断开——休止后面的音不能再挂前面的字，不然看起来像拖过了整句停顿。
    let slotAt: string[] | null = null
    let rubyAt: (string | undefined)[] | null = null
    if (spans) {
      slotAt = sung.map(() => "")
      rubyAt = sung.map(() => undefined)
      for (let k = 0; k < S; k += 1) {
        const st = spans.start[k]
        if (st < 0 || st >= U) continue
        slotAt[st] = words[k]
        rubyAt[st] = line.ruby?.[k]
        let chain = true
        for (let q = st + 1; q < Math.min(st + spans.span[k], U); q += 1) {
          if (restCum[sung[q]] - restCum[sung[q - 1] + 1] > 0) chain = false
          if (chain) slotAt[q] = "-"
        }
      }
    }

    // 延音 `-` 的语义是「上一个字继续唱」，所以延长链必须链在一个真的字上。
    // 从本槽往前，凡是同音高、零间隔、且不是休止的槽都算同一条延长链；链头那一格
    // 必须是本行拿到的字（或本行已经写下的延音）。换音高、有缝、或链头是空槽／休止／
    // 别的行，都说明这里没有字可延长——留空槽。
    // 老写法只比「前一个被选中的起音」`sung[i-1]`，可那个起音自己可能 counts=0、槽是空的，
    // 于是 `-` 挂在空槽下面：《酸酸甜甜就是我》行1「叭」27.01 唱完，27.73 有 1.5s 休止，
    // 间奏的 28.45/#5 没拿到字，28.69/#5 却因为与它同音高零间隔被写成延音，看着像「叭」拖过了间奏
    // （26 首实测：1072 个延音槽里 213 个是这种孤儿，174 个前一个是空槽、39 个紧接休止）。
    const continuesPrevious = (at: number) => {
      for (let j = at; j > 0;) {
        const p = j - 1
        const a = targets[p]
        const b = targets[j]
        const same = a.pitch === undefined || b.pitch === undefined || a.pitch === b.pitch
        if (a.isRest || !same || b.t - (a.t + a.durSec) > 0.015) return false // 链断了：音换了／有缝／休止
        const d = detail[p]
        if (d && d.line === li && slots[p] !== "") return true // 链头是本行的字或本行已写下的延音
        j = p // 同一条延长链上的空槽（连音线后半段还没写、或本行没配上字的音），继续往前找链头
      }
      return false
    }
    // 连音线后半段接的是它自己那一段起音（tie 本就连同一个音，不看音高写法），
    // 所以只要求前一格是本行真配上字的槽；否则这个 `-` 延长的是空槽。
    const extendsOwnAttack = (at: number) => {
      const d = detail[at - 1]
      return !!d && d.line === li && slots[at - 1] !== ""
    }

    // 2) 落槽：带权重的行按 `slotAt` 写；其余行第 i 个音拿 counts[i] 个字
    //    （0 个＝延音 `-`，首字之前的音留空）
    let word = 0
    let placedBefore = false
    sung.forEach((targetIndex, i) => {
      let slot = ""
      let mark: string | undefined
      if (slotAt) {
        slot = slotAt[i]
        mark = rubyAt?.[i]
      } else if (counts[i] > 0) {
        const first = word
        slot = words.slice(word, word + counts[i]).join("")
        mark = line.ruby?.[first]
        word += counts[i]
        placedBefore = true
        if (counts[i] > 1) stats.packed += 1 // 哨兵：一音两字是硬禁，正常永远 0；不是 0 就说明分配器被改坏了
      } else if (placedBefore) slot = continuesPrevious(targetIndex) ? "-" : ""
      if (slot) {
        slots[targetIndex] = slot
        if (mark) ruby[targetIndex] = mark
        detail[targetIndex] = targetIndex >= borrowFrom ? { line: li, word: slot, borrowed: true } : { line: li, word: slot }
        if (slot === "-") stats.melisma += 1
      }
      stats.notes += 1
    })

    // 3) 没进候选的延音线后半段照样占槽：写 `-`，不领字
    if (tieSlots > 0) {
      const firstSung = sung[0]
      for (const i of own) {
        if (!singable(i) || targets[i].isAttack !== false || i < firstSung || slots[i]) continue
        if (!extendsOwnAttack(i)) continue // 连它自己那一段音都没配上字，后半段延长的是空槽
        slots[i] = "-"
        detail[i] = i >= borrowFrom ? { line: li, word: "-", borrowed: true } : { line: li, word: "-" }
        stats.melisma += 1
        stats.notes += 1
      }
    }
  }
  if (stats.missing > 0) {
    // 逐行告警只列前 8 行，总数必须另外报一次：否则字被丢掉却看不出丢了几个
    warnings.unshift(`有 ${stats.missing} 个字在本乐句借不到音、只能留空（分布在 ${stats.overflow} 行）`)
  }
  if (stats.borrowed > 0) {
    warnings.push(`有 ${stats.borrowed} 行字比音多，已往后借音`)
  }
  if (stats.unmatched > 0) {
    warnings.unshift(`歌词有 ${stats.unmatched} 行落在没有音符的时间里，这些字上不了谱：${homeless.join("、")}${stats.unmatched > homeless.length ? " …" : ""}`)
  }
  // 补唱名排在配词之后：词优先，只有没人唱的起音才领唱名（规则见 `fillSolfa`）
  const solfaFilled = options.solfa ? fillSolfa(slots, targets) : 0
  return { slots, ruby, warnings: warnings.slice(0, 12), stats, detail, solfaFilled }
}

/**
 * 把一个声部的小节（必须带真实秒数锚点）摊成扁平时间轴：每个模型事件一个发声位置。
 * 小节没有锚点就返回 null——配不了歌词，也不能假装按 BPM 推。
 */
export function voiceTargets(voice: AbcVoice): { targets: SlotTarget[]; keys: string[] } | null {
  const targets: SlotTarget[] = []
  const keys: string[] = []
  // 连音线跨小节，状态要留在小节循环外面
  let tiedInto = false
  for (const bar of voice.bars) {
    const sec = barSeconds(bar)
    if (!sec) return null
    let qn = 0
    for (const [index, ev] of bar.events.entries()) {
      const dur = ev.dur.num / ev.dur.den
      // 完整单旋律里器乐段的音（singable=false）当休止：占一个空槽但不再分到歌词
      const rest = ev.kind !== "note" || ev.singable === false
      targets.push({
        t: sec.start + qn * sec.secPerQN,
        dur,
        durSec: dur * sec.secPerQN,
        isRest: rest,
        pitch: rest || ev.midi === null ? undefined : String(ev.midi),
        midi: rest || ev.midi === null ? undefined : ev.midi,
        isAttack: rest || !tiedInto,
        // 谱面拼写（含调号）才认：字母都拼不出来的事件（`letter: null`）没有写法可依据，
        // 留给唱名的走向判据，别把「没写法」当成「本位音」
        writtenAcc: ev.kind === "note" && ev.letter !== null ? ev.accidental : undefined,
      })
      tiedInto = ev.kind === "note" && ev.tieToNext === true
      keys.push(lyricKey(voice.name, bar.index, index))
      qn += dur
    }
    // 小节末尾没写满的静音也要占一个休止槽：谱面渲染时会补 `0`（jpfun-source 的补休止），
    // 排词这边看不见它，就会把下一句的字抬到休止前那个音上——「如果」的「如」落到了
    // 休止之前（实测《一个像夏天》行9：如 在 60.83s，戳 61.63s，音在 61.65 结束，后面才休止）。
    // 口型与渲染一致：第 0 小节（弱起）不补，除非它整小节空着。
    const barQN = (bar.meter[0] * 4) / bar.meter[1]
    const pad = barQN - qn
    if (pad > 1e-9 && (bar.index > 0 || bar.events.length === 0)) {
      targets.push({
        t: sec.start + qn * sec.secPerQN,
        dur: pad,
        durSec: pad * sec.secPerQN,
        isRest: true,
        pitch: undefined,
        isAttack: false,
      })
      keys.push(lyricKey(voice.name, bar.index, bar.events.length))
    }
  }
  return { targets, keys }
}

/** 弱起回扩的上限与前面需要的休止，单位都是四分音符（QN） */
const PICKUP_CAP_QN = 1
const PICKUP_REST_QN = 0.5
/** 唱词行戳的余量：行戳落在「挂点+0.15s」之后、「原边界+0.2s」之前 → 弱起音不属于这段 */
const PICKUP_LINE_GRACE = 0.15
const PICKUP_LINE_TAIL = 0.2

/** 弱起回扩用的网格：发过声的区间（音，含延音链每段）+ 小节（起止秒、一拍几秒） */
export interface PickupGrid {
  sounding: { start: number; end: number }[]
  bars: { start: number; end: number; secPerQN: number }[]
}

/** 从声部搭回扩网格（小节必须带真实秒数锚点，否则返回 null） */
export function pickupGridOfVoice(voice: AbcVoice): PickupGrid | null {
  const model = voiceTargets(voice)
  if (!model) return null
  const bars: PickupGrid["bars"] = []
  for (const b of voice.bars) {
    const sec = barSeconds(b)
    if (!sec) return null
    bars.push({ start: sec.start, end: b.endSec as number, secPerQN: sec.secPerQN })
  }
  return { sounding: pickupSounding(model.targets), bars }
}

/** 目标轴里的非休止槽 → 发声区间 */
export function pickupSounding(targets: { t: number; durSec: number; isRest: boolean }[]) {
  return targets.filter((x) => !x.isRest).map((x) => ({ start: x.t, end: x.t + x.durSec }))
}

/**
 * 段落边界回扩到弱起的第一个音（只改 `t`，其余字段原样）。
 *
 * `structure.lab` 的段起点常正好压在小节线上，但唱进去的那几个音在小节线之前：
 * 回音实测 chorus 边界 66.820 = 小节线，而「只」在 65.897（64.975→65.897 空了一拍），
 * 标签挂在小节线那个音上就成了挂在「回」，比唱词晚一个字。转调早年撞过同一件事，
 * 那边用 `pullIntoPickup`——但它「回扩前整小节必须安静」的守卫是给首调 `@key` 的播放
 * 语义写的（一行只认一个调），段落标签只是文字，所以这里换成弱起自己的判据：
 * 回扩串首尾相接、长度 ≤1 拍、串之前有 ≥0.5 拍休止（否则那是连贯跑句，不是弱起），
 * 并且没有别的音叠在串上。
 *
 * 给了唱词行戳（`lineStamps`，`.lrc` 每行第一个时间）还要再过一道：**弱起那个音不能比
 * 本段第一句唱词更早开唱**。实测 96 首里 148 处回扩有 13 处栽在这儿——弱起音先于行戳
 * 0.2~0.5s 开始，说明它带的是上一句的尾字（如 两人的画像 边界 23.180、行戳 23.060、
 * 弱起音 22.837），段落其实仍从小节线起；这类回扩把标签提前一个音，命中数不升反降。
 * 行戳本身常比真正开口早一点（回音「只」：戳 65.620、音 65.897），所以留 0.15s 余量；
 * 行戳也可能晚于小节线几十毫秒（終わりなき空 bridge：边界 195.400、戳 195.430），
 * 所以窗口往后多看 0.2s。没有唱词（纯器乐、`--lyrics none`）时这道守卫不参与。
 */
export function pullSectionsToPickup<T extends { t: number }>(sections: T[], grid: PickupGrid | null, lineStamps?: number[]): T[] {
  if (!grid || sections.length === 0 || grid.sounding.length === 0) return sections
  return sections.map((s) => {
    // 边界所在小节（与 fromlab 的段落归属同一套容差），回扩只在它的前一小节里找
    const rawT = s.t
    const EPS = 0.05
    let bi = grid.bars.findIndex((b) => rawT >= b.start - EPS && rawT < b.end - EPS)
    if (bi < 0) bi = grid.bars.findIndex((b) => rawT >= b.start - 0.02 && rawT < b.end)
    if (bi < 1) return s
    const pb = grid.bars[bi - 1]
    const tol = Math.min(0.05, pb.secPerQN * 0.3)
    const inBar = grid.sounding.filter((n) => n.start >= pb.start - 0.02 && n.end <= rawT + tol)
    let earliest = rawT
    let cur = rawT
    for (let guard = 0; guard < 16; guard += 1) {
      const hit = inBar.find((n) => Math.abs(n.end - cur) <= tol && n.start < cur - 1e-6)
      if (!hit) break
      if (rawT - hit.start > PICKUP_CAP_QN * pb.secPerQN + 1e-6) break
      earliest = hit.start
      cur = hit.start
    }
    if (earliest === rawT) return s
    // 回扩串之前必须是休止：连着跑句往回吃只是把标签提前一个音，不是找到段首
    const before = grid.sounding.filter((n) => n.end <= earliest + tol && n.start < earliest - 1e-6)
    const last = before.length > 0 ? before[before.length - 1] : null
    if (last && earliest - last.end < PICKUP_REST_QN * pb.secPerQN - 1e-6) return s
    if (grid.sounding.some((n) => n.start < earliest - 1e-6 && n.end > earliest + tol)) return s
    // 唱词那道关：窗口里有行戳 → 弱起音带的是上一句的字
    if (lineStamps?.some((x) => x > earliest + PICKUP_LINE_GRACE && x < rawT + PICKUP_LINE_TAIL)) return s
    return { ...s, t: earliest }
  })
}

/**
 * CLI 侧：把一个声部（小节必须带真实秒数锚点，来自 .lab / events JSON）摊成时间轴，
 * 排完词再换算回渲染层用的 `声部|小节|事件序号` 表。
 * `options.solfa` 时没有歌词行也照跑——整条按起音补唱名。
 */
export function planLyrics(
  voice: AbcVoice,
  lines: LyricLine[],
  options: { sectionStarts?: number[]; solfa?: boolean } = {},
): LyricPlan | null {
  const model = voiceTargets(voice)
  if (!model) return null
  const { targets, keys } = model
  if (targets.length === 0 || (lines.length === 0 && !options.solfa)) return null
  const plan = planSlots(targets, lines, options)
  const byEvent = new Map<string, string>()
  const rubyByEvent = new Map<string, string>()
  plan.slots.forEach((slot, i) => { if (slot) byEvent.set(keys[i], slot) })
  plan.ruby.forEach((mark, i) => { if (mark) rubyByEvent.set(keys[i], mark) })
  // 每行第一个落字的音（`-` 是延音，不算落字）：段落标签挂它，见 jpfun-source 的 sectionMarkIndexOf
  const lineStartKeys = new Set<string>()
  const lineSeen = new Set<number>()
  plan.detail.forEach((d, i) => {
    if (!d || d.word === "-" || lineSeen.has(d.line)) return
    lineSeen.add(d.line)
    lineStartKeys.add(keys[i])
  })
  return {
    byEvent, rubyByEvent, lineStartKeys,
    warnings: plan.warnings, stats: plan.stats, solfaFilled: plan.solfaFilled,
  }
}


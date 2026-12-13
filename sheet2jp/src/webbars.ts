/**
 * 「脚本里的第 k 小节」↔「秒」这一层网格，配词（`weblyric.ts`）与和弦注入（`webchord.ts`）共用。
 *
 * 为什么单独一个文件
 * ------------------
 * 这两件事都要求同一个口径：谱面上的小节线数、`downbeat.lab` 的行数、弱起、整小节静音折叠，
 * 任何一处两边算法不同，网页看到的和弦就会比唱词晚一小节。所以这段从 `attachLyrics` 里
 * 原样搬出来，不重写、不改判据——搬动前后的配词结果必须逐字节相同（`test/weblyric.test.ts` 里
 * 「downbeat 行数多一行」「休止折叠还原」那两条回归用例就是它的护栏）。
 */
import { compilePlayback, compileScore } from "jpfun"

/** Fraction／number → 秒与拍都按 number 算 */
export function beatOf(value: any): number {
  if (typeof value === "number") return value
  if (typeof value?.toNumber === "function") return value.toNumber()
  if (value && Number.isFinite(value.numerator) && Number.isFinite(value.denominator) && value.denominator !== 0)
    return value.numerator / value.denominator
  return Number.NaN
}

/** 谱面的拍号（每小节拍数）；变拍号返回 0——等分小节会算错，宁可退回速度映射 */
export function meterQN(compiled: ReturnType<typeof compileScore>, source: string): number {
  const meters = (compiled.layout.objects as any[])
    .filter((o) => o.ast?.constructor?.name === "MeterFunction" && o.ast?.sourceSpan)
  if (meters.length > 1) return 0
  const text = meters.length
    ? source.slice(meters[0].ast.sourceSpan.start, meters[0].ast.sourceSpan.end) : ""
  const m = /(\d+)\s*\/\s*(\d+)/.exec(text)
  return m ? (Number(m[1] * 4) / Number(m[2])) : 0
}

/** 一个声部块 `N(名): { ... }` 在脚本里的位置 */
export interface VoiceBlock {
  name: string
  /** `{` 之后一个字符（内容起点） */
  start: number
  /** 配对的 `}` 位置（内容终点） */
  end: number
}

/**
 * 找出 `N:`／`N(名):` 的块。花括号按层数配对——谱面里 `@up({1}, @text("Dm"))` 这类
 * 内层花括号是成对的，所以计数不会跑偏（除非和弦文本里写了裸 `}`，那种脚本本来也编译不过）。
 *
 * 网格的 `target` 就是它：多声部脚本每个块各写一遍小节线，不裁到一块里会把小节数算成两遍。
 */
export function findVoiceBlocks(source: string): VoiceBlock[] {
  const out: VoiceBlock[] = []
  const re = /^N(?:\(([^)]*)\))?:[^\S\n]*\{/gm
  let m: RegExpExecArray | null
  while ((m = re.exec(source))) {
    let depth = 1
    let i = m.index + m[0].length
    for (; i < source.length && depth > 0; i += 1) {
      const ch = source[i]
      if (ch === "{") depth += 1
      else if (ch === "}") depth -= 1
    }
    if (depth !== 0) break // 没闭合：剩下的交给 jpFun 报错，这里不再猜
    out.push({ name: (m[1] ?? "").trim(), start: m.index + m[0].length, end: i - 1 })
  }
  return out
}

export interface BarGridInput {
  /** 待注入脚本的编译结果 */
  compiled: ReturnType<typeof compileScore>
  /** 待注入脚本（注入前） */
  source: string
  /** 目标声部块（null=全文单声部）；小节线只数这个块里的，才不会把小节数算成两遍 */
  target: { start: number; end: number } | null
  /** `downbeat.lab` 每小节起点秒数；给不上就退回谱面速度映射 */
  downbeat: number[] | null
  /** 最后一个占槽节点的拍位：lab 只要覆盖到这里就算对得上（尾巴那几个静音小节 lab 常常没有） */
  lastSlotBeat: number
  /**
   * 音频时间参照（秒）：配词给词行戳、和弦注入也给同一份词行戳。lab 比小节线多出行时，
   * 那些行可能是「末小节收口」（尾巴），也可能是「谱面开始前的 downbeat」（头）——
   * 拿这些戳对两种映射各算一遍「戳到最近槽位」的误差，取对齐明显更好的那个。
   * 不给就按老口径当收口（配词与和弦必须给同一份，否则两边判决不同、和弦比唱词错一节）。
   */
  alignStamps?: number[] | null
}

export interface BarGrid {
  /** 播放计划（拍→秒的速度事件、note-on 都从这儿来），调用方复用同一次编译的结果 */
  plan: ReturnType<typeof compilePlayback>
  /** 每条小节线的结束拍位（已按 lab 还原过被 `@rest` 折掉的线） */
  barEnds: number[]
  /** 对齐成功时才是可用的 downbeat 行；对不上返回 null（退回速度映射） */
  lab: number[] | null
  /** 谱面首小节是弱起：lab 的第一行是第一个完整小节，各小节起点要往前错一位 */
  pickupBar: boolean
  /** 开头 `@rest(n)` 折叠整小节静音时 lab 在「头」多出的行数：第 k 小节起点取 lab[k+headExtra]（与 pickupBar 互斥） */
  headExtra: number
  /** 小节线是按拍长还原过休止折叠（报给用户的警告用） */
  expandedRests: boolean
  /** 第 k 小节的起点秒数 */
  barStart(k: number): number | undefined
  /** 拍 → 秒：有 downbeat 就在所属小节内线性插值，否则按速度映射 */
  toSec(beat: number): number
  /** 这个拍位落在第几小节（从 0 数） */
  atBar(beat: number): number
  /** 某一拍附近「一拍值多少秒」 */
  secPerBeat(beat: number): number
}

export function buildBarGrid(input: BarGridInput): BarGrid | null {
  const { compiled, source, target, lastSlotBeat } = input
  const inBlock = (offset: number) =>
    !target || (offset > target.start && offset < target.end)
  const labRaw = input.downbeat && input.downbeat.length > 0 ? input.downbeat : null

  // ---- 小节线 ----
  // 单声部不按「配词区间」裁：拍→秒的小节网格要从小节 1 数到最后一个音之后，
  // 末尾的静音小节（最后一个字之后）也是 lab 里的小节（《四季折の羽》最后一个
  // `@rest(4)` 空小节就在最后一个槽之后，裁掉它 232 条线永远对不上 lab 235）。
  let barEnds = compiled.layout.objects
    .filter((o: any) => o.ast?.constructor?.name === "BarFunction" && o.ast?.sourceSpan
      && (target ? inBlock(o.ast.sourceSpan.start) : true))
    .map((o: any) => beatOf(o.t))
    .filter((v: number) => Number.isFinite(v))
    .sort((a: number, b: number) => a - b)
  if (barEnds.length === 0) return null

  // downbeat.lab 给的是「每小节起点」，最后一个值常常是当前小节的收口，
  // 所以行数等于小节数或小节数+1 都能对上；再多就说明谱面被增删过小节。
  // 多一行还有另一种形态：开头 `@rest(n)` 把 n 个整小节折成一条小节线，lab 在「头」多一行
  // （不是收口）——按收口对会把整首配词时钟错前一小节，见下面 headExtra。
  const fitsLab = (ends: number[], n: number): boolean => {
    if (n === ends.length || n === ends.length + 1) return true
    if (n > ends.length) return false
    const need = ends.filter((e) => e <= lastSlotBeat + 1e-9).length
    return n >= need
  }

  // 整小节静音折叠成 `@rest(4)` 时，多小节只留一条小节线，barEnds 会比 lab 少。
  // 还原两路：先按「每条小节线的实际拍长 ÷ 当时拍号的拍长」把被并掉的小节线拆回来
  // （中途换拍号时总拍数算不出小节数，实测《四季折之羽》3/4 里有一个 12 拍的空小节＝
  // 4 小节静音：谱面 232 条线、lab 235，总拍数 ÷ 3 = 236 反而对不上，于是退回速度映射，
  // 47 行里 4 行落进空档、46 个字丢点）；再退回「拍号全局不变时按总拍数等分」的老办法
  // （实测《星愿》57 对 76）。还原后仍对不上就不假装对齐。
  let expandedRests = false
  if (labRaw && !fitsLab(barEnds, labRaw.length)) {
    const meters = (compiled.layout.objects as any[])
      .filter((o) => o.ast?.constructor?.name === "MeterFunction" && Number.isFinite(beatOf(o.t)))
      .map((o) => ({ at: beatOf(o.t), qn: (Number(o.ast.numerator) * 4) / Number(o.ast.denominator) }))
      .filter((m) => m.qn > 0)
      .sort((a, b) => a.at - b.at)
    const qnAt = (beat: number): number => {
      let qn = 0
      for (const m of meters) if (m.at <= beat + 1e-9) qn = m.qn
      return qn
    }
    const split: number[] = []
    let prev = 0
    for (const end of barEnds) {
      const qn = qnAt(prev)
      const len = end - prev
      const n = qn > 0 ? Math.round(len / qn) : 1
      if (qn > 0 && n > 1 && Math.abs(len - n * qn) < 1e-6) {
        for (let k = 1; k <= n; k += 1) split.push(prev + k * qn)
      } else split.push(end)
      prev = end
    }
    if (split.length !== barEnds.length && fitsLab(split, labRaw.length)) {
      barEnds = split
      expandedRests = true
    } else {
      const qn = meterQN(compiled, source)
      const total = Math.max(0, ...(compiled.layout.objects as any[]).map((o) => {
        const t = beatOf(o.t), d = beatOf(o.T)
        return Number.isFinite(t) && Number.isFinite(d) ? t + d : 0
      }))
      const bars = qn > 0 ? Math.round(total / qn) : 0
      if (qn > 0 && bars > 0 && Math.abs(total - bars * qn) < 1e-6
          && (labRaw.length === bars || labRaw.length === bars + 1)) {
        barEnds = Array.from({ length: bars }, (_, i) => (i + 1) * qn)
        expandedRests = true
      }
    }
  }

  // ---- 拍 → 秒：没有 downbeat.lab 时按谱面自己的速度映射，需要 playback 的速度事件 ----
  const plan = compilePlayback((compiled as any).lowering)
  const tempos: { beat: number; bpm: number }[] = []
  for (const e of plan.events as any[]) {
    if (e.kind === "tempo") tempos.push({ beat: beatOf(e.at), bpm: e.bpm })
  }
  tempos.sort((a, b) => a.beat - b.beat)
  if (tempos.length > 1 && tempos[0].beat === 0) tempos.shift()
  if (tempos.length === 0) tempos.push({ beat: 0, bpm: 120 })
  const tempoSec = (beat: number): number => {
    let s = 0
    for (let i = 0; i < tempos.length && tempos[i].beat < beat; i += 1) {
      const next = tempos[i + 1]
      const segEnd = next ? Math.min(next.beat, beat) : beat
      s += (segEnd - tempos[i].beat) * (60 / tempos[i].bpm)
    }
    return s
  }
  // downbeat.lab 的行数等于小节数或小节数+1 都能对上；再多就说明谱面被增删过小节
  const lab = labRaw && fitsLab(barEnds, labRaw.length) ? labRaw : null
  const secPerBeat = (beat: number): number => {
    const a = tempoSec(beat)
    return (tempoSec(beat + 1) - a) || 0.5
  }
  const atBar = (beat: number): number => {
    let k = 0
    for (; k < barEnds.length && barEnds[k] <= beat; k += 1);
    return k
  }
  // 弱起：downbeat.lab 只记「每小节第一拍」，谱面首小节若是弱起（它前面那一两拍没有 downbeat），
  // 整份谱的小节线就会比 lab 多一条，按下标一一对应会把每一小节都往后挪一整小节。
  // CLI 那边遇到同样情况会单独造弱起小节（bars = lab + 1），网页这边按 lab 往前错一位补上。
  // 实测《四季折の羽》3/4 弱起：lab 235 行、谱面 236 小节，按 lab[k] 映射时第一句的第一个音
  // （beat 26）算成 14.55s，实际在 12.96s，整首词错后一小节、第一句直接落空。
  const pickupBar = lab != null && lab.length === barEnds.length - 1
  /** 拍 → 秒（给定头错位数）：第 k 小节起点取 lab[k+fold]，节内线性插值。
   *  fold>0 时第 0 小节是折起来的整小节静音，跨 lab 头 fold+1 行，按拍位分段插值。 */
  const secWithFold = (beat: number, fold: number): number => {
    if (!lab) return tempoSec(beat)
    const k = atBar(beat)
    const b0 = k === 0 ? 0 : barEnds[k - 1]
    const b1 = barEnds[k]
    if (k === 0 && fold > 0) {
      const n = fold + 1
      const sub = Math.min(n - 1, Math.floor((beat / barEnds[0]) * n))
      const bStart = (barEnds[0] * sub) / n
      const bEnd = (barEnds[0] * (sub + 1)) / n
      const s0 = lab[sub], s1 = lab[sub + 1]
      return bEnd > bStart ? s0 + ((beat - bStart) / (bEnd - bStart)) * (s1 - s0) : s0
    }
    const s0 = pickupBar ? (k > 0 ? lab[k - 1] : lab[0] - barEnds[0] * secPerBeat(0)) : lab[k + fold]
    if (s0 === undefined) return tempoSec(beat)
    const s1 = (pickupBar ? lab[k] : lab[k + fold + 1]) ?? s0 + (b1 - b0) * secPerBeat(b0)
    return b1 > b0 ? s0 + ((beat - b0) / (b1 - b0)) * (s1 - s0) : s0
  }
  // lab 比小节线多出的行还有另一种形态：开头 `@rest(n)` 把 n 个整小节静音折成一条小节线
  // （barEnds[0] = (n+1)×拍号拍长），lab 按真实小节每节一行，多出的行在「头」而不是末小节收口。
  // 按收口对会把第 k 小节映射到 lab[k]，整首时钟错前一行、配词整体落晚一小节
  // （实测《千之缘》：@rest(2)、lab 181 行对 180 条小节线，与 melody_vocal.lab 交叉验证
  //  只有 bar k ↔ lab[k+1] 音高 533/533 全中，23/33/34 行因此不上字）。
  // 多出行数与折叠小节数吻合才认；有音频时间参照（词行戳）时再拿「戳到最近槽位」的误差
  // 校验两种映射，明显更差就退回老口径。收口形态（FLAT 测试：首节不折叠）folded=0，不受影响。
  let headFold = 0
  if (lab && !pickupBar && lab.length > barEnds.length) {
    const extra = lab.length - barEnds.length
    const qn = meterQN(compiled, source)
    const folded = qn > 0 ? Math.max(0, Math.round(barEnds[0] / qn) - 1) : 0
    if (folded === extra) headFold = extra
    const stamps = (input.alignStamps ?? []).filter((t) => Number.isFinite(t) && t >= 0)
    const slotBeats = (compiled.layout.objects as any[])
      .filter((o) => o.ports && "lyric" in o.ports && Number.isFinite(beatOf(o.t)))
      .map((o) => beatOf(o.t))
    if (headFold > 0 && stamps.length >= 3 && slotBeats.length > 0) {
      const cap = lab.length > 1 && lab[1] > lab[0] ? lab[1] - lab[0] : 2
      const errOf = (fold: number): number => {
        const times = slotBeats.map((beat) => secWithFold(beat, fold)).sort((a, b) => a - b)
        let sum = 0
        for (const t of stamps) {
          let lo = 0, hi = times.length
          while (lo < hi) { const mid = (lo + hi) >> 1; if (times[mid] < t) lo = mid + 1; else hi = mid }
          const d = Math.min(
            lo > 0 ? t - times[lo - 1] : Number.POSITIVE_INFINITY,
            lo < times.length ? times[lo] - t : Number.POSITIVE_INFINITY,
          )
          sum += Math.min(d, cap)
        }
        return sum / stamps.length
      }
      if (errOf(headFold) > errOf(0) * 2) headFold = 0
    }
  }
  /** 第 k 小节的起点秒数：弱起小节没有自己的 downbeat，按首小节拍长往前外推 */
  const barStart = (k: number): number | undefined => {
    if (!lab) return undefined
    if (pickupBar) {
      if (k > 0) return lab[k - 1]
      return lab[0] - barEnds[0] * secPerBeat(0)
    }
    return lab[k + headFold]
  }
  /** 把「拍」换算成「秒」：有 downbeat 就在所属小节内线性插值（真实秒数），否则按速度映射 */
  const toSec = (beat: number): number => secWithFold(beat, headFold)

  return { plan, barEnds, lab, pickupBar, headExtra: headFold, expandedRests, barStart, toSec, atBar, secPerBeat }
}

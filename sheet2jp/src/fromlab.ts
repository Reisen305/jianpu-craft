/**
 * 绕过 ABC，直接从 SheetSage2 的标注生成 jpFun 用的内部结构。
 *
 * 数据来源（都在输出目录里，和 ABC 同源）：
 *   beat.lab           time / 小节内第几拍 / 每小节拍数 / 分母  → 小节与小节线、拍号
 *   melody_vocal.lab   起止时间 + 绝对音高                      → 音符（人声）
 *   melody_instrumental.lab                                     → 音符（器乐）
 *   key.lab            调性（可能分段）
 *
 * 相比走 ABC 的好处：没有连音符 `-`、没有中途 `K:`/`M:` 指令、没有 `Z` 整小节休止、
 * 没有八度标记与调号推断——这些都是「记谱文本」的编码问题，走原始标注就不存在。
 * 代价：时值要自己吸附到网格上（ABC 里是模型已经量化好的）。
 */
import { readFileSync, existsSync } from "node:fs"
import { join } from "node:path"
import { frac, type Fraction } from "./fraction.ts"
import { spellPitch, type AbcBar, type AbcEvent, type AbcScore, type KeyInfo } from "./abc.ts"
import { parseKey } from "./abc.ts"
import { normalizeChord } from "./labels.ts"
import { pickupGridOfVoice, pullSectionsToPickup } from "./lyrics.ts"
import { existsSync as _exists } from "node:fs"

/** 每拍切成几个子拍再吸附（4＝十六分音符网格） */
const SUBBEATS_PER_BEAT = 4

interface BeatRow {
  time: number
  beat: number
  beatsPerBar: number
  denominator: number
}

interface Bar5 {
  start: number
  end: number
  meter: [number, number]
  /** 小节长度，单位四分音符 */
  length: Fraction
  /** 子拍长度，单位四分音符 */
  subQN: Fraction
  events: AbcEvent[]
  /** 本小节每个拍点的时间（用来做局部刻度吸附，抵消拍网格漂移） */
  beats: number[]
  /** 与 beats 一一对应的拍号（1 起），用来识别 beat.lab 漏拍；缺失时按数组下标吸附 */
  beatNums: number[]
}

function readBeats(path: string): BeatRow[] {
  const rows: BeatRow[] = []
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const p = line.trim().split(/\s+/)
    if (p.length < 4) continue
    const time = Number(p[0])
    const beat = Number(p[1])
    const beatsPerBar = Number(p[2])
    const denominator = Number(p[3])
    if (![time, beat, beatsPerBar, denominator].every(Number.isFinite)) continue
    rows.push({ time, beat, beatsPerBar, denominator })
  }
  rows.sort((a, b) => a.time - b.time)
  return rows
}

interface LabNote {
  start: number
  end: number
  pitch: number
}

function readLab(path: string): LabNote[] {
  if (!existsSync(path)) return []
  const out: LabNote[] = []
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const p = line.trim().split(/\s+/)
    if (p.length < 3) continue
    const start = Number(p[0])
    const end = Number(p[1])
    const pitch = Number(p[2])
    if (![start, end, pitch].every(Number.isFinite) || end <= start) continue
    out.push({ start, end, pitch: Math.round(pitch) })
  }
  out.sort((a, b) => a.start - b.start)
  return out
}

/**
 * 两条 melody lab 的时间重叠占比（分母是并集）。
 * 伪双声部（同一条旋律按 Vocal/Ins 标签切段）实测 0.6%~1.2%；
 * 真 stem 双声部 40%~70%。按小节级判断会被小节内交错抬高，这里直接量时间。
 */
function melodyOverlapShare(a: LabNote[], b: LabNote[]): number | undefined {
  const merge = (spans: [number, number][]): [number, number][] => {
    const out: [number, number][] = []
    for (const [s, e] of spans.sort((x, y) => x[0] - y[0])) {
      const last = out[out.length - 1]
      if (last && s <= last[1] + 0.02) last[1] = Math.max(last[1], e)
      else out.push([s, e])
    }
    return out
  }
  const A = merge(a.map((n) => [n.start, n.end] as [number, number]))
  const B = merge(b.map((n) => [n.start, n.end] as [number, number]))
  if (A.length === 0 || B.length === 0) return undefined
  const sum = (rows: [number, number][]) => rows.reduce((acc, [s, e]) => acc + (e - s), 0)
  const union = sum(merge([...A, ...B]))
  if (union <= 0) return undefined
  const inter: [number, number][] = []
  for (let i = 0, j = 0; i < A.length && j < B.length;) {
    const s = Math.max(A[i][0], B[j][0])
    const e = Math.min(A[i][1], B[j][1])
    if (e > s) inter.push([s, e])
    if (A[i][1] < B[j][1]) i += 1
    else j += 1
  }
  return sum(inter) / union
}

/**
 * 读 `meter.lab`：`小节起点  分子  分母`，每行一个小节。
 *
 * 为什么需要它：`beat.lab` 的「每小节拍数/分母」两列被模型写死成同一个值（实测 13 首全是 4/4），
 * 所以走 beat.lab 时**中途变拍号无从得知**（文档里的 P1）。`meter.lab` 由外部工具
 * （`tools/audio/refined_meter.py`，用 SheetSage2-Refined 的 bar head）生成，这里只负责读。
 */
function readMeterLab(dir: string): { start: number; meter: [number, number] }[] {
  const path = join(dir, "meter.lab")
  if (!existsSync(path)) return []
  const out: { start: number; meter: [number, number] }[] = []
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const p = line.trim().split(/\s+/)
    if (p.length < 3) continue
    const start = Number(p[0])
    const n = Number(p[1])
    const d = Number(p[2])
    if (![start, n, d].every(Number.isFinite) || n <= 0 || d <= 0) continue
    out.push({ start, meter: [n, d] })
  }
  return out.sort((a, b) => a.start - b.start)
}

/** 按小节起点把 meter.lab 盖到 buildBars 的结果上（起点对齐容差默认 0.2s） */
function applyMeterLab(bars: Bar5[], rows: { start: number; meter: [number, number] }[], warnings: string[],
                       label = ""): number {
  if (rows.length === 0 || bars.length === 0) return 0
  let changed = 0
  let j = 0
  for (const bar of bars) {
    // meter.lab 与小节起点都按时间排序，双指针找最近的一行
    while (j + 1 < rows.length && Math.abs(rows[j + 1].start - bar.start) <= Math.abs(rows[j].start - bar.start)) j += 1
    const row = rows[j]
    if (Math.abs(row.start - bar.start) > 0.2) continue
    const [n, d] = row.meter
    if (bar.meter && bar.meter[0] === n && bar.meter[1] === d) continue
    bar.meter = [n, d]
    const length = frac(n * 4, d)
    bar.length = length
    bar.subQN = frac(length.num, length.den * n * SUBBEATS_PER_BEAT)
    changed += 1
  }
  if (changed > 0) warnings.push(`${label}meter.lab：${changed} 个小节按外部拍号标注改写了拍号`)
  return changed
}

/** 把 beat.lab 的拍点表切成小节 */
function buildBars(beats: BeatRow[]): Bar5[] {
  const bars: Bar5[] = []
  let cur: BeatRow[] = []
  const flush = (nextStart: number | null) => {
    if (cur.length === 0) return
    const first = cur[0]
    const meter: [number, number] = [first.beatsPerBar, first.denominator]
    const length = frac(meter[0] * 4, meter[1])
    // 缺拍的小节（弱起）不能按拍点数算长度，否则弱起会被拉长
    const subQN = frac(length.num, length.den * meter[0] * SUBBEATS_PER_BEAT)
    const start = first.time
    const end =
      nextStart !== null
        ? nextStart
        : cur.length > 1
          ? cur[cur.length - 1].time + (cur[cur.length - 1].time - cur[cur.length - 2].time)
          : start + Number(length.num) / length.den * 0.6
    bars.push({
      start, end, meter, length, subQN, events: [],
      beats: cur.map((r) => r.time),
      beatNums: cur.map((r) => r.beat),
    })
    cur = []
  }
  for (const row of beats) {
    if (row.beat === 1 && cur.length > 0) flush(row.time)
    cur.push(row)
  }
  flush(null)
  return bars
}

/** 首尾两点法测速：n 个拍间隔、总跨度 span 秒 */
function tempoFromSpan(nIntervals: number, span: number): number | null {
  if (nIntervals < 1 || !(span > 1)) return null
  return Math.round(((60 * nIntervals) / span) * 10) / 10
}

/** 按本小节自己的拍点做局部刻度吸附，避免整曲拍网格漂移把附点压平 */
function snapOffset(bar: Bar5, t: number): number {
  const beats = bar.beats
  if (beats.length === 0) return 0
  if (beats.length === 1) return 0
  let i = 0
  // 最后一拍也要能被选中：旧代码只扫到 length-2，落在最后一拍里的音一律按「第二拍 + 1.x 拍」算，
  // 第 15 个子拍永远到不了，小节末尾的十六分音只能挤进第 14 格（前一音被截短、末尾补休止）。
  for (let k = 0; k < beats.length; k += 1) if (t >= beats[k] - 0.02) i = k
  const lastIndex = beats.length - 1
  // 最后一拍没有「下一拍」可量：用本小节的实际结尾（下一小节起点）外推，末尾小节退回首尾两点法
  const span = i < lastIndex
    ? beats[i + 1] - beats[i]
    : bar.end > beats[lastIndex] ? bar.end - beats[lastIndex] : beats[lastIndex] - beats[lastIndex - 1]
  if (span <= 0) return i * SUBBEATS_PER_BEAT
  // beat.lab 偶尔漏拍（灰烬 199.430 那小节只有 1,3,4 拍，第 2 拍整行缺失）：
  // 拍点数组下标 ≠ 拍号。跨过的拍数要按拍号差补回来，否则第 3 拍被当成第 2 拍，
  // 整句挤进前半小节、末尾补休止（实测 3,3,2,3,3,2 被量化成 2,1,1,3,3,2 + 4 分休止，
  // 用户听成「这行节奏错了」）。只有「从第 1 拍起、严格递增但跳号」才走拍号，
  // 连续拍号（含弱起短小节）与重复/乱序行保持原来的下标算法，行为不变。
  const nums = bar.beatNums
  let base = i * SUBBEATS_PER_BEAT
  let steps = 1
  if (barBeatGap(bar)) {
    base = (nums[i] - nums[0]) * SUBBEATS_PER_BEAT
    if (i < lastIndex) steps = nums[i + 1] - nums[i]
    else {
      // 末拍之后还剩几拍：按本小节已量到的平均拍长外推（真正短的小节只剩 1 拍，仍是 1）
      const perBeat = (beats[lastIndex] - beats[0]) / (nums[lastIndex] - nums[0])
      steps = perBeat > 0 ? Math.max(1, Math.round(span / perBeat)) : 1
    }
  }
  let frac01 = (t - beats[i]) / span
  if (frac01 < 0) frac01 = 0
  if (frac01 > 1.6) frac01 = 1.6
  return base + Math.round(frac01 * SUBBEATS_PER_BEAT * steps)
}

/** 本小节拍号是否「从第 1 拍起、严格递增但跳号」——真漏拍。
 *  重复/乱序行（beat.lab 分段拼接处偶见）不算，继续按数组下标吸附。 */
function barBeatGap(bar: Bar5): boolean {
  const nums = bar.beatNums
  if (!nums || nums.length !== bar.beats.length || nums.length < 2) return false
  if (nums[0] !== 1) return false
  let gap = false
  for (let k = 0; k < nums.length; k += 1) {
    if (!Number.isFinite(nums[k]) || nums[k] < 1) return false
    if (k === 0) continue
    if (nums[k] <= nums[k - 1]) return false
    if (nums[k] !== nums[k - 1] + 1) gap = true
  }
  return gap
}

function pickKey(keyRows: { start: number; key: KeyInfo }[], t: number, fallback: KeyInfo): KeyInfo {
  let hit = fallback
  for (const row of keyRows) if (row.start <= t) hit = row.key
  return hit
}

/** 弱起回扩：把新调段的边界向前吃进紧挨着它的那串连续起音（≤ capQN 拍、音与音首尾相接、
 *  不越过上一个边界，且必须是本小节第一个响的音）。key.lab 的段边界吸在小节线上，可唱歌的弱起属于下一句——
 *  灰烬实测 224.578 的 C 小调→C# 大调边界停在小节线上，「无法找到」四个十六分音（223.999 起）
 *  被留在上一段拼成 Bb-C-C#-Bb（固定调 b7 1 #1 b7，升降混写），转调提示反而打在「光」上；
 *  回扩到 223.999 后按 C# 大调拼成 A#-B#-C#-A#，和后面每一遍同位置弱起一致。
 *  「必须是第一个响的音」这条是给首调兜底的：@key 指令只能整行生效，一行里前半是旧调的数字、
 *  后半是新调的数字，播放就会把前半也算进新调（实测 眠れる森の王子 一个附点二分音被搬低小三度）。
 *  固定调不受影响——数字永远从 C 数，回扩只改拼写不改音高。 */
function pullIntoPickup(
  keyRows: { start: number; key: KeyInfo }[],
  bars: Bar5[],
  notes: { start: number; end: number }[],
  capQN = 1,
): void {
  if (keyRows.length < 2) return
  for (let i = 1; i < keyRows.length; i += 1) {
    const boundary = keyRows[i].start
    const prevBoundary = keyRows[i - 1].start
    const bi = bars.findIndex((b) => boundary >= b.start - 1e-6 && boundary < b.end - 1e-6)
    if (bi < 1) continue
    const pb = bars[bi - 1]
    const barQN = (pb.meter[0] * 4) / pb.meter[1]
    const secPerQN = (pb.end - pb.start) / barQN
    const tol = Math.min(0.05, secPerQN * 0.3)
    const inBar = notes.filter((n) => n.start >= pb.start - 0.02 && n.end <= boundary + tol)
    let cur = boundary
    let earliest = boundary
    for (let guard = 0; guard < 16; guard += 1) {
      const hit = inBar.find((n) => Math.abs(n.end - cur) <= tol && n.start < cur - 1e-6)
      if (!hit) break
      if (boundary - hit.start > capQN * secPerQN + 1e-9) break
      if (hit.start <= prevBoundary + 1e-9) break
      earliest = hit.start
      cur = hit.start
    }
    if (earliest === boundary) continue
    // 回扩只能吃进「前面全程没有音在响」的那串起音，否则首调同一行会混两种调的数字：
    // @key 只能整行生效，前半旧调数字后半新调数字 → 播放算错（实测 寂静轰鸣 弱起前压着一个
    // 从上一小节延音过来的 `2`，它 start 在更 earlier 的小节里，只按 start 落小节筛会漏掉，
    // 所以这里判的是「有没有音伸进 [小节头, earliest) 这段时间」）。
    if (notes.some((n) => n.end > pb.start + 1e-6 && n.start < earliest - 1e-6)) continue
    keyRows[i].start = earliest
  }
}

function makeEvent(note: LabNote, subbeats: number, subQN: Fraction, key: KeyInfo): AbcEvent {
  const spelled = spellPitch(note.pitch, key)
  return {
    kind: "note",
    midi: note.pitch,
    letter: spelled.letter,
    accidental: spelled.accidental,
    explicitAcc: true,
    octave: spelled.octave,
    dur: frac(subbeats * subQN.num, subQN.den),
    chords: [],
    key,
  }
}

function fillVoice(
  name: string,
  notes: LabNote[],
  bars: Bar5[],
  keyRows: { start: number; key: KeyInfo }[],
  fallbackKey: KeyInfo,
  warnings: string[],
): { bars: AbcBar[]; noteCount: number } {
  // 1) 先把每个音的「起音点」吸附到它所在小节的子拍网格上
  interface Snapped { bar: number; offset: number; pitch: number; end: number; rawDur: number; key: KeyInfo }
  const snapped: Snapped[] = []
  let outside = 0
  for (const note of notes) {
    let bi = -1
    for (let k = 0; k < bars.length; k += 1) {
      if (note.start >= bars[k].start - 0.02 && note.start < bars[k].end - 0.005) { bi = k; break }
    }
    if (bi < 0) { outside += 1; continue }
    const bar = bars[bi]
    const subQN = Number(bar.subQN.num) / bar.subQN.den
    const secPerQN = (bar.end - bar.start) / (Number(bar.length.num) / bar.length.den)
    const subLenSec = secPerQN * subQN
    const barSubbeats = Math.max(1, Math.round(Number(bar.length.num) / bar.length.den / subQN))
    let offset = snapOffset(bar, note.start)
    if (offset >= barSubbeats) offset = barSubbeats - 1
    if (offset < 0) offset = 0
    snapped.push({
      bar: bi, offset, pitch: note.pitch, end: note.end,
      rawDur: Math.max(1, Math.round((note.end - note.start) / subLenSec)),
      key: pickKey(keyRows, note.start, fallbackKey),
    })
  }
  if (outside > 0) warnings.push(`${name}: ${outside} 个音落在拍网格之外，已跳过`)

  // 2) 时值＝到下一个起音点的距离（单声部旋律这样最贴近模型自己的分句），
  //    这样不会因为「尾音拍点抖动」把附点节奏压平。
  //    每个音记住「在第几个子拍」，最后统一补休止——渲染层只按累计时值排版，
  //    不补休止的话，句中只要有空隙，后面所有音都会整体前移。
  interface Placed { bar: number; offset: number; steps: number; pitch: number; key: KeyInfo; tieToNext: boolean }
  const placed: Placed[] = []
  let splitAtBar = 0
  for (let k = 0; k < snapped.length; k += 1) {
    const cur = snapped[k]
    const bar = bars[cur.bar]
    const subQN = Number(bar.subQN.num) / bar.subQN.den
    const barSubbeats = Math.max(1, Math.round(Number(bar.length.num) / bar.length.den / subQN))
    let subbeats = cur.rawDur
    const next = snapped[k + 1]
    if (next && next.bar === cur.bar) subbeats = Math.max(1, Math.min(subbeats, next.offset - cur.offset))
    if (cur.offset + subbeats > barSubbeats) {
      // 跨小节线：前半留在本小节并标记连到下一小节，后半放进下一个小节开头
      const first = Math.max(1, barSubbeats - cur.offset)
      placed.push({ bar: cur.bar, offset: cur.offset, steps: first, pitch: cur.pitch, key: cur.key, tieToNext: true })
      let left = subbeats - first
      let nextBar = cur.bar + 1
      while (left > 0 && nextBar < bars.length) {
        const nb = bars[nextBar]
        const nbSub = Number(nb.subQN.num) / nb.subQN.den
        const nbMax = Math.max(1, Math.round(Number(nb.length.num) / nb.length.den / nbSub))
        const take = Math.min(left, nbMax)
        placed.push({ bar: nextBar, offset: 0, steps: take, pitch: cur.pitch, key: cur.key, tieToNext: left > take })
        left -= take
        nextBar += 1
      }
      splitAtBar += 1
      continue
    }
    placed.push({ bar: cur.bar, offset: cur.offset, steps: subbeats, pitch: cur.pitch, key: cur.key, tieToNext: false })
  }
  if (splitAtBar > 0) warnings.push(`${name}: ${splitAtBar} 个音跨小节线，已拆成两段并用连音弧连接`)

  // 3) 按子拍偏移排好，并把音符之间的空隙补成休止，让累计时值 = 真实位置
  const filled = buildBarEvents(bars, placed, warnings, name)
  return {
    bars: bars.map((b, i) => ({
      index: i,
      barType: 0,
      events: filled[i],
      meter: b.meter,
      // 逐小节调性（key.lab 分段）：渲染层据此在转调处输出 @key / [K:]，
      // 全曲一个调会把 B 调段写成满谱升号（同じ空の下で实测）
      key: pickKey(keyRows, b.start, fallbackKey),
      // 真实秒数锚点：歌词通道按小节时长把 .lrc 的行圈到音上（beat.lab 路径有起止）
      startSec: b.start,
      endSec: b.end,
      // 实测拍点数换成 QN（弱起小节本来就是短的）；beat.lab 偶尔重复行，别超过声明长度
      lengthQN: Math.min((b.beats.length * 4) / b.meter[1], b.length.num / b.length.den),
    })) as AbcBar[],
    noteCount: snapped.length,
  }
}

export interface FromLabOptions {
  /** 只用某一个声部（Vocal / Ins），默认两个都建 */
  voices?: string[]
}


/** 兜底：小节内时值之和不能超过小节长度，超出部分从最后一个音里扣掉 */
function normalizeBarLengths(bars: AbcBar[], label: string, warnings: string[]): void {
  let trimmed = 0
  for (const bar of bars) {
    if (!bar.meter || bar.events.length === 0) continue
    const barQN = (bar.meter[0] * 4) / bar.meter[1]
    let total = 0
    for (const ev of bar.events) total += ev.dur.num / ev.dur.den
    if (total <= barQN + 1e-9) continue
    let excess = total - barQN
    for (let i = bar.events.length - 1; i >= 0 && excess > 1e-9; i -= 1) {
      const ev = bar.events[i]
      const cur = ev.dur.num / ev.dur.den
      const cut = Math.min(excess, cur)
      const left = cur - cut
      if (left < 0.05) {
        bar.events.splice(i, 1)
        excess -= cur
        trimmed += 1
      } else {
        const scale = left / cur
        ev.dur = frac(Math.max(1, Math.round(ev.dur.num * scale * 1000)), ev.dur.den * 1000)
        excess -= cut
      }
    }
  }
  if (trimmed > 0) warnings.push(`${label}: ${trimmed} 个音的时值超出小节线，已丢弃`)
}

/** 从输出目录直接构造 AbcScore（不读 ABC） */
export function parseFromLab(dir: string, warnings: string[], title = "", lyricStamps?: number[]): AbcScore | null {
  // 有 events.tsv 就用模型的原生网格，量化比从浮点秒反推准
  const fromEvents = parseFromEvents(dir, warnings, title)
  if (fromEvents !== null) return fromEvents
  const beatPath = join(dir, "beat.lab")
  if (!existsSync(beatPath)) return null
  const beats = readBeats(beatPath)
  if (beats.length < 2) return null
  const bars = buildBars(beats)
  // 外部的逐小节拍号标注（SheetSage2-Refined 的 bar head）：beat.lab 本身表达不了变拍
  applyMeterLab(bars, readMeterLab(dir), warnings)

  const keyRows: { start: number; key: KeyInfo }[] = []
  const keyPath = join(dir, "key.lab")
  if (existsSync(keyPath)) {
    for (const line of readFileSync(keyPath, "utf8").split(/\r?\n/)) {
      const p = line.trim().split(/\s+/)
      if (p.length < 3) continue
      const t = Number(p[0])
      if (!Number.isFinite(t)) continue
      // 调性头的段边界来自它自己的拍网格，和小节线可能差十几毫秒（灰烬 89.723 vs 89.710），
      // 差这一点就会把转调标记推到下一小节；吸附到最近的小节线（与 structure.lab 同一容差）
      const start = bars.find((b) => Math.abs(b.start - t) <= 0.05)?.start ?? t
      keyRows.push({ start, key: parseKey(abcKeyName(p[2]), warnings) })
    }
    keyRows.sort((a, b) => a.start - b.start)
  }
  const mainKey = keyRows[0]?.key ?? parseKey("C", warnings)

  const meterVotes = new Map<string, number>()
  for (const b of bars) {
    const key = `${b.meter[0]}/${b.meter[1]}`
    meterVotes.set(key, (meterVotes.get(key) ?? 0) + 1)
  }
  const topMeter = [...meterVotes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "4/4"
  const meter: [number, number] = [
    Number(topMeter.split("/")[0]) || 4,
    Number(topMeter.split("/")[1]) || 4,
  ]

  // 拍速：跟模型同一个口径——「首尾两点法」，全曲拍数 ÷ 首尾跨度。
  // 不能用拍间隔中位数：模型给出的拍网格常常中途加速（166.7→187.5 BPM），
  // 中位数会取到主导段的速度，和 ABC 里的 Q: 对不上。
  // 注意 beat.lab 的「拍」单位＝拍号分母（4/4 是四分音符、3/8 是八分音符），而下游
  // H.tempo 的语义是「每分钟四分音符数」——/8、/16 曲必须按 4/分母 换算，
  // 否则 3/8 会整首快一倍（实测 冰冷的房间：八分 120 被当四分 120 写进谱头）。
  const beatBpm = tempoFromSpan(beats.length - 1, beats[beats.length - 1].time - beats[0].time)
  const bpm = beatBpm === null ? null : Math.round(beatBpm * (4 / meter[1]) * 10) / 10
  const voices = []
  const vocalNotes = readLab(join(dir, "melody_vocal.lab"))
  // 判定「小节里第一个响的音」要把器乐声部一起算进来：双声部谱同一行会有两个声部的音，
  // 只看 Vocal 会漏掉 Ins 更早的起音，那种行里混旧调数字的风险依然存在。
  const insNotes = readLab(join(dir, "melody_instrumental.lab"))
  pullIntoPickup(keyRows, bars, [...vocalNotes, ...insNotes])
  const vocal = fillVoice("Vocal", vocalNotes, deepCopyBars(bars), keyRows, mainKey, warnings)
  if (vocal.noteCount > 0) voices.push({ name: "Vocal", ...vocal })
  const ins = fillVoice("Ins", insNotes, deepCopyBars(bars), keyRows, mainKey, warnings)
  if (ins.noteCount > 0) voices.push({ name: "Ins", ...ins })
  if (voices.length === 0) return null
  for (const v of voices) normalizeBarLengths(v.bars, v.name, warnings)

  // Vocal + Ins 的并集（melody_full.lab）：两条线时间互不重叠时，它就是「一条完整旋律」。
  // 单独挂在 score 上，不混进 voices——默认 chooseVoice 仍挑 Vocal，单声部行为不变；
  // 只有 --all-voices 检测到两条线几乎不重叠（伪双声部）时才拿它合并输出。
  let mergedVoice: AbcVoice | undefined
  const fullNotes = readLab(join(dir, "melody_full.lab"))
  if (fullNotes.length > 0) {
    // 合并谱这条支线自己的补休止/丢音告警先收着，别混进主告警（没用上就不该刷屏）
    const fullWarnings: string[] = []
    const full = fillVoice("Full", fullNotes, deepCopyBars(bars), keyRows, mainKey, fullWarnings)
    if (full.noteCount > 0) {
      mergedVoice = { name: "Full", ...full }
      // 标注哪些音来自人声（时间落在 melody_vocal.lab 的某个音里）：
      // 配词只配这些音，前奏/间奏/尾奏的器乐音只占空槽——否则歌词会从第一个器乐音开始、
      // 整首往后错，和 Vocal 谱的配词结果差很远。
      const spans = vocalNotes
        .map((n) => [n.start - 0.05, n.end + 0.05] as [number, number])
        .sort((a, b) => a[0] - b[0])
      for (const bar of mergedVoice.bars) {
        if (typeof bar.startSec !== "number" || typeof bar.endSec !== "number") continue
        const barQN = (bar.meter[0] * 4) / bar.meter[1]
        const secPerQN = barQN > 0 ? (bar.endSec - bar.startSec) / barQN : 0
        let q = 0
        for (const ev of bar.events) {
          const t = bar.startSec + q * secPerQN
          const dur = ev.dur.num / ev.dur.den
          ev.singable = ev.kind === "note" && spans.some(([s, e]) => t >= s && t < e)
          q += dur
        }
      }
    }
  }

  warnings.push(
    `由标注直接生成（beat.lab ${beats.length} 个拍点 / ${bars.length} 小节，未经过 ABC）`,
  )
  // structure.lab 段落起点（先只收秒数：弱起回扩会把它挪进上一小节，小节号要等回扩完再算）
  const sectionsAt: { t: number; label: string }[] = []
  {
    const sp = join(dir, "structure.lab")
    if (existsSync(sp)) {
      try {
        for (const line of readFileSync(sp, "utf8").split(/\r?\n/)) {
          const parts = line.trim().split(/\s+/)
          if (parts.length < 3) continue
          const t = Number(parts[0])
          if (!Number.isFinite(t) || t <= (bars[0]?.start ?? 0) + 0.05) continue
          sectionsAt.push({ t, label: parts[2] })
        }
      } catch { /* 解析失败就当没有 */ }
    }
    sectionsAt.sort((a, b) => a.t - b.t)
  }
  // 相邻同名段合并（解码器的机械劈半、新段落头的 verse×2 短语切分都会产生）：
  // 「主歌」只标在乐句真正开始处，不标在乐句中间
  const sectionsMerged = sectionsAt.filter((s, i) =>
    i === 0 || s.label !== sectionsAt[i - 1].label)
  // 段起点压在小节线上、唱进去的弱起在小节线前 → 回扩到弱起第一个音（判据见 helper）。
  // 有唱词行戳就一并交给它再过一道守卫（helper 里有实测数字）。
  const secVoice = voices.find((v) => v.name === "Vocal") ?? voices[0]
  const sectionsPulled = pullSectionsToPickup(sectionsMerged, secVoice ? pickupGridOfVoice(secVoice) : null, lyricStamps)
  const sectionsByBar: { bar: number; label: string; t: number }[] = []
  for (const s of sectionsPulled) {
    // 段起点有时比量化后的小节线早几毫秒（实测最多 34ms），`t < b.end` 会把它算进
    // 上一小节，段落标签整早一小节。先按「离下一小节线 50ms 内就算下一小节」归属，
    // 落空再退回原判断（真在小节内部的段起点仍留在本节）。
    const EPS = 0.05
    let bi = bars.findIndex((b) => s.t >= b.start - EPS && s.t < b.end - EPS)
    if (bi < 0) bi = bars.findIndex((b) => s.t >= b.start - 0.02 && s.t < b.end)
    if (bi >= 0) sectionsByBar.push({ bar: bi, label: s.label, t: s.t })
  }
  sectionsByBar.sort((a, b) => a.bar - b.bar || a.t - b.t)
  return { title, meter, unitLen: frac(1, 16), bpm, key: mainKey, voices, warnings,
           sectionsByBar, mergedVoice,
           voiceOverlapShare: melodyOverlapShare(vocalNotes, insNotes) }
}

function deepCopyBars(bars: Bar5[]): Bar5[] {
  return bars.map((b) => ({ ...b, events: [] }))
}

/** key.lab 的写法是 `Ab:major` / `C#:minor`，转成 ABC 的 `Ab` / `C#m` */
function abcKeyName(raw: string): string {
  const text = raw.trim()
  const m = /^([A-G][#b]?)\s*:\s*(.*)$/i.exec(text)
  if (!m) return text
  const tonic = m[1]
  const mode = m[2].toLowerCase()
  const minor = mode.startsWith("min") || mode === "m"
  return minor ? `${tonic}m` : tonic
}

// ---------------------------------------------------------------- events.tsv

interface EventRow {
  time: number
  subbeat: number
  fields: string
}

function readEventRows(path: string): EventRow[] {
  const rows: EventRow[] = []
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const p = line.split("\t")
    if (p.length < 3) continue
    const time = Number(p[0])
    const subbeat = Number(p[1])
    if (!Number.isFinite(time) || !Number.isFinite(subbeat)) continue
    rows.push({ time, subbeat, fields: p[2] })
  }
  rows.sort((a, b) => a.subbeat - b.subbeat || a.time - b.time)
  return rows
}

interface EventNote {
  subbeat: number
  pitch: number
  track: number
  steps: number
}

/** 从 events.tsv 里抠出音名（`key=Ab:major`）转成 ABC 写法 */
function pickField(fields: string, name: string): string | null {
  const m = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(fields)
  return m ? m[1].trim() : null
}

/**
 * 直接读模型的事件网格（events.tsv）。
 *
 * 每行是 `time <TAB> global_subbeat <TAB> fields`：
 *   - `rhythm=...eighth_position:0` 的行标记小节起点（`meter:(n, d)` 只在拍号变化时出现）
 *   - `melody=[pitch=68:track=0:dur_bin=0:dur_steps=1]` 的行是一个音，
 *     `dur_steps` 就是它占几个子拍——这就是模型的量化结果，不用再从浮点秒反推。
 *   - `key=` / `chord=` 行是分段标注，直接按子拍位置归到小节。
 */
export function parseFromEvents(dir: string, warnings: string[], title = ""): AbcScore | null {
  const path = join(dir, "events.tsv")
  if (!existsSync(path)) return null
  const rows = readEventRows(path)
  if (rows.length === 0) return null

  // 小节起点：优先用 downbeat.lab —— 它和 beat.lab 同源、跨分段拼接时也是干净的；
  // events.tsv 里的小节起点在分段拼接处会有重复（重叠区的那些），直接用会凭空多出小节，
  // 多出来的空小节渲染后就是「乐句里突然插进一大段休止」。
  interface MeasureStart { subbeat: number; time: number; meter: [number, number] }
  const starts: MeasureStart[] = []
  let meter: [number, number] = [4, 4]
  const beatRows = existsSync(join(dir, "beat.lab")) ? readBeats(join(dir, "beat.lab")) : []
  const downPath = join(dir, "downbeat.lab")
  const downbeats = existsSync(downPath)
    ? readFileSync(downPath, "utf8").split(/\r?\n/).map((l) => Number(l.trim().split(/\s+/)[0]))
      .filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
    : []
  if (downbeats.length >= 2 && beatRows.length > 0) {
    // 用 beat.lab 给每个 downbeat 配拍号（取该时刻所属小节第一行的拍号）
    const barRows = beatRows.filter((r) => r.beat === 1)
    let cursor = 0
    const subPerBar = (m: [number, number]) => m[0] * 4
    let subAcc = 0
    for (const t of downbeats) {
      while (cursor < barRows.length && barRows[cursor].time < t - 0.02) cursor += 1
      const row = barRows[cursor]
      if (row) meter = [row.beatsPerBar, row.denominator]
      starts.push({ subbeat: subAcc, time: t, meter })
      subAcc += subPerBar(meter)
    }
  }
  if (starts.length === 0) {
    // 没有 downbeat.lab：退回 events.tsv 自己的小节起点
    for (const row of rows) {
      // 小节起点：eighth_position 归零。真实数据里这条标记常常和某条音符行合在一行，
      // 所以不能排除带 melody 的行。
      if (!/eighth_position:\s*0(?![0-9])/.test(row.fields)) continue
      const m = /meter:\(\s*(\d+)\s*,\s*(\d+)\s*\)/.exec(row.fields)
      if (m) meter = [Number(m[1]), Number(m[2])]
      starts.push({ subbeat: row.subbeat, time: row.time, meter })
    }
  }
  if (starts.length === 0) {
    starts.push({ subbeat: rows[0].subbeat, time: rows[0].time, meter })
  }

  // 音 + 调 + 和弦
  const notes: EventNote[] = []
  const keySegs: { subbeat: number; key: string }[] = []
  const chordSegs: { subbeat: number; symbol: string }[] = []
  for (const row of rows) {
    const key = pickField(row.fields, "key")
    if (key) keySegs.push({ subbeat: row.subbeat, key })
    const chord = pickField(row.fields, "chord")
    if (chord) chordSegs.push({ subbeat: row.subbeat, symbol: normalizeChord(chord) })
    const melody = /melody=\[([^\]]*)\]/.exec(row.fields)
    if (!melody) continue
    for (const one of melody[1].split(/,(?=\s*pitch=)/)) {
      const p = /pitch=(\d+)/.exec(one)
      if (!p) continue
      const track = /track=(\d+)/.exec(one)
      const steps = /dur_steps=(\d+)/.exec(one)
      notes.push({
        subbeat: row.subbeat,
        pitch: Number(p[1]),
        track: track ? Number(track[1]) : 0,
        steps: Math.max(1, steps ? Number(steps[1]) : 1),
      })
    }
  }
  if (notes.length === 0) return null

  // events.tsv 可能是上一次（未分段）转写留下的残留：chunked 只覆盖了 lab，
  // 那样用它反而会把整首谱排错。这里和 melody_vocal.lab 对一下账，对不上就直接不用。
  const labPath = join(dir, "melody_vocal.lab")
  if (existsSync(labPath)) {
    const lab = readLab(labPath)
    const evVocal = notes.filter((n) => n.track === 0).length
    const evSpan = notes[notes.length - 1].subbeat >= 0
      ? rows[rows.length - 1].time - rows[0].time
      : 0
    const labSpan = lab.length > 1 ? lab[lab.length - 1].end - lab[0].start : 0
    const countOff = Math.abs(evVocal - lab.length)
    const spanOff = Math.abs(evSpan - labSpan)
    if (countOff > Math.max(5, lab.length * 0.05) || spanOff > 3) {
      warnings.push(
        `events.tsv 与 melody_vocal.lab 对不上（事件里 ${evVocal} 个音 / 跨度 ${evSpan.toFixed(1)}s，`
        + `lab 里 ${lab.length} 个音 / 跨度 ${labSpan.toFixed(1)}s），`
        + `多半是上一次转写的残留，已忽略，改用 beat.lab`,
      )
      return null
    }
  }

  const mainKeyRaw = keySegs[0]?.key ?? "C:major"
  const mainKey = parseKey(abcKeyName(mainKeyRaw), warnings)
  const keyAt = (subbeat: number): KeyInfo => {
    let hit = mainKey
    for (const seg of keySegs) if (seg.subbeat <= subbeat) hit = parseKey(abcKeyName(seg.key), warnings)
    return hit
  }

  const buildVoice = (track: number, name: string): { name: string; bars: AbcBar[]; noteCount: number } | null => {
    const own = notes.filter((n) => n.track === track).sort((a, b) => a.subbeat - b.subbeat)
    if (own.length === 0) return null
    // 用「小节起点 + 拍号」拼出与 beat.lab 路径同形的 Bar5，复用同一套排版逻辑
    const spans = starts.map((st, i) =>
      i + 1 < starts.length ? starts[i + 1].subbeat - st.subbeat : st.meter[0] * 4)
    const bar5: Bar5[] = starts.map((st, i) => ({
      start: st.time,
      end: i + 1 < starts.length ? starts[i + 1].time : st.time + 1,
      meter: st.meter,
      length: frac(st.meter[0] * 4, st.meter[1]),
      subQN: frac(1, st.meter[1]),
      events: [],
      beats: [],
      beatNums: [],
    }))
    const placed: PlacedNote[] = []
    let dropped = 0
    for (const note of own) {
      let bi = -1
      for (let k = starts.length - 1; k >= 0; k -= 1) {
        if (note.subbeat >= starts[k].subbeat) { bi = k; break }
      }
      if (bi < 0) { dropped += 1; continue }
      const offset = note.subbeat - starts[bi].subbeat
      const room = Math.max(1, spans[bi] - offset)
      const key = keyAt(note.subbeat)
      if (note.steps <= room) {
        placed.push({ bar: bi, offset, steps: note.steps, pitch: note.pitch, key, tieToNext: false })
        continue
      }
      // 跨小节：前段标连音，余下放进后面的小节
      placed.push({ bar: bi, offset, steps: room, pitch: note.pitch, key, tieToNext: true })
      let left = note.steps - room
      let nb = bi + 1
      while (left > 0 && nb < starts.length) {
        const take = Math.min(left, spans[nb] ?? starts[nb].meter[0] * 4)
        placed.push({ bar: nb, offset: 0, steps: take, pitch: note.pitch, key, tieToNext: left > take })
        left -= take
        nb += 1
      }
    }
    if (dropped > 0) warnings.push(`${name}: ${dropped} 个音落在第一个小节之前，已跳过`)
    const filled = buildBarEvents(bar5, placed, warnings, name)
    const bars: AbcBar[] = starts.map((st, i) => ({
      index: i,
      barType: 0,
      events: filled[i],
      meter: st.meter,
      key: mainKey,
      startSec: st.time,
      endSec: i + 1 < starts.length ? starts[i + 1].time : st.time + 1,
      lengthQN: (st.meter[0] * 4) / st.meter[1],
    }))
    // 和弦：取小节起点之前最近的那个标注，挂到该小节第一个音上
    let chordIdx = 0
    let current: string | null = null
    for (let i = 0; i < bars.length; i += 1) {
      while (chordIdx < chordSegs.length && chordSegs[chordIdx].subbeat <= starts[i].subbeat) {
        current = chordSegs[chordIdx].symbol
        chordIdx += 1
      }
      if (current !== null) {
        const first = bars[i].events.find((e) => e.kind === "note") ?? bars[i].events[0]
        if (first) first.chords = [current]
      }
    }
    return { name, bars, noteCount: own.length - dropped }
  }

  const voices: { name: string; bars: AbcBar[]; noteCount: number }[] = []
  const vocal = buildVoice(0, "Vocal")
  if (vocal) voices.push(vocal)
  const ins = buildVoice(1, "Ins")
  if (ins) voices.push(ins)
  if (voices.length === 0) return null
  for (const v of voices) normalizeBarLengths(v.bars, v.name, warnings)

  // 拍速：同样用首尾两点法，按子拍折算拍数
  const first = rows[0]
  const last = rows[rows.length - 1]
  const subPerBeat = 4
  const bpm = tempoFromSpan((last.subbeat - first.subbeat) / subPerBeat, last.time - first.time)

  const meterVotes = new Map<string, number>()
  for (const st of starts) {
    const k = `${st.meter[0]}/${st.meter[1]}`
    meterVotes.set(k, (meterVotes.get(k) ?? 0) + 1)
  }
  const top = [...meterVotes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "4/4"
  warnings.push(
    `由 events.tsv 直接生成（${rows.length} 个事件 / ${starts.length} 小节，量化取自模型自己的子拍网格）`,
  )
  return {
    title,
    meter: [Number(top.split("/")[0]) || 4, Number(top.split("/")[1]) || 4],
    unitLen: frac(1, 16),
    bpm,
    key: mainKey,
    voices,
    warnings,
  }
}

interface PlacedNote { bar: number; offset: number; steps: number; pitch: number; key: KeyInfo; tieToNext: boolean }

/**
 * 把「按子拍偏移摆放」的音符变成事件序列，并补上空隙对应的休止。
 *
 * 渲染层是「顺序累加时值」排版的：如果句中空隙不写成休止，后面所有音都会整体前移，
 * 跨小节延音的连音弧也会落在休止符之后（就会出现「跨过多余休止的弧」）。
 */
function buildBarEvents(
  bars: Bar5[],
  placed: PlacedNote[],
  warnings: string[],
  label: string,
): AbcEvent[][] {
  const out: AbcEvent[][] = bars.map(() => [])
  const byBar: PlacedNote[][] = bars.map(() => [])
  for (const p of placed) if (byBar[p.bar]) byBar[p.bar].push(p)
  let gapRests = 0
  /** 量化挤到同一子拍、被顺延的音；以及小节省格已满、实在放不下的音 */
  let nudged = 0
  let crushed = 0
  for (let i = 0; i < bars.length; i += 1) {
    const bar = bars[i]
    const items = byBar[i].sort((a, b) => a.offset - b.offset)
    if (items.length === 0) continue
    const subQN = bar.subQN
    const barSubbeats = Math.max(1, Math.round(Number(bar.length.num) / bar.length.den / (Number(subQN.num) / subQN.den)))
    let cursor = 0
    const events: AbcEvent[] = []
    for (const item of items) {
      if (item.offset > cursor) {
        events.push(makeRestEvent(frac((item.offset - cursor) * subQN.num, subQN.den), item.key))
        gapRests += 1
      } else if (item.offset < cursor) {
        // 与前一个音重叠：截短，避免累计时值超过小节
        const overlap = cursor - item.offset
        if (item.steps <= overlap) {
          // 两个音的起音被量化到同一个子拍上。**不能直接丢**——丢的是真实旋律音
          // （实测每首 2~8%）。顺延到下一个空位，时值跟着收紧；小节省格确实满了才放弃。
          if (cursor + 1 > barSubbeats) { crushed += 1; continue }
          item.offset = cursor
          item.steps = Math.max(1, Math.min(item.steps, barSubbeats - cursor))
          nudged += 1
        } else {
          item.steps -= overlap
        }
      }
      const ev = makeEvent({ start: 0, end: 0, pitch: item.pitch }, item.steps, subQN, item.key)
      if (item.tieToNext) ev.tieToNext = true
      events.push(ev)
      cursor = item.offset + item.steps
      if (cursor > barSubbeats) break
    }
    out[i] = events
  }
  if (gapRests > 0) warnings.push(`${label}: 补了 ${gapRests} 处休止（音符之间的空隙）`)
  if (nudged > 0) warnings.push(`${label}: ${nudged} 个音与前一个音落在同一子拍，已顺延到下一个子拍（不丢音）`)
  if (crushed > 0) warnings.push(`${label}: ${crushed} 个音挤不进去了（该小节 16 分音符位置已满），已丢弃`)
  return out
}

function makeRestEvent(dur: Fraction, key: KeyInfo): AbcEvent {
  return {
    kind: "rest",
    midi: null,
    letter: null,
    accidental: 0,
    explicitAcc: false,
    octave: 0,
    dur,
    chords: [],
    key,
  }
}

/**
 * 用 beat.lab 校验「中途变拍号」是不是模型抽风。
 *
 * 依据：小节的实际时长（相邻下拍的秒差）÷ 拍长 = 这一小节真实有几拍。
 * 如果谱面声明的拍号与它矛盾、而实际拍数又等于全曲主导拍号，就判定为网格抖动，
 * 改回主导拍号。实测 `1/8`、`3/8`、`1/4`、`6/4` 这类「只有一两小节」的声明几乎都是抖动。
 */
export function fixMeterGlitches(score: AbcScore, dir: string, warnings: string[]): number {
  const beatPath = join(dir, "beat.lab")
  if (!existsSync(beatPath)) return 0
  const beats = readBeats(beatPath)
  if (beats.length < 8) return 0

  // 主导拍号（按拍点行投票）
  const votes = new Map<string, number>()
  for (const r of beats) {
    const k = `${r.beatsPerBar}/${r.denominator}`
    votes.set(k, (votes.get(k) ?? 0) + 1)
  }
  const [dominantKey, dominantRows] = [...votes.entries()].sort((a, b) => b[1] - a[1])[0]
  const [domNum, domDen] = dominantKey.split("/").map(Number)
  if (dominantRows / beats.length < 0.5) return 0

  // 每小节实际有几拍：相邻下拍的时长 ÷ 拍长
  const barStarts = beats.filter((r) => r.beat === 1)
  if (barStarts.length < 4) return 0
  const gaps: number[] = []
  for (let i = 1; i < beats.length; i += 1) {
    const d = beats[i].time - beats[i - 1].time
    if (d > 0.05 && d < 3) gaps.push(d)
  }
  gaps.sort((a, b) => a - b)
  const beatLen = gaps[Math.floor(gaps.length / 2)] ?? 0
  if (!(beatLen > 0)) return 0

  const measured: number[] = []
  for (let i = 0; i < barStarts.length - 1; i += 1) {
    measured.push(Math.round((barStarts[i + 1].time - barStarts[i].time) / beatLen))
  }
  const counts = new Map<number, number>()
  for (const m of measured) counts.set(m, (counts.get(m) ?? 0) + 1)
  const [domBeats, domBeatsCount] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]
  const uniformShare = measured.length > 0 ? domBeatsCount / measured.length : 0

  let fixed = 0
  for (const voice of score.voices) {
    const sameCount = Math.abs(voice.bars.length - barStarts.length) <= 3
    for (let i = 0; i < voice.bars.length; i += 1) {
      const bar = voice.bars[i]
      if (!bar.meter) continue
      if (bar.meter[0] === domNum && bar.meter[1] === domDen) continue
      // 拍网格里 85% 以上的小节都是同一个长度 → 全曲基本定拍号，
      // 个别一两个小节的「变拍」按网格抖动处理（含首尾弱起小节）
      if (uniformShare >= 0.85) {
        bar.meter = [domNum, domDen]
        fixed += 1
        continue
      }
      // 真正有变拍的曲子：只在能对上小节、且实测拍数与主导拍数一致（或首尾弱起）时才改
      if (!sameCount) continue
      const cur = barStarts[i]
      const next = barStarts[i + 1]
      if (!cur || !next) continue
      const measuredBeats = Math.round((next.time - cur.time) / beatLen)
      const isEdge = i === 0 || i === voice.bars.length - 1
      if (measuredBeats === domNum || (isEdge && measuredBeats < domNum)) {
        bar.meter = [domNum, domDen]
        fixed += 1
      }
    }
  }
  if (fixed > 0) {
    warnings.push(
      `拍号校验：${fixed} 处中途变拍与拍网格矛盾（小节实际是 ${domBeats} 拍），`
      + `已按主导拍号 ${domNum}/${domDen} 处理`,
    )
  }
  return fixed
}

/**
 * 给「拍网格本来就不满一小节」的小节打 `noPad`，让生成器别补尾休止。
 *
 * 为什么需要它：模型偶尔在多一个下拍（实测坠向星空 57.67s、185.82s 各多切出一小节），
 * 声明的拍号还是全曲主导的 3/4，可这一小节按网格只有 1 拍。生成器看到「实拍 1.5 ≠ 声明 3」
 * 就补一个 1.5 四分音符的长休止，把本来连贯的乐句拦腰截断，还让后面所有小节比音频晚 1.5 拍。
 * 这里只标记，不改拍号：谱面不印假拍号，代价是 jpFun 对每处报一条 `W_METER_MISMATCH`。
 *
 * 实测拍数 = 落在 `[小节起点, 下一小节起点)` 里的 beat.lab 拍点个数，与
 * `gridCheck` / `fixMeterGlitches` 用的是同一份网格。
 *
 * 护栏：偏短小节占全曲比例超过 `SHORT_BAR_SHARE_LIMIT` 就不动。实测全库 56 首里 55 首都 ≤8%，
 * 只有 さくら、Reincarnation 45/230＝20%——它坏的是整条小节网格（另有 172 小节实测比声明**长**，
 * 那 70+49 个丢音归网格管），逐节留白只会把警告刷满屏，救不回来。
 */
const SHORT_BAR_SHARE_LIMIT = 0.15

export function markShortBars(score: AbcScore, dir: string, warnings: string[]): number {
  const beatPath = join(dir, "beat.lab")
  if (!existsSync(beatPath)) return 0
  const beats = readBeats(beatPath)
  if (beats.length < 8) return 0

  const hits: { bar: AbcScore["voices"][number]["bars"][number], no: number }[] = []
  for (const voice of score.voices) {
    for (let i = 1; i < voice.bars.length - 1; i += 1) {   // 弱起首节和收尾小节不动
      const bar = voice.bars[i]
      if (!bar.meter || typeof bar.startSec !== "number" || typeof bar.endSec !== "number") continue
      const measured = beats.filter((r) => r.time >= bar.startSec! - 0.05 && r.time < bar.endSec! - 0.05).length
      if (measured > 0 && measured < bar.meter[0] && !hits.some((h) => h.no === i + 1)) {
        hits.push({ bar, no: i + 1 })
      }
    }
  }
  if (hits.length === 0) return 0

  const bars = Math.max(...score.voices.map((v) => v.bars.length), 0)
  const share = bars > 0 ? hits.length / bars : 0
  if (share > SHORT_BAR_SHARE_LIMIT) {
    warnings.push(
      `拍号留白：实测偏短 ${hits.length}/${bars} 小节（${Math.round(share * 100)}%），`
      + `超过 ${Math.round(SHORT_BAR_SHARE_LIMIT * 100)}% 上限——这是整条小节网格错位而不是个别小节多切一刀，本曲不改动`,
    )
    return 0
  }

  for (const h of hits) h.bar.noPad = true
  const shown = hits.slice(0, 6).map((h) => h.no).join("、") + (hits.length > 6 ? "…" : "")
  warnings.push(
    `拍号留白：${hits.length} 个小节（第 ${shown} 小节）的拍网格实测比声明拍号少几拍，尾部不补休止`
    + `（补了会把连贯乐句截断；jpFun 会对这些小节报欠拍警告）`,
  )
  return hits.length
}

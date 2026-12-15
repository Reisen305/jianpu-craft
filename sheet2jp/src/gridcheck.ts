/**
 * 网格一致性自检
 *
 * 目的：把「排出来的谱面」和「转写留下的网格」对一遍账，专门拦一类只有靠耳朵
 * 才能发现的问题——最典型的是 **谱面凭空多出小节**：
 * 2026-10-22 分段合并把每个段边界的小节起点都保留了，结果
 * 凰华多出 5 小节、Brand New Voice 多出 15 小节、城里的月光多出 8 小节，
 * 当时全靠人工听出来才发现。有了这道自检，多出来的小节会当场报出来。
 *
 * 只做「读文件 + 比数」，不改任何产物；由 cli 在 fixMeterGlitches 之后调用，
 * 结果写进 report.json 的 `gridCheck`，有明显异常时额外打印警告。
 *
 * 检查项：
 *   1. 小节数 vs downbeat.lab 行数（最主要的一条）
 *   2. beat.lab 时间列严格递增
 *   3. downbeat.lab 时间列严格递增
 *   4. events.tsv 的 time / global_subbeat 单调不减
 *   5. beat.lab 的「第几小节」列连续（不跳号、不回退）
 *   6. downbeat 间隔离群（漏下拍或多下拍）
 *   7. 空小节计数（信息项，配合「有音但不满小节」看露音程度）
 *   8. downbeat 全局/局部规律（区分「真变速」与「网格抖动」，见第 6 项内注释）
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

import type { AbcScore } from "./abc.ts"

export interface GridIssue {
  code: string
  severity: "error" | "warning" | "info"
  message: string
  /** 出问题的文件（相对曲目目录）与 1 起的物理行号；网页里点提示可展开该行上下文 */
  file?: string
  line?: number
}

export interface GridCheckResult {
  /** 没有 error 级问题即为 true */
  ok: boolean
  /** 谱面小节数（折叠 @rest 之前） */
  scoreBars: number
  downbeats: number | null
  beats: number | null
  events: number | null
  /** 完全没有音符的小节数 */
  emptyBars: number
  issues: GridIssue[]
}

/** 读 lab 类文件的第一列数字；同时记下每个数字所在的 1 起物理行号 */
function firstColumn(path: string): { values: number[]; lines: number[] } {
  if (!existsSync(path)) return { values: [], lines: [] }
  const values: number[] = []
  const lines: number[] = []
  let n = 0
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    n += 1
    const p = line.trim().split(/\s+/)
    if (p.length === 0 || p[0] === "") continue
    const v = Number(p[0])
    if (Number.isFinite(v)) { values.push(v); lines.push(n) }
  }
  return { values, lines }
}

/** 单调性检查：返回 (是否单调, 逆序处个数, 第一处下标) */
function monotonic(values: number[], strict: boolean): {
  ok: boolean
  violations: number
  firstAt: number | null
} {
  let violations = 0
  let firstAt: number | null = null
  for (let i = 1; i < values.length; i += 1) {
    const bad = strict ? values[i] <= values[i - 1] : values[i] < values[i - 1]
    if (bad) {
      violations += 1
      if (firstAt === null) firstAt = i
    }
  }
  return { ok: violations === 0, violations, firstAt }
}

/** events.tsv：读 time 列和第二列 global_subbeat */
function readEvents(path: string): { times: number[]; subbeats: number[]; lines: number[] } | null {
  if (!existsSync(path)) return null
  const times: number[] = []
  const subbeats: number[] = []
  const lines: number[] = []
  let n = 0
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    n += 1
    const p = line.split("\t")
    if (p.length < 2) continue
    const t = Number(p[0])
    const s = Number(p[1])
    if (!Number.isFinite(t) || !Number.isFinite(s)) continue // 跳过表头
    times.push(t)
    subbeats.push(s)
    lines.push(n)
  }
  return { times, subbeats, lines }
}

/** beat.lab：时间列 + 「小节内第几拍」列 + 每小节拍数
 *
 * 注意 beat.lab 的列是 `time  小节内第几拍  每小节拍数  分母`（见 fromlab.ts readBeats），
 * **不是小节号**——小节号要靠「第几拍回到 1」数出来。
 */
function readBeatRows(path: string): { times: number[]; beatsInBar: number[]; perBar: number[]; lines: number[] } | null {
  if (!existsSync(path)) return null
  const times: number[] = []
  const beatsInBar: number[] = []
  const perBar: number[] = []
  const lines: number[] = []
  let n = 0
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    n += 1
    const p = line.trim().split(/\s+/)
    if (p.length < 4) continue
    const t = Number(p[0])
    const b = Number(p[1])
    const nbeats = Number(p[2])
    if (![t, b, nbeats].every(Number.isFinite)) continue
    times.push(t)
    beatsInBar.push(b)
    perBar.push(nbeats)
    lines.push(n)
  }
  return { times, beatsInBar, perBar, lines }
}

/** 数据行下标 → 物理行号（1 起）；解析会跳过注释/表头，所以不能直接 +1 */
function lineAt(lines: number[], index: number | null): number {
  return lines[index ?? 0] ?? (index ?? 0) + 1
}

function median(values: number[]): number | null {
  if (values.length === 0) return null
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** 主入口 */
export function checkGridConsistency(score: AbcScore, dir: string, beatsPerBarHint?: number): GridCheckResult {
  const issues: GridIssue[] = []
  const scoreBars = Math.max(...score.voices.map((v) => v.bars.length), 0)
  const emptyBars = score.voices.length === 0
    ? 0
    : score.voices[0].bars.filter((b) => !b.events.some((e) => e.kind === "note")).length

  const downbeatRows = firstColumn(join(dir, "downbeat.lab"))
  const downbeats = downbeatRows.values
  const beatRows = readBeatRows(join(dir, "beat.lab"))
  const ev = readEvents(join(dir, "events.tsv"))

  // ---- 1. 小节数 vs downbeat ----
  if (downbeats.length > 0) {
    const delta = scoreBars - downbeats.length
    // 弱起小节没有下拍、末小节可能没有下拍，都算正常；给 2 小节 + 2% 的余量
    const tol = Math.max(2, Math.ceil(downbeats.length * 0.02))
    if (delta > tol) {
      issues.push({
        code: "bars-exceed-downbeats",
        severity: "warning",
        message: `谱面 ${scoreBars} 小节，比 downbeat.lab 的 ${downbeats.length} 个下拍多出 ${delta} 小节` +
          `（超出容差 ${tol}）——疑似凭空多出小节，重点查分段合并与弱起`,
      })
    } else if (-delta > tol) {
      issues.push({
        code: "bars-below-downbeats",
        severity: "warning",
        message: `谱面 ${scoreBars} 小节，比 downbeat.lab 的 ${downbeats.length} 个下拍少 ${-delta} 小节` +
          `（超出容差 ${tol}）——疑似丢了小节，重点查 downbeat 与小节切割`,
      })
    } else if (delta !== 0) {
      issues.push({
        code: "bars-vs-downbeats",
        severity: "info",
        message: `谱面 ${scoreBars} 小节 / ${downbeats.length} 个下拍，差 ${delta} 小节（在容差 ${tol} 内，多为弱起或末小节）`,
      })
    }
  } else {
    issues.push({
      code: "no-downbeat",
      severity: "info",
      message: "没有 downbeat.lab，小节数与下拍无法对账（和弦对齐会退回 bpm 换算）",
    })
  }

  // ---- 2/3. 时间列单调 ----
  if (beatRows !== null && beatRows.times.length > 1) {
    const m = monotonic(beatRows.times, true)
    if (!m.ok) {
      issues.push({
        code: "beat-time-not-increasing",
        severity: "error",
        message: `beat.lab 时间列有 ${m.violations} 处不递增（首个在第 ${lineAt(beatRows.lines, m.firstAt)} 行）` +
          `——拍网格本身坏了，量化结果不可信`,
        file: "beat.lab",
        line: lineAt(beatRows.lines, m.firstAt),
      })
    }
  }
  if (downbeats.length > 1) {
    const m = monotonic(downbeats, true)
    if (!m.ok) {
      issues.push({
        code: "downbeat-time-not-increasing",
        severity: "error",
        message: `downbeat.lab 时间列有 ${m.violations} 处不递增（首个在第 ${lineAt(downbeatRows.lines, m.firstAt)} 行）`,
        file: "downbeat.lab",
        line: lineAt(downbeatRows.lines, m.firstAt),
      })
    }
  }

  // ---- 4. events.tsv 单调 ----
  if (ev !== null) {
    const mt = monotonic(ev.times, false)
    if (!mt.ok) {
      issues.push({
        code: "events-time-not-monotonic",
        severity: "warning",
        message: `events.tsv 的 time 列有 ${mt.violations} 处回退（首个在第 ${lineAt(ev.lines, mt.firstAt)} 行）` +
          `——分段拼接处保留的「小节起点」行带的是本段局部时间，会排到重叠区之后。` +
          `下游的小节起点取自 downbeat.lab、量化取自 global_subbeat，所以不影响谱面，但 time 列不可当真`,
        file: "events.tsv",
        line: lineAt(ev.lines, mt.firstAt),
      })
    }
    const ms = monotonic(ev.subbeats, false)
    if (!ms.ok) {
      issues.push({
        code: "events-subbeat-not-monotonic",
        severity: "error",
        message: `events.tsv 的 global_subbeat 有 ${ms.violations} 处回退（首个在第 ${lineAt(ev.lines, ms.firstAt)} 行）` +
          `——量化的唯一依据坏了，分段合并的偏移累加出错，谱面时值不可信`,
        file: "events.tsv",
        line: lineAt(ev.lines, ms.firstAt),
      })
    }
  }

  // ---- 5. 小节内拍号连续 ----
  // 「第几拍」应从 1 开始、每小节不超过该小节拍数；小节号由「回到 1」的次数推出来
  if (beatRows !== null && beatRows.times.length > 0) {
    const bi = beatRows.beatsInBar
    const pb = beatRows.perBar
    let bars = 0
    let badStart = 0
    let overflows = 0
    let firstBad = -1
    for (let i = 0; i < bi.length; i += 1) {
      if (bi[i] === 1) bars += 1
      if (pb[i] > 0 && bi[i] > pb[i]) {
        overflows += 1
        if (firstBad < 0) firstBad = i
      } else if (pb[i] > 0 && i > 0 && bi[i] !== bi[i - 1] + 1 && bi[i] !== 1) {
        // 拍号内跳号（1→3）：拍点缺失
        badStart += 1
        if (firstBad < 0) firstBad = i
      }
    }
    if (bi[0] !== 1) {
      issues.push({
        code: "beat-first-not-downbeat",
        severity: "warning",
        message: `beat.lab 第一行是第 ${bi[0]} 拍而不是第 1 拍——首小节是弱起，或多出了拍点`,
        file: "beat.lab",
        line: beatRows.lines[0],
      })
    }
    if (overflows > 0 || badStart > 0) {
      issues.push({
        code: "beat-grid-irregular",
        severity: "warning",
        message: `beat.lab 拍点不规则：${overflows} 处「拍数超出小节拍数」、${badStart} 处拍号内跳号` +
          `（首个在第 ${lineAt(beatRows.lines, firstBad)} 行）——小节切割可能错位`,
        file: "beat.lab",
        line: lineAt(beatRows.lines, firstBad),
      })
    }
    if (downbeats.length > 0) {
      const tol = Math.max(2, Math.ceil(downbeats.length * 0.02))
      if (Math.abs(bars - downbeats.length) > tol) {
        issues.push({
          code: "beat-bars-vs-downbeats",
          severity: "warning",
          message: `由 beat.lab 数出 ${bars} 个「第 1 拍」，而 downbeat.lab 有 ${downbeats.length} 个下拍` +
            `（差 ${bars - downbeats.length}，超出容差 ${tol}）——拍网格与下拍网格不一致`,
        })
      }
    }
  }

  // ---- 6. downbeat 间隔：离群 + 全局/局部规律 ----
  //
  // 全局规律 = 间隔落在「全局中位 ±3%」内的比例。它假设整首只有一个稳定速度：
  // 速度稳定的歌实测 86~100%（20 首里 19 首）。
  // 但自由速度的曲子（rubato/段落变速）**转写越忠实，全局规律越低**——2026-10-24
  // 凰华实测：Refined 全局 12% 但听感比旧引擎好；旧引擎 17%。所以单看全局会冤枉人。
  // 局部规律 = 每个间隔只与邻近 5 个间隔的中位比 ±3%——把真实变速扣掉、只量网格抖动。
  // 凰华：旧 36% → 新 52%（局部明显变好）。20 首实测健康值 ≥91%。
  if (downbeats.length > 8) {
    const d: number[] = []
    for (let i = 1; i < downbeats.length; i += 1) d.push(downbeats[i] - downbeats[i - 1])
    const med = median(d)
    if (med !== null && med > 0) {
      const globalReg = d.filter((v) => Math.abs(v - med) / med <= 0.03).length / d.length
      const localReg =
        d.filter((v, i) => {
          const lm = median(d.slice(Math.max(0, i - 2), Math.min(d.length, i + 3)))
          return lm !== null && lm > 0 && Math.abs(v - lm) / lm <= 0.03
        }).length / d.length
      const tempoWandering = globalReg < 0.6 && localReg >= 0.5
      const wanderNote = tempoWandering
        ? `；该曲局部规律 ${Math.round(localReg * 100)}% 高——离群更可能是真实变速点，未必是网格错误`
        : ""
      let short = 0
      let long = 0
      for (const v of d) {
        if (v < med * 0.5) short += 1
        else if (v > med * 1.75) long += 1
      }
      const ratio = (short + long) / d.length
      if (ratio > 0.03) {
        issues.push({
          code: "downbeat-interval-outlier",
          severity: "warning",
          message: `downbeat 间隔中位 ${med.toFixed(3)}s：${short} 处过短（<50%，疑似多下拍/拍点抖动）、` +
            `${long} 处过长（>175%，疑似漏下拍），占 ${Math.round(ratio * 100)}%——已达到成规模，建议核对` +
            wanderNote,
        })
      } else if (short + long > 0) {
        issues.push({
          code: "downbeat-interval-outlier",
          severity: "info",
          message: `downbeat 间隔中位 ${med.toFixed(3)}s：${short} 处过短 / ${long} 处过长（占 ${Math.round(ratio * 100)}%，零星，多为弱起或 rit.）` +
            wanderNote,
        })
      }
      if (localReg < 0.5) {
        issues.push({
          code: "downbeat-grid-jitter",
          severity: "warning",
          message: `downbeat 间隔局部规律仅 ${Math.round(localReg * 100)}%（全局 ${Math.round(globalReg * 100)}%）` +
            `——小节长度在局部尺度上抖：网格不稳或小节切错（与真变速无关），建议核对`,
        })
      } else if (tempoWandering) {
        issues.push({
          code: "downbeat-tempo-wandering",
          severity: "info",
          message: `全局规律仅 ${Math.round(globalReg * 100)}%，但局部规律 ${Math.round(localReg * 100)}%——` +
            `真变速曲子（rubato/段落变速）：间隔远离全局中位是音乐本身造成的，` +
            `全局规律与「间隔离群」类告警不适用；局部规律说明每段内部网格是稳的`,
        })
      }
    }
  }

  // ---- 7. 空小节（信息）----
  if (scoreBars > 0 && emptyBars * 10 > scoreBars * 3) {
    issues.push({
      code: "many-empty-bars",
      severity: "info",
      message: `${emptyBars}/${scoreBars} 小节完全没有音（${Math.round((emptyBars / scoreBars) * 100)}%）` +
        `——人声大段缺席或转写漏音，建议对照片段确认`,
    })
  }

  return {
    ok: !issues.some((i) => i.severity === "error"),
    scoreBars,
    downbeats: downbeats.length > 0 ? downbeats.length : null,
    beats: beatRows !== null ? beatRows.times.length : null,
    events: ev !== null ? ev.times.length : null,
    emptyBars,
    issues,
  }
}

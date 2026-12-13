/**
 * 网页端「改简谱 → 五线谱跟着变」的入口：`.jp` 脚本 → ABC 文本。
 *
 * 与 CLI 的 `.jp` 输入走同一条链（`fromjp.ts` → `toabc.ts`），只是不落盘，
 * 由 `score-browser/compile.mjs` 打包成 `dist/webstaff.mjs` 后按需调用。
 */
import { fromJp, type StaffKeyInput } from "./fromjp.ts"
import { scoreToAbc } from "./toabc.ts"
import type { AbcScore } from "./abc.ts"

export type { StaffKeyInput }

export interface StaffPayload {
  abc?: string
  /** 音符字符位（ABC 偏移）→ 脚本区间，网页端双向定位用 */
  map?: { at: number; voice: number; sp: [number, number] }[]
  bars?: number
  notes?: number
  title?: string
  warnings?: string[]
  error?: string
}

/**
 * 网页端「改简谱 → 五线谱跟着变」的入口：`.jp` 脚本 → ABC 文本。
 *
 * `words` 是配词结果按「音在脚本里的起点」给的表：五线谱编译的那一份脚本**不带** `L:`
 * （`staff.map` 的跨度要能对回编辑器原文），所以字得单独贴到事件上才能拼出 `w:` 行。
 * 脚本里已经有 `L:` 时 `fromJp` 自己就认到了，表里同一位置的字不覆盖它。
 *
 * `keys` 是这首歌的 `key.lab` 分段与 `downbeat.lab` 小节起点秒：固定调脚本的 `1=` 恒为 C，
 * 不给就只剩 `H.left: 原调` 能换起始调号，中途转调补不上（判据见 `fromjp.ts` 的 `realKeyTimeline`）。
 */
export function staffFromJp(source: string, fallbackTitle = "", words?: { at: number; word: string }[],
                            keys?: StaffKeyInput): StaffPayload {
  const warnings: string[] = []
  try {
    const score = fromJp(source, warnings, keys)
    if (score === null) {
      return { error: warnings.join("；") || "简谱脚本解析不出小节", warnings }
    }
    const withLyric = words && words.length > 0 ? attachWords(score, words) : score
    const { abc, map } = scoreToAbc(withLyric, { title: score.title || fallbackTitle })
    return {
      abc,
      map,
      title: score.title || fallbackTitle,
      bars: score.voices[0]?.bars.length ?? 0,
      notes: score.voices.reduce((sum, voice) => sum + voice.noteCount, 0),
      warnings,
    }
  } catch (error) {
    return { error: (error as Error)?.message ?? String(error), warnings }
  }
}

/** 按 `ev.sp[0]`（这个音在脚本里的起点）把唱词贴到事件上 */
function attachWords(score: AbcScore, words: { at: number; word: string }[]): AbcScore {
  const byStart = new Map<number, string>()
  for (const w of words) if (!byStart.has(w.at)) byStart.set(w.at, w.word)
  const voices = score.voices.map((voice) => ({
    ...voice,
    bars: voice.bars.map((bar) => ({
      ...bar,
      events: bar.events.map((ev) => {
        if (ev.kind !== "note" || ev.lyric !== undefined || !ev.sp) return ev
        const word = byStart.get(ev.sp[0])
        return word === undefined ? ev : { ...ev, lyric: word }
      }),
    })),
  }))
  return { ...score, voices }
}

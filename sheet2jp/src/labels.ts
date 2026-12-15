/**
 * SheetSage2 产物里的 `*.lab` 标注解析。
 * 格式：每行 `起始秒\t结束秒\t值`，例如 `0.00\t2.39\tC:maj`。
 */
import { readFileSync, existsSync } from "node:fs"
import { join } from "node:path"

export interface LabEntry {
  start: number
  end: number
  value: string
}

export interface ChordSegment {
  start: number
  end: number
  /** 简谱/流行记法里的和弦名，如 C、G6、Am */
  symbol: string
}

export interface Annotations {
  key: LabEntry | null
  chords: ChordSegment[]
  beats: number[]
  downbeats: number[]
  structure: LabEntry[]
}

/** 单列 lab（downbeat.lab 每行只有一个时间点）→ 时间列表 */
export function readTimes(dir: string, name: string): number[] {
  const path = join(dir, name)
  if (!existsSync(path)) return []
  const out: number[] = []
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const t = line.trim().split(/\s+/)[0]
    if (!t) continue
    const value = Number(t)
    if (Number.isFinite(value)) out.push(value)
  }
  return out
}

/** lab 文本 → 条目（每行 `起始秒\t结束秒\t值`）；坏行跳过 */
export function parseLabRows(text: string): LabEntry[] {
  const out: LabEntry[] = []
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim()
    if (!t) continue
    const parts = t.split(/\t+|\s{2,}/)
    if (parts.length < 3) continue
    const start = Number(parts[0])
    const end = Number(parts[1])
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue
    out.push({ start, end, value: parts.slice(2).join(" ").trim() })
  }
  return out
}

export function readLab(dir: string, name: string): LabEntry[] {
  const path = join(dir, name)
  if (!existsSync(path)) return []
  return parseLabRows(readFileSync(path, "utf8"))
}

/** `chord.lab` 文本 → 和弦时间线（网页端注入用，与 `readAnnotations` 同一个归一化） */
export function parseChordLab(text: string): ChordSegment[] {
  return parseLabRows(text)
    // 整字 `N` 是上游和弦头的「无和弦（No Chord）」标记，不是和弦名：
    // 丢掉它，否则谱面上会挂出一排 `N`，而这首歌其实该走「现场补跑」。
    .filter((e) => e.value.trim() && e.value.trim().toUpperCase() !== "N")
    .map((e) => ({ start: e.start, end: e.end, symbol: normalizeChord(e.value) }))
}

/** `C:maj` / `A:min` / `F:maj7` → `C` / `Am` / `Fmaj7` */
export function normalizeChord(value: string): string {
  const [rootRaw, qualityRaw = ""] = value.split(":")
  const root = rootRaw.trim()
  // `G#:maj/3` 这种「三和弦 + 转位低音」的写法：斜杠部分原样保留
  const slash = /\/(.+)$/.exec(qualityRaw.trim())
  const slashPart = slash ? `/${slash[1].trim()}` : ""
  const quality = qualityRaw.replace(/\/.*$/, "").trim().toLowerCase()
  if (!quality || quality === "maj" || quality === "major") return root + slashPart
  if (quality === "min" || quality === "m") return `${root}m${slashPart}`
  const map: Record<string, string> = {
    maj7: "maj7", maj6: "6", min7: "m7", m7: "m7", "7": "7", dim: "dim", dim7: "dim7",
    aug: "aug", sus2: "sus2", sus4: "sus4", "6": "6", m6: "m6", "9": "9", min9: "m9",
    // Harte 记谱补充：hdim7 = 半减七（m7♭5），hdim 同义；minmaj7 = 小大七
    hdim7: "m7♭5", hdim: "m7♭5", minmaj7: "mMaj7", min6: "m6", maj9: "maj9",
  }
  return `${root}${map[quality] ?? quality}${slashPart}`
}

export function readAnnotations(dir: string): Annotations {
  const keys = readLab(dir, "key.lab")
  const chordPath = join(dir, "chord.lab")
  return {
    key: keys[0] ?? null,
    chords: parseChordLab(existsSync(chordPath) ? readFileSync(chordPath, "utf8") : ""),
    beats: readLab(dir, "beat.lab").map((e) => e.start),
    downbeats: readLab(dir, "downbeat.lab").map((e) => e.start),
    structure: readLab(dir, "structure.lab"),
  }
}

/** key.lab 的 `C:major` → ABC 的 K: 字段写法 */
export function keyToAbc(entry: LabEntry | null): string | null {
  if (!entry) return null
  const [tonic, mode = "major"] = entry.value.split(":")
  const minor = /^min/i.test(mode)
  return `${tonic.trim()}${minor ? "m" : ""}`
}

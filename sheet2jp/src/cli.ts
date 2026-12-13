#!/usr/bin/env node
/**
 * sheet2jp —— SheetSage2 转写结果 → jpFun 简谱（.jp / .svg / .png / .pdf）
 *
 * 用法：
 *   node src/cli.ts <SheetSage2输出目录> [选项]
 *
 * 例：
 *   node src/cli.ts ~/SheetSage2-输出/test_progression
 *   node src/cli.ts outputs/demo -o ~/简谱 --formats jp,svg,png,pdf --voice Ins
 */
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync, accessSync, constants } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { fixMeterGlitches, markShortBars, parseFromLab } from "./fromlab.ts"
import { fromJp } from "./fromjp.ts"
import { readAnnotations, readLab, readTimes } from "./labels.ts"
import { execFileSync } from "node:child_process"
import { generateSource } from "./jpfun-source.ts"
import { checkGridConsistency, type GridCheckResult } from "./gridcheck.ts"
import { scoreToAbc } from "./toabc.ts"
import { chooseVoice } from "./jpfun-source.ts"

/** <AI>/tools —— 即插件目录的上一级（render_staff.py 在这里的 audio/ 下） */
const AI_TOOLS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")
/** 词行状态表的名字：网页编辑器按谱组存这个文件；CLI 显式传 --lyric-lines（或文件在输出目录）时按它重放人工的唱词 */
const LYRIC_MODES_FILE = ".lyric-lines.json"
import { generateJe, generateJeFromLab } from "./je.ts"
import { renderToFiles, resolvePython, DEFAULT_PYTHON } from "./render.ts"
import { parseKey, type AbcScore, type AbcVoice, type KeyInfo } from "./abc.ts"
import { buildRepeatReport, formatRepeatReport } from "./repeats.ts"
import { auditLyrics, formatLyricAudit, parseMarkedLrc } from "./lyric-audit.ts"
import { applyDashCoverage } from "./weblyric.ts"
import { decodeLrc, lyricKey, parseKanaLab, parseLrc, applyLineModes, parseLyricModes, type LyricLine } from "./lyrics.ts"
import { keyDelta, keyLabelCn, keyName, transposeChordSymbol, transposeScore } from "./transpose.ts"
import { shiftOctaveInSource } from "./octave.ts"
import { contractSugar, expandSugar } from "./jpfun-sugar.ts"

interface CliOptions {
  input: string
  outDir: string | null
  formats: string[]
  /** 是否显式传了 -f：`.jp` 输入时用来区分「默认」与「用户只要某几种格式」 */
  formatsGiven: boolean
  /** 只给五线谱用的格式（png/pdf/svg）。-f 里列 png/pdf 会连带重排简谱位图，
   *  网页「重排位图」排完简谱再单独补五线谱时靠它，不必把简谱再渲一遍 */
  staffFormats: string[] | null
  voice: string
  allVoices: boolean
  title: string | null
  subtitle: string | null
  key: string | null
  bpm: number | null
  chords: boolean
  sugar: boolean
  portable: boolean
  /** 仅 .jp 输入：把盘上这份就地改成短名（true）/ 只用内置函数（false）；null＝不动文件 */
  convertSugar: boolean | null
  notation: "fixed" | "movable" | "both"
  octaveShift: "auto" | number
  /** 仅 `.jp` 输入：把脚本整体移 N 个八度（就地改写 + 备份），再按 -f 重排 */
  shiftOctave: number | null
  dedupeBars: boolean
  audioPath: string | null
  audioCheck: boolean
  bpmFromAudio: boolean
  jeSpace: number
  jeBrackets: "ascii" | "full"
  jeFromLab: boolean
  /** abc=只用 ABC；lab=直接用 beat.lab+melody lab；auto=有 ABC 就用 ABC */
  /** 连续整小节休止是否折成 @rest(n)：未指定=自动 */
  collapseRests?: boolean
  sections: boolean
  barsPerLine: number | null
  sectionsLabel?: boolean
  sectionsBlank?: boolean
  scale: number
  pageWidth: number | null
  pageHeight: number | null
  python: string | null
  quiet: boolean
  /** 转调目标调名（C / Bb / F# / Am）：整谱按音程搬移，产物写到带调名的子目录 */
  transpose: string | null
  /** 歌词来源：none（默认，谱面不写 `L:`，但会拿自动找到的 .lrc 定段落标签落点）/ auto＝自动找 .lrc / 具体路径 */
  lyrics: string
  /**
   * 补唱名（十二音）：配完词还空着的起音槽按音高写唱名，同口气的延音写 `-`，休止留空。
   * 默认 off。没有唱词时（`--lyrics none`）整条 `L:` 就全是唱名。
   */
  solfa: boolean
  /** 歌词配给哪个声部；缺省自动认人声 */
  lyricVoice: string | null
  /**
   * 词行状态表（`.lyric-lines.json`）路径。缺省自动在产物目录、歌曲目录找：
   * 有这份表说明词是人工定过的，`--lyrics none` 也按它重放，免得重排把 `L:` 抹掉。
   */
  lyricModes: string | null
  /** 只读：列出反复/跳房子候选，不写任何产物 */
  repeatReport: boolean
  /** 只读：用歌词里的延音记号反查同音高碎音候选，不写任何产物 */
  lyricAudit: boolean
}

const USAGE = `sheet2jp —— 把 SheetSage2 的转写结果排成 jpFun 简谱

用法: node src/cli.ts <SheetSage2输出目录 | .jp 脚本> [选项]

  传 .jp 脚本时按脚本现排：默认只出五线谱，-f svg,png,pdf 重排简谱位图，
  -f je 重建数字谱，三者可任意组合，产物都落在 .jp 同目录

选项:
  -o, --output DIR        输出根目录（默认：SheetSage2 的输出目录本身）
                          产物写到 <根>/固定调简谱/ 与 <根>/首调简谱/
  -f, --formats LIST      导出格式，逗号分隔：jp,svg,png,pdf,je,staff（默认 jp,svg,png,pdf,je）
                          staff = 五线谱（用我们自己生成的 ABC + abcjs 渲染，写到 <根>/五线谱/）
                          je = 数字谱（固定调、无时值、() 低八度 / [] 高八度）
                          .jp 输入时 svg/png/pdf = 简谱位图重排，staff 才排五线谱
      --staff-formats LIST 只给五线谱挑格式（png,pdf,svg）：和 -f staff 一起用就只排五线谱、
                          不连带重排简谱位图（默认跟着 -f 里的 png/pdf/svg 走）
  -v, --voice NAME        取哪个声部：auto（默认）/ 声部名，如 Vocal、Ins / all＝全部有声部
      --all-voices        两个声部都出（人声 + 器乐，多声部简谱）
  -t, --title TEXT        曲名（默认取 ABC 的 T: 字段，其次用输入目录名）
      --subtitle TEXT     副标题
  -k, --key KEY           覆盖调性，如 C、G、Am
      --transpose KEY     整首转调到该调（C / Bb / F# / Am），中途转调按同一音程搬移；
                          产物写到带调名的子目录（固定调简谱·Bb大调 等），原调产物不动
      --bpm N             覆盖速度
      --chords            输出和弦标记（默认不输出；--no-chords 仍可显式关闭）
      --sugar MODE        谱面小字标注（和弦/段落/转调/注音）写法：
                          on（默认，插件短名 @chord("Am") 等，脚本短两成、好读）
                          / off（只用内置 @text("Am", size=0.62em)，产物可直接粘进 jpFun 在线编辑器）
      --portable          另存一份只用内置函数的脚本 score-粘贴.jp：短名逐字翻译回 @text，
                          两种写法渲染逐字节相同。输入是 .jp 时只做这步翻译，不重排位图
      --convert-sugar MODE  仅 .jp 输入：把盘上这份就地改成短名写法 on / 只用内置函数 off
                          （原文先备份 score.jp.bak-时间戳；两种写法渲染逐字节相同，位图不必重排）
      --notation MODE     记谱方式：both 两种都出（默认）/ fixed 只出固定调 / movable 只出首调
      --audio PATH        用音频核对重复小节（自动由启动器传入）
      --lyrics SRC        给旋律声部配歌词（jpFun 的 L: 槽）：
                          none（默认，产物与从前一致）/ auto（自动找 .lrc：歌曲目录
                          → --audio 源音频同名 → audio_sources.json 记的源音频同名）
                          / 具体 .lrc 路径
      --lyric-voice NAME  歌词配给哪个声部（默认自动认人声，认不出用主旋律声部）
      --solfa on|off      补唱名（十二音，默认 off）：配完词还空着的起音写唱名，
                          同口气的延音槽写 -，休止留空；真唱词一律优先。
                          半音按升降分向拼（上行 do di re ri mi fa fi sol si la li ti，
                          下行 do ti te la le sol se fa mi me re ra do）。
                          没有唱词时（--lyrics none）整条 L: 就全是唱名。
                          只写固定调组：首调的数字本身是级进唱名，绝对音名会错位。
      --lyric-lines PATH  词行状态表（网页「📝 词行」写的 .lyric-lines.json）：
                          标了「跳过」的行不注入、标了「固定」的行按人工摊好的槽写。
                          缺省自动在产物目录 → 歌曲目录找这份文件，找到就按它重放
                          --lyrics none 也一样按它重放，免得重排把人工定过的唱词抹掉
      --audio-check       用音频判断"相邻重复"到底是真反复还是转写多写的
      --bpm-audio         谱头速度用音频实测值（默认用模型值，与其拍网格自洽）
      --je-space N        数字谱里每 N 个音插一个空格（纯读谱用，不表示节奏；0=不留空格，默认 4）
      --je-brackets STYLE 数字谱括号：ascii=()/[]（默认，jpFun 可解析）/ full=（）/【】
      --je-from-lab       数字谱直接从 melody lab 生成（不过拍格量化，分段转写时更准）
      --no-dedupe         不去重（这就是当前默认；保留此开关只为兼容旧命令）
      --dedupe-adjacent-bars
                          删掉与前一节音符完全相同的相邻小节（默认不删——音频实测 23 个里
                          22 个是真反复；repeatedBars 仍写进注释与 report.json 供人工看）
      --octave-shift N    谱面整体八度偏移：auto（默认）/ -1 / 0 / 1
                          auto = 人声部中位音高 ≥ C5 时按模型高八度处理，整体下移一个八度
                          （多声部只看人声；没有可认的人声部时退回看全部声部）
  --shift-octave N    仅 .jp 输入：把脚本真的移 N 个八度（只改音符尾部的 ,/' 记号，
                          原文备份成 score.jp.bak-时间戳），随后按 -f 重排 je/svg/png/pdf。
                          与 --octave-shift 不同：那个只影响本次渲染，这个改盘上的谱
      --no-sections       不在注释里写曲式段落
      --bars-per-line N   每行小节数（缺省=密度自适应）
      --no-sections-label 段落首小节不挂「♪ 段名」上标（默认挂）
      --no-sections-blank 段落分界不空行（默认：分界恰在谱面行首时空）
      --scale N           PNG 缩放倍数（默认 2）
      --page-width N      页面宽度 px（默认 jpFun 的 794）
      --page-height N     页面高度 px（默认自动：短谱不限高，长谱按 A4 分页）
      --python PATH       带 playwright 的 Python（默认 sheetsage2 环境的 python）
      --repeat-report     只读：列出可压缩的反复/跳房子段落、预估省几行，不写任何产物
      --lyric-audit       只读：用 .lrc 里标了延长的字反查「同音高、零间隔」的碎音候选
                          （缺省自动找 .lrc，--lyrics 可指定；不写任何产物）
  -q, --quiet             只输出错误
  -h, --help              显示本帮助

产物（固定调简谱/ 与 首调简谱/ 两个子目录，各一套）:
  <名>.jp       jpFun 简谱脚本（可直接贴进在线编辑器）
  <名>.svg      矢量谱面（逐页）
  <名>.png      位图谱面（逐页）
  <名>.pdf      打印用 PDF（逐页）
  report.json   转换统计与警告
`

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    input: "",
    outDir: null,
    formats: ["jp", "svg", "png", "pdf", "je"],
    formatsGiven: false,
    staffFormats: null,
    voice: "auto",
    allVoices: false,
    title: null,
    subtitle: null,
    key: null,
    bpm: null,
    chords: false,
    sugar: true,
    portable: false,
    convertSugar: null,
    notation: "both",
    octaveShift: "auto",
    shiftOctave: null,
    // 默认**不删**相邻重复小节：2026-10-23 用音频核对过 23 个「相邻完全相同」的小节，
    // 22 个在音频里真的重复（音级相似 ≥0.85，波形不同＝重新演奏），删掉等于丢音乐。
    // 只有 --dedupe-adjacent-bars 显式打开才删（仍会在注释里列出 repeatedBars 供人工看）。
    dedupeBars: false,
    audioPath: null,
    audioCheck: false,
    bpmFromAudio: false,
    jeSpace: 4,
    jeBrackets: "ascii",
    jeFromLab: false,
    sections: true,
    barsPerLine: null,
    sectionsLabel: true,
    sectionsBlank: true,
    scale: 2,
    pageWidth: null,
    pageHeight: null,
    python: null,
    quiet: false,
    transpose: null,
    lyrics: "none",
    solfa: false,
    lyricVoice: null,
    lyricModes: null,
    repeatReport: false,
    lyricAudit: false,
  }
  const args = [...argv]
  while (args.length > 0) {
    const arg = args.shift()!
    const take = (name: string): string => {
      const v = args.shift()
      if (v === undefined) fail(`选项 ${name} 缺少值`)
      return v
    }
    switch (arg) {
      case "-h": case "--help":
        process.stdout.write(USAGE)
        process.exit(0)
        break
      case "-o": case "--output": opts.outDir = take(arg); break
      case "-f": case "--formats":
        opts.formats = take(arg).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
        opts.formatsGiven = true
        break
      case "--staff-formats":
        opts.staffFormats = take(arg).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
        break
      case "-v": case "--voice": opts.voice = take(arg); break
      case "--all-voices": opts.allVoices = true; break
      case "-t": case "--title": opts.title = take(arg); break
      case "--subtitle": opts.subtitle = take(arg); break
      case "-k": case "--key": opts.key = take(arg); break
      case "--transpose": {
        const v = take(arg).trim()
        if (!/^[A-Ga-g][#b]?m?$/.test(v)) fail("--transpose 只接受调名：C / Bb / F# / Am")
        opts.transpose = v
        break
      }
      case "--bpm": opts.bpm = Number(take(arg)); break
      case "--chords": opts.chords = true; break
      case "--no-chords": opts.chords = false; break
      case "--dedupe-adjacent-bars": opts.dedupeBars = true; break
      case "--no-dedupe": opts.dedupeBars = false; break
      case "--collapse-rests": opts.collapseRests = true; break
      case "--no-collapse-rests": opts.collapseRests = false; break
      case "--audio": opts.audioPath = take(arg); break
      case "--lyrics": {
        const v = take(arg).trim()
        if (!v) fail("--lyrics 需要 PATH / auto / none")
        opts.lyrics = v
        break
      }
      case "--no-lyrics": opts.lyrics = "none"; break
      case "--lyric-voice": opts.lyricVoice = take(arg).trim(); break
      case "--lyric-lines": opts.lyricModes = take(arg).trim() || null; break
      case "--solfa": {
        const v = take(arg).toLowerCase()
        if (v !== "on" && v !== "off") fail("--solfa 只接受 on 或 off")
        opts.solfa = v === "on"
        break
      }
      case "--audio-check": opts.audioCheck = true; break
      case "--bpm-audio": opts.bpmFromAudio = true; break
      case "--je-space": opts.jeSpace = Number(take(arg)) || 0; break
      case "--je-from-lab": opts.jeFromLab = true; break
      case "--je-brackets": {
        const v = take(arg).toLowerCase()
        if (v !== "ascii" && v !== "full") fail("--je-brackets 只能是 ascii 或 full")
        opts.jeBrackets = v
        break
      }
      case "--octave-shift": {
        const v = take(arg).toLowerCase()
        if (v === "auto") opts.octaveShift = "auto"
        else {
          const n = Number(v)
          if (!Number.isFinite(n) || !Number.isInteger(n)) fail("--octave-shift 只能是 auto 或整数")
          opts.octaveShift = n
        }
        break
      }
      case "--shift-octave": {
        const n = Number(take(arg))
        if (!Number.isInteger(n) || n === 0) fail("--shift-octave 只能是非零整数（如 -1 / 1）")
        opts.shiftOctave = n
        break
      }
      case "--notation": {
        const v = take(arg).toLowerCase()
        if (v !== "fixed" && v !== "movable" && v !== "both") {
          fail("--notation 只能是 both（默认）/ fixed（固定调）/ movable（首调）")
        }
        opts.notation = v
        break
      }
      case "--sugar": {
        const v = take(arg).toLowerCase()
        if (v !== "on" && v !== "off") fail("--sugar 只能是 on 或 off")
        opts.sugar = v === "on"
        break
      }
      case "--portable": opts.portable = true; break
      case "--convert-sugar": {
        const v = take(arg).toLowerCase()
        if (v !== "on" && v !== "off") fail("--convert-sugar 只能是 on 或 off")
        opts.convertSugar = v === "on"
        break
      }
      case "--no-sections": opts.sections = false; break
      case "--bars-per-line": opts.barsPerLine = Number(take(arg)) || 4; break
      case "--no-sections-label": opts.sectionsLabel = false; break
      case "--no-sections-blank": opts.sectionsBlank = false; break
      case "--scale": opts.scale = Number(take(arg)) || 2; break
      case "--page-width": opts.pageWidth = Number(take(arg)) || null; break
      case "--page-height": opts.pageHeight = Number(take(arg)) || null; break
      case "--python": opts.python = take(arg); break
      case "--repeat-report": opts.repeatReport = true; break
      case "--lyric-audit": opts.lyricAudit = true; break
      case "-q": case "--quiet": opts.quiet = true; break
      default:
        if (arg.startsWith("-")) fail(`未知选项：${arg}`)
        if (opts.input) fail(`多余的参数：${arg}`)
        opts.input = arg
    }
  }
  if (!opts.input) fail("缺少输入目录")
  const valid = new Set(["jp", "svg", "png", "pdf", "je", "staff"])
  for (const f of opts.formats) if (!valid.has(f)) fail(`不支持的格式：${f}（可选 jp,svg,png,pdf,je,staff）`)
  const validStaff = new Set(["png", "pdf", "svg"])
  for (const f of opts.staffFormats ?? [])
    if (!validStaff.has(f)) fail(`不支持的五线谱格式：${f}（--staff-formats 可选 png,pdf,svg）`)
  return opts
}

/**
 * 输出根目录：默认直接用 SheetSage2 的输出目录；只读时退回用户主目录。
 * 具体产物再落到 `<根>/固定调简谱/` 或 `<根>/首调简谱/`。
 */
function defaultOutBase(sourceDir: string, stem: string): string {
  try {
    accessSync(sourceDir, constants.W_OK)
    return sourceDir
  } catch {
    const fallback = join(homedir(), "SheetSage2-输出", stem)
    mkdirSync(fallback, { recursive: true })
    return fallback
  }
}

function fail(message: string): never {
  process.stderr.write(`❌ ${message}\n\n${USAGE}`)
  process.exit(2)
}

const NOTATION_DIR: Record<"fixed" | "movable", string> = {
  fixed: "固定调简谱",
  movable: "首调简谱",
}

const NOTATION_LABEL: Record<"fixed" | "movable", string> = {
  fixed: "固定调 1=C",
  movable: "首调 1=主音",
}

/** 谱面标题限长（与 jpfun-source 里正式标题同一套规矩）：目录名动辄 40 字，会溢出谱头 */
const clipTitle = (s: string) => (s.length > 32 ? `${s.slice(0, 31)}…` : s)

/** result.json 里读到就用它当标题（标签曲名 > 音频文件名 > 目录名） */
const metaTitle = (meta: Record<string, unknown>) =>
  typeof meta.title === "string" && meta.title.trim() ? meta.title.trim() : ""

/**
 * 找歌词文件（Step 1 只吃 .lrc；逐字时间戳要模型，留给 Step 2）。
 * `--lyrics PATH` 指定；`auto` 依次试：歌曲目录里的 *.lrc → `--audio` 源音频的同名 .lrc
 * → 产物根 `audio_sources.json` 记着的源音频同名 .lrc；`none` 关掉（默认，产物与从前一致）。
 */
function findLyricsPath(opts: CliOptions, sourceDir: string): string | null {
  if (opts.lyrics === "none") return null
  if (opts.lyrics !== "auto") {
    const path = resolve(opts.lyrics)
    if (!existsSync(path)) fail(`--lyrics 指定的文件不存在：${path}`)
    return path
  }
  const inSongDir = readdirSync(sourceDir)
    .filter((f) => f.toLowerCase().endsWith(".lrc"))
    .sort()
  if (inSongDir.length > 0) return join(sourceDir, inSongDir[0])
  const withExt = (p: string | null | undefined): string | null => {
    if (!p) return null
    const lrc = p.replace(/\.[^./\\]+$/, ".lrc")
    return existsSync(lrc) ? lrc : null
  }
  const fromAudio = withExt(opts.audioPath)
  if (fromAudio) return fromAudio
  // stem 衍生目录（`歌名·stem双声部`）在 audio_sources.json 里记的是原名
  const sourcesPath = join(dirname(sourceDir), "audio_sources.json")
  if (existsSync(sourcesPath)) {
    try {
      const table = JSON.parse(readFileSync(sourcesPath, "utf8")) as Record<string, unknown>
      const key = basename(sourceDir).split("·")[0]
      // 双系统共用产物根：一条源音频可能记成 {"posix":…,"win":…}，本机这条优先，另一条兜底
      const candidates = (v: unknown): unknown[] =>
        typeof v === "string" ? [v] : v && typeof v === "object"
          ? [process.platform === "win32" ? (v as any).win : (v as any).posix,
             process.platform === "win32" ? (v as any).posix : (v as any).win]
          : []
      const hits = [...candidates(table[key]), ...candidates(table[basename(sourceDir)])]
      for (const c of hits) {
        const fromTable = withExt(typeof c === "string" ? c : null)
        if (fromTable) return fromTable
      }
    } catch {
      /* 读不动就当没有 */
    }
  }
  return null
}

/** 读源音频的 ID3 标签（title/artist/album）。result.json 不记标签时用它补齐谱头：
 *  H.title 要纯歌曲标题、H.author 要歌手、副标题要专辑，这三样只有音频文件里最准。 */
function readAudioTags(opts: CliOptions, sourceDir: string): Record<string, string> {
  const candidates: string[] = []
  if (opts.audioPath) candidates.push(resolve(opts.audioPath))
  const sourcesPath = join(dirname(sourceDir), "audio_sources.json")
  if (existsSync(sourcesPath)) {
    try {
      const table = JSON.parse(readFileSync(sourcesPath, "utf8")) as Record<string, unknown>
      const key = basename(sourceDir).split("·")[0]
      const value = table[key] ?? table[basename(sourceDir)]
      const expand = (v: unknown): string[] => typeof v === "string" ? [v]
        : v && typeof v === "object" ? [(v as any).posix, (v as any).win].filter((x): x is string => typeof x === "string")
        : []
      candidates.push(...expand(value))
    } catch { /* 表坏了就当没有 */ }
  }
  for (const file of candidates) {
    if (!existsSync(file)) continue
    try {
      const out = execFileSync("ffprobe", [
        "-v", "error", "-show_entries", "format_tags=title,artist,album", "-of", "json", file,
      ], { encoding: "utf8" })
      const tags = (JSON.parse(out)?.format?.tags ?? {}) as Record<string, unknown>
      const clean: Record<string, string> = {}
      for (const key of ["title", "artist", "album"]) {
        const v = tags[key]
        if (typeof v === "string" && v.trim()) clean[key] = v.trim()
      }
      if (Object.keys(clean).length > 0) return clean
    } catch { /* 没装 ffprobe / 文件读不了 */ }
  }
  return {}
}

interface Ctx {
  opts: CliOptions
  score: ReturnType<typeof parseFromLab>
  annotations: ReturnType<typeof readAnnotations>
  meta: Record<string, unknown>
  sourceDir: string
  fallbackTitle: string
  log: (msg: string) => void
  /** 网格一致性自检结果（谱面小节数 vs downbeat / 时间单调等） */
  grid?: GridCheckResult | null
  /** 转调产物的目录后缀（如 `·Bb大调`）：原调产物为空 */
  keySuffix?: string
  /** 转调信息（写进 report.json，供网页端核对） */
  transposed?: { from: KeyInfo; to: KeyInfo; semitones: number } | null
  /** 简谱那一路真正落进去的八度偏移（`--octave-shift auto` 也会算出一个数）：
   *  五线谱要用同一个值，否则「简谱唱 d、五线谱写 d'」（2026-11-02 普查 49 首） */
  octaveApplied?: number
  /** 简谱那条链的配词结果（声部名 + `声部|小节|事件序号` → 唱词）：五线谱按它拼 `w:` 行 */
  lyricPlan?: { voice: string; byEvent: Map<string, string> }
}

/**
 * 整谱平移若干八度（只动音高，字母与升降号不变：`d'` → `d`）。
 * `--octave-shift` 原本只作用在简谱写入（jpfun-source 的 renderEvent），
 * ABC 这条链拿的是未移位的 score，五线谱比简谱高一个八度就是这么来的。
 */
function shiftScoreOctaves(score: AbcScore, octaves: number): AbcScore {
  if (octaves === 0) return score
  const voices = score.voices.map((voice) => ({
    ...voice,
    bars: voice.bars.map((bar) => ({
      ...bar,
      events: bar.events.map((ev) => ev.kind === "note"
        ? { ...ev, octave: ev.octave + octaves, midi: ev.midi === null ? null : ev.midi + 12 * octaves }
        : ev),
    })),
  }))
  return { ...score, voices }
}

/**
 * 把简谱那条链的配词结果挂到 ABC 事件上（`ev.lyric`），`toabc.ts` 据此拼五线谱的 `w:` 行。
 * 键 `声部|小节号|事件序号` 与配词侧摊时间轴用的同一套（`voiceTargets`），所以字和音是一一对上号的；
 * 只动配词那个声部，其他声部没有 `lyric`，`toabc` 就不会给它们出 `w:`。
 */
function attachLyricWords(score: AbcScore, plan: Ctx["lyricPlan"]): AbcScore {
  if (!plan) return score
  const voices = score.voices.map((voice) => voice.name !== plan.voice
    ? voice
    : {
        ...voice,
        bars: voice.bars.map((bar) => ({
          ...bar,
          events: bar.events.map((ev, index) => {
            if (ev.kind !== "note") return ev
            const word = plan.byEvent.get(lyricKey(voice.name, bar.index, index))
            return word === undefined ? ev : { ...ev, lyric: word }
          }),
        })),
      })
  return { ...score, voices }
}

/**
 * 歌词行首 → 小节号列表，喂给数字谱按乐句断行。
 * 键是 `声部|bar.index|事件序号`（`lyrics.ts` 的 `lyricKey`），取中间那段就是小节号；
 * 不区分声部：数字谱排的是同一份 ABC，各声部的小节索引是对齐的。
 */
function lyricPhraseBars(starts: Set<string> | undefined): number[] {
  if (!starts || starts.size === 0) return []
  const bars = new Set<number>()
  for (const key of starts) {
    const n = Number(key.split("|")[1])
    if (Number.isFinite(n)) bars.add(n)
  }
  return [...bars]
}

/**
 * 从 melody_vocal.lab 的相邻音符间隙取真实换气点（秒）。
 * 量化成 ABC 后长休止会被拆成小节内 0.5 拍碎休止，`generateJe` 的 pendingRest 遇音符即清零，
 * 永远凑不满 2 拍；这里把 lab 原始间隙（≥ minBeats 拍）交给 generateJe 补断句。
 * lab 行 value 是「音高 声部」，音高取第一段（见 cli.ts labNotes 的同类处理）。
 */
function breathPointsFromLab(dir: string, bpm: number | null, minBeats = 2): number[] {
  const rows = readLab(dir, "melody_vocal.lab")
  if (rows.length < 2 || !bpm || bpm <= 0) return []
  const secondsPerBeat = 60 / bpm
  const notes = rows.map((e) => ({
    start: e.start, end: e.end, pitch: Number(e.value.split(/\s+/)[0]),
  })).filter((n) => Number.isFinite(n.pitch)).sort((a, b) => a.start - b.start)
  const out: number[] = []
  let prevEnd: number | null = null
  for (const n of notes) {
    if (prevEnd !== null) {
      const gap = n.start - prevEnd
      if (gap / secondsPerBeat >= minBeats) out.push(prevEnd) // 呼吸开始处 → 映射到它之后的第一条小节线
    }
    prevEnd = Math.max(prevEnd ?? 0, n.end)
  }
  return out
}

/**
 * 五线谱：用我们自己生成的 ABC（`toabc.ts`）走模型自带的 abcjs 渲染器。
 *
 * 为什么不用 jpFun：jpFun 是简谱引擎，包里那个 MusicXML 模块只支持「导入」，
 * 没有导出方向。所以五线谱复用 `SheetSage2/rendering_sheetsage2.py`（abcjs + Chromium），
 * 我们只负责把 lab/标注拼回 ABC —— Refined 产物没有 score.abc 也能出五线谱。
 */
function renderStaff(ctx: Ctx, baseDir: string, log: (m: string) => void): string[] {
  const { opts } = ctx
  // 与简谱同八度：从 .jp 来的那份（runFromJp）里 octave 已写进谱面，ctx.octaveApplied 是空的，不移
  const shift = ctx.octaveApplied ?? 0
  // 唱词：简谱那次 generateSource 的配词表搬进 ABC，五线谱才有 `w:` 行（没配词时 plan 是空的）
  const score = attachLyricWords(shiftScoreOctaves(ctx.score, shift), ctx.lyricPlan)
  const outDir = join(baseDir, "五线谱" + (ctx.keySuffix ?? ""))
  mkdirSync(outDir, { recursive: true })

  const voices = opts.allVoices || (opts.voice ?? "").toLowerCase() === "all"
    ? score.voices.filter((v) => v.noteCount > 0).map((v) => v.name)
    : [chooseVoice(score, opts.voice).voice.name]
  const { abc, voices: used } = scoreToAbc(score, {
    // lab 路径的 score.title 是空串：页眉优先用 result.json 里的标签曲名，再退回目录名
    title: opts.title ?? (score.title || metaTitle(ctx.meta) || basename(baseDir)),
    voices,
    chords: opts.chords,
  })
  const abcPath = join(outDir, "staff.abc")
  writeFileSync(abcPath, abc, "utf8")
  if (shift !== 0) log(`   八度：与简谱一致，整体${shift > 0 ? "+" : ""}${shift}（${shift}×12 半音）`)
  const lyricNotes = score.voices.reduce(
    (n, v) => n + v.bars.reduce((k, b) => k + b.events.filter((e) => e.lyric !== undefined).length, 0), 0)
  if (lyricNotes > 0) log(`   🎤 唱词：${lyricNotes} 个音带字（与简谱同一套配词，写成 ABC 的 w: 行）`)

  // 五线谱的格式：默认 png+pdf；显式列了 png/pdf/svg 就按列的来。
  // --staff-formats 是只给五线谱的列表：`.jp` 输入时 -f 里的 png/pdf/svg 会连带重排简谱位图，
  // 网页「重排位图」排完简谱再补五线谱时用它，省掉把简谱渲第二遍（长曲要等 Chromium）
  const from = opts.staffFormats ?? opts.formats
  const fmt = ["png", "pdf", "svg"].filter((f) => from.includes(f))
  const formats = fmt.length > 0 ? fmt : ["png", "pdf"]
  const script = join(AI_TOOLS_DIR, "audio", "render_staff.py")
  const files = [abcPath]
  if (!existsSync(script)) {
    log(`   ⚠️  跳过五线谱渲染：找不到 ${script}`)
    return files
  }
  // 与简谱位图渲染共用同一套 python 探测：五线谱渲染器的真依赖也是 playwright。
  // 以前这里写死 "python"，探测只在简谱那条路走，结果 PATH 里没有带 playwright 的
  // python 时「-f staff 只落 staff.abc、图静默不出」（2026-10-28 批量重排实测踩过）
  const python = resolvePython(opts.python)
  // MIDI 只用于确定时长；歌曲目录里有合并后的旋律 MIDI 就用它
  const midiCandidates = [
    join(ctx.sourceDir, "notation", "song_melody.mid"),
    join(ctx.sourceDir, "transcription.mid"),
  ]
  const midi = midiCandidates.find((p) => existsSync(p))
  try {
    const out = execFileSync(python, [
      script, "--abc", abcPath, "--out", outDir, "--format", formats.join(","),
      ...(midi ? ["--midi", midi] : []),
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
    for (const line of out.split("\n")) {
      const m = /^\s+(score\/\w+): (.+)$/.exec(line)
      if (m) { files.push(m[2].trim()); log(`   五线谱 ${m[1]}: ${m[2].trim()}`) }
    }
  } catch (error) {
    const msg = error instanceof Error ? (error as { stderr?: string }).stderr || error.message : String(error)
    log(`   ⚠️  五线谱渲染失败：${String(msg).split("\n")[0]}`)
    log("       ABC 已保存（" + abcPath + "），可用 abcjs / abc2svg 等工具自行渲染")
  }
  writeFileSync(join(outDir, "report.json"), JSON.stringify({
    abc: abcPath,
    voices: used,
    formats,
    files,
    octaveShift: shift,
  }, null, 2), "utf8")
  return files
}

/** 用一种记谱方式转换一次，产物写进 outDir */
function convertOne(ctx: Ctx, notation: "fixed" | "movable", outDir: string, multiple: boolean): number {
  const { opts, score, annotations, meta, fallbackTitle, log, grid } = ctx
  mkdirSync(outDir, { recursive: true })
  const name = "score"

  // 先用一次"不删"的生成拿到重复小节清单，再决定要不要按音频判定删
  const probe = generateSource(score, {
    voice: opts.voice,
    allVoices: opts.allVoices,
    title: opts.title ?? (score.title || metaTitle(meta) || fallbackTitle),
    subtitle: opts.subtitle ?? undefined,
    barsPerLine: opts.barsPerLine,
      sectionsLabel: opts.sectionsLabel,
      sectionsBlank: opts.sectionsBlank,
    chords: opts.chords,
    collapseRests: opts.collapseRests,
    sugar: opts.sugar,
    notation,
    octaveShift: opts.octaveShift,
    sections: opts.sections,
    keyOverride: opts.key,
    bpmOverride: opts.bpm ?? (opts.bpmFromAudio ? audioTempo : null),
    meta: { ...meta, audio: typeof meta.audio === "string" ? meta.audio : undefined },
    chordTimeline: annotations.chords,
    downbeats: readTimes(ctx.sourceDir, "downbeat.lab"),
  })
  const verdicts = opts.audioCheck ? checkRepeatsWithAudio(opts, ctx.sourceDir, probe.stats.repeatedBars, probe.stats) : []
  // 节奏自检：模型的拍网格是匀速吗？和音频实测速度差多少？
  // 实测有的歌前 60 秒 166.7 BPM、之后跳到 187.5，累计多出 15 个小节。
  const beatLabs = readLab(ctx.sourceDir, "beat.lab").map((e) => e.start)
  const tempoInfo = (() => {
    if (!audioTempo || beatLabs.length < 8) return null
    const modelBpm = probe.stats.bpm
    const ratio = audioTempo / modelBpm
    const near = (r: number, tol: number) => Math.abs(r - 1) <= tol
    const ok = near(ratio, 0.04) || near(ratio / 2, 0.04) || near(ratio * 2, 0.08)
    const span = beatLabs[beatLabs.length - 1] - beatLabs[0]
    const expectedBeats = span / (60 / audioTempo)
    const extraBeats = beatLabs.length - expectedBeats
    return {
      audioBpm: audioTempo,
      modelBpm,
      ratio: Number(ratio.toFixed(3)),
      ok,
      extraBeats: Number(extraBeats.toFixed(1)),
      extraBars: Number((extraBeats / (Number(probe.stats.meter.split("/")[0]))).toFixed(1)),
    }
  })()

  const audioVerdicts: AudioVerdict[] = verdicts
  const suspicious = verdicts.filter((v) => v.verdict === "suspicious").map((v) => v.bar)
  // 有音频核对结果时，只删"音频确实不重复"的相邻重复小节（实测这样和人工修正最接近）；
  // 没有音频就退化为删掉全部相邻重复。
  const dropBars = !opts.dedupeBars ? undefined : (verdicts.length > 0 ? suspicious : undefined)

  // 词行状态表（网页「📝 词行」「📌 固化」写的 sidecar）：有这份文件就说明这首歌的词是人工定过的。
  // `--lyrics` 缺省是 none，但那会把 `L:` 连同人工摊法一起抹掉，所以检出 sidecar 时按它重放。
  const modesPath = opts.lyricModes
    ? resolve(opts.lyricModes)
    : [join(outDir, LYRIC_MODES_FILE), join(ctx.sourceDir, LYRIC_MODES_FILE)].find((p) => existsSync(p)) ?? null
  if (opts.lyricModes && !existsSync(modesPath!)) fail(`--lyric-lines 指定的文件不存在：${modesPath}`)
  const lyricModes = modesPath ? parseLyricModes(readFileSync(modesPath, "utf8")) : null
  const lyricOpts = lyricModes && opts.lyrics === "none" ? { ...opts, lyrics: "auto" as const } : opts
  // 歌词通道：--lyrics 默认 none，不发 `L:` 行（存量谱面不受扰动）
  const lyricsPath = findLyricsPath(lyricOpts, ctx.sourceDir)
  // 段落标签要挂到本段第一句唱词的首字上，所以 `none` 也得拿到 .lrc 当定位证据：
  // 只借配词算落点（lyricAnchorOnly），谱面上一个字都不写。
  const evidencePath = lyricsPath ?? findLyricsPath({ ...lyricOpts, lyrics: "auto" }, ctx.sourceDir)
  // kana.lab：汉字读音（tools/lrc-kana.py 生成、可人工改），只补 .lrc 没写括号注音的字
  const kanaPath = lyricsPath
    ? [dirname(lyricsPath), ctx.sourceDir].map((d) => join(d, "kana.lab")).find((p) => existsSync(p)) ?? null
    : null
  const kanaReadings = kanaPath ? parseKanaLab(decodeLrc(readFileSync(kanaPath))) : undefined
  const rawLyricLines: LyricLine[] = evidencePath
    ? parseLrc(decodeLrc(readFileSync(evidencePath)), kanaReadings)
    : []
  // 状态只盖在真配词的那一份上：只借落点写段落标签时不该把行摘掉
  const lyricLines = lyricsPath ? applyLineModes(rawLyricLines, lyricModes) : rawLyricLines
  if (lyricsPath && modesPath && Object.keys(lyricModes ?? {}).length > 0) {
    const skip = rawLyricLines.length - lyricLines.length
    const fixed = Object.values(lyricModes ?? {}).filter((m) => m.mode === "fixed").length
    log(`🎤 词行状态：${modesPath}（跳过 ${skip} 行／固定 ${fixed} 行）`)
  }
  if (lyricsPath && lyricLines.length === 0) log(`⚠️  歌词文件里没有带时间的行：${lyricsPath}`)

  // 唱名只补固定调：首调的数字本身已是级进唱名（1=主音），放上绝对音名会和数字错位
  // （实测 幻想浄瑠璃 首调「2」下面会被写上 {me}）。
  const solfaOn = opts.solfa && notation === "fixed"
  const generated = generateSource(score, {
    voice: opts.voice,
    allVoices: opts.allVoices,
    title: opts.title ?? (score.title || metaTitle(meta) || fallbackTitle),
    subtitle: opts.subtitle ?? undefined,
    barsPerLine: opts.barsPerLine,
      sectionsLabel: opts.sectionsLabel,
      sectionsBlank: opts.sectionsBlank,
    chords: opts.chords,
    collapseRests: opts.collapseRests,
    sugar: opts.sugar,
    notation,
    octaveShift: opts.octaveShift,
    dedupeAdjacentBars: dropBars === undefined ? opts.dedupeBars : false,
    ...(dropBars ? { dropBars } : {}),
    // 补唱名要往谱上写字，`--lyrics none` 时也不能只当证据；
    // 但那条路没走配词（人工词行状态表不在），不能把整份 .lrc 的唱词顺带写上——只喂唱名。
    lyrics: lyricsPath === null && solfaOn ? [] : lyricLines,
    lyricAnchorOnly: lyricsPath !== null ? false : !solfaOn,
    solfa: solfaOn,
    lyricVoice: opts.lyricVoice ?? undefined,
    sections: opts.sections,
    keyOverride: opts.key,
    bpmOverride: opts.bpm ?? (opts.bpmFromAudio ? audioTempo : null),
    // 只有 result.json 里真有音频名时才写「音频：」，否则别把目录名当音频
    meta: { ...meta, audio: typeof meta.audio === "string" ? meta.audio : undefined },
    chordTimeline: annotations.chords,
    downbeats: readTimes(ctx.sourceDir, "downbeat.lab"),
  })
  // 五线谱要用同一个八度偏移（auto 也算出了具体数值）
  ctx.octaveApplied = generated.stats.octaveShift
  // 五线谱还要用同一套唱词：简谱发了 `L:` 才有这张表，`--lyrics none` 时是空的。
  // 五线谱是绝对音高，固定调那份（补唱名时只有它有唱名）优先。
  if (notation === "fixed" || !(ctx.lyricPlan?.byEvent.size ?? 0)) ctx.lyricPlan = generated.lyricPlan

  if (!opts.title && !score.title) {
    generated.source = generated.source.replace(/H\.title: 未命名/, `H.title: ${clipTitle(fallbackTitle)}`)
  }

  if (multiple) log("")
  if (multiple) log(`======== ${NOTATION_LABEL[notation]} → ${outDir} ========`)
  log(`🎼 声部：${generated.stats.voice}${generated.stats.multiVoice ? "（多声部）" : ""} · 记谱：${NOTATION_LABEL[notation]}`)
  if (opts.solfa && notation !== "fixed") log("   ℹ️  补唱名只写固定调组：首调的数字本身已是级进唱名，放上绝对音名会和数字错位")
  // 只排了 1 个声部、但源里其实有多个：把「怎么出多声部」直接说出来。
  // 否则用户只能看到单声部，却找不到原因（2026-10-22 的反馈就是这么来的）。
  // 已经加 --all-voices 的不提示：伪双声部会被合并成「完整旋律」，再叫用户加参数只会误导。
  if (!generated.stats.multiVoice && !opts.allVoices) {
    const singable = score.voices.filter((v) => v.noteCount > 0)
    if (singable.length >= 2) {
      const names = singable.map((v) => `${v.name}(${v.noteCount}音)`).join(" / ")
      log(`   ℹ️  源里有 ${singable.length} 个含音符的声部（${names}），当前只排了 1 个；加 --all-voices 可出多声部`)
    }
  }
  log(`   八度：${generated.stats.octaveShift === 0 ? "不偏移" : `${generated.stats.octaveShift > 0 ? "+" : ""}${generated.stats.octaveShift}`} — ${generated.stats.octaveShiftReason}`)
  // 没有音频时，用拍网格分段一致性做漂移判据
  const drift = beatDrift(readLab(ctx.sourceDir, "beat.lab"))
  if (!tempoInfo && drift && (drift.ratio > 1.05 || drift.ratio < 0.95)) {
    log(`   ⚠️  拍网格分段不一致：开头 ${Math.round(drift.early)} BPM → 结尾 ${Math.round(drift.late)} BPM（差 ${Math.round((1 - drift.ratio) * 100)}%）`)
    log("      说明这次转写的拍速在漂，谱面小节数会偏多、后半段会错位；建议加 --chunk-seconds 90 重新转写")
  }
  if (tempoInfo) {
    const { audioBpm, modelBpm, extraBars, ok } = tempoInfo
    if (!ok) {
      log(`   ⚠️  节奏自检：音频实测 ${audioBpm} BPM，模型给的是 ${modelBpm} BPM（差 ${Math.round((audioBpm / modelBpm - 1) * 100)}%）`)
      log(`      → 谱面比音乐多出约 ${extraBars} 个小节（模型拍速偏移导致），重复/碎音多半与此有关`)
    } else {
      log(`   节奏自检：音频实测 ${audioBpm} BPM，与模型 ${modelBpm} BPM 一致`)
    }
  }
  if (audioVerdicts.length > 0) {
    const repeat = audioVerdicts.filter((v) => v.verdict === "repeat").length
    const susp = audioVerdicts.filter((v) => v.verdict === "suspicious").length
    const unknown = audioVerdicts.length - repeat - susp
    log(`   音频核对：${audioVerdicts.length} 处相邻重复 → 真反复 ${repeat}、疑似多写 ${susp}、判不准 ${unknown}`)
    const firstSusp = audioVerdicts.filter((v) => v.verdict === "suspicious").slice(0, 6)
    if (firstSusp.length > 0) {
      log(`      疑似多写：${firstSusp.map((v) => `第${v.bar}节(差${v.pitchDiff ?? "?"}半音)`).join("、")}`)
    }
  }
  if (generated.stats.droppedBars.length > 0) {
    log(`   已删除相邻重复小节 ${generated.stats.droppedBars.length} 个：第 ${generated.stats.droppedBars.slice(0, 10).join("、")} 小节`)
  } else if (generated.stats.repeatedBars.length > 0) {
    log(`   ⚠️  相邻小节音符完全相同 ${generated.stats.repeatedBars.length} 处（第 ${generated.stats.repeatedBars.slice(0, 10).join("、")} 小节）`)
    log("      多为转写把持续音切成碎音所致；确认要删可加 --dedupe-adjacent-bars")
  }
  log(`   调性 ${generated.stats.key} · 拍号 ${generated.stats.meter} · ${generated.stats.bpm ?? "?"} BPM · ${generated.stats.bars} 小节 · ${generated.stats.notes} 音符 · ${generated.stats.chords} 个和弦`)
  const ly = generated.stats.lyrics
  if (ly && lyricsPath) {
    log(`🎤 歌词：${basename(lyricsPath)}（${ly.lines} 行）→ ${ly.voice} · 一对一 ${ly.exact} 行`
      + ` · 延音 ${ly.melisma} 槽 · 挤槽 ${ly.packed} 处 · 借音 ${ly.borrowed} 行（${ly.overflow} 行字比音多）`
      + `${ly.unmatched > 0 ? ` · ${ly.unmatched} 行没音可配` : ""} · 谱面共 ${ly.slots} 槽`
      + `${ly.solfa ? ` · 补唱名 ${ly.solfa} 个` : ""}`)
  } else if (ly?.solfa) {
    log(`🎤 唱名：${ly.solfa} 个起音补了十二音唱名 → ${ly.voice}（没有唱词，整条 L: 按起音填）`)
  }

  const files: string[] = []
  if (opts.formats.includes("je") && notation === "fixed") {
    const labRows = opts.jeFromLab ? readLab(ctx.sourceDir, "melody_vocal.lab") : []
    // lab 行 value 是「音高 声部标记」（如 `59 1`），取第一段数字才是 MIDI 音高；
    // 直接 Number("59 1") 得 NaN，会让 --je-from-lab 静默回退到 generateJe。
    const labNotes = labRows.map((e) => ({ start: e.start, end: e.end, pitch: Number(e.value.split(/\s+/)[0]) }))
      .filter((n) => Number.isFinite(n.pitch))
    if (opts.jeFromLab && labNotes.length > 0) {
      log("⚠️  --je-from-lab 是退化兜底：只写升号、不合并 tie、丢等音写法，产物不可写回；正式数字谱请用默认 generateJe")
    }
    const je = opts.jeFromLab && labNotes.length > 0
      ? generateJeFromLab(labNotes, {
          octaveShift: generated.stats.octaveShift,
          groupPerSpace: opts.jeSpace,
          brackets: opts.jeBrackets,
          bpm: generated.stats.bpm,
        })
      : generateJe(score, annotations.structure, {
          voice: opts.voice,
          allVoices: opts.allVoices,
          octaveShift: generated.stats.octaveShift,
          downbeats: readTimes(ctx.sourceDir, "downbeat.lab"),
          dropBars: dropBars ?? [],
          groupPerSpace: opts.jeSpace,
          brackets: opts.jeBrackets,
          // 有 .lrc 就按歌词行断（`--lyrics none` 也算：那一路只在谱上不写字，落点照样算出来了）
          phraseBars: lyricPhraseBars(generated.lyricLineStarts),
          // lab 原始间隙的真实换气点：量化后的碎休止凑不满阈值，靠它补断句（写法仍走本路径）
          breathPoints: breathPointsFromLab(ctx.sourceDir, generated.stats.bpm),
        })
    const jePath = join(outDir, `${name}.je.txt`)
    writeFileSync(jePath, je.text, "utf8")
    files.push(jePath)
    log(`🎵 数字谱：${je.stats.notes} 个音${je.stats.tied ? `（另合并 ${je.stats.tied} 处延音）` : ""} / ${je.stats.lines} 行 / ${je.stats.sections} 段 → ${basename(jePath)}`)
  }
  const jpPath = join(outDir, `${name}.jp`)
  generated.source = applyDashCoverage(generated.source).source
  writeFileSync(jpPath, generated.source, "utf8")
  files.push(jpPath)
  if (opts.portable) emitPortable(generated.source, jpPath, log)

  let diagnostics: { severity: string; code: string; message: string; line: number; column: number }[] = []
  let pages = 0
  let rasterError: string | undefined
  let compileError: string | undefined
  const jpFormats = opts.formats.filter((f) => f !== "staff")
  if (jpFormats.some((f) => f !== "jp")) {
    const result = renderToFiles(generated.source, {
      outDir,
      name,
      formats: jpFormats,
      scale: opts.scale,
      pageWidth: opts.pageWidth ?? undefined,
      pageHeight: opts.pageHeight ?? undefined,
      python: opts.python ?? undefined,
    })
    diagnostics = result.diagnostics
    pages = result.pages
    rasterError = result.rasterError
    compileError = result.compileError
    files.push(...result.files)
  }

  if (compileError) {
    log(`❌ jpFun 编译失败：${compileError}`)
    log("   .jp 脚本已保存，可照提示手工修改后再用 jpFun 编辑器打开")
  }
  if (rasterError) {
    log(`⚠️  PNG/PDF 渲染失败：${rasterError}`)
    log("   .jp 与 .svg 已正常输出；需要位图时可重跑：-f jp,svg,png,pdf --python <带 playwright 的 python>")
  }
  for (const w of generated.warnings) log(`⚠️  ${w}`)
  for (const d of diagnostics) log(`⚠️  ${d.severity === "error" ? "错误" : "警告"} [${d.code}] ${d.line}:${d.column} ${d.message}`)

  const report = {
    input: ctx.sourceDir,
    output: outDir,
    audio: meta.audio ?? null,
    voice: generated.stats.voice,
    multiVoice: generated.stats.multiVoice,
    notation: generated.stats.notation,
    octaveShift: generated.stats.octaveShift,
    repeatedBars: generated.stats.repeatedBars,
    audioVerdicts,
    tempoCheck: tempoInfo,
    beatDrift: drift,
    droppedBars: generated.stats.droppedBars,
    key: generated.stats.key,
    transpose: ctx.transposed
      ? { from: keyName(ctx.transposed.from), to: keyName(ctx.transposed.to), semitones: ctx.transposed.semitones }
      : null,
    meter: generated.stats.meter,
    bpm: generated.stats.bpm,
    bars: generated.stats.bars,
    notes: generated.stats.notes,
    chords: generated.stats.chords,
    paddedBars: generated.stats.paddedBars,
    chordsDropped: generated.stats.chordsDropped,
    lyrics: generated.stats.lyrics ?? null,
    gridCheck: grid ?? null,
    pages,
    warnings: [
      ...generated.warnings,
      ...diagnostics.map((d) => `[${d.code}] ${d.message}`),
      ...(compileError ? [`编译失败：${compileError}`] : []),
      ...(rasterError ? [`PNG/PDF 渲染失败：${rasterError}`] : []),
    ],
    files,
  }
  const reportPath = join(outDir, "report.json")
  writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8")
  files.push(reportPath)

  log("")
  log(`✅ 完成：${outDir}`)
  for (const f of files) log(`   ${f}`)
  if (compileError) return 1
  if (diagnostics.some((d) => d.severity === "error")) {
    log("")
    log("⚠️  谱面编译有错误，请检查上面的诊断信息（.jp 脚本仍然保留，可手工修正）")
    return 1
  }
  return 0
}

/** 音频实测速度（BPM），由 audio_check.py 估出来 */
let audioTempo: number | null = null

interface AudioVerdict {
  bar: number
  prevBar: number
  verdict: "repeat" | "suspicious" | "unknown"
  pitchDiff?: number
  closeRatio?: number
  chroma?: number
}

/** 小节时间窗：优先用 downbeat.lab 的真实下拍时间，缺失时按 BPM 等分 */
function barWindows(inputDir: string, count: number, bpm: number | null, meter: [number, number]): [number, number][] {
  const downbeats = readTimes(inputDir, "downbeat.lab")
  if (downbeats.length >= 2) {
    const end = downbeats.length > count ? downbeats[count] : downbeats[downbeats.length - 1]
    const windows: [number, number][] = []
    for (let i = 0; i < count; i += 1) {
      const start = downbeats[i] ?? downbeats[downbeats.length - 1]
      const next = downbeats[i + 1] ?? end
      windows.push([start, next])
    }
    return windows
  }
  if (!bpm) return []
  const barSec = (meter[0] * 4 / meter[1]) * 60 / bpm
  return Array.from({ length: count }, (_, i) => [i * barSec, (i + 1) * barSec] as [number, number])
}

/** 音频核对用的 Python：能 import numpy 才算数。Windows 上常没有 `python3`，且插件路径
 *  与 AI 安装根不一定同源，所以先按 SHEET2JP_AI_ROOT / Refined venv 找，再退 PATH。 */
function resolveAudioPython(): string {
  const exe = process.platform === "win32" ? "python.exe" : "python"
  const aiRoot = (process.env.SHEET2JP_AI_ROOT ?? "").trim()
  const candidates = [
    process.env.SHEET2JP_PYTHON,
    DEFAULT_PYTHON,
    aiRoot ? join(aiRoot, "models", "audio", "sheetsage2-refined", "venv",
      process.platform === "win32" ? "Scripts" : "bin", exe) : undefined,
    join(homedir(), "miniconda3", "envs", "sheetsage2", "bin", "python"),
    join(homedir(), "anaconda3", "envs", "sheetsage2", "bin", "python"),
    "python", "py", "python3",
  ].filter((c): c is string => Boolean(c))
  for (const candidate of candidates) {
    const isPath = candidate.includes("/") || candidate.includes("\\")
    if (isPath && !existsSync(candidate)) continue
    try {
      execFileSync(candidate, ["-c", "import numpy"], { stdio: "ignore", timeout: 15_000 })
      return candidate
    } catch {
      // 缺 numpy / 命令不存在：继续下一个
    }
  }
  return "python3"
}

/** 让 tools/audio_check.py 判断这些重复小节在音频里是否真的重复 */
function checkRepeatsWithAudio(
  opts: CliOptions, inputDir: string, repeatedBars: number[], stats: { bpm: number | null; meter: string },
): AudioVerdict[] {
  if (!opts.audioPath || repeatedBars.length === 0) return []
  const [num, den] = stats.meter.split("/").map(Number)
  const maxBar = Math.max(...repeatedBars)
  const windows = barWindows(inputDir, maxBar, stats.bpm, [num, den])
  if (windows.length < maxBar) {
    process.stderr.write("⚠️  小节时间窗不足，跳过音频核对\n")
    return []
  }
  const pairs = repeatedBars.filter((n) => n >= 2).map((n) => [n - 2, n - 1])
  const python = resolveAudioPython()
  const helper = join(import.meta.dirname, "..", "tools", "audio_check.py")
  try {
    const out = execFileSync(python, [helper], {
      input: JSON.stringify({ audio: opts.audioPath, windows, pairs, tempo: true }),
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 8 * 1024 * 1024,
    })
    const data = JSON.parse(out) as {
      pairs?: (AudioVerdict & { i: number; j: number })[]
      tempo?: number
      error?: string
    }
    if (typeof data.tempo === "number") audioTempo = data.tempo
    if (data.error) {
      process.stderr.write(`⚠️  音频核对失败：${data.error}\n`)
      return []
    }
    return (data.pairs ?? []).map((p) => ({
      bar: p.j + 1, prevBar: p.i + 1,
      verdict: p.verdict, pitchDiff: p.pitchDiff, closeRatio: p.closeRatio, chroma: p.chroma,
    }))
  } catch (error) {
    const msg = error instanceof Error ? error.message.split("\n")[0] : String(error)
    process.stderr.write(`⚠️  音频核对失败：${msg.slice(0, 160)}\n`)
    return []
  }
}

/** 只凭 melody lab + key/bpm 生成数字谱（没有 ABC 时用） */
function runFromLab(opts: CliOptions, sourceDir: string, labPath: string): number {
  const log = (msg: string) => { if (!opts.quiet) process.stdout.write(msg + "\n") }
  const rows = labPath.endsWith(".lab") ? readLab(sourceDir, basename(labPath)) : []
  const notes = rows.map((e) => ({ start: e.start, end: e.end, pitch: Number(e.value.split(/\s+/)[0]) }))
    .filter((n) => Number.isFinite(n.pitch))
  if (notes.length === 0) fail(`lab 里没有音符：${labPath}`)

  const keyEntry = readLab(sourceDir, "key.lab")[0]
  const bpmMatch = bpmFromBeatLab(sourceDir)
  log(`📖 无 ABC，改用 ${basename(labPath)}：${notes.length} 个音`)
  if (keyEntry) log(`   调性 ${keyEntry.value}${bpmMatch ? ` · ${bpmMatch} BPM（由拍网格实测）` : ""}`)

  // 八度偏移：与简谱一致——中位音高 ≥ C5 视为模型偏高，整体下移一个八度
  const pitches = notes.map((n) => n.pitch).sort((a, b) => a - b)
  const median = pitches[Math.floor(pitches.length / 2)]
  const octaveShift = opts.octaveShift === "auto" ? (median >= 72 ? -1 : 0) : opts.octaveShift
  const je = generateJeFromLab(notes, {
    octaveShift,
    groupPerSpace: opts.jeSpace,
    brackets: opts.jeBrackets,
    bpm: bpmMatch,
  })
  // 与其他产物保持一致：总是写到 <根>/固定调简谱/
  const baseOut = opts.outDir ? resolve(opts.outDir) : sourceDir
  const outDir = join(baseOut, "固定调简谱")
  mkdirSync(outDir, { recursive: true })
  const target = join(outDir, "score.je.txt")
  writeFileSync(target, je.text, "utf8")
  log(`🎵 数字谱：${je.stats.notes} 个音 / ${je.stats.lines} 行 → ${target}`)
  return 0
}

/**
 * 没有音频时也能判漂移：把 beat.lab 按时间四等分，看各段中位拍间隔是否一致。
 * 模型不把速度当预测任务，ABC 的 Q 只是「拍数 / 首尾跨度」的平均值，
 * 所以拍网格分段快慢不一致时，Q 一定是错的，谱面小节数也会偏多。
 */
function beatDrift(rows: { start: number }[]): { early: number; late: number; ratio: number } | null {
  if (rows.length < 40) return null
  const span = rows[rows.length - 1].start - rows[0].start
  if (span <= 0) return null
  const quarters: number[][] = [[], [], [], []]
  for (let i = 1; i < rows.length; i += 1) {
    const d = rows[i].start - rows[i - 1].start
    if (d <= 0.05 || d > 2) continue
    const frac = (rows[i].start - rows[0].start) / span
    quarters[Math.min(3, Math.floor(frac * 4))].push(d)
  }
  const median = (list: number[]) => {
    if (list.length === 0) return null
    const sorted = [...list].sort((a, b) => a - b)
    return sorted[Math.floor(sorted.length / 2)]
  }
  const early = median(quarters[0])
  const late = median(quarters[3])
  if (early === null || late === null || early <= 0) return null
  return { early: 60 / early, late: 60 / late, ratio: early / late }
}

/**
 * 从 beat.lab 反推速度。
 *
 * 不用中位间隔：beat.lab 的时间戳只精确到 0.01s（例如 104 BPM 的真拍长 0.5769s 会存成 0.58），
 * 中位间隔会把速度锁死在 103.45，永远回不到 104。改用「众数定种 → 取最长连续内点段 →
 * 对 t_i = anchor + i·T 做最小二乘」，量化误差零均值，斜率能还原到小数第二、三位。
 * （这个方法来自 sheetsage2-webui 的 tempo.py，实测能纠回模型 Q 值算错的歌。）
 */
function bpmFromBeatLab(dir: string): number | null {
  const rows = readLab(dir, "beat.lab")
  if (rows.length < 8) return null
  const times = rows.map((r) => r.start).sort((a, b) => a - b)
  const deltas: number[] = []
  for (let i = 1; i < times.length; i += 1) {
    const d = times[i] - times[i - 1]
    if (d > 0.05 && d < 2) deltas.push(d)
  }
  if (deltas.length < 4) return null

  // ① 以 1ms 取整的众数作为种子拍长
  const bucket = new Map<number, number>()
  for (const d of deltas) {
    const key = Math.round(d * 1000)
    bucket.set(key, (bucket.get(key) ?? 0) + 1)
  }
  let seedMs = 0
  let best = 0
  for (const [key, count] of bucket) {
    if (count > best) { best = count; seedMs = key }
  }
  const seed = seedMs / 1000
  if (seed <= 0) return null

  // ② 标记落在种子 ±6% 内的拍为内点，取最长连续段
  const tolerance = Math.max(0.01, seed * 0.06)
  let runStart = 0
  let runEnd = 0
  let bestStart = 0
  let bestLen = 0
  for (let i = 1; i < times.length; i += 1) {
    const d = times[i] - times[i - 1]
    if (Math.abs(d - seed) <= tolerance) {
      if (runEnd === 0 || i - 1 !== runEnd) runStart = i - 1
      runEnd = i
      const len = runEnd - runStart
      if (len > bestLen) { bestLen = len; bestStart = runStart }
    }
  }
  if (bestLen < 4) return null

  // ③ 对最长稳定段做最小二乘：t_i = anchor + i·T
  const n = bestLen + 1
  let sumI = 0
  let sumT = 0
  let sumIT = 0
  let sumII = 0
  for (let k = 0; k < n; k += 1) {
    const t = times[bestStart + k]
    sumI += k
    sumT += t
    sumIT += k * t
    sumII += k * k
  }
  const denom = n * sumII - sumI * sumI
  if (denom === 0) return null
  const slope = (n * sumIT - sumI * sumT) / denom
  if (!(slope > 0)) return null
  return Math.round((60 / slope) * 10) / 10
}

/** `.jp` 输入时的输出根：`<根>/固定调简谱/score.jp` → `<根>`；其它位置就用 .jp 所在目录 */
function staffBaseFromJp(jpPath: string): string {
  const dir = dirname(jpPath)
  const leaf = basename(dir)
  // 转调产物目录带后缀（固定调简谱·Bb大调），根目录同样要往上退一层
  const isNotationDir = (base: string) => leaf === base || leaf.startsWith(base + "·")
  return isNotationDir(NOTATION_DIR.fixed) || isNotationDir(NOTATION_DIR.movable) ? dirname(dir) : dir
}

function timeStamp(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/**
 * 另存一份只用内置函数的脚本：jpFun 在线编辑器没注册我们的短名，
 * 把用了短名的 score.jp 直接粘过去，短名会被当未知函数跳过（@up 因此报 E_UP_INVALID_CHILD）。
 */
function emitPortable(source: string, jpPath: string, log: (msg: string) => void): void {
  const out = expandSugar(source)
  const portPath = join(dirname(jpPath), `${basename(jpPath, ".jp")}-粘贴.jp`)
  writeFileSync(portPath, out.source, "utf8")
  log(`📋 可粘贴脚本：${out.expanded} 处短名翻回内置函数 → ${portPath}`)
  for (const w of out.nonPortable) log(`   ⚠️  在线编辑器不认 ${w}`)
}

/** --convert-sugar 的两个方向统一成 {新脚本, 改了几处, 在线编辑器仍不认的函数} */
function restyleMarks(source: string, toSugar: boolean): { source: string; count: number; leftovers: string[] } {
  if (toSugar) {
    const c = contractSugar(source)
    return { source: c.source, count: c.contracted, leftovers: [] }
  }
  const e = expandSugar(source)
  return { source: e.source, count: e.expanded, leftovers: e.nonPortable }
}

/** 五线谱 / 数字谱跟随 .jp：jpFun 编译 → AbcScore → 复用 renderStaff / generateJe（不重跑模型） */
function runFromJp(opts: CliOptions, jpPath: string): number {
  const log = (msg: string) => { if (!opts.quiet) process.stdout.write(msg + "\n") }
  let source = readFileSync(jpPath, "utf8")
  const warnings: string[] = []
  // 八度是写进谱里的东西：改脚本 → 后面的 je/位图/五线谱全都跟着走
  if (opts.shiftOctave !== null) {
    const shifted = shiftOctaveInSource(source, opts.shiftOctave)
    if (shifted.error) {
      process.stderr.write(`❌ 八度改写失败：${shifted.error}\n`)
      return 2
    }
    const bak = `${jpPath}.bak-${timeStamp()}`
    writeFileSync(bak, source, "utf8")
    writeFileSync(jpPath, shifted.source, "utf8")
    const sign = opts.shiftOctave > 0 ? "+" : ""
    log(`↕ 八度 ${sign}${opts.shiftOctave}：${shifted.count} 个音已改写 → ${jpPath}（原文备份 ${basename(bak)}）`)
    source = shifted.source
  }
  // 标注写法就地转换：两种写法渲染逐字节相同，所以位图不用跟着重排
  if (opts.convertSugar !== null) {
    const toSugar = opts.convertSugar
    const restyled = restyleMarks(source, toSugar)
    if (restyled.source !== source) {
      const bak = `${jpPath}.bak-${timeStamp()}`
      writeFileSync(bak, source, "utf8")
      writeFileSync(jpPath, restyled.source, "utf8")
      log(`✍ 标注写法改成${toSugar ? "短名（@chord 等）" : "只用内置函数"}：${restyled.count} 处 → ${jpPath}（原文备份 ${basename(bak)}）`)
    } else {
      log(`✍ 标注写法已是${toSugar ? "短名" : "内置函数"}形态（${restyled.count} 处），文件没动`)
    }
    for (const w of restyled.leftovers) log(`   ⚠️  在线编辑器不认 ${w}`)
    source = restyled.source
  }
  if (opts.portable) emitPortable(source, jpPath, log)
  const score = fromJp(source, warnings)
  if (score === null) {
    process.stderr.write(`❌ 简谱脚本排不出五线谱：${jpPath}\n`)
    for (const w of warnings) process.stderr.write(`   ${w}\n`)
    return 2
  }
  const songDir = staffBaseFromJp(jpPath)
  const base = opts.outDir ? resolve(opts.outDir) : songDir
  const bars = score.voices.reduce((n, v) => n + v.bars.length, 0)
  const notes = score.voices.reduce((n, v) => n + v.noteCount, 0)
  log(`📄 读简谱脚本：${jpPath}`)
  log(`   ${score.meter[0]}/${score.meter[1]}${score.bpm ? ` · ${Math.round(score.bpm)} BPM` : ""} · ${bars} 小节 · ${notes} 音`)
  for (const w of warnings) log(`   ⚠️  ${w}`)

  // 数字谱跟着改过的简谱走：手改/保存后重建同目录的 score.je.txt
  if (opts.formatsGiven && opts.formats.includes("je")) {
    // 转调谱在子目录里，structure.lab、downbeat.lab 在歌曲根上
    const here = dirname(jpPath)
    const labDir = existsSync(join(here, "structure.lab")) ? here
      : existsSync(join(dirname(here), "structure.lab")) ? dirname(here) : here
    const annotations = readAnnotations(labDir)
    const je = generateJe(score, annotations.structure, {
      downbeats: readTimes(labDir, "downbeat.lab"),
      groupPerSpace: opts.jeSpace,
      brackets: opts.jeBrackets,
    })
    const jePath = join(dirname(jpPath), "score.je.txt")
    writeFileSync(jePath, je.text, "utf8")
    log(`🎵 数字谱：${je.stats.notes} 个音${je.stats.tied ? `（另合并 ${je.stats.tied} 处延音）` : ""} / ${je.stats.lines} 行 / ${je.stats.sections} 段 → ${jePath}`)
  }
  // 简谱位图也跟着脚本走：改了 .jp 不必重跑转写，`-f svg,png,pdf` 直接重排到同目录
  if (opts.formatsGiven) {
    const jpFormats = opts.formats.filter((f) => f === "svg" || f === "png" || f === "pdf")
    if (jpFormats.length > 0) {
      const outDir = dirname(jpPath)
      const result = renderToFiles(source, {
        outDir,
        name: "score",
        formats: jpFormats,
        scale: opts.scale,
        pageWidth: opts.pageWidth ?? undefined,
        pageHeight: opts.pageHeight ?? undefined,
        python: opts.python ?? undefined,
      })
      if (result.compileError) {
        process.stderr.write(`❌ jpFun 编译失败：${result.compileError}\n`)
        return 2
      }
      for (const d of result.diagnostics) {
        log(`   ⚠️  ${d.severity === "error" ? "错误" : "警告"} [${d.code}] ${d.line}:${d.column} ${d.message}`)
      }
      log(`🖼  简谱位图（${jpFormats.join("/")}）：${result.pages} 页 → ${outDir}`)
      if (result.rasterError) log(`   ⚠️  PNG/PDF 渲染失败：${result.rasterError}`)
    }
  }
  const wantStaff = opts.formatsGiven ? opts.formats.includes("staff") : true
  if (!wantStaff) return 0

  log(`🖐  五线谱 → ${join(base, "五线谱")}`)
  renderStaff({
    opts: { ...opts, formats: opts.formatsGiven ? opts.formats : ["staff", "svg"] },
    score,
    annotations: readAnnotations(songDir),
    meta: {},
    sourceDir: songDir,
    fallbackTitle: basename(songDir),
    log,
    grid: null,
  }, base, log)
  return 0
}

/**
 * 只读：反复候选报告。
 * 从 `.jp`（谱面现状）或转写目录（beat.lab + melody lab）取主旋律，
 * 按小节指纹找重复块，打印能省几行、会不会跨段落，不写任何文件。
 */
function runRepeatReport(opts: CliOptions, input: string): number {
  const warnings: string[] = []
  let score: AbcScore | null
  let labDir: string
  let fallbackTitle: string

  if (input.endsWith(".jp") || input.endsWith(".jpfu")) {
    score = fromJp(readFileSync(input, "utf8"), warnings)
    const here = dirname(input)
    // 转调谱在子目录里，structure.lab、downbeat.lab 在歌曲根上
    labDir = existsSync(join(here, "structure.lab")) ? here
      : existsSync(join(dirname(here), "structure.lab")) ? dirname(here) : here
    fallbackTitle = basename(staffBaseFromJp(input))
  } else {
    if (!existsSync(join(input, "beat.lab"))) {
      fail(`反复报告要 .jp 脚本，或带 beat.lab 的转写目录：${input}`)
    }
    score = parseFromLab(input, warnings, "")
    if (score) fixMeterGlitches(score, input, score.warnings)
    labDir = input
    fallbackTitle = basename(input)
  }
  if (score === null) {
    process.stderr.write(`❌ 读不出谱面：${input}\n`)
    for (const w of warnings) process.stderr.write(`   ${w}\n`)
    return 2
  }
  for (const w of warnings) process.stderr.write(`   ⚠️  ${w}\n`)

  const picked = chooseVoice(score, opts.voice)
  const annotations = readAnnotations(labDir)
  const report = buildRepeatReport(picked.voice, {
    structure: annotations.structure,
    downbeats: readTimes(labDir, "downbeat.lab"),
    barsPerLine: opts.barsPerLine ?? 4,
  })
  const title = opts.title ?? (score.title || metaTitle(readMeta(labDir)) || fallbackTitle)
  process.stdout.write(formatRepeatReport(report, title, annotations.structure) + "\n")
  return 0
}

/**
 * 只读：歌词反查碎音。
 * 谱面单看分不清「一个字拖长」和「同字唱两下」，歌词里标了延长的字就是独立证据：
 * 找出它落在 ≥2 个同音高、零间隔的音上；没标延长的同字连续音只作弱证据。
 */
function runLyricAudit(opts: CliOptions, input: string): number {
  const warnings: string[] = []
  let score: AbcScore | null
  let labDir: string
  let fallbackTitle: string

  if (input.endsWith(".jp") || input.endsWith(".jpfu")) {
    score = fromJp(readFileSync(input, "utf8"), warnings)
    const here = dirname(input)
    labDir = existsSync(join(here, "structure.lab")) ? here
      : existsSync(join(dirname(here), "structure.lab")) ? dirname(here) : here
    fallbackTitle = basename(staffBaseFromJp(input))
  } else {
    if (!existsSync(join(input, "beat.lab"))) {
      fail(`歌词审计要 .jp 脚本，或带 beat.lab 的转写目录：${input}`)
    }
    score = parseFromLab(input, warnings, "")
    if (score) fixMeterGlitches(score, input, score.warnings)
    labDir = input
    fallbackTitle = basename(input)
  }
  if (score === null) {
    process.stderr.write(`❌ 读不出谱面：${input}\n`)
    for (const w of warnings) process.stderr.write(`   ${w}\n`)
    return 2
  }
  for (const w of warnings) process.stderr.write(`   ⚠️  ${w}\n`)

  const picked = chooseVoice(score, opts.voice)
  const voice = picked.voice
  const downbeats = readTimes(labDir, "downbeat.lab")
  // 转写目录的小节自带秒数；.jp 脚本没有，只能按 downbeat 顺序对齐（@rest 折叠会错位，先提示）
  if (voice.bars.some((b) => typeof b.startSec !== "number")) {
    const err = attachDownbeats(voice, downbeats)
    if (err) {
      process.stderr.write(`❌ ${err}\n`)
      return 2
    }
    // downbeat 常比小节多一个（最后一个下拍收尾），多得多才说明 @rest 折叠错位了
    if (downbeats.length > voice.bars.length + 1) {
      process.stderr.write(`   ⚠️  谱面 ${voice.bars.length} 小节、downbeat ${downbeats.length} 个，时间按顺序对齐可能错位\n`)
    }
  }

  // 审计就是为了让歌词来纠谱，所以缺省自动找 .lrc（正式产物的默认仍是 none）
  const lyricsOpts = opts.lyrics === "none" ? { ...opts, lyrics: "auto" } : opts
  const lyricsPath = findLyricsPath(lyricsOpts, labDir)
  if (!lyricsPath) {
    process.stderr.write(`❌ 没找到 .lrc（用 --lyrics PATH 指定）：${labDir}\n`)
    return 2
  }
  const lines = parseMarkedLrc(decodeLrc(readFileSync(lyricsPath)))
  if (lines.length === 0) {
    process.stderr.write(`❌ 歌词文件里没有带时间的行：${lyricsPath}\n`)
    return 2
  }

  const annotations = readAnnotations(labDir)
  const report = auditLyrics(voice, lines, annotations.structure)
  if (report === null) {
    process.stderr.write(`❌ 这个声部的小节没有秒数锚点，配不了歌词：${picked.label}\n`)
    return 2
  }
  report.title = opts.title ?? (score.title || metaTitle(readMeta(labDir)) || fallbackTitle)
  process.stdout.write(formatLyricAudit(report) + "\n")
  return 0
}

/** `.jp` 脚本没有小节秒数：按 downbeat 顺序给每个小节补起止时间 */
function attachDownbeats(voice: AbcVoice, downbeats: number[]): string | null {
  if (downbeats.length < 2) return "downbeat.lab 里没有两个以上下拍，给不了小节秒数"
  const bars = voice.bars.length
  if (bars === 0) return "谱面没有小节"
  if (bars > downbeats.length) {
    return `谱面 ${bars} 小节多于 downbeat 的 ${downbeats.length} 个下拍，时间对不上`
  }
  const span = downbeats[1] - downbeats[0]
  for (let i = 0; i < bars; i += 1) {
    voice.bars[i].startSec = downbeats[i]
    voice.bars[i].endSec = downbeats[i + 1] ?? downbeats[i] + span
  }
  return null
}

function readMeta(dir: string): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(join(dir, "result.json"), "utf8")) as Record<string, unknown>
  } catch {
    return {}
  }
}

function main(): number {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.transpose && opts.key) {
    fail("--transpose 与 --key 不能同时用：--key 只改谱头调名，转调要按真实调性算")
  }
  const input = resolve(opts.input)
  if (!existsSync(input)) fail(`输入不存在：${input}`)

  // 只读分析：反复候选报告不改任何谱面，先于所有产物分支
  if (opts.repeatReport) return runRepeatReport(opts, input)
  if (opts.lyricAudit) return runLyricAudit(opts, input)

  // `.jp` 输入：五线谱跟着简谱脚本走（改了简谱不用重跑转写）
  if (input.endsWith(".jp") || input.endsWith(".jpfu")) {
    if (opts.transpose) fail("--transpose 只支持转写产物目录；.jp 输入请先在脚本里改调")
    return runFromJp(opts, input)
  }
  if (opts.shiftOctave !== null) {
    fail("--shift-octave 只用于 .jp 输入（改盘上的谱）；转写目录请用 --octave-shift")
  }

  // base 引擎已退役：Refined 不产 score.abc，唯一数据路径是 beat.lab + melody lab
  if (input.endsWith(".abc")) {
    fail("不再接受 score.abc 输入：base 引擎已退役，请传转写产物目录")
  }
  const sourceDir = input

  // 没有 beat.lab（只剩 melody lab 的旧目录）：数字谱兜底
  if (!existsSync(join(sourceDir, "beat.lab"))) {
    const vocalLab = join(sourceDir, "melody_vocal.lab")
    const fullLab = join(sourceDir, "melody_full.lab")
    const labPath = existsSync(vocalLab) && readTimes(sourceDir, "melody_vocal.lab").length > 0
      ? vocalLab
      : (existsSync(fullLab) ? fullLab : null)
    if (labPath === null) {
      fail(`没有 beat.lab，也没有可用的 melody lab：${sourceDir}`)
    }
    // 连拍网格都没有：只能出无时值的数字谱
    return runFromLab(opts, sourceDir, labPath)
  }

  const log = (msg: string) => { if (!opts.quiet) process.stdout.write(msg + "\n") }

  log(`📖 直接读标注生成（beat.lab + melody lab）`)
  // 段落边界回扩到弱起时要拿唱词行戳做第二道守卫（见 pullSectionsToPickup）。
  // `--lyrics none` 只管「往谱上配不配字」，找不找得到 .lrc 是另一件事，所以这里照样自动找一遍；
  // 找不到就是没有唱词证据，边界只按旋律判据回扩。
  const stampPath = findLyricsPath(opts.lyrics === "none" ? { ...opts, lyrics: "auto" } : opts, sourceDir)
  let lyricStamps: number[] | undefined
  if (stampPath) {
    try {
      lyricStamps = parseLrc(decodeLrc(readFileSync(stampPath, "utf8"))).map((l) => l.start)
    } catch { /* 读不动就当没有唱词 */ }
  }
  const built = parseFromLab(sourceDir, [], "", lyricStamps)
  if (built === null) {
    fail(`beat.lab 存在但解不出小节：${sourceDir}`)
  }
  const score = built
  // 中途变拍号先和拍网格对账：模型常在某一两小节抖出 1/8、3/8、6/4 这种假变化
  fixMeterGlitches(score, sourceDir, score.warnings)
  // 网格本来就不满一小节的地方不补尾休止（要在拍号校验之后跑，用的才是最终拍号）
  markShortBars(score, sourceDir, score.warnings)
  // 网格一致性自检：谱面小节数 vs downbeat、time/subbeat 单调性，
  // 专拦「凭空多出/丢掉小节」这类只有靠耳朵才能发现的问题
  const grid = checkGridConsistency(score, sourceDir)
  if (!opts.quiet) {
    const bad = grid.issues.filter((i) => i.severity !== "info")
    if (bad.length === 0) {
      log(`🔍 网格自检：${grid.scoreBars} 小节 / ${grid.downbeats ?? "?"} 下拍，时间列单调，未见异常`)
    }
  }
  for (const issue of grid.issues) {
    const tag = issue.severity === "error" ? "❌" : issue.severity === "warning" ? "⚠️ " : "ℹ️ "
    log(`${tag} 网格自检 [${issue.code}] ${issue.message}`)
  }
  const annotations = readAnnotations(sourceDir)
  let meta: Record<string, unknown> = {}
  const resultJson = join(sourceDir, "result.json")
  if (existsSync(resultJson)) {
    try { meta = JSON.parse(readFileSync(resultJson, "utf8")) } catch { meta = {} }
  }
  // 谱头三件事：title 取歌曲标题、artist 进 H.author、album 进副标题——result.json 不记，
  // 从源音频的 ID3 兜底补齐（result.json 已有的字段优先）
  const audioTags = readAudioTags(opts, sourceDir)
  if (Object.keys(audioTags).length > 0) meta = { ...audioTags, ...meta }
  const fallbackTitle = typeof meta.audio === "string"
    ? basename(meta.audio).replace(/\.[^.]+$/, "")
    : basename(sourceDir)

  if (annotations.chords.length > 0) {
    log(`   标注：chord.lab ${annotations.chords.length} 段${annotations.key ? ` · key.lab ${annotations.key.value}` : ""}`)
  }

  const ctx: Ctx = { opts, score, annotations, meta, sourceDir, fallbackTitle, log, grid }
  // 转调：在生成任何产物之前换掉 ctx.score——固定调 / 首调 / 五线谱
  // 都从这一份 AbcScore 派生，所以只转一次就全部跟着变
  if (opts.transpose) {
    const target = parseKey(opts.transpose.trim(), score.warnings)
    const delta = keyDelta(score.key, target)
    if (delta === 0) {
      process.stderr.write(`❌ 原调已是 ${keyLabelCn(score.key)}（${keyName(score.key)}），无需转调\n`)
      return 2
    }
    // 调式沿用原曲：目标调名只决定主音，大/小调不变（Bb 小调的曲子转 C 仍是 C 小调）
    const acc = target.tonicAcc === 1 ? "#" : target.tonicAcc === -1 ? "b" : ""
    const headerKey = parseKey(`${target.tonic}${acc}${score.key.minor ? "m" : ""}`, score.warnings)
    const result = transposeScore(score, delta, headerKey)
    ctx.score = result.score
    // chord.lab 的时间线不在 AbcScore 里，单独按同一音程搬（渲染时还会按新调重拼一次）
    ctx.annotations = {
      ...annotations,
      chords: annotations.chords.map((c) => ({
        ...c,
        symbol: transposeChordSymbol(c.symbol, delta, result.to),
      })),
    }
    ctx.keySuffix = `·${keyLabelCn(result.to)}`
    ctx.transposed = { from: result.from, to: result.to, semitones: result.delta }
    log(`🎹 转调：${keyLabelCn(result.from)}（${keyName(result.from)}）→ ${keyLabelCn(result.to)}（${keyName(result.to)}），${delta > 0 ? "+" : ""}${delta} 半音`)
  }
  const keySuffix = ctx.keySuffix ?? ""
  const modes: ("fixed" | "movable")[] = opts.notation === "both" ? ["fixed", "movable"] : [opts.notation]
  const baseOut = opts.outDir ? resolve(opts.outDir) : null
  const multiple = modes.length > 1

  // 只读盘时退回 ~/SheetSage2-输出/<曲名>：这里的名字用 lab 目录里认出来的曲名
  const base = baseOut ?? defaultOutBase(sourceDir, fallbackTitle)
  let worst = 0
  for (const mode of modes) {
    const outDir = join(base, NOTATION_DIR[mode] + keySuffix)
    worst = Math.max(worst, convertOne(ctx, mode, outDir, multiple))
  }
  if (multiple) {
    log("")
    log(`📁 两种记谱都放在：${base}`)
    for (const mode of modes) log(`   ${NOTATION_DIR[mode]}${keySuffix}/`)
  }
  // 五线谱与「固定调/首调」无关，每首只出一份
  if (opts.formats.includes("staff")) {
    log("")
    log(`🖐  五线谱 → ${join(base, "五线谱" + keySuffix)}`)
    renderStaff({ opts, score, annotations, meta, sourceDir, fallbackTitle, log, grid,
      octaveApplied: ctx.octaveApplied, lyricPlan: ctx.lyricPlan }, base, log)
  }
  return worst
}

process.exit(main())

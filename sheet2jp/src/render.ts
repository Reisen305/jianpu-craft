/**
 * 编译 jpFun 脚本并导出文件：.svg / .png / .pdf。
 * PNG 与 PDF 交给 render/rasterize.py（Playwright + Chromium），
 * 与 SheetSage2 自带的乐谱渲染共用同一套依赖。
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { execFileSync } from "node:child_process"
import { compileScore, renderLayoutPagesToSvg, ErrorDiagnostic } from "jpfun"
import { pluginFunctions } from "./plugin.ts"

/** <AI>/tools —— 本文件在 src/ 或打包后的 dist/ 里，向上两级都是它 */
const AI_TOOLS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
/** 安装根下 Refined venv 的 Python（新布局）；不存在时 resolvePython 会跳过继续找 PATH */
export const DEFAULT_PYTHON = join(
  AI_TOOLS_DIR, "..", "models", "audio", "sheetsage2-refined", "venv",
  process.platform === "win32" ? "Scripts" : "bin",
  process.platform === "win32" ? "python.exe" : "python",
)

export interface RenderOptions {
  outDir: string
  /** 文件名主干，默认 score */
  name?: string
  formats: string[]
  /** PNG 缩放倍数 */
  scale?: number
  /** 页面宽度（px），留空沿用 jpFun 默认 794 */
  pageWidth?: number
  /** 页面高度（px），0/留空＝自动：短谱不限高，长谱按 A4 竖版分页 */
  pageHeight?: number
  /** Python 解释器（需装有 playwright） */
  python?: string
}

export interface RenderResult {
  files: string[]
  diagnostics: { severity: string; code: string; message: string; line: number; column: number }[]
  pages: number
  /** PNG/PDF 光栅化失败时的原因（此时 .jp 与 .svg 仍然可用） */
  rasterError?: string
  /** jpFun 编译直接失败（连布局都没有）时的原因 */
  compileError?: string
}

/** 页面高度超过这个值就自动分页（约 A4 竖版的高度） */
const AUTO_PAGE_HEIGHT = 1123
const PAGINATE_THRESHOLD = 1500

export function compileJpFun(source: string, pageWidth?: number, pageHeight?: number) {
  const width = pageWidth ?? 794
  // 脚本没写 @page 时统一注入：左右收窄到 32px（默认 40px），同版面宽下音符更大；
  // 行首小节号默认开（jpFun 标第二行起每行行首），要关就在脚本里写 barNumbering=""
  const withPage = /^\s*@page\(/m.test(source)
    ? source
    : `@page(${width}, ${pageHeight ?? 0}, left=32px, right=32px, barNumbering="1"${multiVoicePageArgs(source)})\n${source}`
  return compileScore(withPage, { functions: pluginFunctions })
}

/**
 * 多声部（`V{}:` + 连续 `N(...)`，或显式 `@voices`）的行距要比声部间距明显，
 * 否则「上一行第二声部」到「下一行第一声部」看起来和同一行内两个声部差不多，读谱时分不清换行。
 *
 * jpFun 默认 `@page gap=1em`、`@voices gap=0.75em`，实测 HAMELN 双声部：
 * 声部间距 33.7px，系统间距只有 49.5px（很多行没有向下外扩，被 minGap 压到接近声部间距）。
 * 多声部时把行距提到 2.4em、下限 1.2em：实测系统间距 70.6~74.1px ≈ 声部的 2.1 倍；
 * 4 首双声部实测页数 4→5 / 4→4 / 2→3 / 3→3，代价可接受。单声部不受影响。
 */
function multiVoicePageArgs(source: string): string {
  return /^\s*V\{\}:|^\s*@vs(?:oices)?\(/m.test(source) ? ', gap=2.4em, minGap=1.2em' : ''
}

/** 从 SVG 上的 width/height 属性读出版面尺寸 */
function svgHeight(svg: string): number {
  const m = /<svg[^>]*\bheight="([\d.]+)"/.exec(svg)
  return m ? Number(m[1]) : 0
}

export function renderToFiles(source: string, options: RenderOptions): RenderResult {
  const name = options.name ?? "score"
  mkdirSync(options.outDir, { recursive: true })

  let compiled: ReturnType<typeof compileJpFun>
  let pages: string[]
  try {
    compiled = compileJpFun(source, options.pageWidth, options.pageHeight)
    pages = renderLayoutPagesToSvg(compiled.layout)
  } catch (error) {
    const err = error as { code?: string; message?: string; span?: { start: number } }
    const where = err.code ? `[${err.code}] ` : ""
    return {
      files: [],
      diagnostics: [],
      pages: 0,
      compileError: `${where}${err.message ?? String(error)}`.slice(0, 300),
    }
  }
  // 长曲在一页里会变成几米高的长图，超过阈值就按 A4 竖版分页重排
  if (!options.pageHeight && pages.length === 1 && svgHeight(pages[0]) > PAGINATE_THRESHOLD) {
    compiled = compileJpFun(source, options.pageWidth, AUTO_PAGE_HEIGHT)
    pages = renderLayoutPagesToSvg(compiled.layout)
  }

  const diagnostics = compiled.diagnostics.map((d) => {
    // toLineCol 返回 { startLine, startColumn, endLine, endColumn }
    const range = d.toLineCol(compiled.lineStarts) as unknown as {
      startLine: number; startColumn: number
    }
    return {
      severity: d instanceof ErrorDiagnostic ? "error" : "warning",
      code: d.code ?? "",
      message: d.message ?? "",
      line: range.startLine,
      column: range.startColumn,
    }
  })

  const files: string[] = []

  for (let i = 0; i < pages.length; i += 1) {
    const suffix = pages.length > 1 ? `-${i + 1}` : ""
    const file = join(options.outDir, `${name}${suffix}.svg`)
    writeFileSync(file, pages[i], "utf8")
    files.push(file)
  }

  const wantPng = options.formats.includes("png")
  const wantPdf = options.formats.includes("pdf")
  let rasterError: string | undefined
  if (wantPng || wantPdf) {
    try {
      const raster = rasterize(pages, options, name)
      files.push(...raster)
    } catch (error) {
      // 光栅化依赖外部的 Chromium，失败不应连累 .jp 与 .svg
      rasterError = error instanceof Error ? error.message : String(error)
    }
  }

  return { files, diagnostics, pages: pages.length, rasterError }
}

/** 从子进程输出里挑出真正有信息量的一行（playwright 会打一大段框线横幅和 traceback） */
function pickReason(stderr: string, fallback: string): string {
  const clean = stderr
    .split("\n")
    .map((line) => line.replace(/^[\s║╔╗╚╝═─┌┐└┘│]+/, "").replace(/[\s║╔╗╚╝═─┌┐└┘│]+$/, "").trim())
    .filter((line) => line && !/^(raise |File \"|Traceback|During handling|The above exception)/.test(line))

  // 1) playwright 缺浏览器的典型报错最有用
  const browsers = clean.find((line) => /Executable doesn't exist|playwright install|browser.*not found/i.test(line))
  if (browsers) return browsers.slice(0, 240)
  // 2) 其他显式异常行
  const explicit = clean.find((line) => /^[\w.]*(Error|Exception)\b.*:/.test(line))
  if (explicit) return explicit.slice(0, 240)
  // 3) 兜底：第一条非噪声行
  return (clean[0] ?? fallback).split("\n")[0].slice(0, 240)
}

/**
 * 选择渲染用 Python：显式参数 → 环境变量 → 安装根下的 Refined venv → PATH 里的
 * python3 / python / py（Windows）。挑第一个能 import playwright 的。
 * 导出给 renderStaff 共用：五线谱渲染器（tools/audio/render_staff.py）真正的依赖
 * 也是 playwright，以前两边各判各的，导致 `-f staff` 不带 --python 时静默只出 ABC。
 */
export function resolvePython(explicit?: string): string {
  const candidates = [
    explicit,
    process.env.SHEET2JP_PYTHON,
    DEFAULT_PYTHON,
    // 旧机器：转写与 playwright 在 conda 环境 sheetsage2 里
    join(homedir(), "miniconda3", "envs", "sheetsage2", "bin", "python"),
    join(homedir(), "anaconda3", "envs", "sheetsage2", "bin", "python"),
    "python3",
    "python",
    "py",
  ].filter((c): c is string => Boolean(c))

  let firstExisting: string | undefined
  for (const candidate of candidates) {
    const isPath = candidate.includes("/") || candidate.includes("\\")
    if (isPath && !existsSync(candidate)) continue
    firstExisting ??= candidate
    try {
      execFileSync(candidate, ["-c", "import playwright"], { stdio: "ignore", timeout: 20_000 })
      return candidate
    } catch {
      // 没有 playwright 就继续找下一个
    }
  }
  return firstExisting ?? "python"
}

function rasterize(pages: string[], options: RenderOptions, name: string): string[] {
  const python = resolvePython(options.python)
  const script = join(import.meta.dirname, "..", "render", "rasterize.py")
  const args = [script, "--outdir", options.outDir, "--name", name, "--scale", String(options.scale ?? 2)]
  if (options.formats.includes("png")) args.push("--png")
  if (options.formats.includes("pdf")) args.push("--pdf")

  try {
    const out = execFileSync(python, args, {
      input: JSON.stringify({ pages }),
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 32 * 1024 * 1024,
    })
    return out.split("\n").map((l) => l.trim()).filter((l) => l.length > 0)
  } catch (error) {
    const err = error as { stderr?: string | Buffer; message?: string }
    const stderr = err.stderr ? err.stderr.toString() : ""
    throw new Error(pickReason(stderr, err.message ?? String(error)))
  }
}

#!/usr/bin/env node
/**
 * 对照校验：把同一份 .jp 脚本分别喂给
 *   1. 项目依赖的 npm 版 jpfun（0.7.0）
 *   2. 仓库 HEAD 构建出来的引擎（../jpfun-core/dist）
 * 用来确认"本地能编译"是不是"在线编辑器也能编译"。
 *
 * 用法：
 *   node tools/verify.mjs <文件.jp | 目录>
 *   node tools/verify.mjs --upstream-only <...>
 */
import { readFileSync, readdirSync, existsSync } from "node:fs"
import { join, resolve, basename } from "node:path"
import { expandSugar } from "../src/jpfun-sugar.ts"

const HEAD_DIR = resolve(import.meta.dirname, "..", "..", "jpfun-core", "dist")
const args = process.argv.slice(2)
const upstreamOnly = args.includes("--upstream-only")
const inputs = args.filter((a) => !a.startsWith("--"))
if (inputs.length === 0) {
  console.error("用法: node tools/verify.mjs <文件.jp | 目录> [--upstream-only]")
  process.exit(2)
}

async function loadLocal() {
  const jpfun = await import("jpfun")
  return { label: `npm jpfun ${JSON.parse(readFileSync(new URL("../node_modules/jpfun/package.json", import.meta.url), "utf8")).version}`, api: jpfun }
}

async function loadUpstream() {
  const entry = join(HEAD_DIR, "index.js")
  if (!existsSync(entry)) {
    return { label: "HEAD 构建", api: null, note: `找不到 ${entry}（先构建 ../jpfun-core）` }
  }
  const jpfun = await import(entry)
  return { label: "jpFun HEAD（在线编辑器同源）", api: jpfun }
}

function collect(target) {
  const path = resolve(target)
  if (!existsSync(path)) throw new Error(`路径不存在：${path}`)
  if (path.endsWith(".jp") || path.endsWith(".jpfu")) return [path]
  return readdirSync(path)
    .filter((f) => f.endsWith(".jp") || f.endsWith(".jpfu"))
    .map((f) => join(path, f))
}

function compileWith(api, source) {
  // 内置函数表 = 在线编辑器可用的全部能力；脚本里的拓展函数短名先逐字翻回 @text 再喂进去。
  // 所以这里验的是「这份谱粘进在线编辑器能不能编」，而不是「我们自己的预览能不能编」。
  const portable = expandSugar(source)
  const compiled = api.compileScore(portable.source, { functions: api.defaultFunctions })
  const pages = api.renderLayoutPagesToSvg(compiled.layout)
  const codes = compiled.diagnostics.map((d) => d.code ?? "")
  return {
    ok: true,
    codes,
    translated: portable.expanded,
    leftovers: portable.nonPortable,
    pages: pages.length,
    height: pages[0] ? Number(/height="([\d.]+)"/.exec(pages[0])?.[1] ?? 0) : 0,
  }
}

const engines = []
engines.push(await loadUpstream())
if (!upstreamOnly) engines.push(await loadLocal())

let bad = 0
for (const file of inputs.flatMap(collect)) {
  const source = readFileSync(file, "utf8")
  console.log(`\n=== ${basename(file)} ===`)
  for (const engine of engines) {
    if (!engine.api) {
      console.log(`  ${engine.label}: 跳过（${engine.note}）`)
      continue
    }
    try {
      const r = compileWith(engine.api, source)
      const warn = r.codes.length > 0 ? ` ⚠️ ${r.codes.length} 条: ${r.codes.slice(0, 3).join(", ")}` : ""
      const sugar = r.translated > 0 ? `（${r.translated} 处短名已翻回内置函数）` : ""
      console.log(`  ${engine.label}: ✅ ${r.pages} 页，首先生成高度 ${r.height.toFixed(0)}px${sugar}${warn}`)
      for (const w of r.leftovers) console.log(`     ⚠️  在线编辑器不认 ${w}`)
      if (r.codes.some((c) => c.startsWith("E_"))) bad += 1
    } catch (error) {
      bad += 1
      const code = error?.code ?? error?.name ?? "? "
      console.log(`  ${engine.label}: ❌ ${code} — ${String(error?.message ?? error).slice(0, 100)}`)
    }
  }
}

console.log(bad === 0 ? "\n✅ 全部通过（在线编辑器同源引擎也能编译）" : `\n❌ 有 ${bad} 处失败`)
process.exit(bad === 0 ? 0 : 1)

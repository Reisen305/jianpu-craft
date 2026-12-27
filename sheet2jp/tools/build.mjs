#!/usr/bin/env node
/**
 * 构建打包：用 esbuild 的 JS API 代替 CLI 命令。
 *
 * 原因：node_modules/.bin/esbuild 是从 Windows 共享盘带过来的 symlink，
 * 在 Linux 上是不可执行的 NTFS 链接文件（Exec format error）；JS API
 * 能自动按平台找到正确的 @esbuild/<platform>-<arch>/bin/esbuild，双系统通用。
 *
 * 用法：node tools/build.mjs [目标名...]，不带参数则构建全部。
 *   目标名 = package.json scripts 里 build:<name> 的 name（bundle/webstaff/...）。
 */
import { build } from "esbuild"
import { resolve } from "node:path"

const ROOT = resolve(import.meta.dirname, "..")
const targets = {
  bundle:   { in: "src/cli.ts",         out: "dist/cli.mjs",      external: [] },
  octave:   { in: "src/octave.ts",      out: "dist/octave.mjs",  external: ["jpfun"] },
  webstaff: { in: "src/webstaff.ts",    out: "dist/webstaff.mjs", external: ["jpfun"] },
  weblyric: { in: "src/weblyric.ts",    out: "dist/weblyric.mjs", external: ["jpfun"] },
  webchord: { in: "src/webchord.ts",    out: "dist/webchord.mjs", external: ["jpfun"] },
  plugin:   { in: "src/plugin.ts",      out: "dist/plugin.mjs",   external: ["jpfun"] },
  sugar:    { in: "src/jpfun-sugar.ts", out: "dist/sugar.mjs",    external: ["jpfun"] },
}

const args = process.argv.slice(2)
const names = args.length ? args : Object.keys(targets)
for (const name of names) {
  const t = targets[name]
  if (!t) {
    console.error(`未知构建目标: ${name}（可选: ${Object.keys(targets).join(", ")}）`)
    process.exit(2)
  }
  const result = await build({
    entryPoints: [resolve(ROOT, t.in)],
    outfile: resolve(ROOT, t.out),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node18",
    external: t.external,
    logLevel: "silent",
  })
  if (result.errors.length) {
    console.error(`构建 ${name} 失败`)
    process.exit(1)
  }
  console.log(`✓ ${name} → ${t.out}`)
}

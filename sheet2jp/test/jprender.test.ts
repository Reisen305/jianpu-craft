/**
 * `.jp` 输入重排简谱位图：改了脚本不用重跑转写。
 * 运行：node --test test/jprender.test.ts
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const JP = `H.title: 小测
@meter(4, 4)
@key(C4)
1 2 3 4 | 5 6 7 1' |
`

const skipOldNode = (t: { skip: (msg: string) => void }): boolean => {
  const [major, minor] = process.versions.node.split(".").map(Number)
  if (major < 22 || (major === 22 && minor < 18)) {
    t.skip("直接跑 TypeScript 需要 Node ≥ 22.18")
    return true
  }
  return false
}

test("CLI：`.jp` 输入 `-f svg` 就地重排简谱，不排五线谱", (t) => {
  if (skipOldNode(t)) return
  const dir = mkdtempSync(join(tmpdir(), "sheet2jp-jprender-"))
  const jpPath = join(dir, "score.jp")
  writeFileSync(jpPath, JP)
  writeFileSync(join(dir, "score.svg"), "<svg>旧版面</svg>", "utf8")

  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
  execFileSync(process.execPath, [cli, jpPath, "-f", "svg"], { encoding: "utf8" })

  const svg = readFileSync(join(dir, "score.svg"), "utf8")
  assert.notEqual(svg, "<svg>旧版面</svg>", "score.svg 要按脚本重排")
  assert.match(svg, /<svg/, "重排结果是 svg")
  assert.deepEqual(readFileSync(jpPath, "utf8"), JP, "脚本本身不动")
  assert.ok(!existsSync(join(dir, "五线谱")), "只要位图时不排五线谱")
})

test("CLI：`.jp` 输入 `-f staff` 才排五线谱", (t) => {
  if (skipOldNode(t)) return
  const dir = mkdtempSync(join(tmpdir(), "sheet2jp-jpstaff-"))
  const jpPath = join(dir, "score.jp")
  writeFileSync(jpPath, JP)

  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
  execFileSync(process.execPath, [cli, jpPath, "-f", "staff,svg"], { encoding: "utf8" })

  const staffDir = join(dir, "五线谱")
  assert.ok(existsSync(staffDir), "staff 要用显式 `-f staff` 触发")
  assert.ok(existsSync(join(staffDir, "staff.svg")), "单页五线谱落成 staff.svg")
})

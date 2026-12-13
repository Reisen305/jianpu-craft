/**
 * 守卫：转写/排谱链路的「静默失效」类回归。
 *
 * 历史上发生过两次「参数收下了却没往下传」（2026-10-22 / 10-23：启动器丢 --all-voices、
 * run_chunked 丢 --render-audio）。那两条的宿主（sheet2.py 的 run_chunked、启动器的
 * 多分支转写）已随 **base 引擎退役（2026-10-24 精简）** 一并移除——本文件随之改写，
 * 现在守卫的是 Refined 单引擎链路里仍然存在的静默失效面：
 *   1. 启动器 run_refined 必须真的调 Refined 包 + refined_transcribe.py 转换层
 *      （转换层一丢，转写产物就缺 lab，下游全部哑火）；
 *   2. 已退役入口（--engine base、--render-only）必须给出明确提示，
 *      防止将来悄悄复活 base 路径。
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const HERE = dirname(fileURLToPath(import.meta.url))
// 仓库根（2026-11-11 起在 <AI>/tools/jianpu-craft/，启动器就在仓库根上）
const REPO = join(HERE, "..", "..")
const LAUNCHER = join(REPO, "start-sheetsage2.sh")

test("启动器 run_refined：必须调 Refined 包并落到 refined_transcribe.py 转换层", () => {
  assert.ok(existsSync(LAUNCHER), `找不到 ${LAUNCHER}`)
  const src = readFileSync(LAUNCHER, "utf8")
  assert.ok(src.includes("run_refined"), "启动器缺少 run_refined()")
  const at = src.indexOf("run_refined()")
  assert.ok(at >= 0)
  // 函数体扫到下一个顶格的 }：以前按固定长度开窗，加两行注释就会误报（段落头 --model 那次就是）
  const end = src.indexOf("\n}", at)
  const block = src.slice(at, end > at ? end : at + 4000)
  assert.ok(block.includes("sheetsage2_refined"), "run_refined 里没有调用 Refined 包")
  assert.ok(block.includes("refined_transcribe.py"), "run_refined 没有转到 lab 产物的转换层——没有它转写产物就缺 lab")
})

test("已退役入口必须给出明确提示（防 base 路径悄悄复活）", () => {
  const src = readFileSync(LAUNCHER, "utf8")
  assert.ok(/--engine[^\n]*已停用[^\n]*base 引擎已退役/.test(src),
    "--engine 应提示 base 引擎已退役")
  assert.ok(/--render-only[^\n]*已停用/.test(src),
    "--render-only（base 产物补渲染）应提示已停用")
  // 退役后不允许再出现「退回 base」的分支
  assert.ok(!/run_python.*退回|退回 base.*run_python|改用 base 引擎/.test(src),
    "不应再有退回 base 引擎的分支")
})

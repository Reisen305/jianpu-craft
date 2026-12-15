/**
 * 启动器（tools/start-sheetsage2.sh）的回归守卫。
 *
 * 为什么单独测一个 shell 脚本：2026-10-22 的反馈是「多声部从来没生效过」，
 * 根因不在生成器（生成器早就正确，单测也覆盖了），而在启动器里另起了一条
 * 「没有 score.abc → 只出数字谱」的分支：
 *
 *   "$node_bin" "$entry" "$outdir" -o "$outdir" -f je --je-from-lab \
 *     --notation ... --octave-shift ...
 *
 * 这条分支自己拼参数，把 `--all-voices`（以及 --python、--no-chords、去重、音频核对）
 * **整条丢掉了**，还提前 return。而分段转写（启动器默认）恰恰经常没有 score.abc，
 * 于是「答了『两个声部都出』却永远只出单声部」，而且连 PNG/PDF 都没有。
 *
 * 现在没有 ABC 也走同一条完整流程，只多打一句说明。钉住两个不变量：
 *   1. 代码里不能再出现「自己拼参数、只跑 -f je 并早退」的降级分支；
 *   2. make_jianpu 里**每一次** CLI 调用都必须带 jargs（参数只有一个来源）。
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const LAUNCHER = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "start-sheetsage2.sh")

/** make_jianpu 的函数体；默认去掉注释行，只留真正会执行的代码 */
function makeJianpuBody(stripComments = true): string {
  const s = readFileSync(LAUNCHER, "utf8")
  const start = s.indexOf("make_jianpu() {")
  assert.ok(start >= 0, "找不到 make_jianpu()")
  const end = s.indexOf("\n}\n", start)
  assert.ok(end > start, "make_jianpu() 没有正常结束")
  const body = s.slice(start, end + 3)
  if (!stripComments) return body
  return body.split("\n").filter((line) => !/^\s*#/.test(line)).join("\n")
}

test("启动器：make_jianpu 不再有任何「只出数字谱」的降级分支（base 已退役）", () => {
  const body = makeJianpuBody()
  assert.ok(
    !/["'\s]-f\s+je\b/.test(body),
    "又出现了 `-f je` 调用——那是把 --all-voices/--python 一起丢掉的旧降级分支",
  )
  // 单一数据路径：入口守卫只认 beat.lab / melody lab / events.tsv，不再有 score.abc 分支
  assert.ok(
    body.includes("beat.lab") && !body.includes("score.abc"),
    "make_jianpu 应只认 beat.lab/melody lab（score.abc 路径已随 base 退役删除）",
  )
})

test("启动器：make_jianpu 里每次 CLI 调用都带 jargs（参数只有一个来源）", () => {
  const body = makeJianpuBody()
  assert.ok(body.includes("jargs+=(--all-voices)"), "--all-voices 没有加进 jargs")

  // 所有「调 CLI」的行：$node_bin 后面跟 $entry 或 $PLUGIN_DIR/src/cli.ts
  const calls = body
    .split("\n")
    .filter((line) => /\$node_bin"?\s+"\$(entry|PLUGIN_DIR\/src\/cli\.ts)"/.test(line))
  assert.ok(calls.length >= 2, `应有主流程 + 出图失败重试两处调用，实际找到 ${calls.length} 处`)
  for (const line of calls) {
    assert.ok(
      line.includes("jargs"),
      `这行调用没带 jargs，参数会和别处不一致：${line.trim()}`,
    )
  }
})

test("启动器：语法可解析", () => {
  execFileSync("bash", ["-n", LAUNCHER], { stdio: "pipe" })
})

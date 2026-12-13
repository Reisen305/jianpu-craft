#!/usr/bin/env node
/**
 * 用「能直接跑 .ts」的 Node 执行子命令。
 *
 * 背景：本项目 src/*.ts 与 test/*.test.ts 直接被 Node 当 TS 跑（node --test
 * test/*.test.ts、node src/cli.ts）。Node 需 ≥22.18 **且编译时带 TS 支持**：
 * Ubuntu 22.04 的 /usr/bin/node（如 22.22.1）虽报版本号合规，却会抛
 * ERR_NO_TYPESCRIPT；nvm 装的 22.23.2 可跑。启动时按下面顺序挑第一个能跑 .ts 的：
 *   1. JIANPU_NODE 环境变量（显式指定）
 *   2. PATH 上的 node
 *   3. ~/.nvm/versions/node/vX/bin/node（版本倒序）
 *   4. /usr/local/bin/node、/usr/bin/node
 *
 * 用法：node tools/run-node.mjs <node参数...>，例如
 *   node tools/run-node.mjs --test "test/*.test.ts"
 *   node tools/run-node.mjs src/cli.ts <目录> -f je
 */
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, writeFileSync, unlinkSync, readdirSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"

const probe = join(tmpdir(), `sheet2jp-ts-probe-${process.pid}.ts`)
writeFileSync(probe, "const x: number = 1\nif (x !== 1) process.exit(1)\n")

function canRunTs(bin) {
  if (!bin || !existsSync(bin)) return false
  try {
    execFileSync(bin, [probe], { stdio: "ignore", timeout: 5000 })
    return true
  } catch {
    return false
  }
}

function candidates() {
  const out = []
  if (process.env.JIANPU_NODE) out.push(process.env.JIANPU_NODE)
  out.push("node")
  const nvm = join(homedir(), ".nvm", "versions", "node")
  if (existsSync(nvm)) {
    for (const v of readdirSync(nvm).filter((n) => /^v\d+\./.test(n)).sort().reverse()) {
      out.push(join(nvm, v, "bin", "node"))
    }
  }
  out.push("/usr/local/bin/node", "/usr/bin/node")
  return [...new Set(out)]
}

let chosen = null
for (const bin of candidates()) {
  if (canRunTs(bin)) { chosen = bin; break }
}
try { unlinkSync(probe) } catch { /* ignore */ }

if (!chosen) {
  console.error("找不到能直接运行 .ts 的 Node（需 ≥22.18 且编译带 TS 支持；旧系统 node 会报 ERR_NO_TYPESCRIPT）。")
  console.error("可用 JIANPU_NODE=/path/to/node 显式指定，例如 JIANPU_NODE=~/.nvm/versions/node/v22.23.2/bin/node npm test")
  process.exit(1)
}

const args = process.argv.slice(2)
if (args.length === 0) {
  console.error("用法: node tools/run-node.mjs <node参数...>")
  process.exit(2)
}
try {
  execFileSync(chosen, args, { stdio: "inherit" })
} catch (e) {
  process.exit(e.status ?? 1)
}

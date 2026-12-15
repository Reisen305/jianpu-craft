/**
 * 把「网格一致性自检」跑在所有已转写的目录上，用于回归/巡检。
 * 用法：node tools/gridcheck_all.ts [输出根目录]
 */
import { existsSync, readdirSync } from "node:fs"
import { join } from "node:path"

import { fixMeterGlitches, parseFromLab } from "../src/fromlab.ts"
import { checkGridConsistency } from "../src/gridcheck.ts"

const ROOT = process.argv[2]
  ?? process.env.SHEETSAGE2_OUT_ROOT
  ?? (process.env.SHEET2JP_AI_ROOT ? join(process.env.SHEET2JP_AI_ROOT, "outputs", "audio", "sheetsage2") : "")
if (!ROOT) {
  console.error("用法：node gridcheck_all.ts <输出根目录>（或设置 SHEETSAGE2_OUT_ROOT / SHEET2JP_AI_ROOT）")
  process.exit(2)
}
let warned = 0
for (const name of readdirSync(ROOT).sort()) {
  const dir = join(ROOT, name)
  if (!existsSync(join(dir, "beat.lab"))) {
    console.log(`\n### ${name}  （无 beat.lab，跳过）`)
    continue
  }
  const score = parseFromLab(dir, [], "t")
  if (!score) {
    console.log(`\n### ${name}  parseFromLab 返回 null`)
    continue
  }
  fixMeterGlitches(score, dir, score.warnings)
  const g = checkGridConsistency(score, dir)
  console.log(`\n### ${name}`)
  console.log(`  谱面 ${g.scoreBars} 小节 / 下拍 ${g.downbeats} / 拍点 ${g.beats} / 事件 ${g.events} / 空小节 ${g.emptyBars}  ok=${g.ok}`)
  for (const i of g.issues) {
    if (i.severity !== "info") warned += 1
    console.log(`  [${i.severity}] ${i.code}: ${i.message}`)
  }
}
console.log(`\n非 info 级问题合计 ${warned} 条`)

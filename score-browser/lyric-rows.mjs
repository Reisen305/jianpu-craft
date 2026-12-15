/**
 * 词行面板的清单：把这首歌的 .lrc 解析成「一行一句」，只读，不碰谱面也不碰产物。
 *
 * 用法：node lyric-rows.mjs <lrc 路径> [kana.lab 路径] [--audio <音频裁判逐行明细.json>]
 *   出：{ "rows": [ { key, t, text, slots, weights, stretch, ruby, audio } ] }
 *   `audio` 是这一行的音频实测（戳 vs 录音的差值、开口时刻、过没过门），没跑过裁判或这行没被
 *   认领上就是 null——面板那一格留空，不拿别的句子的数顶。
 *
 * 为什么不复用 /api/compile 的 `report.rows`：那份要先把词配上谱才出得来——
 * 谱已经固化（脚本里有 L:）或编译不过的时候它就没有了，而这两种情况恰恰最需要面板。
 * 键与注入器同一套算法（`lyricLineKey`），所以这里列出的行和实际生效的状态对得上。
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

const argv = process.argv.slice(2)
const flags = {}
const rest = []
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i].startsWith("--")) {
    flags[argv[i].slice(2)] = argv[i + 1] ?? ""
    i += 1
  } else rest.push(argv[i])
}
const [lrcPath, kanaArg] = rest
const kanaPath = flags.kana || kanaArg
const audioPath = flags.audio
if (!lrcPath) {
  console.log(JSON.stringify({ error: "用法：node lyric-rows.mjs <lrc 路径> [kana.lab 路径] [--audio <明细.json>]" }))
  process.exit(2)
}
const mod = await import(pathToFileURL(
  process.env.XQ_WEBLYRIC_BUNDLE ?? join(import.meta.dirname, "..", "sheet2jp", "dist", "weblyric.mjs"),
).href)

try {
  const lines = mod.parseLrc(
    mod.decodeLrc(readFileSync(lrcPath)),
    kanaPath ? mod.parseKanaLab(readFileSync(kanaPath, "utf8")) : undefined,
  )
  // 明细读不动就当没跑过：面板照样能改词行状态，差值那一列空着
  let detail = null
  if (audioPath) {
    try {
      detail = JSON.parse(readFileSync(audioPath, "utf8"))
    } catch {
      detail = null
    }
  }
  const deltas = mod.attachAudioDeltas(lines, Array.isArray(detail) ? detail : null)
  console.log(JSON.stringify({
    rows: lines.map((l, i) => ({
      key: mod.lyricLineKey(l),
      t: Math.round(l.start * 100) / 100,
      text: l.text,
      slots: l.slots,
      // 副表跟着一起出：「固定」存的是这一行的分词字槽与摊法副表，不是谱上的最终落槽。
      // 日文行的假名在 slots 里、原汉字在 ruby 里，只存槽就等于把注音弄丢了。
      weights: l.weights ?? null,
      stretch: l.stretch ?? null,
      ruby: l.ruby ? l.ruby.map((r) => r ?? null) : null,
      audio: deltas[i] ?? null,
    })),
  }))
} catch (e) {
  console.log(JSON.stringify({ error: `${e?.message ?? e}`.slice(0, 300) }))
  process.exit(1)
}

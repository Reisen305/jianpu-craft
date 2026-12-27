// 文本选区八度：stdin 读 {source, start, end, shift} → stdout 返回改写后的脚本与映射选区。
// 由 server.py 的 /api/octave-range 以子进程调用（cwd 必须是 sheet2jp，才能 resolve jpfun）。
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

let body;
try {
  body = JSON.parse(readFileSync(0, "utf8"));
  const octave = await import(pathToFileURL(path.join(process.cwd(), "dist", "octave.mjs")).href);
  const result = octave.shiftOctaveInSource(
    String(body.source ?? ""),
    Number(body.shift),
    { start: Number(body.start), end: Number(body.end) },
  );
  process.stdout.write(JSON.stringify(result));
} catch (e) {
  process.stdout.write(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
}
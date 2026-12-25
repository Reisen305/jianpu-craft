// jpFun 编译服务：stdin 读 .jp 脚本 → stdout 输出 SVG 页 + 播放事件（JSON）
// 由 server.py 的 /api/compile 以子进程调用（cwd 必须在 sheet2jp，才能 resolve jpfun）
import { createRequire } from "node:module";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// jpfun 装在 <AI>/tools/sheet2jp/node_modules——从 cwd 解析，脚本自身位置无关。
// 其 exports 映射只有 import 条件，不能 createRequire，直接 import ESM 入口文件
const jpfun = await import(
  pathToFileURL(path.join(process.cwd(), "node_modules", "jpfun", "dist", "index.js")).href);
const { compileScore, renderLayoutPagesToSvg, compilePlayback, performanceTimeToSeconds, ErrorDiagnostic } = jpfun;

// 五线谱：.jp → AbcScore → ABC（与 CLI 的 .jp 输入同一条链），打包在 dist/webstaff.mjs。
// `--staff` 模式只算这一份，编辑器切标签页时不必重渲染整页简谱。
const webstaff = await import(
  pathToFileURL(path.join(process.cwd(), "dist", "webstaff.mjs")).href);
const staffOnly = process.argv.includes("--staff");
// 编辑器预览的「分页」开关：--no-pagination 输出连续长页，--paginate 输出 A4 分页；
// 两者都会覆盖已有 @page 的高度（只改本次编译副本），不传时保持原行为。
const noPagination = process.argv.includes("--no-pagination");
const paginateRequested = process.argv.includes("--paginate");
const pageHeightOverride = noPagination ? 0 : paginateRequested ? 1123 : null;

// 网页端配词：dist/weblyric.mjs（npm run build:weblyric）。
// 没有这个 bundle 时网页照常渲染，只是不配词——所以这里容错，不像 webstaff 那样硬依赖。
let weblyric = null;
try {
  weblyric = await import(pathToFileURL(path.join(process.cwd(), "dist", "weblyric.mjs")).href);
} catch {
  weblyric = null;
}

// 标注短名（@chord/@sec/@mod/@ruby）由 sheet2jp 的插件注册，缺了它们短名脚本编译不过。
// dist/plugin.mjs / dist/sugar.mjs 用 npm run build:plugin / build:sugar 打；
// 没有时退回内置函数表，只用内置函数的老谱面照样能排。
let pluginFunctions = jpfun.defaultFunctions;
try {
  pluginFunctions = (await import(pathToFileURL(path.join(process.cwd(), "dist", "plugin.mjs")).href)).pluginFunctions;
} catch {
  pluginFunctions = jpfun.defaultFunctions;
}
let sugar = null;
try {
  sugar = await import(pathToFileURL(path.join(process.cwd(), "dist", "sugar.mjs")).href);
} catch {
  sugar = null;
}

// 网页端和弦注入：dist/webchord.mjs（npm run build:webchord）。
// 缺 bundle 时网页照常渲染，只是「🎹 和弦」开关用不了——和 weblyric 一样容错。
let webchord = null;
try {
  webchord = await import(pathToFileURL(path.join(process.cwd(), "dist", "webchord.mjs")).href);
} catch {
  webchord = null;
}

const argOf = (flag) => {
  const i = process.argv.indexOf(flag);
  return i > 0 && i + 1 < process.argv.length ? process.argv[i + 1] : null;
};

// 预览端「分页」开关要能统一控制已有 @page 的脚本：只改写编译副本里的高度参数，不改脚本本身。
const rewritePageHeight = (line, height) => {
  const m = line.match(/^([ \t]*@page\()([^\n)]*)(\)[ \t]*)$/);
  if (!m) return line;
  const [, prefix, args, suffix] = m;
  const tokens = args.split(",").map((s) => s.trim()).filter(Boolean);
  const out = [];
  let posCount = 0;
  let firstPos = -1;
  let hasNamedHeight = false;
  for (const token of tokens) {
    const named = token.match(/^([A-Za-z]\w*)\s*=/);
    if (named) {
      if (named[1].toLowerCase() === "height") {
        out.push(`height=${height}px`);
        hasNamedHeight = true;
      } else {
        out.push(token);
      }
      continue;
    }
    posCount += 1;
    if (posCount === 1) {
      firstPos = out.length;
      out.push(token);
    } else if (posCount === 2) {
      out.push(String(height));
    } else {
      out.push(token);
    }
  }
  if (!hasNamedHeight) {
    if (posCount === 1) out.splice(firstPos + 1, 0, String(height));
    else if (posCount === 0) out.push(`height=${height}px`);
  }
  return `${prefix}${out.join(", ")}${suffix}`;
};

// 五线谱 map 的 sp 折回编辑器原文坐标（见 staffOnly 处的说明）。
// 编造 ABC 时用的是「改写过」的副本：钩上/摘掉和弦、手动八度偏移都会移动字符位置，
// 而正文播放事件的 sp 已经过同一张改写表折回原文——两边不折在一起，网页按 sp 配对就配不上。
const foldStaff = (staff, backToEditor, insertions = []) => {
  if (!staff || !backToEditor) return staff;
  const fold = (sp, withLyric) => {
    let a = sp[0];
    let b = sp[1];
    if (withLyric && insertions.length > 0 && weblyric) {
      a = weblyric.fromAugmented(a, insertions);
      b = weblyric.fromAugmented(b, insertions);
    }
    return [backToEditor(a), backToEditor(b)];
  };
  let out = staff;
  if (staff.map?.length) {
    out = { ...out, map: staff.map.map((m) => ({ ...m, sp: fold(m.sp, false) })) };
  }
  if (staff.boxes?.length) {
    out = { ...out, boxes: staff.boxes.map((b) => ({ ...b, sp: fold(b.sp, true) })) };
  }
  return out;
};

// --octave N：网页端「手动八度偏移」，只作用于这次编译的副本
const octaveArg = argOf("--octave");
const octaveShift = octaveArg && /^-?\d+$/.test(octaveArg) ? Number(octaveArg) : 0;
const octaveShiftOf = (text) =>
  octaveShift !== 0 && weblyric
    ? weblyric.applyOctaveShift(text, octaveShift)
    : { source: text, edits: [], skipped: 0 };

// 网页端配词：`--lrc PATH [--downbeat PATH] [--structure PATH] [--kana PATH] [--lyric-voice 声部名]`。
// 只在脚本副本上追加 `L:`，textarea 里保持原样；注入是纯追加，靠插入表把编译结果的 sourceSpan 反查回原文。
// 五线谱那条链也用它：五线谱编译的是没注入的脚本，唱词从返回的 `words` 表按音位置贴过去。
// `--lyric-lines PATH`＝词行状态表（跳过哪些行、哪些行用人工摊好的槽）；
// `--lyric-replace`＝先剥掉脚本里已有的 `L:` 再配（「📌 固化」重做时用，插入表这时对的是剥掉的文本，
// 只有落盘那条链用它，预览不传）。
// `--solfa`＝补唱名（十二音唱名填进没人唱的空槽，规则见 lyrics.ts 的 `fillSolfa`）：
// 可以和 `--lrc` 同时给（词优先，只补剩下空槽），也可以单独给（没有 `.lrc` 也能出 `L:`）。
const runLyric = (script) => {
  const lrcPath = argOf("--lrc");
  const solfa = process.argv.includes("--solfa");
  if (!lrcPath && !solfa) return null;
  if (!weblyric) return { ok: false, reason: "没找到 dist/weblyric.mjs，在 sheet2jp 里跑 npm run build:weblyric" };
  const downPath = argOf("--downbeat");
  const kanaPath = argOf("--kana");
  const structPath = argOf("--structure");
  const modesPath = argOf("--lyric-lines");
  // 完整单旋律组：器乐段的音只占空槽、不领字（区间来自 melody_vocal.lab）
  const vlabPath = argOf("--vocal-lab");
  let vocalSpans = null;
  if (vlabPath) {
    try {
      vocalSpans = readFileSync(vlabPath, "utf8").split(/\r?\n/)
        .map((l) => l.trim().split(/\s+/))
        .filter((p) => p.length >= 2)
        .map((p) => [Number(p[0]), Number(p[1])])
        .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s);
    } catch { vocalSpans = null; }
  }
  return weblyric.attachLyrics({
    source: script,
    lrc: lrcPath ? weblyric.decodeLrc(readFileSync(lrcPath)) : null,
    kana: kanaPath ? readFileSync(kanaPath, "utf8") : null,
    downbeat: downPath ? weblyric.parseDownbeatLab(readFileSync(downPath, "utf8")) : null,
    sections: structPath ? weblyric.parseStructureLab(readFileSync(structPath, "utf8")) : null,
    voice: argOf("--lyric-voice"),
    lineModes: modesPath ? weblyric.parseLyricModes(readFileSync(modesPath, "utf8")) : null,
    replace: process.argv.includes("--lyric-replace"),
    solfa,
    vocalSpans,
  });
};

// 网页端「🎹 和弦」：`--chords MODE`（off＝只剥不挂 / lab＝剥掉再按 chord.lab 现挂 / 不给＝disk，盘上原样）
// 配 `--chord-lab PATH`（lab 模式必给）、`--key-lab PATH`、`--downbeat PATH`、`--chord-voice 声部名`。
// 和配词一样只改编译副本，textarea 与盘上的 score.jp 一个字都不动。
// 必须在 runLyric **之前**跑：注入和弦改的是正文（不像 `L:` 只往行尾追加），
// 先配词再挂和弦会让配词的插入表、lineMarks 对不上坐标，点谱面定位就选错字。
// `--key-lab`／`--downbeat` 读不到就静默降级（等音拼写退回从脚本转调标记倒推、小节网格退回谱面速度），
// 唯独 `--chord-lab` 缺文件要给 reason——那时用户明确要的是 lab 和弦，不能假装渲染出来了。
// `--align-lrc PATH`：配词没开（没有 `--lrc`）时也把词行戳给和弦的小节网格，
// 让它和配词用同一份参照判「lab 头多一行 vs 收口」（见 webbars.ts）；有 `--lrc` 时优先用它。
const runChords = (script) => {
  const mode = argOf("--chords");
  if (mode !== "off" && mode !== "lab") return null;
  if (!webchord) return { ok: false, reason: "没找到 dist/webchord.mjs，在 sheet2jp 里跑 npm run build:webchord" };
  const text = (p) => (p && existsSync(p) ? readFileSync(p, "utf8") : null);
  const labPath = argOf("--chord-lab");
  const rawLab = mode === "lab" ? text(labPath) : null;
  // 上游和弦头用整字 `N` 标「这一段时间没有和弦」，它不是和弦名。丢掉 N 行再解析，
  // 免得谱面上挂出一排 `N`；丢完一行不剩就当「没有 chord.lab」，交给前端问要不要补跑。
  const usableLab = (t) => (t ?? "").split(/\r?\n/).filter((line) => {
    const cols = line.trim().split(/\t+|\s{2,}/);
    return cols.length >= 3 && cols[2].trim() && cols[2].trim().toUpperCase() !== "N";
  }).join("\n");
  const labText = mode === "lab" ? usableLab(rawLab) : null;
  if (mode === "lab" && !labText) {
    return { ok: false, reason: rawLab === null
      ? (labPath ? `读不到 chord.lab：${labPath}` : "没有 chord.lab，按 lab 模式和弦挂不上")
      : `chord.lab 里没有有效和弦（空文件或全是 N／无和弦标记）：${labPath}` };
  }
  const downPath = argOf("--downbeat");
  const keyPath = argOf("--key-lab");
  const alignPath = argOf("--lrc") ?? argOf("--align-lrc");
  const alignBytes = alignPath && weblyric && existsSync(alignPath) ? readFileSync(alignPath) : null;
  const modesPath = argOf("--lyric-lines");
  // 与 runLyric 同一份口径：词行状态表盖过（跳过/人工摊槽）之后的戳才是配词真正用的参照
  const lyricStamps = alignBytes
    ? weblyric.applyLineModes(
        weblyric.parseLrc(weblyric.decodeLrc(alignBytes)),
        modesPath ? weblyric.parseLyricModes(readFileSync(modesPath, "utf8")) : null,
      ).map((l) => l.start)
    : null;
  return webchord.attachChords({
    source: script,
    chords: labText ? webchord.parseChordLab(labText) : null,
    downbeat: downPath && weblyric ? weblyric.parseDownbeatLab(text(downPath) ?? "") : null,
    keySegs: keyPath ? webchord.parseKeySegLab(text(keyPath) ?? "") : null,
    lyricStamps,
    mode,
    voice: argOf("--chord-voice"),
  });
};

// 五线谱预览的调号底稿：固定调脚本的 `1=` 恒为 C，真调写在 `H.left: 原调` 与中途 key.lab 里。
// 和和弦注入同一套解析，但调号与「🎹 和弦」开不开无关，所以不受 --chords 模式限制。
// 读不到就交 null：fromJp 退回只认 H.left 的起始调号（转调段补不上）。
const runKeys = () => {
  const text = (p) => (p && existsSync(p) ? readFileSync(p, "utf8") : null);
  const keyPath = argOf("--key-lab"), downPath = argOf("--downbeat");
  if ((!keyPath && !downPath) || !webchord || !weblyric) return null;
  return {
    keySegs: keyPath ? webchord.parseKeySegLab(text(keyPath) ?? "") : null,
    downbeat: downPath ? weblyric.parseDownbeatLab(text(downPath) ?? "") : null,
  };
};

let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => (raw += d));
process.stdin.on("end", () => {
  const fail = (msg) => console.log(JSON.stringify({ error: String(msg).slice(0, 500) }));
  try {
    // --portable：只把标注短名逐字翻译回内置函数写法（jpFun 在线编辑器不认 @chord/@sec/…），
    // 不注入歌词、不编译、不落盘。两种写法渲染逐字节相同，翻出来的这份拿来搬运。
    if (process.argv.includes("--portable")) {
      if (!sugar) {
        console.log(JSON.stringify({ error: "没找到 dist/sugar.mjs，在 sheet2jp 里跑 npm run build:sugar" }));
        return;
      }
      const out = sugar.expandSugar(raw);
      console.log(JSON.stringify({
        ok: true, source: out.source, expanded: out.expanded, nonPortable: out.nonPortable,
      }));
      return;
    }
    // --strip-lyrics：把 `L:` 歌词行与注音的 `@down({音}, @ruby("漢"))` 包裹一起剥掉，
    // 只回文本、不落盘（「✂ 解除」用）。注音包在音符外面，光删 `L:` 会留下一排汉字小字。
    if (process.argv.includes("--strip-lyrics")) {
      if (!weblyric) {
        console.log(JSON.stringify({ error: "没找到 dist/weblyric.mjs，在 sheet2jp 里跑 npm run build:weblyric" }));
        return;
      }
      const noLyrics = weblyric.stripLyricLines(raw);
      const out = weblyric.stripRubyMarks(noLyrics);
      // 剥完必须不比剥前更坏：这份要写回曲库，剪断脚本就再也渲染不出来了。
      // 原本就编译不过的谱照样放行（解除注音可能正是用户想做的第一步），只拦「剥出新错」。
      const hardErrors = (text) => {
        try {
          return compileScore(text, { functions: pluginFunctions }).diagnostics
            .filter((d) => d instanceof ErrorDiagnostic).length;
        } catch { return Number.MAX_SAFE_INTEGER; }
      };
      const before = hardErrors(raw), after = hardErrors(out.source);
      if (after > before) {
        console.log(JSON.stringify({ error: `剥掉歌词与注音后谱面编译不过（错误 ${before} → ${after}），没有写回` }));
        return;
      }
      console.log(JSON.stringify({
        ok: true, source: out.source, rubyRemoved: out.removed,
        lyricLines: raw.split("\n").filter((l) => /^\s*L[(\s:]/.test(l)).length
          - out.source.split("\n").filter((l) => /^\s*L[(\s:]/.test(l)).length,
      }));
      return;
    }
    if (staffOnly) {
      const o = octaveShiftOf(raw);
      const chord = runChords(o.source);
      const scripted = chord && chord.ok ? chord.source : o.source;
      // 「🎹 和弦」的 off / lab 都会改写正文（删掉或换掉已有 @chord），改写后的文本坐标 ≠
      // 编辑器里的原文坐标。播放事件那边的 sp 已经折回原文，五线谱的 map 也得折，
      // 否则两边对不上，网页上按 sp 配出来的跟随高亮只剩零散几个音（见 foldStaff）。
      const edits = chord && chord.ok ? chord.edits : [];
      const backToEditor = (at) => {
        const c = webchord && edits.length > 0 ? webchord.fromChorded(at, edits) : at;
        return weblyric && o.edits.length > 0 ? weblyric.fromEdited(c, o.edits) : c;
      };
      const lyric = runLyric(scripted);
      const staff = webstaff.staffFromJp(scripted, "", lyric && lyric.ok ? lyric.words : [], runKeys(), {
        renderSource: lyric && lyric.ok ? lyric.source : scripted,
        renderInsertions: lyric && lyric.ok ? lyric.insertions : [],
      });
      console.log(JSON.stringify({
        staff: foldStaff(staff, backToEditor, lyric && lyric.ok ? lyric.insertions : []),
      }));
      return;
    }
    // 网页端手动八度偏移：只改编译副本（textarea 一个字不动），与 CLI --octave-shift 同效果。
    // 五线谱用偏移后、配好和弦、未配词的脚本；简谱在它们上面再注入 L:
    const oct = octaveShiftOf(raw);
    const chord = runChords(oct.source);
    const chorded = chord && chord.ok ? chord.source : oct.source;
    const chordEdits = chord && chord.ok ? chord.edits : [];
    const staffScript = chorded;
    raw = staffScript;
    const lyric = runLyric(raw);
    if (lyric && lyric.ok) raw = lyric.source;

    // --emit-jp PATH：只把配好词的脚本副本写到 PATH，不做编译、不输出 JSON 谱面。
    // 给 🖼 的「带词导出」用：cli.mjs 的 .jp 位图路径不认歌词通道（`--lyrics` 只管转写目录），
    // 所以先在这里按网页的配词结果补一份带 L: 的谱，再拿它去渲染。
    // 位置在 @page 注入之前：导出版面按盘上脚本原样走，预览那条 @page 不写进产物。
    // 和弦是预览态（「🎹 和弦」只改这次编译，不进导出、不进盘上脚本）：这里同时收到
    // --emit-jp 和实际生效的 --chords 就报错停下——写进产物的东西改不掉。
    const emitPath = argOf("--emit-jp");
    if (emitPath) {
      const err = !argOf("--lrc") && !process.argv.includes("--solfa") ? "带词导出需要 --lrc 或 --solfa"
        : !weblyric ? "没找到 dist/weblyric.mjs，在 sheet2jp 里跑 npm run build:weblyric"
        : chordEdits.length > 0 ? "带词导出不含和弦预览，别同时传 --chords"
        : !lyric || !lyric.ok ? (lyric?.reason || "配词失败") : null;
      if (err) console.log(JSON.stringify({ error: err }));
      else {
        writeFileSync(emitPath, raw, "utf8");
        console.log(JSON.stringify({
          ok: true,
          lyricLines: raw.split("\n").filter((l) => /^\s*L:/.test(l)).length,
        }));
      }
      return;
    }
    // 注入前那份脚本的偏移 → 编辑器 textarea 里的原文偏移：先过和弦改写表，再过八度替换表
    // （两道表的先后＝两步改写的先后；配词的追加式插入另有 fromAugmented，见下面 mapBack）
    const backToEditor = (at) => {
      const c = webchord && chordEdits.length > 0 ? webchord.fromChorded(at, chordEdits) : at;
      return weblyric && oct.edits.length > 0 ? weblyric.fromEdited(c, oct.edits) : c;
    };
    // lineMarks.at 是注入前脚本里的偏移；八度偏移改过脚本时折回编辑器原文坐标，
    // 编辑器拿它在 map.items 里找最小包含元素、把「第 N 行」钉在那个音旁边
    const lyricOut = lyric ? (lyric.ok ? { ok: true, ...lyric.report,
      lineMarks: (lyric.report.lineMarks ?? []).map((m) => ({ ...m, at: backToEditor(m.at) })) }
      : { ok: false, reason: lyric.reason }) : null;
    const insertions = lyric && lyric.ok ? lyric.insertions : [];
    // 「🎹 和弦」的结果给编辑器看：挂了几颗、剥了几颗、锚在哪套小节网格、挂不上是为什么
    const chordOut = chord ? (chord.ok ? { ok: true, ...chord.report } : { ok: false, reason: chord.reason }) : null;
    // 编辑器预览按预览端的「分页」开关输出：关闭时高度 0（连续长页），打开时 A4（1123px）。
// 没有 @page 时注入；脚本自带 @page 时只改写编译副本里的高度，其他版面参数与原文偏移仍按脚本走。
    // 注入前缀会让 sourceSpan 整体右移，记录偏移量、输出映射时减掉，textarea 里的
    // 光标/选区才能对得上原文
    let injected = "";
    let pageHeightPatch = null;
    if (pageHeightOverride !== null) {
      const pageM = raw.match(/^[ \t]*@page\([^\n)]*\)[ \t]*$/m);
      if (pageM) {
        const oldLine = pageM[0];
        const newLine = rewritePageHeight(oldLine, pageHeightOverride);
        if (newLine !== oldLine) {
          const start = pageM.index ?? 0;
          raw = raw.slice(0, start) + newLine + raw.slice(start + oldLine.length);
          pageHeightPatch = { afterStart: start + newLine.length, delta: newLine.length - oldLine.length };
        }
      }
    }
    if (!/^\s*@page\(/m.test(raw)) {
      // 左右收窄到 32px（默认 40px）：同版面宽下音符更大；行首小节号默认开（第二行起）。
      // 多声部（V{} / @voices）要把谱面行距拉到明显大于声部间距：默认 br.gap=1em 与
      // voices.gap=0.75em 太接近（实测系统间距 49.5px / 声部 33.7px），双声部用 2.4em +
      // 下限 1.2em（实测系统间距 70.6~74.1px ≈ 声部 2.1 倍）。
      // 旧版把 gap/minGap 写在 @page 上；jpfun 1.4.0 的 feat(br)! 移除了 page 的
      // gap/minGap（行距归 @br），全局默认改用 @set(br.gap/br.minGap)，见 grammar「换行」。
      const multiVoice = /^\s*V\{\}:|^\s*@vs(?:oices)?\(/m.test(raw);
      const pageHeight = pageHeightOverride === 0 ? 0 : 1123;
      injected = `@page(794, ${pageHeight}, left=32px, right=32px, barNumbering="1")\n`
        + (multiVoice ? '@set(br.gap=2.4em, br.minGap=1.2em)\n' : '');
      raw = injected + raw;
    }
    const spanOffset = injected.length;
    // 注入后脚本里的偏移 → 编辑器 textarea 里的原文偏移：先减去 @page 前缀，再过歌词插入表，
    // 最后过和弦改写表与八度偏移的替换表（替换表按「改写后的坐标」折算回原文）
    const mapBack = (at) => {
      if (!Number.isFinite(at)) return at;
      const p = Math.max(0, at - spanOffset);
      const q0 = pageHeightPatch && p >= pageHeightPatch.afterStart
        ? p - pageHeightPatch.delta
        : p;
      const q = weblyric && insertions.length > 0 ? weblyric.fromAugmented(q0, insertions) : q0;
      return backToEditor(q);
    };
    const res = compileScore(raw, { functions: pluginFunctions });
    const diagnostics = res.diagnostics.slice(0, 30).map((d) => ({
      severity: d instanceof ErrorDiagnostic ? "error" : "warning",
      code: d.code ?? "",
      message: d.message ?? String(d),
      // 诊断自带脚本区间（字符偏移，相对注入后的脚本）；减去注入前缀即可定位 textarea
      sp: d.span && Number.isFinite(d.span.start)
        ? [mapBack(d.span.start),
           mapBack(Number.isFinite(d.span.end) ? d.span.end : d.span.start)]
        : null,
    }));
    const pages = renderLayoutPagesToSvg(res.layout);

    // 脚本↔谱面映射表：每个视觉节点带 sourceSpan（脚本区间）与 box（文档坐标）；
    // SVG viewBox 保留文档坐标（第 n 页 viewBox y = 页起点），命中测试无需换算页内偏移
    const plan = compilePlayback(res.lowering);
    const beatOf = (f) => {
      if (typeof f === "number") return f;
      // Fraction 的公开 API 是 toNumber() / numerator / denominator；
      // valueOf 对部分值返回 NaN，不能依赖
      if (typeof f?.toNumber === "function") return f.toNumber();
      if (f && Number.isFinite(f.numerator) && Number.isFinite(f.denominator) && f.denominator !== 0)
        return f.numerator / f.denominator;
      return NaN;
    };
    // 统一复用引擎的时间积分，覆盖普通 tempo、tempo-ramp 渐变与其他状态缩放
    const toSec = (beat) => performanceTimeToSeconds(plan.tempoMap, beat);

    const pageList = res.layout.pages.map((p) => ({ y: p.bounds.y, h: p.bounds.h }));
    const pageOf = (b) => {
      let pg = 0;
      for (let i = 0; i < pageList.length; i += 1) if (b.y >= pageList[i].y - 0.5) pg = i;
      return pg;
    };
    // 行号兼容新旧布局 API：新版 jpfun 提供 layout.lineOf(node)，旧布局对象自带 layoutLine。
    // 两者都查不到才回退 0，避免把整页元素都算进同一行导致跟随区贯穿整页。
    const lineOfNode = (o) => {
      try {
        if (typeof res.layout.lineOf === "function") {
          const v = res.layout.lineOf(o);
          if (Number.isFinite(v)) return v;
        }
        if (Number.isFinite(o?.layoutLine)) return o.layoutLine;
        return 0;
      } catch { return 0; }
    };
    // 每行的整行竖向占用（供外部查看 / 行级定位使用；播放高亮改用音符局部盒子）
    const lineBands = new Map(); // `${pg}:${line}` → { pg, line, y, h }
    for (const host of res.layout.hosts) {
      const o = host.node, b = host.box;
      if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y) || !(b.w > 0) || !(b.h > 0)) continue;
      const pg = pageOf(b), line = lineOfNode(o);
      const k = `${pg}:${line}`;
      const band = lineBands.get(k) ?? { pg, line, y: b.y, h: b.h };
      const bottom = Math.max(band.y + band.h, b.y + b.h);
      band.y = Math.min(band.y, b.y);
      band.h = bottom - band.y;
      lineBands.set(k, band);
    }
    const items = [];
    const lyricBoxes = [];
    for (const host of res.layout.hosts) {
      const o = host.node, b = host.box;
      const sp = o.ast?.sourceSpan;
      if (!sp || !b || !Number.isFinite(b.x) || !Number.isFinite(b.y) || !(b.w > 0) || !(b.h > 0)) continue;
      const pg = pageOf(b);
      const line = lineOfNode(o);
      // 时间区间（秒）：节点的 t=起点拍、T=持续拍数——休止/增时线也有，播放跟随用。
      // 谱头等零时值元素不给时间，避免跟随高亮停在标题上
      let ta = null, tb = null;
      const t0 = o.t?.toNumber?.(), dur = o.T?.toNumber?.();
      if (Number.isFinite(t0) && Number.isFinite(dur) && dur > 0) {
        ta = Math.round(toSec(t0) * 1000) / 1000;
        tb = Math.round(toSec(t0 + dur) * 1000) / 1000;
      }
      items.push({
        s: mapBack(sp.start), e: mapBack(sp.end), pg, line,
        x: Math.round(b.x * 10) / 10, y: Math.round(b.y * 10) / 10,
        w: Math.round(b.w * 10) / 10, h: Math.round(b.h * 10) / 10,
        ta, tb,
      });
    }

    // 词 → 脚本：jpFun 把一条 `L:` 摊成一个 attachment 的逐字 region（0.8.0 就给了
    // x/y/w/h，只缺逐字 sourceSpan——那是上游 11-03 才补的）。这里自己配：
    // `lyricSlotSpans` 用与包内 `VoiceFunction.parseLyric` 同一套分词（裸文本逐字/空格/
    // 连字符、`@` 空槽、标点前缀、`{…}` 分组都认），槽顺序＝region 顺序，
    // 非空槽与 region 文本逐个对上才发命中项（实测 灰烬：729 槽 → 599 region，空槽 {} 不出 region）。
    // 归属：`N:` 块按乐句分段（手写谱常见）时一段一个 attachment，
    // 它的 `sourceSpan.end` 正好落在自己那条 `L:` 的行尾（实测 大鱼 5 块 5/5 对上），
    // 所以逐条 `L:` 行按行尾认领，数量＋文本全对才收——配不上的行整条不映射，宁可点不动也不选错字。
    // 一个 attachment 兜住多条 `L:` 时（同一个 `N:` 块里写几段词，实测 599＋729=1328）
    // 逐行都认领不上，回落到摊平。
    // 未固化时 `L:` 是我们注入的，mapBack 把它折回插入点（e===s）→ 整批丢弃：
    // 只有编辑器里真有这条 `L:`（固化态）才给脚本选区。
    if (weblyric?.lyricSlotSpans) {
      // jpfun 2.0 的 layout.attachments 只保留几何（regions 不再带 text/runs），改用 region.sourceSpan
      // 与本行槽的绝对区间逐个对齐，校验力度不变：数量相同且每块几何落在对应槽的区间内才收。
      // （0.9.0 之前 region 带 text，上游改成富文本 runs；2.0 连 text/runs 都移出公开布局结果。）
      let at = 0;
      const lines = [];
      for (const line of raw.split("\n")) {
        if (/^\s*L[(\s:]/.test(line)) {
          const slots = [];
          // `i` 是这条 `L:` 里的第几格（含空槽），与这个声部里「第几个音」一一对应
          weblyric.lyricSlotSpans(line).forEach((t, i) => {
            if (t.text === "") return;
            slots.push({ text: t.text, i, s: at + t.start, e: at + t.end, raw: line.slice(t.start, t.end) });
          });
          lines.push({ slots, ends: [at + line.length, at + line.trimEnd().length] });
        }
        at += line.length + 1;
      }
      const atts = (res.layout.attachments ?? []).filter((a) => {
        const r = a?.regions ?? [];
        // 2.0 起布局结果只留实际出字的 region（空槽不产 region），不再带可判空的文本字段；
        // 沿用原来的「至少两个 region」过滤，避免把只有歌词行名称的附件当成正文。
        return r.length > 1;
      });
      const matched = (regions, slots) =>
        regions.length === slots.length && regions.every((r, i) => {
          const sp = r?.sourceSpan, slot = slots[i];
          return !!(sp && slot && sp.start >= slot.s && sp.end <= slot.e);
        });
      const pairs = [];
      for (const L of lines) {
        const a = atts.find((x) => L.ends.includes(x?.sourceSpan?.end));
        if (a && matched(a.regions, L.slots)) pairs.push({ regions: a.regions, slots: L.slots });
      }
      if (pairs.length === 0 && atts.length === 1) {
        const slots = lines.flatMap((L) => L.slots);
        if (matched(atts[0].regions, slots)) pairs.push({ regions: atts[0].regions, slots });
      }
      for (const { regions, slots } of pairs) {
        for (let i = 0; i < slots.length; i += 1) {
          const t = slots[i], b = regions[i];
          if (!Number.isFinite(b.x) || !Number.isFinite(b.y) || !(b.w > 0) || !(b.h > 0)) continue;
          const pg = pageOf(b), line = b.line ?? 0;
          const x = Math.round(b.x * 10) / 10, y = Math.round(b.y * 10) / 10;
          const w = Math.round(b.w * 10) / 10, h = Math.round(b.h * 10) / 10;
          // 词行面板 ↔ 谱面定位：即使 L: 是网页注入的（脚本里没有这个字、s===e），
          // 渲染出来的唱词小字也有盒子；单独给一份，点击词行槽/谱面字都用它。
          lyricBoxes.push({ pg, line, i: t.i, t: t.text, x, y, w, h });
          const s = mapBack(t.s), e = mapBack(t.e);
          if (!(e > s)) continue; // 注入的 L:：折回插入点就是零宽，脚本里没有这个字
          items.push({
            s, e, pg, line, ly: 1, i: t.i, t: t.raw, x, y, w, h,
            ta: null, tb: null,
          });
        }
      }
    }

    // 播放计划：note-on/off 配对成 {t, dur, midi, velocity, track}；拍 → 秒按 tempo 分段折算
    // note-on/off 按 noteId 精确配对——同 pitch 会反复触发，按 (track,midi) 栈配对会交叉
    // 出来 0.05s / 23s 这类垃圾时长（实测 2026-10-24）
    const open = new Map(); // noteId → {t0, midi, velocity}
    const notes = [];
    for (const e of plan.events) {
      if (e.kind === "note-on") {
        // sourceSpans[0] = 该音符在脚本里的区间（跟随播放高亮、点击跳播都要用它）
        const sp0 = e.sourceSpans?.[0];
        open.set(e.noteId, {
          t0: toSec(beatOf(e.at)), midi: e.midi, velocity: e.velocity ?? 96,
          // track = plan.tracks 下标（多声部试听的分组依据；playground 的每轨混音同理）
          track: e.track,
          sp: sp0 ? [mapBack(sp0.start), mapBack(sp0.end)] : null,
        });
      } else if (e.kind === "note-off") {
        const on = open.get(e.noteId);
        if (!on) continue;
        open.delete(e.noteId);
        const t1 = toSec(beatOf(e.at));
        notes.push({
          t: Math.round(on.t0 * 1000) / 1000,
          dur: Math.min(8, Math.max(0.06, Math.round((t1 - on.t0) * 1000) / 1000)),
          midi: on.midi,
          velocity: on.velocity,
          track: on.track ?? 0,
          sp: on.sp,
        });
      }
    }
    notes.sort((a, b) => a.t - b.t);
    console.log(JSON.stringify({
      pages,
      map: { pages: pageList, items, lines: [...lineBands.values()], lyrics: lyricBoxes },
      diagnostics,
      lyrics: lyricOut,
      chords: chordOut,
      octave: octaveShift !== 0 ? { shift: octaveShift, skipped: oct.skipped } : null,
      duration: Math.round(Number(plan.durationSeconds) * 100) / 100,
      noteCount: notes.length,
      notes,
      staff: foldStaff(webstaff.staffFromJp(staffScript, "", lyric && lyric.ok ? lyric.words : [], runKeys(), {
        renderSource: lyric && lyric.ok ? lyric.source : staffScript,
        renderInsertions: lyric && lyric.ok ? lyric.insertions : [],
      }), backToEditor, lyric && lyric.ok ? lyric.insertions : []),
    }));
  } catch (e) {
    fail(e?.message ?? e);
  }
});

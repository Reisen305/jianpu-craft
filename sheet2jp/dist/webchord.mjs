// src/webchord.ts
import { compileScore as compileScore3 } from "jpfun";

// src/plugin.ts
import { defaultFunctions as defaultFunctions2 } from "jpfun";

// src/jpfun-sugar.ts
import { defaultFunctions } from "jpfun";
var SUGARS = [
  { kind: "chord", names: ["chord", "cn"], size: "0.62em", label: "\u548C\u5F26\u6807\u8BB0" },
  { kind: "sec", names: ["sec"], size: "0.66em", label: "\u6BB5\u843D\u540D\u4E0A\u6807" },
  { kind: "mod", names: ["mod"], size: "0.66em", label: "\u8F6C\u8C03\u63D0\u793A\u4E0A\u6807" },
  { kind: "ruby", names: ["ruby"], size: "0.55em", label: "\u6B4C\u8BCD\u6C49\u5B57\u6CE8\u97F3" }
];
var BY_KIND = new Map(SUGARS.map((s) => [s.kind, s]));
var BY_NAME = new Map(SUGARS.flatMap((s) => s.names.map((n) => [n, s])));
var BY_SIZE = /* @__PURE__ */ new Map();
for (const s of SUGARS) if (!BY_SIZE.has(s.size)) BY_SIZE.set(s.size, s);
var builtinFunctionNames = new Set(
  defaultFunctions.flatMap((f) => f?.def?.name ?? [])
);
var sugarFunctionNames = new Set(BY_NAME.keys());
function annotation(kind, text, sugar) {
  const def = BY_KIND.get(kind);
  if (!def) throw new Error(`\u672A\u77E5\u7684\u6807\u6CE8\u79CD\u7C7B\uFF1A${kind}`);
  const quoted = JSON.stringify(text);
  return sugar ? `@${def.names[0]}(${quoted})` : `@text(${quoted}, size=${def.size})`;
}
var isSpace = (c) => c === " " || c === "	" || c === "\r";
function matchParen(source, open) {
  let depth = 0;
  let inString = false;
  let esc = false;
  let cmt = false;
  for (let p = open; p < source.length; p += 1) {
    const c = source[p];
    if (cmt) {
      if (c === "\n") cmt = false;
      continue;
    }
    if (inString) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === "%") cmt = true;
    else if (c === '"') inString = true;
    else if (c === "(") depth += 1;
    else if (c === ")") {
      depth -= 1;
      if (depth === 0) return p;
    } else if (c === "\n") return -1;
  }
  return -1;
}
function scanCalls(source) {
  const calls = [];
  let inString = false;
  let escaped = false;
  let inComment = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (inComment) {
      if (ch === "\n") inComment = false;
      continue;
    }
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === "%") {
      inComment = true;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch !== "@") continue;
    let j = i + 1;
    while (j < source.length && !' 	\r\n(){}[],"'.includes(source[j])) j += 1;
    const name = source.slice(i + 1, j);
    let k = j;
    while (k < source.length && isSpace(source[k])) k += 1;
    if (!name || source[k] !== "(") continue;
    const close = matchParen(source, k);
    if (close < 0) continue;
    calls.push({ start: i, name, open: k, close });
    i = k - 1;
  }
  return calls;
}
function splitArgRanges(source, open, close) {
  const base = open + 1;
  const raw = source.slice(base, close);
  const ranges = [];
  let depth = 0;
  let q = false;
  let esc = false;
  let from = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw[i];
    if (q) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') q = false;
      continue;
    }
    if (c === '"') {
      q = true;
      continue;
    }
    if ("([{".includes(c)) depth += 1;
    else if (")]}".includes(c)) depth -= 1;
    else if (c === "," && depth === 0) {
      ranges.push({ start: from, end: i });
      from = i + 1;
    }
  }
  ranges.push({ start: from, end: raw.length });
  if (!raw.trim()) return [];
  return ranges.map((r) => {
    const lead = raw.slice(r.start, r.end).length - raw.slice(r.start, r.end).trimStart().length;
    const text = raw.slice(r.start, r.end).trim();
    return { text, from: base + r.start + lead, to: base + r.start + lead + text.length };
  });
}
function sourceUsesSugar(source) {
  return scanCalls(source).some((c) => BY_NAME.has(c.name));
}
function scanCallSites(source) {
  return scanCalls(source).map((c) => ({
    start: c.start,
    name: c.name,
    open: c.open,
    close: c.close,
    args: splitArgRanges(source, c.open, c.close)
  }));
}
function isChordCall(source, call) {
  const def = BY_NAME.get(call.name);
  if (def) return def.kind === "chord";
  if (call.name !== "text" || call.args.length < 2) return false;
  const sizeArg = call.args.find((a) => /^size\s*=/.test(a.text));
  if (!sizeArg || sizeArg.text.replace(/^size\s*=\s*/, "").trim() !== CHORD_SIZE) return false;
  return /^".*"$/.test(call.args[0].text);
}
var CHORD_SIZE = SUGARS.find((s) => s.kind === "chord")?.size ?? "0.62em";
var RUBY_SIZE = SUGARS.find((s) => s.kind === "ruby")?.size ?? "0.55em";
var TOKEN_SUFFIX = /(?:[./']+|@[A-Za-z0-9_]+)/y;
function extendTokenEnd(source, at) {
  let p = at;
  for (; ; ) {
    TOKEN_SUFFIX.lastIndex = p;
    if (!TOKEN_SUFFIX.test(source)) return p;
    p = TOKEN_SUFFIX.lastIndex;
  }
}
var ANNOTATION_NAMES = /* @__PURE__ */ new Set([...BY_NAME.keys(), "text"]);

// src/plugin.ts
function findBuiltin(name) {
  const found = defaultFunctions2.find(
    (fn) => fn?.def?.name?.includes(name)
  );
  if (!found) throw new Error(`jpFun \u5185\u7F6E\u51FD\u6570\u8868\u91CC\u627E\u4E0D\u5230\u300C${name}\u300D`);
  return found;
}
var TextFunction = findBuiltin("text");
var sizeDefault = TextFunction.def.args[1]?.default;
var usesValueUnitLength = Boolean(sizeDefault && "value" in sizeDefault && "unit" in sizeDefault);
function parseSize(size) {
  const m = /^([\d.]+)(\w+)$/.exec(size);
  if (!m) throw new Error(`\u5B57\u53F7\u5199\u6CD5\u4E0D\u8BA4\u8BC6\uFF1A${size}`);
  const num = Number(m[1]);
  const unit = m[2];
  if (usesValueUnitLength) return { value: num, unit };
  return unit === "px" ? { px: num, em: 0 } : { px: 0, em: num };
}
function makeSugar(def) {
  const args = TextFunction.def.args.map(
    (arg, index) => index === 1 ? { ...arg, default: parseSize(def.size), description: `${def.label}\u5B57\u53F7` } : arg
  );
  return class extends TextFunction {
    static def = {
      ...TextFunction.def,
      name: [...def.names],
      description: def.label,
      details: `~~~jpfun
@up({1'/}, @${def.names[0]}("\u2026"))
~~~
\u7B49\u4EF7\u4E8E \`@text("\u2026", size=${def.size})\`${def.kind === "ruby" ? "\uFF0C\u914D\u5408 `@down` \u6302\u5728\u97F3\u7B26\u4E0B\u65B9" : "\uFF0C\u914D\u5408 `@up` \u5199\u5728\u97F3\u7B26\u4E0A\u65B9"}`,
      args
    };
  };
}
var KeyFunction = findBuiltin("key");
var KeyNode = class extends KeyFunction {
  positiveLength(ctx, value, name = "size") {
    if (name === "size" && ctx.length2px(value) === 0) return 0;
    return super.positiveLength(ctx, value, name);
  }
};
var pluginFunctions = [
  ...defaultFunctions2.map(
    (fn) => fn === KeyFunction ? KeyNode : fn
  ),
  ...SUGARS.map((s) => makeSugar(s))
];

// src/jpfun-layout.ts
function layoutNodes(compiled) {
  const layout = compiled?.layout;
  const hosts = layout?.hosts;
  if (!Array.isArray(hosts)) return [];
  return hosts.map((host) => {
    const node = host?.node ?? {};
    return {
      node,
      host,
      ast: node.ast,
      t: node.t,
      T: node.T,
      ports: host?.ports,
      box: host?.box,
      resolvedMidi: node.resolvedMidi,
      name: node.name,
      acc: node.acc,
      octave: node.octave,
      layoutLine: typeof layout.lineOf === "function" ? layout.lineOf(node) : void 0
    };
  });
}

// src/webbars.ts
import { compilePlayback, performanceTimeToSeconds } from "jpfun";
function beatOf(value) {
  if (typeof value === "number") return value;
  if (typeof value?.toNumber === "function") return value.toNumber();
  if (value && Number.isFinite(value.numerator) && Number.isFinite(value.denominator) && value.denominator !== 0)
    return value.numerator / value.denominator;
  return Number.NaN;
}
function meterQN(compiled, source) {
  const meters = layoutNodes(compiled).filter((o) => o.ast?.constructor?.name === "MeterNode" && o.ast?.sourceSpan);
  if (meters.length > 1) return 0;
  const text = meters.length ? source.slice(meters[0].ast.sourceSpan.start, meters[0].ast.sourceSpan.end) : "";
  const m = /(\d+)\s*\/\s*(\d+)/.exec(text);
  return m ? Number(m[1] * 4) / Number(m[2]) : 0;
}
function findVoiceBlocks(source) {
  const out = [];
  const re = /^N(?:\(([^)]*)\))?:[^\S\n]*\{/gm;
  let m;
  while (m = re.exec(source)) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < source.length && depth > 0; i += 1) {
      const ch = source[i];
      if (ch === "{") depth += 1;
      else if (ch === "}") depth -= 1;
    }
    if (depth !== 0) break;
    out.push({ name: (m[1] ?? "").trim(), start: m.index + m[0].length, end: i - 1 });
  }
  return out;
}
function buildBarGrid(input) {
  const { compiled, source, target, lastSlotBeat } = input;
  const inBlock = (offset) => !target || offset > target.start && offset < target.end;
  const otherBlocks = target ? findVoiceBlocks(source).filter((b) => b.start !== target.start || b.end !== target.end) : [];
  const timelineBar = (offset) => !target || inBlock(offset) || !otherBlocks.some((b) => offset > b.start && offset < b.end);
  const labRaw = input.downbeat && input.downbeat.length > 0 ? input.downbeat : null;
  let barEnds = layoutNodes(compiled).filter((o) => o.ast?.constructor?.name === "BarNode" && o.ast?.sourceSpan && timelineBar(o.ast.sourceSpan.start)).map((o) => beatOf(o.t)).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (barEnds.length === 0) return null;
  const fitsLab = (ends, n) => {
    if (n === ends.length || n === ends.length + 1) return true;
    if (n > ends.length) return false;
    const need = ends.filter((e) => e <= lastSlotBeat + 1e-9).length;
    return n >= need;
  };
  let expandedRests = false;
  if (labRaw && !fitsLab(barEnds, labRaw.length)) {
    const meters = layoutNodes(compiled).filter((o) => o.ast?.constructor?.name === "MeterNode" && Number.isFinite(beatOf(o.t))).map((o) => ({ at: beatOf(o.t), qn: Number(o.ast.numerator) * 4 / Number(o.ast.denominator) })).filter((m) => m.qn > 0).sort((a, b) => a.at - b.at);
    const qnAt = (beat) => {
      let qn = 0;
      for (const m of meters) if (m.at <= beat + 1e-9) qn = m.qn;
      return qn;
    };
    const split = [];
    let prev = 0;
    for (const end of barEnds) {
      const qn = qnAt(prev);
      const len = end - prev;
      const n = qn > 0 ? Math.round(len / qn) : 1;
      if (qn > 0 && n > 1 && Math.abs(len - n * qn) < 1e-6) {
        for (let k = 1; k <= n; k += 1) split.push(prev + k * qn);
      } else split.push(end);
      prev = end;
    }
    if (split.length !== barEnds.length && fitsLab(split, labRaw.length)) {
      barEnds = split;
      expandedRests = true;
    } else {
      const qn = meterQN(compiled, source);
      const total = Math.max(0, ...layoutNodes(compiled).map((o) => {
        const t = beatOf(o.t), d = beatOf(o.T);
        return Number.isFinite(t) && Number.isFinite(d) ? t + d : 0;
      }));
      const bars = qn > 0 ? Math.round(total / qn) : 0;
      if (qn > 0 && bars > 0 && Math.abs(total - bars * qn) < 1e-6 && (labRaw.length === bars || labRaw.length === bars + 1)) {
        barEnds = Array.from({ length: bars }, (_, i) => (i + 1) * qn);
        expandedRests = true;
      }
    }
  }
  const plan = compilePlayback(compiled.lowering);
  const tempoSec = (beat) => performanceTimeToSeconds(plan.tempoMap, beat);
  const lab = labRaw && fitsLab(barEnds, labRaw.length) ? labRaw : null;
  const secPerBeat = (beat) => {
    const a = tempoSec(beat);
    return tempoSec(beat + 1) - a || 0.5;
  };
  const atBar = (beat) => {
    let k = 0;
    for (; k < barEnds.length && barEnds[k] <= beat; k += 1) ;
    return k;
  };
  const pickupBar = lab != null && lab.length === barEnds.length - 1;
  const secWithFold = (beat, fold) => {
    if (!lab) return tempoSec(beat);
    const k = atBar(beat);
    const b0 = k === 0 ? 0 : barEnds[k - 1];
    const b1 = barEnds[k];
    if (k === 0 && fold > 0) {
      const n = fold + 1;
      const sub2 = Math.min(n - 1, Math.floor(beat / barEnds[0] * n));
      const bStart = barEnds[0] * sub2 / n;
      const bEnd = barEnds[0] * (sub2 + 1) / n;
      const s02 = lab[sub2], s12 = lab[sub2 + 1];
      return bEnd > bStart ? s02 + (beat - bStart) / (bEnd - bStart) * (s12 - s02) : s02;
    }
    const s0 = pickupBar ? k > 0 ? lab[k - 1] : lab[0] - barEnds[0] * secPerBeat(0) : lab[k + fold];
    if (s0 === void 0) return tempoSec(beat);
    const s1 = (pickupBar ? lab[k] : lab[k + fold + 1]) ?? s0 + (b1 - b0) * secPerBeat(b0);
    return b1 > b0 ? s0 + (beat - b0) / (b1 - b0) * (s1 - s0) : s0;
  };
  let headFold = 0;
  if (lab && !pickupBar && lab.length > barEnds.length) {
    const extra = lab.length - barEnds.length;
    const qn = meterQN(compiled, source);
    const folded = qn > 0 ? Math.max(0, Math.round(barEnds[0] / qn) - 1) : 0;
    if (folded === extra) headFold = extra;
    const stamps = (input.alignStamps ?? []).filter((t) => Number.isFinite(t) && t >= 0);
    const slotBeats = layoutNodes(compiled).filter((o) => o.ports && "lyric" in o.ports && Number.isFinite(beatOf(o.t))).map((o) => beatOf(o.t));
    if (headFold > 0 && stamps.length >= 3 && slotBeats.length > 0) {
      const cap = lab.length > 1 && lab[1] > lab[0] ? lab[1] - lab[0] : 2;
      const errOf = (fold) => {
        const times = slotBeats.map((beat) => secWithFold(beat, fold)).sort((a, b) => a - b);
        let sum = 0;
        for (const t of stamps) {
          let lo = 0, hi = times.length;
          while (lo < hi) {
            const mid = lo + hi >> 1;
            if (times[mid] < t) lo = mid + 1;
            else hi = mid;
          }
          const d = Math.min(
            lo > 0 ? t - times[lo - 1] : Number.POSITIVE_INFINITY,
            lo < times.length ? times[lo] - t : Number.POSITIVE_INFINITY
          );
          sum += Math.min(d, cap);
        }
        return sum / stamps.length;
      };
      if (errOf(headFold) > errOf(0) * 2) headFold = 0;
    }
  }
  const barStart = (k) => {
    if (!lab) return void 0;
    if (pickupBar) {
      if (k > 0) return lab[k - 1];
      return lab[0] - barEnds[0] * secPerBeat(0);
    }
    return lab[k + headFold];
  };
  const toSec = (beat) => secWithFold(beat, headFold);
  return { plan, barEnds, lab, pickupBar, headExtra: headFold, expandedRests, barStart, toSec, atBar, secPerBeat };
}

// src/fraction.ts
function gcd(a, b) {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a || 1;
}
function frac(num, den = 1) {
  if (den === 0) throw new Error("\u5206\u6BCD\u4E0D\u80FD\u4E3A 0");
  const sign = den < 0 ? -1 : 1;
  const g = gcd(num, den);
  return { num: sign * num / g, den: sign * den / g };
}
var toNumber = (a) => a.num / a.den;

// src/abc.ts
var SEMITONE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
var MAJOR_SIGNATURE = {
  C: {},
  G: { F: 1 },
  D: { F: 1, C: 1 },
  A: { F: 1, C: 1, G: 1 },
  E: { F: 1, C: 1, G: 1, D: 1 },
  B: { F: 1, C: 1, G: 1, D: 1, A: 1 },
  "F#": { F: 1, C: 1, G: 1, D: 1, A: 1, E: 1 },
  "C#": { F: 1, C: 1, G: 1, D: 1, A: 1, E: 1, B: 1 },
  F: { B: -1 },
  Bb: { B: -1, E: -1 },
  Eb: { B: -1, E: -1, A: -1 },
  Ab: { B: -1, E: -1, A: -1, D: -1 },
  Db: { B: -1, E: -1, A: -1, D: -1, G: -1 },
  Gb: { B: -1, E: -1, A: -1, D: -1, G: -1, C: -1 }
};
var MINOR_SIGNATURE = {
  A: {},
  E: { F: 1 },
  B: { F: 1, C: 1 },
  "F#": { F: 1, C: 1, G: 1 },
  "C#": { F: 1, C: 1, G: 1, D: 1 },
  "G#": { F: 1, C: 1, G: 1, D: 1, A: 1 },
  "D#": { F: 1, C: 1, G: 1, D: 1, A: 1, E: 1 },
  D: { B: -1 },
  G: { B: -1, E: -1 },
  C: { B: -1, E: -1, A: -1 },
  F: { B: -1, E: -1, A: -1, D: -1 },
  Bb: { B: -1, E: -1, A: -1, D: -1, G: -1 },
  Eb: { B: -1, E: -1, A: -1, D: -1, G: -1, C: -1 }
};
var MAJOR_TONIC_NORMALIZE = {
  0: "C",
  1: "Db",
  2: "D",
  3: "Eb",
  4: "E",
  5: "F",
  6: "F#",
  7: "G",
  8: "Ab",
  9: "A",
  10: "Bb",
  11: "B"
};
var MINOR_TONIC_NORMALIZE = {
  0: "Cm",
  1: "C#m",
  2: "Dm",
  3: "Ebm",
  4: "Em",
  5: "Fm",
  6: "F#m",
  7: "Gm",
  8: "G#m",
  9: "Am",
  10: "Bbm",
  11: "Bm"
};
function parseKey(raw, warnings) {
  const text = raw.trim().replace(/\s+/g, "");
  const m = /^([A-G])([#b]?)(m(in)?|maj|major)?$/i.exec(text);
  if (!m) {
    warnings.push(`\u65E0\u6CD5\u8BC6\u522B\u7684\u8C03\u53F7\u300C${raw}\u300D\uFF0C\u6309 C \u5927\u8C03\u5904\u7406`);
    return { tonic: "C", tonicAcc: 0, minor: false, signature: {} };
  }
  let tonic = m[1].toUpperCase();
  let tonicAcc = m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0;
  const minor = (m[3] ?? "").toLowerCase().startsWith("m") && (m[3] ?? "").toLowerCase() !== "maj";
  const table = minor ? MINOR_SIGNATURE : MAJOR_SIGNATURE;
  const nameOf = (letter, acc) => letter + (acc === 1 ? "#" : acc === -1 ? "b" : "");
  let keyName = nameOf(tonic, tonicAcc);
  if (!(keyName in table)) {
    const pc = ((SEMITONE[tonic] + tonicAcc) % 12 + 12) % 12;
    const friendly = (minor ? MINOR_TONIC_NORMALIZE : MAJOR_TONIC_NORMALIZE)[pc];
    const fm = friendly ? /^([A-G])([#b]?)(m?)$/.exec(friendly) : null;
    if (fm) {
      warnings.push(`\u8C03\u53F7\u300C${keyName}\u300D\u6309\u7B49\u97F3\u62FC\u5199\u300C${friendly}\u300D\u5904\u7406`);
      tonic = fm[1];
      tonicAcc = fm[2] === "#" ? 1 : fm[2] === "b" ? -1 : 0;
      keyName = nameOf(tonic, tonicAcc);
    }
  }
  return { tonic, tonicAcc, minor, signature: { ...table[keyName] ?? {} } };
}

// src/lyrics.ts
var LYRIC_OPENING_PUNCTUATION = new Set("\uFF08([\uFF3B\uFF5B\u3008\u300A\u300C\u300E\u3010\u3014\u3016\u3018\u301A\u2018\u201C");
var LYRIC_SILENT_PUNCTUATION = /* @__PURE__ */ new Set([
  ...LYRIC_OPENING_PUNCTUATION,
  ...`\uFF0C\u3002\uFF01\uFF1F\uFF1B\uFF1A\u3001,.!?;:\uFF09)]\uFF3D\uFF5D\u3009\u300B\u300D\u300F\u3011\u3015\u3017\u3019\u301B\u2019\u201D"'\u2026\u2014\u2013`
]);
var SOLFA_UP = ["do", "di", "re", "ri", "mi", "fa", "fi", "sol", "si", "la", "li", "ti"];
var SOLFA_DOWN = ["do", "ra", "re", "me", "mi", "fa", "se", "sol", "le", "la", "te", "ti"];
var SOLFA_NAMES = /* @__PURE__ */ new Set([...SOLFA_UP, ...SOLFA_DOWN]);

// src/render.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compileScore as compileScore2, renderLayoutPagesToSvg, ErrorDiagnostic } from "jpfun";
var AI_TOOLS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
var DEFAULT_PYTHON = join(
  AI_TOOLS_DIR,
  "..",
  "models",
  "audio",
  "sheetsage2-refined",
  "venv",
  process.platform === "win32" ? "Scripts" : "bin",
  process.platform === "win32" ? "python.exe" : "python"
);

// src/jpfun-source.ts
var LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
var PITCH_OF = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
var SEMITONE2 = PITCH_OF;
var ATOMS = (() => {
  const out = [];
  for (let divs = 0; divs <= 5; divs += 1) {
    const slashes = "/".repeat(divs);
    out.push({ value: frac(1, 2 ** divs), suffix: slashes });
    out.push({ value: frac(3, 2 ** (divs + 1)), suffix: `${slashes}.` });
    out.push({ value: frac(7, 2 ** (divs + 2)), suffix: `${slashes}..` });
  }
  return out.sort((a, b) => toNumber(b.value) - toNumber(a.value));
})();
function respellChordSymbol(symbol, key) {
  let side = 0;
  for (const acc of Object.values(key.signature)) side += acc;
  const bestSpelling = (pc) => {
    let bestLetter = "";
    let bestAcc = 0;
    let bestCost = Infinity;
    for (const letter of LETTERS) {
      let acc = (pc - SEMITONE2[letter]) % 12;
      if (acc > 6) acc -= 12;
      if (acc < -6) acc += 12;
      const cost = Math.abs(acc) * 10 + (acc === (key.signature[letter] ?? 0) ? 0 : 3) + (acc !== 0 && side !== 0 && acc * side < 0 ? 1 : 0);
      if (cost < bestCost) {
        bestCost = cost;
        bestLetter = letter;
        bestAcc = acc;
      }
    }
    return bestLetter + (bestAcc > 0 ? "#".repeat(bestAcc) : bestAcc < 0 ? "b".repeat(-bestAcc) : "");
  };
  return symbol.replace(/([A-G])([#b]{1,2})?/g, (raw, L, accs) => {
    let acc = 0;
    if (accs) for (const c of accs) acc += c === "#" ? 1 : -1;
    const pc = (SEMITONE2[L] + acc + 120) % 12;
    const respelled = bestSpelling(pc);
    return respelled === raw ? raw : respelled;
  });
}

// src/labels.ts
function parseLabRows(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    const parts = t.split(/\t+|\s{2,}/);
    if (parts.length < 3) continue;
    const start = Number(parts[0]);
    const end = Number(parts[1]);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    out.push({ start, end, value: parts.slice(2).join(" ").trim() });
  }
  return out;
}
function parseChordLab(text) {
  return parseLabRows(text).filter((e) => e.value.trim() && e.value.trim().toUpperCase() !== "N").map((e) => ({ start: e.start, end: e.end, symbol: normalizeChord(e.value) }));
}
function normalizeChord(value) {
  const [rootRaw, qualityRaw = ""] = value.split(":");
  const root = rootRaw.trim();
  const slash = /\/(.+)$/.exec(qualityRaw.trim());
  const slashPart = slash ? `/${slash[1].trim()}` : "";
  const quality = qualityRaw.replace(/\/.*$/, "").trim().toLowerCase();
  if (!quality || quality === "maj" || quality === "major") return root + slashPart;
  if (quality === "min" || quality === "m") return `${root}m${slashPart}`;
  const map = {
    maj7: "maj7",
    maj6: "6",
    min7: "m7",
    m7: "m7",
    "7": "7",
    dim: "dim",
    dim7: "dim7",
    aug: "aug",
    sus2: "sus2",
    sus4: "sus4",
    "6": "6",
    m6: "m6",
    "9": "9",
    min9: "m9",
    // Harte 记谱补充：hdim7 = 半减七（m7♭5），hdim 同义；minmaj7 = 小大七
    hdim7: "m7\u266D5",
    hdim: "m7\u266D5",
    minmaj7: "mMaj7",
    min6: "m6",
    maj9: "maj9"
  };
  return `${root}${map[quality] ?? quality}${slashPart}`;
}
function keyToAbc(entry) {
  if (!entry) return null;
  const [tonic, mode = "major"] = entry.value.split(":");
  const minor = /^min/i.test(mode);
  return `${tonic.trim()}${minor ? "m" : ""}`;
}

// src/webchord.ts
var isVocalName = (name) => /vocal|人声|主唱/i.test(name);
function temporalOf(ast) {
  const find = (a, name) => {
    if (a?.constructor?.name === name) return a;
    for (const c of a?.children ?? []) {
      const f = find(c, name);
      if (f) return f;
    }
    for (const m of a?.members ?? []) {
      const f = find(m, name);
      if (f) return f;
    }
    return null;
  };
  return find(ast, "NoteNode") ?? find(ast, "RestNode");
}
function isRestTemporal(n) {
  return n?.constructor?.name === "RestNode" || n?.name === "0";
}
function keyOfScript(source) {
  const hint = /^H\.left:.*?(?:原调|调性)\s*([A-G][#b]?m?)/m.exec(source)?.[1];
  const leftKey = /^H\.left:\s*\{[^}]*@key\(([A-G][#b]?)\)/m.exec(source)?.[1];
  const sig = /^H\.signature:\s*1=([A-G][#b]?)/m.exec(source)?.[1];
  const raw = hint ?? leftKey ?? sig;
  return raw ? parseKey(raw, []) : null;
}
function quotedText(literal) {
  if (!/^"(?:[^"\\]|\\.)*"$/.test(literal)) return literal;
  try {
    return JSON.parse(literal);
  } catch {
    return literal;
  }
}
function mergeEdits(edits) {
  const out = [];
  for (const e of [...edits].sort((a, b) => a.at - b.at || b.del - a.del)) {
    if (out.length > 0 && e.at < out[out.length - 1].at + out[out.length - 1].del) continue;
    out.push({ at: e.at, del: e.del, text: e.text });
  }
  return out;
}
function applyEdits(source, edits) {
  let out = source;
  for (const e of [...edits].sort((a, b) => b.at - a.at))
    out = out.slice(0, e.at) + e.text + out.slice(e.at + e.del);
  return out;
}
function fromChorded(at, edits) {
  let shift = 0;
  for (const e of edits) {
    const pos = e.at + shift;
    if (at <= pos) break;
    if (at < pos + e.text.length) return e.at;
    shift += e.text.length - e.del;
  }
  return at - shift;
}
function attachChords(input) {
  const source = input.source;
  const mode = input.mode ?? "lab";
  const fail = (reason) => ({ source, ok: false, reason, edits: [] });
  let compiled;
  try {
    compiled = compileScore3(source, { functions: pluginFunctions });
  } catch (e) {
    return fail(`\u8C31\u9762\u5F53\u524D\u7F16\u8BD1\u4E0D\u8FC7\uFF0C\u5148\u4FEE\u597D\u8BED\u6CD5\u518D\u52A8\u548C\u5F26\uFF1A${String(e?.message ?? e).slice(0, 160)}`);
  }
  const blocks = findVoiceBlocks(source);
  let target = null;
  if (blocks.length > 0) {
    const wanted = input.voice?.trim();
    const hit = wanted ? blocks.find((b) => b.name === wanted) ?? blocks.find((b) => b.name.includes(wanted) || wanted.includes(b.name)) : blocks.find((b) => isVocalName(b.name)) ?? blocks[0];
    if (!hit) return fail(`\u8FD9\u9996\u6B4C\u6709 ${blocks.length} \u4E2A\u58F0\u90E8\u5757\uFF0C\u8BA4\u4E0D\u51FA\u54EA\u4E2A\u662F\u4EBA\u58F0`);
    target = hit;
  }
  const inBlock = (offset) => !target || offset > target.start && offset < target.end;
  const attachables = layoutNodes(compiled).filter((o) => o.ast?.sourceSpan && temporalOf(o.ast) && Number.isFinite(beatOf(o.t)) && inBlock(o.ast.sourceSpan.start)).sort((a, b) => a.ast.sourceSpan.start - b.ast.sourceSpan.start);
  if (attachables.length === 0) return fail("\u8C31\u9762\u4E0A\u627E\u4E0D\u5230\u53EF\u6302\u548C\u5F26\u7684\u97F3\u7B26");
  const grid = buildBarGrid({
    compiled,
    source,
    target,
    downbeat: input.downbeat ?? null,
    lastSlotBeat: Math.max(...attachables.map((o) => beatOf(o.t))),
    alignStamps: input.lyricStamps ?? null
  });
  if (!grid) return fail("\u8C31\u9762\u91CC\u627E\u4E0D\u5230\u5C0F\u8282\u7EBF\uFF0C\u6302\u4E0D\u4E86\u548C\u5F26");
  const barlines = layoutNodes(compiled).filter((o) => o.ast?.constructor?.name === "BarNode" && o.ast?.sourceSpan && inBlock(o.ast.sourceSpan.start)).map((o) => ({ end: beatOf(o.t), at: o.ast.sourceSpan.start })).filter((b) => Number.isFinite(b.end)).sort((a, b) => a.end - b.end);
  const barLines = barlines.map((b) => b.end);
  const atBar = (beat) => {
    let k = 0;
    for (; k < barLines.length && barLines[k] <= beat; k += 1) ;
    return k;
  };
  const barAtOffset = (offset) => barlines.filter((b) => b.at <= offset).length;
  const headerQN = (() => {
    const m = /^H\.signature:\s*1=[A-G][#b]?\s+(\d+)\/(\d+)/m.exec(source) ?? /^H\.left:\s*\{[^}]*@meter\((\d+)\s*,\s*(\d+)\)/m.exec(source);
    return m ? Number(m[1]) * 4 / Number(m[2]) : 0;
  })();
  const meterRows = layoutNodes(compiled).filter((o) => o.ast?.constructor?.name === "MeterNode" && Number.isFinite(beatOf(o.t))).map((o) => ({ at: beatOf(o.t), qn: Number(o.ast.numerator) * 4 / Number(o.ast.denominator) })).filter((r) => r.qn > 0).sort((a, b) => a.at - b.at);
  const qnAt = (beat) => {
    let qn = headerQN;
    for (const r of meterRows) if (r.at <= beat + 1e-9) qn = r.qn;
    return qn;
  };
  const abcRow = /* @__PURE__ */ new Map();
  let abcEnd = 0;
  {
    let idx = 0;
    let prev = 0;
    for (let k = 0; k < barLines.length; k += 1) {
      abcRow.set(k, idx);
      const qn = qnAt(prev);
      idx += qn > 0 ? Math.max(1, Math.round((barLines[k] - prev) / qn)) : 1;
      prev = barLines[k];
    }
    abcEnd = idx;
  }
  const lab = grid.lab;
  const lastSpan = lab && lab.length > 1 ? lab[lab.length - 1] - lab[lab.length - 2] : 0;
  const rowSec = (i) => {
    if (!lab) return void 0;
    if (i < lab.length) return lab[i];
    return lab[lab.length - 1] + (i - lab.length + 1) * lastSpan;
  };
  const barSpan = (k) => {
    if (k >= barLines.length) return void 0;
    if (lab) {
      const i = abcRow.get(k) ?? k;
      const t2 = rowSec(i);
      if (t2 === void 0) return void 0;
      const nt2 = rowSec(i + 1);
      return { t: t2, nt: nt2 !== void 0 && nt2 > t2 ? nt2 : t2 };
    }
    const start = k === 0 ? 0 : barLines[k - 1];
    const t = grid.toSec(start);
    if (!Number.isFinite(t)) return void 0;
    const qn = qnAt(start);
    const nt = grid.toSec(start + (qn > 0 ? qn : 1));
    return { t, nt: Number.isFinite(nt) && nt > t ? nt : t };
  };
  const startBeat = (k) => k <= 0 ? 0 : barLines[Math.min(k, barLines.length) - 1];
  const abcAt = (k) => k < barLines.length ? abcRow.get(k) ?? k : abcEnd;
  const beatSec = (beat) => {
    if (barLines.length === 0) return 0;
    const k = Math.min(atBar(beat), barLines.length - 1);
    const b0 = startBeat(k), b1 = barLines[k];
    const s0 = lab ? rowSec(abcAt(k)) ?? 0 : grid.toSec(b0);
    const s1 = lab ? rowSec(abcAt(k + 1)) ?? s0 : grid.toSec(b1);
    return b1 > b0 ? s0 + (beat - b0) / (b1 - b0) * (s1 - s0) : s0;
  };
  const timeline = mode === "lab" ? (input.chords ?? []).filter((c) => Number.isFinite(c.start) && c.symbol) : [];
  const chordsByBar = /* @__PURE__ */ new Map();
  for (let k = 0; k < barLines.length; k += 1) {
    const span = barSpan(k);
    if (!span) break;
    const tolerance = (span.nt - span.t) / 2;
    let hit = null;
    for (const c of timeline) {
      if (c.start <= span.t + tolerance) hit = c.symbol;
      else break;
    }
    if (hit) chordsByBar.set(k, hit);
  }
  const firstByBar = /* @__PURE__ */ new Map();
  for (const o of attachables) {
    const k = atBar(beatOf(o.t));
    const stored = firstByBar.get(k);
    if (!stored) {
      firstByBar.set(k, o);
      continue;
    }
    if (isRestTemporal(temporalOf(stored.ast)) && !isRestTemporal(temporalOf(o.ast))) firstByBar.set(k, o);
  }
  const sites = scanCallSites(source);
  const chordSites = sites.filter((s) => isChordCall(source, s));
  const useSugar = input.sugar ?? sourceUsesSugar(source);
  const baseKey = keyOfScript(source);
  const genBarStart = (i) => {
    if (!lab) return void 0;
    const last = lab[lab.length - 1];
    const span = lab.length > 1 ? last - lab[lab.length - 2] : 0;
    if (grid.headExtra > 0) {
      if (i < lab.length) return lab[i];
      return last + (i - lab.length + 1) * span;
    }
    if (grid.pickupBar ? i <= lab.length : i < lab.length) return grid.barStart(i);
    return last + (i - lab.length + (grid.pickupBar ? 0 : 1)) * span;
  };
  const labKeyRows = (() => {
    if (!input.keySegs || !lab) return null;
    const rows = [];
    for (const e of input.keySegs) {
      if (!Number.isFinite(e.start) || !e.key) continue;
      let start = e.start;
      for (let i = 0; i <= abcEnd; i += 1) {
        const b = genBarStart(i);
        if (b !== void 0 && Math.abs(b - start) <= 0.05) {
          start = b;
          break;
        }
      }
      rows.push({ start, key: e.key });
    }
    rows.sort((a, b) => a.start - b.start);
    return rows.length > 0 ? rows : null;
  })();
  const keyRows = [];
  const hostBeat = (offset) => {
    let beat = -1;
    for (const o of attachables) {
      if (o.ast.sourceSpan.start <= offset) beat = beatOf(o.t);
      else break;
    }
    return beat;
  };
  for (const s of sites) {
    if (!inBlock(s.start)) continue;
    const first = s.args.length > 0 ? s.args[0].text : "";
    const isMod = s.name === "mod";
    const name = isMod ? (/转([A-G][#b]?)调/.exec(quotedText(first)) ?? /1=([A-G][#b]?)/.exec(quotedText(first)))?.[1] : s.name === "key" ? /^\s*([A-G][#b]?)\d/.exec(first)?.[1] : null;
    if (!name) continue;
    const bar = barAtOffset(s.start);
    const beat = hostBeat(s.start);
    keyRows.push({
      at: beat >= 0 ? beatSec(beat) : beatSec(startBeat(bar)),
      bar,
      key: parseKey(name, []),
      fromMod: isMod
    });
  }
  const modBars = new Set(keyRows.filter((r) => r.fromMod).map((r) => r.bar));
  keyRows.sort((a, b) => a.at - b.at || (a.fromMod === b.fromMod ? 0 : a.fromMod ? 1 : -1) || a.bar - b.bar);
  const rowsAt = keyRows.filter((r) => r.fromMod || !modBars.has(r.bar));
  const keyAt = (bar) => {
    if (labKeyRows) {
      const t2 = genBarStart(abcAt(bar));
      if (t2 !== void 0) {
        let hit = labKeyRows[0].key;
        for (const r of labKeyRows) if (r.start <= t2) hit = r.key;
        return hit;
      }
    }
    let key = baseKey;
    const t = beatSec(startBeat(bar));
    for (const r of rowsAt) {
      if (r.at > t + 1e-9) break;
      key = r.key;
    }
    return key;
  };
  const edits = [];
  const rewrittenHosts = /* @__PURE__ */ new Map();
  let attached = 0;
  let dropped = 0;
  const wrappersAround = (tokenStart, tokenEnd) => sites.filter((s) => (s.name === "up" || s.name === "down") && s.args.length > 0 && s.args[0].text.startsWith("{") && s.args[0].from <= tokenStart && tokenEnd <= s.args[0].to).sort((a, b) => b.start - a.start);
  for (const [bar, symbol] of [...chordsByBar.entries()].sort((a, b) => b[0] - a[0])) {
    const obj = firstByBar.get(bar);
    if (!obj) {
      chordsByBar.delete(bar);
      dropped += 1;
      continue;
    }
    const note = temporalOf(obj.ast);
    const chordKey = keyAt(bar);
    const chordText = annotation("chord", chordKey ? respellChordSymbol(symbol, chordKey) : symbol, useSugar);
    const tokenEnd = extendTokenEnd(source, note.sourceSpan.end);
    const around = wrappersAround(note.sourceSpan.start, tokenEnd);
    const up = around.find((s) => s.name === "up");
    if (up) {
      const keep = up.args.slice(1).filter((a) => !chordSites.some((c) => c.start >= a.from && c.start < a.to));
      const rebuilt = `, ${chordText}` + (keep.length > 0 ? `, ${keep.map((a) => source.slice(a.from, a.to)).join(", ")}` : "") + ")";
      edits.push({ at: up.args[0].to, del: up.close + 1 - up.args[0].to, text: rebuilt });
      rewrittenHosts.set(up.start, up);
    } else {
      const holder = around[0]?.args[0];
      const from = holder?.from ?? note.sourceSpan.start;
      const to = holder ? holder.to : tokenEnd;
      edits.push({ at: from, del: to - from, text: `@up({${source.slice(from, to)}}, ${chordText})` });
    }
    attached += 1;
  }
  const insideRewritten = (c) => [...rewrittenHosts.values()].some((h) => c.start > h.start && c.start < h.close);
  const stripOne = (from, to) => edits.push({ at: from, del: to - from, text: "" });
  for (const c of chordSites) {
    if (insideRewritten(c)) continue;
    const before2 = source.slice(Math.max(0, c.start - 2), c.start);
    const after2 = source.slice(c.close + 1, c.close + 3);
    if (before2 === ", ") stripOne(c.start - 2, c.close + 1);
    else if (after2 === ", ") stripOne(c.start, c.close + 3);
    else stripOne(c.start, c.close + 1);
  }
  const merged = mergeEdits(edits);
  const built = applyEdits(source, merged);
  const report = {
    voice: target?.name ?? "",
    anchor: grid.lab ? "downbeat" : "tempo",
    bars: barLines.length,
    planned: chordsByBar.size,
    attached,
    existing: chordSites.length,
    dropped,
    warnings: !grid.lab && timeline.length > 0 ? [`\u6CA1\u6709\u53EF\u7528\u7684 downbeat.lab\uFF0C\u5C0F\u8282\u6309\u8C31\u9762\u901F\u5EA6\u6298\u7B97\uFF08${barLines.length} \u5C0F\u8282\uFF09\uFF0C\u548C\u5F26\u53EF\u80FD\u4E0E\u97F3\u9891\u5DEE\u51E0\u5C0F\u8282`] : []
  };
  if (built === source) return { source, ok: true, edits: [], report };
  let checked;
  try {
    checked = compileScore3(built, { functions: pluginFunctions });
  } catch (e) {
    return fail(`\u6302\u5B8C\u548C\u5F26\u7F16\u8BD1\u4E0D\u8FC7\uFF08${String(e?.message ?? e).slice(0, 120)}\uFF09\uFF0C\u5DF2\u6309\u539F\u6837\u4EA4\u56DE`);
  }
  const count = (c) => ({
    bars: layoutNodes(c).filter((o) => o.ast?.constructor?.name === "BarNode").length,
    notes: layoutNodes(c).filter((o) => o.ast && temporalOf(o.ast)).length
  });
  const before = count(compiled);
  const after = count(checked);
  if (before.bars !== after.bars || before.notes !== after.notes) {
    return fail(`\u6539\u5199\u540E\u5C0F\u8282\u7EBF\u6216\u97F3\u7B26\u6570\u53D8\u4E86\uFF08\u5C0F\u8282 ${before.bars}\u2192${after.bars}\u3001\u97F3\u7B26 ${before.notes}\u2192${after.notes}\uFF09\uFF0C\u5DF2\u6309\u539F\u6837\u4EA4\u56DE`);
  }
  return { source: built, ok: true, edits: merged, report };
}
function parseKeySegLab(text) {
  const out = [];
  for (const e of parseLabRows(text)) {
    const name = keyToAbc(e);
    if (name && Number.isFinite(e.start)) out.push({ start: e.start, key: parseKey(name, []) });
  }
  return out;
}
export {
  attachChords,
  fromChorded,
  parseChordLab,
  parseKeySegLab
};

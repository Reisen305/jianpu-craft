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
var MODULATION = /^(?:1=[#b]?[A-G]|转[#b]?[A-G]调)$/;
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
function splitArgs(source, open, close) {
  return splitArgRanges(source, open, close).map((a) => a.text);
}
function hasSizeArg(args) {
  if (args.some((a) => /^size\s*=/.test(a))) return true;
  return args.length >= 2 && args[1] !== void 0 && !/^\w+\s*=/.test(args[1]);
}
function unquote(literal) {
  if (!/^".*"$/.test(literal)) return null;
  try {
    return JSON.parse(literal);
  } catch {
    return null;
  }
}
function applyEdits(source, edits) {
  if (edits.length === 0) return source;
  const sorted = [...edits].sort((a, b) => b.start - a.start);
  let out = source;
  for (const e of sorted) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}
function expandSugar(source) {
  const edits = [];
  const nonPortable = [];
  let expanded = 0;
  const lineOf = (at) => source.slice(0, at).split("\n").length;
  for (const call of scanCalls(source)) {
    const def = BY_NAME.get(call.name);
    if (!def) {
      if (!builtinFunctionNames.has(call.name) && !sugarFunctionNames.has(call.name)) {
        nonPortable.push(`\u7B2C ${lineOf(call.start)} \u884C @${call.name}(...)`);
      }
      continue;
    }
    const args = splitArgs(source, call.open, call.close);
    if (!hasSizeArg(args)) args.splice(1, 0, `size=${def.size}`);
    edits.push({ start: call.start, end: call.close + 1, text: `@text(${args.join(", ")})` });
    expanded += 1;
  }
  return { source: applyEdits(source, edits), expanded, nonPortable };
}
function contractSugar(source) {
  const edits = [];
  let contracted = 0;
  for (const call of scanCalls(source)) {
    if (call.name !== "text") continue;
    const args = splitArgs(source, call.open, call.close);
    const text = args.length > 0 ? unquote(args[0]) : null;
    if (text === null) continue;
    const sizeArg = args.find((a) => /^size\s*=/.test(a));
    if (!sizeArg) continue;
    const def = BY_SIZE.get(sizeArg.replace(/^size\s*=\s*/, "").trim());
    if (!def) continue;
    const rest = args.filter((a) => a !== sizeArg);
    if (rest.slice(1).some((a) => !/^\w+\s*=/.test(a))) continue;
    const name = def.kind === "sec" && MODULATION.test(text) ? "mod" : def.names[0];
    edits.push({
      start: call.start,
      end: call.close + 1,
      text: `@${name}(${rest.join(", ")})`
    });
    contracted += 1;
  }
  return { source: applyEdits(source, edits), contracted };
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
function isRubyCall(call) {
  const def = BY_NAME.get(call.name);
  if (def) return def.kind === "ruby";
  if (call.name !== "text" || call.args.length < 2) return false;
  const sizeArg = call.args.find((a) => /^size\s*=/.test(a.text));
  if (!sizeArg || sizeArg.text.replace(/^size\s*=\s*/, "").trim() !== RUBY_SIZE) return false;
  return /^".*"$/.test(call.args[0].text);
}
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
function braceInner(source, open, close) {
  let i = open + 1;
  while (i < close && isSpace(source[i])) i += 1;
  if (source[i] !== "{") return null;
  let depth = 0;
  let q = false;
  let esc = false;
  for (let p = i; p < close; p += 1) {
    const c = source[p];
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
    if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (depth === 0) return [i + 1, p];
    }
  }
  return null;
}
function stripSpan(source, from, to) {
  let out = "";
  let i = from;
  while (i < to) {
    const ch = source[i];
    if (ch === "%") break;
    if (ch === '"') {
      let j2 = i + 1;
      let esc = false;
      while (j2 < to) {
        const c = source[j2];
        if (esc) esc = false;
        else if (c === "\\") esc = true;
        else if (c === '"') {
          j2 += 1;
          break;
        }
        j2 += 1;
      }
      out += source.slice(i, j2);
      i = j2;
      continue;
    }
    if (ch !== "@") {
      out += ch;
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j < to && !' 	\r\n(){}[],"'.includes(source[j])) j += 1;
    const name = source.slice(i + 1, j);
    let k = j;
    while (k < to && isSpace(source[k])) k += 1;
    if (!name || source[k] !== "(") {
      out += source.slice(i, j);
      i = j;
      continue;
    }
    const close = matchParen(source, k);
    if (close < 0 || close >= to) {
      out += source.slice(i, j);
      i = j;
      continue;
    }
    if (ANNOTATION_NAMES.has(name)) {
      i = close + 1;
      continue;
    }
    if (name === "up" || name === "down") {
      const inner = braceInner(source, k, close);
      if (inner) {
        out += stripSpan(source, inner[0], inner[1]);
        i = close + 1;
        continue;
      }
    }
    out += `@${name}(` + stripSpan(source, k + 1, close) + ")";
    i = close + 1;
  }
  return out;
}
function stripAnnotationMarks(line) {
  return stripSpan(line, 0, line.length);
}
function noteOnlyText(line) {
  return stripAnnotationMarks(line).replace(/@(?:key|meter|br|tie)\([^)]*\)/g, "").replace(/\|/g, "").replace(/\s+/g, " ").trim();
}
export {
  SUGARS,
  annotation,
  builtinFunctionNames,
  contractSugar,
  expandSugar,
  extendTokenEnd,
  isChordCall,
  isRubyCall,
  noteOnlyText,
  scanCallSites,
  sourceUsesSugar,
  splitArgRanges,
  stripAnnotationMarks,
  sugarFunctionNames
};

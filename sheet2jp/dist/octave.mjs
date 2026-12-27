// src/octave.ts
import { compileScore } from "jpfun";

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
var CHORD_SIZE = SUGARS.find((s) => s.kind === "chord")?.size ?? "0.62em";
var RUBY_SIZE = SUGARS.find((s) => s.kind === "ruby")?.size ?? "0.55em";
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

// src/octave.ts
var TRAILING_MARKS = /^([^,']*)([,']*)$/;
function marksFor(octave) {
  return octave > 0 ? "'".repeat(octave) : ",".repeat(-octave);
}
function isNoteNode(node) {
  const degree = Number(node?.name);
  return node?.constructor?.name === "NoteTemporalNode" && Number.isInteger(degree) && degree >= 1 && degree <= 7;
}
function shiftOctaveInSource(source, octaves, range) {
  if (!Number.isInteger(octaves) || octaves === 0) {
    return { source, count: 0, error: "\u516B\u5EA6\u504F\u79FB\u5FC5\u987B\u662F\u975E\u96F6\u6574\u6570" };
  }
  if (range) {
    if (!Number.isInteger(range.start) || !Number.isInteger(range.end)) {
      return { source, count: 0, error: "\u9009\u533A\u8303\u56F4\u5FC5\u987B\u662F\u6574\u6570" };
    }
    if (range.start < 0 || range.end < range.start || range.end > source.length) {
      return { source, count: 0, error: "\u9009\u533A\u8303\u56F4\u8D85\u51FA\u811A\u672C\u957F\u5EA6" };
    }
    if (range.start === range.end) {
      return { source, count: 0, range: { ...range } };
    }
  }
  let score;
  try {
    score = compileScore(source, { functions: pluginFunctions });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { source, count: 0, error: `\u811A\u672C\u7F16\u8BD1\u5931\u8D25\uFF1A${msg}` };
  }
  const edits = [];
  const seen = /* @__PURE__ */ new Set();
  const walk = (node) => {
    if (!node || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (isNoteNode(node)) {
      const span = node.ast?.sourceSpan;
      const start = Number(span?.start);
      const end = Number(span?.end);
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        const selected = !range || end > range.start && start < range.end;
        const token = source.slice(start, end);
        const m = TRAILING_MARKS.exec(token);
        if (selected && m) {
          const octave = Math.round(Number(node.octave) || 0) + octaves;
          edits.push({ start, end, text: m[1] + marksFor(octave) });
        }
      }
    }
    for (const key of Object.keys(node)) {
      if (key === "ast" || key === "parent" || key === "track") continue;
      const value = node[key];
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === "object") walk(value);
    }
  };
  walk(score);
  const uniq = /* @__PURE__ */ new Map();
  for (const e of edits) uniq.set(e.start, e);
  const list = [...uniq.values()].sort((a, b) => a.start - b.start);
  let out = "";
  let cursor = 0;
  for (const e of list) {
    out += source.slice(cursor, e.start) + e.text;
    cursor = e.end;
  }
  out += source.slice(cursor);
  let mappedRange;
  if (range) {
    const mapBoundary = (pos, side) => {
      let delta = 0;
      for (const e of list) {
        if (e.end <= pos) {
          delta += e.text.length - (e.end - e.start);
        } else if (e.start < pos) {
          return side === "start" ? e.start + delta : e.start + delta + e.text.length;
        } else {
          break;
        }
      }
      return pos + delta;
    };
    mappedRange = { start: mapBoundary(range.start, "start"), end: mapBoundary(range.end, "end") };
  }
  return { source: out, count: list.length, ...mappedRange ? { range: mappedRange } : {} };
}
export {
  shiftOctaveInSource
};

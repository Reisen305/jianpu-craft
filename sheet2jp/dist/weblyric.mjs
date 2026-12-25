// src/weblyric.ts
import { compileScore as compileScore2, ErrorDiagnostic } from "jpfun";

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
      const sub = Math.min(n - 1, Math.floor(beat / barEnds[0] * n));
      const bStart = barEnds[0] * sub / n;
      const bEnd = barEnds[0] * (sub + 1) / n;
      const s02 = lab[sub], s12 = lab[sub + 1];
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

// src/lyrics.ts
var TIME_TAG = /\[(\d+):(\d+(?:\.\d+)?)\]/g;
var WORD_TAG = /<\d+:\d+(?:\.\d+)?>/g;
var BRACKET = /\[[^\]]*\]/g;
var KANA = /[ぁ-んァ-ヶ]/;
var KANJI = /[\u3400-\u9fff々]/;
var KANA_MORA = /[ぁ-んァ-ヶー]/;
var SMALL_KANA = /[ぁぃぅぇぉゃゅょゎァィゥェォャュョヮ]/;
var READING = /^[\sぁ-んァ-ヶー・、，,]+$/;
var DECOR_CHAR = /[　、。！？・｜〜～~—―…;；:：“”「」『』]/;
var WORD_CHAR = /[A-Za-z0-9]/;
var isWordChar = (ch) => ch.charCodeAt(0) < 128 || ch === "\u2019";
function foldDakuten(text) {
  return text.replace(/([\u3041-\u30ff])([\u3099\u309a\uff9e\uff9f])/g, (_, kana, mark) => {
    const combining = mark === "\u309A" || mark === "\uFF9F" ? "\u309A" : "\u3099";
    const composed = (kana + combining).normalize("NFC");
    return composed.length === 1 ? composed : kana;
  });
}
function splitSlots(text) {
  const slots = [];
  let run = "";
  const flush = () => {
    for (const word of run.split(/\s+/)) {
      if (word) slots.push(...word.split(/(?<=-)/));
    }
    run = "";
  };
  for (const ch of text) {
    if (isWordChar(ch)) run += ch;
    else {
      flush();
      slots.push(ch);
    }
  }
  flush();
  return slots;
}
function extractFurigana(raw) {
  let text = "";
  const weights = [];
  const readings = [];
  let has = false;
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === "(" || ch === "\uFF08") {
      const close = raw.indexOf(ch === "(" ? ")" : "\uFF09", i + 1);
      if (close < 0) {
        text += ch;
        weights.push(1);
        readings.push(void 0);
        i += 1;
        continue;
      }
      const reading = raw.slice(i + 1, close);
      let start = text.length;
      while (start > 0 && KANJI.test(text[start - 1])) start -= 1;
      if (start < text.length && READING.test(reading) && KANA_MORA.test(reading)) {
        has = true;
        readings[start] = reading.trim();
        const k = text.length - start;
        const mora = moraCount(reading);
        const extra = Math.max(0, mora - k);
        for (let q = 0; q < k; q += 1) weights[start + q] = 1;
        for (let q = 0; q < extra; q += 1) weights[start + k - 1 - q % k] += 1;
      }
      i = close + 1;
      continue;
    }
    text += ch;
    weights.push(1);
    readings.push(void 0);
    i += 1;
  }
  return { text, weights, readings, has };
}
function moraCount(reading) {
  let n = 0;
  for (const ch of reading) {
    if (SMALL_KANA.test(ch)) continue;
    if (KANA_MORA.test(ch)) n += 1;
  }
  return Math.max(1, n);
}
function syllables(word) {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return 1;
  const groups = w.match(/[aeiouy]+/g)?.length ?? 0;
  let n = groups;
  if (n > 1 && /e$/.test(w) && !/[^aeiouy]le$/.test(w) && !/[aeiouy]e$/.test(w)) n -= 1;
  return Math.max(1, n);
}
function syllabify(word) {
  const groups = [];
  for (let i = 0; i < word.length; i += 1) {
    if (!/[aeiouy]/i.test(word[i])) continue;
    if (i > 0 && /[aeiouy]/i.test(word[i - 1])) groups[groups.length - 1].end = i + 1;
    else groups.push({ start: i, end: i + 1 });
  }
  const target = syllables(word);
  if (groups.length === 0 || groups.length < target) return [word];
  const nuclei = groups.slice(0, target);
  const cuts = [];
  for (let k = 0; k + 1 < nuclei.length; k += 1) {
    const from = nuclei[k].end;
    const to = nuclei[k + 1].start;
    const pair = word.slice(Math.max(0, to - 2), to).toLowerCase();
    const keep = to - from <= 1 ? Math.min(1, to - from) : ONSET.test(pair) ? 2 : 1;
    cuts.push(to - keep);
  }
  const parts = [];
  let at = 0;
  for (const cut of cuts) {
    parts.push(word.slice(at, cut));
    at = cut;
  }
  parts.push(word.slice(at));
  return parts.every((p) => p.length > 0) && parts.length === target ? parts : [word];
}
var ONSET = /^(bl|br|ch|cl|cr|dr|fl|fr|gh|gl|gr|ph|pl|pr|sh|sl|sp|st|th|tr|tw|wh|qu)$/;
function splitMeasured(text, charWeights, japanese) {
  const slots = [];
  const weights = [];
  const stretch = [];
  const push = (slot, weight, canStretch) => {
    if (japanese && slot.length === 1 && SMALL_KANA.test(slot) && slots.length > 0 && KANA.test(slots[slots.length - 1])) {
      slots[slots.length - 1] += slot;
      return;
    }
    slots.push(slot);
    weights.push(Math.max(1, weight));
    stretch.push(canStretch);
  };
  let run = "";
  const flush = () => {
    for (const word of run.split(/\s+/)) {
      if (!word) continue;
      for (const part of word.split(/(?<=-)/)) {
        const syls = syllabify(part);
        for (let k = 0; k < syls.length; k += 1) {
          push(syls[k] + (syls.length > 1 && k + 1 < syls.length && !syls[k].endsWith("-") ? "-" : ""), 1, true);
        }
      }
    }
    run = "";
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (isWordChar(ch)) {
      run += ch;
      continue;
    }
    flush();
    const w = charWeights[i] ?? 1;
    push(ch, SMALL_KANA.test(ch) ? 1 : w, KANJI.test(ch));
  }
  flush();
  return { slots, weights, stretch };
}
function cleanMeasured(text, weights, readings) {
  let out = "";
  const ws = [];
  const rs = [];
  let space = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (DECOR_CHAR.test(ch)) continue;
    if (ch === "-" && !(WORD_CHAR.test(text[i - 1] ?? "") && WORD_CHAR.test(text[i + 1] ?? ""))) continue;
    if (/\s/.test(ch)) {
      if (!space) {
        out += " ";
        ws.push(1);
        rs.push(void 0);
        space = true;
      }
      continue;
    }
    out += ch;
    ws.push(weights[i] ?? 1);
    rs.push(readings?.[i]);
    space = false;
  }
  while (out.startsWith(" ")) {
    out = out.slice(1);
    ws.shift();
    rs.shift();
  }
  while (out.endsWith(" ")) {
    out = out.slice(0, -1);
    ws.pop();
    rs.pop();
  }
  return { text: out, weights: ws, readings: rs };
}
function splitKanaMorae(reading) {
  const out = [];
  for (const ch of reading) {
    if (SMALL_KANA.test(ch) && out.length > 0) out[out.length - 1] += ch;
    else if (KANA_MORA.test(ch)) out.push(ch);
  }
  return out.length > 0 ? out : [reading];
}
function kanaMeasured(text, readings) {
  const slots = [];
  const weights = [];
  const stretch = [];
  const ruby = [];
  const push = (slot, weight, canStretch, mark) => {
    if (slot.length === 1 && SMALL_KANA.test(slot) && slots.length > 0 && KANA.test(slots[slots.length - 1])) {
      slots[slots.length - 1] += slot;
      return;
    }
    slots.push(slot);
    weights.push(Math.max(1, weight));
    stretch.push(canStretch);
    ruby.push(mark);
  };
  let run = "";
  const flush = () => {
    for (const word of run.split(/\s+/)) {
      if (!word) continue;
      for (const part of word.split(/(?<=-)/)) {
        if (part) push(part, syllables(part), true);
      }
    }
    run = "";
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (isWordChar(ch)) {
      run += ch;
      continue;
    }
    flush();
    if (KANJI.test(ch)) {
      let j = i;
      while (j < text.length && KANJI.test(text[j])) j += 1;
      const marks = [...text.slice(i, j)];
      let reading;
      for (let q = i; q < j; q += 1) if (readings[q]) {
        reading = readings[q];
        break;
      }
      if (!reading) {
        for (const c of marks) push(c, 1, true);
        i = j - 1;
        continue;
      }
      const morae = splitKanaMorae(reading);
      if (marks.length <= morae.length) {
        const base = Math.floor(morae.length / marks.length);
        const extra = morae.length % marks.length;
        let m = 0;
        for (let c = 0; c < marks.length; c += 1) {
          const take = base + (c < extra ? 1 : 0);
          for (let k = 0; k < take; k += 1) push(morae[m + k], 1, false, k === 0 ? marks[c] : void 0);
          m += take;
        }
      } else {
        morae.forEach((mora, k) => push(mora, 1, false, k === 0 ? text.slice(i, j) : void 0));
      }
      i = j - 1;
      continue;
    }
    push(ch, 1, false);
  }
  flush();
  return { slots, weights, stretch, ruby };
}
var LRC_ENCODINGS = ["utf-8", "gbk", "gb18030", "big5", "euc-kr", "shift_jis"];
function decodeLrc(bytes) {
  let best = null;
  let bestBad = Number.POSITIVE_INFINITY;
  for (const encoding of LRC_ENCODINGS) {
    let text;
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes).replace(/^\uFEFF/, "");
    } catch {
      text = new TextDecoder(encoding).decode(bytes);
    }
    const bad = (text.match(/\uFFFD/g) ?? []).length;
    if (bad < bestBad) {
      bestBad = bad;
      best = text;
    }
  }
  return (best ?? new TextDecoder("utf-8").decode(bytes)).replace(/\uFFFD/g, "").replace(/^\uFEFF/, "");
}
var CREDIT_LEAD = /^[\s►▶▸●○◆◇■□★☆♪♫·・\-–—_|/／※]+/;
var CREDIT_ROLE = /^(作詞|作词|作歌|作曲|編曲|编曲|混縮|混缩|混音|母帶|母带|製作人|制作人|製作團隊|制作团队|製作公司|制作公司|製作組|制作组|製作|制作|監製|监制|出品人|出品|發行公司|发行公司|發行|发行|原曲|原唱|翻唱|調教|调教|錄音棚|录音棚|錄音師|录音师|錄音|录音|曲繪|曲绘|繪圖|绘图|後期|后期|配唱|演唱|和聲編寫|和声编写|和聲|和声|伴唱|伴奏|扒譜|扒谱|壓制|压制|剪輯|剪辑|編輯|编辑|美工|封面|翻譯|翻译|校對|校对|協力|协力|鳴謝|鸣谢|特別感謝|特别感谢|字幕|動畫|动画|視頻|视频|PV)/;
var CREDIT_AMBIG = /^(製作|制作|演唱|和聲|和声|伴唱|伴奏|視頻|视频|字幕|封面|美工|動畫|动画|PV)/;
var CREDIT_TAIL_VERB = /^[着了過过出起得地中里时時在是我你他她它也都就要會会不没沒很最更之语語]/;
var CREDIT_ART = /^(曲繪|曲绘|繪圖|绘图)$/;
var CREDIT_FIELD = /^(词|詞|曲|歌|唄|呗|唱|歌手|词曲|詞曲|演唱者)\s*[:：]/;
var CREDIT_CHAIN = /^(?:[词詞曲歌唄编編调調混縮缩]|作词|作曲|編曲|编曲|調教|调教)(?:\s*[/／、|，,·・]\s*(?:[词詞曲歌唄编編调調混縮缩]|作词|作曲|編曲|编曲|調教|调教|制作|製作))+\s*[:：]/;
var CREDIT_EN = /^(lyrics?|words|music|composer?|compose[rd]?|arrange[rd]?|arrangement|arranger|vocal|mixing|mixed|mastering|mastered|producer?|produced|publishers?|published|licen[cs]ed|guitar|bass|drums?|piano|strings|chorus|recording|recorded)\s*[:：]/i;
var CREDIT_UPLOADER = /^(?:by|credit|credits|upload(?:ed)?|uploader|edit(?:ed)?|editor|lrc\s*(?:by|make[rd]?)|qq|q群|微信群?)\s*[:：]/i;
var CREDIT_QQ = /^(?:qq|q群|qq群|微信号?|wechat)\s*[:：]?\s*\d{5,}\b/i;
var CREDIT_PLACEHOLDER = /^(?:[\s~～\-–—>»<«()（）[\]【】·・]*\s*(music|instrumental|inst\.?|off ?vocal|karaoke|间奏|間奏)\s*[\s~～\-–—>»<«()（）[\]【】·・.…!！]*|(end|fin|完|终|終)\.?)$/i;
var CREDIT_INSTRUMENTAL = /^[\p{P}\p{S}\s]*(?:(?:此|本|这|這|该|該)(?:首|曲|歌曲|首歌)[\p{P}\p{S}\s]*(?:为|為|是)?[\p{P}\p{S}\s]*)?(?:纯|純|轻|輕)(?:音乐|音樂)(?:[\p{P}\p{S}\s]*(?:[A-Za-z]{1,10})?[\p{P}\p{S}\s]*(?:敬请|敬請)?(?:请欣赏|請欣賞|请聆听|請聆聽))?[\p{P}\p{S}\s]*$/u;
var CREDIT_MADE = /(?:^|[\s/／|])(?:lrc|lyric|lyrics|歌词|歌詞)\s*制作/i;
var CREDIT_NAME_MADE = /^\S{1,16}(?:制作|製作)$/;
var CREDIT_THANKS_AUTH = /(?:感谢|感謝).*(?:授权|授權)/u;
var CREDIT_SYMBOL = /^[^\p{L}\p{N}]+$/u;
var CREDIT_INSTR = /^(吉他|贝斯|鼓|钢琴|弦乐|Guitar|Bass|Drums|Piano|Strings|Rap)/;
function isCreditLine(spaced, text) {
  if (CREDIT_SYMBOL.test(text)) return true;
  const lead = spaced.replace(CREDIT_LEAD, "");
  if (CREDIT_FIELD.test(lead) || CREDIT_CHAIN.test(lead) || CREDIT_EN.test(lead) || CREDIT_MADE.test(lead) || CREDIT_UPLOADER.test(lead) || CREDIT_QQ.test(lead) || CREDIT_PLACEHOLDER.test(lead) || CREDIT_INSTRUMENTAL.test(lead) || CREDIT_THANKS_AUTH.test(lead)) return true;
  const role = lead.match(CREDIT_ROLE)?.[0];
  if (role) {
    if (CREDIT_ART.test(role) && /^[\u3400-\u9fff]/.test(lead.slice(role.length))) return false;
    if (!CREDIT_AMBIG.test(role)) return true;
    const tail = lead.slice(role.length).replace(/^[\s:：/／·・,，]+/, "");
    if (!CREDIT_TAIL_VERB.test(tail)) return true;
  }
  return CREDIT_NAME_MADE.test(lead) && lead.length <= 24;
}
function readLrcMeta(source) {
  const meta = {};
  for (const raw of source.split(/\r?\n/)) {
    const m = raw.match(/^\s*\[([a-zA-Z#]+)\s*:\s*([^\]]*)\]\s*$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (value && !meta[key]) meta[key] = value;
  }
  return meta;
}
var metaSquash = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
function metaSquashIndexed(s) {
  let text = "";
  const at = [];
  for (let i = 0; i < s.length; i++) {
    const n = s[i].toLowerCase();
    if (/[\p{L}\p{N}]/u.test(n)) {
      text += n;
      at.push(i);
    }
  }
  return { text, at };
}
function isMetaHeaderLine(spaced, at, meta) {
  const raw = spaced.trim();
  const uploader = metaSquash(meta.by ?? "");
  const text = metaSquash(raw);
  if (!text) return false;
  if (uploader && uploader.length >= 2 && text === uploader) return true;
  if (!Number.isFinite(at) || at > 15) return false;
  const artist = metaSquash(meta.ar ?? "");
  const indexed = metaSquashIndexed(raw);
  const looksLikeHeader = (target) => {
    if (!target || target.length < 2) return false;
    if (text === target) return true;
    if (!indexed.text.startsWith(target)) return false;
    const rest = raw.slice(indexed.at[target.length] ?? raw.length).trim();
    if (!rest) return true;
    if (/^[（(\[【「『]/.test(rest)) return true;
    const tail = metaSquash(rest);
    if (tail.length <= 10 && /(?:插曲|主题曲|主題曲|片头曲|片頭曲|片尾曲|ost|ed|op|bgm|原声|原聲)$/i.test(tail)) return true;
    if (artist && tail === artist) return true;
    return false;
  };
  return looksLikeHeader(metaSquash(meta.ti ?? "")) || looksLikeHeader(metaSquash(meta.al ?? ""));
}
var LATIN_WORD = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g;
var COLUMN_SEP = /[,，;；|｜]/g;
var latinWords = (text) => (text.match(LATIN_WORD) ?? []).length;
var hanChars = (text) => (text.match(/[\u3400-\u9fff]/g) ?? []).length;
function latinColumnCut(text) {
  if (KANA.test(text)) return -1;
  if (latinWords(text) < 2 || hanChars(text) < 1) return -1;
  for (const m of text.matchAll(COLUMN_SEP)) {
    const head = text.slice(0, m.index ?? 0);
    const tail = text.slice((m.index ?? 0) + m[0].length);
    if (!tail.trim()) continue;
    if (latinWords(head) < 2 || hanChars(head) > 0) continue;
    if (hanChars(tail) < 1 || !isEchoOfHead(tail, head)) continue;
    return m.index ?? -1;
  }
  return -1;
}
function isEchoOfHead(tail, head) {
  const seen = new Set((head.match(LATIN_WORD) ?? []).map((w) => w.toLowerCase()));
  return (tail.match(LATIN_WORD) ?? []).every((w) => seen.has(w.toLowerCase()));
}
var ZH_TRANSLATION_HINT = /[这那们吗呢吧啊呀哦哟啦嘛呐么为会说还过没给让把被从对着里泪梦风阳阴谁时爱]/g;
function japaneseSpaceColumnEnabled(source) {
  let mixed = 0;
  let hits = 0;
  for (const raw of source.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(TIME_TAG)];
    if (stamps.length === 0) continue;
    const text = raw.replace(TIME_TAG, "").replace(WORD_TAG, "").replace(BRACKET, "").trim();
    if (!KANA.test(text) || /[\/／,，]/.test(text)) continue;
    for (const m of text.matchAll(/[ \t]{2,}/g)) {
      const head = text.slice(0, m.index ?? 0);
      const tail = text.slice((m.index ?? 0) + m[0].length).trim();
      if (!KANA.test(head) || !tail || KANA.test(tail) || hanChars(tail) < 1) continue;
      mixed += 1;
      if (new RegExp(ZH_TRANSLATION_HINT.source).test(tail)) hits += 1;
      break;
    }
  }
  return hits >= 2 && hits * 2 >= mixed;
}
function japaneseInlineCut(text, hasFurigana, useSpaceColumn) {
  const jpHead = (head) => KANA.test(head) || hasFurigana && KANJI.test(head);
  const translationTail = (tail) => {
    const t = tail.trim();
    return Boolean(t) && !KANA.test(t) && hanChars(t) > 0;
  };
  let best = -1;
  const consider = (cut) => {
    if (cut > 0 && (best < 0 || cut < best)) best = cut;
  };
  for (const m of text.matchAll(/[\/／]/g)) {
    const cut = m.index ?? -1;
    if (cut > 0 && jpHead(text.slice(0, cut)) && translationTail(text.slice(cut + 1))) consider(cut);
  }
  if (KANA.test(text)) {
    const comma = text.search(/[,，]/);
    if (comma > 0) {
      let useComma = best < 0;
      if (!useComma && comma < best) {
        const between = text.slice(comma + 1, best);
        const core = between.replace(/[\s\p{P}\p{S}]/gu, "");
        useComma = core === "" || !KANA.test(between) && new RegExp(ZH_TRANSLATION_HINT.source).test(core);
      }
      if (useComma) consider(comma);
    }
  }
  if (best >= 0) return best;
  if (useSpaceColumn) {
    for (const m of text.matchAll(/[ \t]{2,}/g)) {
      const cut = m.index ?? -1;
      if (cut > 0 && jpHead(text.slice(0, cut)) && translationTail(text.slice(cut + m[0].length))) return cut;
    }
  }
  return -1;
}
function latinColumnEnabled(lines) {
  let mixed = 0;
  let hits = 0;
  for (const text of lines) {
    if (latinWords(text) < 2 || hanChars(text) < 1) continue;
    mixed += 1;
    if (latinColumnCut(text) >= 0) hits += 1;
  }
  return hits >= 3 && hits * 2 >= mixed;
}
function dropTranslations(lines) {
  const rank = (text) => KANA.test(text) ? 0 : KANJI.test(text) ? 2 : /[A-Za-z]/.test(text) ? 1 : 2;
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    let j = i + 1;
    while (j < lines.length && lines[j].start === lines[i].start) j += 1;
    const group = lines.slice(i, j).filter((line, k, all) => all.findIndex((x) => x.text === line.text) === k);
    i = j - 1;
    const ranks = group.map((line) => rank(line.text));
    if (new Set(ranks).size === 1) {
      out.push(...group);
      continue;
    }
    out.push(group[ranks.indexOf(Math.min(...ranks))]);
  }
  return out;
}
function parseKanaLab(source) {
  const out = /* @__PURE__ */ new Map();
  for (const raw of source.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(TIME_TAG)];
    if (stamps.length === 0) continue;
    const body = raw.replace(TIME_TAG, "").replace(/#.*$/, "").trim();
    if (!body) continue;
    const fields = body.split(/\s+/).filter(Boolean);
    if (fields.length === 0) continue;
    for (const m of stamps) {
      const start = Number(m[1]) * 60 + Number(m[2]);
      if (Number.isFinite(start)) out.set(Math.round(start * 100), fields);
    }
  }
  return out;
}
var SPEAKER_PREFIX = /^\s*([^\[\]\d]{1,14}?)\s*[：:]\s*(.+)$/;
var SPEAKER_BRACKET = /^\s*【([^\d【】]{1,14}?)】\s*(.+)$/;
var SPEAKER_REPEAT = 3;
var speakerKey = (s) => s.replace(/[^\p{L}\p{N}]/gu, "");
var isSpeakerChar = (ch) => /[\p{L}\p{N}]/u.test(ch);
var isSpeakerTail = (ch) => /[\s\p{Pe}\p{Pf}]/u.test(ch);
function speakerCut(text, key) {
  let i = 0;
  for (const ch of key) {
    while (i < text.length && !isSpeakerChar(text[i])) i += 1;
    if (text[i] !== ch) return -1;
    i += 1;
  }
  while (i < text.length && isSpeakerTail(text[i])) i += 1;
  return i;
}
function parseLrc(source, readings) {
  const pending = [];
  const speakers = /* @__PURE__ */ new Map();
  const meta = readLrcMeta(source);
  const metaStarts = /* @__PURE__ */ new Set();
  const useSpaceColumn = japaneseSpaceColumnEnabled(source);
  for (const raw of source.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(TIME_TAG)];
    if (stamps.length === 0) continue;
    const at = Math.min(...stamps.map((m) => Number(m[1]) * 60 + Number(m[2])).filter(Number.isFinite));
    const furi = extractFurigana(
      foldDakuten(raw.replace(TIME_TAG, "").replace(WORD_TAG, "").replace(BRACKET, ""))
    );
    const rawText = furi.text;
    const forCredit = rawText.replace(/\s+/g, " ").trim();
    const cleaned = cleanMeasured(rawText, furi.weights, furi.readings);
    let text = cleaned.text;
    if (!text) continue;
    if (isCreditLine(forCredit, text)) continue;
    if (isMetaHeaderLine(forCredit, at, meta)) {
      if (Number.isFinite(at)) metaStarts.add(at);
      continue;
    }
    let finalWeights = cleaned.weights;
    let finalReadings = cleaned.readings;
    const inlineCut = japaneseInlineCut(rawText, furi.has, useSpaceColumn);
    if (inlineCut > 0) {
      let cutText = rawText.slice(0, inlineCut);
      let cutWeights = furi.weights.slice(0, inlineCut);
      let cutReadings = furi.readings.slice(0, inlineCut);
      const close = rawText.slice(inlineCut).match(/^[,，]\s*([】」）)]+)/);
      if (close) {
        const start = inlineCut + close[0].length - close[1].length;
        const end = inlineCut + close[0].length;
        cutText += rawText.slice(start, end);
        cutWeights = [...cutWeights, ...furi.weights.slice(start, end)];
        cutReadings = [...cutReadings, ...furi.readings.slice(start, end)];
      }
      const cutCleaned = cleanMeasured(cutText, cutWeights, cutReadings);
      text = cutCleaned.text;
      finalWeights = cutCleaned.weights;
      finalReadings = cutCleaned.readings;
      if (!text) continue;
    }
    const instr = text.match(CREDIT_INSTR)?.[0];
    if (instr && !/[\u3040-\u30ff\u3400-\u9fff]/.test(text.slice(instr.length))) continue;
    let speaker = null;
    const speakerSource = inlineCut > 0 ? rawText.slice(0, inlineCut).replace(/\s+/g, " ").trim() : forCredit;
    const pm = speakerSource.match(SPEAKER_PREFIX) ?? speakerSource.match(SPEAKER_BRACKET);
    if (pm) {
      const key = speakerKey(pm[1]);
      if (key && speakerKey(pm[2]).length >= 2 && speakerCut(text, key) >= 0) {
        speaker = key;
        speakers.set(key, (speakers.get(key) ?? 0) + 1);
      }
    }
    for (const m of stamps) {
      const start = Number(m[1]) * 60 + Number(m[2]);
      if (!Number.isFinite(start)) continue;
      pending.push({ start, text, weights: finalWeights, charReadings: finalReadings, furigana: furi.has, speaker });
    }
  }
  const out = [];
  const useColumn = latinColumnEnabled(pending.map((p) => p.text));
  for (const p of pending) {
    if (metaStarts.has(p.start)) continue;
    let text = p.text;
    let weights = p.weights;
    let charReadings = p.charReadings;
    if (useColumn) {
      const cut = latinColumnCut(text);
      if (cut > 0) {
        text = text.slice(0, cut);
        weights = weights.slice(0, cut);
        charReadings = charReadings.slice(0, cut);
      }
    }
    if (p.speaker && (speakers.get(p.speaker) ?? 0) >= SPEAKER_REPEAT) {
      const cut = speakerCut(text, p.speaker);
      if (cut > 0) {
        text = text.slice(cut);
        weights = weights.slice(cut);
        charReadings = charReadings.slice(cut);
      }
      if (!text) continue;
    }
    const japanese = KANA.test(text) || p.furigana;
    const english = !/[\u3040-\u30ff\u3400-\u9fff]/.test(text) && /[A-Za-z]/.test(text);
    let measured = null;
    if (japanese) {
      const lineReadings = charReadings.slice();
      const external = readings?.get(Math.round(p.start * 100));
      if (external && external.length > 0) {
        let runIndex = 0;
        for (let i = 0; i < text.length; i += 1) {
          if (!KANJI.test(text[i])) continue;
          let j = i;
          while (j < text.length && KANJI.test(text[j])) j += 1;
          if (!lineReadings[i] && runIndex < external.length) lineReadings[i] = external[runIndex];
          runIndex += 1;
          i = j - 1;
        }
      }
      measured = kanaMeasured(text, lineReadings);
    }
    if (english) {
      measured = splitMeasured(text, weights, false);
    }
    const slots = measured ? measured.slots : splitSlots(text);
    const line = { start: p.start, text, slots };
    if (measured) {
      line.weights = measured.weights;
      line.stretch = measured.stretch;
      if (measured.ruby?.some(Boolean)) line.ruby = measured.ruby;
    }
    out.push(line);
  }
  return dropTranslations(out.sort((a, b) => a.start - b.start));
}
var LYRIC_SLOT_MIN_PX = 15.2;
var LYRIC_PX_PER_LATIN = 11.5;
var LYRIC_PX_PER_WIDE = 15.84;
var LYRIC_CONTENT_PX = 730;
var LYRIC_GAP_PX = 4;
var WIDE_CHAR = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/;
function lyricSlotWidthPx(slot) {
  const text = slot.replace(/@+$/, "").trim();
  if (!text || /^-+$/.test(text)) return LYRIC_SLOT_MIN_PX;
  let px = 0;
  for (const ch of text) {
    if (/[A-Za-z]/.test(ch)) px += LYRIC_PX_PER_LATIN;
    else if (WIDE_CHAR.test(ch)) px += LYRIC_PX_PER_WIDE;
    else px += 4;
  }
  return Math.max(LYRIC_SLOT_MIN_PX, px);
}
function lyricColumnNeedPx(slots) {
  let need = 0;
  for (let i = 0; i < slots.length; i += 1) {
    const a = lyricSlotWidthPx(slots[i]);
    const b = i + 1 < slots.length ? lyricSlotWidthPx(slots[i + 1]) : a;
    if (Math.max(a, b) <= LYRIC_PX_PER_WIDE + LYRIC_GAP_PX) continue;
    need = Math.max(need, (a + b) / 2);
  }
  return need + LYRIC_GAP_PX;
}
function lyricRowFits(slots) {
  if (slots.length === 0) return true;
  return LYRIC_CONTENT_PX / slots.length >= lyricColumnNeedPx(slots);
}
function renderLyricLine(slots) {
  return slots.map((slot) => `{${slot.replace(/[\\}]/g, (c) => "\\" + c)}}`).join(" ");
}
function slotsFromFragment(fragment) {
  const out = [];
  for (const m of fragment.matchAll(/\{((?:[^}\\]|\\.)*)\}/g)) {
    const text = m[1].replace(/\\([\\}])/g, "$1");
    out.push(text.replace(/@+$/, ""));
  }
  return out;
}
var LYRIC_OPENING_PUNCTUATION = new Set("\uFF08([\uFF3B\uFF5B\u3008\u300A\u300C\u300E\u3010\u3014\u3016\u3018\u301A\u2018\u201C");
var LYRIC_SILENT_PUNCTUATION = /* @__PURE__ */ new Set([
  ...LYRIC_OPENING_PUNCTUATION,
  ...`\uFF0C\u3002\uFF01\uFF1F\uFF1B\uFF1A\u3001,.!?;:\uFF09)]\uFF3D\uFF5D\u3009\u300B\u300D\u300F\u3011\u3015\u3017\u3019\u301B\u2019\u201D"'\u2026\u2014\u2013`
]);
function lyricStatementHead(line) {
  const m = /^[ \t]*L(?:\([^)]*\))?:[ \t]*/.exec(line);
  return m ? m[0].length : 0;
}
function lyricSlotSpans(fragment) {
  const out = [];
  let token = "";
  let tokenStart = 0, tokenEnd = 0;
  let prefix = "";
  let prefixStart = 0, prefixEnd = 0;
  const pushSlot = (text, start, end) => {
    out.push({ text: prefix + text, start: prefix ? prefixStart : start, end });
    prefix = "";
  };
  const pushToken = () => {
    if (token) pushSlot(token, tokenStart, tokenEnd);
    token = "";
  };
  const addToToken = (i, ch) => {
    if (!token) tokenStart = i;
    token += ch;
    tokenEnd = i + ch.length;
  };
  const addPrefix = (i, ch) => {
    if (!prefix) prefixStart = i;
    prefix += ch;
    prefixEnd = i + ch.length;
  };
  for (let i = lyricStatementHead(fragment); i < fragment.length; i += 1) {
    const ch = String.fromCodePoint(fragment.codePointAt(i));
    i += ch.length - 1;
    const next = i + 1 < fragment.length ? fragment[i + 1] : "";
    if (ch === "\\" && /[\\{}@-]/.test(next)) {
      addToToken(i, fragment[++i]);
    } else if (ch === "{") {
      let close = i + 1;
      let grouped = "";
      const fromEscape = [];
      for (; close < fragment.length && fragment[close] !== "}"; close += 1) {
        if (fragment[close] === "\\" && /[\\{}@-]/.test(fragment[close + 1] ?? "")) {
          grouped += fragment[++close];
          fromEscape.push(true);
        } else {
          grouped += fragment[close];
          fromEscape.push(false);
        }
      }
      if (close < fragment.length) {
        pushToken();
        let body = grouped.length;
        while (body > 0 && grouped[body - 1] === "@" && !fromEscape[body - 1]) body -= 1;
        pushSlot(grouped.slice(0, body), i, close + 1);
        i = close;
      } else {
        addToToken(i, ch);
      }
    } else if (/\s/.test(ch)) {
      pushToken();
    } else if (ch === "-") {
      addToToken(i, ch);
      if (token.length > 1) pushToken();
    } else if (ch === "@") {
      if (token) {
        addToToken(i, ch);
        pushToken();
      }
      out.push({ text: "", start: i, end: i + 1 });
    } else if (LYRIC_OPENING_PUNCTUATION.has(ch)) {
      pushToken();
      addPrefix(i, ch);
    } else if (LYRIC_SILENT_PUNCTUATION.has(ch)) {
      const last = out[out.length - 1];
      if (token) addToToken(i, ch);
      else if (prefix || !last || last.text === "") addPrefix(i, ch);
      else {
        last.text += ch;
        last.end = i + 1;
      }
    } else if (ch.charCodeAt(0) > 127) {
      pushToken();
      pushSlot(ch, i, i + ch.length);
    } else {
      addToToken(i, ch);
    }
  }
  pushToken();
  if (prefix) {
    const last = out[out.length - 1];
    if (last && last.text !== "") {
      last.text += prefix;
      last.end = prefixEnd;
    } else {
      out.push({ text: prefix, start: prefixStart, end: prefixEnd });
    }
  }
  return out;
}
var lyricLineKey = (line) => `${Math.round(line.start * 100)}|${line.text}`;
var lettersOnly = (s) => [...s].filter((ch) => /[\p{L}\p{N}]/u.test(ch)).join("").toLowerCase();
var inOrder = (needle, hay) => {
  let i = 0;
  for (const ch of hay) if (ch === needle[i]) i += 1;
  return i === needle.length;
};
function attachAudioDeltas(rows, detail) {
  if (!detail || detail.length === 0) return rows.map(() => null);
  return rows.map((r) => {
    const mine = lettersOnly(r.text);
    if (!mine) return null;
    const key = Math.round(r.start * 100);
    let best = null;
    for (const d2 of detail) {
      const gap = Math.abs(Math.round(d2.stamp * 100) - key);
      if (gap > 2) continue;
      const theirs = lettersOnly(d2.text);
      if (!theirs || !(inOrder(mine, theirs) || inOrder(theirs, mine))) continue;
      if (!best || gap < best.gap) best = { row: d2, gap };
    }
    if (!best) return null;
    const d = best.row;
    return {
      delta: d.delta,
      audio: d.audio,
      audioEnd: typeof d.audioEnd === "number" ? d.audioEnd : null,
      stamp: d.stamp,
      usable: d.usable !== false,
      why: d.why ?? "",
      block: d.block ?? "",
      conf: typeof d.conf === "number" ? d.conf : null
    };
  });
}
var sameLength = (list, n) => Array.isArray(list) && list.length === n;
function parseLyricModes(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  const lines = data?.lines ?? data;
  if (!lines || typeof lines !== "object" || Array.isArray(lines)) return {};
  const out = {};
  for (const [key, value] of Object.entries(lines)) {
    if (!value || typeof value !== "object") continue;
    if (value.mode === "skip") {
      out[key] = { mode: "skip" };
      continue;
    }
    if (value.mode !== "fixed" || !Array.isArray(value.slots) || value.slots.length === 0) continue;
    if (!value.slots.every((s) => typeof s === "string")) continue;
    const mode = { mode: "fixed", slots: value.slots.slice() };
    const n = value.slots.length;
    if (sameLength(value.weights, n) && value.weights.every((w) => typeof w === "number" && Number.isFinite(w)))
      mode.weights = value.weights.slice();
    if (sameLength(value.stretch, n) && value.stretch.every((s) => typeof s === "boolean"))
      mode.stretch = value.stretch.slice();
    if (sameLength(value.ruby, n) && value.ruby.every((s) => s === null || typeof s === "string"))
      mode.ruby = value.ruby.slice();
    out[key] = mode;
  }
  return out;
}
function applyLineModes(lines, modes) {
  if (!modes) return lines;
  const out = [];
  for (const line of lines) {
    const mode = modes[lyricLineKey(line)];
    if (!mode) {
      out.push(line);
      continue;
    }
    if (mode.mode === "skip") continue;
    if (mode.mode === "fixed" && mode.slots && mode.slots.length > 0) {
      const next = { start: line.start, text: line.text, slots: mode.slots.slice() };
      const n = mode.slots.length;
      if (mode.weights && mode.weights.length === n) next.weights = mode.weights.slice();
      if (mode.stretch && mode.stretch.length === n) next.stretch = mode.stretch.slice();
      if (mode.ruby && mode.ruby.length === n) {
        const ruby = mode.ruby.map((s) => s ?? void 0);
        if (ruby.some(Boolean)) next.ruby = ruby;
      }
      out.push(next);
      continue;
    }
    out.push(line);
  }
  return out;
}
var L_SLOT_TOKEN = /\{([^}]*)\}/g;
function importLyricLines(source, lrc, kana) {
  const modes = {};
  const fail = (reason) => ({ ok: false, reason, modes, lines: 0, merged: 0, unaligned: 0, skipped: 0 });
  const row = source.match(/^\s*L[(\s:].*$/m);
  if (!row) return fail("\u8C31\u9762\u91CC\u6CA1\u6709 L: \u6B4C\u8BCD\u884C");
  const tokens = [...row[0].matchAll(L_SLOT_TOKEN)].map((x) => x[1].trim());
  if (tokens.length === 0) return fail("L: \u884C\u91CC\u6CA1\u6709 {\u2026} \u69FD");
  const parsed = lrc.trim() ? parseLrc(lrc, kana && kana.trim() ? parseKanaLab(kana) : void 0) : [];
  if (parsed.length === 0) return fail("\u6B4C\u8BCD\u6587\u4EF6\u91CC\u6CA1\u6709\u5E26\u65F6\u95F4\u6233\u7684\u884C");
  const lineChars = parsed.map((line) => line.slots.join(""));
  const cores = tokens.map((t) => t.replace(/[@-]+$/, ""));
  const N = tokens.length;
  const M = parsed.length;
  const alignLen = (want, got) => {
    let i = 0;
    let j = 0;
    let match = 0;
    while (i < want.length && j < got.length) {
      if (want[i] === got[j]) {
        match += 1;
        i += 1;
        j += 1;
        continue;
      }
      let di = -1;
      let dj = -1;
      for (let k = 1; k <= 2 && di < 0 && dj < 0; k += 1) {
        if (i + k < want.length && want[i + k] === got[j]) di = k;
        if (j + k < got.length && got[j + k] === want[i]) dj = k;
      }
      if (di > 0) i += di;
      else if (dj > 0) j += dj;
      else {
        i += 1;
        j += 1;
      }
    }
    return match;
  };
  const dp = Array.from({ length: M + 1 }, () => new Array(N + 1).fill(Number.NEGATIVE_INFINITY));
  const pick = Array.from({ length: M + 1 }, () => new Array(N + 1).fill(0));
  for (let q = 0; q <= N; q += 1) dp[M][q] = 0;
  for (let li = M - 1; li >= 0; li -= 1) {
    const want = lineChars[li];
    const span = Math.max(16, Math.min(64, want.length * 3));
    for (let q = 0; q <= N; q += 1) {
      let best = -3 + dp[li + 1][q];
      let bestEnd = q;
      if (want.length > 0) {
        const last = Math.min(N, q + span);
        for (let e = q + 1; e <= last; e += 1) {
          let got = "";
          for (let p = q; p < e; p += 1) got += cores[p];
          if (got.length === 0) continue;
          const match = alignLen(want, got);
          if (match === 0) continue;
          const score = match * 2 - (want.length - match) * 1.1 - (got.length - match) * 1.1;
          const v = score + dp[li + 1][e];
          if (v > best) {
            best = v;
            bestEnd = e;
          }
        }
      }
      dp[li][q] = best;
      pick[li][q] = bestEnd;
    }
  }
  let lines = 0;
  let skipped = 0;
  let merged = 0;
  let consumed = 0;
  {
    let q = 0;
    for (let li = 0; li < M; li += 1) {
      const line = parsed[li];
      const key = lyricLineKey(line);
      const e = pick[li][q];
      const at = q;
      q = e;
      const slots = [];
      for (let p = at; p < e; p += 1) {
        const core = cores[p];
        if (core === "") continue;
        consumed += 1;
        if (core.length > 1) merged += 1;
        slots.push(core);
      }
      if (slots.length === 0) {
        if (!modes[key]) {
          modes[key] = { mode: "skip" };
          skipped += 1;
        }
        continue;
      }
      modes[key] = { mode: "fixed", slots };
      lines += 1;
    }
  }
  const unaligned = Math.max(0, cores.filter((c) => c !== "").length - consumed);
  return { ok: true, modes, lines, merged, unaligned, skipped };
}
var LYRIC_ONSET_TOL = 0.3;
var LYRIC_BACK_ABSORB = 2;
var SOLFA_UP = ["do", "di", "re", "ri", "mi", "fa", "fi", "sol", "si", "la", "li", "ti"];
var SOLFA_DOWN = ["do", "ra", "re", "me", "mi", "fa", "se", "sol", "le", "la", "te", "ti"];
var SOLFA_NAMES = /* @__PURE__ */ new Set([...SOLFA_UP, ...SOLFA_DOWN]);
function targetMidi(target) {
  const raw = target.midi ?? Number(target.pitch);
  return Number.isFinite(raw) ? Math.round(raw) : null;
}
function solfaName(target, prev) {
  const midi = targetMidi(target);
  if (midi === null) return null;
  const rounded = Math.round(midi);
  if (prev && prev.midi === rounded) return prev.name;
  const pc = (rounded % 12 + 12) % 12;
  const acc = target.writtenAcc;
  if (acc !== void 0) return (acc < 0 ? SOLFA_DOWN : SOLFA_UP)[pc];
  return (prev !== null && rounded < prev.midi ? SOLFA_DOWN : SOLFA_UP)[pc];
}
function fillSolfa(slots, targets) {
  let filled = 0;
  let prev = null;
  let run = false;
  for (let i = 0; i < targets.length && i < slots.length; i += 1) {
    const t = targets[i];
    if (t.isAttack === false) {
      if (run && !slots[i]) slots[i] = "-";
      continue;
    }
    run = false;
    if (t.isRest) continue;
    const name = solfaName(t, prev);
    if (!name) continue;
    prev = { midi: targetMidi(t), name };
    if (!slots[i]) {
      slots[i] = name;
      run = true;
      filled += 1;
    }
  }
  return filled;
}
function pickUnits(cum, total, slots) {
  const units = cum.length - 1;
  const out = [];
  let next = 0;
  for (let j = 0; j < slots; j += 1) {
    const target = slots === 1 ? 0 : j === 0 ? 0 : (j - 0.5) / (slots - 1) * total;
    let cand = next;
    while (cand + 1 < units && cum[cand + 1] <= target) cand += 1;
    cand = Math.max(next, Math.min(cand, units - (slots - j)));
    out.push(cand);
    next = cand + 1;
  }
  return out;
}
var LYRIC_SKIP_HEAD = 4;
var LYRIC_USE_NONHEAD = 6;
var LYRIC_USE_ORNAMENT = 8;
var LYRIC_CROSS_REST = 50;
var LYRIC_BREATH_SEC = 0.6;
var LYRIC_LATE_START = 4;
var LYRIC_ORNAMENT_QN = 1.5;
var LYRIC_ORNAMENT_PICKUP_SEC = 0.5;
var LYRIC_EPS = 1e-6;
function isOwnHeadBreath(targets, sung, k, restI, stamp, need) {
  const first = sung[0];
  if (first === void 0 || k >= need) return false;
  const t0 = targets[first]?.t;
  if (!Number.isFinite(t0) || Math.abs(t0 - stamp) > LYRIC_ONSET_TOL) return false;
  const restStart = targets[restI]?.t;
  if (!Number.isFinite(restStart)) return false;
  let r = restI;
  while (r < targets.length && targets[r].isRest) r += 1;
  const nextT = r < targets.length ? targets[r].t : targets[sung[k]]?.t;
  if (!Number.isFinite(nextT) || nextT - restStart >= LYRIC_BREATH_SEC) return false;
  for (let j = 0; j < k; j += 1) {
    const x = targets[sung[j]];
    if (x && !x.isRest && (x.dur ?? 0) >= 2 && x.t >= stamp - LYRIC_EPS) return true;
  }
  return false;
}
function pickWords(targets, sung, S, ornament, pickup, headStamp) {
  const U = sung.length;
  if (S >= U) return sung.map(() => 1);
  const cum = [0];
  for (const i of sung) cum.push(cum[cum.length - 1] + targets[i].dur);
  if (!sung.every((i) => targets[i].pitch !== void 0)) {
    const chosen2 = new Set(pickUnits(cum, cum[cum.length - 1], S));
    return sung.map((_, k) => chosen2.has(k) ? 1 : 0);
  }
  const isHead = sung.map((_, k) => k === 0 || sung[k] - sung[k - 1] > 1 || targets[sung[k]].pitch !== targets[sung[k - 1]].pitch || targets[sung[k]].tieHead === true);
  const skipCost = new Float64Array(U);
  const useCost = new Float64Array(U);
  const restBetween = new Uint8Array(U);
  for (let k = 0; k < U; k += 1) {
    skipCost[k] = isHead[k] ? LYRIC_SKIP_HEAD : 0;
    useCost[k] = isHead[k] ? 0 : LYRIC_USE_NONHEAD;
    if (ornament[sung[k]]) useCost[k] += LYRIC_USE_ORNAMENT;
    if (k > 0 && !pickup[sung[k - 1]]) {
      for (let i = sung[k - 1] + 1; i < sung[k]; i += 1) {
        if (!targets[i].isRest) continue;
        if (headStamp !== void 0 && isOwnHeadBreath(targets, sung, k, i, headStamp, S)) break;
        restBetween[k] = 1;
        break;
      }
    }
  }
  const skipCum = new Float64Array(U + 1);
  for (let k = 0; k < U; k += 1) skipCum[k + 1] = skipCum[k] + skipCost[k];
  const lastRest = new Int32Array(U);
  for (let j = 0, m = -1; j < U; j += 1) {
    if (restBetween[j]) m = j;
    lastRest[j] = m;
  }
  const dp = [];
  const from = [];
  for (let k = 0; k < S; k += 1) {
    dp.push(new Float64Array(U).fill(Infinity));
    from.push(new Int32Array(U).fill(-1));
  }
  for (let j = 0; j < U; j += 1) {
    dp[0][j] = skipCum[j] + useCost[j] + (targets[sung[j]].t - targets[sung[0]].t) * LYRIC_LATE_START;
  }
  const prefV = new Float64Array(U);
  const prefArg = new Int32Array(U);
  const queue = new Int32Array(U);
  for (let k = 1; k < S; k += 1) {
    const prev = dp[k - 1];
    const g = (p) => prev[p] - skipCum[p + 1];
    let pv = Infinity;
    let pa = -1;
    for (let t = k - 1; t < U; t += 1) {
      const v = g(t);
      if (v < pv) {
        pv = v;
        pa = t;
      }
      prefV[t] = pv;
      prefArg[t] = pa;
    }
    let head = 0;
    let tail = 0;
    for (let j = k; j < U; j += 1) {
      const p = j - 1;
      while (tail > head && g(queue[tail - 1]) > g(p)) tail -= 1;
      queue[tail] = p;
      tail += 1;
      const lo = Math.max(k - 1, lastRest[j]);
      while (head < tail && queue[head] < lo) head += 1;
      let best = Infinity;
      let arg = -1;
      if (lastRest[j] > k - 1) {
        best = prefV[lastRest[j] - 1] + LYRIC_CROSS_REST;
        arg = prefArg[lastRest[j] - 1];
      }
      if (head < tail) {
        const v = g(queue[head]);
        if (v < best) {
          best = v;
          arg = queue[head];
        }
      }
      dp[k][j] = best + skipCum[j] + useCost[j];
      from[k][j] = best === Infinity ? -1 : arg;
    }
  }
  let bestJ = -1;
  let bestV = Infinity;
  for (let j = S - 1; j < U; j += 1) {
    if (dp[S - 1][j] === Infinity) continue;
    const v = dp[S - 1][j] + (skipCum[U] - skipCum[j + 1]);
    if (v < bestV) {
      bestV = v;
      bestJ = j;
    }
  }
  if (bestJ < 0) return sung.map((_, k) => k < S ? 1 : 0);
  const chosen = new Array(U).fill(0);
  for (let k = S - 1, j = bestJ; k >= 0; k -= 1) {
    chosen[j] = 1;
    j = from[k][j];
  }
  return chosen;
}
function sentencePair(line) {
  if (line.weights) return null;
  const segs = line.text.split(/\s+/).filter(Boolean);
  if (segs.length !== 2) return null;
  const a = [...segs[0]].length;
  const b = [...segs[1]].length;
  if (a + b !== line.slots.length || a === 0 || b === 0) return null;
  return [a, b];
}
function sentenceSplitAt(targets, sung, a, b) {
  const U = sung.length;
  let restIdx = -1;
  for (let i = sung[0] + 1; i < sung[U - 1]; i += 1) {
    if (!targets[i].isRest) continue;
    if (restIdx >= 0) return -1;
    restIdx = i;
  }
  if (restIdx < 0) return -1;
  let q = 0;
  while (q < U && sung[q] < restIdx) q += 1;
  const after = U - q;
  if (q < a || after < b) return -1;
  if (q - a > 1 || after - b > 1) return -1;
  return q;
}
function firstAtOrAfter(targets, x) {
  let lo = 0;
  let hi = targets.length;
  while (lo < hi) {
    const mid = lo + hi >> 1;
    if (targets[mid].t < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function attackCum(targets, ok) {
  const cum = new Int32Array(targets.length + 1);
  for (let i = 0; i < targets.length; i += 1) {
    cum[i + 1] = cum[i] + (ok(i) && targets[i].isAttack !== false ? 1 : 0);
  }
  return cum;
}
function attacksIn(cum, a, b) {
  return b <= a ? 0 : cum[b] - cum[a];
}
function absorbFrom(targets, from) {
  const floor = from - LYRIC_BACK_ABSORB;
  const first = firstAtOrAfter(targets, from);
  if (first <= 0 || first >= targets.length) return from;
  let out = from;
  const stop = firstAtOrAfter(targets, floor);
  for (let i = first - 1; i >= stop; i -= 1) {
    if (targets[i].isRest) break;
    out = targets[i].t;
  }
  return out;
}
function ornamentPickups(targets, lines = []) {
  const isolated = targets.map((x, i) => !x.isRest && x.dur <= LYRIC_ORNAMENT_QN && targets[i - 1]?.isRest === true && targets[i + 1]?.isRest === true);
  const stamps = lines.map((l) => l.start).filter((t) => Number.isFinite(t));
  const pickupStamp = targets.map((_, i) => {
    if (!isolated[i] || !stamps.length) return void 0;
    const t = targets[i].t;
    return stamps.find((s) => Math.abs(s - t) <= LYRIC_ORNAMENT_PICKUP_SEC && !targets.some((q, j) => j !== i && !q.isRest && q.isAttack !== false && (q.t - t) * (q.t - s) < 0));
  });
  return { ornament: isolated.map((x, i) => x && pickupStamp[i] === void 0), pickupStamp };
}
function lyricBounds(targets, lines, singable, sectionStarts) {
  const { ornament } = ornamentPickups(targets, lines);
  const ok = singable ?? ((i) => !targets[i].isRest && !ornament[i]);
  const isAttack = (i) => ok(i) && targets[i].isAttack !== false;
  const idxAtOrAfter = (t) => firstAtOrAfter(targets, t);
  const attacks = attackCum(targets, isAttack);
  const needOf = (line) => line.weights?.length === line.slots.length ? line.weights.reduce((a, b) => a + b, 0) : line.slots.length;
  const attacksBetween = (from, until) => attacksIn(attacks, idxAtOrAfter(from), idxAtOrAfter(until));
  const nthAttack = (fromIdx, n) => {
    if (n <= 0) return -1;
    const base = attacks[fromIdx];
    if (attacks[targets.length] - base < n) return -1;
    let lo = fromIdx;
    let hi = targets.length - 1;
    while (lo < hi) {
      const mid = lo + hi >> 1;
      if (attacks[mid + 1] - base >= n) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  };
  const bounds = [];
  const absorbed = [];
  let cursorSec = Number.NEGATIVE_INFINITY;
  lines.forEach((line, li) => {
    const plain = line.start - LYRIC_ONSET_TOL;
    if (li === 0) {
      bounds.push(absorbFrom(targets, plain));
      absorbed.push(bounds[0] < plain);
      return;
    }
    const words = needOf(lines[li - 1]);
    const prevFloor = Math.max(bounds[li - 1], cursorSec);
    const usable = attacksBetween(prevFloor, plain);
    const need = Math.min(words, usable);
    let cand = plain;
    let got = false;
    const back = absorbFrom(targets, plain);
    if (back < plain) {
      if (need === 0) cand = back;
      else if (need === words) {
        const j = nthAttack(idxAtOrAfter(prevFloor), need);
        if (j >= 0 && targets[j].t < plain) {
          let cut = targets[j].t + LYRIC_EPS;
          const pair = sentencePair(lines[li - 1]);
          if (pair) {
            let rest = j + 1;
            while (rest < targets.length && !targets[rest].isRest) rest += 1;
            let prevRest = j;
            while (prevRest >= 0 && !targets[prevRest].isRest) prevRest -= 1;
            if (rest < targets.length && prevRest >= 0) {
              const after = attacksIn(attacks, prevRest + 1, j + 1);
              const nextPlain = li + 1 < lines.length ? lines[li + 1].start - LYRIC_ONSET_TOL : Number.POSITIVE_INFINITY;
              if (after < pair[1] && attacksBetween(targets[rest].t, nextPlain) >= needOf(lines[li])) cut = targets[rest].t;
            }
          }
          cand = Math.max(back, cut);
          got = true;
        }
      }
    }
    bounds.push(cand);
    absorbed.push(got);
    let end = cand;
    if (need > 0) {
      const j = nthAttack(idxAtOrAfter(prevFloor), need);
      if (j >= 0) end = targets[j].t + LYRIC_EPS;
    }
    if (need < words) {
      let left = words - need;
      for (let j = idxAtOrAfter(end); j < targets.length && left > 0 && !targets[j].isRest; j += 1) {
        if (!isAttack(j)) continue;
        left -= 1;
        end = targets[j].t + LYRIC_EPS;
      }
    }
    cursorSec = end;
  });
  for (let li = 1; li < lines.length; li += 1) {
    if (absorbed[li]) continue;
    const prevWords = needOf(lines[li - 1]);
    const prevNow = attacksBetween(bounds[li - 1], bounds[li]);
    if (prevNow === 0 || prevNow >= prevWords) continue;
    const cand = lines[li].start;
    if (cand <= bounds[li]) continue;
    if (attacksBetween(bounds[li - 1], cand) !== prevWords) continue;
    const nextUntil = li + 1 < lines.length ? Math.max(bounds[li + 1], lines[li + 1].start) : Number.POSITIVE_INFINITY;
    if (attacksBetween(cand, nextUntil) < needOf(lines[li])) continue;
    bounds[li] = cand;
  }
  if (sectionStarts && sectionStarts.length > 0) {
    for (let li = 0; li < lines.length; li += 1) {
      const s = lines[li].start;
      const b = sectionStarts.find((x) => x >= s - 1e-9 && x <= s + 0.3);
      if (b === void 0 || bounds[li] >= b) continue;
      const firstIdx = idxAtOrAfter(bounds[li]);
      const head = firstIdx < targets.length ? targets[firstIdx] : null;
      if (!head) continue;
      const secPerQN = head.dur > 0 ? head.durSec / head.dur : 0;
      const firstAtk = head.t;
      if (!(firstAtk < b - Math.min(0.05, secPerQN * 0.3)) || firstAtk < s - 0.5) continue;
      const nextPlain = li + 1 < lines.length ? lines[li + 1].start - LYRIC_ONSET_TOL : Number.POSITIVE_INFINITY;
      if (attacksBetween(b, nextPlain) >= needOf(lines[li])) bounds[li] = b;
    }
  }
  return bounds;
}
var LYRIC_SPAN_CONT = 1;
var LYRIC_SPAN_STRETCH = 3;
var LYRIC_SPAN_OVER = 8;
var LYRIC_SPAN_EMPTY = 4;
var LYRIC_SPAN_SQUEEZE = 6;
var LYRIC_SPAN_SLACK = 8;
function weightedSpans(targets, sung, weights, stretch) {
  const S = weights.length;
  const U = sung.length;
  const start = new Array(S).fill(0);
  const span = new Array(S).fill(1);
  if (S === 0 || U === 0 || S > U) return { start, span };
  if (S === 1) {
    span[0] = U;
    return { start, span };
  }
  const restCum = new Int32Array(targets.length + 1);
  for (let i = 0; i < targets.length; i += 1) restCum[i + 1] = restCum[i] + (targets[i].isRest ? 1 : 0);
  const restBetween = (p, q) => restCum[sung[q]] - restCum[sung[p] + 1] > 0;
  const restInside = (p, n) => n > 1 && restCum[sung[p + n - 1]] - restCum[sung[p] + 1] > 0;
  const cont = new Array(U).fill(false);
  for (let q = 1; q < U; q += 1) {
    const a = targets[sung[q - 1]];
    const b = targets[sung[q]];
    const same = a.pitch === void 0 || b.pitch === void 0 || a.pitch === b.pitch;
    cont[q] = same && b.t - (a.t + a.durSec) <= 0.015 && !restBetween(q - 1, q);
  }
  const spanCost = (i, p, n) => {
    let c = n < weights[i] ? (weights[i] - n) * LYRIC_SPAN_SQUEEZE : 0;
    for (let q = p + 1; q < p + n; q += 1) {
      if (cont[q]) c += LYRIC_SPAN_CONT;
      else if (q - p < weights[i]) c += 0;
      else c += stretch[i] ? LYRIC_SPAN_STRETCH : LYRIC_SPAN_OVER;
    }
    return c;
  };
  const dp = [];
  const from = [];
  for (let k = 0; k < S; k += 1) {
    dp.push(new Float64Array(U).fill(Number.POSITIVE_INFINITY));
    from.push(new Int32Array(U).fill(-1));
  }
  for (let j = 0; j < U; j += 1) {
    dp[0][j] = (targets[sung[j]].t - targets[sung[0]].t) * LYRIC_LATE_START;
  }
  for (let k = 1; k < S; k += 1) {
    for (let p = k - 1; p < U - 1; p += 1) {
      const base = dp[k - 1][p];
      if (!Number.isFinite(base)) continue;
      const maxSpan = weights[k - 1] + LYRIC_SPAN_SLACK;
      for (let j = p + 1; j < U && j - p <= maxSpan; j += 1) {
        const c = base + spanCost(k - 1, p, j - p) + (restInside(p, j - p) ? LYRIC_CROSS_REST : 0);
        if (c < dp[k][j]) {
          dp[k][j] = c;
          from[k][j] = p;
        }
      }
    }
  }
  let best = Number.POSITIVE_INFINITY;
  let bestJ = -1;
  let bestE = -1;
  for (let j = S - 1; j < U; j += 1) {
    const base = dp[S - 1][j];
    if (!Number.isFinite(base)) continue;
    for (let e = j; e < U; e += 1) {
      const c = base + spanCost(S - 1, j, e - j + 1) + (restInside(j, e - j + 1) ? LYRIC_CROSS_REST : 0) + (U - 1 - e) * LYRIC_SPAN_EMPTY;
      if (c < best) {
        best = c;
        bestJ = j;
        bestE = e;
      }
    }
  }
  if (bestJ < 0) {
    for (let i = 0; i < S; i += 1) start[i] = Math.min(i, U - 1);
    return { start, span };
  }
  start[S - 1] = bestJ;
  for (let k = S - 1; k > 0; k -= 1) start[k - 1] = from[k][start[k]];
  for (let k = 0; k < S - 1; k += 1) span[k] = start[k + 1] - start[k];
  span[S - 1] = bestE - bestJ + 1;
  return { start, span };
}
function planSlots(targets, lines, options = {}) {
  const slots = targets.map(() => "");
  const ruby = targets.map(() => void 0);
  const detail = targets.map(() => void 0);
  const warnings = [];
  const stats = {
    lines: lines.length,
    exact: 0,
    melisma: 0,
    overflow: 0,
    packed: 0,
    borrowed: 0,
    unmatched: 0,
    notes: 0,
    missing: 0
  };
  const homeless = [];
  const { ornament, pickupStamp } = ornamentPickups(targets, lines);
  const singable = (i) => !targets[i].isRest;
  const bounds = lyricBounds(targets, lines, singable, options.sectionStarts);
  let cursor = 0;
  const indexAtOrAfter = (t) => {
    let i = cursor;
    while (i < targets.length && targets[i].t < t) i += 1;
    return i;
  };
  const isAttack = (i) => singable(i) && targets[i].isAttack !== false;
  const attacks = attackCum(targets, isAttack);
  const attacksBetweenIdx = (a, b) => attacksIn(attacks, a, b);
  const restCum = new Int32Array(targets.length + 1);
  for (let i = 0; i < targets.length; i += 1) restCum[i + 1] = restCum[i] + (targets[i].isRest ? 1 : 0);
  for (let li = 0; li < lines.length; li += 1) {
    const line = lines[li];
    let fromIdx = Math.max(cursor, indexAtOrAfter(bounds[li]));
    let untilIdx = li + 1 < lines.length ? indexAtOrAfter(bounds[li + 1]) : targets.length;
    if (untilIdx < fromIdx) untilIdx = fromIdx;
    const words = line.slots;
    const S = words.length;
    if (S > 1 && li > 0) {
      let skipped = false;
      for (let r = fromIdx; r < untilIdx; r += 1) {
        if (!targets[r].isRest) continue;
        const ref = Math.max(targets[fromIdx].t, line.start - LYRIC_ONSET_TOL);
        const tail = targets[r].t - ref;
        const have = attacksBetweenIdx(r + 1, untilIdx);
        let after = r + 1;
        let fits = 0;
        while (after < targets.length && fits < S && !targets[after].isRest) {
          if (isAttack(after)) fits += 1;
          after += 1;
        }
        let firstBefore = -1;
        for (let q = fromIdx; q < r; q += 1) if (isAttack(q)) {
          firstBefore = q;
          break;
        }
        const prevNearer = firstBefore >= 0 && fromIdx > 0 && !targets[fromIdx - 1].isRest && Math.abs(targets[fromIdx - 1].t - line.start) < Math.abs(targets[firstBefore].t - line.start);
        const ownHead = firstBefore >= 0 && (targets[firstBefore].t >= line.start - LYRIC_ONSET_TOL && targets[firstBefore].t <= line.start + LYRIC_ONSET_TOL || pickupStamp[firstBefore] === line.start) && !(prevNearer && fits >= S) && !(ornament[firstBefore] && fits >= S);
        let lastBefore = -1;
        for (let q = r - 1; q >= fromIdx; q -= 1) if (isAttack(q)) {
          lastBefore = q;
          break;
        }
        const holdOver = lastBefore >= 0 && fits >= S && targets[lastBefore].t < line.start - LYRIC_ONSET_TOL && targets[lastBefore].t + targets[lastBefore].durSec >= line.start - LYRIC_ONSET_TOL && targets[r].t - line.start < 0.6;
        const heldTail = lastBefore >= 0 && fits >= S && targets[lastBefore].dur >= 2 && targets[lastBefore].t <= line.start && targets[lastBefore].t + targets[lastBefore].durSec >= targets[r].t - LYRIC_EPS && attacksBetweenIdx(fromIdx, r) <= 1;
        const exactBefore = attacksBetweenIdx(fromIdx, r) === S && line.start >= targets[fromIdx].t - LYRIC_ONSET_TOL && line.start <= targets[r].t;
        if (heldTail || !ownHead && !exactBefore && (have >= S || tail < 0.6 || holdOver)) {
          if (skipped && (r + 1 >= untilIdx || targets[r + 1].t - line.start > LYRIC_BACK_ABSORB)) break;
          fromIdx = r + 1;
          skipped = true;
          continue;
        }
        break;
      }
    }
    let short = S - attacksBetweenIdx(fromIdx, untilIdx);
    let borrowFrom = Number.POSITIVE_INFINITY;
    if (short > 0) {
      const before = untilIdx;
      let stop = untilIdx;
      while (stop < targets.length) {
        if (!targets[stop].isRest) {
          stop += 1;
          continue;
        }
        let next = stop;
        while (next < targets.length && targets[next].isRest) next += 1;
        if (next >= targets.length || targets[next].t - targets[stop].t >= 0.6) break;
        stop = next;
      }
      let j = untilIdx;
      while (j < stop && short > 0) {
        if (isAttack(j)) short -= 1;
        j += 1;
      }
      if (short <= 0) {
        untilIdx = j;
        borrowFrom = before;
        stats.borrowed += 1;
      }
    }
    cursor = untilIdx;
    const own = [];
    for (let i = fromIdx; i < untilIdx; i += 1) own.push(i);
    const sungAll = own.filter((i) => singable(i));
    const attacksAll = sungAll.filter(isAttack);
    const realAttacks = attacksAll.filter((i) => !ornament[i]);
    const sung = realAttacks.length >= S || realAttacks.length === 0 ? realAttacks : attacksAll;
    const tieSlots = sungAll.length - sung.length;
    const U = sung.length;
    if (U === 0) {
      stats.unmatched += 1;
      if (homeless.length < 3) homeless.push(`\u7B2C ${li + 1} \u884C\uFF08${line.start.toFixed(1)}s\uFF09\u300C${line.text.slice(0, 12)}\u300D`);
      continue;
    }
    const spans = U > S && line.weights?.length === S && line.stretch?.length === S && line.weights.some((w) => w > 1) ? weightedSpans(targets, sung, line.weights, line.stretch) : null;
    let counts = [];
    const pair = spans ? null : sentencePair(line);
    const cut = pair ? sentenceSplitAt(targets, sung, pair[0], pair[1]) : -1;
    const pickupHere = pickupStamp.map((s) => s === line.start);
    if (spans) {
    } else if (cut > 0) {
      const head = pair[0];
      counts = [
        ...new Array(head).fill(1),
        ...new Array(cut - head).fill(0),
        ...pickWords(targets, sung.slice(cut), pair[1], ornament, pickupHere)
      ];
      if (U === S) stats.exact += 1;
    } else if (U === S) {
      counts = sung.map(() => 1);
      stats.exact += 1;
    } else if (U > S) {
      counts = pickWords(targets, sung, S, ornament, pickupHere, line.start);
    } else {
      counts = sung.map(() => 1);
      stats.missing += S - U;
      stats.overflow += 1;
      if (stats.overflow <= 8) {
        warnings.push(`\u6B4C\u8BCD\u7B2C ${li + 1} \u884C\uFF08${line.start.toFixed(1)}s\uFF09${S} \u4E2A\u5B57\u53EA\u6709 ${U} \u4E2A\u8D77\u97F3\uFF0C\u591A\u51FA\u7684 ${S - U} \u4E2A\u5B57\u6CA1\u6709\u843D\u70B9\uFF1A${line.text.slice(0, 24)}`);
      }
    }
    let slotAt = null;
    let rubyAt = null;
    if (spans) {
      slotAt = sung.map(() => "");
      rubyAt = sung.map(() => void 0);
      for (let k = 0; k < S; k += 1) {
        const st = spans.start[k];
        if (st < 0 || st >= U) continue;
        slotAt[st] = words[k];
        rubyAt[st] = line.ruby?.[k];
        let chain = true;
        for (let q = st + 1; q < Math.min(st + spans.span[k], U); q += 1) {
          if (restCum[sung[q]] - restCum[sung[q - 1] + 1] > 0) chain = false;
          if (chain) slotAt[q] = "-";
        }
      }
    }
    const continuesPrevious = (at) => {
      for (let j = at; j > 0; ) {
        const p = j - 1;
        const a = targets[p];
        const b = targets[j];
        const same = a.pitch === void 0 || b.pitch === void 0 || a.pitch === b.pitch;
        if (a.isRest || !same || b.t - (a.t + a.durSec) > 0.015) return false;
        const d = detail[p];
        if (d && d.line === li && slots[p] !== "") return true;
        j = p;
      }
      return false;
    };
    const extendsOwnAttack = (at) => {
      const d = detail[at - 1];
      return !!d && d.line === li && slots[at - 1] !== "";
    };
    let word = 0;
    let placedBefore = false;
    sung.forEach((targetIndex, i) => {
      let slot = "";
      let mark;
      if (slotAt) {
        slot = slotAt[i];
        mark = rubyAt?.[i];
      } else if (counts[i] > 0) {
        const first = word;
        slot = words.slice(word, word + counts[i]).join("");
        mark = line.ruby?.[first];
        word += counts[i];
        placedBefore = true;
        if (counts[i] > 1) stats.packed += 1;
      } else if (placedBefore) slot = continuesPrevious(targetIndex) ? "-" : "";
      if (slot) {
        slots[targetIndex] = slot;
        if (mark) ruby[targetIndex] = mark;
        detail[targetIndex] = targetIndex >= borrowFrom ? { line: li, word: slot, borrowed: true } : { line: li, word: slot };
        if (slot === "-") stats.melisma += 1;
      }
      stats.notes += 1;
    });
    if (tieSlots > 0) {
      const firstSung = sung[0];
      for (const i of own) {
        if (!singable(i) || targets[i].isAttack !== false || i < firstSung || slots[i]) continue;
        if (!extendsOwnAttack(i)) continue;
        slots[i] = "-";
        detail[i] = i >= borrowFrom ? { line: li, word: "-", borrowed: true } : { line: li, word: "-" };
        stats.melisma += 1;
        stats.notes += 1;
      }
    }
  }
  if (stats.missing > 0) {
    warnings.unshift(`\u6709 ${stats.missing} \u4E2A\u5B57\u5728\u672C\u4E50\u53E5\u501F\u4E0D\u5230\u97F3\u3001\u53EA\u80FD\u7559\u7A7A\uFF08\u5206\u5E03\u5728 ${stats.overflow} \u884C\uFF09`);
  }
  if (stats.borrowed > 0) {
    warnings.push(`\u6709 ${stats.borrowed} \u884C\u5B57\u6BD4\u97F3\u591A\uFF0C\u5DF2\u5F80\u540E\u501F\u97F3`);
  }
  if (stats.unmatched > 0) {
    warnings.unshift(`\u6B4C\u8BCD\u6709 ${stats.unmatched} \u884C\u843D\u5728\u6CA1\u6709\u97F3\u7B26\u7684\u65F6\u95F4\u91CC\uFF0C\u8FD9\u4E9B\u5B57\u4E0A\u4E0D\u4E86\u8C31\uFF1A${homeless.join("\u3001")}${stats.unmatched > homeless.length ? " \u2026" : ""}`);
  }
  const solfaFilled = options.solfa ? fillSolfa(slots, targets) : 0;
  return { slots, ruby, warnings: warnings.slice(0, 12), stats, detail, solfaFilled };
}
var PICKUP_CAP_QN = 1;
var PICKUP_REST_QN = 0.5;
var PICKUP_LINE_GRACE = 0.15;
var PICKUP_LINE_TAIL = 0.2;
function pickupSounding(targets) {
  return targets.filter((x) => !x.isRest).map((x) => ({ start: x.t, end: x.t + x.durSec }));
}
function pullSectionsToPickup(sections, grid, lineStamps) {
  if (!grid || sections.length === 0 || grid.sounding.length === 0) return sections;
  return sections.map((s) => {
    const rawT = s.t;
    const EPS = 0.05;
    let bi = grid.bars.findIndex((b) => rawT >= b.start - EPS && rawT < b.end - EPS);
    if (bi < 0) bi = grid.bars.findIndex((b) => rawT >= b.start - 0.02 && rawT < b.end);
    if (bi < 1) return s;
    const pb = grid.bars[bi - 1];
    const tol = Math.min(0.05, pb.secPerQN * 0.3);
    const inBar = grid.sounding.filter((n) => n.start >= pb.start - 0.02 && n.end <= rawT + tol);
    let earliest = rawT;
    let cur = rawT;
    for (let guard = 0; guard < 16; guard += 1) {
      const hit = inBar.find((n) => Math.abs(n.end - cur) <= tol && n.start < cur - 1e-6);
      if (!hit) break;
      if (rawT - hit.start > PICKUP_CAP_QN * pb.secPerQN + 1e-6) break;
      earliest = hit.start;
      cur = hit.start;
    }
    if (earliest === rawT) return s;
    const before = grid.sounding.filter((n) => n.end <= earliest + tol && n.start < earliest - 1e-6);
    const last = before.length > 0 ? before[before.length - 1] : null;
    if (last && earliest - last.end < PICKUP_REST_QN * pb.secPerQN - 1e-6) return s;
    if (grid.sounding.some((n) => n.start < earliest - 1e-6 && n.end > earliest + tol)) return s;
    if (lineStamps?.some((x) => x > earliest + PICKUP_LINE_GRACE && x < rawT + PICKUP_LINE_TAIL)) return s;
    return { ...s, t: earliest };
  });
}

// src/weblyric.ts
function parseDownbeatLab(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    const v = Number(line.trim().split(/\s+/)[0]);
    if (Number.isFinite(v)) out.push(v);
  }
  return out;
}
function parseStructureLab(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 3) continue;
    const t = Number(parts[0]);
    if (!Number.isFinite(t)) continue;
    if (out.length > 0 && out[out.length - 1].label === parts[2]) continue;
    out.push({ t, label: parts[2] });
  }
  return out;
}
function fromAugmented(at, insertions) {
  let shift = 0;
  for (const ins of insertions) {
    const pos = ins.at + shift;
    if (at <= pos) break;
    if (at < pos + ins.len) return ins.at;
    shift += ins.len;
  }
  return at - shift;
}
function fromEdited(at, edits) {
  let delta = 0;
  for (const e of edits) {
    const start = e.start + delta;
    if (at <= start) break;
    if (at < start + e.text.length) {
      const origLen = e.end - e.start;
      return e.start + Math.min(origLen, Math.round((at - start) / e.text.length * origLen));
    }
    delta += e.text.length - (e.end - e.start);
  }
  return at - delta;
}
function shiftOctaveToken(text, shift) {
  const jianpu = /^([#b]*[1-7][#b]*)([,']*)$/.exec(text);
  if (jianpu) {
    const n = (jianpu[2].match(/'/g)?.length ?? 0) - (jianpu[2].match(/,/g)?.length ?? 0) + shift;
    if (n > 6 || n < -6) return null;
    return jianpu[1] + (n >= 0 ? "'".repeat(n) : ",".repeat(-n));
  }
  const letter = /^([A-G][#b]*)(-?\d+)$/.exec(text);
  if (letter) {
    const octave = Number(letter[2]) + shift;
    if (octave < -1 || octave > 9) return null;
    return `${letter[1]}${octave}`;
  }
  return null;
}
function applyOctaveShift(source, shift) {
  if (!Number.isInteger(shift) || shift === 0) return { source, edits: [], skipped: 0 };
  let compiled;
  try {
    compiled = compileScore2(source, { functions: pluginFunctions });
  } catch {
    return { source, edits: [], skipped: 0 };
  }
  const edits = [];
  let skipped = 0;
  const nodes = [...compiled.lowering.astToTemporal.values()].flat();
  for (const node of nodes) {
    if (node.ast?.constructor?.name !== "NoteNode" || !node.ast.sourceSpan) continue;
    if (/^[089]$/.test(String(node.ast.name ?? ""))) continue;
    const { start, end } = node.ast.sourceSpan;
    const text = source.slice(start, end);
    const next = shiftOctaveToken(text, shift);
    if (next === null) {
      skipped += 1;
      continue;
    }
    if (next !== text) edits.push({ start, end, text: next });
  }
  let built = source;
  for (const e of [...edits].sort((a, b) => b.start - a.start)) {
    built = built.slice(0, e.start) + e.text + built.slice(e.end);
  }
  return { source: built, edits, skipped };
}
var isVocalName = (name) => /vocal|人声|主唱/i.test(name);
function noteOf(ast) {
  if (ast?.constructor?.name === "NoteNode") return ast;
  for (const child of ast?.children ?? []) {
    const found = noteOf(child);
    if (found) return found;
  }
  for (const member of ast?.members ?? []) {
    const found = noteOf(member);
    if (found) return found;
  }
  return null;
}
function isDashSlot(o) {
  return String(o?.ast?.constructor?.name ?? "").startsWith("Dash");
}
function trailingCover(inner) {
  let end = inner.length;
  while (end > 0 && inner[end - 1] === "@") {
    let bs = 0;
    for (let k = end - 2; k >= 0 && inner[k] === "\\"; k -= 1) bs += 1;
    if (bs % 2 === 1) break;
    end -= 1;
  }
  return { body: inner.slice(0, end), cover: inner.length - end };
}
function applyDashCoverage(source) {
  let compiled;
  try {
    compiled = compileScore2(source, { functions: pluginFunctions });
  } catch {
    return { source, added: 0 };
  }
  const ports = layoutNodes(compiled).filter(
    (o) => o.ports && "lyric" in o.ports && o.ast?.sourceSpan
  );
  if (ports.length === 0) return { source, added: 0 };
  const blocks = findVoiceBlocks(source);
  const lines = [...source.matchAll(/^[ \t]*L(?:\([^)]*\))?:[ \t]*([^\n]*)/gm)];
  let out = source;
  let added = 0;
  for (let k = lines.length - 1; k >= 0; k -= 1) {
    const contentStart = lines[k].index + lines[k][0].length - lines[k][1].length;
    const owner = blocks.filter((b) => b.start < contentStart).pop() ?? null;
    const own = owner ? ports.filter((o) => o.ast.sourceSpan.start > owner.start && o.ast.sourceSpan.start < owner.end) : ports;
    const cover = [];
    for (const o of own) {
      if (isDashSlot(o)) {
        if (cover.length) cover[cover.length - 1] += 1;
        continue;
      }
      cover.push(0);
    }
    const frags = [...lines[k][1].matchAll(/\{((?:[^}\\]|\\.)*)\}/g)];
    if (frags.length !== cover.length) continue;
    let text = lines[k][1];
    for (let j = frags.length - 1; j >= 0; j -= 1) {
      const want = cover[j];
      const { body, cover: has } = trailingCover(frags[j][1]);
      if (has === want) continue;
      const at = contentStart + frags[j].index;
      out = out.slice(0, at) + `{${body}${"@".repeat(want)}}` + out.slice(at + frags[j][0].length);
      added += Math.abs(want - has);
    }
  }
  return { source: out, added };
}
function slotIsRest(ast) {
  const note = noteOf(ast);
  return !note || String(note.name) === "0";
}
function slotWrittenAcc(ast) {
  const note = noteOf(ast);
  if (!note || String(note.name) === "0") return void 0;
  const acc = String(note.acc ?? "");
  return acc.includes("b") ? -1 : acc.includes("#") ? 1 : 0;
}
function slotPitch(o) {
  const note = noteOf(o?.ast);
  return note && String(note.name) !== "0" ? `${note.octave ?? 0}|${note.acc ?? ""}|${note.name}` : void 0;
}
function lineEnd(source, index) {
  let i = index;
  while (i < source.length && source[i] !== "\n") i += 1;
  let j = i;
  while (j > 0 && /\s/.test(source[j - 1]) && source[j - 1] !== "\n") j -= 1;
  return j === 0 ? i : j;
}
function lineStart(source, index) {
  const nl = source.lastIndexOf("\n", index - 1);
  return nl < 0 ? 0 : nl + 1;
}
function stripLyricLines(source) {
  return source.split("\n").filter((line) => !/^\s*L[(\s:]/.test(line)).join("\n");
}
function rubyWrappers(source) {
  const sites = scanCallSites(source);
  const rubies = sites.filter((s) => isRubyCall(s));
  const out = [];
  for (const s of sites) {
    if (s.name !== "down" || s.args.length !== 2) continue;
    const host = s.args[0];
    if (!host.text.startsWith("{") || !host.text.endsWith("}")) continue;
    if (!rubies.some((c) => c.start === s.args[1].from && c.close + 1 === s.args[1].to)) continue;
    out.push({ site: s, host });
  }
  return out;
}
function stripRubyMarks(source) {
  let text = source;
  let removed = 0;
  for (; ; ) {
    const wrappers = rubyWrappers(text);
    if (wrappers.length === 0) return { source: text, removed };
    const outer = wrappers.filter((w) => !wrappers.some((v) => v.site.start < w.site.start && w.site.close < v.site.close)).sort((a, b) => a.site.start - b.site.start);
    let built = "";
    let prev = 0;
    for (const w of outer) {
      built += text.slice(prev, w.site.start) + text.slice(w.host.from + 1, w.host.to - 1);
      prev = w.site.close + 1;
    }
    text = built + text.slice(prev);
    removed += outer.length;
  }
}
function attachLyrics(input) {
  let source = input.source;
  const fail = (reason) => ({ source, ok: false, reason, insertions: [] });
  if (/^\s*L[(\s:]/m.test(source)) {
    if (!input.replace) return fail("\u8C31\u9762\u91CC\u5DF2\u7ECF\u6709 L: \u6B4C\u8BCD\u884C\uFF0C\u7F51\u9875\u4E0D\u91CD\u590D\u914D\u8BCD");
    source = stripLyricLines(source);
  }
  const kana = input.kana?.trim() ? parseKanaLab(input.kana) : void 0;
  const solfa = input.solfa === true;
  const parsed = input.lrc?.trim() ? parseLrc(input.lrc, kana) : [];
  if (parsed.length === 0 && !solfa) return fail("\u6B4C\u8BCD\u6587\u4EF6\u91CC\u6CA1\u6709\u5E26\u65F6\u95F4\u6233\u7684\u884C");
  const lines = applyLineModes(parsed, input.lineModes);
  if (lines.length === 0 && !solfa) return fail("\u8BCD\u884C\u72B6\u6001\u8868\u628A\u6BCF\u4E00\u884C\u90FD\u6807\u6210\u4E86\u4E0D\u6CE8\u5165");
  let compiled;
  try {
    compiled = compileScore2(source, { functions: pluginFunctions });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail(`\u8C31\u9762\u5F53\u524D\u7F16\u8BD1\u4E0D\u8FC7\uFF0C\u5148\u4FEE\u597D\u8BED\u6CD5\u518D\u914D\u8BCD\uFF1A${message.slice(0, 160)}`);
  }
  const slotNodes = layoutNodes(compiled).filter(
    (o) => o.ports && "lyric" in o.ports && o.ast?.sourceSpan
  );
  if (slotNodes.length === 0) return fail("\u8C31\u9762\u4E0A\u6CA1\u6709\u5360\u6B4C\u8BCD\u69FD\u7684\u97F3\u7B26");
  const blocks = findVoiceBlocks(source);
  const inBlock = (offset, b) => offset > b.start && offset < b.end;
  let target = null;
  let slots = slotNodes;
  if (blocks.length > 0) {
    const wanted = input.voice?.trim();
    const hit = wanted ? blocks.find((b) => b.name === wanted) ?? blocks.find((b) => b.name.includes(wanted) || wanted.includes(b.name)) : blocks.find((b) => isVocalName(b.name)) ?? (blocks.length === 1 ? blocks[0] : null);
    if (!hit) {
      return fail(`\u8FD9\u9996\u6B4C\u6709 ${blocks.length} \u4E2A\u58F0\u90E8\u5757\uFF0C\u8BA4\u4E0D\u51FA\u54EA\u4E2A\u662F\u4EBA\u58F0\uFF08${blocks.map((b) => b.name || "\u65E0\u540D").join("\u3001")}\uFF09`);
    }
    target = hit;
    slots = slotNodes.filter((o) => inBlock(o.ast.sourceSpan.start, hit));
    if (slots.length === 0) return fail(`\u58F0\u90E8\u300C${hit.name}\u300D\u91CC\u6CA1\u6709\u5360\u6B4C\u8BCD\u69FD\u7684\u97F3\u7B26`);
  }
  const coverage = [];
  {
    const sung = [];
    for (const o of slots) {
      if (isDashSlot(o)) {
        if (coverage.length) coverage[coverage.length - 1] += 1;
        continue;
      }
      sung.push(o);
      coverage.push(0);
    }
    slots = sung;
  }
  const regionStart = lineStart(source, slots[0].ast.sourceSpan.start);
  let regionEnd = lineEnd(source, slots[slots.length - 1].ast.sourceSpan.end);
  for (; ; ) {
    const nl = source.indexOf("\n", regionEnd);
    if (nl < 0) break;
    const nextNl = source.indexOf("\n", nl + 1);
    const row = source.slice(nl + 1, nextNl < 0 ? source.length : nextNl).trim();
    if (row === "" || !row.includes("|")) break;
    regionEnd = lineEnd(source, nl + 1);
  }
  const lastSlotBeat = slots.length ? beatOf(slots[slots.length - 1].t) : 0;
  const labRaw = input.downbeat && input.downbeat.length > 0 ? input.downbeat : null;
  const grid = buildBarGrid({
    compiled,
    source,
    target,
    downbeat: labRaw,
    lastSlotBeat,
    alignStamps: lines.map((l) => l.start)
  });
  if (!grid) return fail("\u8C31\u9762\u91CC\u627E\u4E0D\u5230\u5C0F\u8282\u7EBF\uFF0C\u914D\u4E0D\u4E86\u6B4C\u8BCD");
  const { plan, barEnds, lab, pickupBar, headExtra, expandedRests, barStart, toSec, secPerBeat, atBar } = grid;
  const attackBeats = /* @__PURE__ */ new Set();
  for (const e of plan.events) {
    if (e.kind === "note-on") attackBeats.add(Math.round(beatOf(e.at) * 1e6) / 1e6);
  }
  const midiByBeat = /* @__PURE__ */ new Map();
  for (const e of plan.events) {
    if (e.kind !== "note-on") continue;
    if (target && !(e.sourceSpans ?? []).some((s) => s && inBlock(s.start, target))) continue;
    const b = Math.round(beatOf(e.at) * 1e6) / 1e6;
    if (!midiByBeat.has(b)) midiByBeat.set(b, Math.round(Number(e.midi)));
  }
  const slotMidi = (o, beat) => midiByBeat.get(beat) ?? (Number.isFinite(o.resolvedMidi) ? Math.round(o.resolvedMidi) : void 0);
  const tieArcs = [];
  for (const attachment of compiled.lowering?.attachments ?? []) {
    if (attachment?.constructor?.name !== "TieLayoutAttachment") continue;
    const points = attachment.endPoints ?? [];
    for (let i = 0; i + 1 < points.length; i += 1) {
      const a = points[i], b2 = points[i + 1];
      if (!a || !b2) continue;
      const from = Math.round(Math.min(beatOf(a.t), beatOf(b2.t)) * 1e6) / 1e6;
      const to = Math.round(Math.max(beatOf(a.t), beatOf(b2.t)) * 1e6) / 1e6;
      if (target && !inBlock(from <= beatOf(a.t) ? a.ast?.sourceSpan?.start ?? -1 : b2.ast?.sourceSpan?.start ?? -1, target)) continue;
      tieArcs.push({ from, to });
    }
  }
  const inTieArc = (beat) => tieArcs.some((arc) => beat > arc.from + 1e-9 && beat <= arc.to + 1e-9);
  const tieHeadBeats = new Set(tieArcs.map((arc) => arc.from));
  for (const beat of tieHeadBeats) if (inTieArc(beat)) tieHeadBeats.delete(beat);
  const beats = slots.map((o) => beatOf(o.t));
  const vocalSpans = input.vocalSpans?.length ? [...input.vocalSpans].sort((a, b) => a[0] - b[0]) : null;
  const singableAt = vocalSpans ? (sec) => {
    for (const [s, e] of vocalSpans) {
      if (sec < s - 0.05) return false;
      if (sec < e + 0.05) return true;
    }
    return false;
  } : null;
  const targets = slots.map((o, i) => {
    const next = i + 1 < beats.length ? beats[i + 1] - beats[i] : beatOf(o.T);
    const qn = Math.max(0.0625, next);
    const b = Math.round(beats[i] * 1e6) / 1e6;
    const isRest = slotIsRest(o.ast) || (singableAt ? !singableAt(toSec(beats[i])) : false);
    return {
      t: toSec(beats[i]),
      dur: qn,
      // 同一个时值的秒数：走 toSec（有 downbeat 时是小节内插值），延音链的「零缝」判据要用它
      durSec: toSec(beats[i] + qn) - toSec(beats[i]),
      isRest,
      pitch: slotPitch(o),
      midi: slotMidi(o, b),
      writtenAcc: slotWrittenAcc(o.ast),
      isAttack: isRest || attackBeats.has(b) && !inTieArc(b),
      tieHead: tieHeadBeats.has(b)
    };
  });
  const sectionStarts = lab && input.sections?.length ? pullSectionsToPickup(
    input.sections.filter((s) => Number.isFinite(s.t)),
    {
      sounding: pickupSounding(targets),
      bars: barEnds.map((_, k) => {
        const start = barStart(k) ?? 0;
        const end = (k + 1 < barEnds.length ? barStart(k + 1) : void 0) ?? toSec(barEnds[k]);
        const qn = barEnds[k] - (k > 0 ? barEnds[k - 1] : 0);
        return { start, end, secPerQN: qn > 0 && end > start ? (end - start) / qn : 0.5 };
      })
    },
    lines.map((l) => l.start)
  ).map((s) => s.t) : void 0;
  const planned = planSlots(targets, lines, { sectionStarts, solfa });
  if (planned.slots.every((s) => s === "")) return fail(`${lines.length} \u884C\u6B4C\u8BCD\u4E00\u4E2A\u5B57\u90FD\u6CA1\u914D\u4E0A\uFF08\u6B4C\u8BCD\u65F6\u95F4\u4E0E\u8C31\u9762\u5BF9\u4E0D\u4E0A\uFF09`);
  const marks = /* @__PURE__ */ new Map();
  planned.detail.forEach((d, i) => {
    if (!d || d.word === "-" || marks.has(d.line)) return;
    marks.set(d.line, {
      line: d.line + 1,
      t: Math.round(targets[i].t * 100) / 100,
      text: lines[d.line]?.text ?? "",
      at: slots[i].ast.sourceSpan.start
    });
  });
  const lineMarks = [...marks.values()].sort((a, b) => a.line - b.line);
  const effective = /* @__PURE__ */ new Map();
  parsed.forEach((l, i) => {
    if (input.lineModes?.[lyricLineKey(l)]?.mode !== "skip") effective.set(i, effective.size);
  });
  const laid = [...effective.values()].map(() => []);
  planned.detail.forEach((d, i) => {
    if (d) (laid[d.line] ??= []).push(planned.slots[i]);
  });
  const rows = parsed.map((l, i) => {
    const key = lyricLineKey(l);
    const j = effective.get(i);
    return {
      key,
      t: Math.round(l.start * 100) / 100,
      text: l.text,
      mode: input.lineModes?.[key]?.mode ?? "auto",
      slots: j === void 0 ? l.slots : lines[j].slots,
      laid: j === void 0 ? void 0 : laid[j]
    };
  });
  const lyricText = planned.slots.map((slot, i) => {
    const text = slot.replace(/[\\}]/g, (c) => "\\" + c);
    return `{${text}${"@".repeat(coverage[i] ?? 0)}}`;
  }).join(" ");
  const rubySpans = [];
  let rubyKept = 0;
  const existingRuby = rubyWrappers(source);
  planned.ruby.forEach((mark, i) => {
    if (!mark) return;
    const span = noteOf(slots[i].ast)?.sourceSpan;
    if (!span) return;
    if (existingRuby.some((w) => w.host.from <= span.start && span.end <= w.host.to)) {
      rubyKept += 1;
      return;
    }
    rubySpans.push({ start: span.start, end: extendTokenEnd(source, span.end), mark });
  });
  const words = [];
  planned.slots.forEach((slot, i) => {
    const span = noteOf(slots[i].ast)?.sourceSpan ?? slots[i].ast.sourceSpan;
    if (!span) return;
    const instrumental = singableAt ? !singableAt(targets[i].t) : false;
    if (!slot && !instrumental) return;
    words.push({ at: span.start, word: slot || "*" });
  });
  const chunks = /* @__PURE__ */ new Map();
  const add = (at, text) => {
    const list = chunks.get(at);
    if (list) list.push(text);
    else chunks.set(at, [text]);
  };
  const addFirst = (at, text) => {
    const list = chunks.get(at);
    if (list) list.unshift(text);
    else chunks.set(at, [text]);
  };
  if (target) {
    add(target.end + 1, `
L: ${lyricText}`);
  } else {
    add(regionStart, "N: {\n");
    const rows2 = [];
    let cursor = regionStart;
    for (; ; ) {
      const nl = source.indexOf("\n", cursor);
      const rowEnd = nl < 0 ? source.length : nl;
      const nextNl = nl < 0 ? -1 : source.indexOf("\n", nl + 1);
      const row = source.slice(cursor, rowEnd);
      const nextRow = nl < 0 ? "" : source.slice(nl + 1, nextNl < 0 ? source.length : nextNl);
      rows2.push({
        start: cursor,
        at: lineEnd(source, rowEnd),
        breakHere: row.trim() !== "" && nextRow.trim() === ""
      });
      if (rowEnd >= regionEnd) break;
      cursor = rowEnd + 1;
    }
    for (let i = 0; i + 1 < rows2.length; i += 1) {
      if (rows2[i].breakHere) add(rows2[i].at, " @br()");
    }
    const rowSlots = rows2.map(() => []);
    let r2 = 0;
    for (let i = 0; i < planned.slots.length && i < slots.length; i += 1) {
      const text = planned.slots[i];
      if (!text) continue;
      const span = noteOf(slots[i].ast)?.sourceSpan ?? slots[i].ast.sourceSpan;
      if (!span || span.start < rows2[0].start) continue;
      while (r2 + 1 < rows2.length && span.start >= rows2[r2 + 1].start) r2 += 1;
      rowSlots[r2].push(text);
    }
    const cur = [];
    for (let i = 0; i + 1 < rows2.length; i += 1) {
      if (rows2[i].breakHere || rows2[i + 1].breakHere) {
        cur.length = 0;
        continue;
      }
      for (const s of rowSlots[i]) cur.push(s);
      if (!lyricRowFits(cur.concat(rowSlots[i + 1]))) {
        add(rows2[i].at, " @br()");
        cur.length = 0;
      }
    }
    add(regionEnd, `}
L: ${lyricText}
`);
  }
  const useSugar = sourceUsesSugar(source);
  for (const r of rubySpans) {
    add(r.start, "@down({");
    addFirst(r.end, `}, ${annotation("ruby", r.mark, useSugar)})`);
  }
  const insertions = [];
  let built = "";
  let prev = 0;
  for (const at of [...chunks.keys()].sort((a, b) => a - b)) {
    const text = (chunks.get(at) ?? []).join("");
    built += source.slice(prev, at) + text;
    insertions.push({ at, len: text.length });
    prev = at;
  }
  built += source.slice(prev);
  let checked;
  try {
    checked = compileScore2(built, { functions: pluginFunctions });
  } catch (error) {
    return fail(`\u6CE8\u5165\u6B4C\u8BCD\u540E\u7F16\u8BD1\u5931\u8D25\uFF0C\u5DF2\u4FDD\u6301\u539F\u6837\uFF1A${(error instanceof Error ? error.message : String(error)).slice(0, 160)}`);
  }
  const hardErrors = checked.diagnostics.filter((d) => d instanceof ErrorDiagnostic);
  if (hardErrors.length > 0) {
    return fail(`\u6CE8\u5165\u6B4C\u8BCD\u540E\u8C31\u9762\u62A5\u9519\uFF08${String(hardErrors[0].message ?? "").slice(0, 120)}\uFF09\uFF0C\u5DF2\u4FDD\u6301\u539F\u6837`);
  }
  const slotsAfter = layoutNodes(checked).filter((o) => o.ports && "lyric" in o.ports && o.ast?.sourceSpan && !isDashSlot(o) && (!target || inBlock(fromAugmented(o.ast.sourceSpan.start, insertions), target))).length;
  const fixedCount = rows.filter((r) => r.mode === "fixed").length;
  const report = {
    voice: target?.name ?? "",
    anchor: lab ? "downbeat" : "tempo",
    bars: barEnds.length,
    lines: lines.length,
    slots: planned.slots.length,
    exact: planned.stats.exact,
    melisma: planned.stats.melisma,
    overflow: planned.stats.overflow,
    packed: planned.stats.packed,
    borrowed: planned.stats.borrowed,
    unmatched: planned.stats.unmatched,
    missing: planned.stats.missing,
    lineMarks,
    rows,
    sections: sectionStarts?.length ?? 0,
    solfaFilled: planned.solfaFilled,
    warnings: [
      ...planned.warnings,
      ...parsed.length > lines.length ? [`\u8BCD\u884C\u72B6\u6001\u8868\u8DF3\u8FC7\u4E86 ${parsed.length - lines.length} \u884C\uFF08${parsed.length} \u884C\u91CC\u53EA\u5531 ${lines.length} \u884C\uFF09`] : [],
      ...fixedCount > 0 ? [`\u8BCD\u884C\u72B6\u6001\u8868\u56FA\u5B9A\u4E86 ${fixedCount} \u884C\u7684\u644A\u6CD5`] : [],
      ...rubyKept > 0 ? [`${rubyKept} \u4E2A\u97F3\u5DF2\u7ECF\u6709\u6CE8\u97F3\u5C0F\u5B57\uFF08\u4E0A\u6B21\u56FA\u5316\u5199\u8FDB\u8C31\u9762\u7684\uFF09\uFF0C\u8FD9\u6B21\u6CA1\u6709\u91CD\u590D\u5305\u88F9`] : [],
      ...expandedRests ? [`\u8C31\u9762\u628A\u6574\u5C0F\u8282\u9759\u97F3\u6298\u6210 @rest\uFF0C\u6309\u62CD\u957F\u8FD8\u539F\u6210 ${barEnds.length} \u5C0F\u8282\u540E\u4E0E downbeat.lab \u5BF9\u4E0A`] : [],
      ...pickupBar ? [`\u8C31\u9762\u9996\u5C0F\u8282\u662F\u5F31\u8D77\uFF08downbeat.lab \u7684\u7B2C\u4E00\u884C\u662F\u7B2C\u4E00\u4E2A\u5B8C\u6574\u5C0F\u8282\uFF09\uFF0C\u5404\u5C0F\u8282\u8D77\u70B9\u5DF2\u6309 lab \u5F80\u524D\u9519\u4E00\u4F4D`] : [],
      ...headExtra ? [`\u5F00\u5934 @rest \u628A\u6574\u5C0F\u8282\u9759\u97F3\u6298\u6210\u4E00\u6761\u5C0F\u8282\u7EBF\uFF0Cdownbeat.lab \u5728\u5934\u591A\u4E00\u884C\uFF0C\u5404\u5C0F\u8282\u8D77\u70B9\u5DF2\u6309 lab \u5F80\u540E\u9519\u4E00\u4F4D`] : [],
      ...labRaw && !lab ? [`\u5C0F\u8282\u6570\u4E0E downbeat.lab \u5BF9\u4E0D\u4E0A\uFF08\u8C31\u9762 ${barEnds.length}\uFF0Flab ${labRaw.length}\uFF09\uFF0C\u6539\u6309\u8C31\u9762\u81EA\u5DF1\u7684\u901F\u5EA6\u914D\u8BCD`] : [],
      ...slotsAfter !== planned.slots.length ? [`\u6CE8\u5165\u540E\u8C31\u9762\u5360\u69FD\u53D8\u6210 ${slotsAfter}\uFF0C\u4E0E\u914D\u8BCD\u7684 ${planned.slots.length} \u4E0D\u7B49\uFF0C\u6B4C\u8BCD\u53EF\u80FD\u6709\u69FD\u88AB\u5F15\u64CE\u4E22\u5F03`] : []
    ]
  };
  return { source: built, ok: true, report, insertions, words };
}
export {
  applyDashCoverage,
  applyLineModes,
  applyOctaveShift,
  attachAudioDeltas,
  attachLyrics,
  decodeLrc,
  fromAugmented,
  fromEdited,
  importLyricLines,
  lyricLineKey,
  lyricSlotSpans,
  parseDownbeatLab,
  parseKanaLab,
  parseLrc,
  parseLyricModes,
  parseStructureLab,
  renderLyricLine,
  slotsFromFragment,
  stripLyricLines,
  stripRubyMarks
};

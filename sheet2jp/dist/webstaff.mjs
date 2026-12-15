// src/fromjp.ts
import { compileScore as compileScore2 } from "jpfun";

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
function parseSize(size) {
  const m = /^([\d.]+)(\w+)$/.exec(size);
  if (!m) throw new Error(`\u5B57\u53F7\u5199\u6CD5\u4E0D\u8BA4\u8BC6\uFF1A${size}`);
  const num = Number(m[1]);
  return m[2] === "px" ? { px: num, em: 0 } : { px: 0, em: num };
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
var pluginFunctions = [
  ...defaultFunctions2,
  ...SUGARS.map((s) => makeSugar(s))
];

// src/webbars.ts
import { compilePlayback } from "jpfun";
function beatOf(value) {
  if (typeof value === "number") return value;
  if (typeof value?.toNumber === "function") return value.toNumber();
  if (value && Number.isFinite(value.numerator) && Number.isFinite(value.denominator) && value.denominator !== 0)
    return value.numerator / value.denominator;
  return Number.NaN;
}
function meterQN(compiled, source) {
  const meters = compiled.layout.objects.filter((o) => o.ast?.constructor?.name === "MeterFunction" && o.ast?.sourceSpan);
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
  const labRaw = input.downbeat && input.downbeat.length > 0 ? input.downbeat : null;
  let barEnds = compiled.layout.objects.filter((o) => o.ast?.constructor?.name === "BarFunction" && o.ast?.sourceSpan && (target ? inBlock(o.ast.sourceSpan.start) : true)).map((o) => beatOf(o.t)).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (barEnds.length === 0) return null;
  const fitsLab = (ends, n) => {
    if (n === ends.length || n === ends.length + 1) return true;
    if (n > ends.length) return false;
    const need = ends.filter((e) => e <= lastSlotBeat + 1e-9).length;
    return n >= need;
  };
  let expandedRests = false;
  if (labRaw && !fitsLab(barEnds, labRaw.length)) {
    const meters = compiled.layout.objects.filter((o) => o.ast?.constructor?.name === "MeterFunction" && Number.isFinite(beatOf(o.t))).map((o) => ({ at: beatOf(o.t), qn: Number(o.ast.numerator) * 4 / Number(o.ast.denominator) })).filter((m) => m.qn > 0).sort((a, b) => a.at - b.at);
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
      const total = Math.max(0, ...compiled.layout.objects.map((o) => {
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
  const tempos = [];
  for (const e of plan.events) {
    if (e.kind === "tempo") tempos.push({ beat: beatOf(e.at), bpm: e.bpm });
  }
  tempos.sort((a, b) => a.beat - b.beat);
  if (tempos.length > 1 && tempos[0].beat === 0) tempos.shift();
  if (tempos.length === 0) tempos.push({ beat: 0, bpm: 120 });
  const tempoSec = (beat) => {
    let s = 0;
    for (let i = 0; i < tempos.length && tempos[i].beat < beat; i += 1) {
      const next = tempos[i + 1];
      const segEnd = next ? Math.min(next.beat, beat) : beat;
      s += (segEnd - tempos[i].beat) * (60 / tempos[i].bpm);
    }
    return s;
  };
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
    const slotBeats = compiled.layout.objects.filter((o) => o.ports && "lyric" in o.ports && Number.isFinite(beatOf(o.t))).map((o) => beatOf(o.t));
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
var add = (a, b) => frac(a.num * b.den + b.num * a.den, a.den * b.den);
var sub = (a, b) => frac(a.num * b.den - b.num * a.den, a.den * b.den);
var mul = (a, b) => frac(a.num * b.num, a.den * b.den);
var lt = (a, b) => a.num * b.den < b.num * a.den;
var gt = (a, b) => a.num * b.den > b.num * a.den;
var ZERO = { num: 0, den: 1 };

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
var LETTER_ORDER = ["C", "D", "E", "F", "G", "A", "B"];
function keySide(key) {
  let side = 0;
  for (const acc of Object.values(key.signature)) side += acc;
  return side;
}
function sidePenalty(key, acc) {
  const side = keySide(key);
  if (side === 0) return 0;
  return side > 0 ? acc < 0 ? 1 : 0 : acc > 0 ? 1 : 0;
}
function spellPitch(midi, key, preferLetter) {
  const pc = (midi % 12 + 12) % 12;
  const originalIndex = preferLetter ? LETTER_ORDER.indexOf(preferLetter.toUpperCase()) : 0;
  let best = null;
  for (const letter2 of LETTER_ORDER) {
    const sig = key.signature[letter2] ?? 0;
    let need = (pc - SEMITONE[letter2] - sig) % 12;
    if (need > 6) need -= 12;
    if (need < -6) need += 12;
    const acc = sig + need;
    const dist = Math.min(
      Math.abs(LETTER_ORDER.indexOf(letter2) - originalIndex),
      7 - Math.abs(LETTER_ORDER.indexOf(letter2) - originalIndex)
    );
    const cost = Math.abs(need) * 100 + Math.abs(acc) * 20 + sidePenalty(key, acc) * 10 + dist;
    if (best === null || cost < best.cost) best = { letter: letter2, acc, cost };
  }
  const letter = best?.letter ?? "C";
  const accidental = best?.acc ?? 0;
  return { letter, accidental, octave: (midi - (SEMITONE[letter] + accidental)) / 12 - 1 };
}

// src/toabc.ts
var ACC_MARK = { "-2": "__", "-1": "_", "0": "=", "1": "^", "2": "^^" };
function durToken(dur) {
  const { num, den } = dur;
  if (num <= 0) return "";
  if (den === 1) return num === 1 ? "" : String(num);
  if (num === 1) return `/${den}`;
  return `${num}/${den}`;
}
var STANDARD_VALUES = [
  frac(4, 1),
  frac(3, 1),
  frac(2, 1),
  frac(3, 2),
  frac(1, 1),
  frac(3, 4),
  frac(1, 2),
  frac(3, 8),
  frac(1, 4),
  frac(3, 16),
  frac(1, 8),
  frac(3, 32),
  frac(1, 16),
  frac(3, 64),
  frac(1, 32),
  frac(1, 64)
];
function splitDuration(dur) {
  const total = dur.num / dur.den;
  if (!(total > 0)) return [];
  const out = [];
  let left = total;
  for (const v of STANDARD_VALUES) {
    const value = v.num / v.den;
    while (left >= value - 1e-9) {
      out.push(v);
      left -= value;
    }
  }
  if (left > 1e-9) {
    if (out.length === 0) out.push(frac(1, 32));
    else {
      const last = out[out.length - 1];
      out[out.length - 1] = frac(Math.round((last.num / last.den + left) * 64), 64);
    }
  }
  return out;
}
function letterToken(letter, octave) {
  if (octave >= 5) return letter.toLowerCase() + "'".repeat(octave - 5);
  return letter.toUpperCase() + ",".repeat(Math.max(0, 4 - octave));
}
function keyToAbc(key) {
  const acc = key.tonicAcc === 1 ? "#" : key.tonicAcc === -1 ? "b" : "";
  return `${key.tonic}${acc}${key.minor ? "m" : ""}`;
}
function beatDuration(meter) {
  return meter[0] >= 6 && meter[0] % 3 === 0 ? frac(3, 2) : frac(1, 1);
}
function annotationText(text) {
  return text.replace(/"/g, "'").replace(/\s+/g, " ").trim();
}
function pitchToken(letter, accidental, octave, key) {
  const expected = key.signature[letter] ?? 0;
  return (accidental !== expected ? ACC_MARK[accidental] ?? "" : "") + letterToken(letter, octave);
}
function evPieces(ev, barKey, useChords, beat) {
  const chord = useChords && ev.chords.length > 0 ? `"${annotationText(ev.chords[0])}"` : void 0;
  const annotations = ev.annotations?.length ? ev.annotations.map((text) => `"${annotationText(text)}"`).filter((text) => text !== `""`) : void 0;
  const dot = Boolean(ev.decorations?.includes("."));
  const decorations = ev.decorations?.filter((name) => name !== ".");
  const allDecorations = ev.arpeggio ? [...decorations ?? [], "arpeggio"] : decorations;
  const graces = ev.graces?.length ? `{${ev.graces.map((midi) => {
    const spelled = spellPitch(midi, barKey);
    return pitchToken(spelled.letter, spelled.accidental, spelled.octave, barKey);
  }).join("")}}` : void 0;
  const tuplet = ev.tupletStart && ev.tuplet ? `(${ev.tuplet.p}:${ev.tuplet.q}:${ev.tuplet.r}` : void 0;
  const noSplit = Boolean(ev.tuplet || ev.beamGroup !== void 0);
  const written = ev.writtenDur ?? ev.dur;
  let head = "z";
  if (ev.kind !== "rest") {
    if (ev.chordMidis?.length && ev.midi !== null) {
      const pitches = [ev.midi, ...ev.chordMidis].sort((a, b) => a - b).map((midi) => {
        const spelled = spellPitch(midi, barKey);
        return pitchToken(spelled.letter, spelled.accidental, spelled.octave, barKey);
      });
      head = `[${pitches.join("")}]`;
    } else {
      const letter = ev.letter ?? "C";
      head = pitchToken(letter, ev.accidental, ev.octave, barKey);
    }
  }
  const mk = (dur) => ({
    head,
    dur,
    beamable: lt(dur, beat),
    beamGroup: ev.beamGroup,
    noSplit
  });
  const single = written.den === 1 && written.num >= 1;
  const dotted = written.den === 2 && written.num % 3 === 0 && written.num >= 3;
  const pieces = noSplit || single || dotted ? [mk(written)] : splitDuration(written).map(mk);
  if (pieces.length === 0) pieces.push(mk(written));
  Object.assign(pieces[0], { annotations, decorations: allDecorations, dot, graces });
  if (chord) pieces[0].chord = chord;
  if (tuplet) pieces[0].tuplet = tuplet;
  if (ev.postDecorations?.length) pieces[pieces.length - 1].postDecorations = ev.postDecorations;
  for (let i = 0; i < pieces.length - 1; i += 1) pieces[i].tie = true;
  return pieces;
}
function atBeat(pos, beat) {
  const q = pos.num * beat.den / (pos.den * beat.num);
  return Number.isInteger(q);
}
function splitAtBeats(pieces, pos, beat) {
  const out = [];
  let p = pos;
  for (const piece of pieces) {
    const end = add(p, piece.dur);
    if (!piece.beamable || piece.noSplit) {
      out.push(piece);
      p = end;
      continue;
    }
    let cur = piece;
    let curP = p;
    for (; ; ) {
      const curEnd = add(curP, cur.dur);
      const bp = curP.num * beat.den / (curP.den * beat.num);
      if (Number.isInteger(bp) || !gt(curEnd, mul(frac(Math.floor(bp) + 1, 1), beat))) {
        out.push(cur);
        break;
      }
      const boundary = mul(frac(Math.floor(bp) + 1, 1), beat);
      const room = sub(boundary, curP);
      out.push({ ...cur, dur: room, tie: true });
      cur = {
        ...cur,
        dur: sub(curEnd, boundary),
        chord: void 0,
        tie: cur.tie,
        annotations: void 0,
        decorations: void 0,
        dot: void 0,
        graces: void 0
      };
      curP = boundary;
    }
    p = end;
  }
  return out;
}
function lyricToken(word) {
  if (word === "*") return "*";
  if (word === void 0 || word === "") return "_";
  if (word === "-") return "-";
  return word.replace(/\\/g, "\\\\").replace(/([-_*~])/g, "\\$1").replace(/\s+/g, "~");
}
var BAR_TOKEN = ["|", "||", "|]", "|:", ":|", "::"];
function writeBar(atoms, beat, endToken, startToken = "", volta) {
  const items = [];
  const directives = [];
  let pos = ZERO;
  for (const atom of atoms) {
    if (atom.directive) {
      directives.push(atom.directive);
      continue;
    }
    const pieces = splitAtBeats(atom.pieces ?? [], pos, beat);
    pieces.forEach((piece, i) => {
      items.push({ piece, pos, sp: atom.sp, barTie: atom.tieNext && i === pieces.length - 1, word: atom.word, singable: atom.singable, first: i === 0 });
      pos = add(pos, piece.dur);
    });
  }
  let text = directives.length > 0 ? directives.map((d) => d + " ").join("") : "";
  if (startToken) text += startToken + " ";
  if (volta && volta.length > 0) text += `[${volta.join(",")} `;
  const marks = [];
  const words = [];
  items.forEach((item, k) => {
    const prev = k > 0 ? items[k - 1].piece : void 0;
    const { piece } = item;
    const explicitBeam = prev && piece.beamGroup !== void 0 && piece.beamGroup === prev.beamGroup && !prev.tie;
    const startsGroup = explicitBeam ? false : !prev || !prev.beamable || Boolean(prev.tie) || !piece.beamable || Boolean(piece.chord) || atBeat(item.pos, beat);
    if (startsGroup && text.length > 0 && !text.endsWith(" ")) text += " ";
    if (piece.annotations) for (const note of piece.annotations) text += note;
    if (piece.decorations) for (const deco of piece.decorations) text += `!${deco}!`;
    if (piece.dot) text += ".";
    if (piece.chord) text += piece.chord + " ";
    if (item.sp) marks.push({ at: text.length, sp: item.sp });
    if (piece.head !== "z") {
      words.push(item.first ? item.singable === false ? "*" : lyricToken(item.word) : "_");
    }
    if (piece.tuplet) text += piece.tuplet;
    if (piece.graces) text += piece.graces;
    text += piece.head + durToken(piece.dur);
    if (piece.postDecorations) for (const deco of piece.postDecorations) text += `!${deco}!`;
    if (piece.tie) text += "-";
    else if (item.barTie) text += " -";
  });
  return { text: text + " " + endToken, marks, words };
}
function voiceBody(voice, scoreMeter, scoreKey, useChords, voiceIndex, out, marks) {
  let lastMeter = scoreMeter;
  let lastKey = scoreKey;
  const bars = [];
  let hasLyric = false;
  for (const bar of voice.bars) {
    const atoms = [];
    if (bar.meter && (bar.meter[0] !== lastMeter[0] || bar.meter[1] !== lastMeter[1])) {
      atoms.push({ directive: `[M:${bar.meter[0]}/${bar.meter[1]}]` });
      lastMeter = bar.meter;
    }
    const barKey = bar.key ?? lastKey;
    if (keyToAbc(barKey) !== keyToAbc(lastKey)) {
      atoms.push({ directive: `[K:${keyToAbc(barKey)}]` });
      lastKey = barKey;
    }
    const beat = beatDuration(lastMeter);
    bar.events.forEach((ev) => {
      if (ev.kind === "note" && ev.lyric !== void 0) hasLyric = true;
      atoms.push({
        pieces: evPieces(ev, barKey, useChords, beat),
        sp: ev.sp,
        tieNext: Boolean(ev.tieToNext),
        word: ev.kind === "note" ? ev.lyric : void 0,
        singable: ev.kind === "note" ? ev.singable : void 0
      });
    });
    const wrote = writeBar(
      atoms,
      beat,
      BAR_TOKEN[bar.barType] ?? "|",
      bar.startType ? BAR_TOKEN[bar.startType] ?? "" : "",
      bar.volta
    );
    bars.push({ text: wrote.text, marks: wrote.marks, words: wrote.words });
  }
  for (let i = 0; i < bars.length; i += 4) {
    let line = "";
    const lineMarks = [];
    const lineWords = [];
    bars.slice(i, i + 4).forEach((bar, k) => {
      if (k > 0) line += " ";
      for (const m of bar.marks) lineMarks.push({ at: line.length + m.at, sp: m.sp });
      for (const w of bar.words) lineWords.push(w);
      line += bar.text;
    });
    const lineIndex = out.length;
    out.push(line);
    if (hasLyric && lineWords.length > 0) out.push(`w: ${lineWords.join(" ")}`);
    for (const m of lineMarks) marks.push({ line: lineIndex, at: m.at, voice: voiceIndex, sp: m.sp });
  }
}
function abcName(s) {
  return String(s).replace(/["\\\r\n\t]/g, " ").replace(/\s+/g, " ").trim();
}
function clefOf(voice) {
  const label = `${voice.name} ${voice.display ?? ""}`;
  if (/violoncello|cello|contrabass|double\s*bass|bass|tuba|bassoon|大提琴|低音|巴松/i.test(label)) return "bass";
  if (/viola|中提琴/i.test(label)) return "alto";
  const pitches = [];
  for (const bar of voice.bars)
    for (const ev of bar.events) if (ev.kind === "note" && ev.midi !== null) pitches.push(ev.midi);
  if (pitches.length === 0) return "treble";
  pitches.sort((a, b) => a - b);
  return pitches[Math.floor(pitches.length / 2)] < 55 ? "bass" : "treble";
}
function scoreToAbc(score, options = {}) {
  const meter = options.meter ?? score.meter;
  const bpm = options.bpm === void 0 ? score.bpm : options.bpm;
  const useChords = options.chords !== false;
  let picked = score.voices.filter((v) => v.noteCount > 0);
  if (options.voices && options.voices.length > 0) {
    const wanted = new Set(options.voices.map((n) => n.toLowerCase()));
    const filtered = picked.filter((v) => wanted.has(v.name.toLowerCase()));
    if (filtered.length > 0) picked = filtered;
  }
  if (picked.length === 0) picked = score.voices.slice(0, 1);
  const head = ["X:1"];
  head.push(`T:${options.title ?? score.title ?? ""}`);
  head.push(`M:${meter[0]}/${meter[1]}`);
  head.push("L:1/4");
  if (bpm && Number.isFinite(bpm)) head.push(`Q:1/4=${Math.round(bpm)}`);
  if (picked.length > 1) {
    for (const v of picked) {
      const label = v.display ? ` name="${abcName(v.display)}"` : "";
      head.push(`V:${v.name} clef=${clefOf(v)}${label}`);
    }
    head.push(`%%score [${picked.map((v) => v.name).join(" ")}]`);
  }
  head.push(`K:${keyToAbc(score.key)}`);
  const body = [];
  const bodyMarks = [];
  picked.forEach((v, voiceIndex) => {
    if (picked.length > 1) body.push(`V:${v.name}`);
    voiceBody(v, meter, score.key, useChords, voiceIndex, body, bodyMarks);
  });
  const abc = [...head, ...body].join("\n").trimEnd() + "\n";
  const lineStart = [];
  let offset = head.join("\n").length + 1;
  for (const line of body) {
    lineStart.push(offset);
    offset += line.length + 1;
  }
  const map = bodyMarks.map((m) => ({ at: lineStart[m.line] + m.at, voice: m.voice, sp: m.sp })).sort((a, b) => a.at - b.at);
  return { abc, voices: picked.map((v) => v.name), map };
}

// src/fromjp.ts
var ZERO2 = frac(0, 1);
var DEFAULT_METER = [4, 4];
var asFrac = (value) => {
  const v = value;
  if (!v || !Number.isFinite(v.numerator) || !Number.isFinite(v.denominator) || v.denominator === 0) {
    return ZERO2;
  }
  return frac(v.numerator, v.denominator);
};
var cmp = (a, b) => a.num * b.den - b.num * a.den;
var toNumber = (a) => a.num / a.den;
function sourceSpanOf(node) {
  const span = node?.ast?.sourceSpan;
  const start = Number(span?.start);
  const end = Number(span?.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return void 0;
  return [start, end];
}
var looksLikeChord = (text) => /^[A-G][#b]?(?:maj|min|dim|aug|sus|add|m|M|°|ø|\+|\d|[#b]|\/)*$/.test(text.trim());
function symbolMark(name) {
  const key = name.toLowerCase();
  const plain = (decorations = [], annotations = [], dot = false) => ({ decorations, annotations, dot });
  if (/^p+$/.test(key) || /^f+$/.test(key) || key === "mp" || key === "mf") return plain([key]);
  if (/^tr\+*$/.test(key)) return plain(["trill"]);
  switch (key) {
    case "prall":
      return plain(["pralltriller"]);
    case "mordent":
      return plain(["mordent"]);
    case "turn":
      return plain(["turn"]);
    case "iturn":
      return plain(["turn"]);
    case "accent":
      return plain(["accent"]);
    case "marcato":
      return plain(["marcato"]);
    case "tenuto":
      return plain(["tenuto"]);
    case "fermata":
      return plain(["fermata"]);
    case "staccato":
      return plain([], [], true);
    case "harmonic":
      return plain(["0"]);
    case "wheel":
      return plain([], ["trem."]);
    case "dc":
      return plain(["D.C."]);
    case "ds":
      return plain(["D.S."]);
    case "segno":
      return plain(["segno"]);
    case "fine":
      return plain(["fine"]);
    case "coda":
      return plain(["coda"]);
    case "tocoda":
      return plain([], ["To Coda"]);
    default:
      return plain();
  }
}
function ottavaLabel(shift) {
  if (shift === 1) return "8va";
  if (shift === -1) return "8vb";
  if (shift === 2) return "15ma";
  if (shift === -2) return "15mb";
  return shift > 0 ? `${shift * 8}va` : `${-shift * 8}vb`;
}
function lyricWordsByNode(compiled) {
  const out = /* @__PURE__ */ new Map();
  const cursor = /* @__PURE__ */ new Map();
  const typeName = (node) => String(node?.constructor?.name ?? "").replace(/^_/, "");
  const firstNote = (node, depth = 0) => {
    if (!node || typeof node !== "object" || depth > 4) return void 0;
    if (typeName(node) === "NoteFunction") return node;
    for (const key of ["content", "members", "children"]) {
      const kids = node[key];
      if (!Array.isArray(kids)) continue;
      for (const child of kids) {
        const hit = firstNote(child, depth + 1);
        if (hit) return hit;
      }
    }
    return void 0;
  };
  for (const o of compiled.layout?.objects ?? []) {
    if (!o?.ports || !("lyric" in o.ports) || !o.ast) continue;
    let fn = o.ast;
    while (fn && !Array.isArray(fn.lyrics)) fn = fn.parent;
    const tokens = fn ? fn.lyrics.flatMap((l) => Array.isArray(l?.tokens) ? l.tokens.map((slot) => (slot ?? []).map((r) => r?.text ?? "").join("")) : []) : [];
    if (tokens.length === 0) continue;
    const i = cursor.get(fn) ?? 0;
    cursor.set(fn, i + 1);
    const word = tokens[i];
    if (word === void 0) continue;
    out.set(o.ast, word);
    const inner = firstNote(o.ast);
    if (inner && inner !== o.ast) out.set(inner, word);
  }
  return out;
}
function writtenOf(node) {
  const degree = Number(node?.name);
  if (!Number.isInteger(degree) || degree < 1 || degree > 7) return void 0;
  const acc = String(node?.acc ?? "");
  const accidental = (acc.match(/#/g) ?? []).length - (acc.match(/b/g) ?? []).length;
  const octave = Number(node?.octave);
  return { degree, accidental, octave: Number.isFinite(octave) ? Math.round(octave) : 0 };
}
function mergeBarType(a, b) {
  if (a === b) return a;
  if (a === 3 && b === 4 || a === 4 && b === 3) return 5;
  return Math.max(a, b);
}
function changeAt(list, at) {
  let hit = null;
  for (const item of list) if (cmp(item.t, at) <= 0) hit = item;
  if (hit === null && list.length > 0 && cmp(list[0].t, ZERO2) === 0) hit = list[0];
  return hit;
}
var SIGNATURE_LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
var sameSignature = (a, b) => SIGNATURE_LETTERS.every((letter) => (a.signature[letter] ?? 0) === (b.signature[letter] ?? 0));
function labKeyTimeline(source, compiled, input, warnings) {
  const segs = input?.keySegs;
  if (!segs || segs.length === 0) return null;
  const target = findVoiceBlocks(source)[0] ?? null;
  const inBlock = (offset) => !target || offset > target.start && offset < target.end;
  const beats = compiled.layout.objects.filter((o) => o.ast?.sourceSpan && inBlock(o.ast.sourceSpan.start)).map((o) => beatOf(o.t)).filter((v) => Number.isFinite(v));
  const grid = buildBarGrid({
    compiled,
    source,
    target,
    downbeat: input?.downbeat ?? null,
    lastSlotBeat: beats.length > 0 ? Math.max(...beats) : 0
  });
  if (!grid?.lab) {
    if (segs.length > 1) {
      warnings.push(`key.lab \u6709 ${segs.length} \u6BB5\u8C03\u6027\uFF0C\u4F46\u5C0F\u8282\u7F51\u683C\u5BF9\u4E0D\u4E0A downbeat.lab\uFF0C\u4E94\u7EBF\u8C31\u53EA\u6309\u539F\u8C03\u51FA\u8C03\u53F7`);
    }
    return null;
  }
  const startBeat = (k) => frac(Math.round((k === 0 ? 0 : grid.barEnds[k - 1]) * 1e6), 1e6);
  const out = [];
  for (const seg of segs) {
    if (!Number.isFinite(seg.start) || !seg.key) continue;
    let beat = null;
    for (let k = 0; k <= grid.barEnds.length; k += 1) {
      const sec = grid.barStart(k);
      if (sec !== void 0 && Math.abs(sec - seg.start) <= 0.05) {
        beat = startBeat(k);
        break;
      }
    }
    if (beat === null) {
      for (let k = 0; k <= grid.barEnds.length; k += 1) {
        const sec = grid.barStart(k);
        if (sec !== void 0 && sec >= seg.start) {
          beat = startBeat(k);
          break;
        }
      }
    }
    if (beat === null) continue;
    out.push({ t: beat, raw: keyToAbc(seg.key) });
  }
  out.sort((a, b) => cmp(a.t, b.t));
  if (out.length === 0) return null;
  if (cmp(out[0].t, ZERO2) > 0) out.unshift({ t: ZERO2, raw: out[0].raw });
  return out;
}
function realKeyTimeline(source, compiled, existing, input, warnings) {
  if (existing.length > 1) return [];
  const left = /^H\.left:.*?(?:原调|调性)\s*([A-G][#b]?m?)/m.exec(source)?.[1];
  if (!left) return [];
  const declared = parseKey(changeAt(existing, ZERO2)?.raw ?? "C", []);
  const timeline = labKeyTimeline(source, compiled, input, warnings) ?? [{ t: ZERO2, raw: left }];
  if (!sameSignature(parseKey(timeline[0].raw, []), parseKey(left, []))) return [];
  return timeline.every((k) => sameSignature(parseKey(k.raw, []), declared)) ? [] : timeline;
}
function fromJp(source, warnings = [], keyInput) {
  let compiled;
  try {
    compiled = compileScore2(source, { functions: pluginFunctions });
  } catch (error) {
    warnings.push(`jpFun \u7F16\u8BD1\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
  const errors = compiled.diagnostics.filter((d) => String(d.severity ?? "").includes("error"));
  for (const d of compiled.diagnostics) {
    const message = d.message ?? String(d);
    if (errors.includes(d)) warnings.push(`jpFun\uFF1A${message}`);
  }
  const voicesByTrack = /* @__PURE__ */ new Map();
  const seen = /* @__PURE__ */ new Set();
  const lyricByNode = lyricWordsByNode(compiled);
  const barLines = [];
  const voiceNames = /* @__PURE__ */ new Map();
  const meters = [];
  const keys = [];
  const symbolMarks = [];
  const textMarks = [];
  const foldLabelMarks = [];
  const graceByHost = /* @__PURE__ */ new Map();
  const arpByHost = /* @__PURE__ */ new Map();
  const arpByMember = /* @__PURE__ */ new Map();
  const foldMembers = /* @__PURE__ */ new Map();
  const consumedTexts = /* @__PURE__ */ new Set();
  let bpm = null;
  let postGraces = 0;
  let trilledTails = 0;
  let arpDownCount = 0;
  let invertedTurns = 0;
  const voiceOf = (track) => {
    let voice = voicesByTrack.get(track);
    if (!voice) {
      voice = { track, events: [] };
      voicesByTrack.set(track, voice);
    }
    return voice;
  };
  const textLines = (node) => {
    const ast = node?.ast;
    if (Array.isArray(ast?.lines)) return ast.lines.map((x) => String(x));
    return typeof ast?.text === "string" ? ast.text.split("\n") : [];
  };
  const foldTexts = /* @__PURE__ */ new Map();
  const preScanned = /* @__PURE__ */ new Set();
  const preScan = (node, texts) => {
    if (!node || typeof node !== "object" || preScanned.has(node)) return;
    preScanned.add(node);
    if (node.constructor?.name === "FoldTemporal") {
      const inner = [...texts];
      for (const member of node.members ?? []) {
        if (member?.constructor?.name === "TextTemporalNode") inner.push(...textLines(member));
      }
      for (const member of node.members ?? []) {
        if (member?.constructor?.name === "NoteTemporalNode") foldTexts.set(member, inner);
        preScan(member, inner);
      }
      return;
    }
    for (const member of node.members ?? []) preScan(member, texts);
    for (const child of node.children ?? []) preScan(child, texts);
  };
  const lowering = compiled.lowering;
  for (const column of lowering.columns ?? []) for (const node of column) preScan(node, []);
  const isHeaderText = (node) => {
    let parent = node?.ast?.parent;
    let guard = 0;
    while (parent && guard++ < 12) {
      if (String(parent.constructor?.name ?? "").includes("Head")) return true;
      parent = parent.parent;
    }
    return false;
  };
  const isLyricSugar = (node) => {
    const raw = node?.ast?.constructor?.def?.name;
    const names = Array.isArray(raw) ? raw : [raw];
    return names.includes("ruby");
  };
  const walk = (node, texts) => {
    if (!node || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    const name = node.constructor?.name ?? "";
    const t = node.t?.numerator !== void 0 ? asFrac(node.t) : null;
    if (name === "FoldTemporal") {
      const inner = [...texts];
      const members = [];
      for (const member of node.members ?? []) {
        if (member?.constructor?.name === "TextTemporalNode") {
          const lines = textLines(member);
          if (lines.some((line) => looksLikeChord(line.trim()))) {
            inner.push(...lines);
            consumedTexts.add(member);
          }
        } else if (member?.constructor?.name === "NoteTemporalNode") {
          members.push(member);
        }
      }
      foldMembers.set(node, members);
      for (const member of node.members ?? []) {
        if (member?.constructor?.name !== "TextTemporalNode") continue;
        const lines = textLines(member).map((line) => line.trim()).filter((line) => line && !looksLikeChord(line));
        if (lines.length > 0) {
          foldLabelMarks.push({ nodes: members, lines });
          consumedTexts.add(member);
        }
      }
      const arp = arpByHost.get(node);
      if (arp) for (const member of members) arpByMember.set(member, arp);
      for (const member of node.members ?? []) walk(member, inner);
      return;
    }
    if (name === "TextTemporalNode") {
      if (t && !consumedTexts.has(node) && !isHeaderText(node) && !isLyricSugar(node)) {
        const lines = textLines(node).filter((line) => line.trim().length > 0);
        if (lines.length > 0) {
          textMarks.push({ t, order: Number(node.order) || 0, track: node.track, lines });
        }
      }
      return;
    }
    if (name === "SymbolTemporal" && t) {
      const mark = String(node.ast?.definition?.name ?? "");
      if (mark && /^tr\+/.test(mark)) trilledTails += 1;
      if (mark) symbolMarks.push({ t, order: Number(node.order) || 0, track: node.track, name: mark });
      return;
    }
    if (name === "GraceTemporal") {
      const graces = [];
      for (const grace of node.graces ?? []) {
        if (typeof grace?.resolvedMidi === "number") graces.push(grace.resolvedMidi);
      }
      if (graces.length > 0 && node.host) {
        const list = graceByHost.get(node.host) ?? [];
        list.push(...graces);
        graceByHost.set(node.host, list);
        if (String(node.ast?.side ?? node.side ?? "pre") === "post") postGraces += 1;
      }
      if (node.host) walk(node.host, texts);
      return;
    }
    if (name === "ArpeggioTemporal") {
      const dir = String(node.direction ?? node.ast?.direction ?? "up").toLowerCase() === "down" ? "down" : "up";
      if (dir === "down") arpDownCount += 1;
      if (node.host) {
        arpByHost.set(node.host, dir);
        walk(node.host, texts);
      }
      return;
    }
    if (name === "VoiceNameTemporal") {
      const raw = String(node.ast?.name ?? "").trim();
      const clean = raw.replace(/^\*+|\*+$/g, "").trim();
      if (clean && node.track && !voiceNames.has(node.track)) voiceNames.set(node.track, clean);
      return;
    }
    if (name === "NoteTemporalNode" && t) {
      const midi = typeof node.resolvedMidi === "number" ? node.resolvedMidi : null;
      voiceOf(node.track).events.push({
        t,
        dur: asFrac(node.T),
        kind: midi === null ? "rest" : "note",
        midi,
        chords: (foldTexts.get(node) ?? texts).filter(looksLikeChord).slice(0, 1),
        dash: false,
        order: Number(node.order) || 0,
        node,
        sp: sourceSpanOf(node),
        written: midi === null ? void 0 : writtenOf(node),
        lyric: lyricByNode.get(node.ast),
        decorations: [],
        postDecorations: [],
        annotations: [],
        graces: graceByHost.get(node) ?? [],
        arpeggio: arpByMember.get(node),
        chordMidis: []
      });
      return;
    }
    if (name === "DashTemporalNode" && t) {
      voiceOf(node.track).events.push({
        t,
        dur: asFrac(node.T),
        kind: "rest",
        midi: null,
        chords: [],
        dash: true,
        order: Number(node.order) || 0,
        node,
        sp: sourceSpanOf(node),
        decorations: [],
        postDecorations: [],
        annotations: [],
        graces: [],
        chordMidis: []
      });
      return;
    }
    if (name.endsWith("BarTemporalNode") && t) {
      barLines.push({ t, type: Number(node.ast?.type) || 0 });
      return;
    }
    if (name === "MeterTemporal" && t) {
      const num = Number(node.ast?.numerator);
      const den = Number(node.ast?.denominator);
      if (num > 0 && den > 0) meters.push({ t, meter: [num, den] });
      return;
    }
    if (name === "KeyTemporalNode" && t) {
      const tonality = String(node.ast?.tonality ?? "").replace(/[0-9,']+$/, "");
      const display = typeof node.ast?.displayName === "string" ? node.ast.displayName.trim() : "";
      const acc = typeof node.ast?.displayAcc === "string" ? node.ast.displayAcc.trim() : "";
      const raw = tonality || (display ? display + (/[#b]$/.test(display) ? "" : acc) : "");
      if (raw) keys.push({ t, raw });
      return;
    }
    if (name === "TempoTemporalNode") {
      const value = Number(node.ast?.bpm);
      if (bpm === null && Number.isFinite(value) && value > 0) bpm = value;
      return;
    }
    for (const member of node.members ?? []) walk(member, texts);
    for (const child of node.children ?? []) walk(child, texts);
  };
  for (const column of lowering.columns ?? []) for (const node of column) walk(node, []);
  const merged = /* @__PURE__ */ new Map();
  const nodeToEvent = /* @__PURE__ */ new Map();
  for (const voice of voicesByTrack.values()) {
    voice.events.sort((a, b) => cmp(a.t, b.t) || a.order - b.order);
    const out = [];
    for (const event of voice.events) {
      if (event.dash) {
        const prev = out[out.length - 1];
        if (prev) {
          prev.dur = add(prev.dur, event.dur);
          if (event.node) nodeToEvent.set(event.node, prev);
        } else warnings.push("\u589E\u65F6\u7EBF\u524D\u9762\u6CA1\u6709\u53EF\u5EF6\u7EED\u7684\u97F3\uFF0C\u5DF2\u5FFD\u7565");
        continue;
      }
      const last = out[out.length - 1];
      if (last && cmp(last.t, event.t) === 0) {
        if (last.kind === "note" && event.kind === "note" && event.midi !== null) {
          last.chordMidis.push(event.midi);
          if (event.arpeggio) last.arpeggio = event.arpeggio;
          if (event.node) nodeToEvent.set(event.node, last);
        }
        continue;
      }
      if (toNumber(event.dur) <= 0) continue;
      out.push(event);
      if (event.node) nodeToEvent.set(event.node, event);
    }
    merged.set(voice.track, out);
  }
  for (const mark of foldLabelMarks) {
    let target;
    for (const node of mark.nodes) {
      target = nodeToEvent.get(node);
      if (target) break;
    }
    if (target) target.annotations.push(...mark.lines);
  }
  const fallbackTrack = [...merged.keys()][0];
  for (const mark of symbolMarks) {
    const events = merged.get(mark.track) ?? (merged.size === 1 ? merged.get(fallbackTrack) : void 0);
    if (!events || events.length === 0) continue;
    let target;
    for (const ev of events) {
      if (cmp(ev.t, mark.t) < 0 || cmp(ev.t, mark.t) === 0 && ev.order < mark.order) target = ev;
      else break;
    }
    if (!target) target = events.find((ev) => cmp(ev.t, mark.t) >= 0);
    if (!target) target = events[events.length - 1];
    if (!target) continue;
    const deco = symbolMark(mark.name);
    if (mark.name.toLowerCase() === "iturn") invertedTurns += 1;
    target.decorations.push(...deco.decorations);
    target.annotations.push(...deco.annotations);
    if (deco.dot) target.decorations.push(".");
  }
  for (const mark of textMarks) {
    const events = merged.get(mark.track) ?? (merged.size === 1 ? merged.get(fallbackTrack) : void 0);
    if (!events || events.length === 0) continue;
    let target = events.find((ev) => cmp(ev.t, mark.t) === 0 && ev.order > mark.order) ?? events.find((ev) => cmp(ev.t, mark.t) > 0) ?? events[events.length - 1];
    for (const line of mark.lines) {
      const text = line.trim();
      if (!text) continue;
      if (looksLikeChord(text)) target.chords.push(text);
      else target.annotations.push(text);
    }
  }
  const eventOf = (node) => {
    const direct = nodeToEvent.get(node);
    if (direct) return direct;
    for (const member of foldMembers.get(node) ?? []) {
      const hit = nodeToEvent.get(member);
      if (hit) return hit;
    }
    return void 0;
  };
  for (const attachment of lowering.attachments ?? []) {
    if (attachment?.constructor?.name !== "TieLayoutAttachment") continue;
    const points = attachment.endPoints ?? [];
    for (let i = 0; i + 1 < points.length; i += 1) {
      const a = eventOf(points[i]);
      const b = eventOf(points[i + 1]);
      if (!a || !b || a === b) continue;
      const [first, second] = cmp(a.t, b.t) <= 0 ? [a, b] : [b, a];
      if (first.kind === "note" && second.kind === "note") first.tieToNext = true;
    }
  }
  const tupletNormal = (node) => {
    let parent = node?.ast?.parent;
    let guard = 0;
    while (parent && guard++ < 12) {
      if (parent.constructor?.name === "TupletFunction") {
        const normal = Number(parent.normal);
        if (Number.isFinite(normal) && normal > 0) return normal;
      }
      parent = parent.parent;
    }
    return 0;
  };
  const approximated = /* @__PURE__ */ new Set();
  const noteApprox = (text) => {
    approximated.add(text);
  };
  const voltaRanges = [];
  let beamGroupSeq = 0;
  for (const attachment of lowering.attachments ?? []) {
    const kind = attachment?.constructor?.name;
    if (kind === "DynAttachment") {
      const from = eventOf(attachment.fromHost);
      const to = eventOf(attachment.toHost);
      if (!from || !to || from === to) continue;
      const strong = Number(attachment.dv) >= 0;
      from.decorations.push(strong ? "crescendo(" : "diminuendo(");
      to.postDecorations.push(strong ? "crescendo)" : "diminuendo)");
      continue;
    }
    if (kind === "GlissAttachment") {
      const [a, b] = attachment.endPoints ?? [];
      const first = eventOf(a);
      const second = eventOf(b);
      const to = first && second ? cmp(first.t, second.t) <= 0 ? second : first : void 0;
      if (to) {
        to.annotations.push("gliss.");
        noteApprox("\u6ED1\u97F3\u7EBF\u6539\u7528 `gliss.` \u6587\u5B57\u6807\u6CE8\uFF08abcjs \u4E0D\u652F\u6301\u6ED1\u97F3\u7EBF\uFF09");
      }
      continue;
    }
    if (kind === "SlideAttachment") {
      const host = eventOf(attachment.endPoints?.[0] ?? attachment.host);
      if (host) {
        host.annotations.push("gliss.");
        noteApprox("\u6ED1\u97F3\u7EBF\u6539\u7528 `gliss.` \u6587\u5B57\u6807\u6CE8\uFF08abcjs \u4E0D\u652F\u6301\u6ED1\u97F3\u7EBF\uFF09");
      }
      continue;
    }
    if (kind === "OttavaAttachment") {
      const [a, b] = attachment.endPoints ?? [];
      const first = eventOf(a);
      const last = eventOf(b);
      const shift = Number(attachment.ast?.shift);
      if (first && last && Number.isFinite(shift) && shift !== 0) {
        first.annotations.push(ottavaLabel(shift));
        last.annotations.push("loco");
        noteApprox("\u516B\u5EA6\u8BB0\u53F7\u6539\u7528 `8va`/`loco` \u6587\u5B57\u6807\u6CE8\uFF08abcjs \u4E0D\u652F\u6301\u516B\u5EA6\u62EC\u7EBF\uFF09");
      }
      continue;
    }
    if (kind === "VoltaAttachment") {
      const from = eventOf(attachment.from);
      const to = eventOf(attachment.to);
      const passes = (attachment.ast?.passes ?? []).map(Number).filter((n) => Number.isFinite(n) && n > 0);
      if (from && to && passes.length > 0) voltaRanges.push({ from, to, passes });
      continue;
    }
    if (kind === "BeamLayoutAttachment" && attachment.explicit) {
      const targets = [...new Set((attachment.endPoints ?? []).map(eventOf).filter(Boolean))];
      if (targets.length < 2) continue;
      const group = ++beamGroupSeq;
      for (const target of targets) target.beamGroup = group;
      continue;
    }
    if (kind === "TremoloAttachment") {
      const nodes = [...attachment.nodes ?? [], ...attachment.endPoints ?? []];
      const targets = [...new Set(nodes.map(eventOf).filter(Boolean))];
      const target = targets.find((ev) => ev.kind === "note") ?? targets[0];
      if (target) {
        target.annotations.push("trem.");
        noteApprox("\u9707\u97F3\u6539\u7528 `trem.` \u6587\u5B57\u6807\u6CE8\uFF08abcjs \u4E0D\u652F\u6301\u9707\u97F3\u8BB0\u53F7\uFF09");
      }
      continue;
    }
    if (kind === "TupletLayoutAttachment") {
      const endpoints = attachment.endPoints ?? [];
      const events = [];
      for (const node of endpoints) {
        const ev = eventOf(node);
        if (ev && !events.includes(ev)) events.push(ev);
      }
      if (events.length === 0) continue;
      const actual = Number(attachment.actual) || events.length;
      const normal = tupletNormal(endpoints[0]) || events.length;
      const r = events.length;
      events.forEach((ev, i) => {
        ev.tuplet = { p: actual, q: normal, r };
        ev.tupletStart = i === 0;
        ev.writtenDur = frac(ev.dur.num * actual, ev.dur.den * normal);
      });
      continue;
    }
  }
  for (const text of approximated) warnings.push(text);
  if (arpDownCount > 0) warnings.push(`\u6709 ${arpDownCount} \u5904\u5411\u4E0B\u7436\u97F3\uFF0CABC \u53EA\u6709\u5411\u4E0A\u7436\u97F3\u8BB0\u53F7\uFF0C\u5DF2\u6309\u5411\u4E0A\u8BB0\u8C31`);
  if (invertedTurns > 0) warnings.push(`\u6709 ${invertedTurns} \u5904\u56DE\u97F3\uFF0Cabcjs \u753B\u4E0D\u51FA\u53CD\u5411\u56DE\u97F3\uFF0C\u5DF2\u6309\u666E\u901A\u56DE\u97F3\u8BB0\u8C31`);
  if (postGraces > 0) warnings.push(`\u6709 ${postGraces} \u5904\u540E\u501A\u97F3\uFF0CABC \u6CA1\u6709\u540E\u501A\u97F3\u5199\u6CD5\uFF0C\u5DF2\u6309\u524D\u501A\u97F3\u8BB0\u8C31`);
  if (trilledTails > 0) warnings.push(`\u6709 ${trilledTails} \u5904\u5E26\u6CE2\u6D6A\u5C3E\u7684\u98A4\u97F3\uFF0C\u4E94\u7EBF\u8C31\u53EA\u753B\u666E\u901A\u98A4\u97F3\u8BB0\u53F7`);
  const mergedBars = /* @__PURE__ */ new Map();
  for (const line of barLines) {
    const key = `${line.t.num}/${line.t.den}`;
    const prev = mergedBars.get(key);
    if (prev) prev.type = mergeBarType(prev.type, line.type);
    else mergedBars.set(key, { t: line.t, type: line.type });
  }
  const sortedBars = [...mergedBars.values()].sort((a, b) => cmp(a.t, b.t));
  const sortedMeters = [...meters].sort((a, b) => cmp(a.t, b.t));
  const sortedKeys = [...keys].sort((a, b) => cmp(a.t, b.t));
  const realKeys = realKeyTimeline(source, compiled, sortedKeys, keyInput, warnings);
  const keyTimeline = realKeys.length > 0 ? realKeys : sortedKeys;
  const keyCache = /* @__PURE__ */ new Map();
  const keyAt = (at) => {
    const raw = changeAt(keyTimeline, at)?.raw ?? "C";
    let key = keyCache.get(raw);
    if (!key) {
      key = parseKey(raw, warnings);
      keyCache.set(raw, key);
    }
    return key;
  };
  const meterAt = (at) => changeAt(sortedMeters, at)?.meter ?? DEFAULT_METER;
  const opening = sortedBars.length > 0 && cmp(sortedBars[0].t, ZERO2) === 0 ? sortedBars[0] : null;
  const endLines = opening ? sortedBars.slice(1) : sortedBars;
  const barIndexOf = (t) => {
    let count = 0;
    for (const line of endLines) {
      if (cmp(line.t, t) <= 0) count += 1;
      else break;
    }
    return count;
  };
  const voices = [];
  const lastLineT = endLines.length > 0 ? endLines[endLines.length - 1].t : null;
  const hasTail = [...merged.values()].some((events) => events.some((event) => lastLineT === null || cmp(event.t, lastLineT) > 0));
  const barCount = Math.max(endLines.length + (hasTail ? 1 : 0), 1);
  const assigned = /* @__PURE__ */ new Map();
  for (const [track, events] of merged) {
    const byBar = /* @__PURE__ */ new Map();
    for (const event of events) {
      const index2 = barIndexOf(event.t);
      const list = byBar.get(index2) ?? [];
      list.push(event);
      byBar.set(index2, list);
    }
    assigned.set(track, byBar);
  }
  let index = 1;
  const orderedTracks = [...merged.entries()].sort((a, b) => {
    const at = a[1][0]?.t ?? ZERO2;
    const bt = b[1][0]?.t ?? ZERO2;
    return cmp(at, bt);
  });
  for (const [track, events] of orderedTracks) {
    const byBar = assigned.get(track);
    const bars = [];
    let noteCount = 0;
    for (let bar = 0; bar < barCount; bar += 1) {
      const start = bar === 0 ? ZERO2 : endLines[bar - 1].t;
      const barKey = keyAt(start);
      const barEvents = [];
      for (const raw of byBar.get(bar) ?? []) {
        const event = {
          kind: raw.kind,
          midi: raw.midi,
          letter: null,
          accidental: 0,
          explicitAcc: false,
          octave: 0,
          dur: raw.dur,
          chords: raw.chords,
          key: barKey,
          sp: raw.sp,
          written: raw.written,
          lyric: raw.kind === "note" ? raw.lyric : void 0
        };
        if (raw.decorations.length > 0) event.decorations = [...raw.decorations];
        if (raw.postDecorations.length > 0) event.postDecorations = [...raw.postDecorations];
        if (raw.annotations.length > 0) event.annotations = [...raw.annotations];
        if (raw.graces.length > 0) event.graces = [...raw.graces];
        if (raw.chordMidis.length > 0) event.chordMidis = [...raw.chordMidis];
        if (raw.arpeggio) event.arpeggio = raw.arpeggio;
        if (raw.tuplet) event.tuplet = raw.tuplet;
        if (raw.tupletStart) event.tupletStart = true;
        if (raw.writtenDur) event.writtenDur = raw.writtenDur;
        if (raw.beamGroup !== void 0) event.beamGroup = raw.beamGroup;
        if (raw.kind === "note" && raw.midi !== null) {
          const spelled = spellPitch(raw.midi, barKey);
          event.letter = spelled.letter;
          event.accidental = spelled.accidental;
          event.octave = spelled.octave;
          event.explicitAcc = true;
          noteCount += 1;
        }
        if (raw.tieToNext) event.tieToNext = true;
        barEvents.push(event);
      }
      const endQN = endLines[bar]?.t;
      bars.push({
        index: bar,
        barType: bar < endLines.length ? endLines[bar].type : 0,
        startType: bar === 0 ? opening?.type ?? 0 : 0,
        events: barEvents,
        meter: meterAt(start),
        key: barKey,
        // 小节线的落点就是这一小节的实际长度（弱起短、没写满短）；最后一小节没有下一条线，不填
        lengthQN: endQN ? endQN.num / endQN.den - start.num / start.den : void 0
      });
    }
    const name = orderedTracks.length === 1 ? "Melody" : `V${index}`;
    const display = orderedTracks.length > 1 ? voiceNames.get(track) || "" : "";
    index += 1;
    voices.push({ name, display, bars, noteCount });
  }
  for (const range of voltaRanges) {
    const fromBar = barIndexOf(range.from.t);
    for (const voice of voices) {
      const bar = voice.bars[fromBar];
      if (bar) bar.volta = [...range.passes];
    }
  }
  if (voices.length === 0 || voices.every((v) => v.noteCount === 0)) {
    warnings.push("\u7B80\u8C31\u91CC\u6CA1\u6709\u53EF\u6392\u6210\u4E94\u7EBF\u8C31\u7684\u97F3\u7B26");
    return null;
  }
  if (voices.length > 1) {
    const names = voices.map((v) => v.display || v.name);
    warnings.push(`\u7B80\u8C31\u6709 ${voices.length} \u4E2A\u58F0\u90E8\uFF0C\u4E94\u7EBF\u8C31\u5206\u8C31\u8868\u8F93\u51FA\uFF1A${names.join(" / ")}`);
  }
  const title = /\bH\.title:\s*(.+)/.exec(source)?.[1]?.trim() ?? "";
  const unitLen = frac(1, 4);
  return {
    title,
    meter: meterAt(ZERO2),
    unitLen,
    bpm,
    key: keyAt(ZERO2),
    voices,
    warnings
  };
}

// src/webstaff.ts
function staffFromJp(source, fallbackTitle = "", words, keys) {
  const warnings = [];
  try {
    const score = fromJp(source, warnings, keys);
    if (score === null) {
      return { error: warnings.join("\uFF1B") || "\u7B80\u8C31\u811A\u672C\u89E3\u6790\u4E0D\u51FA\u5C0F\u8282", warnings };
    }
    const withLyric = words && words.length > 0 ? attachWords(score, words) : score;
    const { abc, map } = scoreToAbc(withLyric, { title: score.title || fallbackTitle });
    return {
      abc,
      map,
      title: score.title || fallbackTitle,
      bars: score.voices[0]?.bars.length ?? 0,
      notes: score.voices.reduce((sum, voice) => sum + voice.noteCount, 0),
      warnings
    };
  } catch (error) {
    return { error: error?.message ?? String(error), warnings };
  }
}
function attachWords(score, words) {
  const byStart = /* @__PURE__ */ new Map();
  for (const w of words) if (!byStart.has(w.at)) byStart.set(w.at, w.word);
  const voices = score.voices.map((voice) => ({
    ...voice,
    bars: voice.bars.map((bar) => ({
      ...bar,
      events: bar.events.map((ev) => {
        if (ev.kind !== "note" || ev.lyric !== void 0 || !ev.sp) return ev;
        const word = byStart.get(ev.sp[0]);
        return word === void 0 ? ev : { ...ev, lyric: word };
      })
    }))
  }));
  return { ...score, voices };
}
export {
  staffFromJp
};

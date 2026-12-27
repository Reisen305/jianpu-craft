#!/usr/bin/env node

// src/cli.ts
import { existsSync as existsSync5, readdirSync, readFileSync as readFileSync4, writeFileSync as writeFileSync2, mkdirSync as mkdirSync2, accessSync, constants } from "node:fs";
import { homedir as homedir2 } from "node:os";
import { basename, dirname as dirname2, join as join5, resolve } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";

// src/fromlab.ts
import { readFileSync as readFileSync2, existsSync as existsSync2 } from "node:fs";
import { join as join2 } from "node:path";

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
var toNumber = (a) => a.num / a.den;
var eq = (a, b) => a.num * b.den === b.num * a.den;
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
function parseKey(raw, warnings2) {
  const text = raw.trim().replace(/\s+/g, "");
  const m = /^([A-G])([#b]?)(m(in)?|maj|major)?$/i.exec(text);
  if (!m) {
    warnings2.push(`\u65E0\u6CD5\u8BC6\u522B\u7684\u8C03\u53F7\u300C${raw}\u300D\uFF0C\u6309 C \u5927\u8C03\u5904\u7406`);
    return { tonic: "C", tonicAcc: 0, minor: false, signature: {} };
  }
  let tonic = m[1].toUpperCase();
  let tonicAcc = m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0;
  const minor = (m[3] ?? "").toLowerCase().startsWith("m") && (m[3] ?? "").toLowerCase() !== "maj";
  const table = minor ? MINOR_SIGNATURE : MAJOR_SIGNATURE;
  const nameOf = (letter, acc) => letter + (acc === 1 ? "#" : acc === -1 ? "b" : "");
  let keyName2 = nameOf(tonic, tonicAcc);
  if (!(keyName2 in table)) {
    const pc = ((SEMITONE[tonic] + tonicAcc) % 12 + 12) % 12;
    const friendly = (minor ? MINOR_TONIC_NORMALIZE : MAJOR_TONIC_NORMALIZE)[pc];
    const fm = friendly ? /^([A-G])([#b]?)(m?)$/.exec(friendly) : null;
    if (fm) {
      warnings2.push(`\u8C03\u53F7\u300C${keyName2}\u300D\u6309\u7B49\u97F3\u62FC\u5199\u300C${friendly}\u300D\u5904\u7406`);
      tonic = fm[1];
      tonicAcc = fm[2] === "#" ? 1 : fm[2] === "b" ? -1 : 0;
      keyName2 = nameOf(tonic, tonicAcc);
    }
  }
  return { tonic, tonicAcc, minor, signature: { ...table[keyName2] ?? {} } };
}
function keyForPitchClass(pc, minor) {
  const p = (pc % 12 + 12) % 12;
  const name = (minor ? MINOR_TONIC_NORMALIZE : MAJOR_TONIC_NORMALIZE)[p];
  return parseKey(name, []);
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

// src/labels.ts
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
function readTimes(dir, name) {
  const path = join(dir, name);
  if (!existsSync(path)) return [];
  const out = [];
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const t = line.trim().split(/\s+/)[0];
    if (!t) continue;
    const value = Number(t);
    if (Number.isFinite(value)) out.push(value);
  }
  return out;
}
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
function readLab(dir, name) {
  const path = join(dir, name);
  if (!existsSync(path)) return [];
  return parseLabRows(readFileSync(path, "utf8"));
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
function readAnnotations(dir) {
  const keys = readLab(dir, "key.lab");
  const chordPath = join(dir, "chord.lab");
  return {
    key: keys[0] ?? null,
    chords: parseChordLab(existsSync(chordPath) ? readFileSync(chordPath, "utf8") : ""),
    beats: readLab(dir, "beat.lab").map((e) => e.start),
    downbeats: readLab(dir, "downbeat.lab").map((e) => e.start),
    structure: readLab(dir, "structure.lab")
  };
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
  const stretch2 = [];
  const push = (slot, weight, canStretch) => {
    if (japanese && slot.length === 1 && SMALL_KANA.test(slot) && slots.length > 0 && KANA.test(slots[slots.length - 1])) {
      slots[slots.length - 1] += slot;
      return;
    }
    slots.push(slot);
    weights.push(Math.max(1, weight));
    stretch2.push(canStretch);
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
  return { slots, weights, stretch: stretch2 };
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
  const stretch2 = [];
  const ruby = [];
  const push = (slot, weight, canStretch, mark) => {
    if (slot.length === 1 && SMALL_KANA.test(slot) && slots.length > 0 && KANA.test(slots[slots.length - 1])) {
      slots[slots.length - 1] += slot;
      return;
    }
    slots.push(slot);
    weights.push(Math.max(1, weight));
    stretch2.push(canStretch);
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
  return { slots, weights, stretch: stretch2, ruby };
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
  let hits2 = 0;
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
      if (new RegExp(ZH_TRANSLATION_HINT.source).test(tail)) hits2 += 1;
      break;
    }
  }
  return hits2 >= 2 && hits2 * 2 >= mixed;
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
  let hits2 = 0;
  for (const text of lines) {
    if (latinWords(text) < 2 || hanChars(text) < 1) continue;
    mixed += 1;
    if (latinColumnCut(text) >= 0) hits2 += 1;
  }
  return hits2 >= 3 && hits2 * 2 >= mixed;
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
function barSeconds(bar) {
  if (typeof bar.startSec !== "number" || typeof bar.endSec !== "number" || !bar.meter) return null;
  const barQN = bar.meter[0] * 4 / bar.meter[1];
  const span = bar.endSec - bar.startSec;
  return span > 0 && barQN > 0 ? { start: bar.startSec, secPerQN: span / barQN } : null;
}
var lyricKey = (voice, bar, event) => `${voice}|${bar}|${event}`;
var LYRIC_SLOT_MIN_PX = 15.2;
var LYRIC_PX_PER_LATIN = 11.5;
var LYRIC_PX_PER_WIDE = 15.84;
var LINE_BUDGET = 115;
var LYRIC_CONTENT_PX = 730;
var LYRIC_GAP_PX = 4;
var WIDE_CHAR = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/;
function lyricSlotWidthPx(slot) {
  const text = slot.replace(/@+$/, "").trim();
  if (!text || /^-+$/.test(text)) return LYRIC_SLOT_MIN_PX;
  let px2 = 0;
  for (const ch of text) {
    if (/[A-Za-z]/.test(ch)) px2 += LYRIC_PX_PER_LATIN;
    else if (WIDE_CHAR.test(ch)) px2 += LYRIC_PX_PER_WIDE;
    else px2 += 4;
  }
  return Math.max(LYRIC_SLOT_MIN_PX, px2);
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
var LYRIC_OPENING_PUNCTUATION = new Set("\uFF08([\uFF3B\uFF5B\u3008\u300A\u300C\u300E\u3010\u3014\u3016\u3018\u301A\u2018\u201C");
var LYRIC_SILENT_PUNCTUATION = /* @__PURE__ */ new Set([
  ...LYRIC_OPENING_PUNCTUATION,
  ...`\uFF0C\u3002\uFF01\uFF1F\uFF1B\uFF1A\u3001,.!?;:\uFF09)]\uFF3D\uFF5D\u3009\u300B\u300D\u300F\u3011\u3015\u3017\u3019\u301B\u2019\u201D"'\u2026\u2014\u2013`
]);
var lyricLineKey = (line) => `${Math.round(line.start * 100)}|${line.text}`;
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
function pickWords(targets, sung, S, ornament2, pickup, headStamp) {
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
    if (ornament2[sung[k]]) useCost[k] += LYRIC_USE_ORNAMENT;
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
  const { ornament: ornament2 } = ornamentPickups(targets, lines);
  const ok = singable ?? ((i) => !targets[i].isRest && !ornament2[i]);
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
function weightedSpans(targets, sung, weights, stretch2) {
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
      else c += stretch2[i] ? LYRIC_SPAN_STRETCH : LYRIC_SPAN_OVER;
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
  const warnings2 = [];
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
  const { ornament: ornament2, pickupStamp } = ornamentPickups(targets, lines);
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
        const ownHead = firstBefore >= 0 && (targets[firstBefore].t >= line.start - LYRIC_ONSET_TOL && targets[firstBefore].t <= line.start + LYRIC_ONSET_TOL || pickupStamp[firstBefore] === line.start) && !(prevNearer && fits >= S) && !(ornament2[firstBefore] && fits >= S);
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
    const realAttacks = attacksAll.filter((i) => !ornament2[i]);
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
        ...pickWords(targets, sung.slice(cut), pair[1], ornament2, pickupHere)
      ];
      if (U === S) stats.exact += 1;
    } else if (U === S) {
      counts = sung.map(() => 1);
      stats.exact += 1;
    } else if (U > S) {
      counts = pickWords(targets, sung, S, ornament2, pickupHere, line.start);
    } else {
      counts = sung.map(() => 1);
      stats.missing += S - U;
      stats.overflow += 1;
      if (stats.overflow <= 8) {
        warnings2.push(`\u6B4C\u8BCD\u7B2C ${li + 1} \u884C\uFF08${line.start.toFixed(1)}s\uFF09${S} \u4E2A\u5B57\u53EA\u6709 ${U} \u4E2A\u8D77\u97F3\uFF0C\u591A\u51FA\u7684 ${S - U} \u4E2A\u5B57\u6CA1\u6709\u843D\u70B9\uFF1A${line.text.slice(0, 24)}`);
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
    warnings2.unshift(`\u6709 ${stats.missing} \u4E2A\u5B57\u5728\u672C\u4E50\u53E5\u501F\u4E0D\u5230\u97F3\u3001\u53EA\u80FD\u7559\u7A7A\uFF08\u5206\u5E03\u5728 ${stats.overflow} \u884C\uFF09`);
  }
  if (stats.borrowed > 0) {
    warnings2.push(`\u6709 ${stats.borrowed} \u884C\u5B57\u6BD4\u97F3\u591A\uFF0C\u5DF2\u5F80\u540E\u501F\u97F3`);
  }
  if (stats.unmatched > 0) {
    warnings2.unshift(`\u6B4C\u8BCD\u6709 ${stats.unmatched} \u884C\u843D\u5728\u6CA1\u6709\u97F3\u7B26\u7684\u65F6\u95F4\u91CC\uFF0C\u8FD9\u4E9B\u5B57\u4E0A\u4E0D\u4E86\u8C31\uFF1A${homeless.join("\u3001")}${stats.unmatched > homeless.length ? " \u2026" : ""}`);
  }
  const solfaFilled = options.solfa ? fillSolfa(slots, targets) : 0;
  return { slots, ruby, warnings: warnings2.slice(0, 12), stats, detail, solfaFilled };
}
function voiceTargets(voice) {
  const targets = [];
  const keys = [];
  let tiedInto = false;
  for (const bar of voice.bars) {
    const sec = barSeconds(bar);
    if (!sec) return null;
    let qn = 0;
    for (const [index, ev] of bar.events.entries()) {
      const dur = ev.dur.num / ev.dur.den;
      const rest = ev.kind !== "note" || ev.singable === false;
      targets.push({
        t: sec.start + qn * sec.secPerQN,
        dur,
        durSec: dur * sec.secPerQN,
        isRest: rest,
        pitch: rest || ev.midi === null ? void 0 : String(ev.midi),
        midi: rest || ev.midi === null ? void 0 : ev.midi,
        isAttack: rest || !tiedInto,
        // 谱面拼写（含调号）才认：字母都拼不出来的事件（`letter: null`）没有写法可依据，
        // 留给唱名的走向判据，别把「没写法」当成「本位音」
        writtenAcc: ev.kind === "note" && ev.letter !== null ? ev.accidental : void 0
      });
      tiedInto = ev.kind === "note" && ev.tieToNext === true;
      keys.push(lyricKey(voice.name, bar.index, index));
      qn += dur;
    }
    const barQN = bar.meter[0] * 4 / bar.meter[1];
    const pad = barQN - qn;
    if (pad > 1e-9 && (bar.index > 0 || bar.events.length === 0)) {
      targets.push({
        t: sec.start + qn * sec.secPerQN,
        dur: pad,
        durSec: pad * sec.secPerQN,
        isRest: true,
        pitch: void 0,
        isAttack: false
      });
      keys.push(lyricKey(voice.name, bar.index, bar.events.length));
    }
  }
  return { targets, keys };
}
var PICKUP_CAP_QN = 1;
var PICKUP_REST_QN = 0.5;
var PICKUP_LINE_GRACE = 0.15;
var PICKUP_LINE_TAIL = 0.2;
function pickupGridOfVoice(voice) {
  const model = voiceTargets(voice);
  if (!model) return null;
  const bars = [];
  for (const b of voice.bars) {
    const sec = barSeconds(b);
    if (!sec) return null;
    bars.push({ start: sec.start, end: b.endSec, secPerQN: sec.secPerQN });
  }
  return { sounding: pickupSounding(model.targets), bars };
}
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
function planLyrics(voice, lines, options = {}) {
  const model = voiceTargets(voice);
  if (!model) return null;
  const { targets, keys } = model;
  if (targets.length === 0 || lines.length === 0 && !options.solfa) return null;
  const plan = planSlots(targets, lines, options);
  const byEvent = /* @__PURE__ */ new Map();
  const rubyByEvent = /* @__PURE__ */ new Map();
  plan.slots.forEach((slot, i) => {
    if (slot) byEvent.set(keys[i], slot);
  });
  plan.ruby.forEach((mark, i) => {
    if (mark) rubyByEvent.set(keys[i], mark);
  });
  const lineStartKeys = /* @__PURE__ */ new Set();
  const lineSeen = /* @__PURE__ */ new Set();
  plan.detail.forEach((d, i) => {
    if (!d || d.word === "-" || lineSeen.has(d.line)) return;
    lineSeen.add(d.line);
    lineStartKeys.add(keys[i]);
  });
  return {
    byEvent,
    rubyByEvent,
    lineStartKeys,
    warnings: plan.warnings,
    stats: plan.stats,
    solfaFilled: plan.solfaFilled
  };
}

// src/fromlab.ts
var SUBBEATS_PER_BEAT = 4;
function readBeats(path) {
  const rows = [];
  for (const line of readFileSync2(path, "utf8").split(/\r?\n/)) {
    const p = line.trim().split(/\s+/);
    if (p.length < 4) continue;
    const time = Number(p[0]);
    const beat = Number(p[1]);
    const beatsPerBar = Number(p[2]);
    const denominator = Number(p[3]);
    if (![time, beat, beatsPerBar, denominator].every(Number.isFinite)) continue;
    rows.push({ time, beat, beatsPerBar, denominator });
  }
  rows.sort((a, b) => a.time - b.time);
  return rows;
}
function readLab2(path) {
  if (!existsSync2(path)) return [];
  const out = [];
  for (const line of readFileSync2(path, "utf8").split(/\r?\n/)) {
    const p = line.trim().split(/\s+/);
    if (p.length < 3) continue;
    const start = Number(p[0]);
    const end = Number(p[1]);
    const pitch = Number(p[2]);
    if (![start, end, pitch].every(Number.isFinite) || end <= start) continue;
    out.push({ start, end, pitch: Math.round(pitch) });
  }
  out.sort((a, b) => a.start - b.start);
  return out;
}
function melodyOverlapShare(a, b) {
  const merge = (spans) => {
    const out = [];
    for (const [s, e] of spans.sort((x, y) => x[0] - y[0])) {
      const last = out[out.length - 1];
      if (last && s <= last[1] + 0.02) last[1] = Math.max(last[1], e);
      else out.push([s, e]);
    }
    return out;
  };
  const A = merge(a.map((n) => [n.start, n.end]));
  const B = merge(b.map((n) => [n.start, n.end]));
  if (A.length === 0 || B.length === 0) return void 0;
  const sum = (rows) => rows.reduce((acc, [s, e]) => acc + (e - s), 0);
  const union = sum(merge([...A, ...B]));
  if (union <= 0) return void 0;
  const inter = [];
  for (let i = 0, j = 0; i < A.length && j < B.length; ) {
    const s = Math.max(A[i][0], B[j][0]);
    const e = Math.min(A[i][1], B[j][1]);
    if (e > s) inter.push([s, e]);
    if (A[i][1] < B[j][1]) i += 1;
    else j += 1;
  }
  return sum(inter) / union;
}
function readMeterLab(dir) {
  const path = join2(dir, "meter.lab");
  if (!existsSync2(path)) return [];
  const out = [];
  for (const line of readFileSync2(path, "utf8").split(/\r?\n/)) {
    const p = line.trim().split(/\s+/);
    if (p.length < 3) continue;
    const start = Number(p[0]);
    const n = Number(p[1]);
    const d = Number(p[2]);
    if (![start, n, d].every(Number.isFinite) || n <= 0 || d <= 0) continue;
    out.push({ start, meter: [n, d] });
  }
  return out.sort((a, b) => a.start - b.start);
}
function applyMeterLab(bars, rows, warnings2, label = "") {
  if (rows.length === 0 || bars.length === 0) return 0;
  let changed = 0;
  let j = 0;
  for (const bar of bars) {
    while (j + 1 < rows.length && Math.abs(rows[j + 1].start - bar.start) <= Math.abs(rows[j].start - bar.start)) j += 1;
    const row = rows[j];
    if (Math.abs(row.start - bar.start) > 0.2) continue;
    const [n, d] = row.meter;
    if (bar.meter && bar.meter[0] === n && bar.meter[1] === d) continue;
    bar.meter = [n, d];
    const length = frac(n * 4, d);
    bar.length = length;
    bar.subQN = frac(length.num, length.den * n * SUBBEATS_PER_BEAT);
    changed += 1;
  }
  if (changed > 0) warnings2.push(`${label}meter.lab\uFF1A${changed} \u4E2A\u5C0F\u8282\u6309\u5916\u90E8\u62CD\u53F7\u6807\u6CE8\u6539\u5199\u4E86\u62CD\u53F7`);
  return changed;
}
function buildBars(beats) {
  const bars = [];
  let cur = [];
  const flush = (nextStart) => {
    if (cur.length === 0) return;
    const first = cur[0];
    const meter = [first.beatsPerBar, first.denominator];
    const length = frac(meter[0] * 4, meter[1]);
    const subQN = frac(length.num, length.den * meter[0] * SUBBEATS_PER_BEAT);
    const start = first.time;
    const end = nextStart !== null ? nextStart : cur.length > 1 ? cur[cur.length - 1].time + (cur[cur.length - 1].time - cur[cur.length - 2].time) : start + Number(length.num) / length.den * 0.6;
    bars.push({
      start,
      end,
      meter,
      length,
      subQN,
      events: [],
      beats: cur.map((r) => r.time),
      beatNums: cur.map((r) => r.beat)
    });
    cur = [];
  };
  for (const row of beats) {
    if (row.beat === 1 && cur.length > 0) flush(row.time);
    cur.push(row);
  }
  flush(null);
  return bars;
}
function tempoFromSpan(nIntervals, span) {
  if (nIntervals < 1 || !(span > 1)) return null;
  return Math.round(60 * nIntervals / span * 10) / 10;
}
function snapOffset(bar, t) {
  const beats = bar.beats;
  if (beats.length === 0) return 0;
  if (beats.length === 1) return 0;
  let i = 0;
  for (let k = 0; k < beats.length; k += 1) if (t >= beats[k] - 0.02) i = k;
  const lastIndex = beats.length - 1;
  const span = i < lastIndex ? beats[i + 1] - beats[i] : bar.end > beats[lastIndex] ? bar.end - beats[lastIndex] : beats[lastIndex] - beats[lastIndex - 1];
  if (span <= 0) return i * SUBBEATS_PER_BEAT;
  const nums = bar.beatNums;
  let base = i * SUBBEATS_PER_BEAT;
  let steps = 1;
  if (barBeatGap(bar)) {
    base = (nums[i] - nums[0]) * SUBBEATS_PER_BEAT;
    if (i < lastIndex) steps = nums[i + 1] - nums[i];
    else {
      const perBeat = (beats[lastIndex] - beats[0]) / (nums[lastIndex] - nums[0]);
      steps = perBeat > 0 ? Math.max(1, Math.round(span / perBeat)) : 1;
    }
  }
  let frac01 = (t - beats[i]) / span;
  if (frac01 < 0) frac01 = 0;
  if (frac01 > 1.6) frac01 = 1.6;
  return base + Math.round(frac01 * SUBBEATS_PER_BEAT * steps);
}
function barBeatGap(bar) {
  const nums = bar.beatNums;
  if (!nums || nums.length !== bar.beats.length || nums.length < 2) return false;
  if (nums[0] !== 1) return false;
  let gap = false;
  for (let k = 0; k < nums.length; k += 1) {
    if (!Number.isFinite(nums[k]) || nums[k] < 1) return false;
    if (k === 0) continue;
    if (nums[k] <= nums[k - 1]) return false;
    if (nums[k] !== nums[k - 1] + 1) gap = true;
  }
  return gap;
}
function pickKey(keyRows, t, fallback) {
  let hit = fallback;
  for (const row of keyRows) if (row.start <= t) hit = row.key;
  return hit;
}
function pullIntoPickup(keyRows, bars, notes, capQN = 1) {
  if (keyRows.length < 2) return;
  for (let i = 1; i < keyRows.length; i += 1) {
    const boundary = keyRows[i].start;
    const prevBoundary = keyRows[i - 1].start;
    const bi = bars.findIndex((b) => boundary >= b.start - 1e-6 && boundary < b.end - 1e-6);
    if (bi < 1) continue;
    const pb = bars[bi - 1];
    const barQN = pb.meter[0] * 4 / pb.meter[1];
    const secPerQN = (pb.end - pb.start) / barQN;
    const tol = Math.min(0.05, secPerQN * 0.3);
    const inBar = notes.filter((n) => n.start >= pb.start - 0.02 && n.end <= boundary + tol);
    let cur = boundary;
    let earliest = boundary;
    for (let guard = 0; guard < 16; guard += 1) {
      const hit = inBar.find((n) => Math.abs(n.end - cur) <= tol && n.start < cur - 1e-6);
      if (!hit) break;
      if (boundary - hit.start > capQN * secPerQN + 1e-9) break;
      if (hit.start <= prevBoundary + 1e-9) break;
      earliest = hit.start;
      cur = hit.start;
    }
    if (earliest === boundary) continue;
    if (notes.some((n) => n.end > pb.start + 1e-6 && n.start < earliest - 1e-6)) continue;
    keyRows[i].start = earliest;
  }
}
function makeEvent(note, subbeats, subQN, key) {
  const spelled = spellPitch(note.pitch, key);
  return {
    kind: "note",
    midi: note.pitch,
    letter: spelled.letter,
    accidental: spelled.accidental,
    explicitAcc: true,
    octave: spelled.octave,
    dur: frac(subbeats * subQN.num, subQN.den),
    chords: [],
    key
  };
}
function fillVoice(name, notes, bars, keyRows, fallbackKey, warnings2) {
  const snapped = [];
  let outside = 0;
  for (const note of notes) {
    let bi = -1;
    for (let k = 0; k < bars.length; k += 1) {
      if (note.start >= bars[k].start - 0.02 && note.start < bars[k].end - 5e-3) {
        bi = k;
        break;
      }
    }
    if (bi < 0) {
      outside += 1;
      continue;
    }
    const bar = bars[bi];
    const subQN = Number(bar.subQN.num) / bar.subQN.den;
    const secPerQN = (bar.end - bar.start) / (Number(bar.length.num) / bar.length.den);
    const subLenSec = secPerQN * subQN;
    const barSubbeats = Math.max(1, Math.round(Number(bar.length.num) / bar.length.den / subQN));
    let offset = snapOffset(bar, note.start);
    if (offset >= barSubbeats) offset = barSubbeats - 1;
    if (offset < 0) offset = 0;
    snapped.push({
      bar: bi,
      offset,
      pitch: note.pitch,
      end: note.end,
      rawDur: Math.max(1, Math.round((note.end - note.start) / subLenSec)),
      key: pickKey(keyRows, note.start, fallbackKey)
    });
  }
  if (outside > 0) warnings2.push(`${name}: ${outside} \u4E2A\u97F3\u843D\u5728\u62CD\u7F51\u683C\u4E4B\u5916\uFF0C\u5DF2\u8DF3\u8FC7`);
  const placed = [];
  let splitAtBar = 0;
  for (let k = 0; k < snapped.length; k += 1) {
    const cur = snapped[k];
    const bar = bars[cur.bar];
    const subQN = Number(bar.subQN.num) / bar.subQN.den;
    const barSubbeats = Math.max(1, Math.round(Number(bar.length.num) / bar.length.den / subQN));
    let subbeats = cur.rawDur;
    const next = snapped[k + 1];
    if (next && next.bar === cur.bar) subbeats = Math.max(1, Math.min(subbeats, next.offset - cur.offset));
    if (cur.offset + subbeats > barSubbeats) {
      const first = Math.max(1, barSubbeats - cur.offset);
      placed.push({ bar: cur.bar, offset: cur.offset, steps: first, pitch: cur.pitch, key: cur.key, tieToNext: true });
      let left = subbeats - first;
      let nextBar = cur.bar + 1;
      while (left > 0 && nextBar < bars.length) {
        const nb = bars[nextBar];
        const nbSub = Number(nb.subQN.num) / nb.subQN.den;
        const nbMax = Math.max(1, Math.round(Number(nb.length.num) / nb.length.den / nbSub));
        const take = Math.min(left, nbMax);
        placed.push({ bar: nextBar, offset: 0, steps: take, pitch: cur.pitch, key: cur.key, tieToNext: left > take });
        left -= take;
        nextBar += 1;
      }
      splitAtBar += 1;
      continue;
    }
    placed.push({ bar: cur.bar, offset: cur.offset, steps: subbeats, pitch: cur.pitch, key: cur.key, tieToNext: false });
  }
  if (splitAtBar > 0) warnings2.push(`${name}: ${splitAtBar} \u4E2A\u97F3\u8DE8\u5C0F\u8282\u7EBF\uFF0C\u5DF2\u62C6\u6210\u4E24\u6BB5\u5E76\u7528\u8FDE\u97F3\u5F27\u8FDE\u63A5`);
  const filled = buildBarEvents(bars, placed, warnings2, name);
  return {
    bars: bars.map((b, i) => ({
      index: i,
      barType: 0,
      events: filled[i],
      meter: b.meter,
      // 逐小节调性（key.lab 分段）：渲染层据此在转调处输出 @key / [K:]，
      // 全曲一个调会把 B 调段写成满谱升号（同じ空の下で实测）
      key: pickKey(keyRows, b.start, fallbackKey),
      // 真实秒数锚点：歌词通道按小节时长把 .lrc 的行圈到音上（beat.lab 路径有起止）
      startSec: b.start,
      endSec: b.end,
      // 实测拍点数换成 QN（弱起小节本来就是短的）；beat.lab 偶尔重复行，别超过声明长度
      lengthQN: Math.min(b.beats.length * 4 / b.meter[1], b.length.num / b.length.den)
    })),
    noteCount: snapped.length
  };
}
function normalizeBarLengths(bars, label, warnings2) {
  let trimmed = 0;
  for (const bar of bars) {
    if (!bar.meter || bar.events.length === 0) continue;
    const barQN = bar.meter[0] * 4 / bar.meter[1];
    let total = 0;
    for (const ev of bar.events) total += ev.dur.num / ev.dur.den;
    if (total <= barQN + 1e-9) continue;
    let excess = total - barQN;
    for (let i = bar.events.length - 1; i >= 0 && excess > 1e-9; i -= 1) {
      const ev = bar.events[i];
      const cur = ev.dur.num / ev.dur.den;
      const cut = Math.min(excess, cur);
      const left = cur - cut;
      if (left < 0.05) {
        bar.events.splice(i, 1);
        excess -= cur;
        trimmed += 1;
      } else {
        const scale = left / cur;
        ev.dur = frac(Math.max(1, Math.round(ev.dur.num * scale * 1e3)), ev.dur.den * 1e3);
        excess -= cut;
      }
    }
  }
  if (trimmed > 0) warnings2.push(`${label}: ${trimmed} \u4E2A\u97F3\u7684\u65F6\u503C\u8D85\u51FA\u5C0F\u8282\u7EBF\uFF0C\u5DF2\u4E22\u5F03`);
}
function parseFromLab(dir, warnings2, title = "", lyricStamps) {
  const fromEvents = parseFromEvents(dir, warnings2, title);
  if (fromEvents !== null) return fromEvents;
  const beatPath = join2(dir, "beat.lab");
  if (!existsSync2(beatPath)) return null;
  const beats = readBeats(beatPath);
  if (beats.length < 2) return null;
  const bars = buildBars(beats);
  applyMeterLab(bars, readMeterLab(dir), warnings2);
  const keyRows = [];
  const keyPath = join2(dir, "key.lab");
  if (existsSync2(keyPath)) {
    for (const line of readFileSync2(keyPath, "utf8").split(/\r?\n/)) {
      const p = line.trim().split(/\s+/);
      if (p.length < 3) continue;
      const t = Number(p[0]);
      if (!Number.isFinite(t)) continue;
      const start = bars.find((b) => Math.abs(b.start - t) <= 0.05)?.start ?? t;
      keyRows.push({ start, key: parseKey(abcKeyName(p[2]), warnings2) });
    }
    keyRows.sort((a, b) => a.start - b.start);
  }
  const mainKey = keyRows[0]?.key ?? parseKey("C", warnings2);
  const meterVotes = /* @__PURE__ */ new Map();
  for (const b of bars) {
    const key = `${b.meter[0]}/${b.meter[1]}`;
    meterVotes.set(key, (meterVotes.get(key) ?? 0) + 1);
  }
  const topMeter = [...meterVotes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "4/4";
  const meter = [
    Number(topMeter.split("/")[0]) || 4,
    Number(topMeter.split("/")[1]) || 4
  ];
  const beatBpm = tempoFromSpan(beats.length - 1, beats[beats.length - 1].time - beats[0].time);
  const bpm = beatBpm === null ? null : Math.round(beatBpm * (4 / meter[1]) * 10) / 10;
  const voices = [];
  const vocalNotes = readLab2(join2(dir, "melody_vocal.lab"));
  const insNotes = readLab2(join2(dir, "melody_instrumental.lab"));
  pullIntoPickup(keyRows, bars, [...vocalNotes, ...insNotes]);
  const vocal = fillVoice("Vocal", vocalNotes, deepCopyBars(bars), keyRows, mainKey, warnings2);
  if (vocal.noteCount > 0) voices.push({ name: "Vocal", ...vocal });
  const ins = fillVoice("Ins", insNotes, deepCopyBars(bars), keyRows, mainKey, warnings2);
  if (ins.noteCount > 0) voices.push({ name: "Ins", ...ins });
  if (voices.length === 0) return null;
  for (const v of voices) normalizeBarLengths(v.bars, v.name, warnings2);
  let mergedVoice;
  const fullNotes = readLab2(join2(dir, "melody_full.lab"));
  if (fullNotes.length > 0) {
    const fullWarnings = [];
    const full = fillVoice("Full", fullNotes, deepCopyBars(bars), keyRows, mainKey, fullWarnings);
    if (full.noteCount > 0) {
      mergedVoice = { name: "Full", ...full };
      const spans = vocalNotes.map((n) => [n.start - 0.05, n.end + 0.05]).sort((a, b) => a[0] - b[0]);
      for (const bar of mergedVoice.bars) {
        if (typeof bar.startSec !== "number" || typeof bar.endSec !== "number") continue;
        const barQN = bar.meter[0] * 4 / bar.meter[1];
        const secPerQN = barQN > 0 ? (bar.endSec - bar.startSec) / barQN : 0;
        let q = 0;
        for (const ev of bar.events) {
          const t = bar.startSec + q * secPerQN;
          const dur = ev.dur.num / ev.dur.den;
          ev.singable = ev.kind === "note" && spans.some(([s, e]) => t >= s && t < e);
          q += dur;
        }
      }
    }
  }
  warnings2.push(
    `\u7531\u6807\u6CE8\u76F4\u63A5\u751F\u6210\uFF08beat.lab ${beats.length} \u4E2A\u62CD\u70B9 / ${bars.length} \u5C0F\u8282\uFF0C\u672A\u7ECF\u8FC7 ABC\uFF09`
  );
  const sectionsAt = [];
  {
    const sp = join2(dir, "structure.lab");
    if (existsSync2(sp)) {
      try {
        for (const line of readFileSync2(sp, "utf8").split(/\r?\n/)) {
          const parts = line.trim().split(/\s+/);
          if (parts.length < 3) continue;
          const t = Number(parts[0]);
          if (!Number.isFinite(t) || t <= (bars[0]?.start ?? 0) + 0.05) continue;
          sectionsAt.push({ t, label: parts[2] });
        }
      } catch {
      }
    }
    sectionsAt.sort((a, b) => a.t - b.t);
  }
  const sectionsMerged = sectionsAt.filter((s, i) => i === 0 || s.label !== sectionsAt[i - 1].label);
  const secVoice = voices.find((v) => v.name === "Vocal") ?? voices[0];
  const sectionsPulled = pullSectionsToPickup(sectionsMerged, secVoice ? pickupGridOfVoice(secVoice) : null, lyricStamps);
  const sectionsByBar = [];
  for (const s of sectionsPulled) {
    const EPS = 0.05;
    let bi = bars.findIndex((b) => s.t >= b.start - EPS && s.t < b.end - EPS);
    if (bi < 0) bi = bars.findIndex((b) => s.t >= b.start - 0.02 && s.t < b.end);
    if (bi >= 0) sectionsByBar.push({ bar: bi, label: s.label, t: s.t });
  }
  sectionsByBar.sort((a, b) => a.bar - b.bar || a.t - b.t);
  return {
    title,
    meter,
    unitLen: frac(1, 16),
    bpm,
    key: mainKey,
    voices,
    warnings: warnings2,
    sectionsByBar,
    mergedVoice,
    voiceOverlapShare: melodyOverlapShare(vocalNotes, insNotes)
  };
}
function deepCopyBars(bars) {
  return bars.map((b) => ({ ...b, events: [] }));
}
function abcKeyName(raw) {
  const text = raw.trim();
  const m = /^([A-G][#b]?)\s*:\s*(.*)$/i.exec(text);
  if (!m) return text;
  const tonic = m[1];
  const mode = m[2].toLowerCase();
  const minor = mode.startsWith("min") || mode === "m";
  return minor ? `${tonic}m` : tonic;
}
function readEventRows(path) {
  const rows = [];
  for (const line of readFileSync2(path, "utf8").split(/\r?\n/)) {
    const p = line.split("	");
    if (p.length < 3) continue;
    const time = Number(p[0]);
    const subbeat = Number(p[1]);
    if (!Number.isFinite(time) || !Number.isFinite(subbeat)) continue;
    rows.push({ time, subbeat, fields: p[2] });
  }
  rows.sort((a, b) => a.subbeat - b.subbeat || a.time - b.time);
  return rows;
}
function pickField(fields, name) {
  const m = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(fields);
  return m ? m[1].trim() : null;
}
function parseFromEvents(dir, warnings2, title = "") {
  const path = join2(dir, "events.tsv");
  if (!existsSync2(path)) return null;
  const rows = readEventRows(path);
  if (rows.length === 0) return null;
  const starts = [];
  let meter = [4, 4];
  const beatRows = existsSync2(join2(dir, "beat.lab")) ? readBeats(join2(dir, "beat.lab")) : [];
  const downPath = join2(dir, "downbeat.lab");
  const downbeats = existsSync2(downPath) ? readFileSync2(downPath, "utf8").split(/\r?\n/).map((l) => Number(l.trim().split(/\s+/)[0])).filter((x) => Number.isFinite(x)).sort((a, b) => a - b) : [];
  if (downbeats.length >= 2 && beatRows.length > 0) {
    const barRows = beatRows.filter((r) => r.beat === 1);
    let cursor = 0;
    const subPerBar = (m) => m[0] * 4;
    let subAcc = 0;
    for (const t of downbeats) {
      while (cursor < barRows.length && barRows[cursor].time < t - 0.02) cursor += 1;
      const row = barRows[cursor];
      if (row) meter = [row.beatsPerBar, row.denominator];
      starts.push({ subbeat: subAcc, time: t, meter });
      subAcc += subPerBar(meter);
    }
  }
  if (starts.length === 0) {
    for (const row of rows) {
      if (!/eighth_position:\s*0(?![0-9])/.test(row.fields)) continue;
      const m = /meter:\(\s*(\d+)\s*,\s*(\d+)\s*\)/.exec(row.fields);
      if (m) meter = [Number(m[1]), Number(m[2])];
      starts.push({ subbeat: row.subbeat, time: row.time, meter });
    }
  }
  if (starts.length === 0) {
    starts.push({ subbeat: rows[0].subbeat, time: rows[0].time, meter });
  }
  const notes = [];
  const keySegs = [];
  const chordSegs = [];
  for (const row of rows) {
    const key = pickField(row.fields, "key");
    if (key) keySegs.push({ subbeat: row.subbeat, key });
    const chord = pickField(row.fields, "chord");
    if (chord) chordSegs.push({ subbeat: row.subbeat, symbol: normalizeChord(chord) });
    const melody = /melody=\[([^\]]*)\]/.exec(row.fields);
    if (!melody) continue;
    for (const one of melody[1].split(/,(?=\s*pitch=)/)) {
      const p = /pitch=(\d+)/.exec(one);
      if (!p) continue;
      const track = /track=(\d+)/.exec(one);
      const steps = /dur_steps=(\d+)/.exec(one);
      notes.push({
        subbeat: row.subbeat,
        pitch: Number(p[1]),
        track: track ? Number(track[1]) : 0,
        steps: Math.max(1, steps ? Number(steps[1]) : 1)
      });
    }
  }
  if (notes.length === 0) return null;
  const labPath = join2(dir, "melody_vocal.lab");
  if (existsSync2(labPath)) {
    const lab = readLab2(labPath);
    const evVocal = notes.filter((n) => n.track === 0).length;
    const evSpan = notes[notes.length - 1].subbeat >= 0 ? rows[rows.length - 1].time - rows[0].time : 0;
    const labSpan = lab.length > 1 ? lab[lab.length - 1].end - lab[0].start : 0;
    const countOff = Math.abs(evVocal - lab.length);
    const spanOff = Math.abs(evSpan - labSpan);
    if (countOff > Math.max(5, lab.length * 0.05) || spanOff > 3) {
      warnings2.push(
        `events.tsv \u4E0E melody_vocal.lab \u5BF9\u4E0D\u4E0A\uFF08\u4E8B\u4EF6\u91CC ${evVocal} \u4E2A\u97F3 / \u8DE8\u5EA6 ${evSpan.toFixed(1)}s\uFF0Clab \u91CC ${lab.length} \u4E2A\u97F3 / \u8DE8\u5EA6 ${labSpan.toFixed(1)}s\uFF09\uFF0C\u591A\u534A\u662F\u4E0A\u4E00\u6B21\u8F6C\u5199\u7684\u6B8B\u7559\uFF0C\u5DF2\u5FFD\u7565\uFF0C\u6539\u7528 beat.lab`
      );
      return null;
    }
  }
  const mainKeyRaw = keySegs[0]?.key ?? "C:major";
  const mainKey = parseKey(abcKeyName(mainKeyRaw), warnings2);
  const keyAt = (subbeat) => {
    let hit = mainKey;
    for (const seg of keySegs) if (seg.subbeat <= subbeat) hit = parseKey(abcKeyName(seg.key), warnings2);
    return hit;
  };
  const buildVoice = (track, name) => {
    const own = notes.filter((n) => n.track === track).sort((a, b) => a.subbeat - b.subbeat);
    if (own.length === 0) return null;
    const spans = starts.map((st, i) => i + 1 < starts.length ? starts[i + 1].subbeat - st.subbeat : st.meter[0] * 4);
    const bar5 = starts.map((st, i) => ({
      start: st.time,
      end: i + 1 < starts.length ? starts[i + 1].time : st.time + 1,
      meter: st.meter,
      length: frac(st.meter[0] * 4, st.meter[1]),
      subQN: frac(1, st.meter[1]),
      events: [],
      beats: [],
      beatNums: []
    }));
    const placed = [];
    let dropped = 0;
    for (const note of own) {
      let bi = -1;
      for (let k = starts.length - 1; k >= 0; k -= 1) {
        if (note.subbeat >= starts[k].subbeat) {
          bi = k;
          break;
        }
      }
      if (bi < 0) {
        dropped += 1;
        continue;
      }
      const offset = note.subbeat - starts[bi].subbeat;
      const room = Math.max(1, spans[bi] - offset);
      const key = keyAt(note.subbeat);
      if (note.steps <= room) {
        placed.push({ bar: bi, offset, steps: note.steps, pitch: note.pitch, key, tieToNext: false });
        continue;
      }
      placed.push({ bar: bi, offset, steps: room, pitch: note.pitch, key, tieToNext: true });
      let left = note.steps - room;
      let nb = bi + 1;
      while (left > 0 && nb < starts.length) {
        const take = Math.min(left, spans[nb] ?? starts[nb].meter[0] * 4);
        placed.push({ bar: nb, offset: 0, steps: take, pitch: note.pitch, key, tieToNext: left > take });
        left -= take;
        nb += 1;
      }
    }
    if (dropped > 0) warnings2.push(`${name}: ${dropped} \u4E2A\u97F3\u843D\u5728\u7B2C\u4E00\u4E2A\u5C0F\u8282\u4E4B\u524D\uFF0C\u5DF2\u8DF3\u8FC7`);
    const filled = buildBarEvents(bar5, placed, warnings2, name);
    const bars = starts.map((st, i) => ({
      index: i,
      barType: 0,
      events: filled[i],
      meter: st.meter,
      key: mainKey,
      startSec: st.time,
      endSec: i + 1 < starts.length ? starts[i + 1].time : st.time + 1,
      lengthQN: st.meter[0] * 4 / st.meter[1]
    }));
    let chordIdx = 0;
    let current = null;
    for (let i = 0; i < bars.length; i += 1) {
      while (chordIdx < chordSegs.length && chordSegs[chordIdx].subbeat <= starts[i].subbeat) {
        current = chordSegs[chordIdx].symbol;
        chordIdx += 1;
      }
      if (current !== null) {
        const first2 = bars[i].events.find((e) => e.kind === "note") ?? bars[i].events[0];
        if (first2) first2.chords = [current];
      }
    }
    return { name, bars, noteCount: own.length - dropped };
  };
  const voices = [];
  const vocal = buildVoice(0, "Vocal");
  if (vocal) voices.push(vocal);
  const ins = buildVoice(1, "Ins");
  if (ins) voices.push(ins);
  if (voices.length === 0) return null;
  for (const v of voices) normalizeBarLengths(v.bars, v.name, warnings2);
  const first = rows[0];
  const last = rows[rows.length - 1];
  const subPerBeat = 4;
  const bpm = tempoFromSpan((last.subbeat - first.subbeat) / subPerBeat, last.time - first.time);
  const meterVotes = /* @__PURE__ */ new Map();
  for (const st of starts) {
    const k = `${st.meter[0]}/${st.meter[1]}`;
    meterVotes.set(k, (meterVotes.get(k) ?? 0) + 1);
  }
  const top = [...meterVotes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "4/4";
  warnings2.push(
    `\u7531 events.tsv \u76F4\u63A5\u751F\u6210\uFF08${rows.length} \u4E2A\u4E8B\u4EF6 / ${starts.length} \u5C0F\u8282\uFF0C\u91CF\u5316\u53D6\u81EA\u6A21\u578B\u81EA\u5DF1\u7684\u5B50\u62CD\u7F51\u683C\uFF09`
  );
  return {
    title,
    meter: [Number(top.split("/")[0]) || 4, Number(top.split("/")[1]) || 4],
    unitLen: frac(1, 16),
    bpm,
    key: mainKey,
    voices,
    warnings: warnings2
  };
}
function buildBarEvents(bars, placed, warnings2, label) {
  const out = bars.map(() => []);
  const byBar = bars.map(() => []);
  for (const p of placed) if (byBar[p.bar]) byBar[p.bar].push(p);
  let gapRests = 0;
  let nudged = 0;
  let crushed = 0;
  for (let i = 0; i < bars.length; i += 1) {
    const bar = bars[i];
    const items = byBar[i].sort((a, b) => a.offset - b.offset);
    if (items.length === 0) continue;
    const subQN = bar.subQN;
    const barSubbeats = Math.max(1, Math.round(Number(bar.length.num) / bar.length.den / (Number(subQN.num) / subQN.den)));
    let cursor = 0;
    const events = [];
    for (const item of items) {
      if (item.offset > cursor) {
        events.push(makeRestEvent(frac((item.offset - cursor) * subQN.num, subQN.den), item.key));
        gapRests += 1;
      } else if (item.offset < cursor) {
        const overlap = cursor - item.offset;
        if (item.steps <= overlap) {
          if (cursor + 1 > barSubbeats) {
            crushed += 1;
            continue;
          }
          item.offset = cursor;
          item.steps = Math.max(1, Math.min(item.steps, barSubbeats - cursor));
          nudged += 1;
        } else {
          item.steps -= overlap;
        }
      }
      const ev = makeEvent({ start: 0, end: 0, pitch: item.pitch }, item.steps, subQN, item.key);
      if (item.tieToNext) ev.tieToNext = true;
      events.push(ev);
      cursor = item.offset + item.steps;
      if (cursor > barSubbeats) break;
    }
    out[i] = events;
  }
  if (gapRests > 0) warnings2.push(`${label}: \u8865\u4E86 ${gapRests} \u5904\u4F11\u6B62\uFF08\u97F3\u7B26\u4E4B\u95F4\u7684\u7A7A\u9699\uFF09`);
  if (nudged > 0) warnings2.push(`${label}: ${nudged} \u4E2A\u97F3\u4E0E\u524D\u4E00\u4E2A\u97F3\u843D\u5728\u540C\u4E00\u5B50\u62CD\uFF0C\u5DF2\u987A\u5EF6\u5230\u4E0B\u4E00\u4E2A\u5B50\u62CD\uFF08\u4E0D\u4E22\u97F3\uFF09`);
  if (crushed > 0) warnings2.push(`${label}: ${crushed} \u4E2A\u97F3\u6324\u4E0D\u8FDB\u53BB\u4E86\uFF08\u8BE5\u5C0F\u8282 16 \u5206\u97F3\u7B26\u4F4D\u7F6E\u5DF2\u6EE1\uFF09\uFF0C\u5DF2\u4E22\u5F03`);
  return out;
}
function makeRestEvent(dur, key) {
  return {
    kind: "rest",
    midi: null,
    letter: null,
    accidental: 0,
    explicitAcc: false,
    octave: 0,
    dur,
    chords: [],
    key
  };
}
function fixMeterGlitches(score, dir, warnings2) {
  const beatPath = join2(dir, "beat.lab");
  if (!existsSync2(beatPath)) return 0;
  const beats = readBeats(beatPath);
  if (beats.length < 8) return 0;
  const votes = /* @__PURE__ */ new Map();
  for (const r of beats) {
    const k = `${r.beatsPerBar}/${r.denominator}`;
    votes.set(k, (votes.get(k) ?? 0) + 1);
  }
  const [dominantKey, dominantRows] = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
  const [domNum, domDen] = dominantKey.split("/").map(Number);
  if (dominantRows / beats.length < 0.5) return 0;
  const barStarts = beats.filter((r) => r.beat === 1);
  if (barStarts.length < 4) return 0;
  const gaps = [];
  for (let i = 1; i < beats.length; i += 1) {
    const d = beats[i].time - beats[i - 1].time;
    if (d > 0.05 && d < 3) gaps.push(d);
  }
  gaps.sort((a, b) => a - b);
  const beatLen = gaps[Math.floor(gaps.length / 2)] ?? 0;
  if (!(beatLen > 0)) return 0;
  const measured = [];
  for (let i = 0; i < barStarts.length - 1; i += 1) {
    measured.push(Math.round((barStarts[i + 1].time - barStarts[i].time) / beatLen));
  }
  const counts = /* @__PURE__ */ new Map();
  for (const m of measured) counts.set(m, (counts.get(m) ?? 0) + 1);
  const [domBeats, domBeatsCount] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  const uniformShare = measured.length > 0 ? domBeatsCount / measured.length : 0;
  let fixed = 0;
  for (const voice of score.voices) {
    const sameCount = Math.abs(voice.bars.length - barStarts.length) <= 3;
    for (let i = 0; i < voice.bars.length; i += 1) {
      const bar = voice.bars[i];
      if (!bar.meter) continue;
      if (bar.meter[0] === domNum && bar.meter[1] === domDen) continue;
      if (uniformShare >= 0.85) {
        bar.meter = [domNum, domDen];
        fixed += 1;
        continue;
      }
      if (!sameCount) continue;
      const cur = barStarts[i];
      const next = barStarts[i + 1];
      if (!cur || !next) continue;
      const measuredBeats = Math.round((next.time - cur.time) / beatLen);
      const isEdge = i === 0 || i === voice.bars.length - 1;
      if (measuredBeats === domNum || isEdge && measuredBeats < domNum) {
        bar.meter = [domNum, domDen];
        fixed += 1;
      }
    }
  }
  if (fixed > 0) {
    warnings2.push(
      `\u62CD\u53F7\u6821\u9A8C\uFF1A${fixed} \u5904\u4E2D\u9014\u53D8\u62CD\u4E0E\u62CD\u7F51\u683C\u77DB\u76FE\uFF08\u5C0F\u8282\u5B9E\u9645\u662F ${domBeats} \u62CD\uFF09\uFF0C\u5DF2\u6309\u4E3B\u5BFC\u62CD\u53F7 ${domNum}/${domDen} \u5904\u7406`
    );
  }
  return fixed;
}
var SHORT_BAR_SHARE_LIMIT = 0.15;
function markShortBars(score, dir, warnings2) {
  const beatPath = join2(dir, "beat.lab");
  if (!existsSync2(beatPath)) return 0;
  const beats = readBeats(beatPath);
  if (beats.length < 8) return 0;
  const hits2 = [];
  for (const voice of score.voices) {
    for (let i = 1; i < voice.bars.length - 1; i += 1) {
      const bar = voice.bars[i];
      if (!bar.meter || typeof bar.startSec !== "number" || typeof bar.endSec !== "number") continue;
      const measured = beats.filter((r) => r.time >= bar.startSec - 0.05 && r.time < bar.endSec - 0.05).length;
      if (measured > 0 && measured < bar.meter[0] && !hits2.some((h) => h.no === i + 1)) {
        hits2.push({ bar, no: i + 1 });
      }
    }
  }
  if (hits2.length === 0) return 0;
  const bars = Math.max(...score.voices.map((v) => v.bars.length), 0);
  const share = bars > 0 ? hits2.length / bars : 0;
  if (share > SHORT_BAR_SHARE_LIMIT) {
    warnings2.push(
      `\u62CD\u53F7\u7559\u767D\uFF1A\u5B9E\u6D4B\u504F\u77ED ${hits2.length}/${bars} \u5C0F\u8282\uFF08${Math.round(share * 100)}%\uFF09\uFF0C\u8D85\u8FC7 ${Math.round(SHORT_BAR_SHARE_LIMIT * 100)}% \u4E0A\u9650\u2014\u2014\u8FD9\u662F\u6574\u6761\u5C0F\u8282\u7F51\u683C\u9519\u4F4D\u800C\u4E0D\u662F\u4E2A\u522B\u5C0F\u8282\u591A\u5207\u4E00\u5200\uFF0C\u672C\u66F2\u4E0D\u6539\u52A8`
    );
    return 0;
  }
  for (const h of hits2) h.bar.noPad = true;
  const shown = hits2.slice(0, 6).map((h) => h.no).join("\u3001") + (hits2.length > 6 ? "\u2026" : "");
  warnings2.push(
    `\u62CD\u53F7\u7559\u767D\uFF1A${hits2.length} \u4E2A\u5C0F\u8282\uFF08\u7B2C ${shown} \u5C0F\u8282\uFF09\u7684\u62CD\u7F51\u683C\u5B9E\u6D4B\u6BD4\u58F0\u660E\u62CD\u53F7\u5C11\u51E0\u62CD\uFF0C\u5C3E\u90E8\u4E0D\u8865\u4F11\u6B62\uFF08\u8865\u4E86\u4F1A\u628A\u8FDE\u8D2F\u4E50\u53E5\u622A\u65AD\uFF1BjpFun \u4F1A\u5BF9\u8FD9\u4E9B\u5C0F\u8282\u62A5\u6B20\u62CD\u8B66\u544A\uFF09`
  );
  return hits2.length;
}

// node_modules/jpfun/dist/diagnostic.js
var Diagnostic = class _Diagnostic {
  /** 诊断代码 */
  code;
  /** 诊断消息，描述问题的具体信息 */
  message;
  /** 诊断位置，指示问题在源代码中的位置 */
  span;
  /** 诊断消息中的结构化参数（构造时复制并字符串化，不修改或持有原对象） */
  params;
  // 多语言支持：仅需要替换此函数
  static format(code, message, params) {
    return params ? message.replace(/\{(\w+)\}/g, (match, k) => Object.hasOwn(params, k) ? params[k] : match) : message;
  }
  constructor(code, message, span, params) {
    this.code = code;
    this.span = span;
    if (params) {
      const dict = {};
      for (const key of Object.keys(params))
        dict[key] = String(params[key]);
      this.params = dict;
    }
    this.message = _Diagnostic.format(code, message, this.params);
  }
  toString() {
    return `${this.code}: ${this.message}`;
  }
  #diagnostics;
  /** 编译中断时包含此前已收集的诊断（末尾是自身）；单独创建时只含自身 */
  get diagnostics() {
    return this.#diagnostics ?? [this];
  }
  /**
   * 运行编译阶段：抛出诊断时挂上此前已收集的诊断（以最近一次捕获为准），其他异常原样抛出
   * @param span 栈溢出兜底的位置；不传则不转换栈溢出
   */
  static capture(diagnostics, run, span) {
    try {
      return run();
    } catch (e) {
      const err = span && isStackOverflow(e) ? _Diagnostic.error.ExpansionTooDeep(span) : e;
      if (err instanceof _Diagnostic)
        err.#diagnostics = [...diagnostics, err];
      throw err;
    }
  }
  toLineCol(lineStarts) {
    const start = _Diagnostic.offsetToLineCol(this.span.start, lineStarts);
    const end = _Diagnostic.offsetToLineCol(this.span.end, lineStarts);
    return {
      startLine: start.line,
      startColumn: start.column,
      endLine: end.line,
      endColumn: end.column
    };
  }
  static offsetToLineCol(offset, lineStarts) {
    const count = lineStarts.length;
    if (count === 0)
      return { line: 1, column: Math.max(0, offset) + 1 };
    let target = offset;
    if (target < 0)
      target = 0;
    let lo = 0;
    let hi = count - 1;
    while (lo <= hi) {
      const mid = lo + hi >> 1;
      if (lineStarts[mid] <= target)
        lo = mid + 1;
      else
        hi = mid - 1;
    }
    const lineIndex = Math.max(0, hi);
    const lineStart = lineStarts[lineIndex] ?? 0;
    return {
      line: lineIndex + 1,
      column: target - lineStart + 1
    };
  }
};
var formatArg = (arg, name) => typeof arg === "string" ? `\u53C2\u6570 "${arg}"` : `\u7B2C ${arg + 1} \u4E2A\u53C2\u6570${name ? `\uFF08${name}\uFF09` : ""}`;
var briefRef = (ref) => {
  const s = ref.replace(/\s+/g, " ");
  return s.length > 30 ? `${s.slice(0, 29)}\u2026` : s;
};
var ErrorDiagnostic = class extends Diagnostic {
};
var WarningDiagnostic = class extends Diagnostic {
};
function isStackOverflow(e) {
  return e instanceof Error && /call stack size|too much recursion/.test(e.message);
}
var errors = {
  MissingArg: (functionName, argumentName, span, name) => new ErrorDiagnostic("E_MISSING_REQUIRED_ARG", "@{fn} \u7F3A\u5C11\u5FC5\u9700\u7684{arg}", span, { fn: functionName, arg: formatArg(argumentName, name) }),
  PosAfterNamedArg: (functionName, span) => new ErrorDiagnostic("E_POSARG_AFTER_KWARG", "@{fn} \u7684\u4F4D\u7F6E\u53C2\u6570\u51FA\u73B0\u5728\u547D\u540D\u53C2\u6570\u4E4B\u540E\uFF0C\u8FD9\u662F\u4E0D\u5141\u8BB8\u7684", span, { fn: functionName }),
  EmptyContent: (functionName, argumentName, span) => new ErrorDiagnostic("E_EMPTY_CONTENT", "@{fn} \u7684{arg}\u5185\u5BB9\u4E3A\u7A7A\uFF08\u6216\u65E0\u53EF\u7528\u5185\u5BB9\uFF09\uFF1B\u8BF7\u63D0\u4F9B\u6709\u6548\u5185\u5BB9", span, { fn: functionName, arg: formatArg(argumentName) }),
  UnterminatedCall: (functionName, span) => new ErrorDiagnostic("E_UNTERMINATED_CALL", "\u51FD\u6570\u8C03\u7528\u672A\u95ED\u5408\uFF1A@{fn}(...)", span, { fn: functionName }),
  UnknownFunction: (functionName, span) => new ErrorDiagnostic("E_UNKNOWN_FUNCTION", "\u672A\u77E5\u51FD\u6570\uFF1A@{fn}\uFF0C\u8BF7\u68C0\u67E5\u62FC\u5199", span, { fn: functionName }),
  NotAFunction: (name, span) => new ErrorDiagnostic("E_NOT_A_FUNCTION", "@{name} \u4E0D\u662F\u51FD\u6570\uFF0C\u4E0D\u80FD\u8C03\u7528\uFF1B\u8BFB\u53D6\u8BF7\u5728\u53C2\u6570\u4E2D\u5199 @{name}", span, { name }),
  ValueType: (ref, actual, expected, span) => new ErrorDiagnostic("E_VALUE_TYPE", "{ref} \u7684\u7C7B\u578B\u662F {actual}\uFF0C\u6B64\u5904\u9700\u8981 {expected}", span, { ref: briefRef(ref), actual, expected }),
  UnknownLabel: (labelName, span) => new ErrorDiagnostic("E_UNKNOWN_LABEL", '\u672A\u77E5\u6807\u7B7E\uFF1A"{label}"', span, { label: labelName }),
  ExpansionTooDeep: (span) => new ErrorDiagnostic("E_EXPANSION_TOO_DEEP", "\u5D4C\u5957\u8FC7\u6DF1\uFF0C\u8C03\u7528\u6808\u5DF2\u8017\u5C3D\uFF0C\u53EF\u80FD\u662F\u9012\u5F52\u6CA1\u6709\u7EC8\u6B62", span),
  BudgetExceeded: (max, span) => new ErrorDiagnostic("E_BUDGET_EXCEEDED", "\u8C03\u7528\u51FD\u6570\u4E0E\u5C55\u5F00\u4E50\u8C31\u5171\u8D85\u8FC7 {max} \u6B65\uFF0C\u53EF\u80FD\u662F\u9012\u5F52\u6CA1\u6709\u7EC8\u6B62", span, { max }),
  FunParam: (name, span) => new ErrorDiagnostic("E_FUN_PARAM", '\u5F62\u53C2\u540D "{name}" \u65E0\u6548\uFF1A\u987B\u4EE5\u5B57\u6BCD\u6216\u4E0B\u5212\u7EBF\u5F00\u5934\uFF0C\u53EA\u542B\u5B57\u6BCD\u3001\u6570\u5B57\u548C\u4E0B\u5212\u7EBF\uFF0C\u4E14\u4E0D\u80FD\u4E0E\u5185\u7F6E\u51FD\u6570\u3001\u7CFB\u7EDF\u53D8\u91CF\u6216\u5176\u4ED6\u5F62\u53C2\u540C\u540D', span, { name: briefRef(name) }),
  ExprSyntax: (token, span) => new ErrorDiagnostic("E_EXPR_SYNTAX", '"{token}" \u5904\u8BED\u6CD5\u65E0\u6548\uFF1A\u53EF\u80FD\u7F3A\u5C11\u8FD0\u7B97\u7B26\u3001\u6587\u5B57\u672A\u52A0\u5F15\u53F7\uFF0C\u6216\u5185\u90E8\u5F15\u53F7\u672A\u5199 \\"', span, { token }),
  ExprIncomplete: (span) => new ErrorDiagnostic("E_EXPR_INCOMPLETE", "\u8868\u8FBE\u5F0F\u4E0D\u5B8C\u6574\uFF1A\u7F3A\u5C11\u64CD\u4F5C\u6570\uFF0C\u6216\u62EC\u53F7\u3001\u5F15\u53F7\u672A\u95ED\u5408", span),
  UndefinedName: (name, span) => new ErrorDiagnostic("E_UNDEFINED_NAME", "@{name} \u672A\u5B9A\u4E49\uFF1B\u53D8\u91CF\u8BF7\u5148 @set\uFF0C\u6587\u5B57\u8BF7\u52A0\u5F15\u53F7", span, { name }),
  OperandType: (op, types, span) => new ErrorDiagnostic("E_OPERAND_TYPE", "{op} \u4E0D\u80FD\u7528\u4E8E {types}", span, { op, types }),
  InvalidResult: (span) => new ErrorDiagnostic("E_INVALID_RESULT", "\u8FD0\u7B97\u7ED3\u679C\u4E0D\u662F\u6709\u9650\u6570\uFF08\u9664\u4EE5\u96F6\u6216\u6EA2\u51FA\uFF09", span),
  InvalidLength: (value, span) => new ErrorDiagnostic("E_INVALID_LENGTH", '\u65E0\u6548\u7684\u957F\u5EA6\u503C\uFF1A"{value}"\uFF1B\u5355\u4F4D\u4EC5\u652F\u6301 px \u548C em', span, { value }),
  BreakInsideEvent: (span) => new ErrorDiagnostic("E_BREAK_INSIDE_EVENT", "\u6362\u884C\u6216\u6362\u9875\u5207\u65AD\u4E86\u4E00\u4E2A\u4ECD\u5728\u6301\u7EED\u7684\u4E8B\u4EF6\uFF1B\u8BF7\u628A\u957F\u97F3\u5199\u6210\u591A\u4E2A\u4E8B\u4EF6\uFF0C\u6216\u8C03\u6574\u6362\u884C\u3001\u6362\u9875\u7684\u4F4D\u7F6E", span),
  PageOverflow: (required, available, span) => new ErrorDiagnostic("E_PAGE_OVERFLOW", "\u8C31\u9762\u884C\u9700\u8981 {required}px \u9AD8\u5EA6\uFF0C\u4F46\u9875\u9762\u5185\u5BB9\u533A\u53EA\u6709 {available}px", span, { required, available })
};
var warnings = {
  InvalidUnicodeEscape: (span) => new WarningDiagnostic("W_STRING_INVALID_UNICODE_ESCAPE", "\u65E0\u6548\u7684 Unicode \u8F6C\u4E49\uFF1A\u8BF7\u4F7F\u7528 \\uXXXX\uFF08\u56DB\u4F4D\u5341\u516D\u8FDB\u5236\u6570\u5B57\uFF09\uFF1B\u5C06\u4FDD\u7559\u8BE5\u5B57\u7B26\u4E32\u539F\u6587", span),
  UnknownFunction: (functionName, span) => new WarningDiagnostic("W_UNKNOWN_FUNCTION", "\u672A\u77E5\u51FD\u6570\uFF1A@{fn}\uFF0C\u5C06\u88AB\u5FFD\u7565", span, { fn: functionName }),
  NotAFunction: (name, span) => new WarningDiagnostic("W_NOT_A_FUNCTION", "@{name} \u4E0D\u662F\u51FD\u6570\uFF0C\u5C06\u88AB\u5FFD\u7565\uFF1B\u8BFB\u53D6\u8BF7\u5728\u53C2\u6570\u4E2D\u5199 @{name}", span, { name }),
  TooManyPosArgs: (functionName, expected, actual, span) => new WarningDiagnostic("W_TOO_MANY_POS_ARGS", "@{fn} \u63A5\u6536\u4E86\u8FC7\u591A\u7684\u4F4D\u7F6E\u53C2\u6570\uFF0C\u671F\u671B\u4E0D\u8D85\u8FC7 {expected} \u4E2A\uFF0C\u4F46\u5F97\u5230\u4E86 {actual} \u4E2A", span, { fn: functionName, expected, actual }),
  UnknownArg: (functionName, argumentName, span) => new WarningDiagnostic("W_UNKNOWN_ARG", '@{fn} \u6CA1\u6709\u540D\u4E3A "{arg}" \u7684\u53C2\u6570\uFF1B\u8BE5\u53C2\u6570\u5C06\u88AB\u5FFD\u7565', span, { fn: functionName, arg: argumentName }),
  UnusedValue: (type, span) => new WarningDiagnostic("W_UNUSED_VALUE", "\u8C03\u7528\u5F97\u5230 {type} \u7C7B\u578B\u7684\u503C\uFF0C\u4E50\u8C31\u4E2D\u53EA\u80FD\u653E content\uFF1B\u8BE5\u503C\u5C06\u88AB\u5FFD\u7565", span, { type }),
  UnmatchedBrace: (span) => new WarningDiagnostic("W_UNMATCHED_BRACE", "\u672A\u5339\u914D\u7684\u5927\u62EC\u53F7\uFF1A\u7F3A\u5C11\u53F3\u5927\u62EC\u53F7 '}'\uFF1B\u5C06\u5C1D\u8BD5\u81EA\u52A8\u4FEE\u590D", span),
  InvalidLabelName: (labelName, span) => new WarningDiagnostic("W_INVALID_LABEL_NAME", '\u6807\u7B7E\u540D "{label}" \u4E0D\u80FD\u4EE5 "@" \u5F00\u5934\uFF1B\u6807\u7B7E\u5C06\u88AB\u5FFD\u7565', span, { label: labelName }),
  LabelWithoutTarget: (labelName, span) => new WarningDiagnostic("W_LABEL_WITHOUT_TARGET", '\u6807\u7B7E "{label}" \u6CA1\u6709\u53EF\u7ED1\u5B9A\u7684\u76EE\u6807\uFF1B\u6807\u7B7E\u5C06\u88AB\u5FFD\u7565', span, { label: labelName }),
  TargetAlreadyLabeled: (newLabel, oldLabel, span) => new WarningDiagnostic("W_TARGET_ALREADY_LABELED", '\u76EE\u6807\u5DF2\u6807\u6CE8\u4E3A "{oldLabel}"\uFF0C"{newLabel}" \u5C06\u88AB\u5FFD\u7565', span, { oldLabel, newLabel }),
  UnknownLabel: (labelName, span) => new WarningDiagnostic("W_UNKNOWN_LABEL", '\u672A\u77E5\u6807\u7B7E\uFF1A"{label}"\uFF0C\u8BE5\u8C03\u7528\u5C06\u88AB\u5FFD\u7565', span, { label: labelName }),
  UnresolvedEndpoint: (functionName, span) => new WarningDiagnostic("W_UNRESOLVED_ENDPOINT", "@{fn} \u6709\u7AEF\u70B9\u627E\u4E0D\u5230\u5BF9\u5E94\u7684\u8C31\u9762\u5BF9\u8C61\uFF1B\u8BE5\u5173\u7CFB\u5C06\u88AB\u5FFD\u7565", span, { fn: functionName }),
  ZeroTimeTrack: (span, trackOrder) => new WarningDiagnostic("W_ZERO_TIME_TRACK", "\u7B2C {track} \u4E2A\u5B50\u8F68\u9053\u7684\u65F6\u957F\u4E3A 0", span, { track: trackOrder })
};
Object.defineProperties(Diagnostic, {
  error: { value: Object.freeze(errors), enumerable: true },
  warning: { value: Object.freeze(warnings), enumerable: true }
});

// node_modules/jpfun/dist/functions/ASTtypes.js
function functionAddonKey(name) {
  return `@${name}`;
}
var ASTNodeBase = class {
  sourceSpan;
  parent;
  // 空数组表示应该有 null表示自己就是叶子 和 timeFlowMode 的默认实现对应
  get children() {
    return null;
  }
  constructor(sourceSpan, parent = null) {
    this.sourceSpan = sourceSpan;
    this.parent = parent;
  }
  /**
   * 进入当前层级的回调
   * @param ctx 当前的 lowering 上下文
   * @param track 当前事件所在的纵向音轨
   * @returns 当前节点产生的事件
   */
  loweringEnter(_ctx, _track) {
    return [];
  }
  /**
   * 时间求解模式
   * loweringEnter 返回的事件已规范化并加入索引后调用，决定子节点的展开方式。
   * 需要本轮事件时通过 ctx.getTemporalNodes 查询
   * @returns 返回 null 表示不由通用递归器展开子元素；默认将 children 按 sequence 依次展开
   */
  timeFlowModel(_ctx) {
    const children = this.children;
    return children ? { mode: "sequence", children } : null;
  }
  /**
   * 离开当前层级的回调 同 loweringEnter
   *
   * timeOffset 是 children 展开后的当前时间游标。
   * 只有在同步重写本节点已经产生的 Temporal.t/T 时才可原地修改它，避免事件时间与后继事件起点不一致。
   */
  loweringExit(_ctx, _track, _timeOffset) {
    return [];
  }
  // 去糖后文本输出
  toString(source) {
    return source.slice(this.sourceSpan.start, this.sourceSpan.end);
  }
};
var ASTTextNode = class extends ASTNodeBase {
};
var ASTLabelNode = class extends ASTNodeBase {
  label;
  /** 被标注的节点。parent 是树结构、会被容器改写，不能用来表达这层关系 */
  target;
  constructor(sourceSpan, label, target, parent = null) {
    super(sourceSpan, parent);
    this.label = label;
    this.target = target;
  }
  toString(_) {
    return `@${this.label} `;
  }
};
var ASTBraceNode = class extends ASTNodeBase {
  content;
  get children() {
    return this.content;
  }
  constructor(sourceSpan, content, parent = null) {
    super(sourceSpan, parent);
    this.content = content;
    this.content.forEach((item) => item.parent = this);
  }
  toString(source) {
    return `{${this.content.map((item) => item.toString(source)).join("")}}`;
  }
};
function resolveArgDef(def, name, index) {
  if (name) {
    const key = name.toLowerCase();
    return def.args.find((arg) => arg.name?.toLowerCase() === key);
  }
  for (const arg of def.args) {
    if (!arg.namedOnly && index-- === 0)
      return arg;
  }
  return void 0;
}
function resolveArgType(def, name, index, arg = resolveArgDef(def, name, index)) {
  return arg?.type ?? (def.extraArgs ? name ? "raw" : def.extraArgs : void 0);
}
function primaryName(def) {
  return Array.isArray(def.name) ? def.name[0] : def.name;
}
function isSettableArg(arg) {
  return Boolean(arg.name) && arg.type !== "content" && arg.type !== "label" && arg.type !== "raw";
}
function resolveSetting(functions, name) {
  const dot = name.lastIndexOf(".");
  const def = dot > 0 ? functions.get(name.slice(0, dot))?.def : void 0;
  if (!def)
    return void 0;
  const argName = name.slice(dot + 1), arg = resolveArgDef(def, argName, -1);
  if (!arg || !isSettableArg(arg))
    return void 0;
  return [`${primaryName(def)}.${argName}`.toLowerCase(), arg];
}
function argValues(def, args, ctx, fn, span) {
  const out = new Array(def.args.length);
  let prefix;
  for (let i = 0, position = 0, left = args.size; i < def.args.length; i++) {
    const argDef = def.args[i];
    const index = argDef.namedOnly ? void 0 : position++;
    const name = argDef.name?.toLowerCase();
    let supplied;
    if (left > 0 && name && args.has(name)) {
      supplied = args.get(name);
      left--;
    } else if (left > 0 && index !== void 0 && args.has(index)) {
      supplied = args.get(index);
      left--;
    } else if (name && isSettableArg(argDef))
      supplied = ctx.variables[(prefix ??= `${fn.toLowerCase()}.`) + name];
    const value = supplied ?? argDef.default;
    if (value === null)
      throw Diagnostic.error.MissingArg(fn, index ?? argDef.name, span, argDef.name);
    out[i] = value;
  }
  return out;
}
var ASTFunctionNode = class _ASTFunctionNode extends ASTNodeBase {
  label;
  // 可选的标签名，只对 labelable() 选中的节点有效; 或者是label节点
  // 获取函数定义 对于未知函数，不定义def
  static def;
  get def() {
    return this.constructor.def;
  }
  // 默认让实例返回静态属性def 后面的类应该只重写static def
  // 实例访问: new ().def 或 new ().constructor.def
  // 静态访问: 类名.def 或 类名.prototype.def
  get callName() {
    return this.def ? primaryName(this.def) : "";
  }
  getArgValue(args, ctx) {
    const def = this.def;
    return def ? argValues(def, args, ctx, primaryName(def), this.sourceSpan) : [];
  }
  /** 需要正长度的参数，若非法则回退为默认值 */
  positiveLength(ctx, value, name = "size") {
    const px2 = ctx.length2px(value);
    if (px2 > 0 && Number.isFinite(px2))
      return px2;
    const msg = '@{fn} \u7684\u53C2\u6570 "{arg}" \u5FC5\u987B\u662F\u6B63\u957F\u5EA6', params = { fn: this.callName, arg: name };
    if (ctx.variables.strict)
      throw new ErrorDiagnostic("E_INVALID_SIZE", msg, this.sourceSpan, params);
    ctx.diagnostics.push(new WarningDiagnostic("W_INVALID_SIZE", `${msg}\uFF0C\u5DF2\u56DE\u9000\u4E3A\u9ED8\u8BA4\u503C`, this.sourceSpan, params));
    return ctx.length2px(resolveArgDef(this.def, name, -1).default);
  }
  toString(source) {
    const name = this.callName;
    if (!name)
      return super.toString(source);
    return `@${name} `;
  }
  /**
   * 装饰函数可选的排版声明
   * layout 引擎按 key 收集，不需要识别具体函数类
   * addon 中的 `@key` 标志会使用该装饰
   */
  static layoutDecorationHandler;
  /**
   * 表达式语境调用的默认行为：返回调用原文的惰性内容值，放置时才解析参数、构造节点
   * 调用哪个函数在此刻选定，这一点与 `{@f(…)}` 不同（后者展开时才查找 f）：经变量调用时把此刻的节点类记进 params，之后改绑变量不影响
   */
  static evaluate(ctx, call) {
    const content = ctx.quote(call.span);
    const name = call.name.toLowerCase();
    if (!ctx.functions.has(name))
      content.params = { ...content.params, [name]: this };
    return content;
  }
  /** 乐谱语境调用：按声明解析参数并将 content 槽位展开为节点后再构造；已类型化的语法糖直接传入 args */
  static parse(ctx, call) {
    const Ctor = this;
    const args = call.typed ? call.args : ctx.resolveArgs(Ctor.def, call);
    if (!args)
      return new _ASTFunctionNode(call.span, null);
    return new Ctor(call.span, args, ctx, null, call.typed ? void 0 : call);
  }
  /**
   * 在子树里找标签承载者
   * 未实现 labelable = 透明，继续下潜；实现了就采信它的返回值，null 即拒绝，不再往里找。
   * 拒绝时别退回去遍历 children —— grace 的 labelable() 内部已经走过整棵子树
   * 只有函数节点声明 labelable，别的节点读到的必是 undefined，所以无需 instanceof
   */
  static findLabelable(node) {
    const self = node;
    if (self.labelable)
      return self.labelable();
    for (const child of node.children ?? []) {
      const target = _ASTFunctionNode.findLabelable(child);
      if (target)
        return target;
    }
    return null;
  }
};

// node_modules/jpfun/dist/freeze.js
function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value))
      deepFreeze(value[key]);
  }
  return value;
}

// node_modules/jpfun/dist/layout/types.js
function isLayoutAttachment(attachment) {
  return typeof attachment.createGeometry === "function";
}

// node_modules/jpfun/dist/layout/host.js
function createScratch() {
  const values = /* @__PURE__ */ new Map();
  return (owner, init) => {
    if (!values.has(owner))
      values.set(owner, init());
    return values.get(owner);
  };
}
var DRAFT = /* @__PURE__ */ Symbol("layout.draft");
var BOUNDS = /* @__PURE__ */ Symbol("layout.bounds");
var CONTENT = /* @__PURE__ */ Symbol("layout.content");
var NO_RELATIONS = Object.freeze([]);
var ADJUSTMENT = /* @__PURE__ */ Symbol("layout.adjustment");
function adjustLayout(target, delta) {
  const adjustment = target[ADJUSTMENT] ??= { left: 0, right: 0, top: 0, bottom: 0, x: 0, y: 0 };
  adjustment.left += delta.left ?? 0;
  adjustment.right += delta.right ?? 0;
  adjustment.top += delta.top ?? 0;
  adjustment.bottom += delta.bottom ?? 0;
  adjustment.x += delta.x ?? 0;
  adjustment.y += delta.y ?? 0;
}
var STILL = Object.freeze({ x: 0, y: 0 });
function offsetOf(target) {
  return target[ADJUSTMENT] ?? STILL;
}
function getLayoutBounds(host, contentOnly = false) {
  const { box } = host;
  const { x, y, w, h } = localBounds(host, contentOnly);
  return { x: box.x + x, y: box.y + y, w, h };
}
function reserveHost(host, reach) {
  const extended = host;
  if (extended[BOUNDS] !== null)
    throw new Error("Layout space must be reserved while the host is being prepared");
  const draft = draftOf(host);
  const reserved = draft.reach ??= { left: -Infinity, right: -Infinity, top: -Infinity, bottom: -Infinity };
  const { top } = reach;
  reserved.left = Math.max(reserved.left, reach.left ?? -Infinity);
  reserved.right = Math.max(reserved.right, reach.right ?? -Infinity);
  reserved.top = Math.max(reserved.top, top ?? -Infinity);
  reserved.bottom = Math.max(reserved.bottom, reach.bottom ?? -Infinity);
  if (extended[CONTENT] && top !== void 0)
    draft.contentTop = Math.min(draft.contentTop ?? Infinity, host.box.visualAxis - top);
}
var draftOf = (host) => host[DRAFT] ??= {};
function getEnclosingBounds(host, scope) {
  const boxes = [getLayoutBounds(host, true)];
  const inks = host[DRAFT]?.ink;
  if (inks)
    for (const [attachment, ink] of inks) {
      if (scope.has(attachment))
        boxes.push({ ...ink, x: host.box.x + ink.x, y: host.box.y + ink.y });
    }
  return enclose(boxes);
}
function enclose(boxes) {
  const bounds = { x: 0, y: 0, w: 0, h: 0 };
  return unionLayoutBoxes(bounds, boxes.filter((box) => box.w > 0 || box.h > 0)) ? bounds : void 0;
}
function localBounds(host, contentOnly = false) {
  return (contentOnly ? host[CONTENT] : host[BOUNDS]) ?? measureBounds(host, contentOnly);
}
function measureBounds(host, contentOnly, resize) {
  const { w, h, anchor, visualAxis } = host.box;
  const reach = contentOnly ? void 0 : host[DRAFT]?.reach;
  const top = host[DRAFT]?.contentTop ?? 0;
  const body = host[CONTENT] ?? { x: 0, y: top, w, h: h - top };
  if (!reach && !resize)
    return body;
  const left = distance(anchor - body.x, resize?.left, reach?.left);
  const right = distance(body.x + body.w - anchor, resize?.right, reach?.right);
  const above = distance(visualAxis - body.y, resize?.top, reach?.top);
  const below = distance(body.y + body.h - visualAxis, resize?.bottom, reach?.bottom);
  return { x: anchor - left, y: visualAxis - above, w: left + right, h: above + below };
}
function distance(side, delta = 0, reach = -Infinity) {
  return Math.max(side + delta, Math.min(side, 0), reach);
}
function unionLayoutBoxes(target, boxes) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const box of boxes) {
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.w);
    bottom = Math.max(bottom, box.y + box.h);
  }
  if (!Number.isFinite(left)) {
    target.x = target.y = target.w = target.h = 0;
    return false;
  }
  target.x = left;
  target.y = top;
  target.w = right - left;
  target.h = bottom - top;
  return true;
}
function relationEndpoints(attachment) {
  if (!isLayoutAttachment(attachment) || attachment.reads)
    return;
  const { endPoints } = attachment;
  if (endPoints && endPoints.length > 1 && endPoints.every((node) => node.order !== void 0))
    return endPoints;
}
var contentReads = ({ nodes, attachments }) => [...nodes.filter((node) => node.visual), ...attachments.filter(isLayoutAttachment)];
function getContentBounds(context, content) {
  const { line } = context;
  const boxes = [];
  for (const node of content.nodes) {
    if (node.visual && context.lineOf(node) === line)
      boxes.push(getLayoutBounds(context.hostOf(node), true));
  }
  for (const attachment of content.attachments) {
    if (isLayoutAttachment(attachment))
      boxes.push(...context.regionsOf(attachment) ?? []);
  }
  return enclose(boxes);
}
var ABSENT = Object.freeze({ prepareLayout() {
} });
function createHost(node, painter) {
  const host = {
    node,
    painter,
    addon: node.addon,
    box: { x: 0, y: 0, w: 0, h: 0, anchor: 0, visualAxis: 0 },
    // 六个键齐全，各种主体的弹簧参数形状一致；画法就地改写各键
    springConfig: { alpha_L: void 0, alpha_R: void 0, mu_L: void 0, mu_R: void 0, beta_L: void 0, beta_R: void 0 },
    ports: {},
    decorations: [],
    members: void 0,
    data: void 0,
    [DRAFT]: void 0,
    [BOUNDS]: void 0,
    [CONTENT]: void 0
  };
  return host;
}
function prepareLayoutHost(host, context, query, relations = NO_RELATIONS, inColumn = false) {
  if (host[BOUNDS] !== void 0)
    throw new Error("Layout host is prepared twice");
  const { painter, decorations } = host;
  if (painter === ABSENT) {
    settleBox(host);
    return 0;
  }
  host[BOUNDS] = null;
  painter.prepareLayout(host, context);
  const { addon } = host;
  if (addon) {
    for (const key in addon) {
      const decoration = context.decorationHandlers.get(key)?.(host, addon[key], query);
      if (decoration)
        decorations.push(decoration);
    }
  }
  arrangeDecorations(host);
  const content = host[CONTENT] = measureBounds(host, true, host.node[ADJUSTMENT]);
  let inkTop = content.y, reservedTop = content.y;
  for (const { attachment, painter: painter2 } of relations) {
    if (host[DRAFT])
      host[DRAFT].contentTop = content.y;
    const ink = painter2.reserve(host, query, inColumn);
    if (!ink || !painter2.createGeometry)
      continue;
    const draft = draftOf(host);
    (draft.ink ??= /* @__PURE__ */ new Map()).set(attachment, ink);
    inkTop = Math.min(inkTop, ink.y);
    reservedTop = Math.min(reservedTop, draft.contentTop ?? content.y);
  }
  const full = host[BOUNDS] = host[DRAFT]?.reach ? measureBounds(host, false) : content;
  const top = Math.max(inkTop, reservedTop);
  host[DRAFT] = !inColumn && top < content.y ? { contentTop: top } : void 0;
  settleMembers(host);
  host.box.x = -full.x;
  return full.w;
}
function isSettled(host) {
  return host[BOUNDS] != null;
}
function settleBox(host, content) {
  const full = host[BOUNDS] = measureBounds(host, false);
  host[CONTENT] = content ? { ...full, y: content.top, h: content.bottom - content.top } : full;
}
function settleMembers({ members }) {
  if (members)
    for (const { host } of members) {
      const member = host;
      member[DRAFT] = void 0;
      if (member[BOUNDS] !== void 0)
        continue;
      settleBox(host);
      settleMembers(host);
    }
}
function liftHost(outer, inner, { x, y }) {
  outer.springConfig = { ...inner.springConfig };
  for (const name in inner.ports) {
    const port = inner.ports[name];
    outer.ports[name] = { ...port, x: x + port.x, y: y + port.y };
  }
}
function composeHost(outer, members) {
  outer.members = members;
  liftHost(outer, members[0].host, members[0]);
  let top = Infinity;
  for (const { host, y } of members) {
    const edge = host[DRAFT]?.contentTop ?? localBounds(host, true).y;
    top = Math.min(top, y + edge);
  }
  if (top > 0) {
    draftOf(outer).contentTop = top;
    reserveHost(outer, { top: outer.box.visualAxis });
  }
}
function placeHost(host, axis) {
  host.box.y = axis - host.box.visualAxis;
  placeMembers(host);
}
function placeMembers({ box, members }) {
  if (!members)
    return;
  for (const { host, x, y } of members) {
    host.box.x = box.x + x;
    host.box.y = box.y + y;
    placeMembers(host);
  }
}
function arrangeDecorations(host) {
  if (host.decorations.length === 0)
    return;
  let contentTop = 0;
  let contentBottom = -Infinity;
  for (const side of ["above", "below"]) {
    const above = side === "above";
    const decorations = host.decorations.length === 1 ? host.decorations : host.decorations.filter((item) => item[side]);
    if (decorations.length > 1)
      decorations.sort((left, right) => left[side].order - right[side].order);
    let cursor = above ? 0 : host.ports["decoration.below"]?.y ?? host.box.h;
    let sideBottom = -Infinity;
    for (const decoration of decorations) {
      const item = decoration[side];
      if (!item)
        continue;
      const height = Math.max(0, item.height ?? 0);
      const y = above ? cursor - (item.gap ?? 0) - height : cursor + (item.gap ?? 0);
      item.place?.(y);
      cursor = above ? y : y + height;
      contentTop = Math.min(contentTop, y);
      sideBottom = Math.max(sideBottom, y + height);
    }
    contentBottom = Math.max(contentBottom, !above && sideBottom === -Infinity ? host.box.h : sideBottom);
  }
  host.box.h = contentBottom;
  if (contentTop !== 0)
    draftOf(host).contentTop = contentTop;
}

// node_modules/jpfun/dist/functions/adjust/index.js
var AdjustNode = class extends ASTFunctionNode {
  static def = {
    name: ["adjust", "adj"],
    description: "\u5FAE\u8C03\u76EE\u6807\u7684\u7ED8\u5236\u4F4D\u7F6E\u4E0E\u6392\u7248\u5360\u4F4D",
    details: `~~~jpfun
@adjust(1, dx=2px, dy=-1px, dl=0.1em, dr=0.1em)
~~~

\u4F4D\u7F6E\u504F\u79FB\u5728\u6392\u7248\u540E\u5E94\u7528\uFF0C\u76F8\u90BB\u5BF9\u8C61\u4FDD\u6301\u539F\u4F4D\uFF1B\u56DB\u8FB9\u7684\u5C3A\u5BF8\u589E\u51CF\u5728\u6392\u7248\u524D\u5E94\u7528\uFF0C\u76F8\u90BB\u5BF9\u8C61\u968F\u4E4B\u8BA9\u5F00\uFF0C\u6846\u4E5F\u968F\u4E4B\u5305\u4F4F\uFF0C\u76EE\u6807\u81EA\u8EAB\u7684\u56FE\u5F62\u4E0D\u53D8\u3002\u5173\u7CFB\u5BF9\u8C61\u968F\u5B83\u8BFB\u5230\u7684\u5BF9\u8C61\u79FB\u52A8\uFF1B\u4F5C\u7528\u57DF\u91CC\u6CA1\u6709\u53EF\u89C1\u5BF9\u8C61\u65F6\u5E73\u79FB\u5173\u7CFB\u5BF9\u8C61\u672C\u8EAB\u3002`,
    args: [
      {
        type: "content",
        description: "\u8981\u5FAE\u8C03\u7684\u5185\u5BB9\u6216\u5173\u7CFB\u5BF9\u8C61",
        default: null
      },
      {
        name: "dx",
        description: "\u6392\u7248\u540E\u7684\u6C34\u5E73\u504F\u79FB\uFF0C\u6B63\u503C\u5411\u53F3\uFF0C\u4E0D\u6539\u53D8\u5360\u4F4D",
        type: "length",
        default: { px: 0, em: 0 }
      },
      {
        name: "dy",
        description: "\u6392\u7248\u540E\u7684\u5782\u76F4\u504F\u79FB\uFF0C\u6B63\u503C\u5411\u4E0B\uFF0C\u4E0D\u6539\u53D8\u5360\u4F4D",
        type: "length",
        default: { px: 0, em: 0 }
      },
      {
        name: "dl",
        description: "\u589E\u51CF\u5DE6\u4FA7\u5C3A\u5BF8\uFF0C\u6B63\u503C\u5411\u5916\uFF0C\u5185\u7F29\u4E0D\u8D8A\u8FC7\u951A\u70B9",
        type: "length",
        default: { px: 0, em: 0 }
      },
      {
        name: "dr",
        description: "\u589E\u51CF\u53F3\u4FA7\u5C3A\u5BF8\uFF0C\u6B63\u503C\u5411\u5916\uFF0C\u5185\u7F29\u4E0D\u8D8A\u8FC7\u951A\u70B9",
        type: "length",
        default: { px: 0, em: 0 }
      },
      {
        name: "dt",
        description: "\u589E\u51CF\u4E0A\u65B9\u5C3A\u5BF8\uFF0C\u6B63\u503C\u5411\u5916\uFF0C\u5185\u7F29\u4E0D\u8D8A\u8FC7\u89C6\u89C9\u8F74",
        type: "length",
        default: { px: 0, em: 0 }
      },
      {
        name: "db",
        description: "\u589E\u51CF\u4E0B\u65B9\u5C3A\u5BF8\uFF0C\u6B63\u503C\u5411\u5916\uFF0C\u5185\u7F29\u4E0D\u8D8A\u8FC7\u89C6\u89C9\u8F74",
        type: "length",
        default: { px: 0, em: 0 }
      }
    ]
  };
  target;
  dx;
  dy;
  resize;
  get children() {
    return [this.target];
  }
  /** 微调不创建时间事件，只收集作用域内的可见对象与关系对象 */
  loweringEnter(ctx) {
    const group = {
      temporals: 0,
      attachments: [],
      onTemporal: (node) => {
        if (!node.visual)
          return;
        group.temporals++;
        adjustLayout(node, { ...this.resize, x: this.dx, y: this.dy });
      },
      onAttachment: (attachment) => {
        if (isLayoutAttachment(attachment))
          group.attachments.push(attachment);
      }
    };
    ctx.beginLoweringGroup(this, group);
    return [];
  }
  loweringExit(ctx) {
    const { temporals, attachments } = ctx.endLoweringGroup(this);
    if (temporals === 0 && attachments.length === 0) {
      ctx.diagnostics.push(new WarningDiagnostic("W_ADJUST_NO_TARGET", "@adjust \u6CA1\u6709\u627E\u5230\u53EF\u8C03\u6574\u7684\u5BF9\u8C61", this.sourceSpan));
    } else if (temporals === 0) {
      for (const attachment of attachments)
        adjustLayout(attachment, { x: this.dx, y: this.dy });
    }
    return [];
  }
  constructor(sourceSpan, args, ctx, parent = null) {
    super(sourceSpan, parent);
    const [tgt, dx, dy, dl, dr, dt, db] = this.getArgValue(args, ctx);
    tgt.parent = this;
    this.target = tgt;
    this.dx = ctx.length2px(dx);
    this.dy = ctx.length2px(dy);
    this.resize = { left: ctx.length2px(dl), right: ctx.length2px(dr), top: ctx.length2px(dt), bottom: ctx.length2px(db) };
  }
  toString(source) {
    const { left, right, top, bottom } = this.resize;
    return `@adjust(${this.target.toString(source)}, dx=${this.dx}px, dy=${this.dy}px, dl=${left}px, dr=${right}px, dt=${top}px, db=${bottom}px)`;
  }
};

// node_modules/jpfun/dist/fraction.js
function gcd2(a, b) {
  while (b !== 0) {
    const r = a % b;
    a = b;
    b = r;
  }
  return a;
}
var Fraction = class _Fraction {
  static ONE = Object.freeze(new _Fraction(1));
  _numerator = 0;
  _denominator = 1;
  constructor(numerator = 0, denominator = 1) {
    if (numerator !== 0 || denominator !== 1)
      this.set(numerator, denominator);
  }
  get numerator() {
    return this._numerator;
  }
  get denominator() {
    return this._denominator;
  }
  set(numerator, denominator = 1) {
    if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) {
      throw new RangeError("Fraction numerator and denominator must be finite");
    }
    if (denominator === 0)
      throw new RangeError("Denominator must not be zero");
    if (denominator < 0) {
      numerator = -numerator;
      denominator = -denominator;
    }
    const divisor = gcd2(Math.abs(numerator), denominator);
    this._numerator = numerator / divisor;
    this._denominator = denominator / divisor;
    return this;
  }
  copyFrom(other) {
    this._numerator = other._numerator;
    this._denominator = other._denominator;
    return this;
  }
  clone() {
    return new _Fraction().copyFrom(this);
  }
  add(value, denominator = 1) {
    let numerator;
    if (typeof value === "number")
      numerator = value;
    else {
      numerator = value._numerator;
      denominator = value._denominator;
    }
    return this.set(this._numerator * denominator + numerator * this._denominator, this._denominator * denominator);
  }
  sub(value, denominator = 1) {
    let numerator;
    if (typeof value === "number")
      numerator = value;
    else {
      numerator = value._numerator;
      denominator = value._denominator;
    }
    return this.set(this._numerator * denominator - numerator * this._denominator, this._denominator * denominator);
  }
  mul(value, denominator = 1) {
    let numerator;
    if (typeof value === "number")
      numerator = value;
    else {
      numerator = value._numerator;
      denominator = value._denominator;
    }
    return this.set(this._numerator * numerator, this._denominator * denominator);
  }
  div(value, denominator = 1) {
    let numerator;
    if (typeof value === "number")
      numerator = value;
    else {
      numerator = value._numerator;
      denominator = value._denominator;
    }
    if (numerator === 0)
      throw new RangeError("Cannot divide by zero");
    return this.set(this._numerator * denominator, this._denominator * numerator);
  }
  divPow2(power = 1) {
    if (this._numerator === 0)
      return this;
    while (power > 0 && this._numerator % 2 === 0) {
      this._numerator /= 2;
      power--;
    }
    const denominator = this._denominator * 2 ** power;
    if (!Number.isFinite(denominator))
      throw new RangeError("Fraction denominator overflow");
    this._denominator = denominator;
    return this;
  }
  compare(value, denominator = 1) {
    let numerator;
    if (typeof value === "number")
      numerator = value;
    else {
      numerator = value._numerator;
      denominator = value._denominator;
    }
    const difference = this._numerator * denominator - numerator * this._denominator;
    return difference < 0 ? -1 : difference > 0 ? 1 : 0;
  }
  equals(value, denominator = 1) {
    if (value instanceof _Fraction) {
      return this._numerator === value._numerator && this._denominator === value._denominator;
    }
    return this._numerator * denominator === value * this._denominator;
  }
  isZero() {
    return this._numerator === 0;
  }
  toNumber() {
    return this._numerator / this._denominator;
  }
  toString() {
    return this._denominator === 1 ? String(this._numerator) : `${this._numerator}/${this._denominator}`;
  }
};

// node_modules/jpfun/dist/render/paint.js
function layoutPageBounds(result) {
  return result.pages.length > 0 ? result.pages.map((page) => page.bounds) : [result.bounds];
}
function paintVisual(painter, host) {
  const kind = host.node.kind;
  if (kind)
    painter.beginGroup?.({ kind });
  host.painter.paint?.(host, painter);
  for (const decoration of host.decorations)
    decoration.paint?.(painter);
  if (kind)
    painter.endGroup?.();
}
function paintAttachments(painter, attachments, layer) {
  for (const attachment of attachments) {
    if (attachment.layer !== layer)
      continue;
    const kind = attachment.kind;
    if (kind)
      painter.beginGroup?.({ kind });
    attachment.paint(painter);
    if (kind)
      painter.endGroup?.();
  }
}
function paintLayout(result, painter) {
  paintAttachments(painter, result.attachments, "background");
  for (const host of result.hosts)
    paintVisual(painter, host);
  paintAttachments(painter, result.attachments, "foreground");
}
var PagePainter = class {
  pages;
  painters;
  /** 当前打开的分组，由外到内 */
  groups = [];
  /** 页下标 → 该页已补开的层数；只记录有未结束分组的页，没有图元的页不开组 */
  opened = /* @__PURE__ */ new Map();
  constructor(pages, painters) {
    this.pages = pages;
    this.painters = painters;
  }
  beginGroup(group) {
    this.groups.push(group);
  }
  endGroup() {
    const depth = this.groups.length;
    this.groups.pop();
    for (const [index, opened] of this.opened) {
      if (opened < depth)
        continue;
      this.painters[index].endGroup?.();
      if (depth > 1)
        this.opened.set(index, depth - 1);
      else
        this.opened.delete(index);
    }
  }
  route(top, bottom, paint) {
    let low = 0;
    let high = this.pages.length;
    while (low < high) {
      const middle = low + high >>> 1;
      const page = this.pages[middle];
      if (page.y + page.h < top)
        low = middle + 1;
      else
        high = middle;
    }
    const depth = this.groups.length;
    for (let index = low; index < this.pages.length && this.pages[index].y <= bottom; index++) {
      const painter = this.painters[index];
      const opened = this.opened.get(index) ?? 0;
      if (opened < depth) {
        for (let level = opened; level < depth; level++)
          painter.beginGroup?.(this.groups[level]);
        this.opened.set(index, depth);
      }
      paint(painter);
    }
  }
  drawText(text, x, y, style) {
    this.route(y, y, (painter) => painter.drawText(text, x, y, style));
  }
  drawLine(x1, y1, x2, y2, style) {
    const halfStroke = (style?.strokeWidth ?? 1) / 2;
    this.route(Math.min(y1, y2) - halfStroke, Math.max(y1, y2) + halfStroke, (painter) => painter.drawLine(x1, y1, x2, y2, style));
  }
  drawRect(x, y, w, h, style) {
    const halfStroke = style?.stroke ? (style.strokeWidth ?? 1) / 2 : 0;
    this.route(y - halfStroke, y + Math.max(0, h) + halfStroke, (painter) => {
      painter.drawRect(x, y, w, h, style);
    });
  }
  drawCircle(cx, cy, r, style) {
    const halfStroke = style?.stroke ? (style.strokeWidth ?? 1) / 2 : 0;
    const radius = Math.max(0, r) + halfStroke;
    this.route(cy - radius, cy + radius, (painter) => painter.drawCircle(cx, cy, r, style));
  }
  drawPath(commands, style, transform) {
    if (commands.length === 0)
      return;
    let top = Infinity;
    let bottom = -Infinity;
    const include = (value) => {
      top = Math.min(top, value);
      bottom = Math.max(bottom, value);
    };
    for (const command of commands) {
      if (command.op === "Z")
        continue;
      if (command.op === "Q")
        include(command.cy);
      if (command.op === "C") {
        include(command.cy1);
        include(command.cy2);
      }
      include(command.y);
    }
    if (transform) {
      const a = transform.y + top * transform.scaleY;
      const b = transform.y + bottom * transform.scaleY;
      top = Math.min(a, b);
      bottom = Math.max(a, b);
    }
    if (!Number.isFinite(top))
      return;
    const halfStroke = style?.stroke ? (style.strokeWidth ?? 1) / 2 : 0;
    this.route(top - halfStroke, bottom + halfStroke, (painter) => {
      painter.drawPath(commands, style, transform);
    });
  }
};
function paintLayoutPages(result, painters) {
  const pages = layoutPageBounds(result);
  if (painters.length !== pages.length) {
    throw new Error(`Expected ${pages.length} page painters, got ${painters.length}`);
  }
  paintLayout(result, new PagePainter(pages, painters));
}

// node_modules/jpfun/dist/functions/temporal.js
var DEFAULT_BPM = 120;
var DEFAULT_VELOCITY = 80;
var DEFAULT_TONALITY = "C4";
var DEFAULT_PROGRAM = 0;
var MERGE_KEY_ANCHOR = -Infinity;
var MERGE_KEY_PROGRAM = -4;
var MERGE_KEY_BREAK = -3;
var MERGE_KEY_VOICE = -2;
var MERGE_KEY_TEXT = 1;
var MERGE_KEY_SYMBOL = 2;
var MERGE_KEY_TEMPO = 3;
var MERGE_KEY_TONALITY = 4;
var MERGE_KEY_METER = 5;
var MERGE_KEY_FLOW = 6;
var MERGE_KEY_INSERTION = 7;
var MERGE_KEY_DEFAULT = Infinity;
var TemporalNodeBase = class {
  // 下面这批字段统一由 LoweringContext.appendEvents 原地补全
  // 横向 layout 要用的三个属性
  /** 起始时间：从乐谱开头算起的记谱时间（不展开反复），单位 QN（四分音符为 1） */
  t = new Fraction();
  /** 持续时长，单位 QN；小节线、换行、标注等不占时值的事件为 0 */
  T = new Fraction();
  track;
  // 所在的纵向音轨；同轨判断使用引用相等
  ast;
  // 对应的 AST 节点
  order;
  // 事件创建序号，作为id。可用于区分同时发生的父子、排序同一时刻发生的事件
  addon;
  // 仅在存在语义声明时创建，比如换行或 div 和 dot 的数目
  /**
   * 时间列合并组：同一时刻 mergeKey 相等的事件归并成一列
   *
   * 缺省按 order 映射到 [0, 1)，各自独占一列。需要合列时显式指定相同的共享键
   * 同刻只比较各分支当前的队首，键越小越先出队
   */
  mergeKey;
  /**
   * 被折叠进哪个宿主的盒子（由宿主自己设置）
   *
   * 折叠成员不进入全局 columns，在时间流里没有独立位置，
   * 按全局事件工作的消费者可以沿链上溯到宿主。
   */
  foldedInto;
  /** 沿 foldedInto 上溯到最外层宿主（未折叠时返回自身） */
  get rootHost() {
    let host = this;
    while (host.foldedInto)
      host = host.foldedInto;
    return host;
  }
  /**
   * 绘制分组的语义类型，渲染器据此输出 `<g data-kind>`；空串表示不开组。
   *
   * 缺省取来源函数的主名，同一函数生成的对象画法不同时由子类覆盖。
   */
  get kind() {
    return this.ast instanceof ASTFunctionNode ? this.ast.callName : "";
  }
  /**
   * 实现了 prepareLayout 的节点才进入视觉布局
   * 节点本身不持有几何：每次排版由引擎为它新建 LayoutHost，节点作为缺省画法填写它
   */
  get visual() {
    return this.prepareLayout !== void 0;
  }
};
function noteMembers(root, wrappers) {
  const notes = [];
  function visit(node) {
    if (node.noteRole)
      notes.push(node);
    else if (typeof node.mainMembers === "function") {
      const start = notes.length;
      for (const child of node.mainMembers()) {
        if (child.foldedInto === node)
          visit(child);
      }
      if (notes.length > start)
        wrappers?.add(node);
    } else if (!node.T.isZero()) {
      notes.push(node);
    }
  }
  visit(root);
  return notes;
}
function sizeOf({ ast, track }) {
  const { size = 0 } = ast;
  return size * (track?.scale ?? 1);
}

// node_modules/jpfun/dist/functions/up/index.js
function hasDuration(node) {
  return !node.T.isZero() || node.mergeKey === MERGE_KEY_INSERTION;
}
var FOLD_ARGS = [{
  name: "gap",
  namedOnly: true,
  type: "length",
  default: { px: 0, em: 0.12 },
  description: "\u76F8\u90BB\u4E24\u884C\u4E4B\u95F4\u7684\u5782\u76F4\u95F4\u8DDD"
}];
function formatStack(fn, host, members, gaps, source) {
  let result = host;
  for (let start = 0; start < members.length; ) {
    const gap = gaps[start];
    let end = start + 1;
    while (end < members.length && gaps[end] === gap)
      end++;
    const items = members.slice(start, end).map((item) => item.toString(source));
    result = `@${fn}(${[result, ...items, `gap=${gap}px`].join(", ")})`;
    start = end;
  }
  return result;
}
var FoldNode = class _FoldNode extends ASTFunctionNode {
  contents = [];
  belows = [];
  aboveGaps = [];
  belowGaps = [];
  size;
  gap;
  /** 静态而不是实例字段：子类的字段初始化器晚于基类构造器，构造期读不到 */
  get side() {
    return this.constructor.side;
  }
  get children() {
    return this.belows.length ? [...this.contents, ...this.belows] : this.contents;
  }
  timeFlowModel() {
    return null;
  }
  constructor(span, args, ctx, parent = null) {
    super(span, parent);
    this.size = ctx.variables.fontsize;
    const [gap] = this.getArgValue(args, ctx);
    this.gap = ctx.length2px(gap);
    if (!Number.isFinite(this.gap) || this.gap < 0) {
      throw new ErrorDiagnostic("E_INVALID_FOLD_GAP", "@{fn} \u7684 gap \u5FC5\u987B\u662F\u975E\u8D1F\u6709\u9650\u957F\u5EA6", span, { fn: this.callName });
    }
    for (const [key, value] of args) {
      if (typeof key === "number")
        this.addContent(value, this.side, ctx);
    }
  }
  /** 至少有一个成员能承载标签时，折叠体本身才能作为整体被标注 */
  labelable() {
    return this.children.some(ASTFunctionNode.findLabelable) ? this : null;
  }
  /** 遇到另一个折叠体就展平到自己身上；返回 this 只是为了链式写法 */
  addContent(node, side, ctx, gap = this.gap) {
    if (this.contents.length === 0)
      side = "above";
    if (node instanceof _FoldNode)
      return this.flatten(node, side, ctx, gap, true, false);
    if (side === "above") {
      if (this.contents.length > 0)
        this.aboveGaps.push(gap);
      this.contents.push(node);
    } else {
      this.belowGaps.push(gap);
      this.belows.push(node);
    }
    node.parent = this;
    this.growSpan(node.sourceSpan);
    return this;
  }
  growSpan(s) {
    this.sourceSpan.start = Math.min(this.sourceSpan.start, s.start);
    this.sourceSpan.end = Math.max(this.sourceSpan.end, s.end);
  }
  /** 每行独立展开，复合成员只按它对外提供的事件计数 */
  loweringEnter(ctx, track) {
    const rows = [];
    const expose = (attachment) => {
      const previous = rows.at(-1)?.items.at(-1);
      const ends = relationEndpoints(attachment);
      if (!previous || ends?.some((node) => node.order <= previous.order))
        return ends;
    };
    for (const content of this.children) {
      const columns = ctx.isolateFromLoweringGroups(() => ctx.trackedEvents(content, new Fraction(), track), expose);
      const items = columns.length === 1 ? columns[0] : columns.flat();
      if (!items.length || items.some((node) => !node.visual || node.track !== track || node.addon?.breakBefore)) {
        throw new ErrorDiagnostic("E_UP_INVALID_CHILD", "@{fn} \u7684\u6BCF\u884C\u987B\u5305\u542B\u540C\u8F68\u7684\u53EF\u89C1\u5143\u7D20\uFF0C\u4E14\u4E0D\u80FD\u6362\u884C\u6216\u6362\u9875", content.sourceSpan, { fn: this.callName });
      }
      rows.push({ items, main: items.find(hasDuration) ?? items[0] });
    }
    return [new FoldTemporal(this, rows)];
  }
  /** 混写方向时输出等价的嵌套形式，hover 的替换按钮才能生成合法代码 */
  toString(source) {
    if (this.contents.length <= 1 && this.belows.length === 0) {
      return `@${this.callName}(${[...this.contents.map((c) => c.toString(source)), `gap=${this.gap}px`].join(", ")})`;
    }
    const up = formatStack("up", this.contents[0].toString(source), this.contents.slice(1), this.aboveGaps, source);
    return formatStack("down", up, this.belows, this.belowGaps, source);
  }
  /**
   * 把另一个折叠容器并进自己：**接收者存活**，参数被掏空
   *
   * 跨度靠前的一方提供宿主，靠后的一方交出宿主、按连接算符的方向入列，其余成员各自
   * 保留方向。这条规则让 `1^2_3^4_5` 像 LaTeX 上下标那样全部绑到同一个宿主。
   *
   * 被掏空的一方必须撤销候选登记：空壳已不在 AST 里，留在表中会让 @tie() 取到孤儿端点。
   */
  flatten(drop, side, ctx, gap = this.gap, registered = true, dropFirst = false) {
    const front = dropFirst ? drop : this;
    const back = dropFirst ? this : drop;
    const [backHost, ...backAbove] = back.contents;
    const hasHost = front.contents.length > 0;
    const demoted = backHost ? [backHost] : [];
    const demotedGap = hasHost && backHost ? [gap] : [];
    const above = !hasHost || side === "above";
    this.contents = [...front.contents, ...above ? demoted : [], ...backAbove];
    this.belows = [...front.belows, ...!above ? demoted : [], ...back.belows];
    this.aboveGaps = [...front.aboveGaps, ...above ? demotedGap : [], ...back.aboveGaps];
    this.belowGaps = [...front.belowGaps, ...!above ? demotedGap : [], ...back.belowGaps];
    for (const c of this.children)
      c.parent = this;
    this.growSpan(drop.sourceSpan);
    drop.contents.length = drop.belows.length = drop.aboveGaps.length = drop.belowGaps.length = 0;
    if (!registered)
      return this;
    const stale = ctx.labelableNodes.lastIndexOf(drop);
    if (stale >= 0)
      ctx.labelableNodes.splice(stale, 1);
    return this;
  }
  /** `^` / `_` 共用的关系去糖；sugar 的 data 是发出它的子类，方向和构造都从它取 */
  static deSugarRelation(ctx, nodes, at) {
    const n = nodes[at++];
    const cls = n.data;
    const label = cls.side === "above" ? "@up" : "@down";
    const leftNode = ctx.takeLeftOperand();
    if (!leftNode)
      throw new ErrorDiagnostic("E_FOLD_NO_TARGET", "{fn} \u8BED\u6CD5\u7CD6\u9519\u8BEF\uFF1A\u5DE6\u8FB9\u6CA1\u6709\u627E\u5230\u53EF\u53E0\u52A0\u7684\u76EE\u6807", n.span, { fn: label });
    const wrapper = new cls({ ...n.span }, /* @__PURE__ */ new Map(), ctx);
    const host = leftNode instanceof _FoldNode ? leftNode : wrapper.addContent(leftNode, "above", ctx);
    ctx.deferRightOperand((right) => {
      if (!right)
        throw new ErrorDiagnostic("E_FOLD_NO_TARGET", "{fn} \u8BED\u6CD5\u7CD6\u9519\u8BEF\uFF1A\u53F3\u8FB9\u6CA1\u6709\u627E\u5230\u53EF\u53E0\u52A0\u7684\u76EE\u6807", n.span, { fn: label });
      const merged = right instanceof _FoldNode ? right.flatten(host, cls.side, ctx, wrapper.gap, host !== wrapper, true) : host.addContent(right, cls.side, ctx, wrapper.gap);
      ctx.labelableNodes.push(merged.labelable());
      return merged;
    });
    return at;
  }
};
var UpNode = class _UpNode extends FoldNode {
  static side = "above";
  static def = {
    name: ["up"],
    description: "\u628A\u540C\u4E00\u65F6\u95F4\u4F4D\u7F6E\u7684\u53EF\u89C1\u5BF9\u8C61\u5411\u4E0A\u5806\u53E0",
    details: `~~~jpfun
@up(1, 3, 5, gap=0.12em)
1 ^ { @tempo(42) " \u5411\u5F80 \u671F\u5F85\u5730" }
~~~

\u6BCF\u4E2A\u53C2\u6570\u5360\u4E00\u884C\uFF0C\u9996\u884C\u4E3A\u5BBF\u4E3B\uFF0C\u5176\u4F59\u4F9D\u6B21\u53E0\u5728\u4E0A\u65B9\u3002\u884C\u5185\u4ECE\u5DE6\u5230\u53F3\u7D27\u6392\uFF0C\u6700\u591A\u4E00\u4E2A\u5143\u7D20\u6709\u65F6\u503C\uFF0C\u6309\u5B83\u5BF9\u9F50\uFF0C\u5168\u4E3A\u96F6\u65F6\u957F\u65F6\u6309\u9996\u9879\u5BF9\u9F50\u3002\u6574\u4F53\u8DDF\u968F\u9996\u4E2A\u6709\u65F6\u503C\u7684\u6210\u5458\u8BA1\u65F6\u548C\u5408\u5217\uFF0C\u5168\u4E3A\u96F6\u65F6\u957F\u65F6\u8DDF\u968F\u5BBF\u4E3B\u5408\u5217\u3002\u4EC5\u547D\u540D\u53C2\u6570 \`gap\` \u6307\u5B9A\u884C\u95F4\u8DDD\u3002

**\u7B80\u5199**\uFF1A\`1 ^ 3 ^ 5\`\u3002\u590D\u6742\u5185\u5BB9\u53EF\u7528 \`{...}\` \u5305\u88F9\uFF1B\u9700\u8981\u72EC\u7ACB\u8282\u594F\u7684\u5E76\u884C\u5206\u652F\u65F6\uFF0C\u4F7F\u7528 \`&\` / \`@stack\`\u3002`,
    extraArgs: "content",
    args: FOLD_ARGS
  };
  static deSugarAtom(source, start, _end) {
    if (source[start] !== "^")
      return null;
    const node = { kind: "sugar", data: _UpNode, span: { start, end: start + 1 }, relation: FoldNode.deSugarRelation };
    return { next: start + 1, node };
  }
};
var DownNode = class _DownNode extends FoldNode {
  static side = "below";
  static def = {
    name: ["down"],
    description: "\u628A\u540C\u4E00\u65F6\u95F4\u4F4D\u7F6E\u7684\u53EF\u89C1\u5BF9\u8C61\u5411\u4E0B\u5806\u53E0",
    details: `~~~jpfun
@down(1, $p, gap=0.12em)
~~~
\u9996\u884C\u4E3A\u5BBF\u4E3B\uFF0C\u5176\u4F59\u4F9D\u6B21\u53E0\u5728\u4E0B\u65B9\uFF0C\u884C\u5185\u7D27\u6392\u53CA\u5BF9\u9F50\u89C4\u5219\u540C \`@up\`\uFF0C\u5982 \`1 _ { $p " \u8F7B\u67D4\u5730" }\`\u3002\u4EC5\u547D\u540D\u53C2\u6570 \`gap\` \u6307\u5B9A\u884C\u95F4\u8DDD\u3002

**\u7B80\u5199**\uFF1A\`1 _ $p\`\u3002\u4E0E \`^\` \u6DF7\u5199\u65F6\u5171\u7528\u540C\u4E00\u5BBF\u4E3B\uFF1A\`1^2_3\` \u5C06 \`2\` \u653E\u5728 \`1\` \u4E0A\u65B9\u3001\`3\` \u653E\u5728\u4E0B\u65B9\u3002`,
    extraArgs: "content",
    args: FOLD_ARGS
  };
  static deSugarAtom(source, start, _end) {
    if (source[start] !== "_")
      return null;
    const node = { kind: "sugar", data: _DownNode, span: { start, end: start + 1 }, relation: FoldNode.deSugarRelation };
    return { next: start + 1, node };
  }
};
var FoldTemporal = class extends TemporalNodeBase {
  ast;
  rows;
  /** 按书写顺序每行取一个代表，琶音等按行计数 */
  members;
  /** 首个占时值的成员，全为零时长时取宿主 */
  rhythm;
  /** 固化、播放和记谱共用同一访问顺序 */
  timeOrder;
  constructor(ast, rows) {
    super();
    this.ast = ast;
    this.rows = rows;
    this.members = rows.map((row) => row.main);
    this.rhythm = this.members.find(hasDuration) ?? this.members[0];
    this.mergeKey = this.rhythm?.mergeKey ?? MERGE_KEY_DEFAULT;
    if (this.rhythm)
      this.T.copyFrom(this.rhythm.T);
    if (this.rhythm?.addon)
      this.addon = { ...this.rhythm.addon };
    const marks = [];
    const tail = [];
    for (let i = rows.length - 1; i >= 0; i--) {
      const { items, main: main2 } = rows[i];
      const hostMarks = i === 0 && !hasDuration(main2);
      for (const member of items) {
        member.addon = void 0;
        member.foldedInto = this;
        if (hostMarks || hasDuration(member))
          tail.push(member);
        else
          marks.push(member);
      }
    }
    this.timeOrder = marks.concat(tail);
  }
  mainMembers() {
    return this.members;
  }
  /** 从下到上每行取一个代表，保留无声行的位置 */
  membersBottomToTop() {
    const split = this.ast.contents.length;
    return [...this.members.slice(split).reverse(), ...this.members.slice(0, split)];
  }
  onTimeState(state) {
    let offset = void 0;
    for (const member of this.timeOrder) {
      if (!member.T.isZero() && !this.T.isZero())
        member.T.copyFrom(this.T);
      const insertion = state.visit(member);
      if (member === this.rhythm)
        offset = insertion;
    }
    if (this.rhythm && !this.rhythm.T.isZero())
      this.T.copyFrom(this.rhythm.T);
    for (const { items } of this.rows) {
      let timed = false;
      for (const member of items) {
        if (member.T.isZero())
          continue;
        if (timed)
          throw new ErrorDiagnostic("E_UP_INVALID_CHILD", "\u5806\u53E0\u7684\u6BCF\u884C\u81F3\u591A\u6709\u4E00\u4E2A\u5143\u7D20\u5360\u65F6\u503C", member.ast.sourceSpan);
        timed = true;
        if (!this.T.isZero())
          member.T.copyFrom(this.T);
      }
    }
    return offset;
  }
  emitPlayback(emitter) {
    for (const member of this.timeOrder)
      emitter.play(member);
  }
  prepareHorizontal(_host, line, context) {
    if (!this.rhythm)
      return;
    const rhythm = context.hostOf(this.rhythm);
    rhythm.painter.prepareHorizontal?.(rhythm, line, context);
  }
  /** 在已有上下沿外叠放成员，返回其占用上沿；五线谱把符头并入谱身后仍按原下标取间距 */
  memberTop(index, height, top, bottom) {
    const { contents, aboveGaps, belowGaps } = this.ast;
    if (index < contents.length) {
      const gap = index === 0 ? 0 : aboveGaps[index - 1] * this.track.scale;
      return top - (gap + height);
    }
    return bottom + belowGaps[index - contents.length] * this.track.scale;
  }
  /** 单项直接用原主体，多项紧排成一块，沿用代表元素的锚点和端口 */
  layoutRow(items, context, main2 = items[0]) {
    if (items.length === 1) {
      const host = context.hostOf(main2);
      context.prepareHost(host);
      return host;
    }
    const block = context.layoutSubdomain(this, items.map((item) => [context.hostOf(item)]), this.track, []);
    const cell = block.members[items.indexOf(main2)];
    block.box.anchor = cell.x + cell.host.box.anchor;
    liftHost(block, cell.host, cell);
    return block;
  }
  /** 首行决定基线和横向占位，其余行沿首行锚点向上或向下叠放 */
  prepareLayout(host, context) {
    if (!this.rhythm)
      return;
    const { box, ports } = host;
    context.hostOf(this.rhythm).addon = host.addon;
    host.addon = void 0;
    const members = this.rows.map(({ items, main: main3 }) => ({ host: this.layoutRow(items, context, main3), x: 0, y: 0 }));
    const first = members[0].host;
    const anchor = first.box.x + first.box.anchor;
    members[0].x = first.box.x;
    const firstBounds = getLayoutBounds(first);
    box.w = firstBounds.w;
    let top = firstBounds.y, bottom = top + firstBounds.h;
    for (let i = 1; i < members.length; i++) {
      const member = members[i];
      const bounds = getLayoutBounds(member.host);
      const edge = this.memberTop(i, bounds.h, top, bottom);
      member.x = anchor - member.host.box.anchor;
      member.y = edge - bounds.y;
      top = Math.min(top, edge);
      bottom = Math.max(bottom, edge + bounds.h);
    }
    for (const member of members)
      member.y -= top;
    box.h = bottom - top;
    box.anchor = anchor;
    box.visualAxis = first.box.visualAxis - top;
    composeHost(host, members);
    const main2 = context.hostOf(this.members[0]);
    const left = anchor - main2.box.anchor;
    ports["body.left"] ??= { x: left, y: box.visualAxis };
    ports["body.right"] ??= { x: left + main2.box.w, y: box.visualAxis };
    const { host: topMember, y } = members[this.ast.contents.length - 1];
    ports["tie.top"] = {
      x: anchor,
      y: y + (topMember.ports["tie.top"]?.y ?? getLayoutBounds(topMember, true).y)
    };
  }
  paint({ members }, painter) {
    for (const { host } of members ?? []) {
      if (host.node === this) {
        for (const cell of host.members)
          paintVisual(painter, cell.host);
      } else
        paintVisual(painter, host);
    }
  }
};

// node_modules/jpfun/dist/functions/arpeggio/shape.js
var TILE_WIDTH = 54.2813;
var TILE_HEIGHT = 87.37505;
var TILE_STEP = 72.8125;
var ARROW_WIDTH = 113.5313;
var ARROW_HEIGHT = 93.6719;
var ARROW_OFFSET_X = 27.4688;
var ARROW_Y = -7.9375;
var ARROW_BOTTOM = ARROW_Y + ARROW_HEIGHT;
var TILE = [
  { op: "M", x: 28.1406, y: 86.06255 },
  { op: "C", cx1: 28.1406, cy1: 86.06255, cx2: 30.4531, cy2: 84.07815, x: 32.7656, y: 81.42185 },
  { op: "C", cx1: 33.7656, cy1: 80.43755, cx2: 34.0938, cy2: 79.10935, x: 34.0938, y: 78.10935 },
  { op: "C", cx1: 34.0938, cy1: 77.12505, cx2: 33.7656, cy2: 76.45315, x: 33.0938, y: 75.79685 },
  { op: "L", x: 29.4531, y: 72.15625 },
  { op: "C", cx1: 28.7969, cy1: 71.50005, cx2: 28.4688, cy2: 70.82815, x: 28.4688, y: 70.17185 },
  { op: "C", cx1: 28.4688, cy1: 68.84375, cx2: 29.4531, cy2: 68.18755, x: 29.4531, y: 68.18755 },
  { op: "C", cx1: 29.4531, cy1: 68.18755, cx2: 47.6563, cy2: 47.00005, x: 50.6406, y: 43.68755 },
  { op: "C", cx1: 53.2969, cy1: 40.04685, cx2: 54.2813, cy2: 36.40625, x: 54.2813, y: 33.09375 },
  { op: "C", cx1: 54.2813, cy1: 26.14065, cx2: 50.3125, cy2: 19.85935, x: 47.3281, y: 17.21875 },
  { op: "L", x: 31.4375, y: 1.32812 },
  { op: "C", cx1: 30.4531, cy1: 0.32812, cx2: 29.7969, cy2: 0, x: 28.7969, y: 0 },
  { op: "C", cx1: 27.1406, cy1: 0, cx2: 25.8125, cy2: 1.32812, x: 25.8125, y: 1.32812 },
  { op: "C", cx1: 25.8125, cy1: 1.32812, cx2: 23.5, cy2: 3.3125, x: 21.1875, y: 5.95312 },
  { op: "C", cx1: 20.1875, cy1: 6.95313, cx2: 19.8594, cy2: 7.9375, x: 19.8594, y: 8.9375 },
  { op: "C", cx1: 19.8594, cy1: 9.92188, cx2: 20.1875, cy2: 10.59375, x: 20.8594, y: 11.25 },
  { op: "L", x: 24.5, y: 14.89063 },
  { op: "C", cx1: 25.1563, cy1: 15.5625, cx2: 25.4844, cy2: 16.21875, x: 25.4844, y: 16.875 },
  { op: "C", cx1: 25.4844, cy1: 18.20315, cx2: 24.5, cy2: 19.20315, x: 24.5, y: 19.20315 },
  { op: "C", cx1: 24.5, cy1: 19.20315, cx2: 6.625, cy2: 40.37505, x: 3.64063, y: 43.68755 },
  { op: "C", cx1: 1, cy1: 47.32815, cx2: 0, cy2: 50.96875, x: 0, y: 54.28125 },
  { op: "C", cx1: 0, cy1: 61.23435, cx2: 3.96875, cy2: 67.51565, x: 6.95313, y: 70.17185 },
  { op: "L", x: 22.8438, y: 86.06255 },
  { op: "C", cx1: 23.8281, cy1: 87.04685, cx2: 24.8281, cy2: 87.37505, x: 25.4844, y: 87.37505 },
  { op: "C", cx1: 27.1406, cy1: 87.37505, cx2: 28.1406, cy2: 86.06255, x: 28.1406, y: 86.06255 }
];
var DOWN_ARROW = [
  { op: "M", x: 111.8751, y: 21.5156 },
  { op: "C", cx1: 112.5313, cy1: 20.1875, cx2: 113.5313, cy2: 18.2031, x: 113.5313, y: 16.875 },
  { op: "C", cx1: 113.5313, cy1: 12.23438, cx2: 109.8907, cy2: 8.9375, x: 105.2501, y: 8.9375 },
  { op: "C", cx1: 103.9219, cy1: 8.9375, cx2: 101.6094, cy2: 9.26563, x: 100.2813, y: 10.25 },
  { op: "L", x: 72.1563, y: 31.7656 },
  { op: "L", x: 72.1563, y: 28.4531 },
  { op: "C", cx1: 72.1563, cy1: 16.54688, cx2: 66.8594, cy2: 8.26563, x: 58.2501, y: 0.98437 },
  { op: "C", cx1: 57.2657, cy1: 0.32812, cx2: 55.9376, cy2: 0, x: 55.2657, y: 0 },
  { op: "C", cx1: 53.6251, cy1: 0, cx2: 52.9532, cy2: 0.98437, x: 52.9532, y: 0.98437 },
  { op: "C", cx1: 51.6251, cy1: 2.3125, cx2: 49.3126, cy2: 4.29687, x: 48.3282, y: 5.625 },
  { op: "C", cx1: 47.3282, cy1: 6.9375, cx2: 47.0001, cy2: 7.9375, x: 47.0001, y: 8.9375 },
  { op: "C", cx1: 47.0001, cy1: 9.92188, cx2: 47.3282, cy2: 10.57813, x: 47.6563, y: 11.25 },
  { op: "C", cx1: 49.9688, cy1: 13.5625, cx2: 50.9688, cy2: 16.21875, x: 50.9688, y: 18.8594 },
  { op: "C", cx1: 50.9688, cy1: 24.8125, cx2: 46.3282, cy2: 30.1094, x: 41.0469, y: 30.1094 },
  { op: "C", cx1: 39.3907, cy1: 30.1094, cx2: 37.7344, cy2: 29.4531, x: 36.4063, y: 28.4531 },
  { op: "L", x: 12.9063, y: 10.57813 },
  { op: "C", cx1: 11.5782, cy1: 9.59375, cx2: 9.5938, cy2: 8.9375, x: 7.9375, y: 8.9375 },
  { op: "C", cx1: 3.6407, cy1: 8.9375, cx2: 0, cy2: 12.57813, x: 0, y: 16.875 },
  { op: "C", cx1: 0, cy1: 18.2031, cx2: 0.6563, cy2: 20.1875, x: 1.3125, y: 21.5156 },
  { op: "L", x: 49.9688, y: 90.3594 },
  { op: "C", cx1: 51.2969, cy1: 92.3438, cx2: 54.2813, cy2: 93.6719, x: 56.5938, y: 93.6719 },
  { op: "C", cx1: 58.9063, cy1: 93.6719, cx2: 61.8907, cy2: 92.3438, x: 63.2188, y: 90.3594 },
  { op: "L", x: 111.8751, y: 21.5156 }
];
function appendShape(output, shape, x, y) {
  for (const command of shape) {
    if (command.op === "C")
      output.push({
        op: "C",
        cx1: x(command.cx1),
        cy1: y(command.cy1),
        cx2: x(command.cx2),
        cy2: y(command.cy2),
        x: x(command.x),
        y: y(command.y)
      });
    else
      output.push({ op: command.op, x: x(command.x), y: y(command.y) });
  }
}
function prepareArpeggioShape(height, em, direction) {
  const arrow = direction !== "";
  const count = Math.max(1, Math.round(height / (em * 0.3)) - (arrow ? 1 : 0));
  const naturalWidth = arrow ? ARROW_WIDTH : TILE_WIDTH;
  const naturalHeight = arrow ? ARROW_BOTTOM + TILE_STEP * count : TILE_HEIGHT + TILE_STEP * (count - 1);
  const scale = height / naturalHeight;
  const reverse = direction !== "down";
  const place = (span, offset) => reverse ? (value) => (span - offset - value) * scale : (value) => (offset + value) * scale;
  const commands = [];
  const tileX = place(naturalWidth, arrow ? ARROW_OFFSET_X : 0);
  for (let index = 0; index < count; index++) {
    appendShape(commands, TILE, tileX, place(naturalHeight, index * TILE_STEP));
  }
  if (arrow) {
    appendShape(commands, DOWN_ARROW, place(naturalWidth, 0), place(naturalHeight, count * TILE_STEP + ARROW_Y));
  }
  return { commands, width: naturalWidth * scale };
}

// node_modules/jpfun/dist/functions/arpeggio/index.js
function leftEdge(host) {
  let left = 0;
  for (const member of host.members ?? [])
    left = Math.min(left, member.x + leftEdge(member.host));
  return left;
}
var ArpeggioNode = class extends ASTFunctionNode {
  static def = {
    name: ["arp", "arpeggio"],
    description: "\u7436\u97F3",
    details: `~~~jpfun
@arp({1 ^ 3 ^ 5}, direction=up)
~~~
\u7ED9\u548C\u5F26\u7ED8\u5236\u7436\u97F3\u8BB0\u53F7\uFF0C\u64AD\u653E\u65F6\u6309\u65B9\u5411\u9519\u5F00\u6210\u5458\u8D77\u70B9\u5E76\u4FDD\u6301\u5171\u540C\u7EC8\u70B9\u3002\u590D\u5408\u6210\u5458\u7684\u5185\u90E8\u97F3\u7B26\u6309\u6BD4\u4F8B\u538B\u7F29\u5230\u5269\u4F59\u65F6\u503C\uFF0C\u88C5\u9970\u97F3\u5728\u786E\u5B9A\u540E\u7684\u533A\u95F4\u5185\u5C55\u5F00\u3002`,
    args: [
      {
        name: "content",
        description: "\u7531 `up` / `down` \u5806\u53E0\u5F62\u6210\u7684\u548C\u5F26",
        type: "content",
        default: null
      },
      {
        name: "direction",
        description: "\u7A7A\u503C\u4ECE\u4F4E\u5230\u9AD8\u3001\u4E0D\u753B\u7BAD\u5934\uFF1B`up` \u4ECE\u4F4E\u5230\u9AD8\u3001\u9876\u7AEF\u5E26\u7BAD\u5934\uFF1B`down` \u4ECE\u9AD8\u5230\u4F4E\u3001\u5E95\u7AEF\u5E26\u7BAD\u5934",
        type: "string",
        default: ""
      }
    ]
  };
  content;
  direction;
  size;
  get children() {
    return [this.content];
  }
  timeFlowModel() {
    return null;
  }
  constructor(span, args, ctx, parent = null) {
    super(span, parent);
    const [content, direction] = this.getArgValue(args, ctx);
    let normalized = "";
    if (direction !== "" && direction !== "up" && direction !== "down") {
      ctx.diagnostics.push(new WarningDiagnostic("W_ARPEGGIO_INVALID_DIRECTION", "@arp \u7684 direction \u53EA\u80FD\u662F up \u6216 down\uFF0C\u5DF2\u56DE\u9000\u5230\u65E0\u7BAD\u5934\u4E0A\u884C\u7436\u97F3", span));
    } else
      normalized = direction;
    this.content = content;
    this.direction = normalized;
    this.size = ctx.variables.fontsize;
    content.parent = this;
  }
  loweringEnter(ctx, track) {
    const events = ctx.isolateFromLoweringGroups(() => ctx.trackedEvents(this.content, new Fraction(), track).flat(), relationEndpoints);
    const [fold] = events;
    if (events.length !== 1 || !(fold instanceof FoldTemporal) || fold.members.length < 2) {
      throw new ErrorDiagnostic("E_ARPEGGIO_INVALID_CONTENT", "@arp \u53EA\u63A5\u53D7\u81F3\u5C11\u5305\u542B\u4E24\u4E2A\u6210\u5458\u7684\u540C\u8F68 @up/@down \u6298\u53E0\u4F53", this.content.sourceSpan);
    }
    return [new ArpeggioTemporal(this, fold)];
  }
  toString(source) {
    const direction = this.direction ? `, direction=${this.direction}` : "";
    return `@arp(${this.content.toString(source)}${direction})`;
  }
};
var ArpeggioTemporal = class extends TemporalNodeBase {
  ast;
  host;
  /** 槽位取自成员顺序；无声成员也占槽，不能按实际发声音符重新编号 */
  slots;
  constructor(ast, host) {
    super();
    this.ast = ast;
    this.host = host;
    const members = host.membersBottomToTop();
    if (ast.direction === "down")
      members.reverse();
    this.slots = new Map(members.map((member, index) => [member, index]));
    this.T.copyFrom(host.T);
    this.mergeKey = host.mergeKey;
    if (host.addon)
      this.addon = { ...host.addon };
    host.addon = void 0;
    host.foldedInto = this;
  }
  mainMembers() {
    return [this.host];
  }
  onTimeState(state) {
    this.host.T.copyFrom(this.T);
    this.host.track = this.track;
    const offset = state.visit(this.host);
    this.T.copyFrom(this.host.T);
    return offset;
  }
  prepareHorizontal({ data: { host } }, line, context) {
    host.painter.prepareHorizontal?.(host, line, context);
  }
  prepareLayout(self, context) {
    const host = context.hostOf(this.host);
    host.addon = self.addon;
    self.addon = void 0;
    const hostWidth = context.prepareHost(host);
    const { box } = self;
    const em = sizeOf(this);
    const contentBounds = getLayoutBounds(host, true);
    const bounds = getLayoutBounds(host);
    const { commands, width } = prepareArpeggioShape(contentBounds.h, em, this.ast.direction);
    const left = host.box.x + host.box.anchor;
    const anchor = width + em * 0.16 + Math.max(left, host.box.anchor - leftEdge(host));
    const hostX = anchor - host.box.anchor;
    self.data = { host, commands };
    box.w = anchor + hostWidth - left;
    box.h = bounds.h;
    box.anchor = anchor;
    box.visualAxis = host.box.visualAxis - bounds.y;
    composeHost(self, [{ host, x: hostX, y: -bounds.y }]);
  }
  /** 仅缩放宿主本次发布的区间，保留各成员内部节奏和宿主终点 */
  emitPlayback(emitter) {
    const { spans, start, end } = emitter;
    const first = spans.length;
    emitter.play(this.host);
    const total = end.clone().sub(start);
    if (total.compare(0) <= 0)
      return;
    const step = new Fraction(1, 8);
    const maxStep = total.clone().div(2).div(this.slots.size - 1);
    if (step.compare(maxStep) > 0)
      step.copyFrom(maxStep);
    for (let index = first; index < spans.length; index++) {
      const span = spans[index];
      const member = span.origins.find((item) => this.slots.has(item.node))?.node;
      const slot = member && this.slots.get(member);
      if (!slot)
        continue;
      const offset = step.clone().mul(slot).add(start);
      const scale = end.clone().sub(offset).div(total);
      span.start.sub(start).mul(scale).add(offset);
      span.end.sub(start).mul(scale).add(offset);
    }
  }
  paint({ box, data: { host, commands } }, painter) {
    painter.drawPath(commands, { fill: "#000" }, { x: box.x, y: getLayoutBounds(host, true).y, scaleX: 1, scaleY: 1 });
    paintVisual(painter, host);
  }
};

// node_modules/jpfun/dist/functions/bar/index.js
var BarNode = class extends ASTFunctionNode {
  static def = {
    name: ["bar", "|"],
    description: "\u5C0F\u8282\u7EBF",
    details: `~~~jpfun
@bar(0, length=1.25em)
~~~
\u6709\u8BED\u6CD5\u7CD6\u7B80\u5199\uFF0C\u89C1 type \u53C2\u6570\u7684\u8BF4\u660E\u3002`,
    args: [
      {
        name: "type",
        description: "0\uFF1A\u666E\u901A\u7EBF `|`\uFF1B1\uFF1A\u53CC\u7AD6\u7EBF `||`\uFF1B2\uFF1A\u7EC8\u6B62\u7EBF `|||`\uFF08\u5DE6\u7EC6\u53F3\u7C97\uFF09\uFF1B3\uFF1A\u53CD\u590D\u8D77\u70B9 `|:`\uFF1B4\uFF1A\u53CD\u590D\u7EC8\u70B9 `:|`\uFF1B5\uFF1A\u5DE6\u53F3\u53CD\u590D `:|:`",
        type: "number",
        default: 0
      },
      {
        name: "length",
        description: "\u5C0F\u8282\u7EBF\u9AD8\u5EA6",
        type: "length",
        default: { px: 0, em: 1.25 }
      }
    ]
  };
  static deSugarAtom(source, start, _end) {
    let pos = start;
    let type = 0;
    if (source[pos] === "|") {
      if (source[pos + 1] === "|") {
        if (source[pos + 2] === "|")
          type = 2, pos += 3;
        else
          type = 1, pos += 2;
      } else if (source[pos + 1] === ":")
        type = 3, pos += 2;
      else
        type = 0, pos += 1;
    } else if (source[pos] === ":" && source[pos + 1] === "|") {
      if (source[pos + 2] === ":")
        type = 5, pos += 3;
      else
        type = 4, pos += 2;
    } else
      return null;
    const argMap = /* @__PURE__ */ new Map();
    argMap.set("type", type);
    const node = {
      kind: "call",
      typed: true,
      name: "bar",
      args: argMap,
      span: { start, end: pos },
      syntaxKind: "atom"
    };
    return { next: pos, node };
  }
  type;
  size;
  constructor(sourceSpan, args, ctx, parent = null) {
    super(sourceSpan, parent);
    const [type, size] = this.getArgValue(args, ctx);
    this.type = type;
    this.size = this.positiveLength(ctx, size, "length");
  }
  loweringEnter() {
    return [this.type >= 3 && this.type <= 5 ? new RepeatBarTemporalNode(this) : new BarTemporalNode(this)];
  }
  toString() {
    return `@bar(${this.type}, ${this.size}px)`;
  }
};
var BarTemporalNode = class extends TemporalNodeBase {
  ast;
  mergeKey = MERGE_KEY_ANCHOR;
  constructor(ast) {
    super();
    this.ast = ast;
  }
  onTimeState(state) {
    state.accidentals.clear(this.track);
  }
  /**
   * 给 bar 两侧的相邻元素增加 mu，避免被压缩到一起
   */
  prepareHorizontal(_host, line) {
    const root = this.rootHost;
    const run = line.trackRuns.get(root.track);
    const index = line.trackIndexOf(root);
    if (!run || index < 0)
      return;
    const host = run[index];
    const left = run[index - 1];
    if (left) {
      left.springConfig.mu_R *= 4;
      host.springConfig.mu_L *= 4;
    }
    const right = run[index + 1];
    if (right && right.node.mergeKey !== MERGE_KEY_ANCHOR) {
      host.springConfig.mu_R *= 4;
      right.springConfig.mu_L *= 4;
    }
  }
  prepareLayout(host) {
    host.springConfig.alpha_L = host.springConfig.alpha_R = 128;
    const { type } = this.ast;
    const { box } = host;
    const lines = [];
    const repeatDots = [];
    const h = sizeOf(this);
    const thin = Math.max(1, h * 0.065);
    const thick = thin * 2.6;
    const gap = thin * 1.8;
    const dotRadius = thin * 0.8;
    const dotGap = gap + dotRadius;
    const hasLeftDots = type === 4 || type === 5;
    const hasRightDots = type === 3 || type === 5;
    let x = hasLeftDots ? dotRadius * 2 + dotGap : 0;
    if (type === 1) {
      lines.push({ x, w: thin });
      x += thin + gap;
      lines.push({ x, w: thin });
      x += thin;
    } else if (type === 2 || type === 4 || type === 5) {
      lines.push({ x, w: thin });
      x += thin + gap;
      lines.push({ x, w: thick });
      x += thick;
    } else if (type === 3) {
      lines.push({ x, w: thick });
      x += thick + gap;
      lines.push({ x, w: thin });
      x += thin;
    } else {
      lines.push({ x, w: thin });
      x += thin;
    }
    if (hasLeftDots) {
      const dotX = dotRadius;
      repeatDots.push({ x: dotX, y: h * 0.38 });
      repeatDots.push({ x: dotX, y: h * 0.62 });
    }
    if (hasRightDots) {
      const dotX = x + dotGap;
      repeatDots.push({ x: dotX, y: h * 0.38 });
      repeatDots.push({ x: dotX, y: h * 0.62 });
      x = dotX + dotRadius;
    }
    box.w = x;
    box.h = h;
    const anchorLine = type >= 3 && type <= 5 ? lines[0] : void 0;
    box.anchor = anchorLine ? anchorLine.x + anchorLine.w / 2 : x / 2;
    box.visualAxis = h / 2;
    for (const line of lines)
      line.x -= box.anchor;
    host.data = { lines, repeatDots: repeatDots.map((dot) => ({ x: dot.x - box.anchor, y: dot.y, r: dotRadius })) };
  }
  paint({ box, data }, painter) {
    for (const line of data.lines) {
      painter.drawRect(box.x + box.anchor + line.x, box.y, line.w, box.h, { fill: "#000" });
    }
    for (const dot of data.repeatDots) {
      painter.drawCircle(box.x + box.anchor + dot.x, box.y + dot.y, dot.r, { fill: "#000" });
    }
  }
};
var REPEAT_START = "repeat.start";
var REPEAT_END = "repeat.end";
function repeatPass(cursor, column) {
  const start = cursor.seek(REPEAT_START, column + 1, -1) ?? 0;
  const next = cursor.seek(REPEAT_START, start, 1) ?? Infinity;
  let pass = 1, ends = 0;
  for (let end = cursor.seek(REPEAT_END, start, 1); end !== void 0 && end <= next; end = cursor.seek(REPEAT_END, end, 1)) {
    ends++;
    if (cursor.visits(end) > 0)
      pass++;
  }
  return ends ? pass : cursor.visits(start);
}
var RepeatBarTemporalNode = class extends BarTemporalNode {
  /** 只在 type 3–5 时创建，所以三种分别是：3 段首、4 段尾、5 两者都是 */
  playbackMarks() {
    const { type } = this.ast;
    return type === 3 ? [REPEAT_START] : type === 4 ? [REPEAT_END] : [REPEAT_START, REPEAT_END];
  }
  /** 每条反复线只回跳一次，所以连写几条就是几遍 */
  playbackFlow(columnOf2) {
    if (this.ast.type === 3)
      return;
    const at = columnOf2(this);
    if (at === void 0)
      return;
    return {
      range: [at, at],
      run: (cursor) => cursor.visits(at) > 1 ? void 0 : { kind: "jump", column: cursor.seek(REPEAT_START, at, -1) ?? 0 }
    };
  }
};

// node_modules/jpfun/dist/lowering/search.js
function endpointLabels(args, candidates, minCount = 2) {
  const labels = [];
  for (const [key, value] of args) {
    if (typeof key === "number")
      labels.push(value);
  }
  for (let i = candidates.length - 1; labels.length < minCount && i >= 0; i--) {
    const node = candidates[i];
    if (node && !labels.includes(node))
      labels.unshift(node);
  }
  return labels;
}
function resolveVisualEndpoints(ctx, relation) {
  const from = ctx.getTemporalNodes(relation.from)[0]?.rootHost;
  const to = ctx.getTemporalNodes(relation.to).at(-1)?.rootHost;
  if (from?.visual && to?.visual)
    return [from, to];
  ctx.diagnostics.push(Diagnostic.warning.UnresolvedEndpoint(relation.callName, relation.sourceSpan));
}
function boundaryIndex(points, before) {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = low + high >>> 1;
    if (before(points[middle]))
      low = middle + 1;
    else
      high = middle;
  }
  return low;
}
function hostColumnIndex(columns, host) {
  const first = boundaryIndex(columns, (column) => column.t.compare(host.t) < 0);
  for (let i = first; i < columns.length && columns[i].t.equals(host.t); i++) {
    if (columns[i].includes(host))
      return i;
  }
}

// node_modules/jpfun/dist/layout/path.js
var MinMax = class {
  min = Infinity;
  max = -Infinity;
  add(value) {
    if (value < this.min)
      this.min = value;
    if (value > this.max)
      this.max = value;
  }
};
function cubicAt(t, p0, p1, p2, p3, extent) {
  if (!(t > 1e-9 && t < 1 - 1e-9))
    return;
  const u = 1 - t;
  extent.add(u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3);
}
function cubicExtrema(p0, p1, p2, p3, extent) {
  extent.add(p0);
  extent.add(p3);
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;
  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) > 1e-12)
      cubicAt(-c / b, p0, p1, p2, p3, extent);
    return;
  }
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0)
    return;
  const root = Math.sqrt(discriminant);
  cubicAt((-b + root) / (2 * a), p0, p1, p2, p3, extent);
  cubicAt((-b - root) / (2 * a), p0, p1, p2, p3, extent);
}
function quadraticExtrema(p0, p1, p2, extent) {
  extent.add(p0);
  extent.add(p2);
  const denominator = p0 - 2 * p1 + p2;
  if (Math.abs(denominator) < 1e-12)
    return;
  const t = (p0 - p1) / denominator;
  if (!(t > 0 && t < 1))
    return;
  const u = 1 - t;
  extent.add(u * u * p0 + 2 * u * t * p1 + t * t * p2);
}
function pathBounds(commands) {
  const x = new MinMax();
  const y = new MinMax();
  let cursorX = 0;
  let cursorY = 0;
  let startX = 0;
  let startY = 0;
  for (const command of commands) {
    if (command.op === "Z") {
      cursorX = startX;
      cursorY = startY;
      continue;
    }
    if (command.op === "C") {
      cubicExtrema(cursorX, command.cx1, command.cx2, command.x, x);
      cubicExtrema(cursorY, command.cy1, command.cy2, command.y, y);
    } else if (command.op === "Q") {
      quadraticExtrema(cursorX, command.cx, command.x, x);
      quadraticExtrema(cursorY, command.cy, command.y, y);
    } else {
      x.add(command.x);
      y.add(command.y);
      if (command.op === "M") {
        startX = command.x;
        startY = command.y;
      }
    }
    cursorX = command.x;
    cursorY = command.y;
  }
  return Number.isFinite(x.min) ? { x: x.min, y: y.min, w: x.max - x.min, h: y.max - y.min } : { x: 0, y: 0, w: 0, h: 0 };
}

// node_modules/jpfun/dist/functions/symbol/shape.js
function symbolBounds(shapes) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const merge = (x, y, w, h) => {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + w);
    bottom = Math.max(bottom, y + h);
  };
  for (const shape of shapes) {
    const dx = shape.dx ?? 0;
    if (shape.line) {
      const { x1, y1, x2, y2 } = shape.line;
      const halfStroke = (shape.style.strokeWidth ?? 1) / 2;
      merge(Math.min(x1, x2) + dx - halfStroke, Math.min(y1, y2) - halfStroke, Math.abs(x2 - x1) + halfStroke * 2, Math.abs(y2 - y1) + halfStroke * 2);
    }
    if (shape.circle) {
      const { cx, cy, r } = shape.circle;
      const stroke = shape.style.stroke && shape.style.stroke !== "none" ? (shape.style.strokeWidth ?? 1) / 2 : 0;
      const outer = r + stroke;
      merge(cx + dx - outer, cy - outer, 2 * outer, 2 * outer);
    }
    if (shape.path?.length) {
      const rect = pathBounds(shape.path);
      merge(rect.x + dx, rect.y, rect.w, rect.h);
    }
  }
  return Number.isFinite(left) ? { x: left, y: top, w: Math.max(1e-9, right - left), h: Math.max(1e-9, bottom - top) } : { x: 0, y: 0, w: 1e-9, h: 1e-9 };
}
function paintSymbol(painter, shapes, bounds, box, scale) {
  const originX = box.x - bounds.x * scale;
  const originY = box.y - bounds.y * scale;
  for (const shape of shapes) {
    const style = shape.style;
    const strokeWidth = style.strokeWidth ?? (shape.line || shape.circle ? 1 : void 0);
    const scaled = strokeWidth === void 0 ? style : { ...style, strokeWidth: strokeWidth * scale };
    const x = originX + (shape.dx ?? 0) * scale;
    if (shape.line) {
      const { x1, y1, x2, y2 } = shape.line;
      painter.drawLine(x + x1 * scale, originY + y1 * scale, x + x2 * scale, originY + y2 * scale, scaled);
    }
    if (shape.path) {
      painter.drawPath(shape.path, scaled, { x, y: originY, scaleX: scale, scaleY: scale });
    }
    if (shape.circle) {
      painter.drawCircle(x + shape.circle.cx * scale, originY + shape.circle.cy * scale, shape.circle.r * scale, scaled);
    }
  }
}

// node_modules/jpfun/dist/functions/meter/shape.js
var sanbanShapes = deepFreeze([
  {
    path: [
      { op: "M", x: 1, y: 34 },
      { op: "C", cx1: 23, cy1: 36, cx2: 57, cy2: 28, x: 82, y: 23 },
      { op: "C", cx1: 91, cy1: 21, cx2: 98, cy2: 24, x: 102, y: 29 },
      { op: "Q", cx: 106, cy: 34, x: 98, y: 34 },
      { op: "C", cx1: 68, cy1: 30, cx2: 37, cy2: 39, x: 13, y: 43 },
      { op: "Q", cx: 7, cy: 44, x: 1, y: 39 },
      { op: "Q", cx: -3, cy: 35, x: 1, y: 34 },
      { op: "Z" }
    ],
    style: { fill: "#000" }
  },
  {
    path: [
      { op: "M", x: 29, y: 5 },
      { op: "Q", cx: 27, cy: 3, x: 31, y: 4 },
      { op: "Q", cx: 44, cy: 7, x: 42, y: 12 },
      { op: "C", cx1: 39, cy1: 26, cx2: 43, cy2: 43, x: 42, y: 60 },
      { op: "Q", cx: 41, cy: 69, x: 38, y: 62 },
      { op: "C", cx1: 34, cy1: 47, cx2: 35, cy2: 20, x: 29, y: 5 },
      { op: "Z" }
    ],
    style: { fill: "#000" }
  },
  {
    path: [
      { op: "M", x: 59, y: 1 },
      { op: "Q", cx: 56, cy: -2, x: 61, y: 0 },
      { op: "Q", cx: 76, cy: 4, x: 74, y: 9 },
      { op: "C", cx1: 71, cy1: 17, cx2: 74, cy2: 32, x: 69, y: 48 },
      { op: "C", cx1: 64, cy1: 66, cx2: 55, cy2: 77, x: 40, y: 84 },
      { op: "Q", cx: 37, cy: 85, x: 40, y: 82 },
      { op: "C", cx1: 57, cy1: 66, cx2: 63, cy2: 47, x: 64, y: 29 },
      { op: "C", cx1: 65, cy1: 17, cx2: 63, cy2: 7, x: 59, y: 1 },
      { op: "Z" }
    ],
    style: { fill: "#000" }
  }
]);
var sanbanBounds = symbolBounds(sanbanShapes);

// node_modules/jpfun/dist/functions/meter/index.js
var METER_CHANGE = /* @__PURE__ */ Symbol("meter.change");
function meterChangeAt(node) {
  return node[METER_CHANGE]?.meter;
}
var MeterNode = class _MeterNode extends ASTFunctionNode {
  static def = {
    name: ["meter"],
    description: "\u8BBE\u7F6E\u62CD\u53F7",
    details: `~~~jpfun
@meter(6, 8)
~~~
\u8BBE\u7F6E \`6/8\` \u62CD\u53F7\uFF1A\u6BCF\u5C0F\u8282\u542B\u516D\u4E2A\u516B\u5206\u97F3\u7B26\u7684\u65F6\u503C\u3002
\u5206\u5B50\u6216\u5206\u6BCD\u4E3A 0 \u65F6\u8868\u793A\u6563\u677F\u3002`,
    args: [
      {
        name: "num",
        description: "\u62CD\u53F7\u5206\u5B50\uFF0C\u6BCF\u5C0F\u8282\u5305\u542B\u7684\u5355\u4F4D\u62CD\u6570",
        type: "number",
        default: null
      },
      {
        name: "den",
        description: "\u62CD\u53F7\u5206\u6BCD\uFF0C\u4EE5\u51E0\u5206\u97F3\u7B26\u4E3A\u5355\u4F4D\u62CD",
        type: "number",
        default: null
      },
      {
        name: "size",
        description: "\u62CD\u53F7\u5B57\u53F7",
        type: "length",
        default: { px: 0, em: 0.7 }
      }
    ]
  };
  numerator;
  denominator;
  measureDuration;
  size;
  strict;
  font;
  weight;
  constructor(span, args, ctx, parent = null) {
    super(span, parent);
    let [num, den, size] = this.getArgValue(args, ctx);
    this.font = ctx.variables.numberfont;
    this.weight = ctx.variables.numberweight;
    if (!Number.isSafeInteger(num) || !Number.isSafeInteger(num * 4) || num < 0 || !Number.isSafeInteger(den) || den < 0) {
      const message = `@meter \u7684\u5206\u5B50\u548C\u5206\u6BCD\u5FC5\u987B\u662F\u975E\u8D1F\u6574\u6570`;
      if (ctx.variables.strict)
        throw new ErrorDiagnostic("E_METER_INVALID", message, span);
      ctx.diagnostics.push(new WarningDiagnostic("W_METER_INVALID", `${message}\uFF0C\u5DF2\u56DE\u843D\u4E3A 4/4`, span));
      num = den = 4;
    }
    this.numerator = num;
    this.denominator = den;
    if (num !== 0 && den !== 0)
      this.measureDuration = new Fraction(num * 4, den);
    this.size = this.positiveLength(ctx, size);
    this.strict = ctx.variables.strict;
  }
  loweringEnter(ctx) {
    ctx.deferFinalize(_MeterNode.loweringFinalize);
    return [new MeterTemporal(this)];
  }
  /**
   * 校验小节拍数
   * 第一小节特殊规则：只允许不满拍，但不能超拍
   */
  static loweringFinalize(result) {
    const measureStart = new Fraction();
    const measureLength = new Fraction();
    let active = null;
    let validationStarted = false;
    let sourceStart = 0;
    const closeMeasure = (end, sourceEnd) => {
      if (!active?.measureDuration || end.equals(measureStart))
        return;
      measureLength.copyFrom(end).sub(measureStart);
      if (!measureLength.equals(active.measureDuration) && (validationStarted || measureLength.compare(active.measureDuration) > 0)) {
        const message = "\u5C0F\u8282\u65F6\u957F\u4E3A {duration} QN\uFF0C\u4E0D\u6EE1\u8DB3 {num}/{den} \u62CD\u53F7";
        const span = { start: sourceStart, end: sourceEnd };
        const params = { duration: measureLength, num: active.numerator, den: active.denominator };
        if (active.strict)
          throw new ErrorDiagnostic("E_METER_MISMATCH", message, span, params);
        result.diagnostics.push(new WarningDiagnostic("W_METER_MISMATCH", message, span, params));
      }
      measureStart.copyFrom(end);
    };
    for (const column of result.columns) {
      const time = column.t;
      for (let i = 0; i < column.length; i++) {
        const change = column[i][METER_CHANGE];
        if (!change)
          continue;
        closeMeasure(time, change.start);
        active = change.meter;
        measureStart.copyFrom(time);
        sourceStart = change.end;
      }
      if (column.mergeKey === MERGE_KEY_ANCHOR) {
        const end = column[0].ast.sourceSpan.end;
        closeMeasure(time, end);
        sourceStart = end;
        validationStarted = true;
      }
    }
    if (active) {
      const span = result.columns.at(-1)?.at(-1)?.ast.sourceSpan ?? active.sourceSpan;
      closeMeasure(result.duration, span.end);
    }
  }
  toString() {
    return `@meter(${this.numerator}, ${this.denominator})`;
  }
};
var MeterTemporal = class extends TemporalNodeBase {
  ast;
  mergeKey = MERGE_KEY_METER;
  constructor(ast) {
    super();
    this.ast = ast;
  }
  onTimeState(state) {
    state.meter = this.ast.measureDuration;
    const { start, end } = this.ast.sourceSpan;
    const change = this.rootHost[METER_CHANGE] ??= { start, end, meter: this.ast };
    change.end = end;
    change.meter = this.ast;
  }
  onPlaybackState(state) {
    const { measureDuration, numerator, denominator } = this.ast;
    state.timeSignature = measureDuration && { numerator, denominator };
  }
  prepareLayout(host, context) {
    const { box } = host;
    const size = sizeOf(this);
    if (!this.ast.measureDuration) {
      box.w = size * sanbanBounds.w / sanbanBounds.h;
      box.h = size;
      box.anchor = box.w / 2;
      box.visualAxis = box.h / 2;
      return;
    }
    const style = Object.freeze({
      fontSize: size,
      fontFamily: this.ast.font,
      fontWeight: this.ast.weight,
      textAlign: "center",
      fill: "#000"
    });
    const num = context.textMeasurer.measureText(String(this.ast.numerator), style);
    const den = context.textMeasurer.measureText(String(this.ast.denominator), style);
    const gap = size * 0.08;
    const padding = size * 0.08;
    const lineHeight = Math.max(1, size * 0.06);
    const lineY = num.h + gap;
    host.data = {
      style,
      numeratorBaseline: num.baseline,
      denominatorBaseline: lineY + lineHeight + gap + den.baseline,
      lineY,
      lineHeight
    };
    box.w = Math.max(num.w, den.w) + padding * 2;
    box.h = lineY + lineHeight + gap + den.h;
    box.anchor = box.w / 2;
    box.visualAxis = lineY + lineHeight / 2;
  }
  paint({ box, data }, painter) {
    if (!this.ast.measureDuration) {
      paintSymbol(painter, sanbanShapes, sanbanBounds, box, sizeOf(this) / sanbanBounds.h);
      return;
    }
    const center = box.x + box.anchor;
    painter.drawText(String(this.ast.numerator), center, box.y + data.numeratorBaseline, data.style);
    painter.drawRect(box.x, box.y + data.lineY, box.w, data.lineHeight, { fill: "#000" });
    painter.drawText(String(this.ast.denominator), center, box.y + data.denominatorBaseline, data.style);
  }
};

// node_modules/jpfun/dist/functions/beam/auto.js
function collectDivScopes(result) {
  const scopes = /* @__PURE__ */ new Map();
  for (const column of result.columns) {
    for (let i = 0; i < column.length; i++) {
      const node = column[i];
      if (!node.visual)
        continue;
      const owner = getDivOwner(node);
      if (!owner)
        continue;
      const nodes = scopes.get(owner);
      if (nodes)
        nodes.push(node);
      else
        scopes.set(owner, [node]);
    }
  }
  return scopes;
}
function createAutoBeam(nodes, span) {
  if (span)
    return new BeamLayoutAttachment(nodes, false, span);
  let start = Infinity;
  let end = -Infinity;
  for (const node of nodes) {
    const owner = getDivOwner(node);
    start = Math.min(start, node.ast.sourceSpan.start, owner.sourceSpan.start);
    end = Math.max(end, node.ast.sourceSpan.end, owner.sourceSpan.end);
  }
  return new BeamLayoutAttachment(nodes, false, { start, end });
}
function* scopeBeams(nodes, local) {
  if (nodes.length < 2)
    return;
  const active = /* @__PURE__ */ new Map();
  const ordered = local ? [] : void 0;
  for (const node of nodes) {
    const segment = active.get(node.track);
    if (hasExplicitBeam(node) || local?.breakAt(node)) {
      active.delete(node.track);
      if (!local && segment && segment.length >= 2)
        yield createAutoBeam(segment);
    } else if (segment) {
      segment.push(node);
    } else {
      const start = [node];
      active.set(node.track, start);
      ordered?.push(start);
    }
  }
  for (const segment of ordered ?? active.values()) {
    if (segment.length >= 2)
      yield createAutoBeam(segment, local?.span);
  }
}
function registerAdjacentBeams(result, scopes) {
  const groups = /* @__PURE__ */ new Map();
  const phaseStart = new Fraction();
  const beatTime = new Fraction();
  const beatDuration2 = new Fraction(1);
  let candidateDuration = 1;
  const flush = (track) => {
    const group = groups.get(track);
    if (!group)
      return;
    groups.delete(track);
    if (group.nodes.length >= 2)
      result.attachments.push(createAutoBeam(group.nodes));
  };
  const flushAll = () => {
    for (const track of groups.keys())
      flush(track);
  };
  for (const column of result.columns) {
    const isAnchor = column.mergeKey === MERGE_KEY_ANCHOR;
    let meter;
    let breaks = false;
    for (let i = 0; i < column.length; i++) {
      meter = meterChangeAt(column[i]) ?? meter;
      breaks ||= !!column[i].addon?.breakBefore;
    }
    if (breaks || meter || isAnchor) {
      flushAll();
      phaseStart.copyFrom(column.t);
    }
    if (meter) {
      const { numerator, denominator } = meter;
      if (numerator > 0 && denominator > 4) {
        beatDuration2.set(denominator >= 8 && numerator % 3 === 0 ? 12 : 4, denominator);
      } else {
        beatDuration2.set(1);
      }
      candidateDuration = beatDuration2.compare(1) < 0 ? beatDuration2 : 1;
    }
    if (isAnchor)
      continue;
    for (let i = 0; i < column.length; i++) {
      const node = column[i];
      const owner = node.visual ? getDivOwner(node) : void 0;
      const isCandidate = node.visual && owner !== void 0 && owner.autoBeamEnabled && scopes.get(owner)?.length === 1 && node.T.compare(candidateDuration) < 0 && !hasExplicitBeam(node);
      if (!isCandidate) {
        if (node.visual || !node.T.isZero())
          flush(node.track);
        continue;
      }
      beatTime.copyFrom(node.t).sub(phaseStart);
      const beat = Math.floor(beatTime.numerator * beatDuration2.denominator / (beatTime.denominator * beatDuration2.numerator));
      const current = groups.get(node.track);
      if (!current || beat !== current.beat || !node.t.equals(current.endTime)) {
        flush(node.track);
        groups.set(node.track, {
          nodes: [node],
          beat,
          endTime: node.t.clone().add(node.T)
        });
        continue;
      }
      current.nodes.push(node);
      current.endTime.copyFrom(node.t).add(node.T);
    }
  }
  flushAll();
}
function registerAutomaticBeams(result) {
  const scopes = collectDivScopes(result);
  if (scopes.size === 0)
    return;
  for (const nodes of scopes.values()) {
    if (nodes.length < 2)
      continue;
    for (const beam of scopeBeams(nodes))
      result.attachments.push(beam);
  }
  registerAdjacentBeams(result, scopes);
}

// node_modules/jpfun/dist/functions/div/index.js
var DIV_FUNC_NAME = "div";
var DIV_ADDON_KEY = functionAddonKey(DIV_FUNC_NAME);
var DIV_OWNER_KEY = /* @__PURE__ */ Symbol("div.owner");
function applyDiv(node, owner) {
  const count = owner?.n ?? 1;
  const addon = { ...node.addon };
  addon[DIV_ADDON_KEY] = (Number(addon[DIV_ADDON_KEY]) || 0) + count;
  if (owner)
    addon[DIV_OWNER_KEY] = owner;
  node.addon = addon;
  node.T.divPow2(count);
}
function getDivOwner(node) {
  return node.addon?.[DIV_OWNER_KEY];
}
function divLinePortName(level, edge) {
  return `div.${level}.${edge}`;
}
function claimDivLine(host, level) {
  const state = host.ports[divLinePortName(level, "left")]?.state;
  if (state)
    state.claimed = true;
}
function divLineWidth(size) {
  return Math.max(1, size * 0.055);
}
function* divLineRuns(hosts) {
  for (let level = 0; ; level++) {
    let hasPorts = false;
    let from = -1;
    for (let i = 0; i <= hosts.length; i++) {
      const ports = hosts[i]?.ports;
      const left = ports?.[divLinePortName(level, "left")];
      const right = ports?.[divLinePortName(level, "right")];
      if (left || right)
        hasPorts = true;
      if (left && right) {
        if (from < 0)
          from = i;
        continue;
      }
      if (from >= 0 && i - from >= 2)
        yield { level, from, to: i - 1 };
      from = -1;
    }
    if (!hasPorts)
      return;
  }
}
var DivNode = class _DivNode extends ASTFunctionNode {
  static def = {
    name: [DIV_FUNC_NAME, "/"],
    description: "\u51CF\u65F6\u7EBF",
    details: `~~~jpfun
@div({1 2 -}, n=2, autobeam=true)
~~~
**\u7B80\u5199**\uFF1A\u5728\u76EE\u6807\u540E\u52A0 \`/\`\uFF0C\u53EF\u91CD\u590D\u6216\u4F5C\u7528\u4E8E\u5185\u5BB9\u5757\u3002\`@div(1, 2)\` \u7B49\u4EF7\u4E8E \`1//\`\uFF0C\`@div({1 2/ -}, 2)\` \u7B49\u4EF7\u4E8E \`{1 2/ -}//\`\u3002\u9ED8\u8BA4\u53C2\u6570\u4F7F\u7528 \`div.n\`\u3001\`div.autobeam\` \u8BBE\u7F6E\u3002`,
    args: [
      {
        type: "content",
        description: "\u8981\u51CF\u65F6\u7684\u5185\u5BB9\uFF0C\u53EF\u5305\u542B\u591A\u4E2A\u97F3\u7B26\u6216\u589E\u65F6\u7EBF",
        default: null
      },
      {
        name: "n",
        description: "\u51CF\u65F6\u5C42\u6570\uFF0C\u6BCF\u7EA7\u5C06\u65F6\u503C\u51CF\u534A\uFF0C\u53D6\u975E\u8D1F\u6574\u6570",
        type: "number",
        default: 1
      },
      {
        name: "autobeam",
        description: "\u662F\u5426\u53C2\u4E0E\u4E0D\u540C div \u4E4B\u95F4\u7684\u81EA\u52A8\u8FDE\u7EBF\uFF0C\u540C\u4E00 div \u5185\u90E8\u7684\u8FDE\u7EBF\u4E0D\u53D7\u5F71\u54CD",
        type: "boolean",
        default: true
      }
    ]
  };
  static deSugarAtom(source, start, end) {
    let divCnt = 0;
    let pos = start;
    while (pos < end && source[pos] === "/") {
      divCnt++;
      pos++;
    }
    if (divCnt === 0)
      return null;
    const node = {
      kind: "sugar",
      data: divCnt,
      span: { start, end: pos },
      relation: _DivNode.deSugarRelation
    };
    return { next: pos, node };
  }
  static deSugarRelation(ctx, nodes, at) {
    const n = nodes[at++];
    const prevIndex = ctx.findLastOperandIndex();
    if (prevIndex < 0)
      return at;
    const prev = ctx.nodes[prevIndex];
    if (prev instanceof _DivNode) {
      prev.n += n.data;
      prev.sourceSpan.end = Math.max(prev.sourceSpan.end, n.span.end);
      return at;
    }
    const argMap = /* @__PURE__ */ new Map();
    argMap.set(0, prev);
    argMap.set("n", n.data);
    const spanPrev = prev.sourceSpan;
    ctx.nodes[prevIndex] = new _DivNode({
      start: Math.min(spanPrev.start, n.span.start),
      end: Math.max(spanPrev.end, n.span.end)
    }, argMap, ctx, null);
    return at;
  }
  /**
   * 减时线是目标对象下方的通用装饰
   * 多对象自动连线属于 beam 的关系排版，不在这里猜测相邻元素
   */
  static layoutDecorationHandler = (host, value) => {
    const count = Math.max(0, Math.floor(Number(value) || 0));
    if (count === 0)
      return null;
    const size = sizeOf(host.node);
    const lineGap = size * 0.14;
    const strokeWidth = divLineWidth(size);
    const lineBlockHeight = (count - 1) * lineGap + strokeWidth;
    let lineLeft = 0;
    let lineRight = 0;
    let firstLine = 0;
    return {
      below: {
        order: 0,
        // 画线沿用正文盒基准，间距换算到装饰排列起点。
        gap: host.box.h - (host.ports["decoration.below"]?.y ?? host.box.h) - size * 0.08,
        height: lineBlockHeight,
        place(y) {
          lineLeft = host.ports["body.left"]?.x ?? 0;
          lineRight = host.ports["body.right"]?.x ?? host.box.w;
          firstLine = y + strokeWidth / 2;
          for (let i = 0; i < count; i++) {
            const lineY = firstLine + i * lineGap;
            host.ports[divLinePortName(i, "left")] = {
              x: lineLeft,
              y: lineY,
              state: { claimed: false }
            };
            host.ports[divLinePortName(i, "right")] = {
              x: lineRight,
              y: lineY
            };
          }
        }
      },
      paint(painter) {
        const x = host.box.x + lineLeft;
        const w = lineRight - lineLeft;
        const top = host.box.y + firstLine - strokeWidth / 2;
        for (let i = 0; i < count; i++) {
          if (host.ports[divLinePortName(i, "left")].state.claimed)
            continue;
          painter.drawRect(x, top + i * lineGap, w, strokeWidth, { fill: "#000" });
        }
      }
    };
  };
  loweringEnter(ctx) {
    if (this.n === 0)
      return [];
    ctx.deferFinalize(registerAutomaticBeams, -5);
    const group = {
      hasTarget: false,
      onTemporal: (node) => {
        if (node.visual)
          group.hasTarget = true;
        applyDiv(node, this);
      }
    };
    ctx.beginLoweringGroup(this, group);
    return [];
  }
  loweringExit(ctx) {
    if (this.n > 0 && !ctx.endLoweringGroup(this).hasTarget) {
      ctx.diagnostics.push(new WarningDiagnostic("W_DIV_NO_TARGET", "@div \u4E2D\u6CA1\u6709\u53EF\u51CF\u65F6\u7684\u53EF\u89C1\u5BF9\u8C61", this.sourceSpan));
    }
    return [];
  }
  content;
  n;
  /** parse 时冻结；只控制不同 div 之间的自动连接，不影响当前 div 内部连接 */
  autoBeamEnabled;
  get children() {
    return [this.content];
  }
  constructor(sourceSpan, args, ctx, parent = null) {
    super(sourceSpan, parent);
    [this.content, this.n, this.autoBeamEnabled] = this.getArgValue(args, ctx);
    this.content.parent = this;
    const n = Math.max(0, Math.trunc(this.n));
    if (n !== this.n) {
      ctx.diagnostics.push(new WarningDiagnostic("W_DIV_INVALID_N", "@div \u7684\u6570\u91CF\u53C2\u6570 n \u5FC5\u987B\u4E3A\u975E\u8D1F\u6574\u6570\uFF0C\u5DF2\u88AB\u4FEE\u6B63\u4E3A {n}", this.sourceSpan, { n }));
      this.n = n;
    }
  }
  toString(source) {
    return `@div(${this.content.toString(source)}, ${this.n})`;
  }
};

// node_modules/jpfun/dist/functions/beam/layout.js
var EXPLICIT_BEAM = /* @__PURE__ */ Symbol("beam.explicit");
function hasExplicitBeam(node) {
  return EXPLICIT_BEAM in node;
}
var BeamLayoutAttachment = class {
  endPoints;
  explicit;
  sourceSpan;
  kind = "beam";
  layer = "foreground";
  constructor(endPoints, explicit, sourceSpan) {
    this.endPoints = endPoints;
    this.explicit = explicit;
    this.sourceSpan = sourceSpan;
    if (explicit) {
      for (const endpoint of endPoints)
        endpoint[EXPLICIT_BEAM] = true;
    }
  }
  /** 显式连梁只连同轨、同行的相邻主体（可跨小节线），div 生成的连梁不能跨行；直接相邻的元素使用更短的自然弹簧间距 */
  prepareHorizontal(lines, { lineOf }) {
    let left;
    for (const node of this.endPoints) {
      if (!node.visual)
        continue;
      if (left) {
        const line = lines[lineOf(left)];
        const index = line.trackIndexOf(left);
        const run = line.trackRuns.get(left.track);
        if (this.explicit) {
          let next = index + 1;
          while (run?.[next]?.node.mergeKey === MERGE_KEY_ANCHOR && run[next].node.T.isZero())
            next++;
          if (index < 0 || left.mergeKey === MERGE_KEY_ANCHOR && left.T.isZero() || run?.[next]?.node !== node)
            throw new ErrorDiagnostic("E_NON_ADJACENT_BEAM", "@beam \u7684\u7AEF\u70B9\u5FC5\u987B\u6309\u65F6\u95F4\u987A\u5E8F\u8FDE\u63A5\u540C\u4E00\u8F68\u9053\u3001\u540C\u4E00\u8C31\u9762\u884C\u4E2D\u7684\u76F8\u90BB\u53EF\u89C1\u5143\u7D20\uFF08\u53EF\u8DE8\u5C0F\u8282\u7EBF\uFF09", this.sourceSpan);
        } else if (lineOf(node) !== line.index)
          throw new ErrorDiagnostic("E_DIV_CROSS_LINE", "@div \u5185\u8FDE\u6210\u4E00\u7EC4\u7684\u51CF\u65F6\u7EBF\u4E0D\u80FD\u8DE8\u8D8A\u8C31\u9762\u884C", this.sourceSpan);
        if (index >= 0 && run?.[index + 1]?.node === node) {
          run[index].springConfig.alpha_R *= 0.8;
          run[index + 1].springConfig.alpha_L *= 0.8;
        }
      }
      left = node;
    }
  }
  createGeometry({ hostOf }) {
    const available = this.endPoints.filter((node) => node.visual).map(hostOf);
    const regions = [];
    if (available.length >= 2)
      this.collectRegions(available, regions);
    return {
      regions,
      paint(painter) {
        for (const region of regions) {
          painter.drawRect(region.x, region.y, region.w, region.h, { fill: "#000" });
        }
      }
    };
  }
  collectRegions(available, regions) {
    const fontSize = available.reduce((size, host) => Math.max(size, sizeOf(host.node)), 0);
    const strokeWidth = divLineWidth(fontSize);
    const connect = (from, to, level) => {
      const port = level === void 0 ? void 0 : divLinePortName(level, "left");
      const leftX = (host) => host.box.x + (port ? host.ports[port].x : host.box.anchor);
      let first = available[from], last = first;
      let startX = leftX(first), lastX = startX;
      for (let i = from + 1; i <= to; i++) {
        const node = available[i];
        const x = leftX(node);
        if (x < startX) {
          startX = x;
          first = node;
        }
        if (x >= lastX) {
          lastX = x;
          last = node;
        }
      }
      const endX = last.box.x + (level === void 0 ? last.box.anchor : last.ports[divLinePortName(level, "right")].x);
      if (startX === endX)
        return;
      if (level !== void 0) {
        for (let i = from; i <= to; i++)
          claimDivLine(available[i], level);
      }
      const y = first.box.y + (port ? first.ports[port].y : first.box.h + fontSize * 0.12);
      regions.push({
        x: Math.min(startX, endX),
        y: y - strokeWidth / 2,
        w: Math.abs(endX - startX),
        h: strokeWidth
      });
    };
    for (const { level, from, to } of divLineRuns(available))
      connect(from, to, level);
    if (!regions.length && this.explicit)
      connect(0, available.length - 1);
  }
};

// node_modules/jpfun/dist/functions/beam/index.js
var BeamNode = class extends ASTFunctionNode {
  static def = {
    name: ["beam"],
    description: "\u51CF\u65F6\u7EBF\u8FDE\u63A5",
    details: `\u4E8B\u540E\u5C06\u591A\u4E2A\u51CF\u65F6\u7EBF**\u5F3A\u884C**\u76F8\u8FDE\uFF0C\u7528\u4E8E\u82B1\u62EC\u53F7\u8868\u8FBE\u4E0D\u4E86\u7684\u5206\u7EC4\uFF0C\u5982\u8DE8\u8D8A\u591A\u8FDE\u97F3\u8FB9\u754C\uFF1A
~~~jpfun
@tuplet({1 2}/ 3/@a, 2) 4/@b @beam(a, b)
~~~
**\u4F4D\u7F6E\u53C2\u6570**\uFF1A\u5DF2\u6807\u8BB0\u97F3\u7B26\u7684\u6807\u7B7E\uFF0C\u6309\u4F20\u5165\u987A\u5E8F\u8FDE\u63A5\u51CF\u65F6\u7EBF\uFF0C\u663E\u5F0F\u6307\u5B9A\u4E00\u7EC4\u3002\u5148\u7528 \`/\` \u6216 \`@div\` \u4E3A\u76EE\u6807\u6DFB\u52A0\u51CF\u65F6\u7EBF\uFF0C\u518D\u7528 \`@beam\` \u63A7\u5236\u8FDE\u63A5\u3002\u7AEF\u70B9\u987B\u540C\u8F68\u3001\u540C\u8C31\u9762\u884C\u4E14\u76F8\u90BB\uFF0C\u53EF\u8DE8\u5C0F\u8282\u7EBF\uFF1B\u8FDE\u7EBF\u76F4\u63A5\u7A7F\u8FC7\u5C0F\u8282\u7EBF\uFF0C\u4FDD\u7559\u539F\u6709\u95F4\u8DDD\u3002`,
    extraArgs: "label",
    args: []
  };
  endPoints;
  constructor(sourceSpan, args, ctx, parent = null) {
    super(sourceSpan, parent);
    this.endPoints = endpointLabels(args, ctx.labelableNodes);
    if (this.endPoints.length < 2) {
      throw new ErrorDiagnostic("E_NOT_ENOUGH_ARGS", "@{fn} \u81F3\u5C11\u9700\u8981\u4E24\u4E2A\u7AEF\u70B9", sourceSpan, { fn: "beam" });
    }
  }
  loweringEnter(ctx) {
    const endPoints = [];
    for (const ast of this.endPoints) {
      const host = ctx.getTemporalNodes(ast).at(-1)?.rootHost;
      if (host)
        endPoints.push(host);
    }
    if (endPoints.length < 2) {
      ctx.diagnostics.push(Diagnostic.warning.UnresolvedEndpoint("beam", this.sourceSpan));
      return [];
    }
    ctx.addAttachment(new BeamLayoutAttachment(endPoints, true, this.sourceSpan));
    return [];
  }
};

// node_modules/jpfun/dist/lowering/track.js
var Track = class _Track {
  parent;
  /**
   * 挂在本轨上的分组；无需宿主定位的先合并，其余按声明顺序向外放置
   * 一个 group 理解为时间线上的一次分叉，但分叉模式相同会直接复用
   */
  groups = [];
  /** 本轨所属的声部根轨：根轨与分组分支各成声部；不在父轨分组里的子轨（如倚音私有根轨）延续父轨声部 */
  voiceRoot;
  /**
   * 本轨所属的分部（如合唱的一个声部组、钢琴的一只手），以分部的首轨代表：根轨与分组分支各成分部，
   * samePart 分组的分支是宿主分部里的临时声部，不在父轨分组里的子轨延续父轨分部。
   * 与 voiceRoot 正交：一个分部可以有多个声部，例如五线谱把一个分部画进一套五线；简谱不读它
   */
  part;
  /** 排版尺寸的累计倍率，普通分支沿用父轨的倍率 */
  scale;
  /**
   * parent 是本轨从哪条基线分叉而来，根轨为 null；新声部据此继承力度这类持续状态
   * starts 是作为分组分支新开的单位：voice 是父轨分部里的新声部，part 连分部一起新开；缺省延续父轨的声部与分部
   * scale 是相对父轨的排版倍率
   */
  constructor(parent = null, starts, scale = 1) {
    this.parent = parent;
    this.voiceRoot = parent && !starts ? parent.voiceRoot : this;
    this.part = parent && starts !== "part" ? parent.part : this;
    this.scale = (parent?.scale ?? 1) * scale;
  }
  /** 本轨是否是 ancestor 自身，或沿 parent 链从它分出的后代轨（含未挂入 groups 的私有子轨） */
  within(ancestor) {
    for (let current = this; current; current = current.parent) {
      if (current === ancestor)
        return true;
    }
    return false;
  }
  /**
   * 申请一组分支音轨
   *
   * laneKey 相同的两次调用复用同一批 Track 对象，也就是共用同一条基线：
   * - stack 固定用 "stack"，让同一行里先后出现的多个 stack 落在同一条伴奏轨上，基线不抖；
   * - voices 用 `voices/成员数`，让成员数相同的块共线、成员数不同的块各自围绕宿主居中。
   *
   * 同一个 laneKey 首次注册的排列策略与分部归属生效，后续调用只负责按需扩充成员数量；没有成员的调用不算注册。
   */
  group(spec, count) {
    let group = this.groups.find((group2) => group2.laneKey === spec.laneKey);
    if (!group) {
      group = { laneKey: spec.laneKey, members: [], measure: spec.measure, outside: spec.outside };
      if (count > 0)
        this.groups.push(group);
    }
    const [first] = group.members;
    const starts = (first ? first.part === first : !spec.samePart) ? "part" : "voice";
    while (group.members.length < count)
      group.members.push(new _Track(this, starts));
    return group;
  }
};

// node_modules/jpfun/dist/layout/model.js
var DEFAULT_ALPHA = 8;
var DEFAULT_MU = 16;
var DEFAULT_CROSS_PUNISH = 32;
var MIN_ALPHA = 1e-6;
var SNUG = 2;
function breathOf(el, side) {
  return side === "L" ? el.duration_L * el.config.alpha_L : el.duration_R * el.config.alpha_R;
}
function reserveSide(el, side, hard, natural = hard) {
  if (side === "L") {
    const extent = Math.max(el.WL + el.margin_L, natural);
    el.WL = Math.max(el.WL, hard);
    el.margin_L = Math.max(0, extent - el.WL);
  } else {
    const extent = Math.max(el.WR + el.margin_R, natural);
    el.WR = Math.max(el.WR, hard);
    el.margin_R = Math.max(0, extent - el.WR);
  }
}
function envelope(column, lane, side) {
  let hard = -Infinity, base = -Infinity, breath = Infinity;
  for (const r of lane) {
    const el = column[r], b = breathOf(el, side);
    const w = side === "L" ? el.WL : el.WR;
    hard = Math.max(hard, w);
    base = Math.max(base, w + (side === "L" ? el.margin_L : el.margin_R) - b);
    breath = Math.min(breath, b);
  }
  return [hard, Math.max(hard, base + breath)];
}
function separation(a, b, rows, natural, lanes = []) {
  let d = 0;
  for (let r = 0; r < rows; r++)
    d = Math.max(d, a[r].WR + b[r].WL + (natural ? a[r].margin_R + b[r].margin_L : 0));
  const k = natural ? 1 : 0;
  for (const lane of lanes)
    d = Math.max(d, envelope(a, lane, "R")[k] + envelope(b, lane, "L")[k]);
  return d;
}
var MIN_DURATION = 0.01;
var REGULARIZATION_LAMBDA = 1e-8;
var ARMIJO_C1 = 1e-4;
var MAX_LINE_SEARCH_STEPS = 12;
var series = (a, b) => a * b / (a + b) || 0;
function completeSpringConfig(config) {
  const defaultAlpha = config.alpha_L ?? config.alpha_R ?? DEFAULT_ALPHA;
  config.alpha_L ??= defaultAlpha;
  config.alpha_R ??= defaultAlpha;
  const defaultMu = config.mu_L ?? config.mu_R ?? DEFAULT_MU;
  config.mu_L ??= defaultMu;
  config.mu_R ??= defaultMu;
  config.beta_L ??= 1 / Math.max(config.alpha_L, MIN_ALPHA);
  config.beta_R ??= 1 / Math.max(config.alpha_R, MIN_ALPHA);
}
function layoutElement(config, box, time) {
  completeSpringConfig(config);
  const duration = Math.pow(Math.max(time.T.toNumber(), MIN_DURATION), 0.5);
  return {
    config,
    box,
    time,
    duration_L: duration,
    duration_R: duration,
    WL: box.anchor,
    WR: box.w - box.anchor,
    margin_L: duration * config.alpha_L,
    margin_R: duration * config.alpha_R
  };
}
function slack(time, WL, WR, NL, NR) {
  const alpha_L = NL - WL, alpha_R = NR - WR;
  return {
    config: { alpha_L, alpha_R, mu_L: DEFAULT_MU, mu_R: DEFAULT_MU, beta_L: 1 / Math.max(alpha_L, MIN_ALPHA), beta_R: 1 / Math.max(alpha_R, MIN_ALPHA) },
    box: { x: 0, w: WL + WR, anchor: WL },
    time,
    duration_L: 1,
    duration_R: 1,
    WL,
    WR,
    margin_L: alpha_L,
    margin_R: alpha_R
  };
}
function fillPlaceholders(columns) {
  const idOrderMap = /* @__PURE__ */ new Map();
  let rows = 0;
  for (const col of columns) {
    for (const el of col) {
      if (idOrderMap.has(el.time.track))
        continue;
      idOrderMap.set(el.time.track, rows++);
    }
  }
  const mat = [];
  for (const col of columns) {
    if (col.length === 0)
      continue;
    const sortedCol = new Array(Math.max(rows, col.length));
    mat.push(sortedCol);
    let maxLeft = 0;
    let maxRight = 0;
    let same = rows;
    for (const el of col) {
      if (el.WL > maxLeft)
        maxLeft = el.WL;
      if (el.WR > maxRight)
        maxRight = el.WR;
      const rIdx = idOrderMap.get(el.time.track);
      if (sortedCol[rIdx]) {
        const elExist = sortedCol[rIdx];
        if (el.time.T.compare(elExist.time.T) > 0) {
          sortedCol[rIdx] = el;
          sortedCol[same++] = elExist;
        } else {
          sortedCol[same++] = el;
        }
      } else
        sortedCol[rIdx] = el;
    }
    if (same === col.length)
      continue;
    const colTime = col[0].time.t;
    for (const rowId of idOrderMap) {
      const rIdx = rowId[1];
      if (!sortedCol[rIdx]) {
        sortedCol[rIdx] = layoutElement({
          alpha_L: maxLeft,
          alpha_R: maxRight
        }, {
          x: 0,
          w: 0,
          anchor: 0
        }, {
          // 后面不会修改，所以直接引用
          t: colTime,
          T: Fraction.ONE,
          track: rowId[0]
        });
      }
    }
  }
  return { mat, rows, slots: idOrderMap };
}
function solveSpring(mat, rows, X, limit, options = {}) {
  const { damping = 1, maxIter = 100, eps = 0.01, crossPunish = DEFAULT_CROSS_PUNISH } = options;
  const numCols = mat.length;
  const row_x = new Float64Array(rows);
  for (let c = 0; c < numCols; c++) {
    let x = 0;
    const col = mat[c];
    for (let r = 0; r < rows; r++) {
      const required_x = row_x[r] + col[r].WL + col[r].margin_L;
      if (required_x > x)
        x = required_x;
    }
    for (let r = 0; r < rows; r++) {
      row_x[r] = x + col[r].WR + col[r].margin_R;
    }
    X[c] = x;
  }
  let x0 = 0;
  for (let r = 0; r < rows; r++)
    if (row_x[r] > x0)
      x0 = row_x[r];
  if (x0 <= limit)
    return true;
  const scale = limit / x0;
  for (let c = 0; c < numCols; c++)
    X[c] *= scale;
  const rowStride = rows * 4;
  const springs = new Float64Array((numCols + 1) * rowStride);
  const setSpring = (offset, w, m0, kn, ks) => {
    const knEff = m0 > 0 ? kn : 0;
    springs[offset] = w;
    springs[offset + 1] = m0;
    springs[offset + 2] = knEff;
    springs[offset + 3] = ks - knEff;
  };
  const rightWallBase = numCols * rowStride;
  for (let r = 0, o = 0; r < rows; r++, o += 4) {
    const first = mat[0][r];
    const last = mat[numCols - 1][r];
    setSpring(o, first.WL, first.margin_L, first.config.beta_L / first.duration_L, first.config.mu_L * crossPunish);
    setSpring(rightWallBase + o, last.WR, last.margin_R, last.config.beta_R / last.duration_R, last.config.mu_R * crossPunish);
  }
  for (let c = 1, o = rowStride; c < numCols; c++) {
    const colL = mat[c - 1];
    const colR = mat[c];
    for (let r = 0; r < rows; r++, o += 4) {
      const el = colL[r];
      const er = colR[r];
      setSpring(o, el.WR + er.WL, el.margin_R + er.margin_L, series(el.config.beta_R / el.duration_R, er.config.beta_L / er.duration_L), series(el.config.mu_R, er.config.mu_L));
    }
  }
  function evaluate(x, F2, K2) {
    let energy2 = 0;
    for (let c = 0, o = 0; c <= numCols; c++) {
      const gap = (c < numCols ? x[c] : limit) - (c > 0 ? x[c - 1] : 0);
      let f = 0;
      let k = 0;
      for (const end = o + rowStride; o < end; o += 4) {
        const dis = gap - springs[o];
        const dl = springs[o + 1] - dis;
        if (dl <= 0)
          continue;
        const kn = springs[o + 2];
        f += kn * dl;
        k += kn;
        energy2 += 0.5 * kn * dl * dl;
        if (dis < 0) {
          const kx = springs[o + 3];
          f -= kx * dis;
          k += kx;
          energy2 += 0.5 * kx * dis * dis;
        }
      }
      if (c > 0)
        F2[c - 1] -= f;
      if (c < numCols)
        F2[c] = f;
      K2[c] = k;
    }
    return energy2;
  }
  function residual(F2, K2) {
    let res2 = 0;
    for (let i = 0; i < numCols; i++) {
      const k = K2[i] + K2[i + 1];
      const r = Math.abs(F2[i]) / (k > 0 && k < 1 ? Math.max(eps * k, 1e-12) : eps);
      if (r > res2)
        res2 = r;
    }
    return res2;
  }
  const F = new Float64Array(numCols);
  const K = new Float64Array(numCols + 1);
  const trialX = new Float64Array(numCols);
  const diagonal = new Float64Array(numCols);
  const dx = new Float64Array(numCols);
  let energy = evaluate(X, F, K);
  let res = residual(F, K);
  for (let turn = 0; turn < maxIter && res >= 1; turn++) {
    for (let i = 0; i < numCols; i++) {
      const factor = i === 0 ? 0 : K[i] / diagonal[i - 1];
      const pivot = K[i] + K[i + 1] + REGULARIZATION_LAMBDA - factor * K[i];
      if (!(pivot > 0) || !Number.isFinite(pivot)) {
        throw new Error("Horizontal spring stiffness must produce a finite positive definite system");
      }
      diagonal[i] = pivot;
      dx[i] = F[i] + (i === 0 ? 0 : factor * dx[i - 1]);
    }
    dx[numCols - 1] /= diagonal[numCols - 1];
    let dirDeriv = F[numCols - 1] * dx[numCols - 1];
    for (let i = numCols - 2; i >= 0; i--) {
      dx[i] = (dx[i] + K[i + 1] * dx[i + 1]) / diagonal[i];
      dirDeriv += F[i] * dx[i];
    }
    let step = damping;
    let accepted = false;
    let nextEnergy = energy;
    for (let ls = 0; ls < MAX_LINE_SEARCH_STEPS; ls++) {
      for (let i = 0; i < numCols; i++)
        trialX[i] = X[i] + step * dx[i];
      nextEnergy = evaluate(trialX, F, K);
      if (nextEnergy <= energy - ARMIJO_C1 * step * dirDeriv || // 接近精确平衡点时势能差可能落入浮点抵消区，此时若势能不升且残差下降则接受
      nextEnergy <= energy + 1e-12 * Math.max(1, energy) && residual(F, K) < res) {
        accepted = true;
        break;
      }
      const denom = 2 * (nextEnergy - energy + step * dirDeriv);
      if (denom > 0) {
        const quadStep = dirDeriv * step * step / denom;
        step = Math.max(step * 0.02, Math.min(step * 0.5, quadStep));
      } else
        step *= 0.5;
    }
    if (!accepted && nextEnergy > energy)
      break;
    X.set(trialX);
    energy = nextEnergy;
    res = residual(F, K);
  }
  return false;
}
function walled(columns, rows) {
  const last = columns.length - 1;
  const head = columns[0].slice(0, rows);
  const strip = head.some((el) => el.margin_L > 0);
  const tail = columns[last].slice(0, rows).some((el) => el.margin_R > 0);
  if (!strip && !tail)
    return columns;
  const result = columns.slice();
  if (strip)
    result[0] = head.map((el) => el.margin_L > 0 ? { ...el, margin_L: 0 } : el);
  if (tail)
    result[last] = result[last].slice(0, rows).map((el) => el.margin_R > 0 ? { ...el, margin_R: 0 } : el);
  return result;
}
function layoutHorizontalRegion(columns, rows, X, fixed, limit, solver, fillMinRatio, gaps) {
  if (X.length !== columns.length || fixed.length !== Math.max(0, X.length - 1)) {
    throw new Error("Horizontal region state does not match its columns");
  }
  if (X.length === 0 || rows === 0)
    return { extra: -1 };
  columns = walled(columns, rows);
  const hasFixed = fixed.some((value) => value !== 0);
  let groupOf, offsets;
  const solvedColumns = hasFixed ? [] : columns;
  let solvedX = X;
  const before = [];
  const spans = [];
  if (hasFixed) {
    groupOf = new Uint32Array(X.length);
    offsets = new Float64Array(X.length);
    for (let start = 0; start < X.length; ) {
      let end = start;
      while (end < fixed.length && fixed[end])
        end++;
      const groupIndex = solvedColumns.length;
      groupOf[start] = groupIndex;
      offsets[start] = 0;
      for (let i = start + 1; i <= end; i++) {
        groupOf[i] = groupIndex;
        offsets[i] = offsets[i - 1] + (fixed[i - 1] === SNUG ? separation(columns[i - 1], columns[i], rows, false) + (gaps?.[i] ?? 0) : X[i] - X[i - 1]);
      }
      before.push(gaps?.[start] ?? 0);
      spans.push(offsets[end]);
      if (start === end)
        solvedColumns.push(columns[start]);
      else {
        solvedColumns.push(Array.from({ length: rows }, (_, row) => {
          const left = columns[start][row];
          const { config, duration_R, WR, margin_R } = columns[end][row];
          return {
            ...left,
            config: { ...left.config, alpha_R: config.alpha_R, mu_R: config.mu_R, beta_R: config.beta_R },
            duration_R,
            WR,
            margin_R
          };
        }));
      }
      start = end + 1;
    }
    solvedX = new Float64Array(solvedColumns.length);
  }
  const n = solvedColumns.length;
  const G = new Float64Array(n);
  for (let v = 1; v < n; v++)
    G[v] = G[v - 1] + (hasFixed ? spans[v - 1] + before[v] : gaps?.[v] ?? 0);
  const hard = G[n - 1] + (hasFixed ? spans[n - 1] : 0);
  const hasRoom = solver(solvedColumns, rows, solvedX, Math.max(0, limit - hard));
  fixed.fill(1);
  for (let v = 1; v < n; v++)
    if (solvedX[v] < solvedX[v - 1])
      solvedX[v] = solvedX[v - 1];
  let extra = -1;
  if (fillMinRatio !== void 0) {
    let leftWidth = 0;
    let rightWidth = 0;
    for (let row = 0; row < rows; row++) {
      leftWidth = Math.max(leftWidth, solvedColumns[0][row].WL);
      rightWidth = Math.max(rightWidth, solvedColumns[n - 1][row].WR);
    }
    const origin = solvedX[0];
    const span = solvedX[n - 1] - origin;
    const naturalWidth = leftWidth + span + hard + rightWidth;
    if (!hasRoom || naturalWidth >= limit * fillMinRatio) {
      const spare = limit - naturalWidth;
      const scale = spare < 0 && span > 0 ? Math.max(0, 1 + spare / span) : 1;
      const step = spare > 0 && n > 1 ? spare / (n - 1) : 0;
      for (let i = 0; i < n; i++)
        solvedX[i] = leftWidth + (solvedX[i] - origin) * scale + step * i;
      if (n > 1 || Math.abs(spare) <= 1e-6)
        extra = hasRoom && n > 1 && spare > 0 ? spare : 0;
    }
  }
  if (hard)
    for (let v = 1; v < n; v++)
      solvedX[v] += G[v];
  if (hasFixed) {
    for (let i = 0; i < X.length; i++)
      X[i] = solvedX[groupOf[i]] + offsets[i];
  }
  return { extra, groupOf };
}
function layoutHorizontal(columns, limit, { solver = solveSpring, hooks = [], fillMinRatio, rowOf } = {}) {
  const { mat, rows, slots } = fillPlaceholders(columns);
  const X = new Float64Array(mat.length);
  const fixed = new Uint8Array(Math.max(0, mat.length - 1));
  const gaps = new Float64Array(mat.length + 1);
  const lanes = [];
  if (rowOf && rows > 1) {
    const byRow = /* @__PURE__ */ new Map();
    for (const [track, slot] of slots) {
      const row = rowOf(track), lane = byRow.get(row);
      if (!lane)
        byRow.set(row, [slot]);
      else if (lane.push(slot) === 2)
        lanes.push(lane);
    }
  }
  let spans;
  let represented;
  let inks;
  let locked = false;
  let entry;
  const element = (column, target) => {
    const col = mat[column], isTrack = target instanceof Track;
    const slot = slots.get(isTrack ? target : target.track);
    if (slot === void 0)
      return void 0;
    if (isTrack || col[slot].time === target)
      return col[slot];
    for (let i = rows; i < col.length; i++)
      if (col[i].time === target)
        return col[i];
  };
  const owed = (c) => {
    if (!spans || fixed[c] === 1)
      return [0, 0];
    const gap = gaps[c + 1], hard = Math.max(0, spans.hard[c] - gap);
    return [hard, fixed[c] === SNUG ? hard : Math.max(hard, spans.natural[c] - gap)];
  };
  const distance2 = (c, natural = false) => {
    if (fixed[c] === 1)
      return X[c + 1] - X[c];
    const elastic = natural && fixed[c] !== SNUG;
    const span = spans ? (elastic ? spans.natural : spans.hard)[c] : 0;
    return Math.max(span, gaps[c + 1] + separation(mat[c], mat[c + 1], rows, elastic, lanes));
  };
  const region = (start, end, width, ratio) => {
    const columns2 = start === 0 && end === mat.length - 1 ? mat : mat.slice(start, end + 1);
    let spanned = false;
    for (let c = start; spans && c < end && !spanned; c++)
      spanned = owed(c)[1] > 0;
    const augmented = !lanes.length && !spanned ? columns2 : columns2.map((col, i) => {
      const slots2 = col.slice(0, rows);
      const { time } = col[0];
      for (const lane of lanes) {
        const [WL, NL] = envelope(col, lane, "L");
        const [WR, NR] = envelope(col, lane, "R");
        slots2.push(slack(time, WL, WR, NL, NR));
      }
      if (spanned) {
        const [hard, natural] = i ? owed(start + i - 1) : [0, 0];
        slots2.push(slack(time, hard, 0, natural, 0));
      }
      return slots2;
    });
    return layoutHorizontalRegion(augmented, rows + lanes.length + (spanned ? 1 : 0), X.subarray(start, end + 1), fixed.subarray(start, end), width, solver, ratio, gaps.subarray(start, end + 2));
  };
  const project2 = (start, end) => {
    while (start > 0 && fixed[start - 1] === 1)
      start--;
    while (end < fixed.length && fixed[end] === 1)
      end++;
    for (let a = start, b; a < end; a = b) {
      for (b = a; b < end && fixed[b] === 1; b++)
        ;
      if (b === a) {
        b++;
        continue;
      }
      for (let r = 0; r < rows; r++)
        for (let c = a; c <= b; c++) {
          if (represented?.[c])
            continue;
          const el = mat[c][r], dl = X[c] - X[a], dr = X[b] - X[c];
          if (el.WL > Math.max(0, dl))
            reserveSide(mat[a][r], "L", el.WL - dl, el.WL + el.margin_L - dl);
          if (el.WR > Math.max(0, dr))
            reserveSide(mat[b][r], "R", el.WR - dr, el.WR + el.margin_R - dr);
        }
    }
  };
  const context = {
    start: 0,
    end: 0,
    edge(column, side, target, measure) {
      const extent = (el) => measure === "breath" ? breathOf(el, side) : side === "L" ? el.WL + (measure ? el.margin_L : 0) : el.WR + (measure ? el.margin_R : 0);
      if (target) {
        const el = element(column, target);
        return el ? extent(el) : 0;
      }
      let reach = -Infinity;
      for (let r = 0; r < rows; r++)
        reach = Math.max(reach, extent(mat[column][r]));
      return reach;
    },
    distance: distance2,
    gap: (column) => gaps[column],
    mode: (c) => fixed[c] === 1 ? "locked" : fixed[c] === SNUG ? "snug" : "free",
    reserve(column, target, side, hard, natural) {
      const el = element(column, target);
      if (el)
        reserveSide(el, side, hard, natural);
    },
    widen(c, hard, natural = hard) {
      if (fixed[c] === 1 || Math.max(hard, natural) <= 0)
        return;
      spans ??= { hard: new Float64Array(fixed.length), natural: new Float64Array(fixed.length) };
      spans.hard[c] = Math.max(spans.hard[c], hard);
      spans.natural[c] = Math.max(spans.natural[c], natural, hard);
    },
    separate(column, gap) {
      gaps[column] = Math.max(gaps[column], gap);
    },
    snug(c) {
      if (!fixed[c])
        fixed[c] = SNUG;
    },
    lock(width, fillMinRatio2, represent) {
      const { start, end, locks } = entry;
      if (!locks)
        throw new Error("Only locking horizontal layout hooks may lock their range");
      if (fixed[start - 1] === 1 || fixed[end] === 1)
        throw new Error("Horizontal layout regions must nest or be disjoint");
      region(start, end, width, fillMinRatio2);
      locked = true;
      const offsets = new Float64Array(end - start + 1);
      for (let c = start; c <= end; c++)
        offsets[c - start] = X[c] - X[start];
      if (represent) {
        const [first, last] = represent(offsets);
        const base = X[start];
        X[start] = base + first;
        X[end] = base + last;
        offsets[end - start] = last - first;
        for (let c = start + 1; c < end; c++)
          offsets[c - start] -= first;
        (represented ??= new Uint8Array(mat.length)).fill(1, start + 1, end);
      }
      return offsets;
    },
    ink(column, node, side, extent) {
      const { source } = entry;
      const el = source && element(column, node);
      if (!el)
        return;
      const list = (inks ??= /* @__PURE__ */ new Map()).get(el);
      if (list)
        list.push({ source, side, extent });
      else
        inks.set(el, [{ source, side, extent }]);
    },
    inkOf(column, node, side, scope) {
      const el = inks && element(column, node);
      let extent = -Infinity;
      for (const ink of el && inks?.get(el) || [])
        if (ink.side === side && scope.has(ink.source))
          extent = Math.max(extent, ink.extent);
      return extent;
    }
  };
  let ordered = hooks;
  if (hooks.length > 1) {
    let deferred;
    for (const l of hooks)
      if (l.locks && l.start < l.end)
        for (const h of hooks) {
          if (!h.locks && h.start < l.start && l.start <= h.end && h.end < l.end)
            (deferred ??= /* @__PURE__ */ new Map()).set(h, Math.max(deferred.get(h) ?? 0, l.end));
        }
    const due = (h) => deferred?.get(h) ?? h.end;
    ordered = [...hooks].sort((a, b) => due(a) - due(b) || b.start - a.start || a.end - b.end);
  }
  const finish = [];
  for (entry of ordered) {
    if (entry.start < 0 || entry.end < entry.start || entry.end >= mat.length) {
      throw new Error("Horizontal layout registration references invalid columns");
    }
    context.start = entry.start;
    context.end = entry.end;
    const then = entry.hook(context);
    if (locked)
      project2(entry.start, entry.end);
    if (typeof then === "function")
      finish.push(then);
  }
  const left = gaps[0], right = gaps[mat.length];
  const result = region(0, mat.length - 1, Math.max(0, limit - left - right), fillMinRatio);
  if (left)
    for (let c = 0; c < X.length; c++)
      X[c] += left;
  for (let c = 0; c < mat.length; c++) {
    for (const el of mat[c])
      el.box.x = X[c] - el.box.anchor;
  }
  return Object.assign(mat, result, { finish, walls: { left, right } });
}

// node_modules/jpfun/dist/layout/horizontal.js
function prepareHorizontalLine(columns, index, rowOf, window, compact = false) {
  const hooks = [];
  const columnIndex = /* @__PURE__ */ new Map();
  const trackRuns = /* @__PURE__ */ new Map();
  let trackIndex;
  for (let column = 0; column < columns.length; column++) {
    for (const host of columns[column]) {
      columnIndex.set(host.node, column);
      const run = trackRuns.get(host.node.track);
      if (run)
        run.push(host);
      else
        trackRuns.set(host.node.track, [host]);
    }
  }
  const opened = () => {
    if (window.source === void 0)
      throw new Error("Horizontal layout constraints and attachment painters are only available during horizontal preparation");
    return window;
  };
  const view = {
    index,
    columns,
    trackRuns,
    columnOf: (node) => columnIndex.get(node) ?? -1,
    trackIndexOf(node) {
      if (!trackIndex) {
        trackIndex = /* @__PURE__ */ new Map();
        for (const run of trackRuns.values()) {
          for (let i = 0; i < run.length; i++)
            trackIndex.set(run[i].node, i);
        }
      }
      return trackIndex.get(node) ?? -1;
    },
    registerHorizontalLayoutHook(range2, hook, locks) {
      const { source, painterOn } = opened();
      const start = columnIndex.get(range2[0]);
      const end = columnIndex.get(range2[1]);
      if (start === void 0 || end === void 0)
        return;
      hooks.push({ start: Math.min(start, end), end: Math.max(start, end), hook, locks, source: source && painterOn?.(source, index) && source });
    },
    painterOf: (attachment) => opened().painterOn?.(attachment, index)
  };
  return {
    view,
    layout(limit, solver, fillMinRatio) {
      const spaced = [];
      const elements = columns.map((column, c) => column.map((host) => {
        const element = layoutElement(host.springConfig, host.box, host.node);
        if (compact) {
          element.config = { ...element.config, alpha_L: 0, alpha_R: 0 };
          element.margin_L = element.margin_R = 0;
        }
        const { anchor } = host.box;
        const content = localBounds(host, true);
        const full = localBounds(host);
        element.WL = anchor - content.x;
        element.WR = content.x + content.w - anchor;
        if (full.x !== content.x || full.w !== content.w)
          spaced.push([host.node, c, anchor - full.x, full.x + full.w - anchor]);
        return element;
      }));
      const space = (context) => {
        for (const [node, c, left, right] of spaced) {
          padSide(context, c, node, "L", left);
          padSide(context, c, node, "R", right);
        }
      };
      return layoutHorizontal(elements, limit, {
        solver,
        hooks: spaced.length ? [{ start: 0, end: 0, hook: space }, ...hooks] : hooks,
        fillMinRatio,
        rowOf
      });
    }
  };
}
function prepareHorizontal(window, lines, views, context, attachments, painterOn) {
  window.painterOn = painterOn;
  window.source = null;
  try {
    for (const view of lines)
      for (const column of view.columns)
        for (const host of column)
          host.painter.prepareHorizontal?.(host, view, context);
    for (const { attachment, painter } of attachments) {
      window.source = attachment;
      painter.prepareHorizontal(views, context);
    }
  } finally {
    window.source = void 0;
  }
}
function padSide(context, column, node, side, extent) {
  context.reserve(column, node, side, extent, extent + context.edge(column, side, node, "breath"));
}
function reserveTree(context, line, column, root, side, extent) {
  for (const track of line.trackRuns.keys()) {
    if (track.within(root))
      context.reserve(column, track, side, extent);
  }
}
function spanBudget({ mode, distance: distance2 }, need, from, to) {
  const weights = new Float64Array(to - from);
  let free = false;
  for (let c = from; c < to && !free; c++)
    free = mode(c) === "free";
  let total = 0, first = -1;
  for (let c = from; c < to; c++) {
    const d = distance2(c, true), state = mode(c);
    if (state === "locked" || free && state === "snug")
      need -= d;
    else {
      if (first < 0)
        first = c;
      total += weights[c - from] = d;
    }
  }
  return { need, weights, total, first };
}
function widenSpan(context, from, to, hard, natural = hard) {
  const { need, weights, total, first } = spanBudget(context, natural, from, to);
  if (need <= 0 || first < 0)
    return;
  const ratio = Math.max(0, need - natural + hard) / need;
  if (total <= 0)
    return context.widen(first, need * ratio, need);
  for (let c = from; c < to; c++) {
    const share = need * weights[c - from] / total;
    if (share > 0)
      context.widen(c, share * ratio, share);
  }
}
function reserveSpan(line, from, to, { left = 0, right = 0, width = 0 }) {
  if (left <= 0 && right <= 0 && width <= 0)
    return;
  line.registerHorizontalLayoutHook([from, to], (context) => {
    const { start, end } = context;
    const reach = start === end ? Math.max(right, width - left) : right;
    if (left > 0) {
      padSide(context, start, from, "L", left);
      context.ink(start, from, "L", left);
    }
    if (reach > 0) {
      padSide(context, end, to, "R", reach);
      context.ink(end, to, "R", reach);
    }
    if (start < end)
      widenSpan(context, start, end, width - left - right);
  });
}
function alignHorizontalBars(views, regions, contentWidth) {
  const states = views.map(({ columns }, i) => {
    const { extra, groupOf } = regions[i];
    if (extra < 0 || !columns.length)
      return;
    const bars = [];
    let hasMusic = false;
    for (let c = 0; c < columns.length; c++) {
      if (columns[c].some((host) => host.node.mergeKey === MERGE_KEY_ANCHOR)) {
        if (hasMusic) {
          bars.push(c);
          hasMusic = false;
        }
      } else if (columns[c].some((n) => !n.node.T.isZero()))
        hasMusic = true;
    }
    if (!hasMusic)
      bars.pop();
    if (!bars.length)
      return;
    const groupAt = (c) => groupOf ? groupOf[c] : c;
    const totalGaps = groupAt(columns.length - 1);
    const ends = [...bars.map(groupAt), totalGaps];
    let prevX = 0, prevG = 0;
    const gaps = ends.map((g) => (g -= prevG, prevG += g, g));
    const minW = ends.map((_, m) => {
      const x = m < bars.length ? columns[bars[m]][0].box.x + columns[bars[m]][0].box.anchor : contentWidth;
      const w = x - prevX;
      prevX = x;
      return totalGaps > 0 ? w - extra * (gaps[m] / totalGaps) : w;
    });
    return { columns, extra, groupAt, totalGaps, ends, gaps, minW };
  });
  const divides = (a, b) => a % b === 0 || b % a === 0;
  const gcd3 = (a, b) => b ? gcd3(b, a % b) : a;
  const buildGrid = (lo, hi) => {
    const group = states.slice(lo, hi + 1);
    const L = group.reduce((acc, n) => acc / gcd3(acc, n.minW.length) * n.minW.length, 1);
    const grid = new Array(L).fill(0);
    for (const n of [...group].sort((a, b) => b.minW.length - a.minW.length)) {
      const step = L / n.minW.length;
      for (let m = 0; m < n.minW.length; m++) {
        const w = n.minW[m];
        let sum = 0;
        for (let j = 0; j < step; j++)
          sum += grid[m * step + j];
        if (w > sum)
          for (let j = 0; j < step; j++)
            grid[m * step + j] += (w - sum) / step;
      }
    }
    const open = grid.map((_, g) => Number(group.every((n) => n.gaps[Math.floor(g * n.minW.length / L)] > 0)));
    const free = open.slice();
    let rem = contentWidth;
    for (let g = 0; g < L; g++)
      if (!free[g])
        rem -= grid[g];
    for (let step = 0; step < L; step++) {
      const freeSum = free.reduce((a, b) => a + b, 0);
      if (!freeSum || rem <= 0)
        break;
      const avg = rem / freeSum;
      let above = false;
      for (let g = 0; g < L; g++)
        if (free[g] && grid[g] > avg) {
          rem -= grid[g];
          free[g] = 0;
          above = true;
        }
      if (!above) {
        for (let g = 0; g < L; g++)
          if (free[g])
            grid[g] = avg;
        break;
      }
    }
    return { L, grid, open };
  };
  const grids = /* @__PURE__ */ new Map();
  const targetOf = (s, lo, hi) => {
    const key = lo * states.length + hi;
    let cell = grids.get(key);
    if (!cell)
      grids.set(key, cell = buildGrid(lo, hi));
    const { L, grid, open } = cell, r = L / s.minW.length;
    const target = s.minW.map((w, m) => {
      if (!s.gaps[m])
        return w;
      let sum = 0;
      for (let j = 0; j < r; j++)
        sum += grid[m * r + j];
      return sum;
    });
    return { r, open, target };
  };
  let prev;
  for (let l = 0; l < states.length; l++) {
    const s = states[l];
    if (!s || s.extra <= 0 || !s.totalGaps)
      continue;
    const M = s.minW.length;
    const last = prev?.l === l - 1 && prev.s.minW.length === M && prev.end >= l ? prev : void 0;
    let start = last?.start ?? l, end = last?.end ?? l, maxM = M;
    if (!last) {
      const joins = (n) => !!n && divides(n.minW.length, M) && divides(n.minW.length, maxM);
      while (states[start].extra > 0 && joins(states[start - 1]))
        maxM = Math.max(maxM, states[--start].minW.length);
      while (states[end].extra > 0 && joins(states[end + 1]))
        maxM = Math.max(maxM, states[++end].minW.length);
    }
    prev = { l, s, start, end };
    if (start === end)
      continue;
    let { r, open, target } = targetOf(s, start, end);
    if (target.reduce((a, b) => a + b, 0) > contentWidth + 1e-6) {
      const same = (n) => n?.minW.length === M && n.minW.every((w, m) => Math.abs(w - s.minW[m]) <= 1e-6 && !n.gaps[m] === !s.gaps[m]);
      let [lo, hi] = last?.win && last.win[1] >= l && last.s.minW.every((w, m) => w === s.minW[m] && last.s.gaps[m] === s.gaps[m]) ? last.win : [l, l];
      while (lo > start && same(states[lo - 1]))
        lo--;
      while (hi < end && same(states[hi + 1]))
        hi++;
      prev.win = [lo, hi];
      ({ r, open, target } = targetOf(s, Math.max(start, lo - 1), Math.min(end, hi + 1)));
    }
    const settle = (free) => {
      for (; ; ) {
        let rem = contentWidth, remTarget = 0, freeSum = 0;
        for (let m = 0; m < M; m++) {
          if (free[m]) {
            remTarget += target[m];
            freeSum++;
          } else
            rem -= target[m];
        }
        if (Math.abs(rem - remTarget) <= 1e-6)
          return true;
        if (!freeSum)
          return false;
        const shift2 = (rem - remTarget) / freeSum;
        let floored = false;
        for (let m = 0; m < M; m++)
          if (free[m] && target[m] + shift2 < s.minW[m]) {
            target[m] = s.minW[m];
            free[m] = 0;
            floored = true;
          }
        if (!floored) {
          for (let m = 0; m < M; m++)
            if (free[m])
              target[m] += shift2;
          return true;
        }
      }
    };
    if (!settle(s.gaps.map((g, m) => Number(g > 0 && open.slice(m * r, (m + 1) * r).some(Boolean)))))
      settle(s.gaps.map((g) => Number(g > 0)));
    const shift = new Float64Array(s.totalGaps + 1);
    for (let m = 0, k = 0; m < M; m++) {
      const delta = s.gaps[m] > 0 ? (target[m] - s.minW[m]) / s.gaps[m] - s.extra / s.totalGaps : 0;
      for (; k < s.ends[m]; k++)
        shift[k + 1] = shift[k] + delta;
    }
    for (let c = 0; c < s.columns.length; c++) {
      const dx = shift[s.groupAt(c)];
      if (dx)
        for (const host of s.columns[c])
          host.box.x += dx;
    }
  }
}

// node_modules/jpfun/dist/functions/box/index.js
var anchored = (extent) => extent === -Infinity ? 0 : extent;
function contain({ start, end, mode, distance: distance2, widen }, extent, left, right) {
  for (const side of ["L", "R"]) {
    const step = side === "L" ? 1 : -1, last = side === "L" ? end : start;
    let d = side === "L" ? left : right, free = -1;
    for (let c = side === "L" ? start : end; ; c += step) {
      const over = extent(c, side) - d;
      if (over > 0 && free >= 0) {
        widen(free, 0, distance2(free, true) + over);
        d += over;
      }
      if (c === last)
        break;
      const seg = side === "L" ? c : c - 1;
      d += distance2(seg, true);
      if (mode(seg) === "free")
        free = seg;
    }
  }
}
var BoxNode = class extends ASTFunctionNode {
  static def = {
    name: ["box"],
    description: "\u7ED9\u76EE\u6807\u7ED3\u6784\u6216\u5BF9\u8C61\u52A0\u5916\u6846",
    details: `~~~jpfun
@box({1 2 3}, padding=0.2em, stroke=0.08em)
~~~`,
    args: [
      {
        type: "content",
        description: "\u9700\u8981\u52A0\u6846\u7684\u5185\u5BB9\u6216\u7ED3\u6784",
        default: null
      },
      {
        name: "padding",
        description: "\u5185\u5BB9\u5230\u6846\u7EBF\u7684\u5185\u8FB9\u8DDD\uFF0C\u8D1F\u503C\u5411\u5185\u6536\u7F29",
        type: "length",
        default: { px: 0, em: 0 }
      },
      {
        name: "stroke",
        description: "\u6846\u7EBF\u5BBD\u5EA6",
        type: "length",
        default: { px: 1, em: 0 }
      },
      {
        name: "width",
        description: "\u7EA6\u675F\u5185\u90E8\u6392\u7248\u7684\u5BBD\u5EA6\uFF0C\u975E\u6B63\u503C\u8868\u793A\u968F\u5185\u5BB9\u81EA\u52A8\u786E\u5B9A",
        type: "length",
        default: { px: -1, em: 0 }
      }
    ]
  };
  target;
  padding;
  stroke;
  width;
  get children() {
    return [this.target];
  }
  /**
   * box 不创建时间事件
    * 进入目标内容前只开始收集所有成员矩形的引用
   */
  loweringEnter(ctx) {
    const group = {
      nodes: [],
      attachments: [],
      onTemporal(node) {
        if (node.visual)
          group.nodes.push(node);
      },
      onAttachment(attachment) {
        group.attachments.push(attachment);
      }
    };
    ctx.beginLoweringGroup(this, group);
    return [];
  }
  /** 嵌套框按退出顺序由内向外注册；track 是框写在哪条轨上，框里的分支都在它的子树里 */
  loweringExit(ctx, track) {
    const content = ctx.endLoweringGroup(this);
    ctx.addAttachment(new BoxLayoutAttachment(content, this, track));
    return [];
  }
  constructor(sourceSpan, args, ctx, parent = null) {
    super(sourceSpan, parent);
    const [tgt, pad, stroke, width] = this.getArgValue(args, ctx);
    tgt.parent = this;
    this.target = tgt;
    this.padding = ctx.length2px(pad);
    this.stroke = Math.max(0, ctx.length2px(stroke));
    this.width = ctx.length2px(width);
  }
  toString(source) {
    return `@box(${this.target.toString(source)}, padding=${this.padding}px, stroke=${this.stroke}px, width=${this.width}px)`;
  }
};
var BoxLayoutAttachment = class _BoxLayoutAttachment {
  content;
  owner;
  track;
  kind = "box";
  layer = "background";
  get sourceSpan() {
    return this.owner.sourceSpan;
  }
  /** 成员即端点，决定框属于哪个排版域 */
  get endPoints() {
    return this.content.nodes;
  }
  /** 框包住成员与作用域内的关系，在它们全部测完之后测量 */
  reads() {
    return contentReads(this.content);
  }
  constructor(content, owner, track) {
    this.content = content;
    this.owner = owner;
    this.track = track;
  }
  layout(context) {
    return context.scratch(this, () => ({ scope: new Set(this.content.attachments), reach: new Map(this.content.nodes.map((node) => [node, void 0])), wallOffset: 0 }));
  }
  /**
   * 框要包住的是成员的内容与作用域内报给成员的墨迹（含先预留的嵌套框），在复合体收走成员之前就已确定，记下供横排时留边。
   * 主体占列时，左右沿由横排一次定下、上下沿由纵向测量时的占用推开外部，不在这里提前留白（否则会推开框内后测的歌词、房子等附件）；
   * 复合体自己排列、不占列的单主体成员没有横排，这里按已知内容定下四边并报出自身墨迹，复合体排成员与外层框因此看得见它。
   * 内容没有墨迹时与绘制一样没有框
   */
  reserve(host, context, inColumn) {
    const { box } = host;
    const state = this.layout(context);
    const bounds = getEnclosingBounds(host, state.scope);
    if (!bounds)
      return;
    const anchor = box.x + box.anchor, axis = box.y + box.visualAxis;
    const left = anchor - bounds.x, right = bounds.x + bounds.w - anchor;
    state.reach.set(host.node, { left, right });
    if (inColumn || this.content.nodes.length !== 1)
      return;
    const { width, padding, stroke } = this.owner;
    const inset = padding + stroke / 2;
    const top = axis - bounds.y, bottom = bounds.y + bounds.h - axis;
    const vertical = Math.max(0, inset);
    let extra = 0;
    if (width > 0) {
      this.checkWidth(left + right);
      extra = (width - left - right) / 2;
      state.fixedStart = host;
      state.wallOffset = -(left + extra);
    }
    reserveHost(host, { left: left + extra + inset, right: right + extra + inset, top: top + vertical, bottom: bottom + vertical });
    return { x: box.anchor - left - extra - inset, y: box.visualAxis - top - inset, w: left + right + 2 * (extra + inset), h: top + bottom + 2 * inset };
  }
  crossLine() {
    throw new ErrorDiagnostic("E_BOX_CROSS_LINE", "@box \u7684\u5185\u5BB9\u4E0D\u80FD\u8DE8\u8D8A\u8C31\u9762\u884C", this.owner.sourceSpan);
  }
  /**
   * 框只画在一个谱面行上，内容跨行时报错；作用域内的关系在另一行画出内容时，在测量那一行时报错
   * 在首成员占列的行里注册一个由内向外执行的 hook：框边按作用域内容伸到的地方（预留时记下的成员内容，与 hook 记下的作用域里附件的墨迹，
   * 如歌词、括线端头、内层框）留出内边距与定宽，框外的邻居与为别人让出的占用都不算。内容记在它真实的锚点上：
   * - 自适应的框只包住内容、不改变框内的间距：各列按到首列的距离（distance，自然距离）投影到首末锚点留出框线，框内的段撑开时投影因此容得下；
   *   框线随内容伸缩，墨迹因此逐列记在内容伸得最远的元素上，包住它的框在任何间距下都能按锚点距离重新投影；
   * - 定宽的框决定框内的间距：框线贴着首末刚性组（随首末列整体移动的列）的内容，其余各列越出框线的部分加到最近的自由段上（contain），
   *   首末锚点之间恰好留出其余的宽度。至少容下首末刚性组的内容与其间的刚性距离，否则报过窄；比内容窄时与其余间距一起压缩，
   *   越出框线的内容由首末列让出，框外的邻居照样让开；没有自由段时框线在两侧均分余量
   */
  prepareHorizontal(lines, context) {
    const nodes = this.content.nodes;
    if (new Set(nodes.filter((node) => node.visual).map(context.lineOf)).size > 1)
      this.crossLine();
    const line = nodes.length ? lines[context.lineOf(nodes[0])] : void 0;
    const members = line ? nodes.filter((node) => line.columnOf(node) >= 0) : [];
    if (!line || !members.length)
      return;
    if (members.every((node) => {
      const { w, h } = getLayoutBounds(context.hostOf(node), true);
      return !(w > 0 || h > 0);
    }) && this.content.attachments.every((attachment) => {
      const painter = line.painterOf(attachment);
      return !painter || painter instanceof _BoxLayoutAttachment;
    }))
      return;
    let [first] = members;
    let last = first;
    for (const member of members) {
      const index = line.columnOf(member);
      if (index < line.columnOf(first))
        first = member;
      if (index > line.columnOf(last))
        last = member;
    }
    const { width, padding, stroke } = this.owner;
    const across = members.some((member) => member.track !== this.track);
    const state = this.layout(context);
    const inset = padding + stroke / 2;
    line.registerHorizontalLayoutHook([first, last], (input) => {
      const { start, end, edge, mode, distance: distance2, gap, lock, reserve, ink, inkOf } = input;
      let origin;
      const extent = (c, side) => {
        let reach = -Infinity;
        origin = void 0;
        for (const { node } of line.columns[c]) {
          const own = state.reach.get(node);
          const at = Math.max((side === "L" ? own?.left : own?.right) ?? -Infinity, inkOf(c, node, side, state.scope));
          if (at > reach) {
            reach = at;
            origin = node;
          }
        }
        return reach;
      };
      const wall = (side) => {
        const step = side === "L" ? 1 : -1;
        let c = side === "L" ? start : end, d = 0, reach = anchored(extent(c, side));
        for (let seg = side === "L" ? c : c - 1; seg >= start && seg < end && mode(seg) !== "free"; seg += step) {
          d += distance2(seg);
          c += step;
          reach = Math.max(reach, extent(c, side) - d);
        }
        return reach;
      };
      let left, right, extra = 0, overL = -Infinity, overR = -Infinity;
      if (width > 0) {
        let rigid = 0, free = false;
        for (let c = start; c < end; c++) {
          const state2 = mode(c);
          rigid += state2 === "free" ? gap(c + 1) : distance2(c);
          free ||= state2 === "free";
        }
        left = wall("L");
        right = wall("R");
        this.checkWidth(left + right + rigid);
        if (mode(start - 1) === "locked" || mode(end) === "locked") {
          throw new ErrorDiagnostic("E_BOX_CONSTRAINT_CROSSING", "\u5B9A\u5BBD @box \u53EF\u4EE5\u5D4C\u5957\uFF0C\u4F46\u4E0D\u80FD\u90E8\u5206\u4EA4\u53C9", this.owner.sourceSpan);
        }
        if (!free)
          extra = (width - left - right - rigid) / 2;
        else {
          contain(input, extent, left, right);
          const outer = Math.max(0, edge(start, "L")) + Math.max(0, edge(end, "R"));
          const X = lock(width - left - right + outer, 0), span = X[end - start];
          for (let c = start; c <= end; c++) {
            overL = Math.max(overL, extent(c, "L") - X[c - start]);
            overR = Math.max(overR, extent(c, "R") - (span - X[c - start]));
          }
        }
        state.fixedStart = context.hostOf(first);
        state.wallOffset = -(left + extra);
      } else {
        left = right = -Infinity;
        for (let c = start, d = 0; ; c++) {
          const l = extent(c, "L");
          if (origin)
            ink(c, origin, "L", l + inset);
          const r = extent(c, "R");
          if (origin)
            ink(c, origin, "R", r + inset);
          left = Math.max(left, l - d);
          right = Math.max(right, r + d);
          if (c === end) {
            right -= d;
            break;
          }
          d += distance2(c, true);
        }
        left = anchored(left);
        right = anchored(right);
      }
      const edgeL = left + extra + inset, edgeR = right + extra + inset;
      const frame = (c, side, at, over) => {
        for (const { node } of line.columns[c])
          if (state.reach.has(node)) {
            padSide(input, c, node, side, at);
            reserve(c, node, side, over);
            if (width > 0)
              ink(c, node, side, at);
          }
        if (across)
          reserveTree(input, line, c, this.track, side, Math.max(at, over));
      };
      frame(start, "L", edgeL, overL);
      frame(end, "R", edgeR, overR);
    }, width > 0);
  }
  /** 定宽至少要容下首末刚性组的内容与其间的刚性距离 */
  checkWidth(minWidth) {
    const { width } = this.owner;
    if (width < minWidth - 1e-6) {
      const fmt = (v) => Number(v.toPrecision(12));
      throw new ErrorDiagnostic("E_BOX_WIDTH_TOO_SMALL", "@box \u7684\u5185\u5BB9\u4E0E\u5176\u95F4\u7684\u521A\u6027\u95F4\u8DDD\u81F3\u5C11\u9700\u8981 {required}px \u5BBD\u5EA6\uFF0C\u4F46\u6307\u5B9A\u5BBD\u5EA6\u53EA\u6709 {width}px", this.owner.sourceSpan, { required: fmt(minWidth), width: fmt(width) });
    }
  }
  /**
   * box 必须等所有成员获得最终 x 和 y 后再求边界
   * stroke 以矩形边界为中心绘制，因此外接盒额外包含半个线宽
   */
  createGeometry(context) {
    const { padding, stroke } = this.owner;
    const rect = getContentBounds(context, this.content);
    if (!rect)
      return { regions: [], paint() {
      } };
    const state = this.layout(context);
    if ((state.line ??= context.line) !== context.line)
      this.crossLine();
    const inset = padding + stroke / 2;
    const { fixedStart, wallOffset } = state;
    const fixedX = fixedStart ? fixedStart.box.x + fixedStart.box.anchor + wallOffset : rect.x;
    const region = {
      x: fixedX - inset,
      y: rect.y - inset,
      w: (fixedStart ? this.owner.width : rect.w) + inset * 2,
      h: rect.h + inset * 2
    };
    if (region.w < stroke || region.h < stroke) {
      throw new ErrorDiagnostic("E_BOX_PADDING_TOO_SMALL", "@box \u7684\u8D1F\u5185\u8FB9\u8DDD\u4F7F\u8FB9\u6846\u5BBD\u5EA6\u6216\u9AD8\u5EA6\u5C0F\u4E8E\u96F6", this.owner.sourceSpan);
    }
    return {
      regions: [region],
      paint(painter) {
        const strokeInset = stroke / 2;
        painter.drawRect(region.x + strokeInset, region.y + strokeInset, Math.max(0, region.w - stroke), Math.max(0, region.h - stroke), {
          stroke: "#000",
          strokeWidth: stroke
        });
      }
    };
  }
};

// node_modules/jpfun/dist/functions/dash/index.js
var DashNode = class extends ASTFunctionNode {
  static def = {
    name: ["dash", "-"],
    description: "\u589E\u65F6\u7EBF",
    details: `~~~jpfun
1 @dash()
~~~
\u65E0\u53C2\u6570\u3002\u6DFB\u52A0\u4E00\u6839\u589E\u65F6\u7EBF\uFF0C\u6269\u5C55\u524D\u65B9\u97F3\u7B26\u6216\u4F11\u6B62\u7B26\u7684\u5B8C\u6574\u65F6\u503C\uFF1B\u4E5F\u53EF\u7B80\u5199\u4E3A \`1 -\`\u3002\u6BCF\u6839\u7EBF\u7684\u57FA\u7840\u65F6\u503C\u4E3A\u4E00\u4E2A\u56DB\u5206\u97F3\u7B26\uFF0C\u53EF\u7528\u51CF\u65F6\u7EBF\u6216\u9644\u70B9\u8C03\u6574\u3002\u88C5\u9970\u97F3\u8986\u76D6\u5EF6\u957F\u540E\u7684\u5B8C\u6574\u97F3\u7B26\uFF0C\u4F8B\u5982 \`1 ^ $tr -\` \u5728\u4E24\u62CD\u5185\u6301\u7EED\u98A4\u97F3\u3002`,
    args: []
  };
  static deSugarAtom(source, start, _end) {
    if (source[start] !== "-")
      return null;
    const node = {
      kind: "call",
      typed: true,
      name: "-",
      args: /* @__PURE__ */ new Map(),
      span: { start, end: start + 1 },
      syntaxKind: "atom"
    };
    return { next: start + 1, node };
  }
  /** 基准字号，排版时按所在轨道缩放 */
  size;
  /**
   * 与数字音符相同的测量字体，盒宽由此决定
   *
   * 只冻结字体与字重，不在构造时拼好 TextStyle：那样会连同缩小前的字号一起冻结，
   * 倚音中的增时线就会比旁边缩小后的倚音数字更宽。NoteNode 同样在布局时才组装样式
   */
  font;
  weight;
  constructor(span, _args, ctx, parent = null) {
    super(span, parent);
    this.size = ctx.variables.fontsize;
    this.font = ctx.variables.numberfont;
    this.weight = ctx.variables.numberweight;
  }
  loweringEnter() {
    return [new DashTemporalNode(this)];
  }
  labelable() {
    return this;
  }
  toString() {
    return "-";
  }
};
var DashTemporalNode = class extends TemporalNodeBase {
  ast;
  mergeKey = MERGE_KEY_DEFAULT;
  get noteRole() {
    return "sustain";
  }
  constructor(ast) {
    super();
    this.ast = ast;
    this.T.set(1);
  }
  prepareLayout({ box, ports }, context) {
    const { font, weight } = this.ast;
    const size = sizeOf(this);
    box.w = context.textMeasurer.measureText("0", {
      fontSize: size,
      fontFamily: font,
      fontWeight: weight
    }).w;
    box.h = size;
    box.anchor = box.w / 2;
    box.visualAxis = size * 0.5;
    ports["lyric"] = { x: box.anchor, y: box.h };
  }
  /**
   * 在结构阶段延长前方同轨、时间相接的一组区间
   * 有声与无声目标都保留原对象，后续声音变换才能使用延长后的完整时值
   */
  emitPlayback(emitter) {
    const { spans, start, track } = emitter;
    let rootOrigin;
    let extended = false;
    for (let index = spans.length - 1; index >= 0; index--) {
      const span = spans[index];
      if (!rootOrigin) {
        if (span.track !== track)
          continue;
        rootOrigin = span.origins[0];
      } else if (span.origins[0] !== rootOrigin) {
        break;
      }
      if (span.end.equals(start)) {
        emitter.extend(span);
        extended = true;
      }
    }
    if (!extended) {
      emitter.diagnostics.push(new WarningDiagnostic("W_PLAYBACK_SUSTAIN_WITHOUT_TARGET", "\u589E\u65F6\u7EBF\u524D\u6CA1\u6709\u53EF\u5EF6\u7EED\u7684\u97F3\u6BB5", this.ast.sourceSpan));
    }
  }
  paint({ box }, painter) {
    const size = sizeOf(this);
    const w = size * 0.42;
    const h = Math.max(1, size * 0.1);
    painter.drawRect(box.x + box.anchor - w / 2, box.y + box.visualAxis - h / 2, w, h, { fill: "#000" });
  }
};

// node_modules/jpfun/dist/functions/dot/index.js
var DOT_FUNC_NAME = "dot";
var DOT_ADDON_KEY = functionAddonKey(DOT_FUNC_NAME);
function durationFactor(count) {
  const denominator = 2 ** count;
  return [2 * denominator - 1, denominator];
}
var DotNode = class _DotNode extends ASTFunctionNode {
  static def = {
    name: [DOT_FUNC_NAME, "."],
    description: "\u9644\u70B9",
    details: `~~~jpfun
@dot(1, n=2)
~~~
**\u7B80\u5199**\uFF1A\u76EE\u6807\u540E\u52A0 \`.\`\uFF0C\u53EF\u91CD\u590D\u3002\`@dot(1, 2)\` \u7B49\u4EF7\u4E8E \`1..\`\uFF1B\`{1^2}.\` \u7B49\u4EF7\u4E8E \`{1.^2}\`\u3002

\`@dot({1 2/ -}, 2)\` \u5305\u542B\u591A\u4E2A\u65F6\u95F4\u5143\u7D20\uFF0C\u4F1A\u62A5\u9519\uFF1B\u9700\u8981\u5206\u522B\u4E3A\u5404\u5143\u7D20\u6DFB\u52A0\u9644\u70B9\u3002`,
    args: [
      {
        type: "content",
        description: "\u5355\u4E2A\u53EF\u89C1\u65F6\u95F4\u5143\u7D20\uFF0C\u5982\u97F3\u7B26\u3001\u589E\u65F6\u7EBF\u6216\u6298\u53E0\u548C\u5F26",
        default: null
      },
      {
        name: "n",
        description: "\u9644\u70B9\u6570\uFF0C\u7B2C\u4E00\u70B9\u589E\u52A0\u539F\u65F6\u503C\u7684\u4E00\u534A\uFF0C\u540E\u7EED\u5404\u70B9\u589E\u52A0\u91CF\u518D\u51CF\u534A",
        type: "number",
        default: 1
      }
    ]
  };
  static deSugarAtom(source, start, end) {
    let dotCnt = 0;
    let pos = start;
    while (pos < end && source[pos] === ".") {
      dotCnt++;
      pos++;
    }
    if (dotCnt === 0)
      return null;
    const node = {
      kind: "sugar",
      data: dotCnt,
      span: { start, end: pos },
      relation: _DotNode.deSugarRelation
    };
    return { next: pos, node };
  }
  static deSugarRelation(ctx, nodes, at) {
    const n = nodes[at++];
    const prevIndex = ctx.findLastOperandIndex();
    if (prevIndex < 0)
      return at;
    const prev = ctx.nodes[prevIndex];
    if (prev instanceof _DotNode) {
      prev.n += n.data;
      prev.sourceSpan.end = Math.max(prev.sourceSpan.end, n.span.end);
      return at;
    }
    const argMap = /* @__PURE__ */ new Map();
    argMap.set(0, prev);
    argMap.set("n", n.data);
    const spanPrev = prev.sourceSpan;
    ctx.nodes[prevIndex] = new _DotNode({
      start: Math.min(spanPrev.start, n.span.start),
      end: Math.max(spanPrev.end, n.span.end)
    }, argMap, ctx, null);
    return at;
  }
  /**
   * 附点是目标对象右侧的通用装饰
   * 默认从目标右边界、视觉轴开始排列；目标可用 ports["dot"] 覆盖锚点
   */
  static layoutDecorationHandler = (host, value) => {
    const count = Math.max(0, Math.floor(Number(value) || 0));
    if (count === 0)
      return null;
    const size = sizeOf(host.node);
    const radius = size * 0.075;
    const gap = size * 0.12;
    const anchor = host.ports["dot"] ?? {
      x: host.box.w,
      y: host.box.visualAxis
    };
    const start = anchor.x + gap + radius;
    const step = radius * 2 + gap;
    const right = start + (count - 1) * step + radius;
    host.box.w = Math.max(host.box.w, right);
    return {
      paint(painter) {
        const centerY = host.box.y + anchor.y;
        for (let i = 0; i < count; i++) {
          painter.drawCircle(host.box.x + start + i * step, centerY, radius, { fill: "#000" });
        }
      }
    };
  };
  loweringEnter(ctx) {
    const count = this.n;
    const group = {
      temporalCount: 0,
      onTemporal(node) {
        group.temporalCount++;
        if (count === 0)
          return;
        const addon = node.addon ??= {};
        const current = Number(addon[DOT_ADDON_KEY]) || 0;
        const total = current + count;
        const [totalNumerator, totalDenominator] = durationFactor(total);
        const [currentNumerator, currentDenominator] = durationFactor(current);
        node.T.mul(totalNumerator * currentDenominator, totalDenominator * currentNumerator);
        addon[DOT_ADDON_KEY] = total;
      }
    };
    ctx.beginLoweringGroup(this, group);
    return [];
  }
  loweringExit(ctx) {
    const group = ctx.endLoweringGroup(this);
    if (group.temporalCount !== 1) {
      throw new ErrorDiagnostic("E_DOT_INVALID_CONTENT", "@dot \u53EA\u80FD\u63A5\u6536 1 \u4E2A\u5143\u7D20\uFF0C\u4F46\u627E\u5230\u4E86 {count} \u4E2A", this.sourceSpan, { count: group.temporalCount });
    }
    return [];
  }
  content;
  n;
  get children() {
    return [this.content];
  }
  constructor(sourceSpan, args, ctx, parent = null) {
    super(sourceSpan, parent);
    [this.content, this.n] = this.getArgValue(args, ctx);
    this.content.parent = this;
    const n = Math.max(0, Math.trunc(this.n));
    if (n !== this.n) {
      ctx.diagnostics.push(new WarningDiagnostic("W_DOT_INVALID_N", "@dot \u7684\u6570\u91CF\u53C2\u6570 n \u5FC5\u987B\u4E3A\u975E\u8D1F\u6574\u6570\uFF0C\u5DF2\u88AB\u4FEE\u6B63\u4E3A {n}", this.sourceSpan, { n }));
      this.n = n;
    }
  }
  toString(source) {
    return `@dot(${this.content.toString(source)}, ${this.n})`;
  }
};

// node_modules/jpfun/dist/layout/range.js
var EMPTY = Object.freeze({ start: 0, end: -1 });
function liftInto(root) {
  const tracks = /* @__PURE__ */ new Set();
  const collect = (track) => {
    tracks.add(track);
    for (const group of track.groups) {
      for (const member of group.members)
        collect(member);
    }
  };
  collect(root);
  return (track) => {
    for (let lane = track; lane; lane = lane.parent) {
      if (tracks.has(lane))
        return lane;
    }
    return void 0;
  };
}
function columnOf(view, node) {
  for (let current = node; current; current = current.foldedInto) {
    const column = view.columnOf(current);
    if (column >= 0)
      return column;
  }
  return -1;
}
function resolveRange(view, lineOf, range2) {
  if (!range2)
    return { start: 0, end: view.columns.length - 1 };
  let [from, to] = range2;
  let first = lineOf(from), last = lineOf(to);
  if (first > last) {
    [from, to] = [to, from];
    [first, last] = [last, first];
  }
  if (view.index < first || view.index > last)
    return EMPTY;
  const start = first < view.index ? 0 : columnOf(view, from);
  const end = last > view.index ? view.columns.length - 1 : columnOf(view, to);
  if (start < 0 || end < 0)
    return EMPTY;
  return { start: Math.min(start, end), end: Math.max(start, end) };
}

// node_modules/jpfun/dist/playback/timeline.js
function checkWriteTime(at, span, start) {
  if (at.compare(0) < 0 || start && at.compare(start) < 0 || !Number.isFinite(at.toNumber())) {
    throw new ErrorDiagnostic("E_STATE_TIME", "\u5199\u5165\u4F4D\u7F6E\u987B\u4E3A\u975E\u8D1F\u6709\u9650\u503C\u4E14\u4E0D\u65E9\u4E8E\u5F53\u524D\u4F4D\u7F6E", span);
  }
  return at;
}
var Timeline = class {
  data = [];
  get points() {
    return this.data;
  }
  at(time) {
    if (!this.data.length)
      return;
    return this.data[nextIndex(this.data, time) - 1];
  }
  set(point2) {
    const points = this.data;
    while (points.length && points[points.length - 1].at.compare(point2.at) >= 0)
      points.pop();
    points.push({ ...point2, at: point2.at.clone() });
  }
  /** 分叉初值只填充子轨第一次写入之前的空白，保留已预写的点 */
  start(point2) {
    const first = this.data[0];
    if (!first || first.at.compare(point2.at) > 0)
      this.data.unshift({ ...point2, at: point2.at.clone() });
  }
};
function nextIndex(points, time) {
  const last = points[points.length - 1];
  if (!last || last.at.compare(time) <= 0)
    return points.length;
  return boundaryIndex(points, (point2) => point2.at.compare(time) <= 0);
}
function stepAt(points, reached) {
  return points[boundaryIndex(points, reached) - 1];
}

// node_modules/jpfun/dist/functions/symbol/symbols/dynamics.js
var GLYPHS = {
  m: [
    { op: "M", x: 1.13, y: 10.3672 },
    { op: "L", x: 2.9911, y: 5.3125 },
    { op: "C", cx1: 3.0585, cy1: 5.0607, cx2: 3.0955, cy2: 4.8889, x: 3.0955, y: 4.8089 },
    { op: "C", cx1: 3.0955, cy1: 4.6248, cx2: 2.9972, cy2: 4.5327, x: 2.7944, y: 4.5327 },
    { op: "C", cx1: 2.5489, cy1: 4.5327, cx2: 2.217, cy2: 4.7782, x: 1.7994, y: 5.2758 },
    { op: "C", cx1: 1.3881, cy1: 5.7671, cx2: 0.9766, cy2: 6.4856, x: 0.5774, y: 7.4254 },
    { op: "L", x: 0, y: 7.4254 },
    { op: "C", cx1: 0.4976, cy1: 6.3628, cx2: 1.0133, cy2: 5.4783, x: 1.5476, y: 4.7782 },
    { op: "C", cx1: 2.0882, cy1: 4.0781, cx2: 2.7576, cy2: 3.7279, x: 3.5498, y: 3.7279 },
    { op: "C", cx1: 4.1518, cy1: 3.7279, cx2: 4.4773, cy2: 4.0534, x: 4.5264, y: 4.7045 },
    { op: "C", cx1: 5.2818, cy1: 4.0167, cx2: 5.9512, cy2: 3.6728, x: 6.5409, y: 3.6728 },
    { op: "C", cx1: 7.1796, cy1: 3.6728, cx2: 7.5235, cy2: 4.0167, x: 7.5728, y: 4.7045 },
    { op: "C", cx1: 7.8797, cy1: 4.3976, cx2: 8.2483, cy2: 4.1518, x: 8.6843, y: 3.9614 },
    { op: "C", cx1: 9.1205, cy1: 3.7709, cx2: 9.5197, cy2: 3.6728, x: 9.8882, y: 3.6728 },
    { op: "C", cx1: 10.5393, cy1: 3.6728, cx2: 10.8645, cy2: 3.943, x: 10.8645, y: 4.4834 },
    { op: "C", cx1: 10.8645, cy1: 4.6001, cx2: 10.8339, cy2: 4.7905, x: 10.7664, y: 5.0607 },
    { op: "L", x: 9.3846, y: 9.0345 },
    { op: "C", cx1: 9.3109, cy1: 9.3353, cx2: 9.2616, cy2: 9.4951, x: 9.2309, y: 9.6364 },
    { op: "C", cx1: 9.2309, cy1: 9.7959, cx2: 9.3169, cy2: 9.9066, x: 9.4827, y: 9.9619 },
    { op: "C", cx1: 10.011, cy1: 9.8943, cx2: 10.6988, cy2: 9.1512, x: 11.5463, y: 7.7263 },
    { op: "L", x: 12.0499, y: 7.7263 },
    { op: "C", cx1: 11.7981, cy1: 8.1502, cx2: 11.5279, cy2: 8.6045, x: 11.227, y: 9.0958 },
    { op: "C", cx1: 10.9322, cy1: 9.5811, cx2: 10.6006, cy2: 9.9864, x: 10.2381, y: 10.2996 },
    { op: "C", cx1: 9.8759, cy1: 10.613, cx2: 9.4583, cy2: 10.7725, x: 8.9791, y: 10.7725 },
    { op: "C", cx1: 8.1499, cy1: 10.7725, cx2: 7.6279, cy2: 10.3919, x: 7.4191, y: 9.6365 },
    { op: "C", cx1: 7.4437, cy1: 9.397, cx2: 7.5235, cy2: 9.0775, x: 7.6649, y: 8.6783 },
    { op: "C", cx1: 7.806, cy1: 8.279, cx2: 7.8797, cy2: 8.0395, x: 7.8981, y: 7.9535 },
    { op: "L", x: 8.9054, y: 5.3619 },
    { op: "C", cx1: 8.924, cy1: 5.2572, cx2: 8.9791, cy2: 5.0117, x: 8.9791, y: 4.9073 },
    { op: "C", cx1: 8.9791, cy1: 4.6922, cx2: 8.887, cy2: 4.5818, x: 8.7028, y: 4.5818 },
    { op: "C", cx1: 8.1992, cy1: 4.5818, cx2: 7.8246, cy2: 4.9257, x: 7.5728, y: 5.6137 },
    { op: "L", x: 5.8838, y: 10.3673 },
    { op: "L", x: 4.0781, y: 10.3673 },
    { op: "L", x: 5.9389, y: 5.2635 },
    { op: "C", cx1: 5.9696, cy1: 5.1591, cx2: 5.9882, cy2: 5.0424, x: 5.9882, y: 4.9073 },
    { op: "C", cx1: 5.9882, cy1: 4.6922, cx2: 5.8592, cy2: 4.5818, x: 5.6073, y: 4.5818 },
    { op: "C", cx1: 5.159, cy1: 4.6002, cx2: 4.8335, cy2: 4.944, x: 4.6308, y: 5.6137 },
    { op: "L", x: 2.8927, y: 10.3673 },
    { op: "L", x: 1.13, y: 10.3673 },
    { op: "L", x: 1.13, y: 10.3672 },
    { op: "Z" }
  ],
  f: [
    { op: "M", x: 6.1601, y: 4.0781 },
    { op: "C", cx1: 6.4302, cy1: 3.3717, cx2: 6.8234, cy2: 2.7086, x: 7.3391, y: 2.0882 },
    { op: "C", cx1: 7.8551, cy1: 1.4679, cx2: 8.4754, cy2: 0.9642, x: 9.2062, y: 0.5773 },
    { op: "C", cx1: 9.937, cy1: 0.1904, cx2: 10.7355, cy2: 0, x: 11.5953, y: 0 },
    { op: "C", cx1: 12.0559, cy1: 0.043, cx2: 12.4061, cy2: 0.2088, x: 12.6333, y: 0.4913 },
    { op: "C", cx1: 12.8607, cy1: 0.7678, cx2: 12.9772, cy2: 1.1117, x: 12.9772, y: 1.5109 },
    { op: "C", cx1: 12.9772, cy1: 1.9345, cx2: 12.8421, cy2: 2.3154, x: 12.5659, y: 2.6472 },
    { op: "C", cx1: 12.2954, cy1: 2.9788, cx2: 11.9578, cy2: 3.1446, x: 11.5463, y: 3.1446 },
    { op: "C", cx1: 11.0487, cy1: 3.1446, cx2: 10.7662, cy2: 2.9174, x: 10.7111, y: 2.4691 },
    { op: "C", cx1: 10.7418, cy1: 2.1743, cx2: 10.8522, cy2: 1.8918, x: 11.0427, y: 1.6276 },
    { op: "C", cx1: 11.2331, cy1: 1.3635, cx2: 11.4666, cy2: 1.1793, x: 11.7428, y: 1.087 },
    { op: "C", cx1: 11.8472, cy1: 1.087, cx2: 11.8965, cy2: 1.0379, x: 11.8965, y: 0.9335 },
    { op: "C", cx1: 11.8965, cy1: 0.8108, cx2: 11.614, cy2: 0.6327, x: 11.2147, y: 0.6327 },
    { op: "C", cx1: 10.0908, cy1: 0.6327, cx2: 9.237, cy2: 1.7811, x: 8.6535, y: 4.0781 },
    { op: "L", x: 10.8646, y: 4.0781 },
    { op: "L", x: 10.8646, y: 4.9073 },
    { op: "L", x: 8.4508, y: 4.9073 },
    { op: "C", cx1: 8.2483, cy1: 5.7918, cx2: 7.9902, cy2: 6.6944, x: 7.671, y: 7.6156 },
    { op: "C", cx1: 7.3577, cy1: 8.5308, cx2: 7.026, cy2: 9.3723, x: 6.676, y: 10.1401 },
    { op: "C", cx1: 6.3319, cy1: 10.9076, cx2: 6.0064, cy2: 11.5156, x: 5.7055, y: 11.9762 },
    { op: "C", cx1: 5.2632, cy1: 12.658, cx2: 4.7966, cy2: 13.2353, x: 4.299, y: 13.7145 },
    { op: "C", cx1: 3.8016, cy1: 14.1995, cx2: 3.206, cy2: 14.5067, x: 2.5119, y: 14.6418 },
    { op: "C", cx1: 2.211, cy1: 14.6788, cx2: 2.0266, cy2: 14.6972, x: 1.9592, y: 14.6972 },
    { op: "C", cx1: 1.3632, cy1: 14.6972, cx2: 0.8905, cy2: 14.5128, x: 0.5527, y: 14.1382 },
    { op: "C", cx1: 0.2149, cy1: 13.7636, cx2: 0.0307, cy2: 13.3276, x: 0, y: 12.83 },
    { op: "C", cx1: 0.0428, cy1: 12.3941, cx2: 0.1718, cy2: 12.0623, x: 0.3869, y: 11.8351 },
    { op: "C", cx1: 0.6017, cy1: 11.6079, cx2: 0.9149, cy2: 11.4298, x: 1.3326, y: 11.3008 },
    { op: "C", cx1: 1.6458, cy1: 11.3254, cx2: 1.9039, cy2: 11.4359, x: 2.1066, y: 11.6324 },
    { op: "C", cx1: 2.3091, cy1: 11.8352, cx2: 2.4135, cy2: 12.0809, x: 2.4135, y: 12.3818 },
    { op: "C", cx1: 2.4135, cy1: 12.9405, cx2: 1.8548, cy2: 13.4134, x: 1.4309, y: 13.8127 },
    { op: "C", cx1: 1.4309, cy1: 13.9171, cx2: 1.5476, cy2: 13.9664, x: 1.7811, y: 13.9664 },
    { op: "C", cx1: 2.7453, cy1: 13.9664, cx2: 3.5129, cy2: 12.9405, x: 4.0718, y: 10.8955 },
    { op: "C", cx1: 4.2683, cy1: 10.3426, cx2: 4.4404, cy2: 9.8083, x: 4.5938, y: 9.2926 },
    { op: "C", cx1: 4.7475, cy1: 8.7703, cx2: 4.9624, cy2: 8.0028, x: 5.2449, y: 6.9832 },
    { op: "C", cx1: 5.5337, cy1: 5.9575, cx2: 5.7362, cy2: 5.2695, x: 5.8592, y: 4.9073 },
    { op: "L", x: 4.1702, y: 4.9073 },
    { op: "L", x: 4.1702, y: 4.0781 },
    { op: "L", x: 6.1601, y: 4.0781 },
    { op: "Z" }
  ],
  p: [
    { op: "M", x: 3.767, y: 8.5573 },
    { op: "L", x: 5.0097, y: 5.0738 },
    { op: "C", cx1: 5.0804, cy1: 4.7969, cx2: 5.1126, cy2: 4.5909, x: 5.1126, y: 4.443 },
    { op: "C", cx1: 5.1126, cy1: 4.2497, cx2: 5.0224, cy2: 4.1531, x: 4.8486, y: 4.1531 },
    { op: "C", cx1: 4.7262, cy1: 4.1531, cx2: 4.5653, cy2: 4.2497, x: 4.3786, y: 4.443 },
    { op: "C", cx1: 3.9471, cy1: 4.9001, cx2: 3.6059, cy2: 5.383, x: 3.3484, y: 5.8917 },
    { op: "L", x: 2.6851, y: 5.8917 },
    { op: "C", cx1: 2.8138, cy1: 5.5117, cx2: 3.0264, cy2: 5.1126, x: 3.3163, y: 4.7004 },
    { op: "C", cx1: 3.6059, cy1: 4.2818, cx2: 3.9471, cy2: 3.9406, x: 4.3335, y: 3.6702 },
    { op: "C", cx1: 4.7262, cy1: 3.3933, cx2: 5.1192, cy2: 3.258, x: 5.5119, y: 3.258 },
    { op: "C", cx1: 6.1623, cy1: 3.258, cx2: 6.613, cy2: 3.5671, x: 6.8575, y: 4.179 },
    { op: "C", cx1: 7.1987, cy1: 3.8891, cx2: 7.6044, cy2: 3.6444, x: 8.0617, y: 3.4447 },
    { op: "C", cx1: 8.5188, cy1: 3.2454, cx2: 8.9632, cy2: 3.1486, x: 9.388, y: 3.1486 },
    { op: "C", cx1: 10.1286, cy1: 3.1486, cx2: 10.7017, cy2: 3.4447, x: 11.1008, y: 4.0437 },
    { op: "C", cx1: 11.5064, cy1: 4.636, cx2: 11.706, cy2: 5.3249, x: 11.706, y: 6.104 },
    { op: "C", cx1: 11.706, cy1: 6.8187, cx2: 11.5322, cy2: 7.5464, x: 11.178, y: 8.274 },
    { op: "C", cx1: 10.8304, cy1: 9.0017, cx2: 10.3538, cy2: 9.6004, x: 9.7422, y: 10.0704 },
    { op: "C", cx1: 9.1306, cy1: 10.5406, cx2: 8.4607, cy2: 10.7724, x: 7.7267, y: 10.7724 },
    { op: "C", cx1: 7.0442, cy1: 10.7724, cx2: 6.4133, cy2: 10.5148, x: 5.8273, y: 10.006 },
    { op: "L", x: 4.7972, y: 12.9614 },
    { op: "C", cx1: 4.765, cy1: 13.0453, cx2: 4.7133, cy2: 13.1998, x: 4.6426, y: 13.4122 },
    { op: "C", cx1: 4.6684, cy1: 13.6377, cx2: 4.7842, cy2: 13.7922, x: 4.9902, y: 13.8695 },
    { op: "C", cx1: 5.2028, cy1: 13.9531, cx2: 5.5504, cy2: 13.9919, x: 6.0399, y: 13.9919 },
    { op: "L", x: 6.0399, y: 14.8095 },
    { op: "L", x: 0, y: 14.8095 },
    { op: "L", x: 0, y: 13.9919 },
    { op: "C", cx1: 0.7469, cy1: 13.9919, cx2: 1.2815, cy2: 13.8759, x: 1.5969, y: 13.6506 },
    { op: "C", cx1: 1.9124, cy1: 13.4251, cx2: 2.1379, cy2: 13.1289, x: 2.2666, y: 12.7491 },
    { op: "L", x: 3.767, y: 8.5573 },
    { op: "Z" },
    { op: "M", x: 7.0637, y: 6.3166 },
    { op: "C", cx1: 6.7802, cy1: 6.9604, cx2: 6.6064, cy2: 7.8104, x: 6.5357, y: 8.8727 },
    { op: "C", cx1: 6.6064, cy1: 9.5619, cx2: 6.7609, cy2: 9.9031, x: 7.012, y: 9.9031 },
    { op: "C", cx1: 7.8879, cy1: 9.7356, cx2: 8.609, cy2: 8.7248, x: 9.1755, y: 6.8704 },
    { op: "C", cx1: 9.3495, cy1: 6.2071, cx2: 9.4395, cy2: 5.6084, x: 9.4395, y: 5.0738 },
    { op: "C", cx1: 9.4395, cy1: 4.4108, cx2: 9.2657, cy2: 4.05, x: 8.9115, y: 3.9923 },
    { op: "C", cx1: 8.332, cy1: 3.9923, cx2: 7.7139, cy2: 4.7647, x: 7.0637, y: 6.3166 },
    { op: "Z" }
  ]
};
var ADVANCE = {
  mf: 8.0028,
  mp: 9.523,
  ff: 6.67866,
  pp: 8.8083
  // 没有 pp 连字可量，沿用 m 与 p 的墨迹重叠量
};
var INK = { fill: "#000" };
var P_WEIGHT = 0.79341;
var P_VELOCITIES = [49, 33, 16, 10, 5, 1];
var F_VELOCITIES = [96, 112, 126, 127];
var DYNAMIC_VELOCITY = /* @__PURE__ */ Symbol("dynamic.velocity");
function dynamicMarkVelocity(node) {
  return node.onPlaybackState?.[DYNAMIC_VELOCITY];
}
function dynamic(name, velocity, description) {
  const onPlaybackState = Object.assign((state) => {
    state.velocity = velocity;
  }, { [DYNAMIC_VELOCITY]: velocity });
  let dx = 0;
  const shapes = Array.from(name, (letter, index) => {
    const shape = { path: GLYPHS[letter], style: INK, dx };
    dx += ADVANCE[letter + name[index + 1]] ?? 0;
    return shape;
  });
  return {
    name,
    description,
    shapes,
    weight: name.includes("f") ? 1 : P_WEIGHT,
    onPlaybackState
  };
}
var dynamicSymbols = [
  {
    ...dynamic("p", P_VELOCITIES[0], "\u5F31\uFF1B\u652F\u6301 `$p`\u3001`$pp`\u3001`$ppp` \u7B49\u8FDE\u7EED p\uFF0C\u6574\u4F53\u5C45\u4E2D"),
    pattern: {
      regex: /^p+$/,
      resolve: ([name]) => dynamic(name, P_VELOCITIES[Math.min(name.length, P_VELOCITIES.length) - 1], "\u5F31\u529B\u5EA6\u8BB0\u53F7")
    }
  },
  dynamic("mp", 64, "\u4E2D\u5F31"),
  dynamic("mf", 80, "\u4E2D\u5F3A"),
  {
    ...dynamic("f", F_VELOCITIES[0], "\u5F3A\uFF1B\u652F\u6301 `$f`\u3001`$ff`\u3001`$fff` \u7B49\u8FDE\u7EED f\uFF0C\u6574\u4F53\u5C45\u4E2D"),
    pattern: {
      regex: /^f+$/,
      resolve: ([name]) => dynamic(name, F_VELOCITIES[Math.min(name.length, F_VELOCITIES.length) - 1], "\u5F3A\u529B\u5EA6\u8BB0\u53F7")
    }
  }
];

// node_modules/jpfun/dist/functions/dyn/index.js
var clampVelocity = (velocity) => Math.max(1, Math.min(127, velocity));
function offsetAt(point2, time) {
  return point2 ? point2.offset + point2.slope * time.clone().sub(point2.at).toNumber() : 0;
}
function rampGroup(mark) {
  const changes = [];
  let active;
  let targetFrom;
  let offset = 0;
  function schedule(from, ramps) {
    while (ramps.at(-1)?.endPoints[0].t.equals(from)) {
      const { endPoints, ast } = ramps.pop();
      const to = endPoints[1].t;
      const dv = ast.dv;
      if (mark?.at.equals(to))
        targetFrom = from;
      else {
        const slope = dv / to.clone().sub(from).toNumber();
        changes.push({ at: from, from, delta: slope }, { at: to, from, delta: -slope });
        if (mark)
          offset += to.compare(mark.at) < 0 ? dv : slope * mark.at.clone().sub(from).toNumber();
      }
    }
    const target = targetFrom && { from: targetFrom, offset };
    return (state) => {
      if (!active)
        changes.sort((a, b) => a.at.compare(b.at));
      const points = state.timeline.velocity;
      if (!active || points[nextIndex(points, state.time) - 1]?.value !== active) {
        active = curve(from, state.velocity, target);
      }
      state.velocity = active;
    };
  }
  function curve(start, initial2, target) {
    let next = boundaryIndex(changes, (change) => change.at.compare(start) < 0);
    const points = [];
    const slope = target && mark ? (mark.value - clampVelocity(initial2 + target.offset)) / mark.at.clone().sub(target.from).toNumber() : 0;
    return (time) => {
      while (next < changes.length && changes[next].at.compare(time) <= 0) {
        const { at, from, delta } = changes[next++];
        if (from.compare(start) < 0)
          continue;
        const last = points.at(-1);
        points.push({ at, offset: offsetAt(last, at), slope: (last?.slope ?? 0) + delta });
      }
      const point2 = points[nextIndex(points, time) - 1];
      const velocity = clampVelocity(initial2 + offsetAt(point2, time));
      if (!target || !mark || time.compare(target.from) <= 0 || time.compare(mark.at) >= 0)
        return velocity;
      return clampVelocity(velocity + slope * time.clone().sub(target.from).toNumber());
    };
  }
  return { at: mark?.at, schedule };
}
var prepareDynamics = (result, time) => {
  const tracks = /* @__PURE__ */ new Map();
  for (const item of result.attachments) {
    if (!(item instanceof DynAttachment))
      continue;
    const [from, to] = item.endPoints;
    if (from.rootHost.t.equals(to.rootHost.t))
      continue;
    const lane = tracks.get(from.track);
    if (lane)
      lane.ramps.push(item);
    else
      tracks.set(from.track, { ramps: [item] });
  }
  for (const { ramps } of tracks.values())
    ramps.sort((a, b) => a.endPoints[0].t.compare(b.endPoints[0].t));
  for (let i = result.timeOrder.length - 1; i >= 0; i--) {
    const node = result.timeOrder[i];
    const { track, t } = node.rootHost;
    const lane = tracks.get(track);
    if (!lane?.ramps.length)
      continue;
    if (lane.ramps.at(-1).endPoints[0].t.equals(t)) {
      lane.group ??= rampGroup();
      time.edit(node, lane.group.schedule(t, lane.ramps));
    }
    const value = dynamicMarkVelocity(node);
    if (value !== void 0 && !lane.group?.at?.equals(t))
      lane.group = rampGroup({ at: t, value });
  }
};
var DynNode = class extends ASTFunctionNode {
  static def = {
    name: ["dyn"],
    description: "\u6E10\u5F3A\u6E10\u5F31",
    details: `~~~jpfun
1 ^ $p 2@a 3 4@b
@dyn(a, b, 24)
~~~
\u7AEF\u70B9\u987B\u4F4D\u4E8E\u540C\u4E00\u97F3\u8F68\u3001\u4E0D\u540C\u65F6\u95F4\u3002\u529B\u5EA6\u589E\u91CF\u6CBF\u533A\u95F4\u7EBF\u6027\u53D8\u5316\uFF0C\u7EC8\u70B9\u540E\u4FDD\u6301\u3002\u672C\u4F8B\u4ECE \`a\` \u5230 \`b\` \u6E10\u5F3A\uFF0C\u7EC8\u70B9\u589E\u52A0 24 \u7684\u529B\u5EA6\u3002

\u6954\u5F62\u9ED8\u8BA4\u5728\u4E0B\u65B9\uFF0C\`side=up\` \u6539\u653E\u4E0A\u65B9\u3002\`left\`\u3001\`right\` \u8C03\u6574\u9996\u5C3E\u7684\u7ED8\u5236\u4E0E\u907F\u8BA9\u8303\u56F4\uFF0C\u4E0D\u6539\u53D8\u64AD\u653E\u533A\u95F4\u3002

\u540C\u8F68\u7684\u6E10\u53D8\u53EF\u4EE5\u53E0\u52A0\u3002\u4E2D\u9014\u5199\u5165\u529B\u5EA6\u8BB0\u53F7\u4F1A\u7ED3\u675F\u6B64\u524D\u7684\u6240\u6709\u6E10\u53D8\u548C\u4FDD\u6301\u503C\u3002\u8D77\u70B9\u4E4B\u540E\u7684\u7B2C\u4E00\u4E2A\u529B\u5EA6\u8BB0\u53F7\u6070\u5728\u7EC8\u70B9\u65F6\uFF0C\u4EE5\u8BE5\u8BB0\u53F7\u4E3A\u76EE\u6807\uFF0C\`dv\` \u53EA\u51B3\u5B9A\u6954\u5F62\u65B9\u5411\u3002

\u6E10\u53D8\u4ECE\u8D77\u70B9\u5904\u672C\u8F68\u7684\u529B\u5EA6\u51FA\u53D1\uFF0C\u4F11\u6B62\u671F\u95F4\u4E5F\u968F\u65F6\u95F4\u63A8\u8FDB\u3002\u7AEF\u70B9\u4E5F\u53EF\u6807\u5728\u589E\u65F6\u7EBF\u4E0A\uFF0C\u5EF6\u7EED\u7684\u97F3\u7B26\u4FDD\u6301\u8D77\u97F3\u65F6\u7684\u529B\u5EA6\u3002`,
    args: [
      { name: "from", description: "\u6E10\u53D8\u8D77\u70B9\u7684\u6807\u7B7E", type: "label", default: null },
      { name: "to", description: "\u6E10\u53D8\u7EC8\u70B9\u7684\u6807\u7B7E", type: "label", default: null },
      { name: "dv", description: "\u529B\u5EA6\u53D8\u5316\u91CF\uFF0C\u6B63\u6570\u6E10\u5F3A\uFF0C\u8D1F\u6570\u6E10\u5F31", type: "number", default: null },
      { name: "side", description: "\u6954\u5F62\u4F4D\u7F6E\uFF0Cdown \u4E0B\u65B9\uFF0Cup \u4E0A\u65B9", type: "string", default: "down" },
      { name: "left", description: "\u5DE6\u7AEF\u7F29\u8FDB\uFF0C\u8D1F\u503C\u5411\u5DE6\u5EF6\u957F", type: "length", default: { px: 0, em: 0 } },
      { name: "right", description: "\u53F3\u7AEF\u7F29\u8FDB\uFF0C\u8D1F\u503C\u5411\u53F3\u5EF6\u957F", type: "length", default: { px: 0, em: 0 } }
    ]
  };
  from;
  to;
  dv;
  side;
  left;
  right;
  size;
  loweringEnter(ctx, track) {
    const ends = resolveVisualEndpoints(ctx, this);
    if (!ends)
      return [];
    const [from, to] = ends;
    if (from.track !== to.track)
      throw new ErrorDiagnostic("E_DYN_CROSS_TRACK", "@dyn \u7684\u4E24\u4E2A\u7AEF\u70B9\u5FC5\u987B\u4F4D\u4E8E\u540C\u4E00\u97F3\u8F68", this.sourceSpan);
    const order = from.t.compare(to.t);
    if (order > 0)
      ends.reverse();
    ctx.addAttachment(new DynAttachment(this, track.scale, ends));
    if (order === 0)
      ctx.deferFinalize(() => {
        const cmp2 = from.rootHost.t.compare(to.rootHost.t);
        if (cmp2 === 0)
          throw new ErrorDiagnostic("E_DYN_ZERO_SPAN", "@dyn \u7684\u4E24\u4E2A\u7AEF\u70B9\u5FC5\u987B\u4F4D\u4E8E\u4E0D\u540C\u65F6\u95F4", this.sourceSpan);
        if (cmp2 > 0)
          ends.reverse();
      });
    return [];
  }
  constructor(span, args, ctx, parent = null) {
    super(span, parent);
    const [from, to, dv, side, left, right] = this.getArgValue(args, ctx);
    if (!Number.isFinite(dv) || dv === 0) {
      throw new ErrorDiagnostic("E_DYN_INVALID_DELTA", "@dyn \u7684 dv \u5FC5\u987B\u662F\u975E\u96F6\u6709\u9650\u6570", span);
    }
    this.dv = Math.max(-127, Math.min(127, dv));
    if (this.dv !== dv) {
      ctx.diagnostics.push(new WarningDiagnostic("W_DYN_DELTA_CLAMPED", "@dyn \u7684 dv \u5FC5\u987B\u5728 -127 \u5230 127 \u4E4B\u95F4\uFF0C\u5DF2\u88AB\u9650\u5236\u4E3A {dv}", span, { dv: this.dv }));
    }
    if (side !== "up" && side !== "down") {
      throw new ErrorDiagnostic("E_DYN_SIDE", "@dyn \u7684 side \u5FC5\u987B\u662F up \u6216 down", span);
    }
    this.from = from;
    this.to = to;
    this.side = side;
    this.left = ctx.length2px(left);
    this.right = ctx.length2px(right);
    this.size = ctx.variables.fontsize;
  }
  toString(source) {
    const name = (node) => node.label ?? node.toString(source);
    return `@dyn(${name(this.from)}, ${name(this.to)}, ${this.dv}, side=${this.side}, left=${this.left}px, right=${this.right}px)`;
  }
};
var DynAttachment = class {
  ast;
  scale;
  endPoints;
  kind = "dyn";
  layer = "foreground";
  playbackSetup = prepareDynamics;
  constructor(ast, scale, endPoints) {
    this.ast = ast;
    this.scale = scale;
    this.endPoints = endPoints;
  }
  get sourceSpan() {
    return this.ast.sourceSpan;
  }
  /** 只缩进首尾端点，续行仍从行首稍左处开始 */
  rangeOf({ lineOf, hostOf, lineSpan }, line) {
    const { ast, scale } = this;
    const [fromHost, toHost] = this.endPoints;
    const from = line === lineOf(fromHost) ? hostOf(fromHost).box : void 0;
    const to = line === lineOf(toHost) ? hostOf(toHost).box : void 0;
    const span = from && to ? void 0 : lineSpan(line, fromHost.track);
    return {
      startX: from ? from.x + ast.left * scale : span.left - ast.size * scale / 4,
      endX: to ? to.x + to.w - ast.right * scale : span.right
    };
  }
  /** 跨行只画本轨所在行有内容的段，合并的声部共用一行 */
  hasContent({ lines, lineOf, rowOf }, line) {
    const view = lines[line];
    const row = rowOf(this.endPoints[0].track, line);
    const { start, end } = resolveRange(view, lineOf, this.endPoints);
    for (let i = start; i <= end; i++) {
      if (view.columns[i].some((host) => rowOf(host.node.track, line) === row))
        return true;
    }
    return false;
  }
  /** 按缩进后的布局长度分配各行开口，后置平移只移动各段自己的端点 */
  progress(context) {
    return context.scratch(this, () => {
      const [from, to] = this.endPoints;
      const fromLine = context.lineOf(from);
      const toLine = context.lineOf(to);
      const segments = /* @__PURE__ */ new Map();
      let total = 0;
      for (let line = fromLine; line <= toLine; line++) {
        if (!this.hasContent(context, line))
          continue;
        const { startX, endX } = this.rangeOf(context, line);
        const width = endX - startX;
        if (width <= 0)
          continue;
        segments.set(line, [total, total + width]);
        total += width;
      }
      return { segments, total };
    });
  }
  createGeometry(context) {
    const { segments, total } = this.progress(context);
    const segment = segments.get(context.line);
    if (!segment)
      return { regions: [], paint() {
      } };
    const { startX, endX } = this.rangeOf(context, context.line);
    const size = this.ast.size * this.scale;
    const strokeWidth = Math.max(1, size * 0.06);
    const halfStroke = strokeWidth / 2;
    const halfOpen = size * 0.45 / 2;
    const [startOpen, endOpen] = segment.map((at) => halfOpen * (this.ast.dv > 0 ? at : total - at) / total);
    const reach = Math.max(startOpen, endOpen);
    const left = Math.min(startX, endX) - halfStroke;
    const right = Math.max(startX, endX) + halfStroke;
    const { track } = this.endPoints[0];
    const extent = context.getRangeExtents({ left, right }, track);
    const axis = context.getVisualAxis(track);
    const offset = size * 0.1 + (halfOpen + halfStroke);
    const lineY = this.ast.side === "up" ? Math.min(axis - size / 2, extent?.top ?? axis) - offset : Math.max(axis + size / 2, extent?.bottom ?? axis) + offset;
    return {
      regions: [{ x: left, y: lineY - reach - halfStroke, w: right - left, h: reach * 2 + strokeWidth }],
      paint(painter) {
        const style = { stroke: "#000", strokeWidth };
        painter.drawLine(startX, lineY - startOpen, endX, lineY - endOpen, style);
        painter.drawLine(startX, lineY + startOpen, endX, lineY + endOpen, style);
      }
    };
  }
};

// node_modules/jpfun/dist/functions/grace/index.js
var GRACE_SCALE = 0.7;
var SHOULDER_PORT = "shoulder";
var GraceNode = class _GraceNode extends ASTFunctionNode {
  static def = {
    name: ["grace"],
    description: "\u501A\u97F3",
    details: `~~~jpfun
@grace(1, {3 2}, side=pre)
~~~
**\u7B80\u5199**\uFF1A\u7BAD\u5934\u59CB\u7EC8\u6307\u5411\u5BBF\u4E3B
- \`2>1\`\uFF1A\`2\` \u662F \`1\` \u7684\u524D\u501A\u97F3\uFF0C\u4F4D\u4E8E\u5DE6\u4E0A\u65B9
- \`1<2\`\uFF1A\`2\` \u662F \`1\` \u7684\u540E\u501A\u97F3\uFF0C\u4F4D\u4E8E\u53F3\u4E0A\u65B9
- \`{3 2}>1\`\uFF1A\u4E00\u7EC4\u524D\u501A\u97F3\uFF0C\u7B49\u4EF7\u4E8E\u4E0A\u4F8B
- \`1>2>3\`\uFF1A\u5141\u8BB8\u5D4C\u5957\uFF0C\`1\` \u4FEE\u9970 \`2\`\uFF0C\`2\` \u4FEE\u9970 \`3\`

\u501A\u97F3\u9ED8\u8BA4\u5E26\u4E00\u6761\u51CF\u65F6\u7EBF\uFF0C\u6309\u516B\u5206\u97F3\u7B26\u4E66\u5199\uFF1B\u518D\u52A0 \`/\` \u53D8\u4E3A\u5341\u516D\u5206\u97F3\u7B26

\u501A\u97F3\u5185\u5BB9\u53EF\u4EE5\u662F\u6362\u884C\u4EE5\u5916\u7684\u4EFB\u610F\u7ED3\u6784\uFF0C\u4F8B\u5982 \`{1 & 3}>2\` \u7684\u4E24\u4E2A\u58F0\u90E8\u540C\u65F6\u594F\u51FA`,
    args: [
      {
        name: "host",
        description: "\u88AB\u501A\u97F3\u4FEE\u9970\u7684\u5BBF\u4E3B\u5185\u5BB9",
        type: "content",
        default: null
      },
      {
        name: "grace",
        description: "\u501A\u97F3\u5185\u5BB9\uFF0C\u591A\u4E2A\u97F3\u7B26\u53EF\u7528\u5927\u62EC\u53F7\u7EC4\u5408\uFF0C\u4E5F\u53EF\u4EE5\u542B\u591A\u4E2A\u58F0\u90E8",
        type: "content",
        default: null
      },
      {
        name: "side",
        description: "`pre` \u4E3A\u524D\u501A\u97F3\uFF0C`post` \u4E3A\u540E\u501A\u97F3",
        type: "string",
        default: "pre"
      }
    ]
  };
  labelable() {
    return ASTFunctionNode.findLabelable(this.host);
  }
  static deSugarAtom(source, start, _end) {
    let char = source[start];
    switch (char) {
      case ">":
        char = "pre";
        break;
      case "<":
        char = "post";
        break;
      default:
        return null;
    }
    return {
      next: start + 1,
      node: {
        kind: "sugar",
        data: char,
        span: { start, end: start + 1 },
        relation: _GraceNode.deSugarRelation
      }
    };
  }
  // 取左右操作数的流程同 stack / up
  static deSugarRelation(ctx, nodes, at) {
    const n = nodes[at++];
    const side = n.data;
    const chain = side === "pre" ? _GraceNode : void 0;
    const leftNode = ctx.takeLeftOperand(chain);
    if (!leftNode) {
      throw new ErrorDiagnostic("E_GRACE_NO_TARGET", "@grace \u8BED\u6CD5\u7CD6\u9519\u8BEF\uFF1A\u5DE6\u8FB9\u6CA1\u6709\u627E\u5230\u76EE\u6807", n.span);
    }
    const size = ctx.variables.fontsize;
    ctx.deferRightOperand((right) => {
      if (!right)
        throw new ErrorDiagnostic("E_GRACE_NO_TARGET", "@grace \u8BED\u6CD5\u7CD6\u9519\u8BEF\uFF1A\u53F3\u8FB9\u6CA1\u6709\u627E\u5230\u76EE\u6807", n.span);
      const [host, grace] = side === "pre" ? [right, leftNode] : [leftNode, right];
      const args = /* @__PURE__ */ new Map([[0, host], [1, grace], ["side", side]]);
      return Object.assign(new _GraceNode(n.span, args, ctx), { size });
    }, chain);
    return at;
  }
  host;
  grace;
  side = "pre";
  size;
  get children() {
    return [this.host, this.grace];
  }
  timeFlowModel() {
    return null;
  }
  constructor(span, args, ctx, parent = null) {
    super(span, parent);
    this.size = ctx.variables.fontsize;
    [this.host, this.grace, this.side] = this.getArgValue(args, ctx);
    if (this.side !== "pre" && this.side !== "post") {
      throw new ErrorDiagnostic("E_GRACE_INVALID_SIDE", "@grace \u7684 side \u53C2\u6570\u5FC5\u987B\u662F 'pre' \u6216 'post'", span);
    }
    this.adopt(this.host);
    this.adopt(this.grace);
  }
  adopt(node) {
    node.parent = this;
    this.sourceSpan.start = Math.min(this.sourceSpan.start, node.sourceSpan.start);
    this.sourceSpan.end = Math.max(this.sourceSpan.end, node.sourceSpan.end);
  }
  /** 宿主收敛成一个可见 Temporal，倚音展开成局部时间列，然后整体折叠进一个复合节点 */
  loweringEnter(ctx, track) {
    const { host, grace } = this;
    const root = new Track(track, void 0, GRACE_SCALE);
    let hostEvents = [];
    let columns = [];
    const attachments = [];
    const lower = (content, lane) => ctx.trackedEvents(content, new Fraction(), lane);
    ctx.isolateFromLoweringGroups(() => {
      if (this.side === "post")
        hostEvents = lower(host, track).flat();
      ctx.beginLoweringGroup(this, {
        // 倚音默认就是八分音符，推进局部时间游标前补一层减时
        onTemporal(node) {
          if (node.visual && !node.T.isZero())
            applyDiv(node);
        },
        onAttachment(attachment) {
          attachments.push(attachment);
        }
      });
      columns = lower(grace, root);
      ctx.endLoweringGroup(this);
      if (this.side === "pre")
        hostEvents = lower(host, track).flat();
    }, (attachment) => {
      const ends = relationEndpoints(attachment);
      if (attachment instanceof BeamLayoutAttachment || ends?.some((node) => !node.track.within(root)))
        return ends;
    });
    const [hostNode] = hostEvents;
    if (hostEvents.length !== 1 || !hostNode.visual) {
      throw new ErrorDiagnostic("E_GRACE_INVALID_HOST", "@grace \u7684\u5BBF\u4E3B\u5FC5\u987B\u6070\u597D\u4EA7\u751F\u4E00\u4E2A\u53EF\u89C1\u5143\u7D20", host.sourceSpan);
    }
    const events = columns.flat();
    if (!events.some((event) => event.visual)) {
      throw new ErrorDiagnostic("E_GRACE_INVALID_CONTENT", "@grace \u7684\u501A\u97F3\u81F3\u5C11\u9700\u8981\u4E00\u4E2A\u53EF\u89C1\u5BF9\u8C61", grace.sourceSpan);
    }
    if (events.some((event) => event.addon?.breakBefore)) {
      throw new ErrorDiagnostic("E_GRACE_INVALID_CONTENT", "@grace \u7684\u501A\u97F3\u4E0D\u80FD\u6362\u884C\u6216\u6362\u9875", grace.sourceSpan);
    }
    ctx.deferFinalize(placeGraceMembers, -30);
    const composite = new GraceTemporal(this, hostNode, columns, root, attachments);
    const beams = scopeBeams(composite.graces, { span: grace.sourceSpan, breakAt: (node) => node.T.isZero() });
    for (const beam of beams)
      ctx.addAttachment(beam);
    return [composite];
  }
  toString(source) {
    return `@grace(${this.host.toString(source)}, ${this.grace.toString(source)}, side=${this.side})`;
  }
};
function placeGraceMembers({ timeOrder }) {
  for (const node of timeOrder) {
    const parent = node.foldedInto;
    if (parent?.playDuration && !node.playDuration) {
      node.t.copyFrom(parent.t);
      node.playDuration = parent.playDuration;
    }
    if (node instanceof GraceTemporal)
      node.placeMembers();
  }
  timeOrder.sort((a, b) => a.t.compare(b.t));
}
var HOOK_COMMANDS = deepFreeze([
  { op: "M", x: 0, y: 0 },
  { op: "C", cx1: -0.01, cy1: 0.26, cx2: 0.14, cy2: 0.42, x: 0.29, y: 0.36 }
]);
var HOOK_WIDTH = 0.07;
var GRACE_RISE = 0.18;
var GraceTemporal = class extends TemporalNodeBase {
  ast;
  host;
  root;
  attachments;
  /** 可见倚音按局部时间成列，同列成员分属不同声部 */
  graceColumns;
  /** graceColumns 按列展开 */
  graces;
  /**
   * 倚音内容的全部事件（含不可见的状态事件）按局部时间列展开，映射到已随时值减半的局部起点
   * 成员的 t 包含借时，倚音之间的书写顺序与相接看这里
   */
  starts;
  members;
  constructor(ast, host, columns, root, attachments) {
    super();
    this.ast = ast;
    this.host = host;
    this.root = root;
    this.attachments = attachments;
    this.T.copyFrom(host.T);
    this.mergeKey = host.mergeKey;
    if (host.addon)
      this.addon = { ...host.addon };
    host.addon = void 0;
    host.foldedInto = this;
    const graceColumns = [];
    const starts = /* @__PURE__ */ new Map();
    for (const column of columns) {
      const start = column[0].t.clone();
      const visible = [];
      for (const event of column) {
        event.foldedInto = this;
        starts.set(event, start);
        if (event.visual)
          visible.push(event);
      }
      if (visible.length > 0)
        graceColumns.push(visible);
    }
    this.graceColumns = graceColumns;
    this.graces = graceColumns.flat();
    this.starts = starts;
    this.members = ast.side === "pre" ? [...starts.keys(), host] : [host, ...starts.keys()];
  }
  mainMembers() {
    return [this.host];
  }
  /** 成员共享全局时间状态，按发声顺序固化 */
  onTimeState(state) {
    this.host.T.copyFrom(this.T);
    let offset = void 0;
    const hostAt = this.members.indexOf(this.host);
    for (const [index, member] of this.members.entries()) {
      const result = state.accidentals.at(index - hostAt, () => state.visit(member));
      if (member === this.host) {
        this.T.copyFrom(member.T);
        offset = result;
      }
    }
    return offset;
  }
  prepareHorizontal({ data: { host } }, line, context) {
    host.painter.prepareHorizontal?.(host, line, context);
  }
  /** 按最长声部的书写时长 × 1/4 借时，最多占宿主一半；前倚音借开头，后倚音借末尾。 */
  placeMembers() {
    const duration = this.playDuration ?? this.T;
    const written = new Fraction();
    const end = new Fraction();
    for (const [event, start] of this.starts) {
      end.copyFrom(start).add(event.T);
      if (end.compare(written) > 0)
        written.copyFrom(end);
    }
    const scale = new Fraction(1, 4);
    const steal = written.clone().mul(scale);
    const limit = duration.clone().divPow2();
    if (steal.compare(limit) > 0) {
      scale.copyFrom(limit).div(written);
      steal.copyFrom(limit);
    }
    this.host.playDuration = duration.clone().sub(steal);
    this.host.t.copyFrom(this.t);
    const base = this.t.clone();
    if (this.ast.side === "pre")
      this.host.t.add(steal);
    else
      base.add(this.host.playDuration);
    for (const [event, start] of this.starts) {
      event.t.copyFrom(start).mul(scale).add(base);
      event.playDuration = event.T.clone().mul(scale);
    }
  }
  emitPlayback(emitter) {
    for (const member of this.members)
      emitter.play(member);
  }
  /**
   * 倚音内容作为子域排成一个刚性块，块内的附件随它就位；块的成员是各倚音的主体
   * 各记谱法的倚音画法共用它，只决定块与宿主的相对位置
   */
  layoutGraces(context) {
    return context.layoutSubdomain(this, this.graceColumns.map((column) => column.map(context.hostOf)), this.root, this.attachments);
  }
  /**
   * 宿主留在轨道基线上，倚音整体抬到它的左上或右上角
   *
   * 倚音块含约束留白的宽度计入复合盒，因此左右邻居会被固有宽度推开，不会在空间紧张时被压穿。
   */
  prepareLayout(self, context) {
    const block = this.layoutGraces(context);
    const host = context.hostOf(this.host);
    host.addon = self.addon;
    self.addon = void 0;
    const hostWidth = context.prepareHost(host);
    const { box, ports } = self;
    const graceEm = this.ast.size * this.root.scale;
    const sideGap = graceEm * 0.2;
    const rise = graceEm * GRACE_RISE;
    const pre = this.ast.side === "pre";
    const shoulder = host.ports[SHOULDER_PORT]?.y ?? 0;
    const { w: blockWidth, h: blockHeight } = block.box;
    const graceTop = shoulder - rise - blockHeight;
    const hostBounds = getLayoutBounds(host);
    const lift = Math.max(0, -graceTop, -hostBounds.y);
    const graceX = pre ? 0 : hostWidth + sideGap;
    const hostOffset = {
      x: host.box.x + (pre ? blockWidth + sideGap : 0),
      y: lift
    };
    const blockOffset = { x: graceX, y: graceTop + lift };
    box.w = hostWidth + sideGap + blockWidth;
    box.h = lift + hostBounds.y + hostBounds.h;
    box.anchor = hostOffset.x + host.box.anchor;
    box.visualAxis = lift + host.box.visualAxis;
    composeHost(self, [{ host, ...hostOffset }, { host: block, ...blockOffset }]);
    ports[SHOULDER_PORT] ??= { x: box.anchor, y: hostOffset.y };
    const graces = block.members;
    const rhythmic = graces.filter((grace) => !grace.host.node.T.isZero());
    const near = pre ? rhythmic.at(-1) : rhythmic[0];
    const hookOrigin = near ? {
      x: blockOffset.x + near.x + near.host.box.anchor,
      y: blockOffset.y + Math.max(...graces.map((grace) => grace.y + grace.host.box.h))
    } : null;
    self.data = { host, block, hookOrigin };
  }
  paint({ box, data }, painter) {
    paintVisual(painter, data.host);
    for (const grace of data.block.members)
      paintVisual(painter, grace.host);
    const { hookOrigin } = data;
    if (!hookOrigin)
      return;
    const graceEm = this.ast.size * this.root.scale;
    const dir = this.ast.side === "pre" ? 1 : -1;
    painter.drawPath(HOOK_COMMANDS, { stroke: "#000", strokeWidth: Math.max(0.8, graceEm * HOOK_WIDTH) }, {
      x: box.x + hookOrigin.x,
      y: box.y + hookOrigin.y,
      scaleX: graceEm * dir,
      scaleY: graceEm
    });
  }
};

// node_modules/jpfun/dist/playback/event.js
function noteTarget(node) {
  const wrappers = /* @__PURE__ */ new Set();
  const members = noteMembers(node, wrappers);
  const [member] = members;
  const full = members.length === 1 && member.track === node.track && member.t.equals(node.t) && (member.playDuration ?? member.T).equals(node.playDuration ?? node.T) ? member : void 0;
  const sources = members.length > 1 ? new Set(members) : void 0;
  const owns = ({ origins }) => wrappers.has(origins.at(-1).node) || origins.some((entry) => sources ? sources.has(entry.node) : entry.node === member);
  return { node, members, wrappers, full, owns };
}
var EVENT_PRIORITY = {
  "time-signature": 0,
  "program-change": 1,
  "note-off": 2,
  "note-on": 3
};
function comparePlaybackEvents(left, right) {
  return left.at.compare(right.at) || EVENT_PRIORITY[left.kind] - EVENT_PRIORITY[right.kind];
}
function sameTrackAndPitch(a, b) {
  return a.track === b.track && a.midi === b.midi && a.percussion === b.percussion;
}
function emitNotes(trackOrder, notes, effects, context) {
  const canAbsorb = (from, to) => sameTrackAndPitch(from, to) && effects.get(to)?.transforms?.length === 0;
  const sounds = [];
  const groups = /* @__PURE__ */ new Map();
  for (const note of notes) {
    const { previous, transforms, next: following } = effects.get(note);
    if (previous && canAbsorb(previous, note))
      continue;
    let next = following;
    let end = note.end;
    let merged;
    while (next && canAbsorb(note, next)) {
      merged ??= [...note.sourceSpans];
      merged.push(...next.sourceSpans);
      end = next.end;
      next = effects.get(next).next;
    }
    const sourceSpans = merged ? Object.freeze(merged) : note.sourceSpans;
    if (!transforms?.length && !previous && !next) {
      sounds.push(merged ? { ...note, end, sourceSpans } : note);
      continue;
    }
    let parts = [{ ...note, start: note.start.clone(), end: end.clone(), sourceSpans }];
    for (const transform of transforms ?? [])
      parts = transform(context, parts) ?? parts;
    let startsHere = false;
    const group = [];
    for (const part of parts) {
      if (!Number.isFinite(part.start.toNumber()) || !Number.isFinite(part.end.toNumber()) || part.start.compare(note.start) < 0 || part.end.compare(end) > 0 || part.end.compare(part.start) <= 0) {
        throw new ErrorDiagnostic("E_PLAYBACK_TRANSFORM_RANGE", "\u58F0\u97F3\u5C55\u5F00\u5FC5\u987B\u4F4D\u4E8E\u539F\u97F3\u6BB5\u533A\u95F4\u5185\u4E14\u65F6\u503C\u4E3A\u6B63", note.sourceSpans[0]);
      }
      startsHere ||= part.start.equals(note.start);
      const sound = { ...part, start: part.start.clone(), end: part.end.clone() };
      if (previous || next) {
        group.push(Object.assign(sound, { id: sounds.length, sourceSpans: [...part.sourceSpans] }));
      }
      sounds.push(sound);
    }
    if (!startsHere) {
      throw new ErrorDiagnostic("E_PLAYBACK_TRANSFORM_RANGE", "\u58F0\u97F3\u5C55\u5F00\u5FC5\u987B\u4FDD\u6301\u539F\u97F3\u6BB5\u7684\u8D77\u70B9", note.sourceSpans[0]);
    }
    if (group.length)
      groups.set(note, { sounds: group, next });
  }
  const trackIds = /* @__PURE__ */ new Map();
  for (const sound of sounds)
    if (sound)
      trackIds.set(sound.track, -1);
  const order = /* @__PURE__ */ new Set([...trackOrder, ...trackIds.keys()]);
  const tracks = [...order].filter((track) => trackIds.has(track));
  tracks.forEach((track, id) => trackIds.set(track, id));
  for (const [note, first] of groups) {
    if (effects.get(note).previous)
      continue;
    let group = first;
    while (group.next) {
      const { start } = group.next;
      const next = groups.get(group.next);
      for (const tail of group.sounds) {
        if (!tail.end.equals(start))
          continue;
        const index = next.sounds.findIndex((head2) => head2.start.equals(start) && sameTrackAndPitch(tail, head2));
        if (index < 0)
          continue;
        const head = next.sounds[index];
        tail.end = head.end;
        tail.sourceSpans.push(...head.sourceSpans);
        next.sounds[index] = tail;
        sounds[head.id] = void 0;
      }
      group = next;
    }
  }
  const events = [];
  for (const [noteId, sound] of sounds.entries()) {
    if (!sound)
      continue;
    const { start, end, midi, velocity, percussion, sourceSpans } = sound;
    const track = trackIds.get(sound.track);
    events.push({ kind: "note-on", at: start.clone(), noteId, track, midi, velocity, ...percussion && { percussion }, sourceSpans }, { kind: "note-off", at: end.clone(), noteId, track, midi });
  }
  return { events, tracks, trackIds };
}

// node_modules/jpfun/dist/functions/gliss/index.js
function pitchOf({ node, full, wrappers }) {
  let candidate = full ?? node;
  if (full) {
    for (const wrapper of wrappers)
      if ("resolvedMidi" in wrapper)
        candidate = wrapper;
  }
  if (!("resolvedMidi" in candidate))
    return;
  return typeof candidate.resolvedMidi === "number" ? candidate : null;
}
function findPitch(columns, target, host) {
  const direct = pitchOf(target);
  if (direct !== void 0)
    return direct;
  let i = hostColumnIndex(columns, host) ?? columns.findIndex((column) => column.includes(host));
  for (i -= 1; i >= 0; i--) {
    for (const item of columns[i]) {
      if (item.track !== host.track)
        continue;
      const previous = pitchOf(noteTarget(item));
      if (previous !== void 0)
        return previous;
    }
  }
}
var GlissNode = class extends ASTFunctionNode {
  static def = {
    name: ["gliss"],
    description: "\u6ED1\u97F3\u8FDE\u7EBF",
    details: `~~~jpfun
1 -@a 5@b @gliss(a, b)
~~~
\u7AEF\u70B9\u53EF\u53D6\u8986\u76D6\u5B8C\u6574\u65F6\u503C\u7684\u552F\u4E00\u4E3B\u4F53\u97F3\u9AD8\uFF0C\u4E5F\u53EF\u6CBF\u540C\u8F68\u5411\u524D\u67E5\u627E\u3002\u64AD\u653E\u65F6\u4ECE\u8D77\u70B9\u97F3\u6BB5\u6309\u534A\u97F3\u9636\u79BB\u6563\u8FC7\u6E21\u81F3\u7EC8\u70B9\u97F3\u9AD8\u3002`,
    args: [
      { type: "label", default: null, description: "\u4E00\u4E2A\u7AEF\u70B9\u7684\u6807\u7B7E\uFF0C\u5148\u540E\u6309\u8C31\u9762\u65F6\u95F4\u786E\u5B9A" },
      { type: "label", default: null, description: "\u53E6\u4E00\u4E2A\u7AEF\u70B9\u7684\u6807\u7B7E" }
    ]
  };
  from;
  to;
  constructor(span, args, ctx, parent = null) {
    super(span, parent);
    [this.from, this.to] = this.getArgValue(args, ctx);
  }
  loweringEnter(ctx) {
    const from = ctx.getTemporalNodes(this.from).at(-1);
    const to = ctx.getTemporalNodes(this.to).at(-1);
    if (!from?.visual || !to?.visual) {
      ctx.diagnostics.push(Diagnostic.warning.UnresolvedEndpoint("gliss", this.sourceSpan));
      return [];
    }
    const attachment = new GlissAttachment(from, to, this.sourceSpan);
    ctx.addAttachment(attachment);
    ctx.deferFinalize((result) => attachment.finalize(result), 1);
    return [];
  }
  toString(source) {
    const from = this.from instanceof ASTFunctionNode ? this.from.label : void 0;
    const to = this.to instanceof ASTFunctionNode ? this.to.label : void 0;
    return from && to ? `@gliss(${from}, ${to})` : source.slice(this.sourceSpan.start, this.sourceSpan.end);
  }
};
function columnNode(node, line) {
  while (node.foldedInto?.visual && (!line || line.columnOf(node) < 0))
    node = node.foldedInto;
  return node;
}
var GlissAttachment = class {
  sourceSpan;
  kind = "gliss";
  layer = "foreground";
  endPoints;
  direction;
  constructor(from, to, sourceSpan) {
    this.sourceSpan = sourceSpan;
    this.endPoints = [from, to];
  }
  finalize({ columns, diagnostics }) {
    const [a, b] = this.endPoints;
    let fromHost = columnNode(a);
    let toHost = columnNode(b);
    if (fromHost.t.equals(toHost.t)) {
      throw new ErrorDiagnostic("E_GLISS_ORDER", "@gliss \u4E24\u4E2A\u7AEF\u70B9\u4E0D\u80FD\u4F4D\u4E8E\u540C\u4E00\u65F6\u523B", this.sourceSpan);
    }
    if (fromHost.t.compare(toHost.t) > 0) {
      this.endPoints = [b, a];
      [fromHost, toHost] = [toHost, fromHost];
    }
    const [endpoint, target] = this.endPoints;
    let source = noteTarget(endpoint);
    const sourcePitch = findPitch(columns, source, fromHost);
    const targetPitch = findPitch(columns, noteTarget(target), toHost);
    if (!sourcePitch || !targetPitch) {
      diagnostics.push(new WarningDiagnostic("W_GLISS_NO_PITCH", "@gliss \u7AEF\u70B9\u6CA1\u6709\u53EF\u7528\u97F3\u9AD8", this.sourceSpan));
      return;
    }
    this.direction = Math.sign(targetPitch.resolvedMidi - sourcePitch.resolvedMidi);
    while (source.full && source.node.foldedInto) {
      const parent = noteTarget(source.node.foldedInto);
      if (parent.full !== source.full)
        break;
      source = parent;
    }
    const playHost = source.node;
    const emit = playHost.emitPlayback;
    playHost.emitPlayback = (emitter) => {
      const first = emitter.notes.length;
      emit?.call(playHost, emitter);
      const targetMidi2 = targetPitch.resolvedMidi + emitter.stateAt(targetPitch).pitchShift;
      const { start: glissStart, end: glissEnd, notes, track } = emitter;
      const end = source.full?.noteRole === "sustain" ? first : notes.length;
      let group = source;
      for (let i = end - 1; i >= 0; i--) {
        const note = notes[i];
        if (note.track !== track)
          continue;
        if (i < first && group.node !== note.origins[0].node)
          group = noteTarget(note.origins[0].node);
        if (group.full && !group.owns(note))
          continue;
        if (!note.end.equals(glissEnd))
          return;
        emitter.transform(note, (_ctx, owned) => {
          const item = owned.at(-1);
          const startFrom = glissStart.compare(item.start) > 0 ? glissStart : item.start;
          const interval = targetMidi2 - item.midi;
          const steps = Math.abs(interval);
          if (item.end.compare(startFrom) <= 0 || steps <= 1)
            return;
          const dir = Math.sign(interval);
          const step = item.end.clone().sub(startFrom).div(steps);
          return [
            ...owned.slice(0, -1),
            ...Array.from({ length: steps }, (_, k) => ({
              ...item,
              start: k === 0 ? item.start.clone() : step.clone().mul(k).add(startFrom),
              end: step.clone().mul(k + 1).add(startFrom),
              midi: item.midi + k * dir
            }))
          ];
        });
        return;
      }
    };
  }
  /** 端点所在的行与时间列；不在同一排版域的不同时间列时为 undefined */
  locate(lines, lineOf) {
    const [endpoint, target] = this.endPoints;
    const fromLine = lines[lineOf(endpoint)];
    const toLine = lines[lineOf(target)];
    const fromNode = fromLine && columnNode(endpoint, fromLine);
    const toNode = toLine && columnNode(target, toLine);
    const start = fromNode ? fromLine.columnOf(fromNode) : -1;
    const end = toNode ? toLine.columnOf(toNode) : -1;
    if (!fromLine || !toLine || start < 0 || end < 0 || fromLine === toLine && end <= start)
      return;
    return { fromLine, toLine, fromNode, toNode, start, end };
  }
  /** 为箭头登记水平留白 */
  prepareHorizontal(lines, { lineOf, hostOf }) {
    const [endpoint, target] = this.endPoints;
    const located = this.locate(lines, lineOf);
    if (!located)
      throw new ErrorDiagnostic("E_GLISS_DOMAIN", "@gliss \u7684\u7AEF\u70B9\u5FC5\u987B\u4F4D\u4E8E\u540C\u4E00\u6392\u7248\u57DF\u7684\u4E0D\u540C\u65F6\u95F4\u5217", this.sourceSpan);
    const { fromLine, toLine, fromNode, toNode, start, end } = located;
    const from = hostOf(fromNode), to = hostOf(toNode);
    const span = Math.max(sizeOf(endpoint), sizeOf(target)) * 1.4;
    const right = from.box.w - from.box.anchor + span;
    if (fromLine === toLine) {
      reserveSpan(fromLine, fromNode, toNode, { width: right + to.box.anchor });
      return;
    }
    const lastCol = fromLine.columns.length - 1;
    if (start < lastCol) {
      const lastRight = Math.max(...fromLine.columns[lastCol].map((h) => h.box.w - h.box.anchor));
      reserveSpan(fromLine, fromNode, fromLine.columns[lastCol][0].node, { width: right - lastRight });
    } else {
      fromLine.registerHorizontalLayoutHook([fromNode, fromNode], (context) => padSide(context, start, fromNode, "R", right));
    }
    const left = to.box.anchor + span;
    const entry = toLine.trackRuns.get(target.track)?.find((item) => !item.node.T.isZero());
    if (entry && toLine.columnOf(entry.node) < end) {
      reserveSpan(toLine, entry.node, toNode, { width: left - entry.box.anchor });
    } else {
      toLine.registerHorizontalLayoutHook([toNode, toNode], (context) => padSide(context, end, toNode, "L", left));
    }
  }
  createGeometry(context) {
    const { line } = context;
    const [from, to] = this.endPoints.map(context.hostOf);
    const first = context.lineOf(from.node), last = context.lineOf(to.node);
    const size = Math.max(sizeOf(from.node), sizeOf(to.node));
    const gap = size * 0.12;
    const dy = from.node.track === to.node.track ? (this.direction ?? 0) * size * 0.24 : 0;
    const start = { x: from.box.x + from.box.w + gap, y: from.box.y + from.box.visualAxis + dy };
    const end = {
      x: to.box.x - gap,
      y: from.node.track === to.node.track && this.direction === void 0 && first === last ? start.y : to.box.y + to.box.visualAxis - dy
    };
    const pairs = [[start, end, first]];
    if (first !== last) {
      const end1X = Math.max(start.x + size, context.lineSpan(first, from.node.track).right);
      const start2X = Math.min(end.x - size, context.lineSpan(last, to.node.track).left);
      const w1 = end1X - start.x;
      const cut = context.scratch(this, () => dy * (1 - 2 * w1 / (w1 + end.x - start2X)));
      pairs[0] = [start, { x: end1X, y: start.y - dy + cut }, first];
      pairs.push([{ x: start2X, y: end.y + dy + cut }, end, last]);
    } else if (end.x <= start.x) {
      throw new ErrorDiagnostic("E_GLISS_SPACE", "@gliss \u7684\u7AEF\u70B9\u4E4B\u95F4\u6CA1\u6709\u53EF\u7528\u7684\u6C34\u5E73\u7ED8\u5236\u7A7A\u95F4", this.sourceSpan);
    }
    const strokeWidth = size * 0.05;
    const commands = [];
    const regions = pairs.flatMap(([s, e, at], i) => {
      if (at !== line)
        return [];
      const part = [{ op: "M", ...s }, { op: "L", ...e }];
      if (i === pairs.length - 1) {
        const angle = Math.atan2(e.y - s.y, e.x - s.x);
        const length = Math.min(size * 0.3, Math.hypot(e.x - s.x, e.y - s.y) * 0.35);
        const wing = (offset) => ({
          x: e.x - length * Math.cos(angle + offset),
          y: e.y - length * Math.sin(angle + offset)
        });
        part.push({ op: "M", ...wing(-Math.PI / 6) }, { op: "L", ...e }, { op: "L", ...wing(Math.PI / 6) });
      }
      commands.push(...part);
      const bounds = pathBounds(part);
      return [{
        x: bounds.x - strokeWidth / 2,
        y: bounds.y - strokeWidth / 2,
        w: bounds.w + strokeWidth,
        h: bounds.h + strokeWidth
      }];
    });
    return {
      regions,
      paint: (painter) => {
        painter.drawPath(commands, { fill: "none", stroke: "#000", strokeWidth });
      }
    };
  }
};

// node_modules/jpfun/dist/functions/slide/index.js
var SlideNode = class extends ASTFunctionNode {
  static def = {
    name: ["slide"],
    description: "\u6ED1\u5165\u6216\u6ED1\u51FA\u8BB0\u53F7",
    details: `~~~jpfun
@slide(5, side=pre, direction=up)
~~~
\u4EC5\u7ED8\u5236\uFF0C\u4E0D\u6539\u53D8\u65F6\u503C\u548C\u64AD\u653E\u3002pre \u4FEE\u9970\u5185\u5BB9\u9996\u7AEF\uFF0Cpost \u4FEE\u9970\u672B\u7AEF\uFF1Bup/down \u8868\u793A\u968F\u65F6\u95F4\u4E0A\u884C/\u4E0B\u884C\u3002`,
    args: [
      { type: "content", default: null, description: "\u88AB\u4FEE\u9970\u7684\u5185\u5BB9" },
      { name: "side", type: "string", default: "pre", description: "pre \u6ED1\u5165\uFF0Cpost \u6ED1\u51FA" },
      { name: "direction", type: "string", default: "up", description: "up \u4E0A\u884C\uFF0Cdown \u4E0B\u884C" }
    ]
  };
  content;
  side;
  direction;
  get children() {
    return [this.content];
  }
  labelable() {
    return ASTFunctionNode.findLabelable(this.content);
  }
  constructor(span, args, ctx, parent = null) {
    super(span, parent);
    const [content, side, direction] = this.getArgValue(args, ctx);
    if (side !== "pre" && side !== "post")
      throw new ErrorDiagnostic("E_SLIDE_SIDE", "@slide \u7684 side \u5FC5\u987B\u662F pre \u6216 post", span);
    if (direction !== "up" && direction !== "down")
      throw new ErrorDiagnostic("E_SLIDE_DIRECTION", "@slide \u7684 direction \u5FC5\u987B\u662F up \u6216 down", span);
    this.content = content;
    this.side = side;
    this.direction = direction;
    content.parent = this;
  }
  loweringEnter(ctx) {
    const pre = this.side === "pre";
    const group = {
      // 只保留首端或末端，不收集整段内容
      onTemporal(node) {
        if (node.visual && (!pre || !group.host))
          group.host = node;
      }
    };
    ctx.beginLoweringGroup(this, group);
    return [];
  }
  loweringExit(ctx) {
    const { host } = ctx.endLoweringGroup(this);
    if (!host)
      throw new ErrorDiagnostic("E_SLIDE_CONTENT", "@slide \u7684\u5185\u5BB9\u5FC5\u987B\u5305\u542B\u53EF\u7ED8\u5236\u5BF9\u8C61", this.sourceSpan);
    ctx.addAttachment(new SlideAttachment(host, this));
    return [];
  }
  toString(source) {
    return `@slide(${this.content.toString(source)}, side=${this.side}, direction=${this.direction})`;
  }
};
function slideLength(host) {
  const size = sizeOf(host.node);
  return Math.max(size * 0.25, host.box.visualAxis - (host.ports["shoulder"]?.y ?? 0) + size * 0.1);
}
var SlideAttachment = class {
  owner;
  kind = "slide";
  layer = "foreground";
  endPoints;
  get sourceSpan() {
    return this.owner.sourceSpan;
  }
  constructor(node, owner) {
    this.owner = owner;
    this.endPoints = [node];
  }
  /**
   * 为滑音线留出横向空间：宿主这一侧的占用至少容下线长，重复记号不累加，墨迹盒保持不变；
   * 线高出数字的部分不推开上方的邻居，报为墨迹，只让包住宿主的框容下它
   */
  reserve(host) {
    const { box } = host;
    const side = this.owner.side === "pre" ? "left" : "right";
    const inset = side === "left" ? box.anchor : box.w - box.anchor;
    reserveHost(host, { [side]: inset + slideLength(host) + sizeOf(host.node) * 0.22 });
    return this.shape(host, { x: 0, y: 0 }).region;
  }
  createGeometry({ hostOf }) {
    const host = hostOf(this.endPoints[0]);
    const { commands, strokeWidth, region } = this.shape(host, host.box);
    return {
      regions: [region],
      paint(painter) {
        painter.drawPath(commands, { fill: "none", stroke: "#000", strokeWidth });
      }
    };
  }
  /** 线与它的区域，origin 是宿主墨迹盒的左上角：预留时取原点，得到相对墨迹盒的墨迹 */
  shape(host, origin) {
    const { owner } = this;
    const size = sizeOf(host.node);
    const pre = owner.side === "pre";
    const length = slideLength(host);
    const up = owner.direction === "up";
    const bottom = origin.y + host.box.visualAxis;
    const left = pre ? origin.x - size * 0.12 - length : origin.x + host.box.w + size * 0.12;
    const start = { x: left, y: up ? bottom : bottom - length };
    const end = { x: left + length, y: up ? bottom - length : bottom };
    const angle = up ? -Math.PI / 4 : Math.PI / 4;
    const wing = (offset) => ({
      x: end.x - size * 0.25 * Math.cos(angle + offset),
      y: end.y - size * 0.25 * Math.sin(angle + offset)
    });
    const commands = [
      { op: "M", ...start },
      { op: "L", ...end },
      { op: "M", ...wing(-Math.PI / 6) },
      { op: "L", ...end },
      { op: "L", ...wing(Math.PI / 6) }
    ];
    const strokeWidth = size * 0.05;
    const bounds = pathBounds(commands);
    const region = {
      x: bounds.x - strokeWidth / 2,
      y: bounds.y - strokeWidth / 2,
      w: bounds.w + strokeWidth,
      h: bounds.h + strokeWidth
    };
    return { commands, strokeWidth, region };
  }
};

// node_modules/jpfun/dist/render/text.js
var DEFAULT_TEXT_FONT = "sans-serif";
var JIANPU_NUMBER_FONT = "Arial, 'Century Schoolbook', 'Palatino Linotype', Cambria, 'Cascadia Mono', monospace";
var STYLE_BOLD = 1;
var STYLE_ITALIC = 2;
var STYLE_UNDERLINE = 4;
var STYLE_SUP = 8;
function appendRun(runs, text, mask) {
  const last = runs.at(-1);
  if (last && last.mask === mask)
    last.text += text;
  else
    runs.push({ text, mask });
}
function scanMarkdown(source, onChar, escapable = "\\*_^") {
  let mask = 0;
  for (let i = 0; i < source.length; i++) {
    const start = i;
    const ch = String.fromCodePoint(source.codePointAt(i));
    i += ch.length - 1;
    if (ch === "\\" && i + 1 < source.length && escapable.includes(source[i + 1])) {
      onChar(source[++i], mask, true, start, i + 1);
      continue;
    }
    if (ch === "*") {
      mask ^= source[i + 1] === "*" ? (i++, STYLE_BOLD) : STYLE_ITALIC;
      continue;
    }
    if (ch === "_") {
      mask ^= STYLE_UNDERLINE;
      continue;
    }
    if (ch === "^") {
      mask ^= STYLE_SUP;
      continue;
    }
    onChar(ch, mask, false, start, i + 1);
  }
}
function parseRichText(source) {
  const lines = [[]];
  scanMarkdown(source, (ch, mask) => {
    if (ch === "\n")
      lines.push([]);
    else
      appendRun(lines.at(-1), ch, mask);
  });
  return lines;
}
function markdownToggles(maskDiff) {
  return (maskDiff & STYLE_BOLD ? "**" : "") + (maskDiff & STYLE_ITALIC ? "*" : "") + (maskDiff & STYLE_UNDERLINE ? "_" : "") + (maskDiff & STYLE_SUP ? "^" : "");
}
var SUP_SCALE = 0.7;
var SUP_SHIFT = 0.35;
function prepareRichLine(source, baseStyle, measurer) {
  const runs = [];
  if (typeof source === "string")
    scanMarkdown(source, (ch, mask) => appendRun(runs, ch, mask));
  else
    runs.push(...source);
  let totalW = 0;
  let lineMetrics;
  const forceLeft = runs.length > 1 && baseStyle.textAlign && baseStyle.textAlign !== "left";
  const preparedRuns = runs.map((run) => {
    const style = !forceLeft && (run.mask & (STYLE_BOLD | STYLE_ITALIC | STYLE_SUP)) === 0 ? baseStyle : {
      ...baseStyle,
      ...forceLeft ? { textAlign: "left" } : {},
      ...run.mask & STYLE_SUP ? { fontSize: baseStyle.fontSize * SUP_SCALE } : {},
      ...run.mask & STYLE_BOLD ? { fontWeight: "bold" } : {},
      ...run.mask & STYLE_ITALIC ? { fontStyle: "italic" } : {}
    };
    const metrics = measurer.measureText(run.text, style);
    if ((run.mask & STYLE_SUP) === 0)
      lineMetrics ??= metrics;
    totalW += metrics.w;
    return { ...run, style, w: metrics.w };
  });
  lineMetrics ??= measurer.measureText("", baseStyle);
  return {
    runs: preparedRuns,
    style: baseStyle,
    w: runs.length ? totalW : lineMetrics.w,
    h: lineMetrics.h,
    baseline: lineMetrics.baseline
  };
}
function paintRichLine(painter, line, x, baselineY) {
  const { runs, style: baseStyle, w } = line;
  const { textAlign } = baseStyle;
  const leftX = textAlign === "center" ? x - w / 2 : textAlign === "right" ? x - w : x;
  const runY = (mask) => mask & STYLE_SUP ? baselineY - baseStyle.fontSize * SUP_SHIFT : baselineY;
  let cursorX = leftX;
  for (const run of runs) {
    painter.drawText(run.text, runs.length === 1 ? x : cursorX, runY(run.mask), run.style);
    cursorX += run.w;
  }
  for (let i = 0, cursor = leftX; i < runs.length; ) {
    const { mask, style, w: runW } = runs[i++];
    if (!(mask & STYLE_UNDERLINE)) {
      cursor += runW;
      continue;
    }
    let endX = cursor + runW;
    while (i < runs.length && (runs[i].mask & (STYLE_UNDERLINE | STYLE_SUP)) === (mask & (STYLE_UNDERLINE | STYLE_SUP))) {
      endX += runs[i++].w;
    }
    const h = Math.max(1, style.fontSize * 0.06);
    const y = runY(mask) + style.fontSize * 0.12;
    painter.drawRect(cursor, y - h / 2, endX - cursor, h, {
      fill: baseStyle.fill ?? "#000"
    });
    cursor = endX;
  }
}
var DefaultTextMeasurer = class {
  measureText(text, style) {
    const size = style.fontSize;
    const monospaced = style.fontFamily?.toLowerCase().includes("mono") ?? false;
    let units = 0;
    for (const char of text) {
      units += char.charCodeAt(0) > 127 ? 1 : monospaced ? 0.62 : 0.58;
    }
    return {
      w: Math.max(units * size, size * 0.25),
      h: size,
      baseline: size * 0.8
    };
  }
};
var defaultTextMeasurer = Object.freeze(new DefaultTextMeasurer());

// node_modules/jpfun/dist/parser/parse-utils/string-utils.js
function findClosingQuote(source, quotePos, end) {
  for (let i = quotePos + 1; i < end; i++) {
    if (source[i] === "\\")
      i++;
    else if (source[i] === '"')
      return i;
  }
  return -1;
}
function isQuotedString(source, start = 0, end = source.length) {
  return source[start] === '"' && findClosingQuote(source, start, end) === end - 1;
}
function parseString(source) {
  const quoted = isQuotedString(source);
  const raw = quoted ? source.slice(1, -1) : source;
  let diagnostic;
  const text = raw.replace(/\\(u.{0,4}|.)/gs, (escape, body, offset) => {
    if (body === '"' || body === "\\")
      return body;
    if (body[0] !== "u")
      return escape;
    if (!/^u[0-9a-f]{4}$/i.test(body)) {
      const start = offset + (quoted ? 1 : 0);
      diagnostic ??= Diagnostic.warning.InvalidUnicodeEscape({ start, end: start + escape.length });
      return escape;
    }
    return String.fromCharCode(Number.parseInt(body.slice(1), 16));
  });
  return diagnostic ?? text;
}
function quoteSourceString(value) {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

// node_modules/jpfun/dist/parser/preprocess.js
var CHAR_LF = 10;
var CHAR_CR = 13;
var CHAR_TAB = 9;
var CHAR_VTAB = 11;
var CHAR_FF = 12;
var CHAR_SPACE = 32;
var CHAR_NBSP = 160;
var CHAR_OGHAM_SPACE_MARK = 5760;
var CHAR_NARROW_NO_BREAK_SPACE = 8239;
var CHAR_MEDIUM_MATHEMATICAL_SPACE = 8287;
var CHAR_IDEOGRAPHIC_SPACE = 12288;
var CHAR_BOM = 65279;
var CHAR_QUOTE_DOUBLE = 34;
var CHAR_BACKSLASH = 92;
var CHAR_PERCENT = 37;
function isNonLineWhitespace(ch) {
  if (ch === CHAR_SPACE || ch === CHAR_TAB || ch === CHAR_VTAB || ch === CHAR_FF)
    return true;
  if (ch < 128)
    return false;
  return ch === CHAR_NBSP || ch === CHAR_OGHAM_SPACE_MARK || ch >= 8192 && ch <= 8202 || // \u2000..\u200A：En/Em Quad、En/Em/Three-Per-Em/Four-Per-Em/Six-Per-Em/Figure/Punctuation/Thin/Hair Space
  ch === CHAR_NARROW_NO_BREAK_SPACE || ch === CHAR_MEDIUM_MATHEMATICAL_SPACE || ch === CHAR_IDEOGRAPHIC_SPACE || ch === CHAR_BOM;
}
function preprocessSource(source) {
  const sourceLength = source.length;
  const lineStarts = [0];
  const commentSpans = [];
  const replaceRanges = [];
  const pushReplaceRange = (start, end) => {
    if (start >= end)
      return;
    const n = replaceRanges.length;
    if (n >= 2 && start <= replaceRanges[n - 1]) {
      if (end > replaceRanges[n - 1])
        replaceRanges[n - 1] = end;
      return;
    }
    replaceRanges.push(start, end);
  };
  let quoteEnd = -1;
  let noPairedQuoteAfter = false;
  for (let i = 0; i < sourceLength; ) {
    const lineStart = i;
    let commentStart = -1;
    for (; i < sourceLength; i++) {
      const ch = source.charCodeAt(i);
      if (ch === CHAR_CR || ch === CHAR_LF)
        break;
      if (i <= quoteEnd || commentStart >= 0)
        continue;
      if (ch === CHAR_PERCENT) {
        commentStart = i;
      } else if (ch === CHAR_QUOTE_DOUBLE && !noPairedQuoteAfter) {
        quoteEnd = findClosingQuote(source, i, sourceLength);
        noPairedQuoteAfter = quoteEnd < 0;
      }
    }
    let contentEnd = commentStart >= 0 ? commentStart : i;
    while (contentEnd > lineStart && isNonLineWhitespace(source.charCodeAt(contentEnd - 1)))
      contentEnd--;
    let slashStart = contentEnd;
    while (slashStart > lineStart && source.charCodeAt(slashStart - 1) === CHAR_BACKSLASH)
      slashStart--;
    for (let p = slashStart; p < contentEnd; p += 2)
      pushReplaceRange(p, p + 1);
    if (commentStart >= 0) {
      pushReplaceRange(commentStart, i);
      commentSpans.push({ start: commentStart, end: i });
    }
    if (i === sourceLength)
      break;
    const newlineWidth = source.charCodeAt(i) === CHAR_CR && source.charCodeAt(i + 1) === CHAR_LF ? 2 : 1;
    const commentOnly = commentStart >= 0 && contentEnd === lineStart;
    if (commentOnly || (contentEnd - slashStart) % 2 === 1)
      pushReplaceRange(i, i + newlineWidth);
    else if (i > quoteEnd && newlineWidth === 2)
      pushReplaceRange(i, i + 1);
    i += newlineWidth;
    lineStarts.push(i);
  }
  if (replaceRanges.length === 0)
    return { maskedSource: source, lineStarts, commentSpans };
  const chunks = [];
  let lastCopyStart = 0;
  for (let i = 0; i < replaceRanges.length; i += 2) {
    const start = replaceRanges[i];
    const end = replaceRanges[i + 1];
    if (lastCopyStart < start)
      chunks.push(source.slice(lastCopyStart, start));
    chunks.push(" ".repeat(end - start));
    lastCopyStart = end;
  }
  if (lastCopyStart < sourceLength)
    chunks.push(source.slice(lastCopyStart));
  return { maskedSource: chunks.join(""), lineStarts, commentSpans };
}

// node_modules/jpfun/dist/parser/parse-utils/call-utils.js
var CALL_NAME_CHAR_RE = /[\w./|$-]/;
function readCall(source, atPos, end) {
  let i = atPos + 1;
  while (i < end && CALL_NAME_CHAR_RE.test(source[i]))
    i++;
  const name = source.slice(atPos + 1, i);
  if (!name)
    return null;
  if (i >= end || source[i] !== "(")
    return null;
  const openPos = i;
  let parenDepth = 1;
  let braceDepth = 0;
  const argInfo = [];
  let lastCommaPos = openPos + 1;
  let equals = -1;
  const pushArg = (end2, commaPos) => {
    const span = trimRange(source, lastCommaPos, end2);
    if (commaPos === void 0 && span.start >= span.end)
      return;
    const named = equals > span.start;
    argInfo.push({
      span,
      valueSpan: named ? trimRange(source, equals + 1, span.end) : span,
      nameSpan: named ? trimRange(source, span.start, equals) : void 0,
      equalsSpan: named ? { start: equals, end: equals + 1 } : void 0,
      commaSpan: commaPos === void 0 ? void 0 : { start: commaPos, end: commaPos + 1 }
    });
  };
  const callInfo = (end2, closeParenSpan) => ({
    name,
    span: { start: atPos, end: end2 },
    nameSpan: { start: atPos, end: openPos },
    openParenSpan: { start: openPos, end: openPos + 1 },
    closeParenSpan,
    args: argInfo
  });
  for (i++; i < end; i++) {
    const ch = source[i];
    if (ch === '"') {
      const q = findClosingQuote(source, i, end);
      if (q >= 0)
        i = q;
    } else if (ch === "{")
      braceDepth++;
    else if (ch === "}")
      braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === "(" && braceDepth === 0)
      parenDepth++;
    else if (ch === ")" && braceDepth === 0) {
      if (--parenDepth)
        continue;
      pushArg(i);
      return callInfo(i + 1, { start: i, end: i + 1 });
    } else if (ch === "," && parenDepth === 1 && braceDepth === 0) {
      pushArg(i, i);
      lastCommaPos = i + 1;
      equals = -1;
    } else if (ch === "=" && equals === -1 && parenDepth === 1 && braceDepth === 0) {
      if (i + 1 < end && source[i + 1] === "=")
        i++;
      else if (!"!<>".includes(source[i - 1]))
        equals = i;
    }
  }
  pushArg(end);
  return callInfo(end);
}
function checkCall(call, collect) {
  if (!call.closeParenSpan)
    report(Diagnostic.error.UnterminatedCall(call.name, call.span), collect);
  let named = false;
  for (const arg of call.args) {
    if (arg.nameSpan)
      named = true;
    else if (named && (call.closeParenSpan || arg.commaSpan))
      report(Diagnostic.error.PosAfterNamedArg(call.name, arg.span), collect);
  }
}
function report(error, collect) {
  if (!collect)
    throw error;
  collect.push(error);
}
function callArgName(source, arg) {
  const span = arg?.nameSpan;
  return span && source.slice(span.start, span.end).toLowerCase();
}
var SPACE_RE = /\s/;
function trimRange(source, start, end) {
  let s = start;
  let e = end;
  while (s < e && SPACE_RE.test(source[s]))
    s += 1;
  while (e > s && SPACE_RE.test(source[e - 1]))
    e -= 1;
  return { start: s, end: e };
}
function findRightParen(source, start, end) {
  let parenDepth = 1;
  for (let i = start; i < end; i++) {
    const ch = source[i];
    if (ch === '"') {
      const q = findClosingQuote(source, i, end);
      if (q >= 0)
        i = q;
    } else if (ch === "(")
      parenDepth++;
    else if (ch === ")" && --parenDepth === 0)
      return i;
  }
  return -1;
}

// node_modules/jpfun/dist/parser/parse-utils/brace-utils.js
function readBrace(source, lBracePos, end) {
  let depth = 1;
  for (let i = lBracePos + 1; i < end; i++) {
    const ch = source[i];
    if (ch === '"') {
      const q = findClosingQuote(source, i, end);
      if (q >= 0)
        i = q;
    } else if (ch === "{")
      depth++;
    else if (ch === "}" && --depth === 0)
      return i;
  }
  return -1;
}

// node_modules/jpfun/dist/parser/parse-utils/label-utils.js
var LABEL_STOP_RE = /\s|\(|\)|\{|\}|,/;
function readLabel(source, at, end) {
  let i = at + 1;
  while (i < end && !LABEL_STOP_RE.test(source[i]))
    i++;
  if (i <= at + 1)
    return null;
  return {
    label: source.slice(at + 1, i),
    next: i
  };
}

// node_modules/jpfun/dist/parser/parse-utils/length-utils.js
var LENGTH_RE = /^(\S+?)(em|px)?$/i;
var decimal = new Intl.NumberFormat("en-US", { useGrouping: false, maximumSignificantDigits: 17 });
function parseLength(value) {
  const match = LENGTH_RE.exec(value);
  if (!match)
    return null;
  const num = Number(match[1]) + 0;
  if (!Number.isFinite(num))
    return null;
  return match[2]?.toLowerCase() === "em" ? { px: 0, em: num } : { px: num, em: 0 };
}
function formatLength({ px: px2, em }) {
  if (!em)
    return `${decimal.format(px2 || 0)}px`;
  const e = `${decimal.format(em)}em`;
  if (!px2)
    return e;
  return `${e} ${px2 > 0 ? "+" : "-"} ${decimal.format(Math.abs(px2))}px`;
}

// node_modules/jpfun/dist/parser/evalExpr.js
function isContentValue(value) {
  return value?.kind === "content";
}
var IDENT_RE = /^(?!__proto__$)[A-Za-z_]\w*$/;
function typeOf(value) {
  return typeof value?.evaluate === "function" ? "function" : isContentValue(value) ? "content" : typeof value?.px === "number" ? "length" : typeof value;
}
var LEVELS = [["||"], ["&&"], ["==", "!="], ["<=", ">=", "<", ">"], ["+", "-"], ["*", "/"]];
var OPERATORS = [...LEVELS.flat(), "!"];
var WORD_RE = /[\w.]/;
var SPACE_RE2 = /\s/;
function wordEnd(source, at, end) {
  while (at < end && WORD_RE.test(source[at]))
    at++;
  return at;
}
function readAt(source, at, end) {
  const nameEnd = wordEnd(source, at + 1, end);
  return nameEnd === at + 1 || nameEnd < end && source[nameEnd] === "(" ? readCall(source, at, end) : nameEnd;
}
function parseWord(word) {
  if (word === "true" || word === "false")
    return word === "true";
  if (!/^\.?\d/.test(word))
    return void 0;
  const value = Number(word);
  return Number.isNaN(value) ? parseLength(word) : value;
}
var OPS = {
  "||": (x, y) => x || y,
  "&&": (x, y) => x && y,
  "==": (x, y) => x === y,
  "!=": (x, y) => x !== y,
  "<": (x, y) => x < y,
  "<=": (x, y) => x <= y,
  ">": (x, y) => x > y,
  ">=": (x, y) => x >= y,
  "+": (x, y) => x + y,
  "-": (x, y) => x - y,
  "*": (x, y) => x * y,
  "/": (x, y) => x / y
};
var TEXT_TYPES = ["string", "number", "boolean", "length"];
function evalExpr(ctx, span) {
  const source = ctx.source, end = span.end;
  let pos = span.start;
  let skip = 0;
  const space = () => {
    while (pos < end && SPACE_RE2.test(source[pos]))
      pos++;
  };
  const unexpected = (at = pos) => {
    const to = Math.max(wordEnd(source, at, end), at + 1);
    return Diagnostic.error.ExprSyntax(source.slice(at, to), { start: at, end: to });
  };
  const binary = (level) => {
    if (level === LEVELS.length)
      return unary();
    space();
    const start = pos;
    let left = binary(level + 1);
    for (; ; ) {
      space();
      const op = LEVELS[level].find((op2) => pos + op2.length <= end && source.startsWith(op2, pos));
      if (!op)
        return left;
      pos += op.length;
      const lazy = !skip && (op === "||" || op === "&&") && left !== (op === "&&");
      if (lazy)
        skip++;
      const right = binary(level + 1);
      if (lazy)
        skip--;
      if (lazy && typeof left !== "boolean")
        throw Diagnostic.error.OperandType(op, typeOf(left), { start, end: pos });
      if (!lazy && !skip)
        left = operate(op, left, right, { start, end: pos }, ctx);
    }
  };
  const unary = () => {
    space();
    const start = pos, ch = source[pos];
    if (pos >= end || ch !== "!" && ch !== "-" && ch !== "+")
      return primary();
    pos++;
    const value2 = unary();
    if (skip)
      return value2;
    const type = typeOf(value2);
    if (ch === "!" ? type === "boolean" : type === "number" || type === "length")
      return ch === "!" ? !value2 : ch === "+" ? value2 : type === "number" ? -value2 : { px: -value2.px || 0, em: -value2.em || 0 };
    throw Diagnostic.error.OperandType(ch, type, { start, end: pos });
  };
  const primary = () => {
    const start = pos, ch = source[pos];
    if (pos >= end || ch === ")")
      throw Diagnostic.error.ExprIncomplete(pos >= end ? span : { start, end: start + 1 });
    if (ch === "(") {
      pos++;
      const value3 = binary(0);
      space();
      if (pos >= end)
        throw Diagnostic.error.ExprIncomplete({ start, end: start + 1 });
      if (source[pos] !== ")")
        throw unexpected();
      pos++;
      return value3;
    }
    if (ch === '"') {
      const close = findClosingQuote(source, pos, end);
      if (close < 0)
        throw Diagnostic.error.ExprIncomplete({ start, end: start + 1 });
      pos = close + 1;
      return ctx.parseText({ start, end: pos });
    }
    if (ch === "{") {
      const close = readBrace(source, pos, end);
      if (close < 0)
        throw Diagnostic.error.ExprIncomplete({ start, end: start + 1 });
      pos = close + 1;
      return ctx.quote({ start: start + 1, end: close });
    }
    if (ch === "@") {
      const read2 = readAt(source, pos, end);
      if (read2 === null)
        throw unexpected();
      if (typeof read2 !== "number") {
        checkCall(read2);
        pos = read2.span.end;
        return skip ? void 0 : invoke(ctx, read2, false);
      }
      pos = read2;
      if (skip)
        return void 0;
      const name = source.slice(start + 1, pos);
      const value3 = getVariable(ctx, name) ?? ctx.functions.get(name.toLowerCase());
      if (value3 === void 0)
        throw Diagnostic.error.UndefinedName(name, { start, end: pos });
      return value3;
    }
    pos = wordEnd(source, pos, end);
    const word = source.slice(start, pos), value2 = parseWord(word);
    if (value2 === void 0)
      throw unexpected(start);
    if (value2 === null)
      throw Diagnostic.error.InvalidLength(word, { start, end: pos });
    if (value2 === Infinity)
      throw Diagnostic.error.InvalidResult({ start, end: pos });
    return value2;
  };
  const value = binary(0);
  space();
  if (pos < end)
    throw unexpected();
  return value;
}
function operate(op, a, b, span, ctx) {
  const ta = typeOf(a), tb = typeOf(b), f = OPS[op];
  const logic = op === "&&" || op === "||", equal = op === "==" || op === "!=";
  const finite = (x) => {
    if (typeof x === "number" && !Number.isFinite(x))
      throw Diagnostic.error.InvalidResult(span);
    return x;
  };
  const norm = (x) => finite(x) || 0;
  if (ta === "boolean" && tb === "boolean" && (logic || equal))
    return f(a, b);
  if (ta === "string" && tb === "string" && equal)
    return f(a, b);
  if (ta === "number" && tb === "number" && !logic)
    return finite(f(a, b));
  if (ta === "length" && tb === "length" && !logic && op !== "*") {
    return op === "+" || op === "-" ? { px: norm(f(a.px, b.px)), em: norm(f(a.em, b.em)) } : finite(f(ctx.length2px(a), ctx.length2px(b)));
  }
  if (ta === "length" && tb === "number" && (op === "*" || op === "/"))
    return { px: norm(f(a.px, b)), em: norm(f(a.em, b)) };
  if (ta === "number" && tb === "length" && op === "*")
    return { px: norm(a * b.px), em: norm(a * b.em) };
  if (op === "+" && (ta === "string" || tb === "string") && TEXT_TYPES.includes(ta) && TEXT_TYPES.includes(tb))
    return toText(a) + toText(b);
  throw Diagnostic.error.OperandType(op, `${ta}, ${tb}`, span);
}
function toText(value) {
  return typeof value?.px === "number" ? formatLength(value) : String(value);
}
function getVariable(ctx, name) {
  name = name.toLowerCase();
  const setting = resolveSetting(ctx.functions, name);
  if (setting)
    name = setting[0];
  const value = Object.hasOwn(ctx.variables, name) ? ctx.variables[name] : setting?.[1].default;
  return name === "fontsize" && typeof value === "number" ? { px: value, em: 0 } : value ?? void 0;
}
function evalArg(ctx, span, type, required) {
  let value;
  try {
    value = evalExpr(ctx, span);
  } catch (e) {
    return ctx.skipArg(isStackOverflow(e) ? Diagnostic.error.ExpansionTooDeep(span) : e, required);
  }
  if (type === "any")
    return value;
  const t = typeOf(value);
  if (t !== type)
    return ctx.skipArg(Diagnostic.error.ValueType(ctx.source.slice(span.start, span.end), t, type, span), required);
  return value;
}
function invoke(ctx, call, inScore) {
  const name = call.name.toLowerCase();
  const target = ctx.functions.get(name) ?? getVariable(ctx, name);
  if (inScore && target?.def && target.parse)
    return target.parse(ctx, call);
  let value;
  if (typeof target?.evaluate === "function")
    value = target.evaluate(ctx, call);
  else if (isContentValue(target)) {
    ctx.resolveArgs({ args: [] }, call);
    value = target;
  } else {
    const kind = target === void 0 ? "UnknownFunction" : "NotAFunction";
    if (!inScore || ctx.variables.strict)
      throw Diagnostic.error[kind](call.name, call.span);
    ctx.diagnostics.push(Diagnostic.warning[kind](call.name, call.span));
  }
  if (!inScore)
    return value;
  if (isContentValue(value))
    return ctx.expandContent(value, call.span, true, false);
  if (value !== void 0)
    ctx.diagnostics.push(Diagnostic.warning.UnusedValue(typeOf(value), call.span));
  return new ASTFunctionNode(call.span, null);
}

// node_modules/jpfun/dist/parser/parserContext.js
var VAR_REF_PREFIX_RE = /^@[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*/;
var DEFAULT_FONT_SIZE = 18;
var DEFAULT_NUMBER_WEIGHT = 700;
var MAX_STEPS = 1e5;
var ParserContext = class _ParserContext {
  /** 系统变量，供 `@set` 读取；只读常量，每个文档的取值在 variables 里 */
  static systemVariables = Object.freeze({
    fontsize: Object.freeze({
      type: "length",
      default: DEFAULT_FONT_SIZE,
      description: "\u57FA\u51C6\u5B57\u53F7\uFF0C\u4E5F\u662F `em` \u957F\u5EA6\u7684\u6362\u7B97\u57FA\u51C6"
    }),
    font: Object.freeze({
      type: "string",
      default: DEFAULT_TEXT_FONT,
      description: "\u666E\u901A\u6587\u5B57\u5B57\u4F53"
    }),
    numberfont: Object.freeze({
      type: "string",
      default: JIANPU_NUMBER_FONT,
      description: "\u97F3\u7B26\u53CA\u540C\u7C7B\u8C31\u9762\u6570\u5B57\u5B57\u4F53"
    }),
    numberweight: Object.freeze({
      type: "number",
      default: DEFAULT_NUMBER_WEIGHT,
      description: "\u4E3B\u8C31\u9762\u6570\u5B57\u5B57\u91CD\uFF0C\u4EC5\u63A7\u5236 `note`\u3001`meter`\u3001`rest`"
    }),
    strict: Object.freeze({
      type: "boolean",
      default: false,
      description: "\u5F00\u542F\u4E25\u683C\u7684\u8BED\u6CD5\u68C0\u67E5"
    })
  });
  /**
   * 根解析器为 0，内容参数和大括号子解析器依次加一
   * 分组只存在于 AST 路径，导致语法糖并不会和函数调用一样开辟新的层级，因此只有 0（顶层）是可信的，非零的具体数值不可依赖
   */
  scopeDepth;
  /** 全局共享状态：执行预算步数（见 enter） */
  shared;
  /** 所在函数调用的形参名（含外层），创建内容值时记下它们的值；见 evalExpr.ts */
  params;
  /** 源代码 */
  source;
  /** 解析过程中产生的诊断信息，包含错误和警告 */
  diagnostics;
  /** 变量表，存储 `@set` 定义的变量和形参，供解析过程中查询和修改，具有局部作用域；内容变量存未展开的内容值 */
  variables;
  /** 函数定义查找表 */
  functions;
  /** 第一轮原子去糖：将文本转为函数调用，或 sugar 标记；第二轮由 sugar 节点自带的 relation 处理 */
  deSugarAtomFns;
  /** .labelable() 返回的承载节点；null 是边界标记，标签绑定不能越过它 */
  labelableNodes;
  /** 本层开始时 labelableNodes 的长度：本层的标签只能绑定其后登记的承载者 */
  labelFloor;
  nodes;
  // 解析结果
  /** 等待右操作数的中缀语法糖，见 deferRightOperand */
  pendingRight = [];
  constructor(ctx) {
    if (ctx instanceof _ParserContext) {
      this.scopeDepth = ctx.scopeDepth + 1;
      this.shared = ctx.shared;
      this.params = ctx.params;
      this.source = ctx.source;
      this.diagnostics = ctx.diagnostics;
      this.variables = { ...ctx.variables };
      this.functions = ctx.functions;
      this.deSugarAtomFns = ctx.deSugarAtomFns;
      this.labelableNodes = ctx.labelableNodes;
      this.labelFloor = ctx.labelableNodes.length;
      this.nodes = [];
    } else {
      this.scopeDepth = 0;
      this.shared = { steps: 0 };
      this.source = ctx.source;
      this.diagnostics = ctx.diagnostics ?? [];
      this.variables = Object.fromEntries(Object.entries(_ParserContext.systemVariables).map(([name, definition]) => [name, definition.default]));
      Object.assign(this.variables, ctx.variables);
      this.functions = ctx.functions ?? /* @__PURE__ */ new Map();
      this.labelableNodes = ctx.labelableNodes ?? [];
      this.labelFloor = 0;
      this.nodes = ctx.toConsume ?? [];
      this.deSugarAtomFns = _ParserContext.getDeSugarFns(this.functions.values());
    }
  }
  static getDeSugarFns(classes) {
    const fns = /* @__PURE__ */ new Set();
    for (const fn of classes)
      if (fn.deSugarAtom)
        fns.add(fn.deSugarAtom);
    return [...fns];
  }
  pushNode(node) {
    this.nodes.push(node);
    const target = node.labelable?.();
    if (target !== void 0)
      this.labelableNodes.push(target);
  }
  // 统一管理系统变量、函数默认参数与自定义变量；函数参数（含点号）传 undefined 时删除局部覆盖
  setVariable(name, value) {
    if (Object.hasOwn(_ParserContext.systemVariables, name)) {
      if (name === "fontsize" && value)
        value = this.length2px(value);
      if (value === void 0 || value === "" || typeof value === "number" && !(value > 0 && Number.isFinite(value)))
        value = _ParserContext.systemVariables[name].default;
    } else if (value === void 0 && name.includes(".")) {
      delete this.variables[name];
      return;
    }
    this.variables[name] = value;
  }
  registerFunctions(functionClasses) {
    const map = this.functions;
    for (const funcClass of functionClasses) {
      const def = funcClass.def;
      if (!def)
        continue;
      const names = Array.isArray(def.name) ? def.name : [def.name];
      for (const name of names) {
        if (map.has(name.toLowerCase())) {
          throw new Error(`Duplicate function name detected: ${name}`);
        }
        map.set(name.toLowerCase(), funcClass);
      }
    }
    this.deSugarAtomFns = _ParserContext.getDeSugarFns(this.functions.values());
  }
  //====== 解析相关 ======//
  /**
   * 扫描 GrammarNode 并构造 AST，用于最终渲染
   * 编辑器语法视图不构造 AST，见 syntax.ts 的 collectSyntax
   * 乐谱嵌套（`{…}`、content 参数、内容值）都经过这里：嵌套深度只受调用栈限制，栈耗尽时由仍有余量的最内层转为诊断
   */
  parse(start = 0, end = this.source.length) {
    try {
      this.makeNodes(this.parseGrammar(start, end));
    } catch (e) {
      throw isStackOverflow(e) ? Diagnostic.error.ExpansionTooDeep({ start, end }) : e;
    }
    return this.nodes;
  }
  /**
   * 向前寻找最后一个非文本节点下标；
   * 若末尾是标签，则将“被标注节点..标签”原位打包为 ASTBraceNode
   */
  findLastOperandIndex() {
    let left = this.nodes.length - 1;
    while (left >= 0 && this.nodes[left] instanceof ASTTextNode)
      left--;
    if (left < 0)
      return -1;
    const node = this.nodes[left];
    if (node instanceof ASTLabelNode) {
      let tgt = node.target;
      while (tgt.parent)
        tgt = tgt.parent;
      const j = this.nodes.lastIndexOf(tgt, left - 1);
      if (j < 0)
        return -1;
      this.nodes.splice(j, left - j + 1, new ASTBraceNode({ start: tgt.sourceSpan.start, end: node.sourceSpan.end }, this.nodes.slice(j, left + 1), null));
      return j;
    }
    return left;
  }
  /**
   * 摘出末尾最后一个操作数（含其后置标签）
   * 传入 chain 时，若该操作数恰是同一 chain 挂起合成的唯一右操作数，先合成再返回：同类中缀由此左结合
   */
  takeLeftOperand(chain) {
    const index = this.findLastOperandIndex();
    if (index < 0)
      return null;
    const node = this.nodes[index];
    this.nodes.length = index;
    const top = this.pendingRight.at(-1);
    if (chain === void 0 || top?.chain !== chain || this.nodes.some((n) => !(n instanceof ASTTextNode)))
      return node;
    this.pendingRight.pop();
    this.nodes = top.left;
    return top.combine(node);
  }
  /**
   * 中缀语法糖的右操作数是本层剩余部分的首个非文本节点，要等本层解析完才能确定。
   * 这里只挂起：已有节点留作左侧，后续节点解析到新数组，由 makeNodes 收尾时交给 combine；没有右操作数时 combine 收到 undefined
   * 默认右结合；登记 chain 后，下一个同 chain 的中缀可经 takeLeftOperand 提前合成本帧。提前合成的结果不会进入 nodes，combine 不应有登记之类的副作用
   */
  deferRightOperand(combine, chain) {
    this.pendingRight.push({ left: this.nodes, combine, chain });
    this.nodes = [];
  }
  /**
   * 第二轮去糖 & 函数节点创建
   * 有副作用 会修改 nodes 和 labelableNodes 等上下文属性
   */
  makeNodes(nodes) {
    const base = this.pendingRight.length;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (typeof node === "number") {
        this.pushText(node, node + 1);
        continue;
      }
      switch (node.kind) {
        case "call":
          this.pushNode(this.parseCallNode(node));
          break;
        case "brace":
          const subParser = new _ParserContext(this);
          this.nodes.push(new ASTBraceNode(node.span, subParser.parse(node.span.start + 1, node.span.end - 1), null));
          break;
        case "label":
          const tgt = this.labelableNodes.length > this.labelFloor ? this.labelableNodes.at(-1) : null;
          if (node.label[0] === "@") {
            this.diagnostics.push(Diagnostic.warning.InvalidLabelName(node.label, node.span));
          } else if (!tgt) {
            this.diagnostics.push(Diagnostic.warning.LabelWithoutTarget(node.label, node.span));
          } else if (tgt.label !== void 0) {
            this.diagnostics.push(Diagnostic.warning.TargetAlreadyLabeled(node.label, tgt.label, node.span));
          } else {
            tgt.label = node.label;
            this.nodes.push(new ASTLabelNode(node.span, node.label, tgt));
          }
          break;
        case "sugar":
          const next = node.relation(this, nodes, i);
          if (next === null)
            this.pushText(node.span.start, node.span.end);
          else
            i = next - 1;
          break;
      }
    }
    const tail = [];
    while (this.pendingRight.length > base) {
      const { left, combine } = this.pendingRight.pop();
      const right = this.nodes;
      let i = 0;
      while (right[i] instanceof ASTTextNode)
        i++;
      left.push(combine(right[i]));
      for (let k = right.length - 1; k > i; k--)
        tail.push(right[k]);
      this.nodes = left;
    }
    while (tail.length)
      this.nodes.push(tail.pop());
  }
  /** 追加文本，与紧邻的上一个文本节点合并；新建区间对象，避免改写语法节点的 span */
  pushText(start, end) {
    const prev = this.nodes.at(-1);
    if (prev instanceof ASTTextNode && prev.sourceSpan.end === start)
      prev.sourceSpan.end = end;
    else
      this.nodes.push(new ASTTextNode({ start, end }, null));
  }
  /**
   * 识别核心语法: 大括号/函数调用/标签，其余尝试语法糖，失败的字符以索引的形式存在于返回值中，供第二轮识别终止符或合并为 TextNode
   * 即使是关系型的语法糖，这一阶段也要将依赖的字符提取为 GrammarSugarNode，供下一阶段处理
   * 必须将第一阶段语法糖识别放到grammar解析中，比如 `@fn()`，引号若作为语法糖会导致后面的 `@` 无效
   * observe 在每个节点识别后、校验前收到该节点及当前上下文；返回 true 即接管该节点：其语法错误只记录诊断不抛出（保留 partial call），
   * 供编辑器在输入途中继续工作。不传或返回 false 时照常抛出。observe 不得改变“识别出什么结构”，否则两条路径会认不同的语言
   */
  parseGrammar(p, end, observe) {
    const nodes = [];
    const emit = (node) => {
      nodes.push(node);
      return observe?.(node, this) ?? false;
    };
    outer: while ((p = skipSpaces(this.source, p, end)) < end) {
      const ch = this.source[p];
      if (ch === "@") {
        const call = readCall(this.source, p, end);
        if (call) {
          const tolerant = emit(Object.assign(call, {
            kind: "call",
            typed: false
          }));
          checkCall(call, tolerant ? this.diagnostics : void 0);
          p = call.span.end;
          continue;
        }
        const labelResult = readLabel(this.source, p, end);
        if (labelResult) {
          emit({
            kind: "label",
            span: { start: p, end: labelResult.next },
            label: labelResult.label
          });
          p = labelResult.next;
          continue;
        }
      }
      if (ch === "{") {
        let braceEnd = readBrace(this.source, p, end);
        if (braceEnd < 0) {
          this.diagnostics.push(Diagnostic.warning.UnmatchedBrace({ start: p, end }));
          braceEnd = end;
        }
        emit({
          kind: "brace",
          span: { start: p, end: braceEnd + 1 }
        });
        p = braceEnd + 1;
        continue;
      }
      for (const fn of this.deSugarAtomFns) {
        const r = fn(this.source, p, end, this.scopeDepth);
        if (r) {
          emit(r.node);
          p = r.next;
          continue outer;
        }
      }
      nodes.push(p++);
    }
    return nodes;
  }
  /**
   * 将内容值或原文区间实例化为正式乐谱 AST 节点：在新的子上下文中解析原文
   * 只有内容值的展开经过 enter（计入预算、代入形参）；content 参数的原文是普通乐谱，与 `{…}` 一样不计预算
   * unwrap 为 true 时（节点函数的 content 参数），单节点直接解包，其余包成位于展开处的大括号
   */
  expandContent(value, at, required = true, unwrap = false) {
    const from = this.labelableNodes.length;
    try {
      const sub2 = "kind" in value ? this.enter(at, value.params) : new _ParserContext(this);
      sub2.parse(value.start, value.end);
      return unwrap && sub2.nodes.length === 1 ? sub2.nodes[0] : new ASTBraceNode({ start: at.start, end: at.end }, sub2.nodes, null);
    } catch (e) {
      return this.skipArg(e, required, from);
    }
  }
  /** 进入一次调用或展开：新建子上下文，计入预算，按需写入形参（同时记下形参名供 quote 快照）；深度不设上限，只受调用栈限制 */
  enter(span, params) {
    if (++this.shared.steps > MAX_STEPS)
      throw Diagnostic.error.BudgetExceeded(MAX_STEPS, span);
    const sub2 = new _ParserContext(this);
    const names = params ? Object.keys(params) : [];
    if (names.length) {
      Object.assign(sub2.variables, params);
      sub2.params = (sub2.params ?? []).concat(names);
    }
    return sub2;
  }
  /** 将源码区间打包为惰性内容值，并附带当前形参快照 */
  quote(span) {
    const content = { kind: "content", start: span.start, end: span.end };
    if (this.params)
      content.params = Object.fromEntries(this.params.map((name) => [name, this.variables[name]]));
    return content;
  }
  /**
   * 可选参数出错时记录诊断并跳过（当前参数退回默认值，不再叠加包装警告）；必填参数、严格模式、内部错误和超出执行预算时继续抛出
   * 跳过时把标签承载者截断到 from，撤销参数内登记的；参数内的标签不越过本层开头，调用前的节点无需恢复
   */
  skipArg(e, required, from = this.labelableNodes.length) {
    if (required || this.variables.strict || !(e instanceof Diagnostic) || e.code === "E_EXPANSION_TOO_DEEP" || e.code === "E_BUDGET_EXCEEDED")
      throw e;
    this.labelableNodes.length = from;
    this.diagnostics.push(e);
    return null;
  }
  parseCallNode(callNode) {
    return invoke(this, callNode, true);
  }
  /**
   * 按参数声明匹配实参并求值，分为两步：
   * 1. 按槽位去重（同槽位后写覆写前写，并将槽位移到表尾，以胜出实参自身的源码顺序求值）；未声明且无 `extraArgs` 的实参报警告并忽略；`raw` 参数原样保留 `CallArgumentInfo`；其余类型的纯空白实参不覆盖已有值。
   * 2. 锁定调用前的 `labelCutoff`（避免同调用内展开的 content 污染 label 参数），仅对每个槽位的胜出实参求值并按其原始键（命名或位置索引）写入，被覆盖的实参不求值也不展开；可选实参失败时退回默认值，不复活被覆盖的实参。
   * @returns 参数表；null 表示该调用已作废（诊断已记录、参数内登记的标签已回滚），调用方应丢弃节点，改用对标签透明的占位节点
   */
  resolveArgs(def, call) {
    const args = /* @__PURE__ */ new Map();
    const slots = /* @__PURE__ */ new Map();
    for (let i = 0; i < call.args.length; i++) {
      const arg = call.args[i];
      const name = callArgName(this.source, arg);
      const argDef = resolveArgDef(def, name, i);
      const type = resolveArgType(def, name, i, argDef);
      const key = name ?? i;
      if (type === void 0) {
        if (name)
          this.diagnostics.push(Diagnostic.warning.UnknownArg(call.name, this.source.slice(arg.nameSpan.start, arg.nameSpan.end), arg.span));
        else {
          let last = i;
          while (last + 1 < call.args.length && !call.args[last + 1].nameSpan)
            last++;
          this.diagnostics.push(Diagnostic.warning.TooManyPosArgs(call.name, def.args.filter((a) => !a.namedOnly).length, last + 1, { start: arg.valueSpan.start, end: call.args[last].valueSpan.end }));
          i = last;
        }
        continue;
      }
      const empty = type !== "raw" && arg.valueSpan.start >= arg.valueSpan.end;
      if (empty && !name)
        continue;
      const slotKey = argDef?.name?.toLowerCase() ?? key;
      slots.delete(slotKey);
      slots.set(slotKey, { key, arg: empty ? void 0 : arg, type, argDef });
    }
    const labelCutoff = this.labelableNodes.length;
    let unresolvedLabel = false;
    for (const { key, arg, type, argDef } of slots.values()) {
      if (!arg) {
        args.set(key, void 0);
        continue;
      }
      const required = argDef?.default === null;
      const value = type === "raw" ? arg : this.parseArgWithType(arg.valueSpan, type, labelCutoff, required);
      if (value !== null)
        args.set(key, value);
      else if (type === "label" && (!argDef || required))
        unresolvedLabel = true;
    }
    if (unresolvedLabel) {
      this.labelableNodes.length = labelCutoff;
      return null;
    }
    return args;
  }
  parseArgWithType(span, type, labelCutoff, required = false) {
    const r = trimRange(this.source, span.start, span.end);
    if (r.start >= r.end)
      return null;
    const text = this.source.slice(r.start, r.end);
    switch (type) {
      case "number": {
        const num = Number(text);
        if (Number.isFinite(num))
          return num;
        break;
      }
      case "boolean":
        if (text === "true" || text === "false")
          return text === "true";
        break;
      case "length": {
        const length = parseLength(text);
        if (length)
          return length;
        break;
      }
      case "string": {
        if (text[0] === '"') {
          const close = findClosingQuote(this.source, r.start, r.end);
          if (close < 0 || close === r.end - 1)
            return this.parseText(r);
          break;
        }
        const name = VAR_REF_PREFIX_RE.exec(text)?.[0];
        if (!name || name.length === text.length && getVariable(this, name.slice(1)) === void 0)
          return this.parseText(r);
        break;
      }
      case "content":
        return this.expandContent(r, r, required, true);
      case "label":
        for (let i = (labelCutoff ?? this.labelableNodes.length) - 1; i >= 0; i--) {
          const node = this.labelableNodes[i];
          if (!node)
            continue;
          if (node.label == text)
            return node;
        }
        if (this.variables.strict)
          throw Diagnostic.error.UnknownLabel(text, r);
        this.diagnostics.push(Diagnostic.warning.UnknownLabel(text, r));
        return null;
    }
    return evalArg(this, r, type, required);
  }
  /** 文字字面量，不求值：去掉成对的引号并解码转义，非法转义时警告并保留原文；纯空白返回 null */
  parseText(span) {
    const r = trimRange(this.source, span.start, span.end);
    if (r.start >= r.end)
      return null;
    const text = this.source.slice(r.start, r.end);
    const s = parseString(text);
    if (!(s instanceof Diagnostic))
      return s;
    s.span.start += r.start;
    s.span.end += r.start;
    this.diagnostics.push(s);
    return isQuotedString(text) ? text.slice(1, -1) : text;
  }
  length2px(length) {
    return length.px + length.em * this.variables.fontsize;
  }
};
function skipSpaces(s, i, end) {
  while (i < end && isNonLineWhitespace(s.charCodeAt(i)))
    i++;
  return i;
}
function skipSpacesBack(s, i, start = 0) {
  while (i >= start && isNonLineWhitespace(s.charCodeAt(i)))
    i--;
  return i;
}

// node_modules/jpfun/dist/functions/head/index.js
var FIELD_SLOT = {
  title: "center",
  subtitle: "center",
  author: "right",
  signature: "left",
  tempo: "left",
  left: "left",
  center: "center",
  right: "right"
};
var TEXT_PRESET = {
  title: [2, "center"],
  subtitle: [1, "center"],
  author: [0.88, "right"]
};
var ITEM_GAP_EM = 0.25;
var DEFAULT_GAP_PX = 5;
var HEAD_STRETCH = 1e4;
function sugarRow(span, content) {
  return content.length === 1 && content[0] instanceof ASTBraceNode ? content[0] : new ASTBraceNode(span, content);
}
function findLineEnd(source, start, end = source.length) {
  while (start < end && source[start] !== "\r" && source[start] !== "\n")
    start++;
  return start;
}
function stretch({ springConfig }, side) {
  const alpha = side === "L" ? "alpha_L" : "alpha_R";
  const beta = side === "L" ? "beta_L" : "beta_R";
  springConfig[alpha] = springConfig[alpha] * HEAD_STRETCH;
  springConfig[beta] = springConfig[beta] * 3 / HEAD_STRETCH;
}
var HeadBoundaryTemporal = class _HeadBoundaryTemporal extends TemporalNodeBase {
  ast;
  members = [];
  slots = [];
  constructor(ast) {
    super();
    this.ast = ast;
  }
  /** 边界零尺寸 */
  prepareLayout() {
  }
  onTemporal(node) {
    this.members.push(node);
  }
  createTracks() {
    const { slots, gap: rowGap } = this.ast.owner;
    return {
      // 首边界的序号标识这一次出现：同一处源码（如宏）的多次展开各有自己的行
      laneKey: `head/rows/${this.order}`,
      hostIndex: null,
      measure(members, host, scale = 1) {
        const gap = rowGap * scale;
        let index = 0;
        const columns = slots.map((slot) => {
          let first;
          let bottom2 = 0;
          const rows = slot.rows.map(() => {
            const extent = members[index++];
            if (!extent)
              return null;
            const offset = first ? bottom2 + gap - extent.top : 0;
            first ??= extent;
            bottom2 = offset + extent.bottom;
            return { offset, extent };
          });
          return { rows, first, bottom: bottom2, height: bottom2 - (first?.top ?? 0) };
        });
        const [left, center, right] = columns;
        const axis = host ? host.bottom - (center.first?.top ?? 0) : 0;
        const bottom = axis + center.bottom + Math.max(left.height, right.height);
        return columns.flatMap((slot) => {
          const shift = slot === center ? axis : bottom - slot.bottom;
          for (const row of slot.rows)
            if (row)
              row.offset += shift;
          return slot.rows;
        });
      }
    };
  }
  prepareHorizontal(_host, line, { lineOf, hostOf }) {
    if (this.slots.length === 0)
      return;
    const boundary = this.members.find((node) => node.addon?.breakBefore);
    if (boundary)
      throw new ErrorDiagnostic("E_HEAD_INTERNAL_BREAK", "@head \u7684\u5185\u90E8\u4E0D\u80FD\u6362\u884C\u6216\u6362\u9875\uFF1B\u7B2C\u4E00\u5C42\u5185\u5BB9\u5DF2\u7ECF\u8868\u793A\u89C6\u89C9\u884C", boundary.ast.sourceSpan);
    if (this.members.some((node) => node.visual && lineOf(node) !== line.index)) {
      throw new ErrorDiagnostic("E_HEAD_INTERNAL_BREAK", "@head \u7684\u5185\u5BB9\u4E0D\u80FD\u8DE8\u8C31\u9762\u884C", this.ast.owner.sourceSpan);
    }
    const data = { cells: /* @__PURE__ */ new Map(), reach: /* @__PURE__ */ new Map() };
    for (const node of this.members) {
      const cell = node.visual && this.sideCellOf(node.ast);
      if (!cell)
        continue;
      const hosts = data.cells.get(cell);
      if (hosts)
        hosts.push(hostOf(node));
      else
        data.cells.set(cell, [hostOf(node)]);
    }
    for (let c = line.columnOf(this.slots[0].start), end = line.columnOf(this.slots[2].end); c <= end; c++) {
      const other = line.columns[c].find(({ node }) => node instanceof _HeadBoundaryTemporal && node.ast.owner !== this.ast.owner);
      if (other)
        throw new ErrorDiagnostic("E_HEAD_OVERLAP", "@head \u4E0D\u80FD\u5D4C\u5957\uFF0C\u4E5F\u4E0D\u80FD\u4E0E\u5E76\u5217\u7684 @head \u4EA4\u9519", other.node.ast.owner.sourceSpan);
    }
    const slots = this.slots.map((slot) => ({ start: hostOf(slot.start), end: hostOf(slot.end) }));
    const [left, center, right] = slots;
    left.start.springConfig.alpha_L = 0;
    right.end.springConfig.alpha_R = 0;
    stretch(center.start, "L");
    stretch(center.end, "R");
    this.slots.forEach((slot, index) => {
      const side = index !== 1;
      line.registerHorizontalLayoutHook([slot.start, slot.end], ({ start, end, edge, lock }) => {
        lock(Infinity, void 0, (offsets) => {
          let left2 = Infinity, right2 = -Infinity;
          for (let c = start + 1; c < end; c++) {
            left2 = Math.min(left2, offsets[c - start] - edge(c, "L"));
            right2 = Math.max(right2, offsets[c - start] + edge(c, "R"));
          }
          return side || left2 > right2 ? [0, 0] : [left2, right2];
        });
        if (!side)
          return;
        for (let c = start; c <= end; c++) {
          for (const { node } of line.columns[c])
            data.reach.set(node, { WL: edge(c, "L", node), WR: edge(c, "R", node) });
        }
        const { start: from, end: to } = slots[index];
        return () => this.packRows(this.ast.owner.slots[index], index === 0 ? from.box.x : to.box.x, data);
      }, true);
    });
  }
  packRows(slot, target, { cells, reach }) {
    const gap = sizeOf(this) * ITEM_GAP_EM;
    const fromLeft = slot.name === "left";
    const direction = fromLeft ? 1 : -1;
    for (const row of slot.rows) {
      const rowCells = row instanceof ASTBraceNode ? row.content : [row];
      let cursor = target;
      for (let index = fromLeft ? 0 : rowCells.length - 1; index >= 0 && index < rowCells.length; index += direction) {
        const members = cells.get(rowCells[index]);
        if (!members)
          continue;
        let left = Infinity;
        let right = -Infinity;
        for (const member of members) {
          const { x, w } = getLayoutBounds(member);
          const anchor = member.box.x + member.box.anchor;
          const { WL, WR } = reach.get(member.node) ?? { WL: -Infinity, WR: -Infinity };
          left = Math.min(left, x, anchor - WL);
          right = Math.max(right, x + w, anchor + WR);
        }
        const offset = cursor - (fromLeft ? left : right);
        for (const member of members)
          member.box.x += offset;
        cursor += direction * (right - left + gap);
      }
    }
  }
  /** 找到成员所属侧栏行的顶层单元；复合节点内部成员会归回同一个直接子节点 */
  sideCellOf(ast) {
    let cell = ast;
    while (cell.parent) {
      const parent = cell.parent;
      const slot = parent instanceof HeadSlotNode ? parent : parent instanceof ASTBraceNode && parent.parent instanceof HeadSlotNode ? parent.parent : null;
      if (slot?.owner === this.ast.owner)
        return slot.name === "center" ? null : cell;
      cell = parent;
    }
    return null;
  }
};
var HeadSlotNode = class extends ASTNodeBase {
  owner;
  name;
  rows;
  constructor(span, owner, name, rows) {
    super(span, owner);
    this.owner = owner;
    this.name = name;
    this.rows = rows;
    for (const row of this.rows)
      row.parent = this;
  }
  // 零宽边界需要字号契约，但字号由 Head 统一冻结，不在三个槽里重复保存
  get size() {
    return this.owner.size;
  }
  get children() {
    return this.rows;
  }
  timeFlowModel(ctx) {
    if (this.rows.length === 0)
      return null;
    const [left, center] = this.owner.slots;
    const head = ctx.getTemporalNodes(left)[0];
    return {
      mode: "parallel",
      children: this.rows,
      tracks: head.createTracks(),
      // 三槽分别合列，在同一纵向分组里各取连续的几条轨
      memberOffset: this === left ? 0 : this === center ? left.rows.length : left.rows.length + center.rows.length
    };
  }
  loweringEnter(ctx) {
    const boundary = new HeadBoundaryTemporal(this);
    if (this.name === "left")
      ctx.beginLoweringGroup(this.owner, boundary);
    return [boundary];
  }
  loweringExit() {
    return [new HeadBoundaryTemporal(this)];
  }
  addRow(row) {
    row.parent = this;
    this.rows.push(row);
  }
};
var HeadNode = class _HeadNode extends ASTFunctionNode {
  static def = {
    name: ["head"],
    description: "\u5DE6\u3001\u4E2D\u3001\u53F3\u4E09\u533A\u5E03\u5C40",
    details: `\u5E38\u7528\u4E8E\u8C31\u5934\uFF1A
~~~jpfun
@head(left={{@key(C) @meter(4,4)}},
      center={@text(\u6807\u9898)}, right={@text(\u4F5C\u8005)})
~~~
**\u7B80\u5199**\uFF1A\u76F8\u90BB\u7684 \`H.*:\` \u884C\u5408\u5E76\u4E3A\u540C\u4E00\u4E2A\u8C31\u5934\uFF0C\u6BCF\u6761\u58F0\u660E\u751F\u6210\u6240\u5728\u533A\u7684\u4E00\u884C\uFF1B\u7A7A\u884C\u6216\u666E\u901A\u5185\u5BB9\u7ED3\u675F\u7EC4\u5408
~~~jpfun
H.title: \u6807\u9898
H.subtitle: \u526F\u6807\u9898
H.author: \u4F5C\u8005
H.signature: 1=C 4/4
H.tempo: 94
~~~
\`title\` / \`subtitle\` \u5C45\u4E2D\uFF0C\u5206\u522B\u9884\u8BBE\u5927\u3001\u5C0F\u5B57\u53F7\uFF1B\`author\` \u5C0F\u5B57\u53F7\u53F3\u5BF9\u9F50\uFF1B\`signature\` \u548C \`tempo\` \u653E\u5728\u5DE6\u533A\u3002\`H.left:\`\u3001\`H.center:\`\u3001\`H.right:\` \u53EF\u76F4\u63A5\u5199\u5BF9\u5E94\u533A\u7684\u96F6\u65F6\u957F\u5185\u5BB9\u3002\u4EE5 \`@\` \u6216 \`{\` \u5F00\u5934\u7684\u503C\u6309 jpFun \u89E3\u6790\uFF0C\u5176\u4F59\u6309\u5B57\u6BB5\u7684\u6587\u672C\u89C4\u5219\u5904\u7406\u3002`,
    args: [
      { name: "left", description: "\u5DE6\u533A\u96F6\u65F6\u957F\u5185\u5BB9\uFF0C\u5982\u8C03\u6027\u3001\u62CD\u53F7\u4E0E\u901F\u5EA6\u8BB0\u53F7", type: "content" },
      { name: "center", description: "\u4E2D\u533A\u96F6\u65F6\u957F\u5185\u5BB9\uFF0C\u5982\u6807\u9898\u4E0E\u526F\u6807\u9898", type: "content" },
      { name: "right", description: "\u53F3\u533A\u96F6\u65F6\u957F\u5185\u5BB9\uFF0C\u5982\u4F5C\u8005\u4E0E\u7F72\u540D", type: "content" },
      { name: "gap", description: "\u6BCF\u4E2A\u533A\u5185\u76F8\u90BB\u884C\u7684\u5782\u76F4\u95F4\u8DDD", type: "length", default: { px: DEFAULT_GAP_PX, em: 0 } }
    ]
  };
  slots;
  size;
  gap;
  createdBySugar = false;
  get children() {
    return this.slots;
  }
  static deSugarAtom(source, start, end) {
    if (source[start] !== "H" || source[start + 1] !== ".")
      return null;
    let pos = start + 2;
    while (pos < end && source[pos] >= "a" && source[pos] <= "z")
      pos++;
    const field = source.slice(start + 2, pos);
    if (!Object.hasOwn(FIELD_SLOT, field) || source[pos] !== ":")
      return null;
    pos++;
    const lineEnd = findLineEnd(source, pos, end);
    const contentStart = skipSpaces(source, pos, lineEnd);
    const explicitContent = source[contentStart] === "@" || source[contentStart] === "{";
    const last = skipSpacesBack(source, lineEnd - 1, contentStart);
    const contentSpan = explicitContent ? void 0 : { start: contentStart, end: Math.max(contentStart, last + 1) };
    return {
      next: explicitContent ? pos : lineEnd,
      node: {
        kind: "sugar",
        data: { field, contentSpan },
        span: { start, end: pos },
        relation: _HeadNode.deSugarRelation,
        syntaxKind: contentSpan && field !== "signature" && field !== "tempo" && contentSpan.start < contentSpan.end ? [{ kind: "operator", span: { start, end: pos } }, { kind: "string", span: contentSpan }] : void 0
      }
    };
  }
  static deSugarRelation(ctx, nodes, at) {
    const sugar = nodes[at++];
    const field = sugar.data.field;
    let breakAt = at;
    let span = sugar.data.contentSpan;
    const sub2 = new ParserContext(ctx);
    if (!span) {
      for (; breakAt < nodes.length; breakAt++) {
        const node = nodes[breakAt];
        if (typeof node === "number" && (ctx.source[node] === "\r" || ctx.source[node] === "\n"))
          break;
        if (typeof node !== "number" && node.kind === "sugar" && node.relation === _HeadNode.deSugarRelation)
          break;
      }
      sub2.makeNodes(nodes.slice(at, breakAt));
      const last = sub2.nodes.at(-1)?.sourceSpan.end ?? sugar.span.end;
      span = { start: skipSpaces(ctx.source, sugar.span.end, last), end: last };
    } else if (span.start < span.end) {
      sub2.makeNodes(_HeadNode.sugarCalls(field, span, ctx.source.slice(span.start, span.end)));
    }
    if (span.start >= span.end) {
      throw new ErrorDiagnostic("E_HEAD_EMPTY_DECLARATION", "H.{field}: \u540E\u5FC5\u987B\u6709\u5185\u5BB9", sugar.span, { field });
    }
    const previous = ctx.nodes.at(-1);
    const head = previous instanceof _HeadNode && previous.createdBySugar ? previous : new _HeadNode(sugar.span, /* @__PURE__ */ new Map(), ctx, null);
    head.createdBySugar = true;
    head.slots.find((slot) => slot.name === FIELD_SLOT[field]).addRow(sugarRow(span, sub2.nodes));
    head.sourceSpan.end = span.end;
    if (head !== previous)
      ctx.pushNode(head);
    const stop = nodes[breakAt];
    if (typeof stop !== "number")
      return breakAt;
    let next = breakAt + 1;
    if (ctx.source[stop] === "\r") {
      const lf = nodes[next];
      if (typeof lf === "number" && ctx.source[lf] === "\n")
        next++;
    }
    return next;
  }
  static sugarCalls(field, span, text) {
    const call = (name, args2, sourceSpan = span) => ({ kind: "call", typed: true, name, args: args2, span: sourceSpan });
    if (field === "signature") {
      const match = /^(1\s*=\s*(\S+))\s+((\d+)\s*\/\s*(\d+))$/.exec(text);
      if (!match)
        throw new ErrorDiagnostic("E_HEAD_INVALID_SIGNATURE", "H.signature \u7684\u683C\u5F0F\u5E94\u4E3A 1=C 4/4", span);
      const keySpan = { start: span.start, end: span.start + match[1].length };
      const meterSpan = { start: span.end - match[3].length, end: span.end };
      return [
        call("key", /* @__PURE__ */ new Map([[0, match[2]]]), keySpan),
        call("meter", /* @__PURE__ */ new Map([[0, Number(match[4])], [1, Number(match[5])]]), meterSpan)
      ];
    }
    if (field === "tempo") {
      const bpm = Number(text);
      if (!Number.isFinite(bpm) || bpm <= 0)
        throw new ErrorDiagnostic("E_HEAD_INVALID_TEMPO", "H.tempo \u540E\u5FC5\u987B\u662F\u6B63\u6570", span);
      return [call("tempo", /* @__PURE__ */ new Map([[0, bpm]]))];
    }
    const args = /* @__PURE__ */ new Map([[0, text]]);
    const preset = TEXT_PRESET[field];
    if (preset) {
      args.set("size", { px: 0, em: preset[0] });
      args.set("align", preset[1]);
    }
    return [call("text", args)];
  }
  constructor(span, args, ctx, parent = null) {
    super(span, parent);
    this.size = ctx.variables.fontsize;
    const [left, center, right, gap] = this.getArgValue(args, ctx);
    this.gap = ctx.length2px(gap);
    const rows = (value) => {
      if (!value)
        return [];
      const nodes = value instanceof ASTBraceNode ? value.content : [value];
      return nodes.filter((node) => !(node instanceof ASTTextNode) || /\S/.test(node.toString(ctx.source)));
    };
    this.slots = [
      new HeadSlotNode(span, this, "left", rows(left)),
      new HeadSlotNode(span, this, "center", rows(center)),
      new HeadSlotNode(span, this, "right", rows(right))
    ];
  }
  loweringExit(ctx) {
    const head = ctx.endLoweringGroup(this);
    head.slots = this.slots.map((ast) => {
      const [start, end] = ctx.getTemporalNodes(ast);
      return { start, end };
    });
    head.slots[2].end.onTimeState = () => {
      for (const node of head.members) {
        if (!node.T.isZero()) {
          throw new ErrorDiagnostic("E_HEAD_NONZERO_DURATION", "@head \u7684\u5185\u5BB9\u5FC5\u987B\u5168\u90E8\u4E3A\u96F6\u65F6\u957F", node.ast.sourceSpan);
        }
      }
    };
    return [];
  }
  toString(source) {
    const slots = this.slots.filter((slot) => slot.rows.length > 0).map((slot) => {
      const rows = slot.rows.map((row) => `    ${row.toString(source).replaceAll("\n", "\n    ")}`).join("\n");
      return `  ${slot.name}={
${rows}
  }`;
    });
    if (this.gap !== DEFAULT_GAP_PX)
      slots.push(`  gap=${this.gap}px`);
    return `@head(
${slots.join(",\n")}
)`;
  }
};

// node_modules/jpfun/dist/functions/note/noteName.js
function isLetterNote(ch) {
  return ch >= "A" && ch <= "G" || ch === "X" || ch === "Z";
}
function isDigit(ch) {
  return ch >= "0" && ch <= "9";
}
function isAccidentalChar(ch) {
  return ch === "#" || ch === "b" || ch === "n";
}
function readAccidental(str, pos, end) {
  while (pos < end && isAccidentalChar(str[pos]))
    pos++;
  return pos;
}
function readTrailingAccidental(str, pos, end) {
  const accEnd = readAccidental(str, pos, end);
  return accEnd > pos && !isDigit(str[accEnd] ?? "") ? str.slice(pos, accEnd) : null;
}
function readAbsOctave(str, pos, end) {
  if (pos < end && (str[pos] === "+" || str[pos] === "-"))
    pos++;
  const digitStart = pos;
  while (pos < end && isDigit(str[pos]))
    pos++;
  return pos > digitStart ? pos : -1;
}
function finishRelative(str, pos, end, name, acc) {
  let octave = 0;
  let next = pos;
  while (next < end && (str[next] === "," || str[next] === "'")) {
    octave += str[next++] === "'" ? 1 : -1;
  }
  return { name, next, acc, octave: next > pos ? octave : null, absOctave: false };
}
function parseNoteName(str, start = 0, end = str.length, diagnose = true) {
  if (end - start === 0) {
    return diagnose ? new ErrorDiagnostic("E_WRONG_NOTE_NAME", "@note \u7684\u7B2C 1 \u4E2A\u53C2\u6570\uFF08name\uFF09\u4E0D\u80FD\u4E3A\u7A7A", { start, end }) : null;
  }
  const ch = str[start];
  if (isLetterNote(ch)) {
    let pos = start + 1;
    let acc = null;
    let octave = null;
    const octEnd = readAbsOctave(str, pos, end);
    if (octEnd > 0) {
      octave = parseInt(str.slice(pos, octEnd), 10);
      pos = octEnd;
      acc = readTrailingAccidental(str, pos, end);
      if (acc)
        pos += acc.length;
    } else {
      const accEnd = readAccidental(str, pos, end);
      if (accEnd > pos) {
        acc = str.slice(pos, accEnd);
        const oct2 = readAbsOctave(str, accEnd, end);
        if (oct2 > 0) {
          octave = parseInt(str.slice(accEnd, oct2), 10);
          pos = oct2;
        } else
          pos = accEnd;
      }
    }
    return { name: ch, next: pos, acc, octave, absOctave: true };
  }
  if (isDigit(ch)) {
    const acc = readTrailingAccidental(str, start + 1, end);
    return finishRelative(str, start + 1 + (acc ? acc.length : 0), end, ch, acc);
  }
  if (isAccidentalChar(ch)) {
    const accEnd = readAccidental(str, start, end);
    if (accEnd >= end) {
      return diagnose ? new ErrorDiagnostic("E_WRONG_NOTE_NAME", "@note \u7684\u7B2C 1 \u4E2A\u53C2\u6570\uFF08name\uFF09\u683C\u5F0F\u9519\u8BEF\uFF1A\u5728\u5347\u964D\u53F7\u5F00\u5934\u65F6\uFF0C\u5E94\u8BE5\u63A5\u6570\u5B57\u97F3\u540D\uFF0C\u4F46\u8F93\u5165\u5DF2\u7ED3\u675F", { start, end }) : null;
    }
    const noteCh = str[accEnd];
    if (!isDigit(noteCh)) {
      return diagnose ? new ErrorDiagnostic("E_WRONG_NOTE_NAME", '@note \u7684\u7B2C 1 \u4E2A\u53C2\u6570\uFF08name\uFF09\u683C\u5F0F\u9519\u8BEF\uFF1A\u5728\u5347\u964D\u53F7\u5F00\u5934\u65F6\uFF0C\u5E94\u8BE5\u63A5\u6570\u5B57\u97F3\u540D\uFF0C\u4F46\u53D1\u73B0\u5B57\u7B26 "{ch}"', { start: accEnd, end: accEnd + 1 }, { ch: noteCh }) : null;
    }
    return finishRelative(str, accEnd + 1, end, noteCh, str.slice(start, accEnd));
  }
  return diagnose ? new ErrorDiagnostic("E_WRONG_NOTE_NAME", '@note \u7684\u7B2C 1 \u4E2A\u53C2\u6570\uFF08name\uFF09\u683C\u5F0F\u9519\u8BEF\uFF1A\u9996\u5B57\u7B26 "{ch}" \u4E0D\u5408\u6CD5\uFF0C\u671F\u671B A-G\u30010-9\u3001X \u6216 Z \u5F00\u5934\uFF0C\u6216\u5728\u5F00\u5934\u76F4\u63A5\u4F7F\u7528\u5347\u964D\u53F7\uFF08#/b/n\uFF09', { start, end: start + 1 }, { ch }) : null;
}

// node_modules/jpfun/dist/parser/parse-utils/note-utils.js
var SHARP_NOTE_NAMES = Object.freeze(["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]);
var FLAT_NOTE_NAMES = Object.freeze(["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]);
var NOTE_LETTERS = "CDEFGAB";
var NoteNameMap = Object.freeze({
  "C": 0,
  "C#": 1,
  "Db": 1,
  "D": 2,
  "D#": 3,
  "Eb": 3,
  "E": 4,
  "F": 5,
  "F#": 6,
  "Gb": 6,
  "G": 7,
  "G#": 8,
  "Ab": 8,
  "A": 9,
  "A#": 10,
  "Bb": 10,
  "B": 11,
  "1": 0,
  "2": 2,
  "3": 4,
  "4": 5,
  "5": 7,
  "6": 9,
  "7": 11
});
var MAJOR_SCALE_OFFSETS = [0, 2, 4, 5, 7, 9, 11];
function tonality2Midi(tonality) {
  const note = tonality[0];
  if (!note || note < "A" || note > "G")
    return null;
  let acc = "";
  let i = 1;
  if (i < tonality.length && (tonality[i] === "#" || tonality[i] === "b")) {
    acc = tonality[i];
    i++;
  }
  const noteValue = NoteNameMap[note + acc];
  if (noteValue === void 0)
    return null;
  const octaveText = tonality.slice(i);
  const octave = Number(octaveText);
  if (!/^-?\d+$/.test(octaveText) || !Number.isSafeInteger(octave)) {
    return null;
  }
  return (octave + 1) * 12 + noteValue;
}
function acc2Offset(acc, ignoreNatural = true, initOffset = 0) {
  for (const ch of acc) {
    if (ch === "#")
      initOffset++;
    else if (ch === "b")
      initOffset--;
    else if (ch === "n" && !ignoreNatural)
      initOffset = 0;
  }
  return initOffset;
}
function resolveNoteMidi(name, acc, octave, keySignature) {
  const noteValue = NoteNameMap[name];
  if (noteValue === void 0)
    return null;
  const offset = acc2Offset(acc);
  if (name >= "1" && name <= "7") {
    return tonality2Midi(keySignature) + noteValue + offset + octave * 12;
  }
  return (octave + 1) * 12 + noteValue + offset;
}
function createDiatonicTranspose(name, octave, keySignature) {
  if (name < "1" || name > "7")
    return void 0;
  const tonicMidi = tonality2Midi(keySignature);
  const base = octave * 7 + Number(name) - 1;
  return (steps) => {
    const total = base + steps;
    const shift = Math.floor(total / 7);
    return tonicMidi + MAJOR_SCALE_OFFSETS[(total % 7 + 7) % 7] + shift * 12;
  };
}
function wrapPitchClass(value) {
  return (value % 12 + 12) % 12;
}
function normalizeAccidentalOffset(value) {
  const wrapped = wrapPitchClass(value);
  return wrapped > 6 ? wrapped - 12 : wrapped;
}
function offsetToAccidental(offset) {
  return offset < 0 ? "b".repeat(-offset) : "#".repeat(offset);
}
function resolveLetterNameToJianpu(name, acc, octave, keySignature) {
  const tonicIndex = NOTE_LETTERS.indexOf(keySignature[0]);
  const noteIndex = NOTE_LETTERS.indexOf(name);
  const actualMidi = resolveNoteMidi(name, acc, octave, keySignature);
  if (tonicIndex < 0 || noteIndex < 0 || actualMidi === null)
    return null;
  const tonicMidi = tonality2Midi(keySignature);
  const degreeIndex = (noteIndex - tonicIndex + NOTE_LETTERS.length) % NOTE_LETTERS.length;
  const expectedPitchClass = wrapPitchClass(tonicMidi + MAJOR_SCALE_OFFSETS[degreeIndex]);
  const accidentalOffset = normalizeAccidentalOffset(wrapPitchClass(actualMidi) - expectedPitchClass);
  const octaveOffset = (actualMidi - tonicMidi - MAJOR_SCALE_OFFSETS[degreeIndex] - accidentalOffset) / 12;
  return {
    renderName: String(degreeIndex + 1),
    renderAcc: offsetToAccidental(accidentalOffset),
    renderOctave: octaveOffset
  };
}

// node_modules/jpfun/dist/functions/note/accidentals.js
var GLYPH_SCALE = 0.72;
var STROKE_RATIO = 0.06;
var RAISE_RATIO = 0.42;
var ACCIDENTALS = deepFreeze({
  "#": {
    w: 0.42,
    h: 0.82,
    baseline: 0.67,
    fill: true,
    commands: [
      { op: "M", x: 0.22, y: 0.07 },
      { op: "L", x: 0.35, y: 0.07 },
      { op: "L", x: 0.35, y: 1 },
      { op: "L", x: 0.22, y: 1 },
      { op: "Z" },
      { op: "M", x: 0.65, y: 0 },
      { op: "L", x: 0.78, y: 0 },
      { op: "L", x: 0.78, y: 0.93 },
      { op: "L", x: 0.65, y: 0.93 },
      { op: "Z" },
      { op: "M", x: 0, y: 0.33 },
      { op: "L", x: 1, y: 0.18 },
      { op: "L", x: 1, y: 0.32 },
      { op: "L", x: 0, y: 0.47 },
      { op: "Z" },
      { op: "M", x: 0, y: 0.68 },
      { op: "L", x: 1, y: 0.53 },
      { op: "L", x: 1, y: 0.67 },
      { op: "L", x: 0, y: 0.82 },
      { op: "Z" }
    ]
  },
  b: {
    w: 0.38,
    h: 0.82,
    baseline: 0.67,
    commands: [
      { op: "M", x: 0.3, y: 0.04 },
      { op: "L", x: 0.3, y: 0.94 },
      { op: "M", x: 0.3, y: 0.5 },
      { op: "Q", cx: 0.92, cy: 0.36, x: 0.76, y: 0.68 },
      { op: "Q", cx: 0.63, cy: 0.87, x: 0.3, y: 0.86 }
    ]
  },
  n: {
    w: 0.42,
    h: 0.82,
    baseline: 0.67,
    commands: [
      { op: "M", x: 0.28, y: 0.05 },
      { op: "L", x: 0.28, y: 0.82 },
      { op: "L", x: 0.72, y: 0.68 },
      { op: "L", x: 0.72, y: 0.95 },
      { op: "M", x: 0.72, y: 0.95 },
      { op: "L", x: 0.72, y: 0.18 },
      { op: "L", x: 0.28, y: 0.32 }
    ]
  }
});
function placeAccidentals(symbols2, size, x, baselineY) {
  const placed = [];
  const glyphSize = size * GLYPH_SCALE;
  const raise = size * RAISE_RATIO;
  let right = x;
  let top = 0;
  for (const symbol of symbols2) {
    const definition = ACCIDENTALS[symbol];
    if (!definition)
      continue;
    const shape = {
      w: definition.w * glyphSize,
      h: definition.h * glyphSize,
      baseline: definition.baseline * glyphSize,
      fill: definition.fill,
      strokeWidth: size * STROKE_RATIO,
      commands: definition.commands
    };
    const y = baselineY - shape.baseline - raise;
    placed.push({ shape, x: right, y });
    if (y < top)
      top = y;
    right += shape.w;
  }
  return { placed, right, top };
}
function paintAccidental(painter, { shape, x, y }, origin, color) {
  painter.drawPath(shape.commands, shape.fill ? { fill: color } : { stroke: color, strokeWidth: shape.strokeWidth }, { x: origin.x + x, y: origin.y + y, scaleX: shape.w, scaleY: shape.h });
}

// node_modules/jpfun/dist/functions/key/index.js
function normalizeTonality(tonality) {
  const normalizedInput = tonality.replace(/^[a-g]/, (letter) => letter.toUpperCase());
  const parsed = parseNoteName(normalizedInput, 0, normalizedInput.length, false);
  if (!parsed || parsed.next !== normalizedInput.length)
    return null;
  const pitchClass = NoteNameMap[parsed.name];
  if (pitchClass === void 0)
    return null;
  const offset = acc2Offset(parsed.acc ?? "", false);
  const octave = parsed.absOctave ? parsed.octave ?? 4 : 4 + (parsed.octave ?? 0);
  const midi = (octave + 1) * 12 + pitchClass + offset;
  if (!Number.isSafeInteger(midi))
    return null;
  const spelling = (offset < 0 ? FLAT_NOTE_NAMES : SHARP_NOTE_NAMES)[wrapPitchClass(midi)];
  return spelling + (Math.floor(midi / 12) - 1);
}
var KeyNode = class extends ASTFunctionNode {
  static def = {
    name: ["key", "1"],
    description: "\u8BBE\u7F6E\u65F6\u95F4\u7EBF\u4E0A\u7684 1= \u8C03\u6027\u57FA\u51C6",
    details: `~~~jpfun
1 ^ @key(F#3)
~~~
\u8C03\u6027\u6CBF\u65F6\u95F4\u7EBF\u5F71\u54CD\u540E\u7EED\u6570\u5B57\u97F3\u540D\u3002\u8C31\u9762\u8BB0\u53F7\u663E\u793A\u97F3\u540D\u4E0E\u5347\u964D\u53F7\uFF0C\u7701\u7565\u516B\u5EA6\uFF1B\u901A\u5E38\u7528 \`^\` \u53E0\u5728\u97F3\u7B26\u4E0A\u65B9\u3002`,
    args: [
      {
        name: "tonality",
        description: "`1=` \u7684\u97F3\u9AD8\u57FA\u51C6\uFF0C\u5982 `C4`\u3001`F#3`",
        type: "string",
        default: null
      },
      {
        name: "size",
        description: "\u8C03\u6027\u8BB0\u53F7\u5B57\u53F7",
        type: "length",
        default: { px: 0, em: 1 }
      }
    ]
  };
  tonality;
  size;
  font;
  /** 只用于绘制：音名与升降号，八度不上谱 */
  displayName;
  displayAcc;
  constructor(sourceSpan, args, ctx, parent = null) {
    super(sourceSpan, parent);
    const [tonality, size] = this.getArgValue(args, ctx);
    this.font = ctx.variables.numberfont;
    this.size = this.positiveLength(ctx, size);
    const normalized = normalizeTonality(tonality);
    this.tonality = normalized ?? DEFAULT_TONALITY;
    if (normalized !== tonality && normalized !== `${tonality}4`) {
      if (ctx.variables.strict)
        throw new ErrorDiagnostic("E_KEY_TONALITY", '@key \u65E0\u6CD5\u89E3\u6790\u8C03\u6027 "{tonality}"', sourceSpan, { tonality });
      ctx.diagnostics.push(new WarningDiagnostic("W_KEY_TONALITY", '@key \u7684\u8C03\u6027 "{input}" \u4E0D\u662F\u89C4\u8303\u5199\u6CD5\uFF0C\u5DF2\u81EA\u52A8\u5207\u6362\u5230 {tonality}', sourceSpan, { input: tonality, tonality: this.tonality }));
    }
    this.displayName = this.tonality[0];
    this.displayAcc = this.tonality[1] === "#" || this.tonality[1] === "b" ? this.tonality[1] : "";
  }
  loweringEnter() {
    return [new KeyTemporalNode(this)];
  }
  toString() {
    return `@1(${this.tonality})`;
  }
};
var PREFIX = "1=";
var KeyTemporalNode = class extends TemporalNodeBase {
  ast;
  mergeKey = MERGE_KEY_TONALITY;
  constructor(ast) {
    super();
    this.ast = ast;
  }
  onTimeState(state) {
    state.keySignature = this.ast.tonality;
    state.accidentals.clear();
  }
  prepareLayout(host, context) {
    const size = sizeOf(this);
    const style = Object.freeze({ fontSize: size, fontFamily: this.ast.font, fill: "#000" });
    const { box } = host;
    const prefix = context.textMeasurer.measureText(PREFIX, style);
    const name = context.textMeasurer.measureText(this.ast.displayName, style);
    const { placed, right, top } = placeAccidentals(this.ast.displayAcc, size, prefix.w, prefix.baseline);
    const shift = -top;
    for (const p of placed)
      p.y += shift;
    host.data = { style, accidentals: placed, nameX: right, textBaselineY: shift + prefix.baseline };
    box.w = right + name.w;
    box.h = shift + Math.max(prefix.h, name.h);
    box.anchor = context.textMeasurer.measureText(PREFIX[0], style).w / 2;
    box.visualAxis = box.h / 2;
  }
  paint({ box, data }, painter) {
    const { style } = data;
    painter.drawText(PREFIX, box.x, box.y + data.textBaselineY, style);
    for (const placed of data.accidentals)
      paintAccidental(painter, placed, box, "#000");
    painter.drawText(this.ast.displayName, box.x + data.nameX, box.y + data.textBaselineY, style);
  }
};

// node_modules/jpfun/dist/functions/br/index.js
var BrNode = class extends ASTFunctionNode {
  static def = {
    name: ["br"],
    description: "\u6362\u884C",
    details: `~~~jpfun
@set(br.gap=1.5em)
1 2 @br() 3 4 @br(3em) 5 6
~~~

\`@br()\` \u6362\u5230\u4E0B\u4E00\u884C\uFF0C\u8FDE\u5199 \`@br() @br()\` \u53E0\u52A0\u4E24\u6BB5\u884C\u8DDD\uFF1B\u7528 \`@set(br.gap=...)\` \u8BBE\u7F6E\u540E\u7EED\u9ED8\u8BA4\u884C\u8DDD

**\u7B80\u5199**\uFF1A\u4EC5\u5728\u9876\u5C42\uFF0C\u8FDE\u7EED\u81F3\u5C11\u4E24\u4E2A\u6362\u884C\u8868\u793A\u6362\u884C`,
    args: [
      {
        name: "gap",
        description: "\u4E0A\u4E00\u884C\u4E0B\u6CBF\u5230\u4E0B\u4E00\u884C\u4E3B\u65CB\u5F8B\u4E0A\u6CBF\u7684\u6807\u51C6\u95F4\u8DDD\uFF1B\u4E0B\u4E00\u884C\u9876\u90E8\u5916\u6269\u8BB0\u53F7\u4F18\u5148\u501F\u7528\u8FD9\u6BB5\u95F4\u8DDD",
        type: "length",
        default: { px: 0, em: 1 }
      },
      {
        name: "minGap",
        description: "\u9876\u90E8\u5916\u6269\u8BB0\u53F7\u501F\u7528\u95F4\u8DDD\u540E\uFF0C\u4E0E\u4E0A\u4E00\u884C\u4FDD\u7559\u7684\u6700\u5C0F\u95F4\u8DDD",
        type: "length",
        default: { px: 0, em: 0.4 }
      }
    ]
  };
  static deSugarAtom(source, start, end, depth) {
    if (depth > 0)
      return null;
    if (source[start] !== "\n")
      return null;
    if (source[skipSpacesBack(source, start - 1)] !== "\n")
      return null;
    let next = start + 1, p = next;
    while ((p = skipSpaces(source, p, end)) < end && source[p] === "\n")
      next = ++p;
    const node = {
      kind: "call",
      typed: true,
      name: "br",
      args: /* @__PURE__ */ new Map(),
      span: { start, end: next }
    };
    return { next, node };
  }
  lineGap;
  loweringEnter() {
    const br = new TemporalNodeBase();
    br.mergeKey = MERGE_KEY_BREAK;
    br.addon = { breakBefore: this.lineGap };
    return [br];
  }
  constructor(span, args, ctx, parent = null) {
    super(span, parent);
    const [gap, minGap] = this.getArgValue(args, ctx).map((value) => ctx.length2px(value));
    this.lineGap = { gap, minGap };
  }
  toString() {
    return `@br(gap=${this.lineGap.gap}px, minGap=${this.lineGap.minGap}px)`;
  }
};

// node_modules/jpfun/dist/functions/note/index.js
var NoteNode = class extends ASTFunctionNode {
  static def = {
    name: ["note", "n"],
    description: "\u521B\u5EFA\u97F3\u7B26",
    details: `~~~jpfun
@note(A, acc=#, octave=3, color=#c33)
~~~
**\u7B80\u5199**\uFF1A\u6570\u5B57\u97F3\u540D\u6309\u201C\u5347\u964D\u53F7\u3001\u97F3\u540D\u3001\u76F8\u5BF9\u516B\u5EA6\u201D\u4E66\u5199\uFF1B\u5B57\u6BCD\u97F3\u540D\u6309\u201C\u97F3\u540D\u3001\u5347\u964D\u53F7\u3001\u7EDD\u5BF9\u516B\u5EA6\u201D\u4E66\u5199\u3002\`1,,\` \u6BD4\u5F53\u524D\u8C03\u6027\u57FA\u51C6\u4F4E\u4E24\u4E2A\u516B\u5EA6\uFF0C\`1'\` \u9AD8\u4E00\u4E2A\u516B\u5EA6\u3002
- \u7B80\u5199\u7684\u5347\u964D\u53F7\u5B8C\u5168\u7531\u81EA\u8EAB\u51B3\u5B9A\uFF0C\u7701\u7565\u65F6\u4E3A\u7A7A\uFF0C\u4E0D\u7EE7\u627F \`@set(note.acc=...)\`\uFF1B\u663E\u5F0F\u8C03\u7528\u7701\u7565 \`acc\` \u65F6\u4ECD\u7EE7\u627F\u9ED8\u8BA4\u503C
- \`A#3\` \u7B49\u4EF7\u4E8E \`@note(A, #, 3)\`\uFF0C\u9ED8\u8BA4 \`acc\` \u4E3A\u7A7A\u65F6\u4E5F\u7B49\u4EF7\u4E8E \`@note(A#3)\`
- \`#1'\` \u7B49\u4EF7\u4E8E \`@note(1, #, 1)\`\uFF0C\u9ED8\u8BA4 \`acc\` \u4E3A\u7A7A\u65F6\u4E5F\u7B49\u4EF7\u4E8E \`@note("#1'")\`
- \u652F\u6301\u7EC4\u5408\u5347\u964D\u53F7\uFF0C\u5982 \`A##bn99\`\uFF1B\u65E0\u6B67\u4E49\u65F6\u4E5F\u63A5\u53D7\u540E\u7F6E\u5199\u6CD5\uFF0C\u5982 \`A3#\`\u3001\`6#,,\`
- \u5347\u964D\u53F7\u540E\u7D27\u8DDF\u6570\u5B57\u65F6\u5F52\u5165\u4E0B\u4E00\u97F3\u7B26\uFF1A\`6#3\` \u89E3\u6790\u4E3A \`6\` \u548C \`#3\`
- \u672B\u5C3E\u52A0 \`!\` \u7B49\u4EF7\u4E8E \`force=true\`\uFF1A\`C4!\` \u7B49\u4EF7\u4E8E \`@note(C, "", 4, force=true)\``,
    args: [
      {
        name: "name",
        description: "\u6570\u5B57\u97F3\u540D\u6216\u5927\u5199\u5B57\u6BCD\u97F3\u540D\uFF0C\u53EF\u81EA\u5E26\u5347\u964D\u53F7\u4E0E\u516B\u5EA6\uFF0C\u672B\u5C3E\u7684 `!` \u7B49\u4EF7\u4E8E `force=true`\uFF1B`0` / `Z` \u4E3A\u4F11\u6B62\u7B26\uFF0C`8` \u4E3A\u9690\u5F62\u5360\u4F4D\uFF0C`9` / `X` \u4E3A\u8282\u62CD\u8BB0\u53F7\uFF0C\u540E\u4E09\u7C7B\u4E0D\u663E\u793A\u5347\u964D\u53F7\u548C\u516B\u5EA6\u70B9",
        type: "string",
        default: null
      },
      {
        name: "acc",
        description: "\u989D\u5916\u5347\u964D\u53F7\uFF0C`##` \u518D\u5347\u4E24\u4E2A\u534A\u97F3\uFF0C`b` \u518D\u964D\u4E00\u4E2A\u534A\u97F3",
        type: "string",
        default: ""
      },
      {
        name: "octave",
        description: "\u5B57\u6BCD\u97F3\u540D\u4F7F\u7528\u7EDD\u5BF9\u516B\u5EA6\uFF1B\u6570\u5B57\u97F3\u540D\u4F7F\u7528\u76F8\u5BF9\u516B\u5EA6\uFF0C\u7701\u7565\u65F6\u4E3A 0",
        type: "number",
        default: 4
        // 如果是数字则默认值为0 需要代码中区分
      },
      {
        name: "color",
        description: "\u97F3\u7B26\u989C\u8272\uFF0C\u4F7F\u7528 CSS \u989C\u8272\u503C",
        type: "string",
        default: "#000"
      },
      {
        name: "carry",
        namedOnly: true,
        description: "\u5C0F\u8282\u5185\u53D8\u97F3\u5EF6\u7EED\uFF1A\u6570\u5B57\u97F3\u540D\u6309\u672C\u5C0F\u8282\u524D\u6587\u8BFB\u8C31\uFF0C\u5B57\u6BCD\u97F3\u540D\u81EA\u52A8\u7701\u7565\u6216\u8865\u8BB0\u53D8\u97F3\u53F7",
        type: "boolean",
        default: false
      },
      {
        name: "force",
        description: "\u5F3A\u5236\u663E\u793A\u5B9E\u9645\u751F\u6548\u7684\u53D8\u97F3\u53F7\uFF0C\u4E0D\u6539\u53D8\u97F3\u9AD8\uFF0C\u6CA1\u6709\u53D8\u97F3\u65F6\u663E\u793A\u8FD8\u539F\u53F7\uFF1B\u7B80\u5199\u4E3A\u97F3\u540D\u672B\u5C3E\u7684 `!`",
        type: "boolean",
        default: false
      }
    ]
  };
  static deSugarAtom(source, start, end) {
    const parseResult = parseNoteName(source, start, end, false);
    if (!parseResult)
      return null;
    const force = parseResult.next < end && source[parseResult.next] === "!";
    const next = parseResult.next + (force ? 1 : 0);
    const argMap = /* @__PURE__ */ new Map();
    argMap.set("name", parseResult.name);
    if (parseResult.octave !== null)
      argMap.set("octave", parseResult.octave);
    argMap.set("acc", parseResult.acc ?? "");
    if (force)
      argMap.set("force", true);
    const node = {
      kind: "call",
      typed: true,
      name: "note",
      args: argMap,
      span: { start, end: next },
      syntaxKind: "atom"
    };
    return { next, node };
  }
  labelable() {
    return this;
  }
  loweringEnter() {
    return [new NoteTemporalNode(this)];
  }
  // 原始输入
  name;
  octave;
  acc;
  color;
  carry;
  force;
  size;
  font;
  weight;
  // 源码改写时判断是否需要覆盖默认升降号
  hasDefaultAcc;
  // 去糖时判断是否需要写明 carry、force
  hasDefaultCarry;
  hasDefaultForce;
  constructor(sourceSpan, args, ctx, parent = null) {
    super(sourceSpan, parent);
    this.hasDefaultAcc = Boolean(ctx.variables["note.acc"]);
    this.hasDefaultCarry = Boolean(ctx.variables["note.carry"]);
    this.hasDefaultForce = Boolean(ctx.variables["note.force"]);
    [this.name, this.acc, this.octave, this.color, this.carry, this.force] = this.getArgValue(args, ctx);
    this.font = ctx.variables.numberfont;
    this.weight = ctx.variables.numberweight;
    this.size = ctx.variables.fontsize;
    if (this.name.endsWith("!")) {
      if ((args.get("force") ?? args.get(4)) === false)
        throw new ErrorDiagnostic("E_NOTE_FORCE_CONFLICT", '@note \u7684\u53C2\u6570 "force=false" \u4E0E\u97F3\u7B26\u540D\u79F0\u672B\u5C3E\u7684 "!" \u51B2\u7A81', sourceSpan);
      this.name = this.name.slice(0, -1);
      this.force = true;
    }
    const parseResult = parseNoteName(this.name);
    if (parseResult instanceof Diagnostic) {
      parseResult.span = sourceSpan;
      throw parseResult;
    }
    if (parseResult.next !== this.name.length)
      throw new ErrorDiagnostic("E_WRONG_NOTE_NAME", '@note \u7684\u7B2C 1 \u4E2A\u53C2\u6570\uFF08name\uFF09\u683C\u5F0F\u9519\u8BEF\uFF1A\u65E0\u6CD5\u89E3\u6790\u5C3E\u90E8 "{tail}"', sourceSpan, { tail: this.name.slice(parseResult.next) });
    this.name = parseResult.name === "X" ? "9" : parseResult.name === "Z" ? "0" : parseResult.name;
    const inputOctave = args.get("octave") ?? args.get(2);
    if (inputOctave !== void 0) {
      if (parseResult.octave !== null && parseResult.octave != inputOctave)
        throw new ErrorDiagnostic("E_NOTE_OCTAVE_CONFLICT", '@note \u7684\u53C2\u6570 "octave" \u4E0E\u97F3\u7B26\u540D\u79F0\u4E2D\u7684\u516B\u5EA6\u4FE1\u606F\u51B2\u7A81\uFF1A{inputOctave} != {noteOctave}', sourceSpan, { inputOctave: String(inputOctave), noteOctave: parseResult.octave });
    } else {
      if (parseResult.octave !== null)
        this.octave = parseResult.octave;
      else if (!parseResult.absOctave)
        this.octave = 0;
    }
    if (parseResult.acc !== null)
      this.acc = parseResult.acc + this.acc;
  }
  toString() {
    const carry = this.carry || this.hasDefaultCarry ? `, carry=${this.carry}` : "";
    const force = this.force || this.hasDefaultForce ? `, force=${this.force}` : "";
    return `@n(${this.name}, ${this.acc || '""'}, ${this.octave}, ${this.color}${carry}${force})`;
  }
};
var NOTE_GLYPH = { "8": "", "9": "X" };
var NoteTemporalNode = class extends TemporalNodeBase {
  ast;
  mergeKey = MERGE_KEY_DEFAULT;
  get noteRole() {
    return this.ast.name === "0" || this.ast.name === "8" ? "silent" : "attack";
  }
  // 时间固化后的参数
  resolvedMidi = null;
  // 按调性解析的记谱音高，不含播放偏移
  keySignature = DEFAULT_TONALITY;
  // 用于转调时记录大环境
  transposeDiatonic;
  name;
  // 数字
  acc;
  // 升降号
  octave;
  // 绝对值为点的个数
  displayAcc;
  // carry 开启的字母音名或 force 推导出的显示记号；undefined 表示按 acc 显示
  carrySlot;
  // 本音在变音记忆中的位置
  constructor(ast) {
    super();
    this.ast = ast;
    this.T.set(1);
    this.name = ast.name;
    this.acc = ast.acc;
    this.octave = ast.octave;
  }
  prepareLayout(host, context) {
    const { font, weight, color } = this.ast;
    const size = sizeOf(this);
    const { box, ports } = host;
    const numberStyle = Object.freeze({
      fontSize: size,
      fontFamily: font,
      fontWeight: weight,
      textAlign: "center",
      fill: color
    });
    const mainMetrics = context.textMeasurer.measureText("0", numberStyle);
    const numberY = mainMetrics.baseline;
    const { placed, right: mainX } = placeAccidentals(this.displayAcc ?? this.acc, size, 0, numberY);
    host.data = { numberStyle, numberY, accidentals: placed };
    box.w = mainX + mainMetrics.w;
    box.h = mainMetrics.h;
    box.anchor = mainX + mainMetrics.w / 2;
    box.visualAxis = mainMetrics.h / 2;
    ports["body.left"] = { x: box.anchor - mainMetrics.w / 2, y: box.visualAxis };
    ports["body.right"] = { x: box.anchor + mainMetrics.w / 2, y: box.visualAxis };
    ports["shoulder"] = { x: box.anchor, y: 0 };
    ports["decoration.below"] = { x: box.anchor, y: numberY + size * 0.04 };
    ports["dot"] = {
      x: box.w,
      y: mainMetrics.h * 0.64
    };
    ports["lyric"] = { x: box.anchor, y: box.h };
    ports["tie.top"] = { x: box.anchor, y: -size * 0.1 };
    const dotCount = Math.abs(this.octave);
    if (dotCount === 0)
      return;
    const above = this.octave > 0;
    const dotRadius = size * 0.075;
    const dotGap = size * 0.08;
    const dotStep = dotRadius * 2 + dotGap;
    const dotStyle = { fill: color };
    let dotY = 0;
    const height = dotCount * dotRadius * 2 + (dotCount - 1) * dotGap;
    const dots = {
      [above ? "above" : "below"]: {
        // order 只表达通用的由近到远顺序
        // 时值类装饰可以选择较小 order，下八度点选择较大 order
        order: 100,
        gap: dotGap,
        height,
        place: (y) => {
          dotY = y;
          if (above)
            ports["tie.top"] = { x: box.anchor, y: y - size * 0.1 };
        }
      },
      paint: (painter) => {
        for (let i = 0; i < dotCount; i++) {
          const y = above ? dotY + height - dotRadius - i * dotStep : dotY + dotRadius + i * dotStep;
          painter.drawCircle(box.x + box.anchor, box.y + y, dotRadius, dotStyle);
        }
      }
    };
    host.decorations.push(dots);
  }
  paint({ box, data }, painter) {
    const color = this.ast.color;
    for (const accidental of data.accidentals)
      paintAccidental(painter, accidental, box, color);
    const glyph = NOTE_GLYPH[this.name] ?? this.name;
    if (glyph)
      painter.drawText(glyph, box.x + box.anchor, box.y + data.numberY, data.numberStyle);
  }
  /** 固化记谱位置的音高，并保留基于该调性的相对移调能力 */
  onTimeState(state) {
    const keySignature = this.keySignature = state.keySignature;
    const midi = this.resolvedMidi = resolveNoteMidi(this.name, this.acc, this.octave, keySignature);
    if (midi === null) {
      this.octave = 0;
      this.acc = "";
      return;
    }
    const digit = /^[1-7]$/.test(this.name);
    if (!digit) {
      const pitch = resolveLetterNameToJianpu(this.name, this.acc, this.octave, keySignature);
      if (!pitch)
        return;
      this.name = pitch.renderName;
      this.acc = pitch.renderAcc;
      this.octave = pitch.renderOctave;
    }
    this.transposeDiatonic = createDiatonicTranspose(this.name, this.octave, keySignature);
    const { carry, force } = this.ast;
    if (!carry && !this.acc && !force)
      return;
    state.accidentals.read(this.track, `${this.name}:${this.octave}`, (reading) => {
      const { prior } = this.carrySlot = reading;
      const carried = carry && digit && !this.acc;
      const offset = carried ? prior : acc2Offset(this.acc);
      if (carried)
        this.resolvedMidi = midi + prior;
      const shown = offsetToAccidental(offset) || "n";
      if (force)
        this.displayAcc = shown;
      else if (carry && !digit)
        this.displayAcc = offset === prior ? "" : shown;
      return this.displayAcc ?? this.acc ? offset : void 0;
    });
  }
  /** 发布完整音段或无声区间，实际 NoteOn/NoteOff 留到声音展开完成后生成 */
  emitPlayback(emitter) {
    const percussion = this.ast.name === "9";
    const midi = percussion ? 37 : this.resolvedMidi;
    if (emitter.end.compare(emitter.start) <= 0)
      return;
    if (midi === null) {
      emitter.span({ start: emitter.start, end: emitter.end });
      return;
    }
    const state = emitter.stateAt();
    const shift = percussion ? 0 : state.pitchShift;
    const transpose = this.transposeDiatonic;
    emitter.note({
      start: emitter.start,
      end: emitter.end,
      midi: midi + shift,
      // 容差吸收差分累加的浮点误差，避免半整数被算成略小于 .5
      velocity: Math.round(Math.max(1, Math.min(127, state.velocity)) + 1e-9),
      ...percussion ? { percussion: true } : { transpose: shift && transpose ? (steps) => transpose(steps) + shift : transpose }
    });
  }
};

// node_modules/jpfun/dist/functions/ottava/index.js
var OttavaNode = class extends ASTFunctionNode {
  static def = {
    name: ["ottava"],
    description: "\u516B\u5EA6\u53F7",
    details: `~~~jpfun
1@a 2 3 -@b | 4
@ottava(a, b, 1)
~~~
\`shift\` \u4E3A\u975E\u96F6\u6574\u6570\u516B\u5EA6\u6570\uFF0C\u6B63\u6570\u5728\u4E0A\u65B9\u6807\u9AD8\u516B\u5EA6\u53F7\uFF0C\u8D1F\u6570\u5728\u4E0B\u65B9\u6807\u4F4E\u516B\u5EA6\u53F7\uFF0C\u9ED8\u8BA4 \`1\`\u3002\u6807\u7B7E\u4F7F\u7528\u8C31\u9762\u6570\u5B57\u5B57\u4F53\u7684\u659C\u4F53\u3002`,
    args: [
      {
        description: "\u8D77\u70B9\u6807\u7B7E",
        type: "label",
        default: null
      },
      {
        description: "\u7EC8\u70B9\u6807\u7B7E",
        type: "label",
        default: null
      },
      {
        name: "shift",
        description: "\u975E\u96F6\u6574\u6570\u516B\u5EA6\u6570\uFF0C\u6B63\u6570\u4E3A\u9AD8\uFF0C\u8D1F\u6570\u4E3A\u4F4E",
        type: "number",
        default: 1
      }
    ]
  };
  from;
  to;
  shift;
  size;
  font;
  constructor(span, args, ctx, parent = null) {
    super(span, parent);
    [this.from, this.to, this.shift] = this.getArgValue(args, ctx);
    if (!Number.isSafeInteger(this.shift) || this.shift === 0 || !Number.isSafeInteger(this.shift * 12)) {
      throw new ErrorDiagnostic("E_OTTAVA_INVALID_SHIFT", "@ottava \u7684 shift \u5FC5\u987B\u4E3A\u6709\u6548\u7684\u975E\u96F6\u6574\u6570", span);
    }
    this.size = ctx.variables.fontsize;
    this.font = ctx.variables.numberfont;
  }
  loweringEnter(ctx, track) {
    const ends = resolveVisualEndpoints(ctx, this);
    if (!ends)
      return [];
    const [from, to] = ends;
    if (from.track !== to.track)
      throw new ErrorDiagnostic("E_OTTAVA_CROSS_TRACK", "@ottava \u7684\u4E24\u4E2A\u7AEF\u70B9\u5FC5\u987B\u4F4D\u4E8E\u540C\u4E00\u97F3\u8F68", this.sourceSpan);
    if ((from.t.compare(to.t) || from.order - to.order) > 0)
      ends.reverse();
    ctx.addAttachment(new OttavaAttachment(this, track, ends));
    return [];
  }
  toString(source) {
    const name = (node) => (node instanceof ASTFunctionNode ? node.label : void 0) ?? node.toString(source);
    return `@ottava(${name(this.from)}, ${name(this.to)}, ${this.shift})`;
  }
};
var OttavaAttachment = class {
  ast;
  sourceTrack;
  endPoints;
  kind = "ottava";
  layer = "foreground";
  constructor(ast, sourceTrack, endPoints) {
    this.ast = ast;
    this.sourceTrack = sourceTrack;
    this.endPoints = endPoints;
  }
  get sourceSpan() {
    return this.ast.sourceSpan;
  }
  playbackSetup = (_, time) => {
    time.edit(this.endPoints[0], (state) => this.shift(state));
  };
  shift(state) {
    const [from, to] = this.endPoints;
    const end = to.t.clone().add(to.playDuration ?? to.T);
    if (from.t.compare(end) >= 0)
      return;
    const shifts = state.timeline.pitchShift;
    const changes = shifts.slice(nextIndex(shifts, from.t));
    changes.splice(nextIndex(changes, end), 0, { at: end, value: state.stateAt(end).pitchShift });
    const delta = this.ast.shift * 12;
    state.pitchShift += delta;
    for (const { at, value } of changes) {
      state.stateAt(at).pitchShift = at.compare(end) < 0 ? value + delta : value;
    }
  }
  /** 标号写在首端的 body.left 处 */
  label({ scratch, textMeasurer }) {
    return scratch(this, () => {
      const { font, shift } = this.ast;
      const size = this.ast.size * this.sourceTrack.scale;
      const text = String(Math.abs(shift) * 7 + 1);
      const style = { fontSize: size * 0.6, fontFamily: font, fontStyle: "italic", textAlign: "left", fill: "#000" };
      return { size, text, style, metrics: textMeasurer.measureText(text, style), strokeWidth: Math.max(0.75, size * 0.035) };
    });
  }
  /**
   * 首末端点在同一行时，八度号容下自己的标号：不足时撑开两端之间的距离，同列时向右让出；两端的墨迹记在端点上，包住它的框因此容下
   *
   * 同一行上八度号伸出两端锚点的距离与最小外宽（见 reserveSpan）：标号从首端的 body.left 起，末端钩的半个线宽在 body 之外；
   * 跨列时标号不越过末端钩；同一主体上的末端钩可能伸到标号左边（如零宽的增时线），外沿也算上它
   */
  prepareHorizontal(lines, context) {
    const [head, tail] = this.endPoints;
    const view = lines[context.lineOf(head)];
    if (!view || context.lineOf(tail) !== view.index || view.columnOf(head) < 0 || view.columnOf(tail) < 0)
      return;
    const from = context.hostOf(head), to = context.hostOf(tail);
    const { metrics, strokeWidth } = this.label(context);
    const start = from.ports["body.left"]?.x ?? 0;
    const end = to.ports["body.right"]?.x ?? to.box.w;
    const over = from === to ? Math.max(0, start - end + strokeWidth / 2) : 0;
    reserveSpan(view, head, tail, {
      left: from.box.anchor - start + over,
      right: end - to.box.anchor + strokeWidth / 2,
      width: metrics.w + (from === to ? over : strokeWidth)
    });
  }
  createGeometry(context) {
    const { line } = context;
    const [head, tail] = this.endPoints;
    const firstLine = context.lineOf(head);
    const lastLine = context.lineOf(tail);
    if (context.lines[firstLine].columnOf(head) < 0 || context.lines[lastLine].columnOf(tail) < 0) {
      return { regions: [], paint() {
      } };
    }
    const [from, to] = this.endPoints.map(context.hostOf);
    const above = this.ast.shift > 0;
    const track = from.node.track;
    const { size, text, style, metrics, strokeWidth } = this.label(context);
    const lineStyle = { stroke: "#000", strokeWidth };
    const dash = size * 0.22;
    const dashStep = dash + size * 0.14;
    const halfStroke = strokeWidth / 2;
    const hook = size * 0.45;
    const gap = size * 0.2;
    const labelGap = size * 0.08;
    const labelTop = above ? -halfStroke : halfStroke - metrics.h;
    const labelY = labelTop + metrics.baseline;
    const first = line === firstLine;
    const last = line === lastLine;
    const span = context.lineSpan(line, track);
    let left = first ? from.box.x + (from.ports["body.left"]?.x ?? 0) : span.left;
    let right = last ? to.box.x + (to.ports["body.right"]?.x ?? to.box.w) : span.right;
    if (left > right)
      [left, right] = [right, left];
    const lineStart = first ? left + metrics.w + labelGap : left;
    const part = (x, y, w, h) => ({ x, y, w, h });
    const parts = lineStart < right ? [part(lineStart - halfStroke, -halfStroke, right - lineStart + strokeWidth, strokeWidth)] : [];
    if (first)
      parts.push(part(left, labelTop, metrics.w, metrics.h));
    if (last)
      parts.push(part(right - halfStroke, above ? -halfStroke : -hook - halfStroke, strokeWidth, hook + strokeWidth));
    const region = part(0, 0, 0, 0);
    unionLayoutBoxes(region, parts);
    const axis = context.getVisualAxis(track);
    let lineY = above ? Infinity : -Infinity;
    for (const part2 of parts) {
      const extent = context.getRangeExtents({ left: part2.x, right: part2.x + part2.w }, track);
      if (!extent)
        continue;
      lineY = above ? Math.min(lineY, extent.top - gap - part2.y - part2.h) : Math.max(lineY, extent.bottom + gap - part2.y);
    }
    if (!Number.isFinite(lineY)) {
      const extent = context.getRangeExtents(first || last ? this.endPoints : void 0, track);
      lineY = above ? (extent?.top ?? axis) - gap - (region.y + region.h) : (extent?.bottom ?? axis) + gap - region.y;
    }
    for (const part2 of parts)
      part2.y += lineY;
    region.y += lineY;
    return {
      regions: [region],
      occupancy: parts,
      paint(painter) {
        for (let x = lineStart; x < right; x += dashStep) {
          painter.drawLine(x, lineY, Math.min(x + dash, right), lineY, lineStyle);
        }
        if (first)
          painter.drawText(text, left, lineY + labelY, style);
        if (last)
          painter.drawLine(right, lineY, right, lineY + (above ? hook : -hook), lineStyle);
      }
    };
  }
};

// node_modules/jpfun/dist/lowering/accidentalMemory.js
var AccidentalMemory = class {
  memory = /* @__PURE__ */ new Map();
  // 每个声部本小节的变音：声部轨道 → (键 → 半音偏移，# 为 +1、n 为 0)
  events = [];
  // 本列登记的读写与清空
  staged = [];
  // 当前时刻的写入，时刻推进时才提交
  now = [];
  reads = 0;
  /** 在列内时刻 time 处理 run。一列默认都在时刻 0，倚音成员在宿主之前或之后；嵌套时逐级细分，缺省的级为 0 */
  at(time, run) {
    this.now.push(time);
    try {
      return run();
    } finally {
      this.now.pop();
    }
  }
  /** 登记一个音：结算时读到前文，resolve 返回要写入的半音偏移，不写返回 undefined */
  read(track, key, resolve2) {
    const owner = track.voiceRoot;
    this.events.push({ time: [...this.now], run: () => {
      const bar = this.scope(owner);
      const offset = resolve2({ key, bar, seq: this.reads++, prior: bar.get(key) ?? 0 });
      if (offset !== void 0)
        this.staged.push([owner, key, offset]);
    } });
  }
  /** 小节线清本轨及其子孙轨道（stack 的分支轨道跨小节复用）；转调不传 track，全部清空 */
  clear(track) {
    this.events.push({ time: [...this.now], run: () => {
      if (!track)
        return this.memory.clear();
      for (const owner of this.memory.keys())
        if (owner.within(track))
          this.memory.delete(owner);
    } });
  }
  /** 列末按时刻结算；同一时刻按处理顺序执行 */
  commit() {
    const { events } = this;
    if (!events.length)
      return;
    events.sort(byTime);
    for (let i = 0; i < events.length; i++) {
      if (i > 0 && compareTime(events[i - 1].time, events[i].time))
        this.flush();
      events[i].run();
    }
    events.length = 0;
    this.flush();
  }
  flush() {
    for (const [owner, key, offset] of this.staged)
      this.scope(owner).set(key, offset);
    this.staged.length = 0;
  }
  /** 当前小节的记忆；清空后会换成新的 Map，因此也作为小节的身份 */
  scope(owner) {
    let map = this.memory.get(owner);
    if (!map)
      this.memory.set(owner, map = /* @__PURE__ */ new Map());
    return map;
  }
};
var byTime = (a, b) => compareTime(a.time, b.time);
function compareTime(a, b) {
  for (let i = 0; i < a.length || i < b.length; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff)
      return diff;
  }
  return 0;
}

// node_modules/jpfun/dist/lowering/loweringContext.js
var LoweringContext = class _LoweringContext {
  activeFinalizers = /* @__PURE__ */ new Map();
  forks = /* @__PURE__ */ new Map();
  cnt = 0;
  // 生成唯一id的计数器
  usedTracks = /* @__PURE__ */ new Set();
  temporalObservers;
  currentScope = { id: /* @__PURE__ */ Symbol(), groups: [] };
  /** 不推进时间的附属对象 */
  attachments = [];
  /**
   * 一个 AST 节点可能不产生 temporal，也可能产生多个 temporal
   * 不包含子节点的 TemporalNode
   */
  astToTemporal = /* @__PURE__ */ new Map();
  /** 收集本轮 lowering 产生的诊断信息 */
  diagnostics = [];
  /**
   * 完整 lowering 入口
   *
   * 每次调用都会重置本轮产生的数据，可以复用同一个 LoweringContext
   */
  lowerDocument(node, diagnostics = []) {
    this.cnt = 0;
    this.usedTracks.clear();
    this.activeFinalizers.clear();
    this.forks = /* @__PURE__ */ new Map();
    this.temporalObservers = void 0;
    this.currentScope = { id: /* @__PURE__ */ Symbol(), groups: [] };
    this.attachments = [];
    this.astToTemporal = /* @__PURE__ */ new Map();
    this.diagnostics = diagnostics;
    const rootTrack = new Track();
    const duration = new Fraction();
    const columns = this.trackedEvents(node, duration, rootTrack);
    const timeOrder = [];
    this.solidifyColumns(columns, duration, timeOrder);
    if (this.currentScope.groups.length > 0)
      throw new Error("Lowering groups must be closed before post-processing");
    const result = {
      diagnostics: this.diagnostics,
      columns,
      timeOrder,
      forks: this.forks,
      attachments: this.attachments,
      astToTemporal: this.astToTemporal,
      duration,
      rootTrack,
      tracks: [...this.usedTracks]
    };
    const scheduled = [...this.activeFinalizers].sort((left, right) => left[1] - right[1]);
    for (const [finalize] of scheduled)
      finalize(result);
    return result;
  }
  /**
   * 固化时间状态和最终时长
   */
  solidifyColumns(columns, duration, timeOrder) {
    const state = {
      keySignature: DEFAULT_TONALITY,
      accidentals: new AccidentalMemory(),
      visit(node) {
        if (node.foldedInto)
          node.t.copyFrom(node.foldedInto.t);
        timeOrder.push(node);
        return node.onTimeState?.(state);
      }
    };
    const timeOffset = new Fraction();
    const end = new Fraction();
    for (const column of columns) {
      if (!timeOffset.isZero())
        column.shiftTime(timeOffset);
      let insertion;
      for (let i = 0; i < column.length; i++) {
        const node = column[i];
        const offset = state.visit(node);
        if (offset && offset.compare(insertion ?? 0) > 0)
          insertion = offset;
        if (!offset && timeOffset.isZero())
          continue;
        end.copyFrom(node.t).add(node.T);
        if (end.compare(duration) > 0)
          duration.copyFrom(end);
      }
      state.accidentals.commit();
      if (insertion)
        timeOffset.add(insertion);
    }
  }
  /**
   * 开始一个 lowering 分组作用域
   * group 可以观察当前子树产生的 TemporalNode 和 attachment
   */
  beginLoweringGroup(owner, group) {
    this.currentScope.groups.push({ owner, group, firstOrder: this.cnt });
  }
  /**
   * 结束最近的分组并返回它
   * 调用方可在退出分组后按需注册自身 attachment，天然实现由内向外计算边界
   */
  endLoweringGroup(owner) {
    const active = this.currentScope.groups.pop();
    if (!active)
      throw new Error("No active lowering group to end");
    if (active.owner !== owner)
      throw new Error("Lowering groups must end in reverse order");
    return active.group;
  }
  /** 登记本轮需要执行的收尾回调；order 越小越先执行，默认 0 */
  deferFinalize(finalize, order = 0) {
    const current = this.activeFinalizers.get(finalize);
    if (current === void 0 || order < current) {
      this.activeFinalizers.set(finalize, order);
    }
  }
  /** 当前隔离域身份；与 track 组合即可把折叠内部事件与外层同轨隔离 */
  get scope() {
    return this.currentScope.id;
  }
  /** 按 factory 获取或懒创建本轮文档级时间事件观察者，随每次 lowerDocument 重置 */
  useTemporalObserver(factory) {
    const map = this.temporalObservers ??= /* @__PURE__ */ new Map();
    const existing = map.get(factory);
    if (existing)
      return existing;
    const observer = factory(this);
    map.set(factory, observer);
    return observer;
  }
  /**
   * 注册不推进时间的附属对象
   * 被 tie、beam、box 等函数使用
   */
  addAttachment(attachment) {
    this.attachments.push(attachment);
    let earliest = this.cnt;
    for (let scope = this.currentScope; scope; scope = scope.parent) {
      const { groups } = scope;
      for (let i = groups.length - 1; i >= 0; i--) {
        const { group, firstOrder } = groups[i];
        if (firstOrder <= earliest)
          group.onAttachment?.(attachment);
      }
      const members = scope.expose?.(attachment);
      if (!members)
        break;
      for (const node of members)
        earliest = Math.min(earliest, node.order);
    }
  }
  /** 查询 AST 自己产生的 temporal；是否沿 foldedInto 投影由调用者决定 */
  getTemporalNodes(ast) {
    return this.astToTemporal.get(ast) ?? [];
  }
  /**
   * 隔离成员事件和配对作用域。附件默认也隔离
   * expose 返回一组事件时，覆盖它们的外层分组也能观察到该附件；返回 undefined 则止于当前作用域
   *
   * 复合节点把子树折叠成一个符号时，成员不是外层分组的成员，宿主才是。
   * 否则 voice 的歌词按下标配对时，一个和弦会占掉成员数加一个槽位，
   * 而这些槽位都在同一个 x 上，后面的音符全部对不上歌词。
   */
  isolateFromLoweringGroups(run, expose) {
    const parent = this.currentScope;
    this.currentScope = { id: /* @__PURE__ */ Symbol(), groups: [], parent, expose };
    try {
      return run();
    } finally {
      this.currentScope = parent;
    }
  }
  /**
   * 递归展开一棵子树，得到它的时间列与结束时间
   * @param timeOffset 当前节点的时间偏移量（单位QN） 由父节点传入，会被原地修改
   * @param track 当前所在的纵向音轨
   * @param columns 当前时间列数组，会被原地修改
   */
  trackedEvents(node, timeOffset, track, columns = []) {
    this.appendEvents(node.loweringEnter(this, track), node, timeOffset, track, columns);
    const model = node.timeFlowModel(this);
    if (model) {
      switch (model.mode) {
        case "sequence":
          {
            for (const c of model.children) {
              this.trackedEvents(c, timeOffset, track, columns);
            }
          }
          break;
        case "parallel":
          {
            const { tracks: spec, children, memberOffset = 0 } = model;
            const { hostIndex = 0 } = spec;
            const count = hostIndex === null ? children.length : children.length - 1;
            const group = track.group(spec, memberOffset + count);
            const branches = [];
            const ends = [];
            const forks = [];
            for (let i = 0, member = memberOffset; i < children.length; i++) {
              const c = children[i];
              const branchTrack = i === hostIndex ? track : group.members[member++];
              const fresh = branchTrack !== track && !this.usedTracks.has(branchTrack);
              const branchTime = timeOffset.clone();
              const branch = this.trackedEvents(c, branchTime, branchTrack);
              if (branch.length === 0) {
                this.diagnostics.push(Diagnostic.warning.ZeroTimeTrack(c.sourceSpan, i + 1));
                continue;
              }
              branches.push(branch);
              ends.push(branchTime);
              if (fresh)
                forks.push(branchTrack);
            }
            const first = columns.length;
            const end = _LoweringContext.anchorAlign(branches, ends, columns);
            if (forks.length) {
              const head = columns[first][0];
              this.forks.set(head, forks.concat(this.forks.get(head) ?? []));
            }
            if (end && end.compare(timeOffset) > 0)
              timeOffset.copyFrom(end);
          }
          break;
      }
    }
    this.appendEvents(node.loweringExit(this, track, timeOffset), node, timeOffset, track, columns);
    return columns;
  }
  /**
   * 将 hook 返回的事件规范化、加入索引与分组，再追加到时间列
   * 原地修改 timeOffset
   */
  appendEvents(events, owner, timeOffset, track, columns) {
    let eventEnd;
    for (const event of events) {
      event.t.add(timeOffset);
      this.usedTracks.add(track);
      event.track = track;
      event.ast ??= owner;
      event.order = this.cnt++;
      event.mergeKey ??= event.order / (Number.MAX_SAFE_INTEGER + 1);
      const indexed = this.astToTemporal.get(event.ast);
      if (indexed)
        indexed.push(event);
      else
        this.astToTemporal.set(event.ast, [event]);
      if (this.temporalObservers) {
        for (const observer of this.temporalObservers.values())
          observer.onTemporal(event);
      }
      const { groups } = this.currentScope;
      for (let i = groups.length - 1; i >= 0; i--) {
        groups[i].group.onTemporal?.(event);
      }
      const end = (eventEnd ??= new Fraction()).copyFrom(event.t).add(event.T);
      if (end.compare(timeOffset) > 0)
        timeOffset.copyFrom(end);
      columns.push(new TimeColumn(event));
    }
  }
  /**
   * 多轨时间上的 ANCHOR 对齐形成列，被 trackedEvents 在中间使用。会修改时间
   * @param tracks 多个非空的 trackedEvents 结果
   * @param ends 各轨道的结束时刻，会被原地平移
   * @param result 锚点对齐后的列追加到这里，多轨道相同时间的会被合并为一个列
   * @returns 对齐后最晚的轨道结束时刻；没有轨道时为 undefined
   */
  static anchorAlign(tracks, ends, result) {
    const l = tracks.length;
    if (l <= 1) {
      if (l === 1)
        for (const column of tracks[0])
          result.push(column);
      return ends[0];
    }
    const p = new Uint32Array(l);
    const dt = Array.from({ length: l }, () => new Fraction());
    const anchorBuffer = [];
    const end = new Fraction();
    const heap = new HeapSort(l);
    for (let i = 0; i < l; i++)
      heap.push({ e: tracks[i][0], i });
    const fetchNext = (i) => {
      const e = tracks[i][++p[i]];
      if (e) {
        if (!dt[i].isZero())
          e.shiftTime(dt[i]);
        heap.push({ e, i });
      } else if (ends[i].add(dt[i]).compare(end) > 0) {
        end.copyFrom(ends[i]);
      }
    };
    while (true) {
      const front = heap.pop();
      if (front === void 0) {
        if (anchorBuffer.length === 0)
          break;
        const maxT = end.clone();
        for (const { e } of anchorBuffer)
          if (e.t.compare(maxT) > 0)
            maxT.copyFrom(e.t);
        const container = anchorBuffer[0].e;
        for (const { e, i } of anchorBuffer) {
          if (e !== container)
            container.append(e);
          dt[i].add(maxT).sub(e.t);
          fetchNext(i);
        }
        anchorBuffer.length = 0;
        container.t = maxT;
        container.sort((a, b) => a.order - b.order);
        result.push(container);
        continue;
      }
      if (front.e.mergeKey === MERGE_KEY_ANCHOR) {
        anchorBuffer.push(front);
        continue;
      }
      const consumed = [front.i];
      while (true) {
        const f = heap.front();
        if (!f || !f.e.t.equals(front.e.t) || f.e.mergeKey !== front.e.mergeKey)
          break;
        heap.pop();
        front.e.append(f.e);
        consumed.push(f.i);
      }
      result.push(front.e);
      for (const i of consumed)
        fetchNext(i);
    }
    return end;
  }
};
var TimeColumn = class extends Array {
  // map/filter/slice 默认会用本类重建，而构造器会把长度当事件用；统一退回普通数组
  static get [Symbol.species]() {
    return Array;
  }
  mergeKey;
  constructor(n) {
    super(1);
    this.mergeKey = n.mergeKey;
    this[0] = n;
  }
  get t() {
    return this[0].t;
  }
  set t(value) {
    for (let i = 0; i < this.length; i++)
      this[i].t.copyFrom(value);
  }
  shiftTime(offset) {
    for (let i = 0; i < this.length; i++)
      this[i].t.add(offset);
  }
  /** 合列：把另一列的事件追加到本列 */
  append(other) {
    for (let i = 0; i < other.length; i++)
      this[this.length] = other[i];
  }
};
function heapItemCmp(a, b) {
  const timeOrder = a.e.t.compare(b.e.t);
  if (timeOrder !== 0)
    return timeOrder;
  if (a.e.mergeKey !== b.e.mergeKey)
    return a.e.mergeKey < b.e.mergeKey ? -1 : 1;
  return a.i - b.i;
}
var HeapSort = class extends Array {
  validLen = 0;
  constructor(n) {
    super(n);
  }
  front() {
    if (this.validLen === 0)
      return void 0;
    return this[0];
  }
  push(item) {
    this[this.validLen] = item;
    this.up(this.validLen++);
    return this.validLen;
  }
  pop() {
    if (this.validLen === 0)
      return void 0;
    const item = this[0];
    this[0] = this[--this.validLen];
    this[this.validLen] = void 0;
    this.down(0);
    return item;
  }
  up(i) {
    const item = this[i];
    while (i > 0) {
      const parent = i - 1 >> 1;
      if (heapItemCmp(item, this[parent]) >= 0)
        break;
      this[i] = this[parent];
      i = parent;
    }
    this[i] = item;
  }
  down(i) {
    const item = this[i];
    while (true) {
      let left = (i << 1) + 1;
      let right = left + 1;
      if (left >= this.validLen)
        break;
      let minChild = left;
      if (right < this.validLen && heapItemCmp(this[right], this[left]) < 0)
        minChild = right;
      if (heapItemCmp(this[minChild], item) >= 0)
        break;
      this[i] = this[minChild];
      i = minChild;
    }
    this[i] = item;
  }
};

// node_modules/jpfun/dist/functions/rest/index.js
var RestNode = class _RestNode extends ASTFunctionNode {
  static def = {
    name: ["rest"],
    description: "\u591A\u5C0F\u8282\u4F11\u6B62",
    details: `~~~jpfun
@meter(4,4) | @rest(19) |
~~~
\u4F7F\u7528\u5F53\u524D\u62CD\u53F7\u4EA7\u751F 19 \u4E2A\u6574\u5C0F\u8282\u7684\u9759\u97F3\uFF08\u5FC5\u987B\u5148\u58F0\u660E\u62CD\u53F7\uFF09`,
    args: [
      {
        name: "n",
        description: "\u4F11\u6B62\u7684\u5C0F\u8282\u6570",
        type: "number",
        default: 1
      },
      {
        name: "width",
        description: "\u6A2A\u7EBF\u7684\u6700\u5C0F\u5BBD\u5EA6",
        type: "length",
        default: { px: 0, em: 3 }
      },
      {
        name: "size",
        description: "\u6570\u5B57\u5B57\u53F7\u4E0E\u7B14\u753B\u5C3A\u5BF8",
        type: "length",
        default: { px: 0, em: 1 }
      }
    ]
  };
  count;
  width;
  size;
  font;
  weight;
  constructor(span, args, ctx, parent = null) {
    super(span, parent);
    const [count, width, size] = this.getArgValue(args, ctx);
    if (!Number.isSafeInteger(count) || count <= 0 || count > 4294967295) {
      throw new ErrorDiagnostic("E_REST_COUNT", "@rest \u7684 n \u5FC5\u987B\u662F\u6B63\u6574\u6570\uFF0C\u4E14\u4E0D\u80FD\u8D85\u51FA\u652F\u6301\u8303\u56F4", span);
    }
    this.count = count;
    this.width = ctx.length2px(width);
    this.size = ctx.length2px(size);
    if (!Number.isFinite(this.width) || this.width < 0 || !Number.isFinite(this.size) || this.size <= 0) {
      throw new ErrorDiagnostic("E_REST_SIZE", "@rest \u7684 width \u5FC5\u987B\u6709\u9650\u4E14\u975E\u8D1F\uFF0Csize \u5FC5\u987B\u6709\u9650\u4E14\u4E3A\u6B63", span);
    }
    this.font = ctx.variables.numberfont;
    this.weight = ctx.variables.numberweight;
  }
  // 可以被 volta 这样的标记
  labelable() {
    return this;
  }
  loweringEnter(ctx) {
    ctx.deferFinalize(_RestNode.loweringFinalize, -10);
    return [new RestTemporal(this)];
  }
  static loweringFinalize(result) {
    const rests = /* @__PURE__ */ new Map();
    let order = 0;
    for (const events of result.astToTemporal.values())
      for (const event of events) {
        order = Math.max(order, event.order + 1);
        if (!(event instanceof RestTemporal) || event.measureDuration.isZero())
          continue;
        const host = event.rootHost;
        if (host.mergeKey !== MERGE_KEY_INSERTION || host.track !== event.track)
          continue;
        const first = rests.get(host);
        if (!first || event.order < first.order)
          rests.set(host, event);
      }
    if (!rests.size)
      return;
    function firstOnTrack(host) {
      let first;
      for (const member of noteMembers(host)) {
        if (!member.noteRole || member instanceof RestTemporal)
          continue;
        if (member.track === host.track && (!first || member.order < first.order))
          first = member;
      }
      return first;
    }
    const columns = [];
    const afterRest = /* @__PURE__ */ new Set();
    for (const column of result.columns) {
      columns.push(column);
      if (!afterRest.size && column.mergeKey !== MERGE_KEY_INSERTION)
        continue;
      let longest;
      for (let i = 0; i < column.length; i++) {
        const node = column[i];
        if (node.T.compare(0) <= 0)
          continue;
        const first = afterRest.delete(node.track) ? firstOnTrack(node) : void 0;
        if (first?.noteRole === "sustain") {
          throw new ErrorDiagnostic("E_REST_SUSTAIN", "\u589E\u65F6\u7EBF\u4E0D\u80FD\u5EF6\u7EED\u6574\u5C0F\u8282\u4F11\u6B62", first.ast.sourceSpan);
        }
        const rest = rests.get(node);
        if (!rest)
          continue;
        afterRest.add(node.track);
        if (!longest || rest.T.compare(longest.T) > 0)
          longest = rest;
      }
      if (!longest || longest.ast.count === 1)
        continue;
      const time = column.t.clone();
      for (let index = 1; index < longest.ast.count; index++) {
        time.add(longest.measureDuration);
        const boundary = new TemporalNodeBase();
        boundary.ast = new ASTNodeBase(longest.ast.sourceSpan, longest.ast);
        boundary.t.copyFrom(time);
        boundary.track = longest.track;
        boundary.order = order++;
        boundary.mergeKey = MERGE_KEY_ANCHOR;
        result.astToTemporal.set(boundary.ast, [boundary]);
        columns.push(new TimeColumn(boundary));
      }
    }
    result.columns = columns;
  }
  toString() {
    return `@rest(${this.count})`;
  }
};
var RestTemporal = class extends TemporalNodeBase {
  ast;
  mergeKey = MERGE_KEY_INSERTION;
  measureDuration = new Fraction();
  get noteRole() {
    return "silent";
  }
  constructor(ast) {
    super();
    this.ast = ast;
  }
  onTimeState(state) {
    const measure = state.meter;
    if (!(measure instanceof Fraction)) {
      throw new ErrorDiagnostic("E_REST_METER", "\u6574\u5C0F\u8282\u4F11\u6B62\u524D\u5FC5\u987B\u6709\u5B9E\u9645\u751F\u6548\u7684\u663E\u5F0F\u62CD\u53F7", this.ast.sourceSpan);
    }
    if (!Number.isSafeInteger(measure.numerator * this.ast.count)) {
      throw new ErrorDiagnostic("E_REST_COUNT", "@rest \u7684\u603B\u65F6\u503C\u8D85\u51FA\u652F\u6301\u8303\u56F4", this.ast.sourceSpan);
    }
    this.measureDuration.copyFrom(measure);
    this.T.copyFrom(measure).mul(this.ast.count);
    return this.T;
  }
  emitPlayback(emitter) {
    emitter.span({ start: emitter.start, end: emitter.end });
  }
  prepareLayout(host, context) {
    const size = sizeOf(this);
    const { box } = host;
    const alpha = 6 / Math.sqrt(this.T.toNumber());
    host.springConfig.alpha_L = host.springConfig.alpha_R = alpha;
    const textStyle = Object.freeze({ fontSize: size, fontFamily: this.ast.font, fontWeight: this.ast.weight, textAlign: "center" });
    const metrics = context.textMeasurer.measureText(String(this.ast.count), textStyle);
    const lineWidth = Math.max(this.ast.width, metrics.w + size * 0.5);
    host.data = { textStyle, metrics, lineWidth };
    box.w = lineWidth + size * 0.25;
    box.h = metrics.h + size * 0.5;
    box.anchor = size * 0.4;
    box.visualAxis = box.h - size * 0.65 / 2;
  }
  prepareHorizontal(_host, line) {
    let node = this;
    while (line.columnOf(node) < 0 && node.foldedInto)
      node = node.foldedInto;
    const column = line.columnOf(node);
    if (column < 0)
      return;
    const barAt = (index) => line.columns[index]?.find((host) => host.node.track === node.track && host.node.mergeKey === MERGE_KEY_ANCHOR)?.node ?? node;
    const snug = ({ start, snug: snug2 }) => snug2(start);
    const before = barAt(column - 1);
    if (before !== node) {
      const gap = sizeOf(this) * 0.25;
      line.registerHorizontalLayoutHook([node, node], ({ start, separate }) => separate(start, gap));
      line.registerHorizontalLayoutHook([before, node], snug);
    }
    const after = barAt(column + 1);
    if (after !== node)
      line.registerHorizontalLayoutHook([node, after], snug);
  }
  paint({ box, data: { textStyle, metrics, lineWidth } }, painter) {
    const size = textStyle.fontSize;
    const left = box.x;
    const axis = box.y + box.visualAxis;
    const stroke = size * 0.12;
    const barStroke = stroke * 2;
    const capHeight = size * 0.65;
    const style = { fill: "#000" };
    painter.drawRect(left, axis - barStroke / 2, lineWidth, barStroke, style);
    painter.drawRect(left, axis - capHeight / 2, stroke, capHeight, style);
    painter.drawRect(left + lineWidth - stroke, axis - capHeight / 2, stroke, capHeight, style);
    painter.drawText(String(this.ast.count), left + lineWidth / 2, box.y + metrics.baseline, textStyle);
  }
};

// node_modules/jpfun/dist/layout/page.js
function isPageStart(boundary) {
  return "config" in boundary;
}
function columnBreak(column) {
  let page;
  let gap;
  for (let i = 0; i < column.length; i++) {
    const br = column[i].addon?.breakBefore;
    if (!br)
      continue;
    if (isPageStart(br))
      page = br;
    else
      gap = gap ? { gap: Math.max(gap.gap, br.gap), minGap: Math.max(gap.minGap, br.minGap) } : br;
  }
  return page ?? gap;
}
var PageLayoutError = class extends Error {
  line;
  requiredHeight;
  availableHeight;
  constructor(line, requiredHeight, availableHeight) {
    super(`Page cannot fit layout line ${line}: requires ${requiredHeight}px, available ${availableHeight}px`);
    this.line = line;
    this.requiredHeight = requiredHeight;
    this.availableHeight = availableHeight;
    this.name = "PageLayoutError";
  }
};
var DEFAULT_PAGE_CONFIG = Object.freeze({
  width: 794,
  height: Infinity,
  marginTop: 45,
  marginBottom: 48,
  marginLeft: 40,
  marginRight: 40,
  fillRatio: 0.5,
  numbering: "",
  barNumbering: "",
  numberingFont: ""
});
function paginateLayoutLines(lines, measure) {
  const pages = [];
  const lineTops = [];
  let pageTop = 0;
  let start = 0;
  let page = DEFAULT_PAGE_CONFIG;
  while (start < lines.length) {
    page = lines[start].pageStart?.config ?? page;
    const availableHeight = page.height - page.marginTop - page.marginBottom;
    let lastHeight = measure(start).height;
    let minY = 0, maxY = lastHeight;
    if (maxY > availableHeight + 1e-6)
      throw new PageLayoutError(start, maxY, availableHeight);
    lineTops[start] = 0;
    let end = start + 1;
    for (; end < lines.length && !lines[end].pageStart; end++) {
      const { height: height2, gap } = measure(end);
      const y = lineTops[end - 1] + lastHeight + gap;
      const top = Math.min(minY, y), bottom = Math.max(maxY, y + height2);
      if (bottom - top > availableHeight + 1e-6)
        break;
      lineTops[end] = y;
      lastHeight = height2;
      minY = top;
      maxY = bottom;
    }
    const contentHeight = maxY - minY;
    const share = Number.isFinite(page.height) && end < lines.length && lines[end].pageStart?.justify !== false ? Math.max(0, availableHeight - contentHeight) / (end - start) : 0;
    const origin = pageTop + page.marginTop - minY;
    for (let i = start; i < end; i++) {
      lineTops[i] += origin + (i - start) * share;
    }
    const height = Number.isFinite(page.height) ? page.height : page.marginTop + contentHeight + page.marginBottom;
    pages.push({
      config: page,
      bounds: {
        x: 0,
        y: pageTop,
        w: page.width,
        h: height
      },
      lineStart: start,
      lineEnd: end
    });
    pageTop += height;
    start = end;
  }
  return { pages, lineTops };
}
var PAGE_NUMBER_FONT_SIZE = 16;
var PAGE_NUMBER_STYLE = { fontSize: PAGE_NUMBER_FONT_SIZE, textAlign: "center", fill: "#606060" };
function formatPageNumber(pattern, current, total) {
  const last = pattern.lastIndexOf("1");
  const hasTotal = pattern.indexOf("1") !== last;
  return pattern.replace(/1/g, (_, index) => String(hasTotal && index === last ? total : current));
}
function placePageNumbers(lines, pages, textMeasurer) {
  const start = lines.find((line) => line.pageStart?.config.numbering)?.pageStart;
  if (!start)
    return void 0;
  const marks = pages.flatMap(({ bounds: page, config }, index) => {
    if (!config.numbering)
      return [];
    const style = { ...PAGE_NUMBER_STYLE, fontFamily: config.numberingFont };
    const text = formatPageNumber(config.numbering, index + 1, pages.length);
    const { w, h, baseline } = textMeasurer.measureText(text, style);
    const center = page.y + page.h - config.marginBottom / 2;
    return [{ text, x: page.x + page.w / 2, y: center - h / 2 + baseline, w, h, baseline, style }];
  });
  return {
    kind: "page-number",
    layer: "foreground",
    sourceSpan: start.sourceSpan,
    regions: marks.map(({ x, y, w, h, baseline }) => ({ x: x - w / 2, y: y - baseline, w, h })),
    paint(painter) {
      for (const mark of marks)
        painter.drawText(mark.text, mark.x, mark.y, mark.style);
    }
  };
}
function splitLayoutLines(result) {
  const lines = [];
  const indices = /* @__PURE__ */ new WeakMap();
  let currentLine = { config: DEFAULT_PAGE_CONFIG, columns: [] };
  const latestEnd = new Fraction(), end = new Fraction();
  let sustained;
  for (const column of result.columns) {
    const boundary = columnBreak(column);
    if (boundary) {
      if (sustained && latestEnd.compare(column.t) > 0)
        throw Diagnostic.error.BreakInsideEvent(sustained.ast.sourceSpan);
      if (!isPageStart(boundary) || lines.length || currentLine.columns.length || currentLine.pageStart) {
        lines.push(currentLine);
        currentLine = { config: currentLine.config, columns: [] };
      }
      if (isPageStart(boundary)) {
        currentLine.pageStart = boundary;
        currentLine.config = boundary.config;
      } else
        currentLine.breakBefore = boundary;
    }
    const visibleColumn = [];
    for (let i = 0; i < column.length; i++) {
      const node = column[i];
      indices.set(node, lines.length);
      if (node.visual)
        visibleColumn.push(node);
      if (!node.T.isZero() && end.copyFrom(node.t).add(node.T).compare(latestEnd) > 0) {
        latestEnd.copyFrom(end);
        sustained = node;
      }
    }
    if (visibleColumn.length)
      currentLine.columns.push(visibleColumn);
  }
  if (currentLine.columns.length || currentLine.pageStart || !lines.length)
    lines.push(currentLine);
  const lineOf = (node) => {
    const line = indices.get(node.rootHost);
    if (line === void 0)
      throw new RangeError("Event does not belong to this layout");
    return line;
  };
  return { lines, lineOf };
}

// node_modules/jpfun/dist/functions/page/numbering.js
var referenceOf = (view, host) => view.trackRuns.get(host.node.track)?.find((item) => !item.node.T.isZero()) ?? host;
var BarNumberAttachment = class {
  measureFirst;
  anchored;
  kind = "bar-number";
  layer = "foreground";
  sourceSpan = void 0;
  constructor(measureFirst, anchored2) {
    this.measureFirst = measureFirst;
    this.anchored = anchored2;
  }
  /** 端点都在某行行首列的附件（连谱号），按行；行划分之后不再变 */
  startsOf(lines, context) {
    return context.scratch(this, () => {
      const starts = /* @__PURE__ */ new Map();
      for (const attachment of this.anchored) {
        const line = context.lineOf(attachment.endPoints[0]);
        const view = lines[line];
        if (!view?.columns[0]?.length || !attachment.endPoints.every((node) => view.columnOf(node) === 0))
          continue;
        const list = starts.get(line);
        if (list)
          list.push(attachment);
        else
          starts.set(line, [attachment]);
      }
      return starts;
    });
  }
  /** 各行的小节号：首个有内容的行不标号，其后各行只在行首恰为小节首列时标号 */
  numbersOf({ lines, pageOfLine, scratch }) {
    return scratch(this.measureFirst, () => {
      const numbers = /* @__PURE__ */ new Map();
      let started = false;
      for (const { index, columns } of lines) {
        const first = columns.find((column) => column.some((host) => !host.node.T.isZero()));
        if (!first)
          continue;
        const number2 = this.measureFirst.get(first[0].node);
        if (started && number2 !== void 0 && pageOfLine(index).barNumbering)
          numbers.set(index, number2);
        started = true;
      }
      return numbers;
    });
  }
  /**
   * 落在整行之上，读各个整行（谱身可能由其中的记谱法附件画出）、行首列各声部的参照主体与只挂在行首列上的附件；
   * 还读行结构，横向固定在页边：行首的主体或框后置横移时，小节号不跟着离开页边
   */
  reads(lines, context) {
    const starts = this.startsOf(lines, context);
    return lines.flatMap((view) => {
      const [first] = view.columns;
      if (!first)
        return [view];
      return [view, { line: view.index, track: first[0].node.track }, ...first.map((host) => referenceOf(view, host).node), ...starts.get(view.index) ?? []];
    });
  }
  createGeometry(context) {
    const { line } = context;
    const number2 = this.numbersOf(context).get(line);
    if (number2 === void 0)
      return { regions: [], paint() {
      } };
    const page = context.pageOfLine(line);
    const firstCol = context.lines[line].columns[0];
    let topHost = firstCol[0];
    for (const host of firstCol)
      if (context.getVisualAxis(host.node.track) < context.getVisualAxis(topHost.node.track))
        topHost = host;
    const ref = referenceOf(context.lines[line], topHost);
    const fontSize = sizeOf(ref.node);
    const port = topHost.ports["system.left"];
    const style = {
      fontSize: fontSize * 0.5,
      fontFamily: page.numberingFont,
      textAlign: port ? "center" : "right",
      fill: "#000"
    };
    const text = page.barNumbering.replace("1", String(number2));
    const metrics = context.textMeasurer.measureText(text, style);
    const x = port ? topHost.box.x + port.x : page.marginLeft - fontSize * 0.15;
    const staffTop = context.staffExtent(ref.node.track)?.top ?? ref.box.y + ref.box.visualAxis - fontSize * 0.5;
    let connectorTop = Infinity;
    for (const attachment of this.startsOf(context.lines, context).get(line) ?? []) {
      for (const region2 of context.regionsOf(attachment) ?? [])
        connectorTop = Math.min(connectorTop, region2.y);
    }
    const y = Math.min(staffTop, connectorTop < Infinity ? connectorTop : ref.box.y) - fontSize * 0.04;
    const region = { x: port ? x - metrics.w / 2 : x - metrics.w, y: y - metrics.baseline, w: metrics.w, h: metrics.baseline };
    return {
      regions: [region],
      paint(painter) {
        painter.drawText(text, x, y, style);
      }
    };
  }
};
function registerBarNumbers(result) {
  const measureFirst = /* @__PURE__ */ new Map();
  const measureStart = new Fraction();
  let measureNumber = 1;
  let measureRecorded = false;
  for (const column of result.columns) {
    if (column.mergeKey === MERGE_KEY_ANCHOR) {
      if (column.t.compare(measureStart) > 0) {
        measureNumber++;
        measureStart.copyFrom(column.t);
        measureRecorded = false;
      }
    } else if (!measureRecorded && column.some((node) => !node.T.isZero() && node.visual)) {
      for (const node of column)
        measureFirst.set(node, measureNumber);
      measureRecorded = true;
    }
  }
  const anchored2 = result.attachments.filter((attachment) => isLayoutAttachment(attachment) && !!attachment.endPoints?.length && attachment.endPoints.every((node) => node.t.equals(attachment.endPoints[0].t)));
  result.attachments.push(new BarNumberAttachment(measureFirst, anchored2));
}

// node_modules/jpfun/dist/functions/page/index.js
var px = (value) => ({ px: value, em: 0 });
var PageNode = class _PageNode extends ASTFunctionNode {
  static def = {
    name: ["page"],
    description: "\u5F00\u542F\u4E00\u9875\uFF0C\u53EF\u540C\u65F6\u6539\u53D8\u9875\u9762\u8BBE\u7F6E",
    details: `~~~jpfun
@page(
    width=794px, height=1123px, top=48px, bottom=48px,
    left=40px, right=40px, fillRatio=0.5,
    numbering="1/1", barNumbering="(1)"
)
~~~
\u6587\u6863\u5F00\u5934\u7684 \`@page\` \u5F00\u542F\u9996\u9875\uFF0C\u4EE5\u540E\u6BCF\u6B21\u8C03\u7528\u65B0\u5F00\u4E00\u9875\u3002\u672A\u5199\u7684\u53C2\u6570\u53D6\u5F53\u524D\u4F5C\u7528\u57DF\u7684\u9ED8\u8BA4\u503C\uFF1B\`once=true\` \u4E0D\u6539\u5199\u8FD9\u4E9B\u9ED8\u8BA4\u503C\u3002\u81EA\u52A8\u7EED\u9875\u6CBF\u7528\u5F53\u524D\u9875\u9762\u8BBE\u7F6E\u3002\u884C\u8DDD\u7531 \`@br\` \u8BBE\u7F6E\u3002`,
    args: [
      { name: "width", description: "\u9875\u9762\u5BBD\u5EA6\uFF0C\u987B\u5927\u4E8E\u5DE6\u53F3\u9875\u8FB9\u8DDD\u4E4B\u548C", type: "length", default: px(DEFAULT_PAGE_CONFIG.width) },
      { name: "height", description: "\u9875\u9762\u9AD8\u5EA6\uFF0C\u5C0F\u4E8E\u7B49\u4E8E 0 \u8868\u793A\u4E0D\u81EA\u52A8\u5206\u9875\u3001\u9AD8\u5EA6\u968F\u5185\u5BB9\u589E\u957F\uFF1B\u5BBD\u5EA6\u4E3A `794px` \u65F6\uFF0CA4 \u5BF9\u5E94\u9AD8\u5EA6\u7EA6\u4E3A `1123px`", type: "length", default: px(0) },
      { name: "top", description: "\u9875\u9762\u4E0A\u8FB9\u8DDD", type: "length", default: px(DEFAULT_PAGE_CONFIG.marginTop) },
      { name: "bottom", description: "\u9875\u9762\u4E0B\u8FB9\u8DDD\uFF0C\u542F\u7528\u9875\u7801\u65F6\u81F3\u5C11\u4E3A `16px`", type: "length", default: px(DEFAULT_PAGE_CONFIG.marginBottom) },
      { name: "left", description: "\u9875\u9762\u5DE6\u8FB9\u8DDD", type: "length", default: px(DEFAULT_PAGE_CONFIG.marginLeft) },
      { name: "right", description: "\u9875\u9762\u53F3\u8FB9\u8DDD", type: "length", default: px(DEFAULT_PAGE_CONFIG.marginRight) },
      { name: "numbering", description: "\u9875\u7801\u683C\u5F0F\uFF0C\u7A7A\u503C\u9690\u85CF\uFF1B`1`\uFF1A\u5F53\u524D\u9875\uFF0C`1/1`\uFF1A\u663E\u793A\u5F53\u524D\u9875/\u603B\u9875\u6570", type: "string", default: "" },
      { name: "barNumbering", description: "\u884C\u9996\u5C0F\u8282\u53F7\u683C\u5F0F\uFF0C\u9ED8\u8BA4\u7A7A\u503C\u9690\u85CF\uFF1B`1` \u663E\u793A\u5F53\u524D\u5C0F\u8282\u53F7\uFF0C`(1)` \u663E\u793A\u5E26\u62EC\u53F7\u7684\u5C0F\u8282\u53F7", type: "string", default: "" },
      { name: "font", description: "\u9875\u7801/\u5C0F\u8282\u53F7\u5B57\u4F53\uFF0C\u7A7A\u503C\u6CBF\u7528\u5F53\u524D\u5B57\u4F53\u8BBE\u7F6E", type: "string", default: "" },
      { name: "fillRatio", description: "\u81EA\u7136\u5BBD\u5EA6\u8FBE\u5230\u8BE5\u6BD4\u4F8B\u540E\u6491\u6EE1", type: "number", default: DEFAULT_PAGE_CONFIG.fillRatio },
      { name: "justify", description: "\u7ED3\u675F\u4E0A\u4E00\u9875\u65F6\u662F\u5426\u5206\u914D\u5269\u4F59\u9AD8\u5EA6", type: "boolean", default: true },
      { name: "once", description: "\u53EA\u7528\u4E8E\u672C\u6B21\u8C03\u7528\uFF0C\u4E0D\u6539\u5199\u540E\u7EED @page \u7684\u9ED8\u8BA4\u53C2\u6570", type: "boolean", default: false }
    ]
  };
  config;
  justify;
  constructor(sourceSpan, args, ctx, parent = null) {
    super(sourceSpan, parent);
    const values = this.getArgValue(args, ctx);
    const [w, h, top, bottom, left, right, numbering, barNumbering, font, fillRatio, justify, once] = values;
    const [width, rawHeight, marginTop, marginBottom, marginLeft, marginRight] = [w, h, top, bottom, left, right].map((length) => ctx.length2px(length));
    if (!Number.isFinite(rawHeight) || ![width, marginTop, marginBottom, marginLeft, marginRight].every((n) => Number.isFinite(n) && n >= 0))
      throw new ErrorDiagnostic("E_INVALID_PAGE_CONFIG", "@page \u7684\u5C3A\u5BF8\u5FC5\u987B\u6709\u9650\uFF0C\u8FB9\u8DDD\u4E0D\u80FD\u4E3A\u8D1F", sourceSpan);
    const height = rawHeight <= 0 ? Infinity : rawHeight;
    if (marginLeft + marginRight >= width || marginTop + marginBottom >= height)
      throw new ErrorDiagnostic("E_INVALID_PAGE_CONFIG", "@page \u7684\u8FB9\u8DDD\u6CA1\u6709\u7559\u4E0B\u53EF\u7528\u7684\u5185\u5BB9\u533A\u57DF", sourceSpan);
    if (numbering && marginBottom < PAGE_NUMBER_FONT_SIZE)
      throw new ErrorDiagnostic("E_INVALID_PAGE_CONFIG", "@page \u7684 bottom \u81F3\u5C11\u9700\u8981 {minBottom}px \u624D\u80FD\u653E\u4E0B\u9875\u7801", sourceSpan, { minBottom: PAGE_NUMBER_FONT_SIZE });
    this.config = Object.freeze({ width, height, marginTop, marginBottom, marginLeft, marginRight, numbering, barNumbering, numberingFont: font || ctx.variables.font, fillRatio });
    this.justify = justify;
    if (!once)
      for (const [i, { name }] of _PageNode.def.args.entries()) {
        const argName = name?.toLowerCase();
        if (argName && (args.has(i) || args.has(argName)))
          ctx.setVariable(`page.${argName}`, values[i]);
      }
  }
  loweringEnter(ctx) {
    if (this.config.barNumbering)
      ctx.deferFinalize(registerBarNumbers);
    const node = new TemporalNodeBase();
    node.mergeKey = MERGE_KEY_BREAK;
    node.addon = { breakBefore: this };
    return [node];
  }
  toString() {
    const c = this.config, d = DEFAULT_PAGE_CONFIG;
    const parts = [];
    const addPx = (name, v, def) => {
      if (v !== def)
        parts.push(`${name}=${formatLength({ px: v, em: 0 })}`);
    };
    addPx("width", c.width, d.width);
    if (Number.isFinite(c.height))
      parts.push(`height=${formatLength({ px: c.height, em: 0 })}`);
    addPx("top", c.marginTop, d.marginTop);
    addPx("bottom", c.marginBottom, d.marginBottom);
    addPx("left", c.marginLeft, d.marginLeft);
    addPx("right", c.marginRight, d.marginRight);
    if (c.numbering !== d.numbering)
      parts.push(`numbering=${quoteSourceString(c.numbering)}`);
    if (c.barNumbering !== d.barNumbering)
      parts.push(`barNumbering=${quoteSourceString(c.barNumbering)}`);
    if (c.numberingFont !== DEFAULT_TEXT_FONT)
      parts.push(`font=${quoteSourceString(c.numberingFont)}`);
    if (c.fillRatio !== d.fillRatio)
      parts.push(`fillRatio=${c.fillRatio}`);
    if (!this.justify)
      parts.push("justify=false");
    return `@page(${parts.join(", ")})`;
  }
};

// node_modules/jpfun/dist/functions/program/index.js
var ProgramNode = class extends ASTFunctionNode {
  static def = {
    name: ["program", "instrument"],
    description: "\u8BBE\u7F6E\u5F53\u524D\u97F3\u8F68\u7684 MIDI \u97F3\u8272",
    details: `~~~jpfun
@program(40) 1 2 3
~~~
\u5207\u6362\u4E3A\u5C0F\u63D0\u7434\u97F3\u8272\u3002\u8BBE\u7F6E\u5C06\u4F5C\u7528\u4E8E\u5F53\u524D\u97F3\u8F68\u7684\u540E\u7EED\u97F3\u7B26\u3002`,
    args: [{
      name: "program",
      description: "\u4ECE 0 \u5F00\u59CB\u7F16\u53F7\u7684 MIDI \u97F3\u8272\uFF0C\u987B\u4E3A `0..127` \u7684\u6574\u6570",
      type: "number",
      default: null
    }]
  };
  program;
  constructor(span, args, ctx, parent = null) {
    super(span, parent);
    const [program] = this.getArgValue(args, ctx);
    if (!Number.isSafeInteger(program) || program < 0 || program > 127) {
      throw new ErrorDiagnostic("E_PROGRAM_INVALID", "@program \u5FC5\u987B\u662F 0..127 \u7684\u6574\u6570", span);
    }
    this.program = program;
  }
  loweringEnter() {
    const node = new TemporalNodeBase();
    node.mergeKey = MERGE_KEY_PROGRAM;
    node.onPlaybackState = (state) => {
      state.program = this.program;
    };
    return [node];
  }
  toString() {
    return `@program(${this.program})`;
  }
};

// node_modules/jpfun/dist/functions/stack/index.js
var STACK_LANE = "stack";
function stackTracks(gap) {
  const measure = Object.assign((members, host, scale = 1) => {
    const placements = [];
    const gap2 = measure.gap * scale;
    let cursor = host.top;
    for (const extent of members) {
      if (!extent) {
        placements.push(null);
        continue;
      }
      const offset = cursor - gap2 - extent.bottom;
      placements.push({ offset, extent });
      cursor = offset + extent.top;
    }
    return placements;
  }, { gap });
  return { laneKey: STACK_LANE, samePart: true, outside: true, measure };
}
var StackNode = class _StackNode extends ASTFunctionNode {
  static def = {
    name: ["stack"],
    description: "\u4E34\u65F6\u591A\u58F0\u90E8",
    details: `~~~jpfun
@stack({1 2}, {3/ 4/ 5})
~~~
\u63A5\u53D7\u4EFB\u610F\u4E2A\u5185\u5BB9\u53C2\u6570\uFF0C\u5404\u5206\u652F\u540C\u65F6\u5F00\u59CB\u3001\u4FDD\u7559\u5404\u81EA\u65F6\u503C\uFF0C\u6574\u4F53\u65F6\u957F\u53D6\u6700\u957F\u5206\u652F\u3002\u9002\u5408\u8282\u594F\u4E0D\u540C\u7684\u4E34\u65F6\u591A\u58F0\u90E8\u3002\u4EC5\u547D\u540D\u53C2\u6570 \`gap\` \u6307\u5B9A\u76F8\u90BB\u5206\u652F\u4E4B\u95F4\u7684\u95F4\u9699\u3002

**\u7B80\u5199**\uFF1A\`{1 2} & {3/ 4/ 5}\`\u3002\u53EF\u7EE7\u7EED\u7528 \`&\` \u8FDE\u63A5\u66F4\u591A\u5206\u652F\uFF1B\u82E5\u8981\u5199\u548C\u5F26\uFF0C\u8BF7\u4F7F\u7528 \`up\` / \`down\`\u3002`,
    extraArgs: "content",
    args: [
      {
        name: "gap",
        namedOnly: true,
        type: "length",
        // 临时伴奏紧贴主旋律，比声部间距小；间隙作用在盒边界之间，即使很小也不会互相穿模
        default: { px: 0, em: 0.3 },
        description: "\u76F8\u90BB\u5206\u652F\u4E4B\u95F4\u7684\u95F4\u9699\uFF1B\u540C\u4E00\u5BBF\u4E3B\u4E0A\u7684 stack \u5171\u7528\u97F3\u8F68\uFF0C\u53D6\u5176\u4E2D\u7684\u6700\u5927\u503C"
      }
    ]
  };
  static deSugarAtom(source, start, _end) {
    if (source[start] === "&") {
      const node = {
        kind: "sugar",
        span: { start, end: start + 1 },
        relation: _StackNode.deSugarRelation
      };
      return { next: start + 1, node };
    }
    return null;
  }
  static deSugarRelation(ctx, nodes, at) {
    const n = nodes[at++];
    const leftNode = ctx.takeLeftOperand();
    if (!leftNode) {
      throw new ErrorDiagnostic("E_STACK_NO_TARGET", "@stack \u8BED\u6CD5\u7CD6\u9519\u8BEF\uFF1A\u5DE6\u8FB9\u6CA1\u6709\u627E\u5230\u53EF\u53E0\u52A0\u7684\u76EE\u6807", n.span);
    }
    const host = leftNode instanceof _StackNode ? leftNode : new _StackNode(n.span, /* @__PURE__ */ new Map(), ctx).addContent(leftNode);
    ctx.deferRightOperand((right) => {
      if (!right)
        throw new ErrorDiagnostic("E_STACK_NO_TARGET", "@stack \u8BED\u6CD5\u7CD6\u9519\u8BEF\uFF1A\u53F3\u8FB9\u6CA1\u6709\u627E\u5230\u53EF\u53E0\u52A0\u7684\u76EE\u6807", n.span);
      return host.addContent(right);
    });
    return at;
  }
  contents = [];
  gap;
  // 相邻分支之间的间隙，px
  get children() {
    return this.contents;
  }
  timeFlowModel() {
    return {
      children: this.contents,
      mode: "parallel",
      tracks: stackTracks(this.gap)
    };
  }
  loweringExit(_ctx, track) {
    const measure = track.groups.find((group) => group.laneKey === STACK_LANE)?.measure;
    if (measure)
      measure.gap = Math.max(measure.gap, this.gap);
    return [];
  }
  constructor(span, args, ctx, parent = null) {
    super(span, parent);
    const [gap] = this.getArgValue(args, ctx);
    this.gap = ctx.length2px(gap);
    if (!Number.isFinite(this.gap) || this.gap < 0) {
      throw new ErrorDiagnostic("E_INVALID_STACK_GAP", "@stack \u7684 gap \u5FC5\u987B\u662F\u975E\u8D1F\u6709\u9650\u957F\u5EA6", span);
    }
    for (const [key, value] of args) {
      if (typeof key === "number")
        this.addContent(value);
    }
  }
  /** 遇到另一个 stack 就展平，间隙取两者较大值；接收者存活，被吞并的成员列表最后清空 */
  addContent(node) {
    const contents = node instanceof _StackNode ? node.contents : [node];
    const s = node.sourceSpan;
    this.sourceSpan.start = Math.min(this.sourceSpan.start, s.start);
    this.sourceSpan.end = Math.max(this.sourceSpan.end, s.end);
    for (const c of contents)
      c.parent = this;
    this.contents.push(...contents);
    if (node instanceof _StackNode) {
      this.gap = Math.max(this.gap, node.gap);
      node.contents.length = 0;
    }
    return this;
  }
  toString(source) {
    const contentStrs = [...this.contents.map((c) => c.toString(source)), `gap=${this.gap}px`].join(",\n");
    return `@stack(
  ${contentStrs.split("\n").join("\n  ")}
)`;
  }
};

// node_modules/jpfun/dist/functions/symbol/ornament.js
var NOMINAL_RATE = 8;
var MIN_BPM = 60;
var MAX_BPM = 480;
var MAX_SUBNOTES = 256;
function ornament(pattern) {
  return (context, owned) => {
    const result = [];
    for (const note of owned) {
      if (!note.transpose) {
        result.push(note);
        continue;
      }
      const duration = note.end.clone().sub(note.start);
      let count = pattern.body.length;
      if (pattern.repeat) {
        const bpm = context.stateAt(note.start).effectiveBpm;
        const ratio = Math.min(MAX_BPM, Math.max(MIN_BPM, bpm)) / bpm;
        const limit = Math.floor(MAX_SUBNOTES / pattern.body.length);
        const cycles = Math.min(limit, Math.max(1, Math.round(duration.toNumber() * NOMINAL_RATE * ratio / pattern.body.length)));
        count *= cycles;
      }
      const step = duration.div(count);
      for (let index = 0; index < count; index++) {
        const offset = pattern.body[index % pattern.body.length];
        const start = step.clone().mul(index).add(note.start);
        result.push({
          ...note,
          start,
          end: start.clone().add(step),
          // 本音保留主体的临时升降号，只有偏移音才走调内换算
          midi: offset === 0 ? note.midi : note.transpose(offset),
          // 后续 ornament 要从这个派生音继续移调，不能仍以最初的宿主为基准
          transpose: (delta) => note.transpose(offset + delta)
        });
      }
    }
    return result;
  };
}

// node_modules/jpfun/dist/functions/symbol/symbols/accent.js
var ACCENT_BOOST = 20;
var MAX_VELOCITY = 127;
var accentSymbol = {
  name: "accent",
  description: "\u91CD\u97F3",
  weight: 0.5,
  shapes: [
    {
      path: [
        { op: "M", x: 0.21413, y: 0.4818 },
        { op: "L", x: 8.21413, y: 3.72071 },
        { op: "L", x: 0.29494, y: 6.92724 }
      ],
      style: { stroke: "#000", strokeWidth: 1 }
    }
  ],
  /** 将重音登记为声音变换，保留音段的结构边界和系统速度 */
  emitPlayback: (emitter) => emitter.affectFollowing((_context, notes) => {
    for (const note of notes) {
      note.velocity = Math.min(MAX_VELOCITY, note.velocity + ACCENT_BOOST);
    }
  })
};

// node_modules/jpfun/dist/functions/symbol/symbols/coda.js
var CODA_MARK = "repeat.coda";
var codaPath = [
  { op: "M", x: -4, y: -376 },
  { op: "C", cx1: -4, cy1: -363, cx2: 0, cy2: -352, x: 14, y: -352 },
  { op: "L", x: 146, y: -352 },
  { op: "C", cx1: 157, cy1: -165, cx2: 296, cy2: -13, x: 458, y: 0 },
  { op: "L", x: 458, y: 140 },
  { op: "C", cx1: 458, cy1: 154, cx2: 469, cy2: 158, x: 482, y: 158 },
  { op: "C", cx1: 495, cy1: 158, cx2: 506, cy2: 154, x: 506, y: 140 },
  { op: "L", x: 506, y: 0 },
  { op: "C", cx1: 668, cy1: -13, cx2: 808, cy2: -165, x: 818, y: -352 },
  { op: "L", x: 937, y: -352 },
  { op: "C", cx1: 951, cy1: -352, cx2: 955, cy2: -363, x: 955, y: -376 },
  { op: "C", cx1: 955, cy1: -389, cx2: 951, cy2: -400, x: 937, y: -400 },
  { op: "L", x: 818, y: -400 },
  { op: "C", cx1: 808, cy1: -588, cx2: 668, cy2: -739, x: 506, y: -752 },
  { op: "L", x: 506, y: -881 },
  { op: "C", cx1: 506, cy1: -894, cx2: 495, cy2: -898, x: 482, y: -898 },
  { op: "C", cx1: 469, cy1: -898, cx2: 458, cy2: -894, x: 458, y: -881 },
  { op: "L", x: 458, y: -752 },
  { op: "C", cx1: 296, cy1: -739, cx2: 157, cy2: -589, x: 146, y: -400 },
  { op: "L", x: 14, y: -400 },
  { op: "C", cx1: 0, cy1: -400, cx2: -4, cy2: -389, x: -4, y: -376 },
  { op: "Z" },
  { op: "M", x: 653, y: -400 },
  { op: "L", x: 506, y: -400 },
  { op: "L", x: 506, y: -696 },
  { op: "C", cx1: 646, cy1: -684, cx2: 653, cy2: -562, x: 653, y: -400 },
  { op: "Z" },
  { op: "M", x: 506, y: -352 },
  { op: "L", x: 653, y: -352 },
  { op: "C", cx1: 650, cy1: -199, cx2: 631, cy2: -63, x: 506, y: -48 },
  { op: "Z" },
  { op: "M", x: 316, y: -400 },
  { op: "C", cx1: 316, cy1: -562, cx2: 316, cy2: -684, x: 458, y: -696 },
  { op: "L", x: 458, y: -400 },
  { op: "Z" },
  { op: "M", x: 458, y: -352 },
  { op: "L", x: 458, y: -48 },
  { op: "C", cx1: 329, cy1: -63, cx2: 317, cy2: -198, x: 316, y: -352 },
  { op: "Z" }
];
var codaSymbol = {
  name: "coda",
  description: "\u5C3E\u58F0\u8BB0\u53F7\uFF1A$tocoda \u7684\u8DF3\u8F6C\u76EE\u6807",
  weight: 1.15,
  playbackMarks: () => [CODA_MARK],
  shapes: [{ path: codaPath, style: { fill: "#000" } }]
};

// node_modules/jpfun/dist/functions/symbol/symbols/dc.js
var JUMP_MARK = "repeat.jump";
var dcSymbol = {
  name: "dc",
  description: "\u4ECE\u5934\u53CD\u590D\uFF1A\u8DF3\u56DE\u66F2\u9996\u518D\u6F14\u4E00\u904D",
  weight: 0.9,
  shapes: [
    {
      path: [
        { op: "M", x: 1.06974, y: 7.0752 },
        { op: "L", x: 2.69184, y: 1.21499 },
        { op: "C", cx1: 2.69184, cy1: 1.1221, cx2: 2.73825, cy2: 0.93022, x: 2.73825, y: 0.86039 },
        { op: "C", cx1: 2.73825, cy1: 0.48248, cx2: 2.4825, cy2: 0.33152, x: 1.7614, y: 0.23838 },
        { op: "L", x: 1.7614, y: 0.04641 },
        { op: "L", x: 4.88344, y: 0.04641 },
        { op: "C", cx1: 7.64477, cy1: 0.04641, cx2: 9.02278, cy2: 1.18018, x: 9.02278, y: 3.45323 },
        { op: "C", cx1: 9.02278, cy1: 4.47649, cx2: 8.74941, cy2: 5.36592, x: 8.20888, y: 6.11596 },
        { op: "C", cx1: 7.6681, cy1: 6.86578, cx2: 6.95303, cy2: 7.4297, x: 6.05765, y: 7.81334 },
        { op: "C", cx1: 5.16823, cy1: 8.19125, cx2: 4.22074, cy2: 8.38316, x: 3.21493, y: 8.38316 },
        { op: "L", x: 0, y: 8.38316 },
        { op: "L", x: 0, y: 8.19119 },
        { op: "C", cx1: 0.64542, cy1: 8.19126, cx2: 0.91275, cy2: 7.81343, x: 1.06974, y: 7.07521 },
        { op: "L", x: 1.06974, y: 7.0752 },
        { op: "Z" },
        { op: "M", x: 4.09864, y: 0.66867 },
        { op: "L", x: 2.2848, y: 7.35998 },
        { op: "C", cx1: 2.2848, cy1: 7.42409, cx2: 2.26718, cy2: 7.48786, x: 2.23815, y: 7.55197 },
        { op: "C", cx1: 2.29051, cy1: 7.84841, cx2: 2.58133, cy2: 7.99961, x: 3.12179, y: 7.99961 },
        { op: "C", cx1: 3.97639, cy1: 7.99961, cx2: 4.74389, cy2: 7.79034, x: 5.42397, y: 7.37165 },
        { op: "C", cx1: 6.10429, cy1: 6.94733, cx2: 6.62746, cy2: 6.37751, x: 7.00538, y: 5.65666 },
        { op: "C", cx1: 7.3833, cy1: 4.92994, cx2: 7.5752, cy2: 4.1334, x: 7.5752, y: 3.26134 },
        { op: "C", cx1: 7.5752, cy1: 1.372, cx2: 6.69156, cy2: 0.43029, x: 4.92984, y: 0.43029 },
        { op: "C", cx1: 4.53471, cy1: 0.43029, cx2: 4.25555, cy2: 0.51151, x: 4.09864, y: 0.66869 },
        { op: "L", x: 4.09864, y: 0.66867 },
        { op: "Z" },
        { op: "M", x: 18.35961, y: 0.04641 },
        { op: "L", x: 17.90593, y: 2.62204 },
        { op: "L", x: 17.66755, y: 2.62204 },
        { op: "C", cx1: 17.563, cy1: 1.19183, cx2: 16.91187, cy2: 0.47678, x: 15.71418, y: 0.47678 },
        { op: "C", cx1: 14.96437, cy1: 0.47678, cx2: 14.29564, cy2: 0.73848, x: 13.70274, y: 1.26165 },
        { op: "C", cx1: 13.11556, cy1: 1.77911, cx2: 12.65617, cy2: 2.43578, x: 12.33664, y: 3.22668 },
        { op: "C", cx1: 12.01679, cy1: 4.01155, cx2: 11.85988, cy2: 4.77302, x: 11.85988, y: 5.49984 },
        { op: "C", cx1: 11.85988, cy1: 6.26131, cx2: 12.03424, cy2: 6.90076, x: 12.37734, y: 7.41814 },
        { op: "C", cx1: 12.72598, cy1: 7.9356, cx2: 13.24931, cy2: 8.19126, x: 13.95279, y: 8.19126 },
        { op: "C", cx1: 15.08622, cy1: 8.19126, cx2: 16.11543, cy2: 7.68548, x: 17.02818, y: 6.66825 },
        { op: "L", x: 17.21412, y: 6.86023 },
        { op: "C", cx1: 16.26663, cy1: 8.16232, cx2: 15.08051, cy2: 8.81352, x: 13.66775, y: 8.81352 },
        { op: "C", cx1: 13.034, cy1: 8.81352, cx2: 12.47014, cy2: 8.65637, x: 11.97608, y: 8.34254 },
        { op: "C", cx1: 11.48195, cy1: 8.02864, cx2: 11.10411, cy2: 7.60432, x: 10.83074, y: 7.06925 },
        { op: "C", cx1: 10.56333, cy1: 6.53442, cx2: 10.42974, cy2: 5.94748, x: 10.42974, y: 5.31357 },
        { op: "C", cx1: 10.42974, cy1: 4.43581, cx2: 10.67383, cy2: 3.58692, x: 11.15655, y: 2.7616 },
        { op: "C", cx1: 11.63894, cy1: 1.93602, cx2: 12.28427, cy2: 1.26738, x: 13.09223, y: 0.76158 },
        { op: "C", cx1: 13.90042, cy1: 0.25578, cx2: 14.74336, cy2: 3e-5, x: 15.62137, y: 3e-5 },
        { op: "C", cx1: 15.88283, cy1: 3e-5, cx2: 16.12121, cy2: 0.0174, x: 16.33651, y: 0.0581 },
        { op: "C", cx1: 16.55157, cy1: 0.09886, cx2: 16.79557, cy2: 0.15122, x: 17.05729, y: 0.21501 },
        { op: "C", cx1: 17.31875, cy1: 0.2791, cx2: 17.51072, cy2: 0.31979, x: 17.62123, y: 0.33717 },
        { op: "C", cx1: 17.85961, cy1: 0.2557, cx2: 18.03389, cy2: 0.15694, x: 18.14432, y: 0.04643 },
        { op: "L", x: 18.35962, y: 0.04643 },
        { op: "L", x: 18.35961, y: 0.04644 },
        { op: "Z" },
        { op: "M", x: 8.19134, y: 7.69151 },
        { op: "C", cx1: 8.19134, cy1: 7.5169, cx2: 8.25544, cy2: 7.36596, x: 8.38894, y: 7.2322 },
        { op: "C", cx1: 8.52277, cy1: 7.09838, cx2: 8.69134, cy2: 7.0288, x: 8.88332, y: 7.0288 },
        { op: "C", cx1: 9.0519, cy1: 7.0288, cx2: 9.19722, cy2: 7.09838, x: 9.3251, y: 7.2322 },
        { op: "C", cx1: 9.45893, cy1: 7.36603, cx2: 9.5227, cy2: 7.52294, x: 9.5227, y: 7.69151 },
        { op: "C", cx1: 9.5227, cy1: 8.0925, cx2: 9.23221, cy2: 8.38324, x: 8.88332, y: 8.38324 },
        { op: "C", cx1: 8.48803, cy1: 8.38324, cx2: 8.19134, cy2: 8.10416, x: 8.19134, y: 7.69151 },
        { op: "Z" },
        { op: "M", x: 18.00469, y: 7.79028 },
        { op: "C", cx1: 18.00469, cy1: 7.40068, cx2: 18.27814, cy2: 7.12162, x: 18.64432, y: 7.12162 },
        { op: "C", cx1: 19.03969, cy1: 7.12162, cx2: 19.31298, cy2: 7.39507, x: 19.31298, y: 7.79028 },
        { op: "C", cx1: 19.31298, cy1: 8.15653, cx2: 19.0339, cy2: 8.42965, x: 18.64432, y: 8.42965 },
        { op: "C", cx1: 18.28972, cy1: 8.42965, cx2: 18.00469, cy2: 8.14486, x: 18.00469, y: 7.79028 },
        { op: "Z" }
      ],
      style: { fill: "#000" }
    }
  ],
  // 只在第一次到达时回跳，第二次经过就正常收尾，所以整首曲子恰好演两遍
  playbackMarks: () => [JUMP_MARK],
  onVisit: (cursor, at) => cursor.visits(at) > 1 ? void 0 : { kind: "jump", column: 0 }
};

// node_modules/jpfun/dist/functions/symbol/symbols/segno.js
var SEGNO_MARK = "repeat.segno";
var segnoSymbol = {
  name: "segno",
  description: "\u53CD\u590D\u8BB0\u53F7\uFF1AD.S. \u7684\u56DE\u8DF3\u76EE\u6807",
  weight: 1.15,
  playbackMarks: () => [SEGNO_MARK],
  shapes: [
    {
      path: [
        { op: "M", x: 3.75502, y: 7.52938 },
        { op: "C", cx1: 1.3411, cy1: 6.32492, cx2: 0.10249, cy2: 4.89115, x: 0.03897, y: 3.23307 },
        { op: "C", cx1: 0.06833, cy1: 2.69176, cx2: 0.20975, cy2: 2.17002, x: 0.45843, y: 1.67267 },
        { op: "C", cx1: 0.71191, cy1: 1.1751, cx2: 1.05826, cy2: 0.77042, x: 1.49231, y: 0.46321 },
        { op: "C", cx1: 1.93115, cy1: 0.156, cx2: 2.41873, cy2: 0, x: 2.95524, y: 0 },
        { op: "C", cx1: 3.6136, cy1: 0, cx2: 4.17428, cy2: 0.17538, x: 4.64747, y: 0.52174 },
        { op: "C", cx1: 5.12047, cy1: 0.8679, cx2: 5.35457, cy2: 1.36047, x: 5.35457, y: 1.99925 },
        { op: "C", cx1: 5.33499, cy1: 2.26751, cx2: 5.21315, cy2: 2.49182, x: 4.98384, y: 2.66739 },
        { op: "C", cx1: 4.75473, cy1: 2.83817, cx2: 4.50106, cy2: 2.93565, x: 4.21343, y: 2.95502 },
        { op: "C", cx1: 3.67691, cy1: 2.90629, cx2: 3.35013, cy2: 2.68696, x: 3.23807, y: 2.29686 },
        { op: "L", x: 3.06249, y: 1.73119 },
        { op: "C", cx1: 2.93086, cy1: 1.31652, cx2: 2.71134, cy2: 1.0191, x: 2.29687, y: 1.0191 },
        { op: "C", cx1: 1.99446, cy1: 1.0191, cx2: 1.74578, cy2: 1.16551, x: 1.55561, y: 1.46293 },
        { op: "C", cx1: 1.36544, cy1: 1.76035, cx2: 1.26798, cy2: 2.06276, x: 1.25819, y: 2.37476 },
        { op: "C", cx1: 1.28735, cy1: 2.79902, cx2: 1.42398, cy2: 3.17954, x: 1.66287, y: 3.50612 },
        { op: "C", cx1: 1.90677, cy1: 3.8329, cx2: 2.20418, cy2: 4.11094, x: 2.56012, y: 4.34984 },
        { op: "C", cx1: 2.91627, cy1: 4.58394, cx2: 3.31116, cy2: 4.79846, x: 3.73542, y: 4.99841 },
        { op: "C", cx1: 4.15967, cy1: 5.19835, cx2: 4.57914, cy2: 5.38851, x: 4.99361, y: 5.57387 },
        { op: "L", x: 8.62659, y: 0.12183 },
        { op: "L", x: 9.70919, y: 0.12183 },
        { op: "L", x: 5.85194, y: 5.97376 },
        { op: "C", cx1: 6.5005, cy1: 6.29076, cx2: 7.09535, cy2: 6.65649, x: 7.62705, y: 7.06117 },
        { op: "C", cx1: 8.15855, cy1: 7.47085, cx2: 8.60221, cy2: 7.95363, x: 8.95835, y: 8.50473 },
        { op: "C", cx1: 9.3143, cy1: 9.05562, cx2: 9.48985, cy2: 9.65546, x: 9.48985, y: 10.30403 },
        { op: "C", cx1: 9.48985, cy1: 10.86491, cx2: 9.35822, cy2: 11.39164, x: 9.08996, y: 11.88421 },
        { op: "C", cx1: 8.82652, cy1: 12.37658, cx2: 8.44618, cy2: 12.77167, x: 7.9488, y: 13.0643 },
        { op: "C", cx1: 7.45147, cy1: 13.35691, cx2: 6.871, cy2: 13.50314, x: 6.21285, y: 13.50314 },
        { op: "C", cx1: 5.62259, cy1: 13.44461, cx2: 5.1448, cy2: 13.23009, x: 4.78386, y: 12.85457 },
        { op: "C", cx1: 4.42791, cy1: 12.47906, cx2: 4.23776, cy2: 12.06938, x: 4.21338, y: 11.62572 },
        { op: "C", cx1: 4.23275, cy1: 11.35746, cx2: 4.33043, cy2: 11.12338, x: 4.5108, y: 10.92821 },
        { op: "C", cx1: 4.69118, cy1: 10.73326, cx2: 4.94485, cy2: 10.626, x: 5.27163, y: 10.60644 },
        { op: "C", cx1: 5.63239, cy1: 10.60644, cx2: 5.88605, cy2: 10.68931, x: 6.03726, y: 10.85033 },
        { op: "C", cx1: 6.18828, cy1: 11.01611, cx2: 6.31031, cy2: 11.26001, x: 6.3932, y: 11.58656 },
        { op: "C", cx1: 6.48092, cy1: 11.91335, cx2: 6.56377, cy2: 12.14745, x: 6.64186, y: 12.2791 },
        { op: "C", cx1: 6.72476, cy1: 12.41573, cx2: 6.88578, cy2: 12.48404, x: 7.12944, y: 12.48404 },
        { op: "C", cx1: 7.50019, cy1: 12.48404, cx2: 7.78783, cy2: 12.35718, x: 7.99756, y: 12.10353 },
        { op: "C", cx1: 8.20729, cy1: 11.85485, cx2: 8.30974, cy2: 11.52805, x: 8.30974, y: 11.12338 },
        { op: "C", cx1: 8.30974, cy1: 10.57728, cx2: 8.11459, cy2: 10.11887, x: 7.72451, y: 9.74812 },
        { op: "C", cx1: 7.33918, cy1: 9.38239, cx2: 6.75395, cy2: 9.00689, x: 5.97375, y: 8.62657 },
        { op: "C", cx1: 5.19353, cy1: 8.25105, cx2: 4.73513, cy2: 8.01693, x: 4.59371, y: 7.92926 },
        { op: "L", x: 1.05823, y: 13.42024 },
        { op: "L", x: 0, y: 13.42024 },
        { op: "L", x: 3.755, y: 7.52937 },
        { op: "L", x: 3.75502, y: 7.52938 },
        { op: "Z" },
        { op: "M", x: 0.07812, y: 8.54848 },
        { op: "C", cx1: 0.07812, cy1: 8.20711, cx2: 0.18039, cy2: 7.95364, x: 0.38033, y: 7.78285 },
        { op: "C", cx1: 0.58028, cy1: 7.61227, cx2: 0.81937, cy2: 7.5294, x: 1.09721, y: 7.5294 },
        { op: "C", cx1: 1.36068, cy1: 7.55377, cx2: 1.58499, cy2: 7.65124, x: 1.76535, y: 7.822 },
        { op: "C", cx1: 1.94572, cy1: 7.99259, cx2: 2.03841, cy2: 8.25105, x: 2.03841, y: 8.58763 },
        { op: "C", cx1: 2.03841, cy1: 8.79736, cx2: 1.93594, cy2: 8.99731, x: 1.736, y: 9.19226 },
        { op: "C", cx1: 1.53606, cy1: 9.39222, cx2: 1.32153, cy2: 9.48971, x: 1.09721, y: 9.48971 },
        { op: "C", cx1: 0.81936, cy1: 9.48971, cx2: 0.57548, cy2: 9.41181, x: 0.37553, y: 9.25081 },
        { op: "C", cx1: 0.17558, cy1: 9.08978, cx2: 0.07811, cy2: 8.85588, x: 0.07811, y: 8.54849 },
        { op: "L", x: 0.07812, y: 8.54848 },
        { op: "Z" },
        { op: "M", x: 8.3098, y: 5.11547 },
        { op: "C", cx1: 8.3098, cy1: 4.7789, cx2: 8.4023, cy2: 4.51564, x: 8.58285, y: 4.33027 },
        { op: "C", cx1: 8.76803, cy1: 4.14508, cx2: 9.00212, cy2: 4.05242, x: 9.28995, y: 4.05242 },
        { op: "C", cx1: 9.57758, cy1: 4.05242, cx2: 9.82145, cy2: 4.14011, x: 10.01644, y: 4.31568 },
        { op: "C", cx1: 10.21158, cy1: 4.48627, cx2: 10.30902, cy2: 4.73994, x: 10.30902, y: 5.07152 },
        { op: "C", cx1: 10.30902, cy1: 5.30083, cx2: 10.20677, cy2: 5.51036, x: 10.00184, y: 5.69572 },
        { op: "C", cx1: 9.7971, cy1: 5.88108, cx2: 9.57279, cy2: 5.97376, x: 9.32892, y: 5.97376 },
        { op: "C", cx1: 9.07043, cy1: 5.97376, cx2: 8.83156, cy2: 5.88587, x: 8.62182, y: 5.71529 },
        { op: "C", cx1: 8.41209, cy1: 5.53971, cx2: 8.3098, cy2: 5.33977, x: 8.3098, y: 5.11546 },
        { op: "L", x: 8.3098, y: 5.11547 },
        { op: "Z" }
      ],
      style: { fill: "#000" }
    }
  ]
};

// node_modules/jpfun/dist/functions/symbol/symbols/ds.js
var dsSymbol = {
  name: "ds",
  description: "\u4ECE\u8BB0\u53F7\u5904\u53CD\u590D\uFF1A\u8DF3\u56DE\u6700\u8FD1\u7684 $segno",
  weight: 0.9,
  shapes: [
    {
      path: [
        { op: "M", x: 3.30971, y: 8.58253 },
        { op: "L", x: 0, y: 8.58253 },
        { op: "L", x: 0, y: 8.38492 },
        { op: "C", cx1: 0.66434, cy1: 8.38492, cx2: 0.93964, cy2: 7.9959, x: 1.10119, y: 7.23595 },
        { op: "L", x: 2.77112, y: 1.20293 },
        { op: "C", cx1: 2.77112, cy1: 1.10732, cx2: 2.81892, cy2: 0.90973, x: 2.81892, y: 0.83791 },
        { op: "C", cx1: 2.81892, cy1: 0.44886, cx2: 2.55564, cy2: 0.29345, x: 1.81333, y: 0.19758 },
        { op: "L", x: 1.81333, y: 0 },
        { op: "L", x: 5.02743, y: 0 },
        { op: "C", cx1: 7.87013, cy1: 0, cx2: 9.28879, cy2: 1.16713, x: 9.28879, y: 3.50729 },
        { op: "C", cx1: 9.28879, cy1: 4.56066, cx2: 9.00736, cy2: 5.47632, x: 8.45088, y: 6.24853 },
        { op: "C", cx1: 7.89416, cy1: 7.02049, cx2: 7.15799, cy2: 7.60099, x: 6.23624, y: 7.9959 },
        { op: "C", cx1: 5.32063, cy1: 8.38492, cx2: 4.34519, cy2: 8.58253, x: 3.3097, y: 8.58253 },
        { op: "L", x: 3.30971, y: 8.58253 },
        { op: "Z" },
        { op: "M", x: 4.21944, y: 0.64057 },
        { op: "L", x: 2.35218, y: 7.52917 },
        { op: "C", cx1: 2.35218, cy1: 7.59509, cx2: 2.33403, cy2: 7.66079, x: 2.30413, y: 7.72673 },
        { op: "C", cx1: 2.35806, cy1: 8.03196, cx2: 2.65738, cy2: 8.18763, x: 3.21387, y: 8.18763 },
        { op: "C", cx1: 4.71023, cy1: 8.18763, cx2: 5.84745, cy2: 7.75053, x: 6.6253, y: 6.88271 },
        { op: "C", cx1: 7.40952, cy1: 6.00899, cx2: 7.79857, cy2: 4.81807, x: 7.79857, y: 3.30973 },
        { op: "C", cx1: 7.79857, cy1: 1.36475, cx2: 6.88883, cy2: 0.39519, x: 5.07525, y: 0.39519 },
        { op: "C", cx1: 4.66831, cy1: 0.39517, cx2: 4.38101, cy2: 0.47876, x: 4.21945, y: 0.64056 },
        { op: "L", x: 4.21944, y: 0.64056 },
        { op: "Z" },
        { op: "M", x: 17.3325, y: 1e-5 },
        { op: "L", x: 16.81794, y: 2.54976 },
        { op: "L", x: 16.57254, y: 2.54976 },
        { op: "C", cx1: 16.57254, cy1: 1.14312, cx2: 16.03984, cy2: 0.44299, x: 14.98033, y: 0.44299 },
        { op: "C", cx1: 14.57337, cy1: 0.44299, cx2: 14.24416, cy2: 0.56262, x: 13.98698, y: 0.80212 },
        { op: "C", cx1: 13.72958, cy1: 1.04139, cx2: 13.60383, cy2: 1.35272, x: 13.60383, y: 1.74176 },
        { op: "C", cx1: 13.60383, cy1: 2.10677, cx2: 13.70556, cy2: 2.424, x: 13.91516, y: 2.70518 },
        { op: "C", cx1: 14.12452, cy1: 2.98048, cx2: 14.45375, cy2: 3.34575, x: 14.91464, y: 3.7946 },
        { op: "C", cx1: 15.37551, cy1: 4.24346, cx2: 15.72261, cy2: 4.65626, x: 15.9619, y: 5.03332 },
        { op: "C", cx1: 16.20729, cy1: 5.40444, cx2: 16.32715, cy2: 5.83541, x: 16.32715, y: 6.32621 },
        { op: "C", cx1: 16.35708, cy1: 7.82844, cx2: 15.01635, cy2: 8.89386, x: 13.70558, y: 8.87572 },
        { op: "C", cx1: 13.47219, cy1: 8.87572, cx2: 13.12508, cy2: 8.79188, x: 12.65219, y: 8.63033 },
        { op: "C", cx1: 12.17955, cy1: 8.46874, cx2: 11.86231, cy2: 8.38489, x: 11.69463, y: 8.38489 },
        { op: "C", cx1: 11.45538, cy1: 8.38489, cx2: 11.25778, cy2: 8.60652, x: 11.20385, y: 8.82787 },
        { op: "L", x: 10.95848, y: 8.82787 },
        { op: "L", x: 11.40145, y: 6.00895 },
        { op: "L", x: 11.69464, y: 6.00895 },
        { op: "C", cx1: 11.69464, cy1: 6.12272, cx2: 11.67678, cy2: 6.24847, x: 11.64684, y: 6.374 },
        { op: "C", cx1: 11.67065, cy1: 6.93075, cx2: 11.85619, cy2: 7.40948, x: 12.20332, y: 7.82232 },
        { op: "C", cx1: 12.55657, cy1: 8.22948, cx2: 13.00544, cy2: 8.43297, x: 13.55603, y: 8.43297 },
        { op: "C", cx1: 14.02891, cy1: 8.43297, cx2: 14.42384, cy2: 8.26529, x: 14.74108, y: 7.92405 },
        { op: "C", cx1: 15.06418, cy1: 7.58305, cx2: 15.22573, cy2: 7.18198, x: 15.22573, y: 6.72112 },
        { op: "C", cx1: 15.22573, cy1: 6.34406, cx2: 15.11223, cy2: 6.00313, x: 14.89062, y: 5.69764 },
        { op: "C", cx1: 14.66925, cy1: 5.39246, cx2: 14.32802, cy2: 5.00951, x: 13.85538, y: 4.54279 },
        { op: "C", cx1: 13.38247, cy1: 4.07579, cx2: 13.03535, cy2: 3.67473, x: 12.80197, y: 3.33374 },
        { op: "C", cx1: 12.56858, cy1: 2.99248, cx2: 12.45484, cy2: 2.59756, x: 12.45484, y: 2.16072 },
        { op: "C", cx1: 12.45484, cy1: 1.53216, cx2: 12.67621, cy2: 1.01761, x: 13.12509, y: 0.61042 },
        { op: "C", cx1: 13.57395, cy1: 0.20348, cx2: 14.11864, cy2: 2e-5, x: 14.75896, y: 2e-5 },
        { op: "C", cx1: 15.18993, cy1: 2e-5, cx2: 15.55495, cy2: 0.05983, x: 15.86016, y: 0.17358 },
        { op: "C", cx1: 16.16536, cy1: 0.28733, cx2: 16.38697, cy2: 0.34714, x: 16.52452, y: 0.34714 },
        { op: "C", cx1: 16.6922, cy1: 0.34714, cx2: 16.86576, cy2: 0.23339, x: 17.03932, y: 2e-5 },
        { op: "L", x: 17.33249, y: 2e-5 },
        { op: "L", x: 17.3325, y: 1e-5 },
        { op: "Z" },
        { op: "M", x: 8.43275, y: 7.87042 },
        { op: "C", cx1: 8.43275, cy1: 7.69072, cx2: 8.4987, cy2: 7.5353, x: 8.63622, y: 7.3975 },
        { op: "C", cx1: 8.774, cy1: 7.25976, cx2: 8.94755, cy2: 7.18816, x: 9.14514, y: 7.18816 },
        { op: "C", cx1: 9.3187, cy1: 7.18816, cx2: 9.46824, cy2: 7.25975, x: 9.59988, y: 7.3975 },
        { op: "C", cx1: 9.73766, cy1: 7.53529, cx2: 9.80338, cy2: 7.69685, x: 9.80338, y: 7.87042 },
        { op: "C", cx1: 9.80338, cy1: 8.28325, cx2: 9.5043, cy2: 8.58254, x: 9.14514, y: 8.58254 },
        { op: "C", cx1: 8.7382, cy1: 8.58254, cx2: 8.43275, cy2: 8.29521, x: 8.43275, y: 7.87042 },
        { op: "Z" },
        { op: "M", x: 16.88952, y: 7.9721 },
        { op: "C", cx1: 16.88952, cy1: 7.57106, cx2: 17.21875, cy2: 7.28373, x: 17.62569, y: 7.28373 },
        { op: "C", cx1: 18.00297, cy1: 7.28373, cx2: 18.29003, cy2: 7.56516, x: 18.29003, y: 7.9721 },
        { op: "C", cx1: 18.29003, cy1: 8.34914, cx2: 17.99096, cy2: 8.63036, x: 17.62569, y: 8.63036 },
        { op: "C", cx1: 17.42219, cy1: 8.63036, cx2: 17.24863, cy2: 8.56461, x: 17.105, y: 8.43887 },
        { op: "C", cx1: 16.96135, cy1: 8.31309, cx2: 16.88952, cy2: 8.1577, x: 16.88952, y: 7.9721 },
        { op: "Z" }
      ],
      style: { fill: "#000" }
    }
  ],
  // 只在第一次到达时回跳；没有 $segno 时退回曲首，与 D.C. 一致
  playbackMarks: () => [JUMP_MARK],
  onVisit: (cursor, at) => cursor.visits(at) > 1 ? void 0 : { kind: "jump", column: cursor.seek(SEGNO_MARK, at, -1) ?? 0 }
};

// node_modules/jpfun/dist/functions/symbol/symbols/fermata.js
var FERMATA_BPM_SCALE = Object.freeze({});
var fermataSymbol = {
  name: "fermata",
  description: "\u5EF6\u957F\u8BB0\u53F7\uFF1A\u8986\u76D6\u533A\u95F4\u901F\u5EA6\u51CF\u534A\uFF0C\u76EE\u6807\u97F3\u5B9E\u9645\u65F6\u957F\u7FFB\u500D",
  weight: 0.6,
  paddingBottom: 3,
  shapes: [
    {
      path: [
        { op: "M", x: 0, y: 7.46666 },
        { op: "C", cx1: 3.65834, cy1: 0, cx2: 8.53611, cy2: 0, x: 12.19445, y: 7.46666 },
        { op: "M", x: 12.19445, y: 7.46666 },
        { op: "C", cx1: 8.53611, cy1: 0.74666, cx2: 3.65833, cy2: 0.74666, x: 0, y: 7.46666 }
      ],
      style: { fill: "#000", stroke: "#000", strokeWidth: 1 }
    },
    {
      circle: { cx: 6.09723, cy: 6.26666, r: 1.2 },
      style: { fill: "#000" }
    }
  ],
  /** 声明同 key 的减速区间，沿逻辑连接延续终点；范围不依赖实际子音的拆分结果 */
  emitPlayback: (emitter) => emitter.scaleFollowingBpm(FERMATA_BPM_SCALE, 1, 2, { followConnections: true })
};

// node_modules/jpfun/dist/functions/symbol/symbols/fine.js
var fineSymbol = {
  name: "fine",
  description: "\u7EC8\u6B62\u8BB0\u53F7\uFF1A\u56DE\u8DF3\u4E4B\u540E\u7ECF\u8FC7\u8FD9\u91CC\u5C31\u7ED3\u675F\u4E50\u66F2",
  weight: 1.4,
  text: { content: "Fine.", fontFamily: '"Times New Roman", serif', fontStyle: "italic" },
  // 判据是回跳已经发生，不是“第二次经过”；否则写在 |: :| 里会被反复线提前触发
  onVisit: (cursor, at) => {
    const jump = cursor.seek(JUMP_MARK, at, 1);
    return jump !== void 0 && cursor.visits(jump) > 0 ? { kind: "stop" } : void 0;
  }
};

// node_modules/jpfun/dist/functions/symbol/symbols/harmonic.js
var harmonicSymbol = {
  name: "harmonic",
  description: "\u6CDB\u97F3",
  weight: 0.5,
  shapes: [
    {
      circle: { cx: 5, cy: 5, r: 4.5 },
      style: { fill: "none", stroke: "#000", strokeWidth: 1 }
    }
  ]
};

// node_modules/jpfun/dist/functions/symbol/symbols/marcato.js
var marcatoSymbol = {
  name: "marcato",
  description: "\u5F3A\u8C03\u97F3\uFF1A\u5C16\u9876\u8BB0\u53F7\uFF1B\u64AD\u653E\u540C\u91CD\u97F3\uFF0C\u6240\u9644\u7740\u97F3\u7B26\u529B\u5EA6\u589E\u52A0 20\uFF0C\u6700\u9AD8 127",
  weight: 0.65,
  shapes: [
    {
      path: [
        { op: "M", x: 0, y: 10 },
        { op: "L", x: 4.5, y: 0 },
        { op: "L", x: 5.5, y: 0 },
        { op: "L", x: 10, y: 10 },
        { op: "L", x: 8, y: 10 },
        { op: "L", x: 5, y: 3 },
        { op: "L", x: 2, y: 10 },
        { op: "Z" }
      ],
      style: { fill: "#000" }
    }
  ],
  emitPlayback: accentSymbol.emitPlayback
};

// node_modules/jpfun/dist/functions/symbol/symbols/mordent.js
var mordentSymbol = {
  name: "mordent",
  description: "\u4E0B\u6CE2\u97F3\uFF1A\u672C\u97F3\u3001\u8C03\u5185\u4E0B\u65B9\u4E8C\u5EA6\u3001\u672C\u97F3",
  // = prall 的 0.55 × 10.0123/7.5001：竖线让字形更高，按这个比例放大波浪笔画才等大
  weight: 0.73423,
  shapes: [
    {
      path: [
        { op: "M", x: 7.29541, y: 0.05944 },
        { op: "C", cx1: 7.56541, cy1: -0.09056, cx2: 7.92541, cy2: 0.05944, x: 8.04541, y: 0.32944 },
        { op: "C", cx1: 8.10541, cy1: 0.44944, cx2: 8.10541, cy2: 0.56944, x: 8.10541, y: 1.76943 },
        { op: "L", x: 8.10541, y: 3.05943 },
        { op: "L", x: 8.67541, y: 2.21943 },
        { op: "C", cx1: 9.18541, cy1: 1.46943, cx2: 9.24541, cy2: 1.37943, x: 9.36541, y: 1.31943 },
        { op: "C", cx1: 9.42541, cy1: 1.28943, cx2: 9.54541, cy2: 1.25943, x: 9.60541, y: 1.25943 },
        { op: "C", cx1: 9.90541, cy1: 1.25943, cx2: 9.87541, cy2: 1.22943, x: 11.49541, y: 3.20943 },
        { op: "L", x: 13.02541, y: 5.03943 },
        { op: "L", x: 13.50541, y: 4.34943 },
        { op: "C", cx1: 14.01541, cy1: 3.56943, cx2: 14.04541, cy2: 3.50943, x: 14.19541, y: 3.44943 },
        { op: "C", cx1: 14.61541, cy1: 3.26943, cx2: 15.06541, cy2: 3.59943, x: 15.00541, y: 4.04943 },
        { op: "C", cx1: 14.97541, cy1: 4.16943, cx2: 14.70541, cy2: 4.55943, x: 13.50541, y: 6.41943 },
        { op: "C", cx1: 12.12541, cy1: 8.48943, cx2: 12.00541, cy2: 8.63943, x: 11.88541, y: 8.69943 },
        { op: "C", cx1: 11.82541, cy1: 8.72943, cx2: 11.70541, cy2: 8.75943, x: 11.64541, y: 8.75943 },
        { op: "C", cx1: 11.34541, cy1: 8.75943, cx2: 11.37541, cy2: 8.78943, x: 9.81541, y: 6.86943 },
        { op: "C", cx1: 9.00541, cy1: 5.87943, cx2: 8.31541, cy2: 5.06943, x: 8.28541, y: 5.00943 },
        { op: "C", cx1: 8.22541, cy1: 4.97943, cx2: 8.22541, cy2: 4.97943, x: 8.16541, y: 5.03943 },
        { op: "C", cx1: 8.10541, cy1: 5.09943, cx2: 8.10541, cy2: 5.18943, x: 8.10541, y: 7.31943 },
        { op: "C", cx1: 8.10541, cy1: 9.26943, cx2: 8.10541, cy2: 9.56943, x: 8.04541, y: 9.65943 },
        { op: "C", cx1: 7.86541, cy1: 10.10943, cx2: 7.23541, cy2: 10.13943, x: 6.99541, y: 9.68943 },
        { op: "C", cx1: 6.96541, cy1: 9.62943, cx2: 6.93541, cy2: 9.44943, x: 6.93541, y: 8.27943 },
        { op: "L", x: 6.93541, y: 6.92943 },
        { op: "L", x: 6.36541, y: 7.76943 },
        { op: "C", cx1: 5.82541, cy1: 8.54943, cx2: 5.76541, cy2: 8.63943, x: 5.64541, y: 8.69943 },
        { op: "C", cx1: 5.58541, cy1: 8.72943, cx2: 5.46541, cy2: 8.75943, x: 5.40541, y: 8.75943 },
        { op: "C", cx1: 5.10541, cy1: 8.75943, cx2: 5.13541, cy2: 8.78943, x: 3.51541, y: 6.80943 },
        { op: "L", x: 1.98541, y: 4.97943 },
        { op: "L", x: 1.50541, y: 5.66943 },
        { op: "C", cx1: 0.99541, cy1: 6.44943, cx2: 0.96541, cy2: 6.50943, x: 0.81541, y: 6.56943 },
        { op: "C", cx1: 0.39541, cy1: 6.74943, cx2: -0.05459, cy2: 6.41943, x: 541e-5, y: 5.96943 },
        { op: "C", cx1: 0.03541, cy1: 5.84943, cx2: 0.30541, cy2: 5.45943, x: 1.50541, y: 3.59943 },
        { op: "C", cx1: 2.88541, cy1: 1.52943, cx2: 3.00541, cy2: 1.37943, x: 3.12541, y: 1.31943 },
        { op: "C", cx1: 3.18541, cy1: 1.28943, cx2: 3.30541, cy2: 1.25943, x: 3.36541, y: 1.25943 },
        { op: "C", cx1: 3.66541, cy1: 1.25943, cx2: 3.63541, cy2: 1.22943, x: 5.25541, y: 3.20943 },
        { op: "L", x: 6.78541, y: 5.03943 },
        { op: "C", cx1: 6.81541, cy1: 5.03943, cx2: 6.84541, cy2: 4.97943, x: 6.87541, y: 4.94943 },
        { op: "C", cx1: 6.93541, cy1: 4.82943, cx2: 6.93541, cy2: 4.79943, x: 6.93541, y: 2.66943 },
        { op: "C", cx1: 6.93541, cy1: 0.74943, cx2: 6.93541, cy2: 0.44943, x: 6.99541, y: 0.35943 },
        { op: "C", cx1: 7.05541, cy1: 0.20943, cx2: 7.14541, cy2: 0.11943, x: 7.29541, y: 0.05943 },
        { op: "Z" }
      ],
      style: { fill: "#000" }
    }
  ],
  emitPlayback: (emitter) => emitter.affectFollowing(ornament({ body: [0, -1, 0] }))
};

// node_modules/jpfun/dist/functions/symbol/symbols/prall.js
var prallSymbol = {
  name: "prall",
  description: "\u4E0A\u6CE2\u97F3\uFF1A\u672C\u97F3\u3001\u8C03\u5185\u4E0A\u65B9\u4E8C\u5EA6\u3001\u672C\u97F3",
  weight: 0.55,
  shapes: [
    {
      path: [
        { op: "M", x: 3.12541, y: 0.06003 },
        { op: "C", cx1: 3.18541, cy1: 0.03003, cx2: 3.30541, cy2: 3e-5, x: 3.36541, y: 3e-5 },
        { op: "C", cx1: 3.66541, cy1: 3e-5, cx2: 3.63541, cy2: -0.02997, x: 5.25541, y: 1.95003 },
        { op: "L", x: 6.78541, y: 3.78003 },
        { op: "C", cx1: 6.81541, cy1: 3.78003, cx2: 7.35541, cy2: 2.94003, x: 8.01541, y: 1.95003 },
        { op: "C", cx1: 9.15541, cy1: 0.27003, cx2: 9.24541, cy2: 0.12003, x: 9.36541, y: 0.06003 },
        { op: "C", cx1: 9.42541, cy1: 0.03003, cx2: 9.54541, cy2: 3e-5, x: 9.60541, y: 3e-5 },
        { op: "C", cx1: 9.90541, cy1: 3e-5, cx2: 9.87541, cy2: -0.02997, x: 11.49541, y: 1.95003 },
        { op: "L", x: 13.02541, y: 3.78003 },
        { op: "L", x: 13.50541, y: 3.09003 },
        { op: "C", cx1: 14.01541, cy1: 2.31003, cx2: 14.04541, cy2: 2.25003, x: 14.19541, y: 2.19003 },
        { op: "C", cx1: 14.61541, cy1: 2.01003, cx2: 15.06541, cy2: 2.34003, x: 15.00541, y: 2.79003 },
        { op: "C", cx1: 14.97541, cy1: 2.91003, cx2: 14.70541, cy2: 3.30003, x: 13.50541, y: 5.16003 },
        { op: "C", cx1: 12.12541, cy1: 7.23003, cx2: 12.00541, cy2: 7.38003, x: 11.88541, y: 7.44003 },
        { op: "C", cx1: 11.82541, cy1: 7.47003, cx2: 11.70541, cy2: 7.50003, x: 11.64541, y: 7.50003 },
        { op: "C", cx1: 11.34541, cy1: 7.50003, cx2: 11.37541, cy2: 7.53003, x: 9.75541, y: 5.55003 },
        { op: "L", x: 8.22541, y: 3.72003 },
        { op: "C", cx1: 8.19541, cy1: 3.72003, cx2: 7.65541, cy2: 4.56003, x: 6.99541, y: 5.55003 },
        { op: "C", cx1: 5.85541, cy1: 7.23003, cx2: 5.76541, cy2: 7.38003, x: 5.64541, y: 7.44003 },
        { op: "C", cx1: 5.58541, cy1: 7.47003, cx2: 5.46541, cy2: 7.50003, x: 5.40541, y: 7.50003 },
        { op: "C", cx1: 5.10541, cy1: 7.50003, cx2: 5.13541, cy2: 7.53003, x: 3.51541, y: 5.55003 },
        { op: "L", x: 1.98541, y: 3.72003 },
        { op: "L", x: 1.50541, y: 4.41003 },
        { op: "C", cx1: 0.99541, cy1: 5.19003, cx2: 0.96541, cy2: 5.25003, x: 0.81541, y: 5.31003 },
        { op: "C", cx1: 0.39541, cy1: 5.49003, cx2: -0.05459, cy2: 5.16003, x: 541e-5, y: 4.71004 },
        { op: "C", cx1: 0.03541, cy1: 4.59004, cx2: 0.30541, cy2: 4.20004, x: 1.50541, y: 2.34004 },
        { op: "C", cx1: 2.88541, cy1: 0.27004, cx2: 3.00541, cy2: 0.12004, x: 3.12541, y: 0.06004 },
        { op: "Z" }
      ],
      style: { fill: "#000" }
    }
  ],
  emitPlayback: (emitter) => emitter.affectFollowing(ornament({ body: [0, 1, 0] }))
};

// node_modules/jpfun/dist/functions/symbol/symbols/staccato.js
var staccatoSymbol = {
  name: "staccato",
  description: "\u65AD\u594F\uFF1A\u6240\u9644\u7740\u97F3\u7B26\u7684\u5B9E\u9645\u53D1\u58F0\u65F6\u957F\u7F29\u77ED\u4E3A\u4E00\u534A",
  weight: 0.8,
  shapes: [
    {
      path: [
        { op: "M", x: 0, y: 0 },
        { op: "L", x: 12, y: 0 },
        { op: "L", x: 6, y: 13 },
        { op: "Z" }
      ],
      style: { fill: "#000" }
    }
  ],
  /** 将目标音段的实际发声区间压缩至前半段，保留原起点与子音相对比例 */
  emitPlayback: (emitter) => emitter.affectFollowing((_context, notes) => {
    const origin = notes[0].start.clone();
    for (const note of notes) {
      note.start.sub(origin).div(2).add(origin);
      note.end.sub(origin).div(2).add(origin);
    }
  })
};

// node_modules/jpfun/dist/functions/symbol/symbols/tenuto.js
var tenutoSymbol = {
  name: "tenuto",
  description: "\u4FDD\u6301\u97F3",
  weight: 0.18,
  shapes: [
    {
      line: { x1: 0, y1: 0, x2: 7.2, y2: 0 },
      style: { stroke: "#000", strokeWidth: 1.8 }
    }
  ]
};

// node_modules/jpfun/dist/functions/symbol/symbols/tocoda.js
var tocodaSymbol = {
  name: "tocoda",
  description: "\u8DF3\u81F3\u5C3E\u58F0\uFF1A\u56DE\u8DF3\u4E4B\u540E\u7ECF\u8FC7\u8FD9\u91CC\u5C31\u8DF3\u5411\u6700\u8FD1\u7684 $coda",
  weight: 1.4,
  text: { content: "To Coda", fontFamily: '"Times New Roman", serif', fontStyle: "italic" },
  // 判据是后方回跳已经发生，不是“第二次经过”；否则写在 |: :| 里会被反复线提前触发
  onVisit: (cursor, at) => {
    const jump = cursor.seek(JUMP_MARK, at, 1);
    const coda = cursor.seek(CODA_MARK, at, 1);
    return jump !== void 0 && cursor.visits(jump) > 0 && coda !== void 0 ? { kind: "jump", column: coda } : void 0;
  }
};

// node_modules/jpfun/dist/functions/symbol/symbols/tr.js
var trSymbol = {
  name: "tr",
  description: "\u98A4\u97F3\uFF1A\u672C\u97F3\u4E0E\u8C03\u5185\u4E0A\u65B9\u4E8C\u5EA6\u4EA4\u66FF\u3002\u53EF\u5199\u4E3A `$tr++`\uFF0C\u6BCF\u4E2A\u7D27\u63A5\u7684 `+` \u6DFB\u52A0\u4E00\u622A\u6CE2\u6D6A\u5C3E\u5DF4",
  pattern: {
    regex: /^tr(\++)/,
    resolve: (match) => {
      const shapes = [...trSymbol.shapes];
      for (let i = 0; i < match[1].length; i++) {
        shapes.push({ ...tailShape, dx: 14.11212 + i * 5.95219 });
      }
      return { ...trSymbol, name: match[0], anchor: trAnchor, shapes };
    }
  },
  shapes: [
    {
      path: [
        { op: "M", x: 3.17992, y: 5.46383 },
        { op: "L", x: 3.61827, y: 3.91711 },
        { op: "C", cx1: 3.10024, cy1: 3.49862, cx2: 2.52947, cy2: 3.29304, x: 1.90541, y: 3.29304 },
        { op: "C", cx1: 1.50051, cy1: 3.29304, cx2: 1.18833, cy2: 3.40589, x: 0.95611, y: 3.63812 },
        { op: "C", cx1: 0.72361, cy1: 3.87061, cx2: 0.59743, cy2: 4.14281, x: 0.57105, y: 4.46152 },
        { op: "C", cx1: 0.57105, cy1: 4.91944, cx2: 0.71707, cy2: 5.25147, x: 1.00913, y: 5.47036 },
        { op: "C", cx1: 1.30118, cy1: 5.68954, cx2: 1.61988, cy2: 5.79586, x: 1.95843, y: 5.79586 },
        { op: "C", cx1: 1.9916, cy1: 5.79586, cx2: 2.03157, cy2: 5.8157, x: 2.06475, y: 5.84888 },
        { op: "C", cx1: 2.24394, cy1: 5.82904, cx2: 2.61568, cy2: 5.69632, x: 3.17992, y: 5.46383 },
        { op: "Z" },
        { op: "M", x: 6.579, y: 9.87204 },
        { op: "L", x: 8.40472, y: 3.75096 },
        { op: "C", cx1: 8.40472, cy1: 3.59162, cx2: 8.35167, cy2: 3.51193, x: 8.23884, y: 3.51193 },
        { op: "C", cx1: 7.98647, cy1: 3.51193, cx2: 7.4554, cy2: 3.77761, x: 6.63883, y: 4.3152 },
        { op: "C", cx1: 5.82223, cy1: 4.84655, cx2: 5.37735, cy2: 5.15845, x: 5.30448, y: 5.25145 },
        { op: "C", cx1: 5.33764, cy1: 5.21147, cx2: 5.39068, cy2: 5.15845, x: 5.46383, y: 5.0853 },
        { op: "C", cx1: 6.13441, cy1: 6.06127, cx2: 6.47294, cy2: 6.98417, x: 6.47294, y: 7.86061 },
        { op: "C", cx1: 6.41313, cy1: 8.53088, cx2: 6.18062, cy2: 9.12181, x: 5.7692, y: 9.61968 },
        { op: "C", cx1: 5.3643, cy1: 10.11758, cx2: 4.85308, cy2: 10.3634, x: 4.24233, y: 10.3634 },
        { op: "C", cx1: 3.71778, cy1: 10.3634, cx2: 3.25306, cy2: 10.23719, x: 2.83483, y: 9.99138 },
        { op: "C", cx1: 2.42314, cy1: 9.74586, cx2: 2.20396, cy2: 9.39396, x: 2.17759, y: 8.92271 },
        { op: "C", cx1: 2.21077, cy1: 8.80986, cx2: 2.23061, cy2: 8.66384, x: 2.23061, y: 8.48436 },
        { op: "L", x: 2.85469, y: 6.0944 },
        { op: "C", cx1: 2.58903, cy1: 6.2339, cx2: 2.21729, cy2: 6.30702, x: 1.73924, y: 6.30702 },
        { op: "C", cx1: 1.22829, cy1: 6.2804, cx2: 0.81007, cy2: 6.1012, x: 0.48458, y: 5.76917 },
        { op: "C", cx1: 0.15935, cy1: 5.43065, cx2: 0, cy2: 4.97926, x: 0, y: 4.4082 },
        { op: "C", cx1: 0.03318, cy1: 3.89045, cx2: 0.20586, cy2: 3.46543, x: 0.53107, y: 3.13369 },
        { op: "C", cx1: 0.8563, cy1: 2.80166, cx2: 1.32782, cy2: 2.63579, x: 1.95843, y: 2.63579 },
        { op: "C", cx1: 2.55585, cy1: 2.63579, cx2: 3.17992, cy2: 2.87481, x: 3.83716, y: 3.34606 },
        { op: "L", x: 4.89277, y: 0 },
        { op: "L", x: 6.85119, y: 0 },
        { op: "L", x: 5.41053, y: 4.51453 },
        { op: "C", cx1: 6.28694, cy1: 3.83064, cx2: 7.02389, cy2: 3.34606, x: 7.62128, y: 3.06054 },
        { op: "C", cx1: 8.21899, cy1: 2.77502, cx2: 8.86943, cy2: 2.63579, x: 9.57321, y: 2.63579 },
        { op: "C", cx1: 10.05773, cy1: 2.63579, cx2: 10.30358, cy2: 2.83484, x: 10.30358, y: 3.23974 },
        { op: "C", cx1: 10.30358, cy1: 3.44559, cx2: 10.17738, cy2: 3.89046, x: 10.09093, y: 4.18931 },
        { op: "C", cx1: 10.7283, cy1: 3.15354, cx2: 11.45195, cy2: 2.63579, x: 12.26199, y: 2.63579 },
        { op: "C", cx1: 12.6272, cy1: 2.63579, cx2: 12.91925, cy2: 2.76849, x: 13.14497, y: 3.03417 },
        { op: "C", cx1: 13.37717, cy1: 3.29957, cx2: 13.49001, cy2: 3.61175, x: 13.49001, y: 3.97014 },
        { op: "C", cx1: 13.49001, cy1: 4.62739, cx2: 13.09844, cy2: 5.03228, x: 12.53419, y: 5.03228 },
        { op: "C", cx1: 12.16899, cy1: 5.03228, cx2: 11.85709, cy2: 4.79327, x: 11.80382, y: 4.29536 },
        { op: "C", cx1: 11.89029, cy1: 3.91031, cx2: 11.98982, cy2: 3.55191, x: 11.98982, y: 3.34606 },
        { op: "C", cx1: 11.98982, cy1: 3.27291, cx2: 11.94329, cy2: 3.23973, x: 11.85709, y: 3.23973 },
        { op: "C", cx1: 11.74403, cy1: 3.23973, cx2: 11.53162, cy2: 3.34606, x: 11.20637, y: 3.56522 },
        { op: "C", cx1: 10.90752, cy1: 3.7708, cx2: 10.61547, cy2: 4.11615, x: 10.31666, y: 4.61405 },
        { op: "C", cx1: 10.01808, cy1: 5.11195, cx2: 9.77253, cy2: 5.69632, x: 9.57321, y: 6.36662 },
        { op: "L", x: 8.45798, y: 9.87203 },
        { op: "L", x: 6.57899, y: 9.87203 },
        { op: "L", x: 6.579, y: 9.87204 },
        { op: "Z" },
        { op: "M", x: 5.05893, y: 5.62971 },
        { op: "L", x: 3.94348, y: 8.92274 },
        { op: "C", cx1: 3.94348, cy1: 9.0288, cx2: 3.92364, cy2: 9.12179, x: 3.89045, y: 9.19495 },
        { op: "C", cx1: 3.89045, cy1: 9.48047, cx2: 4.06285, cy2: 9.65287, x: 4.40821, y: 9.70617 },
        { op: "C", cx1: 5.404, cy1: 9.22134, cx2: 5.9019, cy2: 8.51787, x: 5.9019, y: 7.58841 },
        { op: "C", cx1: 5.9019, cy1: 6.99751, cx2: 5.62318, cy2: 6.34681, x: 5.05893, y: 5.62972 },
        { op: "L", x: 5.05893, y: 5.62971 },
        { op: "Z" }
      ],
      style: { fill: "#000" }
    }
  ],
  emitPlayback: (emitter) => emitter.affectFollowing(ornament({ body: [0, 1], repeat: true }))
};
var trBounds = symbolBounds(trSymbol.shapes);
var trAnchor = trBounds.x + trBounds.w / 2;
var tailShape = {
  path: [
    { op: "M", x: 7.03619, y: 4.89762 },
    { op: "C", cx1: 7.03619, cy1: 4.89762, cx2: 6.87351, cy2: 4.70878, x: 6.65687, y: 4.5183 },
    { op: "C", cx1: 6.57594, cy1: 4.43737, cx2: 6.46721, cy2: 4.41039, x: 6.38546, y: 4.41039 },
    { op: "C", cx1: 6.30535, cy1: 4.41039, cx2: 6.25058, cy2: 4.43737, x: 6.19662, y: 4.49132 },
    { op: "L", x: 5.89905, y: 4.78889 },
    { op: "C", cx1: 5.8451, cy1: 4.84367, cx2: 5.79033, cy2: 4.87064, x: 5.73719, y: 4.87064 },
    { op: "C", cx1: 5.62846, cy1: 4.87064, cx2: 5.57451, cy2: 4.78889, x: 5.57451, y: 4.78889 },
    { op: "C", cx1: 5.57451, cy1: 4.78889, cx2: 3.84223, cy2: 3.30105, x: 3.57164, y: 3.05662 },
    { op: "C", cx1: 3.27407, cy1: 2.8408, cx2: 2.9765, cy2: 2.75905, x: 2.70591, y: 2.75905 },
    { op: "C", cx1: 2.13857, cy1: 2.75905, cx2: 1.62355, cy2: 3.08523, x: 1.40773, y: 3.32721 },
    { op: "L", x: 0.10873, y: 4.62703 },
    { op: "C", cx1: 0.02698, cy1: 4.70878, cx2: 0, cy2: 4.76192, x: 0, y: 4.84367 },
    { op: "C", cx1: 0, cy1: 4.97773, cx2: 0.10873, cy2: 5.08646, x: 0.10873, y: 5.08646 },
    { op: "C", cx1: 0.10873, cy1: 5.08646, cx2: 0.27141, cy2: 5.2753, x: 0.48723, y: 5.46578 },
    { op: "C", cx1: 0.56898, cy1: 5.54671, cx2: 0.64909, cy2: 5.57451, x: 0.73084, y: 5.57451 },
    { op: "C", cx1: 0.81259, cy1: 5.57451, cx2: 0.86655, cy2: 5.54671, x: 0.91968, y: 5.49276 },
    { op: "L", x: 1.21725, y: 5.19519 },
    { op: "C", cx1: 1.27284, cy1: 5.14123, cx2: 1.32598, cy2: 5.11344, x: 1.37993, y: 5.11344 },
    { op: "C", cx1: 1.48866, cy1: 5.11344, cx2: 1.57041, cy2: 5.19519, x: 1.57041, y: 5.19519 },
    { op: "C", cx1: 1.57041, cy1: 5.19519, cx2: 3.30105, cy2: 6.65605, x: 3.57164, y: 6.89885 },
    { op: "C", cx1: 3.86921, cy1: 7.1163, cx2: 4.16678, cy2: 7.19805, x: 4.43819, y: 7.19805 },
    { op: "C", cx1: 5.00635, cy1: 7.19805, cx2: 5.51973, cy2: 6.87187, x: 5.73719, y: 6.62989 },
    { op: "L", x: 7.03619, y: 5.33008 },
    { op: "C", cx1: 7.1163, cy1: 5.24833, cx2: 7.1441, cy2: 5.16821, x: 7.1441, y: 5.11344 },
    { op: "C", cx1: 7.1441, cy1: 4.97773, cx2: 7.03619, cy2: 4.89762, x: 7.03619, y: 4.89762 },
    { op: "Z" }
  ],
  style: { fill: "#000" }
};

// node_modules/jpfun/dist/functions/symbol/symbols/turn.js
var turnPath = [
  { op: "M", x: 371, y: -218 },
  { op: "C", cx1: 340, cy1: -218, cx2: 315, cy2: -204, x: 315, y: -174 },
  { op: "C", cx1: 315, cy1: -152, cx2: 330, cy2: -138, x: 351, y: -138 },
  { op: "C", cx1: 380, cy1: -138, cx2: 381, cy2: -161, x: 402, y: -161 },
  { op: "C", cx1: 419, cy1: -161, cx2: 435, cy2: -140, x: 435, y: -114 },
  { op: "C", cx1: 435, cy1: -71, cx2: 405, cy2: -50, x: 370, y: -50 },
  { op: "C", cx1: 338, cy1: -50, cx2: 305, cy2: -77, x: 262, y: -125 },
  { op: "C", cx1: 213, cy1: -179, cx2: 169, cy2: -217, x: 104, y: -217 },
  { op: "C", cx1: 38, cy1: -217, cx2: 0, cy2: -167, x: 0, y: -103 },
  { op: "C", cx1: 0, cy1: -31, cx2: 46, cy2: 0, x: 89, y: 0 },
  { op: "C", cx1: 120, cy1: 0, cx2: 145, cy2: -14, x: 145, y: -44 },
  { op: "C", cx1: 145, cy1: -66, cx2: 130, cy2: -80, x: 109, y: -80 },
  { op: "C", cx1: 80, cy1: -80, cx2: 79, cy2: -57, x: 58, y: -57 },
  { op: "C", cx1: 41, cy1: -57, cx2: 25, cy2: -78, x: 25, y: -104 },
  { op: "C", cx1: 25, cy1: -147, cx2: 55, cy2: -168, x: 90, y: -168 },
  { op: "C", cx1: 122, cy1: -168, cx2: 155, cy2: -141, x: 198, y: -93 },
  { op: "C", cx1: 247, cy1: -39, cx2: 291, cy2: -1, x: 356, y: -1 },
  { op: "C", cx1: 422, cy1: -1, cx2: 460, cy2: -51, x: 460, y: -115 },
  { op: "C", cx1: 460, cy1: -187, cx2: 414, cy2: -218, x: 371, y: -218 },
  { op: "Z" }
];
var turnShape = { path: turnPath, style: { fill: "#000" } };
var turnSymbol = {
  name: "turn",
  description: "\u56DE\u97F3",
  weight: 0.55,
  shapes: [turnShape],
  emitPlayback: (emitter) => emitter.affectFollowing(ornament({ body: [1, 0, -1, 0] }))
};
var iturnSymbol = {
  name: "iturn",
  description: "\u9006\u56DE\u97F3",
  weight: 0.55 * 396 / 218,
  shapes: [
    turnShape,
    {
      line: { x1: 230, y1: -290, x2: 230, y2: 74 },
      style: { stroke: "#000", strokeWidth: 32 }
    }
  ],
  emitPlayback: (emitter) => emitter.affectFollowing(ornament({ body: [-1, 0, 1, 0] }))
};

// node_modules/jpfun/dist/functions/symbol/symbols/wheel.js
var wheelSymbol = {
  name: "wheel",
  description: "\u8F6E\u6307",
  shapes: [
    {
      path: [
        { op: "M", x: 8.8, y: 0 },
        { op: "L", x: 11.2, y: 0 },
        { op: "L", x: 11.2, y: 6 },
        { op: "L", x: 8.8, y: 6 },
        { op: "Z" },
        { op: "M", x: 13.43341, y: 7.62266 },
        { op: "L", x: 19.13974, y: 5.76856 },
        { op: "L", x: 19.88139, y: 8.0511 },
        { op: "L", x: 14.17505, y: 9.9052 },
        { op: "Z" },
        { op: "M", x: 11.38032, y: 13.94141 },
        { op: "L", x: 14.90703, y: 18.79551 },
        { op: "L", x: 16.84867, y: 17.38483 },
        { op: "L", x: 13.32196, y: 12.53073 },
        { op: "Z" },
        { op: "M", x: 8.61968, y: 13.94141 },
        { op: "L", x: 5.09297, y: 18.79551 },
        { op: "L", x: 3.15133, y: 17.38483 },
        { op: "L", x: 6.67804, y: 12.53073 },
        { op: "Z" },
        { op: "M", x: 6.56659, y: 7.62266 },
        { op: "L", x: 0.86026, y: 5.76856 },
        { op: "L", x: 0.11861, y: 8.0511 },
        { op: "L", x: 5.82495, y: 9.9052 },
        { op: "Z" }
      ],
      style: { fill: "#000" }
    }
  ]
};

// node_modules/jpfun/dist/functions/symbol/index.js
var symbols = Object.freeze({
  /** 内置符号的只读列表，SymbolNode 的符号表由它建成 */
  core: deepFreeze([
    trSymbol,
    fermataSymbol,
    prallSymbol,
    mordentSymbol,
    accentSymbol,
    wheelSymbol,
    harmonicSymbol,
    tenutoSymbol,
    marcatoSymbol,
    staccatoSymbol,
    turnSymbol,
    iturnSymbol,
    ...dynamicSymbols,
    dcSymbol,
    dsSymbol,
    segnoSymbol,
    fineSymbol,
    codaSymbol,
    tocodaSymbol
  ]),
  /** 装饰音播放展开工具 */
  ornament,
  /** 计算符号图元在自身坐标系中的固有包围盒 */
  bounds: symbolBounds
});
function tableOf(definitions) {
  const table = /* @__PURE__ */ Object.create(null);
  for (const definition of definitions) {
    const { name, pattern } = definition;
    if (pattern && (pattern.regex.global || pattern.regex.sticky)) {
      throw new Error(`Symbol pattern must not use g or y flags: ${name.toLowerCase()}`);
    }
    table[name.toLowerCase()] = definition;
  }
  return Object.freeze(table);
}
function patternsOf(table) {
  const patterns = [];
  for (const { pattern } of Object.values(table)) {
    if (!pattern)
      continue;
    const { regex } = pattern;
    patterns.push(regex.ignoreCase ? pattern : Object.freeze({ ...pattern, regex: Object.freeze(new RegExp(regex.source, `${regex.flags}i`)) }));
  }
  return Object.freeze(patterns);
}
function symbolDef(table) {
  return {
    name: ["symbol", "$"],
    description: "\u521B\u5EFA\u4E00\u4E2A\u4E50\u8C31\u7B26\u53F7",
    details: `~~~jpfun
1 ^ @symbol(p, size=0.5em)
~~~
**\u7B80\u5199**\uFF1A\`$name\`\uFF0C\u5982 \`1 ^ $p\`\u3002\u540D\u79F0\u8BFB\u53D6\u5230\u4E0B\u4E00\u4E2A\u7A7A\u767D\u6216\u5F53\u524D\u5185\u5BB9\u533A\u95F4\u672B\u5C3E\uFF0C\u8FDE\u7EED\u7684\u6807\u70B9\u4E5F\u5C5E\u4E8E\u540D\u79F0\u3002

**\u53EF\u7528\u8BB0\u53F7**
${Object.values(table).map((item) => `- \`$${item.name}\`\uFF1A${item.description}`).join("\n")}`,
    args: [
      {
        name: "name",
        description: "\u8BB0\u53F7\u540D\u79F0\uFF0C\u89C1\u51FD\u6570\u8BF4\u660E\u4E2D\u7684\u8BB0\u53F7\u5217\u8868",
        type: "string",
        default: null
      },
      {
        name: "size",
        description: "\u8BB0\u53F7\u5C3A\u5BF8",
        type: "length",
        default: { px: 0, em: 0.5 }
      }
    ]
  };
}
var SymbolNode = class _SymbolNode extends ASTFunctionNode {
  /** 本函数类可用的符号，键为小写名称，建好后不再改变 */
  static table = tableOf(symbols.core);
  /** 查表未命中时尝试的正则 */
  static patterns = patternsOf(this.table);
  static def = symbolDef(this.table);
  /** 以 definitions 为完整符号表派生 `@symbol` 函数类，用来替换函数列表里的 SymbolNode */
  static with(definitions) {
    return class extends _SymbolNode {
      static table = tableOf(definitions);
      static patterns = patternsOf(this.table);
      static def = symbolDef(this.table);
    };
  }
  static deSugarAtom(source, start, end) {
    if (source[start] !== "$")
      return null;
    const name = /^\S+/.exec(source.slice(start + 1, end))?.[0];
    if (!name)
      return null;
    const next = start + 1 + name.length;
    const node = {
      kind: "call",
      typed: true,
      name: "symbol",
      args: /* @__PURE__ */ new Map([[0, name]]),
      span: { start, end: next },
      syntaxKind: "atom"
    };
    return { next, node };
  }
  size;
  definition;
  constructor(sourceSpan, args, ctx, parent = null) {
    super(sourceSpan, parent);
    const [name, size] = this.getArgValue(args, ctx);
    this.size = this.positiveLength(ctx, size);
    const normalized = name.toLowerCase();
    const { table, patterns } = this.constructor;
    let definition = table[normalized];
    if (!definition) {
      let matched;
      for (const pattern of patterns) {
        const match = pattern.regex.exec(normalized);
        if (!match || match.index !== 0 || match[0] !== normalized)
          continue;
        if (matched)
          throw new Error(`Ambiguous symbol patterns: ${normalized}`);
        matched = { pattern, match };
      }
      definition = matched?.pattern.resolve(matched.match);
    }
    if (!definition) {
      const message = "@symbol \u672A\u77E5\u7B26\u53F7\uFF1A${name}";
      const params = { name };
      if (ctx.variables.strict)
        throw new ErrorDiagnostic("E_UNKNOWN_SYMBOL", message, sourceSpan, params);
      ctx.diagnostics.push(new WarningDiagnostic("W_UNKNOWN_SYMBOL", message, sourceSpan, params));
      return;
    }
    this.definition = definition;
  }
  loweringEnter() {
    return [this.definition ? new SymbolTemporal(this) : new TemporalNodeBase()];
  }
  toString(source) {
    return this.definition ? `@symbol(${this.definition.name})` : super.toString(source);
  }
};
var SymbolTemporal = class extends TemporalNodeBase {
  ast;
  onVisit;
  constructor(ast) {
    super();
    this.ast = ast;
    const { definition } = ast;
    this.mergeKey = definition.onVisit || definition.playbackMarks ? MERGE_KEY_FLOW : MERGE_KEY_SYMBOL;
    this.onPlaybackState = definition.onPlaybackState;
    this.emitPlayback = definition.emitPlayback;
    this.playbackMarks = definition.playbackMarks;
    this.onVisit = definition.onVisit;
    if (definition === dcSymbol || definition === dsSymbol)
      this.onTimeState = this.registerJump;
  }
  // 同键回跳由合列处理，跨轨混写时独立记号与折叠记号可能落在同拍的不同列
  registerJump(state) {
    const key = `@symbol.${this.ast.definition.name}`;
    const host = this.rootHost;
    const previous = state[key];
    if (previous && previous.track !== host.track && previous.mergeKey !== host.mergeKey && previous.t.equals(host.t)) {
      this.onVisit = void 0;
      this.playbackMarks = void 0;
    } else
      state[key] = host;
  }
  prepareLayout(host, context) {
    const { box } = host;
    const { text, weight, shapes, anchor, paddingBottom } = this.ast.definition;
    const height = sizeOf(this) * (weight ?? 1);
    if (text) {
      const style = Object.freeze({ fontSize: height, fontFamily: text.fontFamily, fontStyle: text.fontStyle });
      const metrics = context.textMeasurer.measureText(text.content, style);
      box.w = metrics.w;
      box.h = metrics.h;
      box.anchor = box.w / 2;
      host.data = { text: text.content, style, baseline: metrics.baseline };
    } else {
      const boundsOf = context.scratch(symbolBounds, createScratch);
      const bounds = boundsOf(this.ast.definition, () => symbolBounds(shapes ?? []));
      const scale = height / bounds.h;
      box.w = bounds.w * scale;
      box.h = height + (paddingBottom ?? 0) * scale;
      box.anchor = anchor === void 0 ? box.w / 2 : (anchor - bounds.x) * scale;
      host.data = { bounds, scale };
    }
    box.visualAxis = box.h / 2;
  }
  paint({ box, data }, painter) {
    if ("text" in data)
      painter.drawText(data.text, box.x, box.y + data.baseline, data.style);
    else
      paintSymbol(painter, this.ast.definition.shapes ?? [], data.bounds, box, data.scale);
  }
  /** 控制流在生成事件之前展开，emitPlayback 够不到，所以单独接一次 */
  playbackFlow(columnOf2) {
    const { onVisit } = this;
    if (!onVisit)
      return;
    const at = columnOf2(this);
    return at === void 0 ? void 0 : { range: [at, at], run: (cursor) => onVisit(cursor, at) };
  }
};

// node_modules/jpfun/dist/functions/set/index.js
var SetNode = class _SetNode extends ASTFunctionNode {
  static def = {
    name: ["set"],
    description: "\u8BBE\u7F6E\u5C40\u90E8\u9ED8\u8BA4\u503C",
    details: `~~~jpfun
@set(fontsize=20, strict=true)
{ @set(note.octave=5, note.color=#f00) C D E }
~~~
\u63A5\u53D7\u547D\u540D\u53C2\u6570\uFF0C\u53EF\u4E00\u6B21\u8BBE\u7F6E\u591A\u9879\uFF1A
- **\u7CFB\u7EDF\u9009\u9879**\uFF1A\u5982 \`fontsize=20\` \u5C06\u5B57\u53F7\u8BBE\u4E3A 20px\uFF0C\`strict=true\` \u5F00\u542F\u4E25\u683C\u6A21\u5F0F\uFF1B\u53F3\u503C\u7559\u7A7A\uFF08\u5982 \`fontsize=\`\uFF09\u6062\u590D\u5185\u7F6E\u9ED8\u8BA4\u503C
- **\u51FD\u6570\u9ED8\u8BA4\u53C2\u6570**\uFF1A\u6309 \`\u51FD\u6570\u4E3B\u540D.\u53C2\u6570\u540D=\u503C\` \u4E66\u5199\uFF0C\u4F8B\u5982 \`note.octave=5\`\u3001\`note.color=#f00\`\uFF1B\u663E\u5F0F\u4F20\u53C2\u4F18\u5148\uFF1B\u53F3\u503C\u7559\u7A7A\uFF08\u5982 \`note.color=\`\uFF09\u6062\u590D\u5185\u7F6E\u9ED8\u8BA4\u503C
- **\u81EA\u5B9A\u4E49\u53D8\u91CF**\uFF1A\u5176\u4F59\u540D\u5B57\u5B9A\u4E49\u53D8\u91CF\uFF0C\u5982 \`@set(gap=2em, motif={1 2 3}, n=@gap / 1em)\`\uFF08\u987B\u63D0\u4F9B\u503C\uFF09
- **\u8868\u8FBE\u5F0F**\uFF1A\u53C2\u6570\u4E0D\u662F\u8BE5\u7C7B\u578B\u7684\u5B57\u9762\u91CF\u65F6\u6309\u8868\u8FBE\u5F0F\u6C42\u503C\uFF0C\u652F\u6301 \`+ - * /\`\u3001\u6BD4\u8F83\u3001\`&& || !\` \u548C\u62EC\u53F7\uFF0C\u5982 \`@set(note.octave=@note.octave + 1)\`\u3001\`@text("\u7B2C" + @n + "\u6BB5")\`

\u8BBE\u7F6E\u4ECE\u5F53\u524D\u4F4D\u7F6E\u8D77\u751F\u6548\uFF0C\u9650\u4E8E\u5F53\u524D\u4F5C\u7528\u57DF\u53CA\u5176\u5B50\u4F5C\u7528\u57DF\uFF1B\u79BB\u5F00\u5185\u5BB9\u5757\u540E\u6062\u590D\u5916\u5C42\u8BBE\u7F6E\u3002\u5B83\u6309\u6E90\u7801\u4F5C\u7528\u57DF\u89E3\u6790\uFF0C\u4E0E\u6F14\u594F\u65F6\u95F4\u65E0\u5173\u3002`,
    extraArgs: "raw",
    args: []
  };
  /** 值的类型由目标参数决定：`函数名.参数名` 查该函数的声明，无点号的是系统变量；自定义变量为 any，按表达式求值。第三项标明是否允许空右值恢复默认 */
  static resolveTarget(ctx, key, nameSpan) {
    const dot = key.lastIndexOf(".");
    if (dot < 0 && ctx.functions.has(key)) {
      ctx.diagnostics.push(new WarningDiagnostic("W_SET_FUNCTION_NAME", '@set \u7684\u540D\u5B57 "{key}" \u4E0E\u5185\u7F6E\u51FD\u6570\u540C\u540D\uFF0C\u8BF7\u6362\u4E2A\u540D\u5B57\uFF1B\u5C06\u88AB\u5FFD\u7565', nameSpan, { key }));
      return null;
    }
    if (dot < 0) {
      if (Object.hasOwn(ParserContext.systemVariables, key))
        return [key, ParserContext.systemVariables[key].type, true];
      if (IDENT_RE.test(key))
        return [key, "any", false];
      ctx.diagnostics.push(new WarningDiagnostic("W_SET_INVALID_NAME", '\u81EA\u5B9A\u4E49\u53D8\u91CF\u540D "{key}" \u987B\u4EE5\u5B57\u6BCD\u6216\u4E0B\u5212\u7EBF\u5F00\u5934\uFF0C\u53EA\u542B\u5B57\u6BCD\u3001\u6570\u5B57\u548C\u4E0B\u5212\u7EBF\uFF1B\u5C06\u88AB\u5FFD\u7565', nameSpan, { key }));
      return null;
    }
    const setting = resolveSetting(ctx.functions, key);
    if (setting)
      return [setting[0], setting[1].type, true];
    const fn = key.slice(0, dot), arg = key.slice(dot + 1);
    const def = ctx.functions.get(fn)?.def;
    ctx.diagnostics.push(new WarningDiagnostic("W_SET_UNKNOWN_TARGET", !def ? '@set \u7684\u76EE\u6807 "{key}" \u65E0\u6548\uFF1A\u6CA1\u6709\u51FD\u6570 @{fn}\uFF0C\u5C06\u88AB\u5FFD\u7565' : !resolveArgDef(def, arg, -1) ? '@set \u7684\u76EE\u6807 "{key}" \u65E0\u6548\uFF1A@{fn} \u6CA1\u6709\u540D\u4E3A "{arg}" \u7684\u53C2\u6570\uFF0C\u5C06\u88AB\u5FFD\u7565' : '@set \u4E0D\u80FD\u4E3A "{key}" \u8BBE\u9ED8\u8BA4\u503C\uFF08\u5185\u5BB9\u548C\u6807\u7B7E\u53C2\u6570\u4E0D\u80FD\u8BBE\u9ED8\u8BA4\u503C\uFF09\uFF0C\u5C06\u88AB\u5FFD\u7565', nameSpan, { key, fn, arg }));
    return null;
  }
  /** 内容变量的值是未展开的内容值，同时保留右侧原文区间供不可等价重建时回退；value 为 undefined 表示恢复内置默认 */
  args = /* @__PURE__ */ new Map();
  constructor(sourceSpan, args, ctx, parent = null) {
    super(sourceSpan, parent);
    for (const [key, value] of args) {
      const arg = value;
      if (typeof key !== "string") {
        ctx.diagnostics.push(new WarningDiagnostic("W_SET_POSITIONAL_ARG", "@set \u4E0D\u63A5\u6536\u4F4D\u7F6E\u53C2\u6570\uFF0C\u7B2C {index} \u4E2A\u4F4D\u7F6E\u53C2\u6570\u5C06\u88AB\u5FFD\u7565", arg.span, { index: key + 1 }));
        continue;
      }
      const target = _SetNode.resolveTarget(ctx, key.toLowerCase(), arg.nameSpan ?? arg.span);
      if (target === null)
        continue;
      const [k, type, resettable] = target;
      let v;
      if (arg.valueSpan.start < arg.valueSpan.end) {
        const parsed = ctx.parseArgWithType(arg.valueSpan, type);
        if (parsed === null)
          continue;
        v = parsed;
      } else if (!resettable) {
        ctx.diagnostics.push(new WarningDiagnostic("W_SET_INVALID_VALUE", '@set \u7684\u53C2\u6570 "{key}" \u503C\u89E3\u6790\u5931\u8D25\uFF0C\u5C06\u88AB\u5FFD\u7565', arg.valueSpan, { key }));
        continue;
      }
      ctx.setVariable(k, v);
      this.args.set(k, { value: v, span: arg.valueSpan });
    }
  }
  toString(source) {
    return `@set(${Array.from(this.args, ([key, { value, span }]) => {
      if (value === void 0)
        return `${key}=`;
      const fn = value, fnSpan = fn.span ?? span;
      const text = typeof value === "string" ? quoteSourceString(value) : typeOf(value) === "function" ? fn.def ? `@${primaryName(fn.def)}` : source.slice(fnSpan.start, fnSpan.end) : isContentValue(value) ? value.params ? source.slice(span.start, span.end) : `{${source.slice(value.start, value.end)}}` : typeof value !== "object" ? value : formatLength(value);
      return `${key}=${text}`;
    }).join(", ")})`;
  }
};

// node_modules/jpfun/dist/functions/fun/index.js
var FunFunction = {
  def: {
    name: ["fun"],
    description: "\u5B9A\u4E49\u51FD\u6570",
    details: `~~~jpfun
% \u9ED8\u8BA4\u5347\u9AD8\u516B\u5EA6
@set(oct = @fun({ @set(note.octave = @note.octave + @d) @body() }, body, d=1))
C D E @oct({C D E}) @oct({C D E}, -1)
~~~
\u5199\u4F5C \`@fun(\u51FD\u6570\u4F53, \u5F62\u53C2\u2026, \u5F62\u53C2=\u9ED8\u8BA4\u503C\u2026)\`\uFF0C\u8FD4\u56DE\u51FD\u6570\u503C\uFF0C\u7528 \`@set\` \u547D\u540D\u540E\u8C03\u7528\u3002
- **\u8FD4\u56DE\u503C**\uFF1A\u6CA1\u6709 \`return\`\uFF0C\u6BCF\u6B21\u8C03\u7528\u6C42\u503C\u51FD\u6570\u4F53\u8868\u8FBE\u5F0F\uFF0C\u7ED3\u679C\u5373\u4E3A\u8FD4\u56DE\u503C\uFF1B\u4E50\u8C31\u4E2D\u8C03\u7528\u65F6\uFF0C\u4E50\u8C31\u503C\u5C31\u5730\u5C55\u5F00\uFF0C\u5176\u4ED6\u503C\u8B66\u544A\u5E76\u5FFD\u7565
- **\u5F62\u53C2\u4E0E\u4F5C\u7528\u57DF**\uFF1A\u5F62\u53C2\u4F5C\u4E3A\u989D\u5916\u53C2\u6570\u5199\u5728\u51FD\u6570\u4F53\u540E\uFF08\u9ED8\u8BA4\u503C\u5728\u5B9A\u4E49\u65F6\u6C42\u503C\uFF09\uFF1B\u5B9E\u53C2\u5728\u8C03\u7528\u5904\u6C42\u503C\uFF0C\u81EA\u7531\u53D8\u91CF\u4E0E\u8BBE\u7F6E\u6309\u8C03\u7528\u5904\u67E5\u627E\uFF0C\u8FD4\u56DE\u7684\u4E50\u8C31\u8BB0\u4F4F\u672C\u6B21\u5F62\u53C2`,
    extraArgs: "raw",
    args: [
      { type: "any", default: null, description: "\u51FD\u6570\u4F53\u8868\u8FBE\u5F0F\uFF0C\u6BCF\u6B21\u8C03\u7528\u65F6\u6C42\u503C\uFF0C\u7ED3\u679C\u5373\u8FD4\u56DE\u503C\uFF1B`{\u2026}` \u662F\u5185\u5BB9\u503C" }
    ]
  },
  evaluate(ctx, call) {
    const [first, ...params] = call.args;
    const body = first && !first.nameSpan ? first.valueSpan : void 0;
    if (!body || body.start >= body.end)
      throw Diagnostic.error.MissingArg(call.name, 0, call.span);
    const args = [];
    for (const { nameSpan, valueSpan } of params) {
      const r = nameSpan ?? valueSpan;
      const name = ctx.source.slice(r.start, r.end).toLowerCase();
      if (!IDENT_RE.test(name) || ctx.functions.has(name) || Object.hasOwn(ParserContext.systemVariables, name) || args.some((arg) => arg.name === name))
        throw Diagnostic.error.FunParam(name, r);
      args.push({ name, type: "any", default: nameSpan ? evalExpr(ctx, valueSpan) : null });
    }
    const def = { args };
    return {
      span: call.span,
      evaluate(callCtx, invokeCall) {
        const values = argValues(def, callCtx.resolveArgs(def, invokeCall), callCtx, invokeCall.name, invokeCall.span);
        const bound2 = Object.fromEntries(args.map((arg, i) => [arg.name, values[i]]));
        return evalExpr(callCtx.enter(invokeCall.span, bound2), body);
      }
    };
  }
};

// node_modules/jpfun/dist/functions/if/index.js
var IfFunction = {
  def: {
    name: ["if"],
    description: "\u6761\u4EF6\u5206\u652F\uFF0C\u53EA\u5BF9\u547D\u4E2D\u7684\u4E00\u652F\u6C42\u503C",
    details: `~~~jpfun
@set(chorus = true)
@if(@chorus, {5 5 6}, {3 2 1})
@text(@if(@chorus, "\u526F\u6B4C", "\u4E3B\u6B4C"))
~~~
\u5199\u4F5C \`@if(\u6761\u4EF6, \u662F, \u5426)\`\uFF0C\u53EA\u63A5\u53D7\u4F4D\u7F6E\u53C2\u6570\uFF0C\u4E09\u4E2A\u90FD\u5FC5\u987B\u5199\u3002\u6761\u4EF6\u987B\u662F\u5E03\u5C14\u503C\uFF1B\u4E24\u652F\u90FD\u662F\u8868\u8FBE\u5F0F\uFF0C\u53EA\u5BF9\u547D\u4E2D\u7684\u4E00\u652F\u6C42\u503C\uFF0C\u7ED3\u679C\u5C31\u662F \`@if\` \u7684\u503C\u3002
\u4E0E \`@fun\` \u914D\u5408\u53EF\u4EE5\u5199\u9012\u5F52\u3002`,
    args: [
      { type: "boolean", default: null, description: "\u6761\u4EF6" },
      { type: "any", default: null, description: "\u6761\u4EF6\u4E3A\u771F\u65F6\u7684\u503C" },
      { type: "any", default: null, description: "\u6761\u4EF6\u4E3A\u5047\u65F6\u7684\u503C" }
    ]
  },
  evaluate(ctx, { name, args, span }) {
    const [cond, then, otherwise, ...excess] = args.filter((arg) => !arg.nameSpan).map((arg) => arg.valueSpan);
    if (excess.length)
      ctx.diagnostics.push(Diagnostic.warning.TooManyPosArgs(name, 3, 3 + excess.length, { start: excess[0].start, end: excess.at(-1).end }));
    for (const arg of args) {
      if (arg.nameSpan)
        ctx.diagnostics.push(Diagnostic.warning.UnknownArg(name, ctx.source.slice(arg.nameSpan.start, arg.nameSpan.end), arg.span));
    }
    const value = cond && ctx.parseArgWithType(cond, "boolean", void 0, true);
    if (value == null)
      throw Diagnostic.error.MissingArg(name, 0, span);
    const missing = [then, otherwise].findIndex((branch) => !branch || branch.start === branch.end);
    if (missing >= 0)
      throw Diagnostic.error.MissingArg(name, missing + 1, span);
    return evalExpr(ctx, value ? then : otherwise);
  }
};

// node_modules/jpfun/dist/functions/tempo/glyph.js
var GLYPH_EM = 11;
var WIDTH = 3.864;
var HEIGHT = 10.88;
var STEM_LEFT = 3.304;
var QUARTER_NOTE_COMMANDS = deepFreeze([
  { op: "M", x: 3.864, y: 8.5 },
  { op: "Q", cx: 3.864, cy: 9.228, x: 3.5, y: 9.76 },
  { op: "Q", cx: 3.136, cy: 10.292, x: 2.555, y: 10.586 },
  { op: "Q", cx: 1.974, cy: 10.88, x: 1.302, y: 10.88 },
  { op: "Q", cx: 0.826, cy: 10.88, x: 0.413, y: 10.621 },
  { op: "Q", cx: 0, cy: 10.362, x: 0, y: 9.844 },
  { op: "Q", cx: 0, cy: 9.34, x: 0.364, y: 8.899 },
  { op: "Q", cx: 0.728, cy: 8.458, x: 1.288, y: 8.185 },
  { op: "Q", cx: 1.848, cy: 7.912, x: 2.422, y: 7.912 },
  { op: "Q", cx: 2.968, cy: 7.912, x: 3.304, y: 8.094 },
  { op: "L", x: 3.304, y: 0 },
  { op: "L", x: 3.864, y: 0 },
  { op: "Z" }
]);
function prepareQuarterNote(size) {
  const scale = size / GLYPH_EM;
  return {
    w: WIDTH * scale,
    h: HEIGHT * scale,
    stemCenterX: (STEM_LEFT + WIDTH) / 2 * scale,
    commands: QUARTER_NOTE_COMMANDS,
    scale
  };
}

// node_modules/jpfun/dist/functions/tempo/index.js
var TempoNode = class extends ASTFunctionNode {
  static def = {
    name: ["tempo"],
    description: "\u8BBE\u7F6E\u65F6\u95F4\u7EBF\u4E0A\u7684\u901F\u5EA6",
    details: `~~~jpfun
@tempo(96)
~~~
\u901F\u5EA6\u4ECE\u5F53\u524D\u65F6\u95F4\u4F4D\u7F6E\u8D77\u751F\u6548\uFF1B\u7528 \`1 ^ @tempo(96)\` \u53EF\u5C06\u8BB0\u53F7\u53E0\u5728\u97F3\u7B26\u4E0A\u65B9`,
    args: [
      {
        name: "bpm",
        description: "\u6BCF\u5206\u949F\u56DB\u5206\u97F3\u7B26\u6570",
        type: "number",
        default: null
      },
      {
        name: "size",
        description: "\u901F\u5EA6\u8BB0\u53F7\u5B57\u53F7",
        type: "length",
        default: { px: 0, em: 1 }
      }
    ]
  };
  bpm;
  size;
  font;
  constructor(sourceSpan, args, ctx, parent = null) {
    super(sourceSpan, parent);
    const [bpm, size] = this.getArgValue(args, ctx);
    if (!Number.isFinite(bpm) || bpm <= 0)
      ctx.diagnostics.push(new WarningDiagnostic("W_TEMPO_INVALID", "@tempo \u7684 bpm \u5FC5\u987B\u662F\u6B63\u6570\uFF08\u5F53\u524D\u4E3A {bpm}\uFF09\uFF0C\u64AD\u653E\u65F6\u5C06\u4FDD\u6301\u539F\u901F\u5EA6", sourceSpan, { bpm }));
    this.bpm = bpm;
    this.size = this.positiveLength(ctx, size);
    this.font = ctx.variables.font;
  }
  loweringEnter() {
    return [new TempoTemporalNode(this)];
  }
  toString() {
    return `@tempo(${this.bpm}, size=${this.size}px)`;
  }
};
var TempoTemporalNode = class extends TemporalNodeBase {
  ast;
  mergeKey = MERGE_KEY_TEMPO;
  constructor(ast) {
    super();
    this.ast = ast;
  }
  onPlaybackState(state) {
    const { bpm } = this.ast;
    if (Number.isFinite(bpm) && bpm > 0)
      state.bpm = bpm;
  }
  prepareLayout(host, context) {
    const { box } = host;
    const size = sizeOf(this);
    const glyph = prepareQuarterNote(size);
    const text = `= ${this.ast.bpm}`;
    const style = Object.freeze({ fontSize: size, fontFamily: this.ast.font, fill: "#000" });
    const metrics = context.textMeasurer.measureText(text, style);
    const textTop = Math.max(0, glyph.h - metrics.baseline);
    const textX = glyph.w + size * 0.26;
    host.data = { glyph, text, style, textX, textBaselineY: textTop + metrics.baseline };
    box.w = textX + metrics.w;
    box.h = textTop + metrics.h;
    box.anchor = glyph.stemCenterX;
    box.visualAxis = textTop + metrics.h / 2;
  }
  paint({ box, data }, painter) {
    const { glyph } = data;
    painter.drawPath(glyph.commands, { fill: "#000" }, {
      x: box.x,
      y: box.y + data.textBaselineY - glyph.h,
      scaleX: glyph.scale,
      scaleY: glyph.scale
    });
    painter.drawText(data.text, box.x + data.textX, box.y + data.textBaselineY, data.style);
  }
};

// node_modules/jpfun/dist/functions/tempoCurve/index.js
var presets = /* @__PURE__ */ new Map([
  ["rit", -20],
  ["ritardando", -20],
  ["rall", -20],
  ["rallentando", -20],
  ["\u6E10\u6162", -20],
  ["accel", 20],
  ["accelerando", 20],
  ["string", 20],
  ["stringendo", 20],
  ["\u6E10\u5FEB", 20],
  ["poco rit", -10],
  ["\u7A0D\u6E10\u6162", -10],
  ["molto rit", -40],
  ["poco accel", 10],
  ["\u7A0D\u6E10\u5FEB", 10],
  ["molto accel", 40]
]);
function tempoCurveDelta(text) {
  return presets.get(text.trim().toLowerCase().replace(/\.$/, "")) ?? 0;
}
var TempoCurveNode = class extends ASTFunctionNode {
  static def = {
    name: ["tempoCurve"],
    description: "\u6E10\u6162\u3001\u6E10\u5FEB\u4E0E\u591A\u70B9\u901F\u5EA6\u66F2\u7EBF",
    details: `~~~jpfun
1@a 2 3 4 | 5@b
@tempoCurve(a, b, "rit.", -2, -6, -12, -20)
~~~
\u989D\u5916\u4F4D\u7F6E\u53C2\u6570\u662F\u76F8\u5BF9\u8D77\u59CB\u901F\u5EA6\u7684 BPM \u504F\u79FB\u91CF\uFF0C\u6309\u65F6\u503C\u7B49\u5206\u533A\u95F4\uFF0C\u5206\u6BB5\u7EBF\u6027\u53D8\u5316\uFF0C\u7EC8\u70B9\u540E\u4FDD\u6301\u3002
\u7701\u7565\u6570\u5B57\u65F6\u6309\u6587\u5B57\u63A8\u65AD\uFF08rit. \u51CF 20\uFF0Caccel. \u52A0 20\uFF09\uFF0C\u672A\u77E5\u6587\u5B57\u6216\u663E\u5F0F\u586B 0 \u53EA\u7ED8\u5236\u3002\u7A7A\u6587\u5B57\u53EA\u6539\u53D8\u64AD\u653E\u3002`,
    args: [
      { name: "from", type: "label", default: null, description: "\u8D77\u70B9\u6807\u7B7E" },
      { name: "to", type: "label", default: null, description: "\u7EC8\u70B9\u6807\u7B7E" },
      { name: "text", type: "string", default: "", description: "\u865A\u7EBF\u524D\u7684\u6587\u5B57\uFF0C\u7EED\u884C\u81EA\u52A8\u52A0\u62EC\u53F7" }
    ],
    extraArgs: "number"
  };
  from;
  to;
  text;
  deltas;
  size;
  font;
  constructor(span, args, ctx, parent = null) {
    super(span, parent);
    [this.from, this.to, this.text] = this.getArgValue(args, ctx);
    const deltas = [];
    for (const [key, value] of args) {
      if (typeof key === "number" && key >= 3)
        deltas.push(value);
    }
    this.deltas = deltas;
    this.size = ctx.variables.fontsize;
    this.font = ctx.variables.font;
  }
  loweringEnter(ctx, track) {
    const endPoints = resolveVisualEndpoints(ctx, this);
    if (!endPoints)
      return [];
    const [from, to] = endPoints;
    if (from.track !== to.track)
      throw new ErrorDiagnostic("E_TEMPO_CURVE_CROSS_TRACK", "@tempoCurve \u7684\u4E24\u4E2A\u7AEF\u70B9\u5FC5\u987B\u4F4D\u4E8E\u540C\u4E00\u97F3\u8F68", this.sourceSpan);
    const playbackSetup = (_, time) => {
      const deltas = this.deltas.length ? this.deltas : [defaultDelta(this.text)];
      if (deltas.some((delta) => delta !== 0)) {
        const [start, end] = endPoints;
        time.edit(start.t, (state) => this.write(state, end, deltas, time.diagnostics), this.sourceSpan);
      }
    };
    ctx.addAttachment(this.text ? new TempoCurve(this, track, endPoints, playbackSetup) : { sourceSpan: this.sourceSpan, playbackSetup });
    ctx.deferFinalize(() => {
      const order = from.t.compare(to.t);
      if (!order)
        throw new ErrorDiagnostic("E_TEMPO_CURVE_ZERO_SPAN", "@tempoCurve \u7684\u7AEF\u70B9\u5FC5\u987B\u4F4D\u4E8E\u4E0D\u540C\u65F6\u95F4", this.sourceSpan);
      if (order > 0)
        endPoints.reverse();
    });
    return [];
  }
  write(state, end, deltas, diagnostics) {
    const at = state.time;
    const points = state.timeline.bpm;
    const next = nextIndex(points, at);
    if (typeof points[next - 1]?.value === "function" || points[next]?.continuation) {
      diagnostics.push(new WarningDiagnostic("W_TEMPO_CURVE_OVERLAP", "\u901F\u5EA6\u66F2\u7EBF\u91CD\u53E0\uFF0C\u5FFD\u7565\u540E\u4E00\u6761\u7684\u64AD\u653E\u6548\u679C", this.sourceSpan));
      return;
    }
    const base = state.bpm;
    const targets = deltas.map((delta) => base + delta);
    if (targets.some((bpm2) => !Number.isFinite(bpm2) || bpm2 <= 0)) {
      diagnostics.push(new WarningDiagnostic("W_TEMPO_CURVE_INVALID", "\u63A7\u5236\u70B9\u901F\u5EA6\u5FC5\u987B\u4E3A\u6B63\u6570\uFF0C\u5FFD\u7565\u6B64\u66F2\u7EBF\u7684\u64AD\u653E\u6548\u679C", this.sourceSpan));
      return;
    }
    const step = end.t.clone().sub(at).div(targets.length);
    let bpm = base;
    for (const target of targets) {
      state.stateAt(at).bpm = linear(bpm, target, step.toNumber());
      at.add(step);
      bpm = target;
    }
    state.stateAt(at).bpm = bpm;
  }
  toString(source) {
    const name = (node) => node.label ?? node.toString(source);
    return `@tempoCurve(${[name(this.from), name(this.to), quoteSourceString(this.text), ...this.deltas].join(", ")})`;
  }
};
function defaultDelta(text) {
  const plain = parseRichText(text).flat().map((run) => run.text).join("");
  return tempoCurveDelta(plain);
}
function linear(start, end, length) {
  if (start === end)
    return start;
  const slope = (end - start) / length;
  return (qn) => ({
    bpm: start + slope * qn,
    seconds: 60 * Math.log1p(slope * qn / start) / slope
  });
}
var TempoCurve = class {
  ast;
  sourceTrack;
  endPoints;
  playbackSetup;
  kind = "tempoCurve";
  layer = "foreground";
  constructor(ast, sourceTrack, endPoints, playbackSetup) {
    this.ast = ast;
    this.sourceTrack = sourceTrack;
    this.endPoints = endPoints;
    this.playbackSetup = playbackSetup;
  }
  get sourceSpan() {
    return this.ast.sourceSpan;
  }
  get size() {
    return this.ast.size * this.sourceTrack.scale;
  }
  label(context, first) {
    const { font, text } = this.ast;
    const labels = context.scratch(this, () => []);
    return labels[first ? 0 : 1] ??= prepareRichLine(first ? text : `(${text})`, {
      fontSize: this.size * 0.8,
      fontFamily: font,
      fontWeight: "bold",
      fill: "#000"
    }, context.textMeasurer);
  }
  prepareHorizontal(lines, context) {
    const [head, tail] = this.endPoints;
    const line = lines[context.lineOf(head)];
    if (!line || line.columnOf(head) < 0)
      return;
    const from = context.hostOf(head);
    const to = line.columnOf(tail) >= 0 ? context.hostOf(tail) : line.trackRuns.get(head.track)?.at(-1);
    if (!to)
      return;
    reserveSpan(line, head, to.node, {
      left: from.box.anchor - (from.ports["body.left"]?.x ?? 0),
      right: (to.ports["body.right"]?.x ?? to.box.w) - to.box.anchor,
      width: this.label(context, true).w
    });
  }
  createGeometry(context) {
    const { line } = context;
    const [head, tail] = this.endPoints;
    const { track } = head;
    const { size } = this;
    const first = line === context.lineOf(head);
    const last = line === context.lineOf(tail);
    const span = context.lineSpan(line, track);
    const from = context.hostOf(head);
    const to = context.hostOf(tail);
    const left = first ? from.box.x + (from.ports["body.left"]?.x ?? 0) : span.left;
    const right = last ? to.box.x + (to.ports["body.right"]?.x ?? to.box.w) : span.right;
    const label = this.label(context, first);
    const width = Math.max(label.w, right - left);
    const top = context.getRangeExtents({ left, right: left + width }, track)?.top ?? context.getVisualAxis(track);
    const y = top - size * 0.2 - label.h;
    const baseline = y + label.baseline;
    return {
      regions: [{ x: left, y, w: width, h: label.h }],
      paint(painter) {
        paintRichLine(painter, label, left, baseline);
        const style = { stroke: "#000", strokeWidth: Math.max(0.75, size * 0.045) };
        const dash = size * 0.3;
        for (let x = left + label.w + size * 0.16; x + dash <= right; x += size * 0.72) {
          painter.drawLine(x, baseline, x + dash, baseline, style);
        }
      }
    };
  }
};

// node_modules/jpfun/dist/functions/text/index.js
var TextNode = class _TextNode extends ASTFunctionNode {
  static def = {
    name: ["text"],
    description: "\u6587\u672C\u6807\u8BB0",
    details: `~~~jpfun
@text(\u8FDB\u5165\u4E3B\u9898, size=0.8em, align=center)
~~~
**\u7B80\u5199**\uFF1A\u76F4\u63A5\u5199\u53CC\u5F15\u53F7\u6587\u672C\uFF0C\u5982 \`"\u8FDB\u5165\u4E3B\u9898"\`\uFF1B\u53EF\u8DE8\u884C\uFF0C\u53CC\u5F15\u53F7\u987B\u914D\u5BF9\u3002

\u652F\u6301 \`*\u659C\u4F53*\`\u3001\`**\u7C97\u4F53**\`\u3001\`_\u4E0B\u5212\u7EBF_\`\u3001\`^\u4E0A\u6807^\`\uFF08\u518D\u6B21\u51FA\u73B0\u5373\u5173\u95ED\uFF0C\u4E0D\u5173\u95ED\u5219\u4E00\u76F4\u751F\u6548\uFF1B\u5199 \`\\*\`\u3001\`\\_\`\u3001\`\\^\` \u663E\u793A\u539F\u5B57\u7B26\uFF09\u3002\u652F\u6301 \`\\uE050\` \u5F62\u5F0F\u7684 Unicode \u8F6C\u4E49\uFF1B\u53CD\u659C\u6760\u5199 \`\\\\\`\u3002`,
    args: [
      {
        type: "string",
        description: "\u6587\u672C\u5185\u5BB9\uFF0C\u53EF\u76F4\u63A5\u6362\u884C\uFF1B\u542B\u9017\u53F7\u7B49\u6B67\u4E49\u5B57\u7B26\u65F6\u9700\u52A0\u5F15\u53F7",
        default: null
      },
      {
        name: "size",
        description: "\u6587\u672C\u5B57\u53F7",
        type: "length",
        default: { px: 0, em: 0.8 }
        // 常用于标记，默认小一些
      },
      {
        name: "lineheight",
        description: "\u76F8\u5BF9\u81EA\u8EAB\u5B57\u53F7\u7684\u884C\u9AD8\u500D\u6570",
        type: "number",
        default: 1.25
        // 相对自身字号的倍数
      },
      {
        name: "align",
        description: "\u6587\u672C\u5BF9\u9F50\u65B9\u5F0F\uFF1A`left`\u3001`center` \u6216 `right`",
        type: "string",
        default: "left"
      },
      {
        name: "font",
        description: "\u6587\u672C\u5B57\u4F53\uFF0C\u7A7A\u503C\u6CBF\u7528\u5F53\u524D\u5B57\u4F53\u8BBE\u7F6E",
        type: "string",
        default: ""
      }
    ]
  };
  static deSugarAtom(source, start, end) {
    if (source[start] !== '"')
      return null;
    const close = findClosingQuote(source, start, end);
    if (close < 0)
      return null;
    const node = {
      kind: "sugar",
      span: { start, end: close + 1 },
      syntaxKind: "string",
      relation: _TextNode.deSugarRelation
    };
    return { next: close + 1, node };
  }
  static deSugarRelation(ctx, nodes, at) {
    const node = nodes[at];
    ctx.pushNode(new _TextNode(node.span, /* @__PURE__ */ new Map([[0, ctx.parseText(node.span)]]), ctx, null));
    return at + 1;
  }
  text;
  size;
  lineHeight;
  align;
  font;
  constructor(sourceSpan, args, ctx, parent = null) {
    super(sourceSpan, parent);
    const [text, size, lineHeight, align, font] = this.getArgValue(args, ctx);
    this.font = font || ctx.variables.font;
    if (align !== "left" && align !== "center" && align !== "right") {
      throw new ErrorDiagnostic("E_TEXT_INVALID_ALIGN", "@text \u7684 align \u53C2\u6570\u5FC5\u987B\u662F 'left'\u3001'center' \u6216 'right'", sourceSpan);
    }
    this.text = text.replace(/\r?\n/g, "\n");
    this.size = this.positiveLength(ctx, size);
    this.lineHeight = lineHeight;
    this.align = align;
  }
  loweringEnter() {
    return [new TextTemporalNode(this)];
  }
  toString() {
    return `@text(${quoteSourceString(this.text)}, size=${this.size}px, lineheight=${this.lineHeight}, align=${this.align}, font=${quoteSourceString(this.font)})`;
  }
};
var TextTemporalNode = class extends TemporalNodeBase {
  ast;
  mergeKey = MERGE_KEY_TEXT;
  constructor(ast) {
    super();
    this.ast = ast;
  }
  prepareLayout(host, context) {
    const { text, align, font, lineHeight } = this.ast;
    const size = sizeOf(this);
    const { box } = host;
    const style = { fontSize: size, fontFamily: font, fill: "#000", textAlign: align };
    const lines = host.data = parseRichText(text).map((runs) => prepareRichLine(runs, style, context.textMeasurer));
    const first = lines[0];
    const width = Math.max(...lines.map((l) => l.w));
    box.w = width;
    box.h = (lines.length - 1) * lineHeight * size + first.h;
    box.visualAxis = box.h / 2;
    if (align === "center")
      box.anchor = width / 2;
    else {
      const edgeIdx = align === "right" ? -1 : 0;
      const edgeRun = first.runs.at(edgeIdx);
      const half = edgeRun ? context.textMeasurer.measureText([...edgeRun.text].at(edgeIdx), edgeRun.style).w / 2 : 0;
      box.anchor = align === "right" ? width - half : half;
    }
  }
  paint({ box, data: lines }, painter) {
    const { align, lineHeight } = this.ast;
    const step = lineHeight * lines[0].style.fontSize;
    const x = box.x + (align === "center" ? box.w / 2 : align === "right" ? box.w : 0);
    let y = box.y + lines[0].baseline;
    for (const line of lines) {
      paintRichLine(painter, line, x, y);
      y += step;
    }
  }
};

// node_modules/jpfun/dist/functions/tremolo/index.js
var MAX_SUBNOTES2 = 256;
function visualCenterY(notes, { hostOf }) {
  const axes = notes.map((note) => hostOf(note).box).map((box) => box.y + box.visualAxis);
  return (Math.min(...axes) + Math.max(...axes)) / 2;
}
function tremoloTarget(node) {
  const { members, full, owns } = noteTarget(node);
  if (full?.noteRole === "sustain")
    return;
  const attacks = members.filter(({ noteRole, ast }) => {
    if (!noteRole)
      throw new ErrorDiagnostic("E_TREMOLO_CONTENT", "@tremolo \u7684\u5360\u65F6\u6210\u5458\u987B\u58F0\u660E noteRole \u6216\u63D0\u4F9B mainMembers()", ast.sourceSpan);
    return noteRole === "attack";
  });
  const emit = node.emitPlayback;
  function play(emitter) {
    const spanStart = emitter.spans.length, noteStart = emitter.notes.length;
    emit?.call(node, emitter);
    const notes = emitter.notes.slice(noteStart).filter(owns);
    const spans = emitter.spans.length - spanStart === emitter.notes.length - noteStart ? notes : emitter.spans.slice(spanStart).filter(owns);
    return { spans, notes };
  }
  return { node, play, attacks };
}
function slotCount(duration, rate, stride = 1) {
  const rounds = Math.round(duration.toNumber() * rate / stride);
  return Math.min(MAX_SUBNOTES2 / stride, Math.max(2, rounds)) * stride;
}
function strokes(note, duration, slots, stride = 1) {
  const step = duration.div(slots);
  const result = [];
  for (let i = 0; i < slots; i += stride) {
    const start = step.clone().mul(i).add(note.start);
    result.push({ ...note, start, end: i + 1 === slots ? note.end.clone() : start.clone().add(step) });
  }
  return result;
}
function alternate(emitter, first, second, rate) {
  const start = first.spans.reduce((min, span) => span.start.compare(min) < 0 ? span.start : min, first.spans[0].start);
  const end = emitter.end;
  const duration = end.clone().sub(start);
  const count = slotCount(duration, rate, 2);
  const secondStart = start.clone().add(duration.div(count));
  for (const [i, group] of [first, second].entries()) {
    const transform = (_, notes) => notes.flatMap((note) => {
      if (note.start.compare(end) >= 0)
        return note;
      const until = note.end.compare(end) > 0 ? end : note.end;
      return strokes(note, until.clone().sub(note.start), count - i, 2);
    });
    for (const span of group.spans) {
      span.start.copyFrom(i === 0 ? start : secondStart);
      span.end.copyFrom(end);
    }
    for (const note of group.notes)
      emitter.transform(note, transform);
  }
}
var TremoloNode = class _TremoloNode extends ASTFunctionNode {
  static def = {
    name: ["tremolo"],
    description: "\u9707\u97F3\uFF08\u540C\u97F3\u9707\u97F3\u4E0E\u53CC\u97F3\u4EA4\u66FF\u9707\u97F3\uFF09",
    details: `~~~jpfun
@tremolo(5, n=3)
@tremolo({#5,^7, 2^4}, n=3)
~~~
- **\u5355\u97F3\u9707\u97F3**\uFF1A\u5185\u5BB9\u4E3A\u5355\u4E2A\u97F3\u7B26\u6216\u548C\u5F26\uFF08\u540E\u53EF\u63A5\u589E\u65F6\u7EBF \`-\`\uFF09\uFF0C\u659C\u6760\u8BB0\u5728\u6700\u672B\u5143\u7D20\u53F3\u4E0B\u89D2\uFF0C\u64AD\u653E\u65F6\u6309 \`1 / 2^n\` \u56DB\u5206\u97F3\u7B26\u65F6\u503C\u540C\u97F3\u91CD\u590D\u3002
- **\u53CC\u97F3\u9707\u97F3**\uFF1A\u5185\u5BB9\u4E3A\u4E24\u4E2A\u540C\u8F68\u3001\u7B49\u65F6\u503C\u7684\u76F8\u90BB\u97F3\u7B26\u6216\u548C\u5F26\uFF0C\u659C\u6760\u8BB0\u5728\u4E24\u97F3\u4E4B\u95F4\uFF0C\u64AD\u653E\u65F6\u5728\u4E24\u97F3\u603B\u65F6\u503C\u5185\u6309 \`1 / 2^n\` \u56DB\u5206\u97F3\u7B26\u65F6\u503C\u4EA4\u66FF\u53D1\u58F0\u3002`,
    args: [
      { type: "content", default: null, description: "\u5355\u4E2A\u97F3\u7B26\uFF08\u53EF\u5E26\u589E\u65F6\u7EBF\uFF09\u6216\u4E24\u4E2A\u7B49\u65F6\u503C\u7684\u97F3\u7B26/\u548C\u5F26" },
      { name: "n", type: "number", default: 3, description: "\u659C\u6760\u6570\u91CF\uFF0C\u53D6 1..3 \u7684\u6574\u6570" }
    ]
  };
  content;
  n;
  get children() {
    return [this.content];
  }
  constructor(span, args, ctx, parent = null) {
    super(span, parent);
    const [content, n] = this.getArgValue(args, ctx);
    if (!Number.isSafeInteger(n) || n < 1 || n > 3) {
      throw new ErrorDiagnostic("E_TREMOLO_INVALID_N", "@tremolo \u7684\u659C\u6760\u6570 n \u5FC5\u987B\u662F 1 \u5230 3 \u7684\u6574\u6570", span);
    }
    this.content = content;
    this.n = n;
    content.parent = this;
  }
  loweringEnter(ctx) {
    for (let ancestor = this.parent; ancestor; ancestor = ancestor.parent) {
      if (ancestor instanceof _TremoloNode) {
        throw new ErrorDiagnostic("E_TREMOLO_CONTENT", "@tremolo \u4E0D\u80FD\u5D4C\u5957 @tremolo", this.sourceSpan);
      }
    }
    ctx.beginLoweringGroup(this, new TremoloAttachment(this));
    return [];
  }
  loweringExit(ctx) {
    const attachment = ctx.endLoweringGroup(this);
    const { nodes } = attachment;
    if (!nodes.length || nodes.some((node) => node.T.compare(0) <= 0)) {
      throw new ErrorDiagnostic("E_TREMOLO_CONTENT", "@tremolo \u7684\u5185\u5BB9\u5FC5\u987B\u662F\u5355\u4E2A\u97F3\u7B26\uFF08\u53EF\u5E26\u589E\u65F6\u7EBF\uFF09\u6216\u4E24\u4E2A\u7B49\u65F6\u503C\u7684\u97F3\u7B26/\u548C\u5F26", this.sourceSpan);
    }
    if (nodes.some((node) => node.track !== nodes[0].track)) {
      throw new ErrorDiagnostic("E_TREMOLO_CROSS_TRACK", "@tremolo \u7684\u5185\u5BB9\u5FC5\u987B\u4F4D\u4E8E\u540C\u4E00\u97F3\u8F68", this.sourceSpan);
    }
    ctx.addAttachment(attachment);
    ctx.deferFinalize(() => attachment.finalize(), -1);
    return [];
  }
  toString(source) {
    return `@tremolo(${this.content.toString(source)}, n=${this.n})`;
  }
};
var TremoloAttachment = class {
  owner;
  kind = "tremolo";
  layer = "foreground";
  nodes = [];
  endPoints = [];
  attacks = [];
  get sourceSpan() {
    return this.owner.sourceSpan;
  }
  constructor(owner) {
    this.owner = owner;
  }
  onTemporal(node) {
    if (node.visual)
      this.nodes.push(node);
  }
  finalize() {
    const { nodes, owner } = this;
    const [first, ...tail] = nodes.map(tremoloTarget);
    const second = tail.find(Boolean);
    if (second && nodes.length !== 2) {
      throw new ErrorDiagnostic("E_TREMOLO_CONTENT", "@tremolo \u7684\u5355\u97F3\u76EE\u6807\u540E\u53EA\u80FD\u63A5\u72EC\u5360\u5B8C\u6574\u65F6\u503C\u7684\u589E\u65F6\u7EBF", owner.sourceSpan);
    }
    if (!first?.attacks.length || second && !second.attacks.length) {
      throw new ErrorDiagnostic("E_TREMOLO_CONTENT", "@tremolo \u7684\u76EE\u6807\u5FC5\u987B\u5305\u542B\u53D1\u58F0\u97F3\u7B26", owner.sourceSpan);
    }
    const rate = 1 << owner.n;
    if (!second) {
      this.endPoints = [nodes.at(-1)];
      const transform = (_, notes) => notes.flatMap((note) => {
        const duration = note.end.clone().sub(note.start);
        return strokes(note, duration, slotCount(duration, rate));
      });
      first.node.emitPlayback = (emitter) => {
        for (const note of first.play(emitter).notes)
          emitter.transform(note, transform);
      };
      return;
    }
    if (!first.node.T.equals(second.node.T))
      throw new ErrorDiagnostic("E_TREMOLO_DURATION_MISMATCH", "@tremolo \u53CC\u97F3\u9707\u97F3\u7684\u4E24\u4E2A\u76EE\u6807\u65F6\u503C\u5FC5\u987B\u76F8\u7B49", owner.sourceSpan);
    this.endPoints = nodes;
    this.attacks = [first.attacks, second.attacks];
    const pending = /* @__PURE__ */ new WeakMap();
    first.node.emitPlayback = (emitter) => {
      pending.set(emitter.spans, first.play(emitter));
    };
    second.node.emitPlayback = (emitter) => {
      const { spans, start } = emitter;
      const firstGroup = pending.get(spans);
      pending.delete(spans);
      const adjacent = firstGroup?.spans.length && firstGroup.spans.every((span) => span.end.equals(start));
      const secondGroup = second.play(emitter);
      if (adjacent && secondGroup.spans.length)
        alternate(emitter, firstGroup, secondGroup, rate);
    };
  }
  /** 单音震音在宿主右侧留出斜线的位置；斜线越出宿主上下的部分报为墨迹，只让包住宿主的框容下它 */
  reserve(host) {
    if (this.endPoints.length !== 1)
      return;
    reserveHost(host, { right: host.box.w - host.box.anchor + sizeOf(host.node) * 0.6 });
    return this.single(host, { x: 0, y: 0 }).region;
  }
  /**
   * 震音不跨谱面行，双音震音的两个端点在同一行相邻。斜线占据两音之间：两音的锚点至少隔开两个音与斜线，自然距离再加上两音的弹性余量；
   * 这是两音之间的距离，落在中间的其他声部不必让开它
   */
  prepareHorizontal(lines, { lineOf, hostOf }) {
    const [from, to] = this.endPoints;
    const line = lines[lineOf(from)];
    if (!line || line.columnOf(from) < 0)
      return;
    if (this.nodes.some((member) => lineOf(member) !== line.index))
      throw new ErrorDiagnostic("E_TREMOLO_CROSS_LINE", "@tremolo \u4E0D\u652F\u6301\u8DE8\u8C31\u9762\u884C", this.sourceSpan);
    if (!to || line.columnOf(to) < 0)
      return;
    const start = line.columnOf(from);
    if (line.columnOf(to) <= start || line.trackIndexOf(to) !== line.trackIndexOf(from) + 1) {
      throw new ErrorDiagnostic("E_TREMOLO_ADJACENT", "@tremolo \u53CC\u97F3\u9707\u97F3\u7684\u4E24\u4E2A\u7AEF\u70B9\u5FC5\u987B\u5728\u540C\u4E00\u8C31\u9762\u884C\u76F8\u90BB", this.owner.sourceSpan);
    }
    const { box } = hostOf(from);
    const need = box.w - box.anchor + Math.max(sizeOf(from), sizeOf(to)) * 0.84 + hostOf(to).box.anchor;
    line.registerHorizontalLayoutHook([from, to], (context) => {
      const { start: start2, end, edge } = context;
      widenSpan(context, start2, end, need, need + edge(start2, "R", from, "breath") + edge(end, "L", to, "breath"));
    });
  }
  /** 端点，双音震音还有决定斜线高度的各个发声音符 */
  reads() {
    const [from, to] = this.endPoints;
    return to ? [from, to, ...this.attacks[0], ...this.attacks[1]] : this.endPoints;
  }
  createGeometry(context) {
    const [host, to] = this.endPoints.map(context.hostOf);
    const { commands, strokeWidth, region } = to ? this.double(host, to, context) : this.single(host, host.box);
    return {
      regions: [region],
      paint(painter) {
        painter.drawPath(commands, { fill: "none", stroke: "#000", strokeWidth });
      }
    };
  }
  /** 单音震音的斜线，origin 是宿主墨迹盒的左上角：预留时取原点，得到相对墨迹盒的墨迹 */
  single(host, origin) {
    const size = sizeOf(host.node);
    const left = origin.x + host.box.w + size * 0.1;
    return this.strokes(size, left, left + size * 0.34, origin.y + host.box.visualAxis + size * 0.14, size * 0.18, size * 0.12);
  }
  double(host, to, context) {
    const size = Math.max(sizeOf(host.node), sizeOf(to.node));
    const gap = size * 0.12;
    const availLeft = host.box.x + host.box.w + gap;
    const availRight = to.box.x - gap;
    if (availRight <= availLeft) {
      throw new ErrorDiagnostic("E_TREMOLO_SPACE", "@tremolo \u7684\u7AEF\u70B9\u4E4B\u95F4\u6CA1\u6709\u53EF\u7528\u7684\u6C34\u5E73\u7ED8\u5236\u7A7A\u95F4", this.owner.sourceSpan);
    }
    const spanX = Math.min(availRight - availLeft, size * 1.2);
    const midX = (availLeft + availRight) / 2;
    const centerY = (visualCenterY(this.attacks[0], context) + visualCenterY(this.attacks[1], context)) / 2;
    const rise = Math.min(size * 0.26, Math.max(size * 0.16, spanX * 0.32));
    return this.strokes(size, midX - spanX / 2, midX + spanX / 2, centerY, rise, size * 0.13);
  }
  strokes(size, left, right, centerY, rise, stepY) {
    const { n } = this.owner;
    const strokeWidth = Math.max(1, size * 0.06);
    const commands = [];
    for (let i = 0; i < n; i++) {
      const midY = centerY + (i - (n - 1) / 2) * stepY;
      commands.push({ op: "M", x: left, y: midY + rise / 2 }, { op: "L", x: right, y: midY - rise / 2 });
    }
    const bounds = pathBounds(commands);
    const region = {
      x: bounds.x - strokeWidth / 2,
      y: bounds.y - strokeWidth / 2,
      w: bounds.w + strokeWidth,
      h: bounds.h + strokeWidth
    };
    return { commands, strokeWidth, region };
  }
};

// node_modules/jpfun/dist/functions/volta/index.js
var VoltaNode = class extends ASTFunctionNode {
  static def = {
    name: ["volta"],
    description: "\u53CD\u590D\u7684\u8DF3\u623F\u5B50",
    details: `~~~jpfun
|: 1 2 | 3@a 4@b :| 5@c 6@d | 7
@volta(a, b, 1) @volta(c, d, 2, open=d)
~~~
- **\u989D\u5916\u4F4D\u7F6E\u53C2\u6570**\uFF1A\u66F4\u591A\u904D\u6570\uFF1B\u4F8B\u5982 \`@volta(a, b, 1, 2)\` \u8BA9\u524D\u4E24\u904D\u5171\u7528\u4E00\u4E2A\u623F\u5B50\u3002\u904D\u6570\u987A\u5E8F\u4E0D\u9650\uFF0C\u8C31\u9762\u6309\u5347\u5E8F\u663E\u793A\u3002
- **\`open=\u6807\u7B7E\`**\uFF1A\u6307\u5B9A\u5F00\u653E\u623F\u5B50\u7684\u89C6\u89C9\u7EC8\u70B9\u6807\u7B7E\uFF0C\u53BB\u6389\u7EC8\u70B9\u7AD6\u94A9\u5E76\u628A\u62EC\u7EBF\u753B\u5230\u8BE5\u6807\u7B7E\u5904\uFF1B\u4E0D\u80FD\u4F4D\u4E8E\u533A\u95F4\u8D77\u70B9\u4E4B\u524D\uFF0C\u5141\u8BB8\u5728\u533A\u95F4\u5185\u622A\u77ED\u6216\u8D85\u51FA \`to\` \u5EF6\u957F\u7ED8\u5236\uFF0C\u5747\u4E0D\u5F71\u54CD\u64AD\u653E\u533A\u95F4\u3002

\u672C\u4F8B\u7B2C\u4E00\u904D\u6F14\u594F \`a\` \u5230 \`b\`\uFF0C\u7B2C\u4E8C\u904D\u6F14\u594F \`c\` \u5230 \`d\`\u3002
\u64AD\u653E\u533A\u95F4\u5305\u542B\u7EC8\u70B9\u4E8B\u4EF6\u7684\u5B8C\u6574\u65F6\u503C\uFF0C\u4F46\u4E0D\u5305\u542B\u5176\u7ED3\u675F\u65F6\u523B\u7684\u5C0F\u8282\u7EBF\u6216\u540E\u7EED\u4E8B\u4EF6\u3002`,
    extraArgs: "number",
    args: [
      {
        name: "from",
        description: "\u533A\u95F4\u8D77\u70B9\u7684\u6807\u7B7E\uFF0C\u533A\u95F4\u5141\u8BB8\u8DE8\u8C31\u9762\u884C",
        type: "label",
        default: null
      },
      {
        name: "to",
        description: "\u533A\u95F4\u7EC8\u70B9\u7684\u6807\u7B7E",
        type: "label",
        default: null
      },
      {
        // 不给默认值：房子上的数字本来就是谱面的一部分，漏写会让整段被静默跳过
        name: "pass",
        description: "\u8FDB\u5165\u6B64\u533A\u95F4\u7684\u6F14\u594F\u904D\u6570\uFF0C\u987B\u4E3A\u6B63\u6574\u6570",
        type: "number",
        default: null
      },
      {
        name: "open",
        namedOnly: true,
        description: "\u5F00\u653E\u623F\u5B50\u7684\u89C6\u89C9\u7EC8\u70B9\u6807\u7B7E\uFF1B\u7701\u7565\u65F6\u753B\u95ED\u5408\u623F\u5B50\u5E76\u5EF6\u4F38\u5230 `to`\uFF0C\u4F20\u5165\u65F6\u53BB\u6389\u7EC8\u70B9\u7AD6\u94A9\u5E76\u5EF6\u4F38\u5230\u8BE5\u6807\u7B7E\uFF08\u4E0D\u5F71\u54CD\u64AD\u653E\uFF09",
        type: "label"
      }
    ]
  };
  from;
  to;
  /** 进入本房子的遍数，升序去重 */
  passes;
  /** 调用时的字号，作为数字与括线的尺寸基准 */
  size;
  font;
  /** 开放房子的视觉终点标签；缺省表示闭合房子并画到 to */
  open;
  /** volta 不推进时间，只把 AST 端点解析成稳定的 temporal 引用 */
  loweringEnter(ctx, track) {
    const from = ctx.getTemporalNodes(this.from).at(0)?.rootHost;
    const to = ctx.getTemporalNodes(this.to).at(-1)?.rootHost;
    if (!from || !to) {
      ctx.diagnostics.push(Diagnostic.warning.UnresolvedEndpoint("volta", this.sourceSpan));
      return [];
    }
    const open = this.open ? ctx.getTemporalNodes(this.open).at(-1)?.rootHost : void 0;
    if (this.open && !open) {
      ctx.diagnostics.push(Diagnostic.warning.UnresolvedEndpoint("volta", this.sourceSpan));
    }
    ctx.addAttachment(new VoltaAttachment(this, track, from, to, open));
    return [];
  }
  constructor(span, args, ctx, parent = null) {
    super(span, parent);
    const [from, to, pass, open] = this.getArgValue(args, ctx);
    this.open = open;
    this.font = ctx.variables.numberfont;
    const passes = /* @__PURE__ */ new Set([pass]);
    for (let i = 3; args.has(i); i++)
      passes.add(args.get(i));
    this.from = from;
    this.to = to;
    this.passes = [...passes].sort((a, b) => a - b);
    this.size = ctx.variables.fontsize;
    if (this.passes.some((value) => !Number.isSafeInteger(value) || value <= 0)) {
      throw new ErrorDiagnostic("E_VOLTA_INVALID_PASS", "@volta \u7684\u904D\u6570\u5FC5\u987B\u662F\u6B63\u6574\u6570", span);
    }
  }
  toString(source) {
    const name = (node) => node.label ?? node.toString(source);
    const open = this.open ? `, open=${name(this.open)}` : "";
    return `@volta(${name(this.from)}, ${name(this.to)}, ${this.passes.join(", ")}${open})`;
  }
};
function barIn(column) {
  if (column?.[0]?.node.mergeKey !== MERGE_KEY_ANCHOR)
    return void 0;
  return column[0];
}
var VoltaAttachment = class {
  ast;
  sourceTrack;
  from;
  to;
  open;
  kind = "volta";
  layer = "foreground";
  constructor(ast, sourceTrack, from, to, open) {
    this.ast = ast;
    this.sourceTrack = sourceTrack;
    this.from = from;
    this.to = to;
    this.open = open;
  }
  get sourceSpan() {
    return this.ast.sourceSpan;
  }
  get endPoints() {
    return this.open ? [this.from, this.to, this.open] : [this.from, this.to];
  }
  /** 房子只决定跳不跳过本列；遍数怎么数、什么时候回跳都归小节线 */
  playbackFlow(columnOf2) {
    const from = columnOf2(this.from);
    const to = columnOf2(this.to);
    if (from === void 0 || to === void 0)
      return;
    const start = Math.min(from, to);
    const tail = (this.from.t.compare(this.to.t) || this.from.T.compare(this.to.T)) > 0 ? this.from : this.to;
    const end = columnOf2(tail, "end");
    if (end === void 0)
      return;
    return {
      range: [start, end],
      // 这里还是会和 bar 耦合。但只有bar有反复功能，不值得抽取为系统机制
      run: (cursor) => this.ast.passes.includes(repeatPass(cursor, start)) ? void 0 : { kind: "jump", column: end + 1 }
    };
  }
  /** 首末列的首个主体与紧邻的小节线，两端贴着它们；标签不可见或不在列中时不画 */
  anchorsOf(lines, { lineOf, scratch, textMeasurer }) {
    return scratch(this, () => {
      const locate = (node) => {
        if (!node.visual)
          return void 0;
        const line = lineOf(node), view = lines[line], column = view?.columnOf(node) ?? -1;
        return column < 0 ? void 0 : { line, view, column };
      };
      const start = locate(this.from), end = locate(this.to);
      const open = this.open ? locate(this.open) : void 0;
      if (!start || !end || this.open && !open)
        return void 0;
      const before = (a, b) => a.line < b.line || a.line === b.line && a.column < b.column;
      const [first, last] = before(end, start) ? [end, start] : [start, end];
      if (open && before(open, first))
        throw new ErrorDiagnostic("E_VOLTA_INVALID_OPEN", "@volta \u7684 open \u4E0D\u80FD\u4F4D\u4E8E\u533A\u95F4\u8D77\u70B9\u4E4B\u524D", this.ast.sourceSpan);
      const tail = open ?? last;
      return {
        firstLine: first.line,
        lastLine: tail.line,
        head: first.view.columns[first.column][0],
        tail: tail.view.columns[tail.column][0],
        leftBar: barIn(first.view.columns[first.column - 1]),
        rightBar: barIn(tail.view.columns[tail.column + 1]),
        label: this.label(textMeasurer)
      };
    });
  }
  /** 房子在整个系统之上，读它所跨的各个整行（中间行即使空白也要补满），两端随首末主体或小节线，跨行时断开的一端锚定在行结构上 */
  reads(lines, context) {
    const anchors = this.anchorsOf(lines, context);
    if (!anchors)
      return [];
    const { firstLine, lastLine, head, tail, leftBar, rightBar } = anchors;
    const reads = [head, tail, leftBar, rightBar].flatMap((host) => host ? [host.node] : []);
    for (let line = firstLine; line <= lastLine; line++) {
      reads.push(lines[line], ...firstLine < lastLine ? [{ line, track: (line === lastLine ? tail : head).node.track }] : []);
    }
    return reads;
  }
  /** 遍数标签从房子左端起，不压首端钩的内沿：startWidth 是房子左端（含半个线宽）到标签右缘 */
  label(textMeasurer) {
    const { font, passes } = this.ast;
    const size = this.ast.size * this.sourceTrack.scale;
    const style = { fontSize: size * 0.6, fontFamily: font, textAlign: "left", fill: "#000" };
    const text = passes.map((pass) => `${pass}.`).join("");
    const metrics = textMeasurer.measureText(text, style);
    const strokeWidth = Math.max(1, size * 0.055);
    const textX = Math.max(size * 0.15, strokeWidth / 2);
    return { size, style, text, metrics, strokeWidth, textX, startWidth: Math.max(strokeWidth, strokeWidth / 2 + textX + metrics.w) };
  }
  /**
   * 房子在同一行上容下自己的标签：不足时撑开两端（小节线或首末主体）之间的距离，同列时向右让出；两端的墨迹记在端点上，包住它的框因此容下
   *
   * 同一行上房子伸出两端锚点的距离与最小外宽（见 reserveSpan）。两端的位置见 createGeometry：左端在小节线右侧 5 处或首个主体的 body.left，
   * 右端在小节线上或末个主体的 body.right，线宽各有一半在外；跨列的闭合房子的标签不越过末端钩
   */
  prepareHorizontal(lines, context) {
    const anchors = this.anchorsOf(lines, context);
    if (!anchors || anchors.firstLine !== anchors.lastLine)
      return;
    const { leftBar, rightBar, head, tail, label } = anchors;
    const { strokeWidth, startWidth } = label;
    const local = !leftBar && !rightBar && head === tail;
    reserveSpan(lines[anchors.firstLine], (leftBar ?? head).node, (rightBar ?? tail).node, {
      left: (leftBar ? -5 : head.box.anchor - (head.ports["body.left"]?.x ?? 0)) + strokeWidth / 2,
      right: (rightBar ? 0 : (tail.ports["body.right"]?.x ?? tail.box.w) - tail.box.anchor) + strokeWidth / 2,
      width: startWidth + (local || this.open ? 0 : strokeWidth)
    });
  }
  createGeometry(context) {
    const { line } = context;
    const { firstLine, lastLine, head, tail, leftBar, rightBar, label } = this.anchorsOf(context.lines, context);
    const closed = !this.open;
    const { size, style, text, metrics, strokeWidth, textX, startWidth } = label;
    const halfStroke = strokeWidth / 2;
    const hook = metrics.h * 1.2;
    const textY = (hook - metrics.h) / 2 + metrics.baseline + 2;
    const startBottom = Math.max(hook + halfStroke, textY - metrics.baseline + metrics.h);
    const gap = size * 0.2;
    let topTrack = head.node.track, topAxis = Infinity;
    for (const track of context.lines[line].trackRuns.keys()) {
      const axis = context.getVisualAxis(track);
      if (axis < topAxis) {
        topAxis = axis;
        topTrack = track;
      }
    }
    if (topAxis === Infinity)
      topAxis = context.getVisualAxis(topTrack);
    const span = context.lineSpan(line, topTrack);
    const rawLeft = line !== firstLine ? span.left : leftBar ? leftBar.box.x + leftBar.box.anchor + 5 : head.box.x + (head.ports["body.left"]?.x ?? 0);
    const rawRight = line !== lastLine ? span.right : rightBar ? rightBar.box.x + rightBar.box.anchor : tail.box.x + (tail.ports["body.right"]?.x ?? tail.box.w);
    const left = Math.min(rawLeft, rawRight);
    const right = Math.max(rawLeft, rawRight);
    const part = (x, w, bottom) => ({ x, y: -halfStroke, w, h: bottom + halfStroke });
    const parts = [part(left - halfStroke, right - left + strokeWidth, halfStroke)];
    if (line === firstLine) {
      parts.push(part(left - halfStroke, startWidth, startBottom));
    }
    if (line === lastLine && closed) {
      parts.push(part(right - halfStroke, strokeWidth, hook + halfStroke));
    }
    let lineY = Infinity;
    for (const part2 of parts) {
      const extent = context.getRangeExtents({ left: part2.x, right: part2.x + part2.w });
      if (extent)
        lineY = Math.min(lineY, extent.top - gap - (part2.y + part2.h));
    }
    const startX = line === firstLine && leftBar ? leftBar.box.x : left;
    const staffTop = context.staffExtent(topTrack)?.top ?? topAxis - ((context.lines[line].trackRuns.get(topTrack) ?? []).reduce((max, host) => host.box.x + host.box.w < startX || host.box.x > right ? max : Math.max(max, host.node.mergeKey === MERGE_KEY_ANCHOR ? host.box.visualAxis : host.node.T.isZero() ? 0 : sizeOf(host.node) * 0.5), 0) || size * 0.5);
    lineY = Math.min(lineY, staffTop - gap - (line === firstLine ? startBottom : hook + halfStroke));
    for (const part2 of parts)
      part2.y += lineY;
    return {
      regions: [{
        ...parts[0],
        w: Math.max(...parts.map((part2) => part2.x + part2.w)) - parts[0].x,
        h: Math.max(...parts.map((part2) => part2.h))
      }],
      occupancy: parts,
      paint(painter) {
        const lineStyle = { stroke: "#000", strokeWidth };
        painter.drawLine(left, lineY, right, lineY, lineStyle);
        if (line === firstLine) {
          painter.drawLine(left, lineY, left, lineY + hook, lineStyle);
          painter.drawText(text, left + textX, lineY + textY, style);
        }
        if (line === lastLine && closed)
          painter.drawLine(right, lineY, right, lineY + hook, lineStyle);
      }
    };
  }
};

// node_modules/jpfun/dist/functions/tie/sugar.js
var pairSpan = (open, close) => open.end <= close.start ? { start: open.start, end: close.end } : open;
function createTieObserver(ctx) {
  const domains = /* @__PURE__ */ new Map();
  const issues = [];
  ctx.deferFinalize((result) => {
    for (const diag of issues) {
      if (diag instanceof ErrorDiagnostic)
        throw diag;
      result.diagnostics.push(diag);
    }
    for (const byScope of domains.values()) {
      for (const { stack } of byScope.values()) {
        for (const { open } of stack) {
          const msg = "\u8FDE\u97F3\u7EBF\u62EC\u53F7\u672A\u95ED\u5408\uFF1A\u7F3A\u5C11\u53F3\u62EC\u53F7 ')'";
          if (open.strict)
            throw new ErrorDiagnostic("E_TIE_UNCLOSED", msg, open.sourceSpan);
          result.diagnostics.push(new WarningDiagnostic("W_TIE_UNCLOSED", msg, open.sourceSpan));
        }
      }
    }
  });
  return {
    domains,
    issues,
    onTemporal(event) {
      if (!event.visual)
        return;
      const domain = domains.get(event.track)?.get(ctx.scope);
      if (!domain?.stack.length)
        return;
      const target = ASTFunctionNode.findLabelable(event.ast);
      const endpoint = target ? ctx.getTemporalNodes(target).at(-1) : void 0;
      if (endpoint?.visual && endpoint.track === event.track)
        domain.endpoints.push(endpoint);
    }
  };
}
var TieMarkNode = class extends ASTNodeBase {
  kind;
  height;
  level;
  strict;
  constructor(sourceSpan, kind, ctx, height, level) {
    super(sourceSpan, null);
    this.kind = kind;
    this.height = height;
    this.level = level;
    this.strict = Boolean(ctx.variables.strict);
  }
  loweringEnter(ctx, track) {
    const { domains, issues } = ctx.useTemporalObserver(createTieObserver);
    let byScope = domains.get(track);
    let domain = byScope?.get(ctx.scope);
    if (this.kind === "open") {
      if (!byScope)
        domains.set(track, byScope = /* @__PURE__ */ new Map());
      if (!domain)
        byScope.set(ctx.scope, domain = { endpoints: [], stack: [] });
      domain.stack.push({ open: this, firstIndex: domain.endpoints.length });
      return [];
    }
    if (!domain?.stack.length) {
      const msg = "\u591A\u4F59\u7684\u8FDE\u97F3\u7EBF\u53F3\u62EC\u53F7 ')'\uFF1A\u524D\u9762\u6CA1\u6709\u5339\u914D\u7684 '('";
      issues.push(this.strict ? new ErrorDiagnostic("E_TIE_UNMATCHED_CLOSE", msg, this.sourceSpan) : new WarningDiagnostic("W_TIE_UNMATCHED_CLOSE", msg, this.sourceSpan));
      return [];
    }
    const { endpoints, stack } = domain;
    const emit = ({ open }, first, last2) => {
      ctx.addAttachment(new TieLayoutAttachment([first, last2], open.height, open.level, pairSpan(open.sourceSpan, this.sourceSpan)));
    };
    const top = stack[stack.length - 1];
    const last = endpoints.at(-1);
    const topHas = top.firstIndex < endpoints.length;
    const topValid = topHas && endpoints[top.firstIndex] !== last;
    if (!topValid && topHas && stack.length >= 2) {
      const second = stack[stack.length - 2];
      if (second.firstIndex < endpoints.length && endpoints[second.firstIndex] !== last) {
        stack.splice(stack.length - 2, 1);
        emit(second, endpoints[second.firstIndex], last);
        return [];
      }
    }
    stack.pop();
    if (topValid)
      emit(top, endpoints[top.firstIndex], last);
    else {
      const strict = top.open.strict || this.strict;
      const span = pairSpan(top.open.sourceSpan, this.sourceSpan);
      if (topHas) {
        const msg = "\u8FDE\u97F3\u7EBF\u62EC\u53F7\u5185\u53EA\u6709\u4E00\u4E2A\u6709\u6548\u7AEF\u70B9\uFF0C\u65E0\u6CD5\u5F62\u6210\u8FDE\u97F3\u7EBF";
        issues.push(strict ? new ErrorDiagnostic("E_TIE_SINGLE_ENDPOINT", msg, span) : new WarningDiagnostic("W_TIE_SINGLE_ENDPOINT", msg, span));
      } else {
        const msg = "\u8FDE\u97F3\u7EBF\u62EC\u53F7\u5185\u6CA1\u6709\u53EF\u8FDE\u63A5\u7684\u97F3\u7B26";
        issues.push(strict ? new ErrorDiagnostic("E_TIE_EMPTY", msg, span) : new WarningDiagnostic("W_TIE_EMPTY", msg, span));
      }
    }
    if (!stack.length)
      endpoints.length = 0;
    return [];
  }
  toString() {
    return this.kind === "open" ? "(" : ")";
  }
};
function deSugarTieRelation(ctx, nodes, at) {
  const sugar = nodes[at];
  const kind = sugar.data;
  const [height, level] = kind === "open" ? resolveTieOptions(/* @__PURE__ */ new Map(), ctx, sugar.span) : [0, 0];
  ctx.pushNode(new TieMarkNode(sugar.span, kind, ctx, height, level));
  return at + 1;
}
function deSugarTieAtom(source, start) {
  const ch = source[start];
  if (ch !== "(" && ch !== ")")
    return null;
  return {
    next: start + 1,
    node: {
      kind: "sugar",
      data: ch === "(" ? "open" : "close",
      span: { start, end: start + 1 },
      syntaxKind: "operator",
      relation: deSugarTieRelation
    }
  };
}

// node_modules/jpfun/dist/functions/tie/index.js
var TIE_ENDPOINT = /* @__PURE__ */ Symbol("tie.endpoint");
var TIE_NOTES = /* @__PURE__ */ Symbol("tie.notes");
function endpointNotes(context, endpoint) {
  let index = context[TIE_NOTES];
  if (!index) {
    index = context[TIE_NOTES] = /* @__PURE__ */ new Map();
    for (const note of context.notes) {
      const leaf = note.origins.at(-1)?.node;
      for (const { node } of note.origins) {
        if (!(TIE_ENDPOINT in node) || leaf && leaf.track !== node.track)
          continue;
        const group = index.get(node);
        if (group)
          group.push(note);
        else
          index.set(node, [note]);
      }
    }
  }
  return index.get(endpoint) ?? [];
}
var THICKNESS_RATIO = 0.09;
var AUTO_MAX_HEIGHT_RATIO = 1;
var AUTO_HALF_SPAN_RATIO = 2.4;
var CROSS_LINE_HEIGHT_RATIO = 0.45;
var arcHandleRun = (span, size) => Math.min(span * 0.25, size * 0.4 + span * 0.05);
var autoTieHeight = (span, size) => span <= 0 ? 0 : size * AUTO_MAX_HEIGHT_RATIO * (2 / Math.PI) * Math.atan(span / (size * AUTO_HALF_SPAN_RATIO));
var TieNode = class extends ASTFunctionNode {
  static def = {
    name: ["tie"],
    description: "\u8FDE\u97F3\u7EBF",
    details: `~~~jpfun
(1 2 3)  % \u6216 (1 (2) 3) \u8FDE\u7EED\u8FDE\u97F3
1@a 2 3@b @tie(a, b, height=0.5em)
~~~
- **\u62EC\u53F7\u7B80\u5199**\uFF1A\`(\u2026)\` \u8FDE\u63A5\u9996\u5C3E\u7AEF\u70B9\uFF0C\u652F\u6301\u5D4C\u5957\u4E0E\u8FDE\u7EED\u8FDE\u97F3 \`(1 (2) 3)\`\uFF0C\u5E76\u53EF\u8DE8 \`{\`/\`}\` \u4E0E\u540C\u7F16\u5236 \`N:\` \u7CFB\u7EDF\u8FB9\u754C\uFF1B\`(\` \u5904\u5FEB\u7167 \`tie.height\` \u4E0E \`tie.level\` \u9ED8\u8BA4\u503C
  - \u62EC\u53F7\u4E0D\u7A7F\u8D8A \`@grace\`\uFF08\`<\`/\`>\`\uFF09\u3001\`@up\`/\`@down\`\uFF08\`^\`/\`_\`\uFF09\u9694\u79BB\u57DF\u53CA\u4E0D\u540C\u97F3\u8F68/\u58F0\u90E8\uFF1B\u8FD9\u7C7B\u8DE8\u6210\u5458\u6216\u8DE8\u58F0\u90E8\u8FDE\u7EBF\u8BF7\u4F7F\u7528 \`@\u6807\u7B7E\` + \`@tie(a, b)\`
- **\u989D\u5916\u4F4D\u7F6E\u53C2\u6570**\uFF1A\u7AEF\u70B9\u6807\u7B7E\uFF0C\u6309\u987A\u5E8F\u8FDE\u63A5\uFF1B\u4E0D\u8DB3\u4E24\u4E2A\u65F6\u5411\u524D\u67E5\u627E\u6700\u8FD1\u7684\u53EF\u6807\u8BB0\u5BF9\u8C61\uFF0C\u5305\u62EC\u589E\u65F6\u7EBF

\u8DE8\u884C\u65F6\u9996\u5C3E\u6BB5\u63A5\u5728\u7AEF\u70B9\u4E0A\uFF0C\u4E2D\u95F4\u884C\u7684\u6A2A\u7EBF\u4F9D\u6B21\u6392\u5728\u5DF2\u6709\u5185\u5BB9\u4E0A\u65B9\u3002\u540C\u8F68\u540C\u97F3\u4E14\u65F6\u95F4\u8FDE\u7EED\u7684\u97F3\u6BB5\u5EFA\u7ACB\u64AD\u653E\u8FDE\u63A5\uFF1A\u672A\u53E6\u52A0\u4FEE\u9970\u7684\u540E\u7EE7\u97F3\u6BB5\u5E76\u5165\u524D\u6BB5\u5171\u540C\u5C55\u5F00\uFF08\u5982 \`1 ^ $tr 1 @tie()\` \u5168\u7A0B\u98A4\u97F3\uFF09\uFF0C\u5E26\u72EC\u7ACB\u4FEE\u9970\u7684\u540E\u7EE7\u97F3\u6BB5\u4ECE\u81EA\u8EAB\u8D77\u70B9\u751F\u6548\uFF08\u5982 \`1 1 ^ $tr @tie()\` \u4ECE\u7B2C\u4E8C\u62CD\u5F00\u59CB\u98A4\u97F3\uFF09\u3002\u6D89\u53CA\u589E\u65F6\u7EBF\u7684\u8FDE\u63A5\u4EC5\u7ED8\u5236\uFF0C\u4E0D\u5408\u5E76\u64AD\u653E\u97F3\u7B26\u3002`,
    extraArgs: "label",
    args: [{
      name: "height",
      namedOnly: true,
      description: "\u5F27\u9876\u9AD8\u51FA\u8F83\u9AD8\u7AEF\u70B9\u7684\u8DDD\u79BB\uFF1B\u975E\u6B63\u6570\u6309\u8DE8\u5EA6\u81EA\u52A8\u7F29\u653E\uFF0C\u8DE8\u884C\u65F6\u5404\u6BB5\u7EDF\u4E00\u4E3A 0.45em",
      type: "length",
      default: { px: 0, em: 0 }
    }, {
      name: "level",
      namedOnly: true,
      description: "\u540C\u884C\u540C\u8F68\u8FDE\u7EED\u7AEF\u70B9\u9AD8\u5DEE\u4E0D\u8D85\u8FC7\u6B64\u503C\u65F6\u62C9\u5E73\u5230\u6700\u9AD8\u7AEF\u70B9\uFF1B0.23em \u6070\u4E3A\u4E00\u4E2A\u516B\u5EA6\u70B9\uFF0C\u975E\u6B63\u6570\u5173\u95ED",
      type: "length",
      default: { px: 0, em: 0 }
    }]
  };
  static deSugarAtom = deSugarTieAtom;
  endPoints;
  height;
  level;
  constructor(sourceSpan, args, ctx, parent = null) {
    super(sourceSpan, parent);
    [this.height, this.level] = resolveTieOptions(args, ctx, sourceSpan);
    this.endPoints = endpointLabels(args, ctx.labelableNodes);
    if (this.endPoints.length < 2) {
      throw new ErrorDiagnostic("E_NOT_ENOUGH_ARGS", "@{fn} \u8FDE\u97F3\u7EBF\u9700\u8981\u81F3\u5C11\u4E24\u4E2A\u7AEF\u70B9", sourceSpan, { fn: "tie" });
    }
  }
  /**
   * tie 不推进时间
   * lowering 只把 AST 端点解析成稳定的 temporal 对象引用
   */
  loweringEnter(ctx) {
    const endPoints = this.endPoints.map((ast) => ctx.getTemporalNodes(ast).at(-1)).filter((temporal) => !!temporal?.visual);
    if (endPoints.length < 2) {
      ctx.diagnostics.push(Diagnostic.warning.UnresolvedEndpoint("tie", this.sourceSpan));
    } else {
      ctx.addAttachment(new TieLayoutAttachment(endPoints, this.height, this.level, this.sourceSpan));
    }
    return [];
  }
  toString(source) {
    const labels = this.endPoints.map((endpoint) => endpoint.label);
    if (labels.some((label) => label === void 0))
      return source.slice(this.sourceSpan.start, this.sourceSpan.end);
    return `@tie(${labels.join(", ")}, height=${this.height}px, level=${this.level}px)`;
  }
};
function resolveTieOptions(args, ctx, span) {
  return argValues(TieNode.def, args, ctx, "tie", span).map((length) => Math.max(0, ctx.length2px(length)));
}
function reserveTieClearance(host, peak) {
  const { box, ports } = host;
  const size = sizeOf(host.node);
  const left = ports["body.left"]?.x ?? 0;
  const right = ports["body.right"]?.x ?? box.w;
  const halfWidth = Math.max(0, box.anchor - left, right - box.anchor);
  const refSpan = size * AUTO_HALF_SPAN_RATIO;
  const u = Math.min(0.5, halfWidth / refSpan);
  const a = arcHandleRun(refSpan, size) / refSpan;
  let lo = 0, hi = 0.5;
  for (let i = 0; i < 12; i++) {
    const t2 = (lo + hi) * 0.5;
    const x = t2 * (3 * a + t2 * (3 - 9 * a + t2 * (6 * a - 2)));
    if (x < u)
      lo = t2;
    else
      hi = t2;
  }
  const t = (lo + hi) * 0.5;
  const height = size * 0.1 + 4 * t * (1 - t) * peak;
  const content = getLayoutBounds(host, true);
  reserveHost(host, { top: box.y + box.visualAxis - content.y + height });
}
var TieLayoutAttachment = class {
  endPoints;
  height;
  level;
  sourceSpan;
  kind = "tie";
  layer = "foreground";
  /** 端点留空的弧高；跨轨弧线必然穿过两轨之间，加高留空只会撑开轨距，因此只有同轨连音线按显式弧高留空 */
  clearance;
  constructor(endPoints, height, level, sourceSpan) {
    this.endPoints = endPoints;
    this.height = height;
    this.level = level;
    this.sourceSpan = sourceSpan;
    for (const endpoint of endPoints)
      endpoint[TIE_ENDPOINT] = true;
    this.clearance = endPoints.every((endpoint) => endpoint.track === endPoints[0].track) ? height : 0;
  }
  reserve(host) {
    const size = sizeOf(host.node);
    reserveTieClearance(host, this.clearance || autoTieHeight(size * AUTO_HALF_SPAN_RATIO, size));
  }
  /** 端点所在的谱面行，以及各行上经过的弧（i 表示第 i - 1 与第 i 个端点之间）；行划分之后不再变。缺省读集与各段所在的轨一致 */
  spansOf({ lineOf, scratch }) {
    return scratch(this, () => {
      const lines = this.endPoints.map(lineOf);
      let size = sizeOf(this.endPoints[0]);
      const arcs = /* @__PURE__ */ new Map();
      for (let i = 1; i < lines.length; i++) {
        size = Math.max(size, sizeOf(this.endPoints[i]));
        for (let line = Math.min(lines[i - 1], lines[i]); line <= Math.max(lines[i - 1], lines[i]); line++) {
          const list = arcs.get(line);
          if (list)
            list.push(i);
          else
            arcs.set(line, [i]);
        }
      }
      return { lines, arcs, size, thickness: Math.max(1.2, size * THICKNESS_RATIO) };
    });
  }
  /**
   * 为同轨、同音且时间相接的逻辑音段建立连接，各次反复及各段装饰保持独立
   * 此时只匹配来源和逻辑音高，实际子音是否能合并由声音展开后的核心处理
   */
  applyPlayback(context) {
    for (let i = 1; i < this.endPoints.length; i++) {
      let a = this.endPoints[i - 1], b = this.endPoints[i];
      if ((a.t.compare(b.t) || a.order - b.order) > 0)
        [a, b] = [b, a];
      const targets = endpointNotes(context, b);
      for (const from of endpointNotes(context, a)) {
        for (const to of targets) {
          if (from === to || !sameTrackAndPitch(from, to))
            continue;
          if (from.end.equals(to.start) && context.connect(from, to))
            break;
        }
      }
    }
  }
  createGeometry(context) {
    const segments = this.createSegments(context);
    return {
      // 跨轨的弧在两轨的公共框架里测量，此时内部的轨距已定，弧带只撑开整体外沿
      regions: segments.map(({ commands, ...region }) => region),
      paint(painter) {
        for (const segment of segments) {
          painter.drawPath(segment.commands, { fill: "#000" });
        }
      }
    };
  }
  tiePort(host) {
    const port = host.ports["tie.top"];
    if (port)
      return { x: host.box.x + port.x, y: host.box.y + port.y };
    return { x: host.box.x + host.box.anchor, y: getLayoutBounds(host, true).y };
  }
  /**
   * 本行端点的连音线端口，按端点下标稀疏索引
   * 同行同轨的连续端点整段比较，高差不超过 level 时统一抬到最高端点，共用端点在两侧弧线上因此同高
   */
  levelPorts(context, lines) {
    const ports = [];
    for (let k = 0; k < lines.length; k++)
      if (lines[k] === context.line)
        ports[k] = this.tiePort(context.hostOf(this.endPoints[k]));
    if (this.level <= 0)
      return ports;
    for (let start = ports.findIndex(Boolean), end; start >= 0 && start < ports.length; start = end) {
      const { track } = this.endPoints[start];
      for (end = start + 1; ports[end] && this.endPoints[end].track === track; end++)
        ;
      const ys = ports.slice(start, end).map((port) => port.y);
      const top = Math.min(...ys);
      if (Math.max(...ys) - top <= this.level + 1e-6)
        for (let k = start; k < end; k++)
          ports[k] = { x: ports[k].x, y: top };
      while (end < ports.length && !ports[end])
        end++;
    }
    return ports;
  }
  /** 本行上的各段：同行弧线，或跨行的首段、中间行的水平段与末段 */
  createSegments(context) {
    const { line } = context;
    const { lines, arcs, size, thickness } = this.spansOf(context);
    const ports = this.levelPorts(context, lines);
    const segments = [];
    const height = this.height > 0 ? this.height : size * CROSS_LINE_HEIGHT_RATIO;
    let top = Infinity;
    for (const i of arcs.get(line) ?? []) {
      const [a, b] = lines[i - 1] > lines[i] ? [i, i - 1] : [i - 1, i];
      const startNode = this.endPoints[a];
      const endNode = this.endPoints[b];
      const first = lines[a], last = lines[b];
      let segment;
      if (first === last) {
        segment = this.arcSegment(ports[a], ports[b], size, thickness);
      } else if (line === first) {
        segment = this.openingSegment(ports[a], context.lineSpan(line, startNode.track).right, height, thickness);
      } else if (line === last) {
        segment = this.closingSegment(context.lineSpan(line, endNode.track).left, ports[b], height, thickness);
      } else {
        const track = startNode.track;
        const span = context.lineSpan(line, track);
        const above = context.getRangeExtents(span)?.top ?? context.getVisualAxis(track);
        const y = Math.min(top, above) - Math.max(height, 2 * thickness);
        segment = this.horizontalSegment(span.left, span.right, y, thickness);
      }
      segments.push(segment);
      if (segment.w > 0)
        top = Math.min(top, segment.y);
    }
    return segments;
  }
  /** 一条三次贝塞尔的外缘配上反向内缘，得到两端收尖、中部最厚的乐谱弧线；弧高从较高端点量起 */
  arcSegment(start, end, size, thickness) {
    if (start.x > end.x)
      [start, end] = [end, start];
    const span = end.x - start.x;
    const run = arcHandleRun(span, size);
    const leftX = start.x + run;
    const rightX = end.x - run;
    const height = this.height > 0 ? this.height : autoTieHeight(span, size);
    const drop = Math.abs(end.y - start.y);
    const lift = cubicLift(height, drop);
    const inner = cubicLift(height - thickness, drop);
    const commands = [
      { op: "M", x: start.x, y: start.y },
      { op: "C", cx1: leftX, cy1: start.y - lift, cx2: rightX, cy2: end.y - lift, x: end.x, y: end.y },
      { op: "C", cx1: rightX, cy1: end.y - inner, cx2: leftX, cy2: start.y - inner, x: start.x, y: start.y },
      { op: "Z" }
    ];
    return makeSegment(commands);
  }
  /** 跨行首段：从端点起弧，随后水平延伸到右边界 */
  openingSegment(start, right, height, thickness) {
    const plateauY = start.y - height;
    const run = height * 1.2;
    right = Math.max(right, start.x + run);
    const curveX = start.x + run;
    const controlX = start.x + run * 0.45;
    const bottom = plateauY + thickness;
    return makeSegment([
      { op: "M", x: start.x, y: start.y },
      { op: "Q", cx: controlX, cy: plateauY, x: curveX, y: plateauY },
      { op: "L", x: right, y: plateauY },
      { op: "L", x: right, y: bottom },
      { op: "L", x: curveX, y: bottom },
      { op: "Q", cx: controlX, cy: bottom, x: start.x, y: start.y },
      { op: "Z" }
    ]);
  }
  /** 跨行末段：从左边界水平进入，最后落弧到端点 */
  closingSegment(left, end, height, thickness) {
    const plateauY = end.y - height;
    const run = height * 1.2;
    left = Math.min(left, end.x - run);
    const curveX = end.x - run;
    const controlX = end.x - run * 0.45;
    const bottom = plateauY + thickness;
    return makeSegment([
      { op: "M", x: left, y: plateauY },
      { op: "L", x: curveX, y: plateauY },
      { op: "Q", cx: controlX, cy: plateauY, x: end.x, y: end.y },
      { op: "Q", cx: controlX, cy: bottom, x: curveX, y: bottom },
      { op: "L", x: left, y: bottom },
      { op: "Z" }
    ]);
  }
  horizontalSegment(left, right, y, thickness) {
    return makeSegment([
      { op: "M", x: left, y },
      { op: "L", x: right, y },
      { op: "L", x: right, y: y + thickness },
      { op: "L", x: left, y: y + thickness },
      { op: "Z" }
    ]);
  }
};
function cubicLift(height, drop) {
  if (height <= 0)
    return 0;
  if (drop <= 0)
    return height * (4 / 3);
  const slope = 1 + 2 * height / drop;
  let v = 3 / (8 * slope);
  for (let i = 0; i < 12; i++)
    v -= (2 * v ** 4 - slope * v + 3 / 8) / (8 * v ** 3 - slope);
  return drop * (0.25 - v * v) / v;
}
function makeSegment(commands) {
  return { commands, ...pathBounds(commands) };
}

// node_modules/jpfun/dist/functions/tuplet/index.js
var TupletNode = class extends ASTFunctionNode {
  static def = {
    name: ["tuplet"],
    description: "\u591A\u8FDE\u97F3",
    details: `~~~jpfun
@tuplet({1/ 2 3}, normal=4)
~~~
\u672C\u4F8B\u6700\u77ED\u5355\u4F4D\u4E3A\u516B\u5206\u97F3\u7B26\uFF0C\u539F\u5185\u5BB9\u5360 5 \u4E2A\u5355\u4F4D\uFF0C\u7F29\u653E\u540E\u5360 4 \u4E2A\u5355\u4F4D\uFF1A\u5F62\u6210\u4E94\u8FDE\u97F3\uFF0C\u603B\u65F6\u957F\u4E3A\u4E00\u4E2A\u4E8C\u5206\u97F3\u7B26`,
    args: [
      {
        type: "content",
        description: "\u8FDE\u97F3\u5185\u5BB9\uFF0C\u5404\u5143\u7D20\u6309\u540C\u4E00\u6BD4\u4F8B\u7F29\u653E\u65F6\u503C",
        default: null
      },
      {
        name: "normal",
        description: "\u76EE\u6807\u603B\u65F6\u957F\uFF0C\u4EE5\u5185\u5BB9\u4E2D\u7684\u6700\u77ED\u65F6\u503C\u4E3A\u5355\u4F4D",
        type: "number",
        default: null
      }
    ]
  };
  content;
  normal;
  font;
  get children() {
    return [this.content];
  }
  loweringEnter(ctx) {
    const group = {
      nodes: [],
      attachments: [],
      onTemporal(node) {
        group.nodes.push(node);
      },
      onAttachment(attachment) {
        group.attachments.push(attachment);
      }
    };
    ctx.beginLoweringGroup(this, group);
    return [];
  }
  loweringExit(ctx, _track, timeOffset) {
    const content = ctx.endLoweringGroup(this);
    const positive = content.nodes.filter((event) => event.T.compare(0) > 0);
    if (positive.length === 0) {
      throw new ErrorDiagnostic("E_TUPLET_EMPTY", "@tuplet \u7684\u5185\u5BB9\u5FC5\u987B\u4EA7\u751F\u81F3\u5C11\u4E00\u4E2A\u6B63\u65F6\u503C\u4E8B\u4EF6", this.sourceSpan);
    }
    const track = positive[0].track;
    if (positive.some((event) => event.track !== track)) {
      throw new ErrorDiagnostic("E_TUPLET_PARALLEL_CONTENT", "@tuplet \u7684\u5185\u5BB9\u4E0D\u80FD\u5305\u542B\u5E76\u884C\u97F3\u8F68", this.sourceSpan);
    }
    const shortest = positive[0].T.clone();
    const writtenTotal = new Fraction();
    for (const event of positive) {
      if (event.T.compare(shortest) < 0)
        shortest.copyFrom(event.T);
      writtenTotal.add(event.T);
    }
    const units = writtenTotal.clone().div(shortest);
    const actual = units.numerator;
    if (units.denominator !== 1 || actual < 2 || !Number.isSafeInteger(actual)) {
      throw new ErrorDiagnostic("E_TUPLET_NON_INTEGRAL_UNITS", "@tuplet \u7684\u603B\u65F6\u503C\uFF08{total} QN\uFF09\u5FC5\u987B\u662F\u6700\u77ED\u65F6\u503C\uFF08{shortest} QN\uFF09\u7684\u6574\u6570\u500D\u4E14\u81F3\u5C11\u5305\u542B 2 \u4E2A\u5355\u4F4D\uFF08\u5F53\u524D\u4E3A {units}\uFF09", this.sourceSpan, { total: writtenTotal, shortest, units });
    }
    if (this.normal === actual) {
      throw new ErrorDiagnostic("E_TUPLET_INVALID_RATIO", "@tuplet \u7684 normal \u4E0D\u80FD\u7B49\u4E8E\u63A8\u5BFC\u51FA\u7684 actual ({actual})", this.sourceSpan, { actual });
    }
    let start = content.nodes[0].t;
    for (let i = 1; i < content.nodes.length; i++) {
      if (content.nodes[i].t.compare(start) < 0)
        start = content.nodes[i].t;
    }
    start = start.clone();
    const offset = new Fraction();
    for (const event of content.nodes) {
      offset.copyFrom(event.t).sub(start).mul(this.normal, actual);
      event.t.copyFrom(start).add(offset);
      event.T.mul(this.normal, actual);
    }
    timeOffset.copyFrom(start).add(shortest.mul(this.normal));
    const visible = positive.filter((node) => node.visual);
    if (visible.length >= 2) {
      const attachment = new TupletLayoutAttachment(visible, actual, this.sourceSpan, this.font, content);
      ctx.addAttachment(attachment);
    }
    return [];
  }
  constructor(span, args, ctx, parent = null) {
    super(span, parent);
    const [content, normal] = this.getArgValue(args, ctx);
    this.font = ctx.variables.numberfont;
    if (!Number.isSafeInteger(normal) || normal <= 0) {
      throw new ErrorDiagnostic("E_TUPLET_INVALID_NORMAL", "@tuplet \u7684 normal \u5FC5\u987B\u662F\u6B63\u6574\u6570", span);
    }
    this.content = content;
    this.normal = normal;
    content.parent = this;
  }
  toString(source) {
    return `@tuplet(${this.content.toString(source)}, ${this.normal})`;
  }
};
var TupletLayoutAttachment = class {
  endPoints;
  actual;
  sourceSpan;
  font;
  content;
  kind = "tuplet";
  layer = "foreground";
  /** lowering 固化的连音语义；重复 layout 时保持不变 */
  constructor(endPoints, actual, sourceSpan, font, content) {
    this.endPoints = endPoints;
    this.actual = actual;
    this.sourceSpan = sourceSpan;
    this.font = font;
    this.content = content;
  }
  /** 由端点最大字号确定的绘制规格，横排和括线共用 */
  label({ scratch, textMeasurer }) {
    return scratch(this, () => {
      const size = this.endPoints.reduce((size2, endpoint) => Math.max(size2, sizeOf(endpoint)), 0);
      const strokeWidth = Math.max(1, size * 0.055);
      const text = String(this.actual);
      const style = Object.freeze({
        fontSize: size * 0.72,
        fontFamily: this.font,
        textAlign: "center",
        fill: "#000"
      });
      return { size, strokeWidth, text, style, metrics: textMeasurer.measureText(text, style) };
    });
  }
  /** 括线在作用域内的全部可见内容之上；控制事件只参与时值缩放 */
  reads() {
    return contentReads(this.content);
  }
  /**
   * 只有单段括线，没有跨谱面行的首段/末段几何；作用域内的关系越出这一行的部分不在括线之下。
   * 括线连同端钩的半个线宽与数字都落在首末端点的排版占用之内，包住它的框据此留边
   */
  prepareHorizontal(lines, context) {
    const { lineOf, hostOf } = context;
    const head = this.endPoints[0];
    const tail = this.endPoints[this.endPoints.length - 1];
    const line = lineOf(head);
    if (this.endPoints.some((endpoint) => lineOf(endpoint) !== line)) {
      throw new ErrorDiagnostic("E_TUPLET_CROSS_LINE", "@tuplet \u7684\u5185\u5BB9\u4E0D\u80FD\u8DE8\u8D8A\u8C31\u9762\u884C", this.sourceSpan);
    }
    const view = lines[line];
    if (!view || head === tail)
      return;
    const { metrics, strokeWidth } = this.label(context);
    const first = hostOf(head), last = hostOf(tail);
    const half = strokeWidth / 2;
    reserveSpan(view, head, tail, {
      left: first.box.anchor - (first.ports["body.left"]?.x ?? 0) + half,
      right: (last.ports["body.right"]?.x ?? last.box.w) - last.box.anchor + half,
      width: metrics.w + 2 * strokeWidth
    });
  }
  createGeometry(context) {
    const head = this.endPoints[0];
    if (context.lineOf(head) !== context.line)
      return { regions: [], paint() {
      } };
    const tail = this.endPoints[this.endPoints.length - 1];
    const first = context.hostOf(head);
    const last = context.hostOf(tail);
    const firstLeft = first.ports["body.left"]?.x ?? 0;
    const lastRight = last.ports["body.right"]?.x ?? last.box.w;
    let left = first.box.x + firstLeft;
    let right = last.box.x + lastRight;
    if (left > right)
      [left, right] = [right, left];
    const { size, strokeWidth, text, style, metrics } = this.label(context);
    const center = (left + right) / 2;
    const textGap = size * 0.12;
    const hookHeight = size * 0.18;
    const hostGap = size * 0.14;
    const extent = context.getRangeExtents([head, tail], first.node.track);
    const hostTop = Math.min(extent?.top ?? context.getVisualAxis(first.node.track), getContentBounds(context, this.content)?.y ?? Infinity);
    const lineY = hostTop - hostGap - Math.max(hookHeight, metrics.h / 2);
    const hookBottom = lineY + hookHeight;
    const textBaseline = lineY - metrics.h / 2 + metrics.baseline;
    const textLeft = center - metrics.w / 2 - textGap;
    const textRight = center + metrics.w / 2 + textGap;
    const lines = [];
    if (textLeft > left)
      lines.push([left, lineY, textLeft, lineY]);
    if (textRight < right)
      lines.push([textRight, lineY, right, lineY]);
    lines.push([left, lineY, left, hookBottom], [right, lineY, right, hookBottom]);
    const halfStroke = strokeWidth / 2;
    const top = Math.min(lineY - metrics.h / 2, lineY - halfStroke);
    const bottom = Math.max(lineY + metrics.h / 2, hookBottom + halfStroke);
    const regions = [{
      x: Math.min(left - halfStroke, center - metrics.w / 2),
      y: top,
      w: Math.max(right - left + strokeWidth, metrics.w),
      h: bottom - top
    }];
    return {
      regions,
      paint(painter) {
        const lineStyle = { stroke: "#000", strokeWidth };
        for (const [x1, y1, x2, y2] of lines) {
          painter.drawLine(x1, y1, x2, y2, lineStyle);
        }
        painter.drawText(text, center, textBaseline, style);
      }
    };
  }
};

// node_modules/jpfun/dist/functions/voice/lyrics.js
var WHITESPACE_RE = /\s/;
var LYRIC_SIZE_RATIO = 0.88;
var LYRIC_OPENING_PUNCTUATION2 = "\uFF08([\uFF3B\uFF5B\u3008\u300A\u300C\u300E\u3010\u3014\u3016\u3018\u301A\u2018\u201C\u2488\u2489\u248A\u248B\u248C";
var LYRIC_SILENT_PUNCTUATION2 = `${LYRIC_OPENING_PUNCTUATION2}\uFF0C\u3002\uFF01\uFF1F\uFF1B\uFF1A\u3001,.!?;:\uFF09)]\uFF3D\uFF5D\u3009\u300B\u300D\u300F\u3011\u3015\u3017\u3019\u301B\u2019\u201D"'\u2026\u2014\u2013`;
function lyricNameStyle(size, fontFamily) {
  return {
    fontFamily,
    fontSize: size * LYRIC_SIZE_RATIO,
    fill: "#000"
  };
}
function measureLyricToken(runs, style, measurer) {
  const richLine = prepareRichLine(runs, style, measurer);
  const plain = runs.length === 1 ? runs[0].text : runs.map((r) => r.text).join("");
  let start = 0;
  let end = plain.length;
  while (start < end && LYRIC_SILENT_PUNCTUATION2.includes(plain[start]))
    start++;
  while (end > start && LYRIC_SILENT_PUNCTUATION2.includes(plain[end - 1]))
    end--;
  if (plain.length && start === 0 && end === plain.length)
    return { richLine, prefixWidth: 0, bodyWidth: richLine.w };
  const rangeWidth = (from, to) => {
    let w = 0, pos = 0;
    for (const run of richLine.runs) {
      const runEnd = pos + run.text.length;
      const a = Math.max(from, pos), b = Math.min(to, runEnd);
      if (a < b) {
        w += a === pos && b === runEnd ? run.w : measurer.measureText(run.text.slice(a - pos, b - pos), run.style).w;
      }
      pos = runEnd;
    }
    return w;
  };
  return { richLine, prefixWidth: rangeWidth(0, start), bodyWidth: rangeWidth(start, end) };
}
function lyricLeftPortX(target) {
  return target.ports["body.left"]?.x ?? 0;
}
function parseLyric(value, offsets, tokenSpans) {
  let closeBraces = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === "\\")
      i++;
    else if (value[i] === "}")
      closeBraces++;
  }
  const result = [];
  let pending = [];
  let lastToken;
  let lastSpan;
  let tokStart = -1, tokEnd = 0, keepRuns = 0, keepLen = 0, span = 0;
  let hasBody = false, grouped = false;
  const mark = (from, to) => {
    if (tokStart < 0)
      tokStart = from;
    tokEnd = to;
  };
  const add2 = (text, mask, from, to) => {
    appendRun(pending, text, mask);
    mark(from, to);
    hasBody = true;
  };
  const flush = (force = false) => {
    if (!force && !hasBody)
      return;
    if (tokenSpans && offsets && tokStart >= 0) {
      tokenSpans[result.length] = lastSpan = { start: offsets[tokStart], end: offsets[tokEnd] };
    }
    result.push(lastToken = pending);
    pending = [];
    tokStart = -1;
    hasBody = false;
  };
  scanMarkdown(value, (ch, mask, escaped, from, to) => {
    if (!escaped && ch === "}")
      closeBraces--;
    if (grouped) {
      if (!escaped && ch === "}") {
        mark(from, to);
        if (span) {
          pending.length = keepRuns;
          if (keepRuns)
            pending[keepRuns - 1].text = pending[keepRuns - 1].text.slice(0, keepLen);
        }
        if (!keepRuns && span) {
          while (span--)
            result.push([]);
          tokStart = -1;
        } else {
          flush(true);
          while (span--)
            result.push(null);
        }
        keepRuns = keepLen = span = 0;
        grouped = false;
      } else if (!escaped && (ch === "@" || WHITESPACE_RE.test(ch))) {
        if (ch === "@")
          span++;
        add2(ch, mask, from, to);
      } else {
        add2(ch, mask, from, to);
        keepRuns = pending.length;
        keepLen = pending[keepRuns - 1].text.length;
        span = 0;
      }
    } else if (!escaped && ch === "{" && closeBraces > 0) {
      flush();
      mark(from, to);
      grouped = true;
    } else if (escaped) {
      add2(ch, mask, from, to);
    } else if (WHITESPACE_RE.test(ch)) {
      flush();
    } else if (ch === "-") {
      const shouldFlush = hasBody;
      add2(ch, mask, from, to);
      if (shouldFlush)
        flush();
    } else if (ch === "@") {
      if (hasBody) {
        add2(ch, mask, from, to);
        flush();
      }
      result.push([]);
      lastToken = lastSpan = void 0;
    } else if (LYRIC_OPENING_PUNCTUATION2.includes(ch)) {
      flush();
      mark(from, to);
      appendRun(pending, ch, mask);
    } else if (LYRIC_SILENT_PUNCTUATION2.includes(ch)) {
      if (pending.length > 0 || !lastToken?.length) {
        mark(from, to);
        appendRun(pending, ch, mask);
      } else {
        appendRun(lastToken, ch, mask);
        if (lastSpan && offsets)
          lastSpan.end = offsets[to];
      }
    } else if (ch.charCodeAt(0) > 127) {
      flush();
      add2(ch, mask, from, to);
      flush();
    } else {
      add2(ch, mask, from, to);
    }
  }, "\\*_{}@-^");
  flush();
  if (pending.length > 0) {
    if (lastToken?.length) {
      for (const run of pending)
        appendRun(lastToken, run.text, run.mask);
      if (lastSpan && offsets)
        lastSpan.end = offsets[tokEnd];
    } else {
      if (tokenSpans && offsets && tokStart >= 0) {
        tokenSpans[result.length] = { start: offsets[tokStart], end: offsets[tokEnd] };
      }
      result.push(pending);
    }
  }
  return result;
}
function serializeLyric(tokens) {
  return quoteSourceString(tokens.flatMap((runs, i) => {
    if (runs === null)
      return [];
    if (runs.length === 0)
      return "@";
    let span = 0, mask = 0, inner = "";
    while (tokens[i + 1 + span] === null)
      span++;
    for (const run of runs) {
      inner += markdownToggles(mask ^ run.mask) + run.text.replace(/[\\{}@\-*_^]/g, "\\$&");
      mask = run.mask;
    }
    return `{${inner}${markdownToggles(mask)}${"@".repeat(span)}}`;
  }).join(" "));
}
function lyricLabels(host, { scratch, textMeasurer }) {
  const labelsOf = scratch(lyricLabels, createScratch);
  return labelsOf(host, () => {
    const style = lyricNameStyle(sizeOf(host), host.ast.font);
    const names = host.ast.lyrics.map(({ name }) => name ? prepareRichLine(name, style, textMeasurer) : void 0);
    return { style, names };
  });
}
var VoiceLyricsAttachment = class {
  nameHost;
  nodes;
  frames;
  kind = "lyrics";
  layer = "foreground";
  get sourceSpan() {
    return this.nameHost.ast.sourceSpan;
  }
  constructor(nameHost, nodes, frames) {
    this.nameHost = nameHost;
    this.nodes = nodes;
    this.frames = frames;
  }
  /** 本轮的歌词目标、已测词元与按谱面行分组的目标下标 */
  layout(context) {
    return context.scratch(this, () => {
      const targets = this.nodes.map(context.hostOf).filter((host) => host.ports["lyric"]);
      const { ast, track } = this.nameHost;
      const { style, names } = lyricLabels(this.nameHost, context);
      const labelLine = this.nameHost.visual && names.some(Boolean) ? context.lineOf(this.nameHost) : void 0;
      const rowAdvance = style.fontSize + ast.lyricRowGap * track.scale;
      const baselineOffset = context.textMeasurer.measureText("M", style).baseline + ast.lyricGap * track.scale;
      const rows = ast.lyrics.map(({ tokens }) => tokens.slice(0, targets.length).map((runs) => runs?.length ? measureLyricToken(runs, style, context.textMeasurer) : void 0));
      const lines = /* @__PURE__ */ new Map();
      targets.forEach(({ node }, index) => {
        const line = context.lineOf(node);
        const list = lines.get(line);
        if (list)
          list.push(index);
        else
          lines.set(line, [index]);
      });
      return { targets, rows, lines, names, labelLine, rowAdvance, baselineOffset };
    });
  }
  /**
   * 歌词排在本轨的目标音符与背景框之下；歌词行名称跟着声部名，各词行都没有名称、名称不可见、或它那一行没有目标时没有，
   * 声部名因此只在画出歌词行名称时才读。既没有词也没有歌词行名称时（如 ""、只有空槽 @）本轮不画，什么都不读
   */
  reads(_lines, context) {
    const { targets, rows, lines, labelLine } = this.layout(context);
    const named = labelLine !== void 0 && lines.has(labelLine);
    if (!named && !rows.some((row) => row.some(Boolean)))
      return [];
    return [...targets.map((host) => host.node), ...this.frames, ...named ? [this.nameHost] : []];
  }
  prepareHorizontal(lines, context) {
    const { targets, rows } = this.layout(context);
    const { track } = this.nameHost;
    this.nameHost.ast.lyrics.forEach(({ tokens }, row) => {
      const measured = rows[row];
      for (let i = 0; i < measured.length; i++) {
        if (!measured[i]?.richLine.w)
          continue;
        const first = targets[i];
        const { bodyWidth, prefixWidth, richLine } = measured[i];
        const suffix = richLine.w - prefixWidth - bodyWidth;
        const line = context.lineOf(first.node);
        const view = lines[line];
        if (tokens[i + 1] !== null) {
          view?.registerHorizontalLayoutHook([first.node, first.node], (context2) => {
            const { start, ink } = context2;
            const lyricOffset = first.ports["lyric"].x - first.box.anchor;
            const left = bodyWidth / 2 - lyricOffset, right = bodyWidth / 2 + lyricOffset;
            ink(start, first.node, "L", left + prefixWidth);
            ink(start, first.node, "R", right + suffix);
            if (!bodyWidth)
              return;
            padSide(context2, start, first.node, "L", left);
            padSide(context2, start, first.node, "R", right);
          });
          continue;
        }
        let end = i;
        for (let j = i + 1; tokens[j] === null && j < targets.length && context.lineOf(targets[j].node) === line; j++)
          end = j;
        const leftExtent = first.box.anchor - lyricLeftPortX(first);
        const rightSpan = Math.max(0, bodyWidth - leftExtent);
        view?.registerHorizontalLayoutHook([first.node, targets[end].node], (context2) => {
          const { start, end: end2, edge, mode, distance: distance2, gap, widen, reserve, ink } = context2;
          ink(start, first.node, "L", leftExtent + prefixWidth);
          ink(start, first.node, "R", bodyWidth - leftExtent + suffix);
          if (!bodyWidth)
            return;
          padSide(context2, start, first.node, "L", leftExtent);
          if (mode(end2) === "locked") {
            const next = edge(end2 + 1, "L", track), room = distance2(end2) - gap(end2 + 1) - next;
            return widenSpan(context2, start, end2, rightSpan - room, rightSpan - room + edge(end2 + 1, "L", track, "natural") - next);
          }
          const { need, weights, total } = spanBudget(context2, rightSpan, start, end2);
          if (need <= 0)
            return;
          const natural = edge(end2, "R", track, "natural"), margin = natural - edge(end2, "R", track), all = total + natural;
          const keep = Math.max(0, Math.min(margin, need - (all - margin)));
          const scale = all > 0 ? (need + keep) / all : 0;
          for (let c = start; c < end2; c++)
            widen(c, weights[c - start] * scale);
          const reach = all > 0 ? natural * scale - keep : need;
          reserve(end2, track, "R", reach, reach + keep);
        });
      }
    });
  }
  /** 每个词一个区域，与它的排版文本一一对应 */
  createGeometry(context) {
    const { regions, texts } = this.prepareGeometry(context);
    return {
      regions,
      paint(painter) {
        texts.forEach((text, i) => paintRichLine(painter, text, regions[i].x, regions[i].y + text.baseline));
      }
    };
  }
  prepareGeometry(context) {
    const { line } = context;
    const { nameHost } = this;
    const { ast } = nameHost;
    const { targets, rows, lines, names, labelLine, rowAdvance, baselineOffset } = this.layout(context);
    const own = (lines.get(line) ?? []).map((index) => {
      const target = targets[index];
      const { x, w } = getLayoutBounds(target);
      return { target, index, left: x, right: x + w };
    });
    const labelBox = labelLine === line && own.length ? context.hostOf(nameHost).box : void 0;
    const regions = [];
    const texts = [];
    const add2 = (text, x, y, sourceSpan) => {
      texts.push(text);
      regions.push({ x, y: y - text.baseline, w: text.w, h: text.h, sourceSpan });
    };
    ast.lyrics.forEach((lyric, row) => {
      const y = baselineOffset + row * rowAdvance;
      for (const slot of own) {
        const { target, index } = slot;
        const word = rows[row][index];
        if (!word)
          continue;
        const { richLine } = word;
        const x = target.box.x + (lyric.tokens[index + 1] === null ? lyricLeftPortX(target) - word.prefixWidth : target.ports["lyric"].x - word.bodyWidth / 2 - word.prefixWidth);
        slot.left = Math.min(slot.left, x);
        slot.right = Math.max(slot.right, x + richLine.w);
        add2(richLine, x, y, ast.lyricTokenSpan(row, index));
      }
      const name = names[row];
      if (name && labelBox)
        add2(name, labelBox.x + labelBox.anchor - name.w, y);
    });
    let baseline = -Infinity;
    const lower = (span2) => {
      const bottom = context.getRangeExtents(span2)?.bottom;
      if (bottom !== void 0)
        baseline = Math.max(baseline, bottom);
    };
    let span;
    for (const { left, right } of own) {
      if (span && left < span.right) {
        span.left = Math.min(span.left, left);
        span.right = Math.max(span.right, right);
        continue;
      }
      if (span)
        lower(span);
      span = { left, right };
    }
    if (span)
      lower(span);
    if (baseline === -Infinity)
      baseline = context.getRangeExtents(void 0, nameHost.track)?.bottom ?? context.getVisualAxis(nameHost.track);
    for (const region of regions)
      region.y += baseline;
    return { regions, texts };
  }
};

// node_modules/jpfun/dist/functions/voice/connections.js
var CURVED_BRACE_COMMANDS = deepFreeze([
  { op: "M", x: 2.98438, y: -165.5 },
  { op: "C", cx1: 8.9375, cy1: -171.781, cx2: 20.5156, cy2: -184.688, x: 20.5156, y: -208.531 },
  { op: "C", cx1: 20.5156, cy1: -238.641, cx2: 7.60938, cy2: -269.094, x: 7.60938, y: -287.969 },
  { op: "C", cx1: 7.60938, cy1: -308.156, cx2: 19.2031, cy2: -327.016, x: 19.8594, y: -327.688 },
  { op: "C", cx1: 19.8594, cy1: -328.016, cx2: 19.8594, cy2: -328.016, x: 19.8594, y: -328.344 },
  { op: "C", cx1: 19.8594, cy1: -328.672, cx2: 19.8594, cy2: -329, x: 19.5313, y: -329.344 },
  { op: "C", cx1: 19.2031, cy1: -329.344, cx2: 18.5313, cy2: -329.344, x: 18.2031, y: -328.672 },
  { op: "C", cx1: 17.875, cy1: -328.344, cx2: 0, cy2: -310.469, x: 0, y: -283.328 },
  { op: "C", cx1: 0, cy1: -254.203, cx2: 11.5781, cy2: -233.688, x: 11.5781, y: -195.625 },
  { op: "C", cx1: 11.5781, cy1: -188.328, cx2: 8.60938, cy2: -176.75, x: 0.328125, y: -166.484 },
  { op: "C", cx1: 0, cy1: -166.484, cx2: 0, cy2: -165.828, x: 0, y: -165.5 },
  { op: "C", cx1: -0.328125, cy1: -165.172, cx2: 0, cy2: -164.828, x: 0.328125, y: -164.5 },
  { op: "C", cx1: 8.60938, cy1: -154.25, cx2: 11.5781, cy2: -142.656, x: 11.5781, y: -135.375 },
  { op: "C", cx1: 11.5781, cy1: -97.3125, cx2: 0, cy2: -76.7969, x: 0, y: -47.6563 },
  { op: "C", cx1: 0, cy1: -20.8594, cx2: 17.875, cy2: -2.64063, x: 18.2031, y: -2.3125 },
  { op: "C", cx1: 18.5313, cy1: -1.65625, cx2: 19.2031, cy2: -1.32813, x: 19.5313, y: -1.65625 },
  { op: "C", cx1: 19.8594, cy1: -1.98438, cx2: 20.1875, cy2: -2.3125, x: 19.8594, y: -2.64063 },
  { op: "C", cx1: 19.8594, cy1: -2.64063, cx2: 19.8594, cy2: -2.98438, x: 19.8594, y: -3.3125 },
  { op: "C", cx1: 19.2031, cy1: -3.96875, cx2: 7.60938, cy2: -22.8438, x: 7.60938, y: -43.0313 },
  { op: "C", cx1: 7.60938, cy1: -61.8906, cx2: 20.5156, cy2: -92.3438, x: 20.5156, y: -122.469 },
  { op: "C", cx1: 20.5156, cy1: -146.625, cx2: 8.9375, cy2: -159.203, x: 2.98438, y: -165.5 },
  { op: "Z" }
]);
var CURVED_BRACE_BOUNDS = Object.freeze(pathBounds(CURVED_BRACE_COMMANDS));
var BRACKET_HOOK_REACH = 2.33;
var BRACKET_HOOK_DROP = 1.17;
var BRACKET_HOOK_CORNER = 0.27;
var BRACKET_HOOK_BASE = 0.34;
var BRACKET_HOOK_COMMANDS = deepFreeze([
  { op: "M", x: 0, y: 0 },
  { op: "L", x: 0, y: -BRACKET_HOOK_BASE },
  {
    op: "C",
    cx1: BRACKET_HOOK_REACH * 0.421,
    cy1: -BRACKET_HOOK_BASE + BRACKET_HOOK_DROP * 0.077,
    cx2: BRACKET_HOOK_REACH * 0.733,
    cy2: -BRACKET_HOOK_BASE + BRACKET_HOOK_DROP * 0.346,
    x: BRACKET_HOOK_REACH,
    y: -BRACKET_HOOK_BASE + BRACKET_HOOK_DROP
  },
  { op: "L", x: BRACKET_HOOK_REACH * 0.929, y: -BRACKET_HOOK_BASE + BRACKET_HOOK_DROP },
  {
    op: "C",
    cx1: BRACKET_HOOK_REACH * 0.696,
    cy1: -BRACKET_HOOK_BASE + BRACKET_HOOK_DROP * 0.535,
    cx2: BRACKET_HOOK_REACH * 0.328,
    cy2: -BRACKET_HOOK_BASE + BRACKET_HOOK_DROP * 0.352,
    x: 0,
    y: 0
  },
  { op: "Z" }
]);
var WHITESPACE_RE2 = /\s/;
var FORBIDDEN_RAW_NAME_RE = /[\[\]{}:"\r\n]/;
function invalidConnection(span) {
  return new ErrorDiagnostic("E_VOICES_CONNECT", "@voices \u7684 connect \u5FC5\u987B\u662F [\u8D77\u70B9-\u7EC8\u70B9]\u3001{\u8D77\u70B9-\u7EC8\u70B9}\u3001[\u7F16\u53F7] \u6216 {\u7F16\u53F7}\uFF08\u53EF\u7528 :\u540D\u79F0 \u6307\u5B9A\u5206\u7EC4\u540D\uFF09\u7684\u7EC4\u5408\uFF1B\u8303\u56F4\u7AEF\u70B9\u53EF\u7701\u7565\uFF0C\u5426\u5219\u987B\u4E3A\u6709\u6548\u58F0\u90E8\u7F16\u53F7\u3002\u7A7A\u5B57\u7B26\u4E32\u8868\u793A\u53EA\u6709\u8FDE\u8C31\u7EBF\u3002", span);
}
function parseConnections(value, span) {
  const source = value.trim();
  const range2 = /\s*([\[{])\s*(?:(?:(\d+)\s*)?-\s*(?:(\d+)\s*)?|(\d+)\s*)/y;
  const result = [];
  for (let pos = 0; pos < source.length; pos++) {
    range2.lastIndex = pos;
    const match = range2.exec(source);
    if (!match)
      throw invalidConnection(span);
    pos = range2.lastIndex;
    const close = match[1] === "[" ? "]" : "}";
    const fromText = match[4] ?? match[2];
    const toText2 = match[4] ?? match[3];
    const from = fromText ? Number(fromText) : void 0;
    const to = toText2 ? Number(toText2) : void 0;
    for (const endpoint of [from, to]) {
      if (endpoint !== void 0 && (!Number.isSafeInteger(endpoint) || endpoint < 1)) {
        throw invalidConnection(span);
      }
    }
    if (from !== void 0 && to !== void 0 && from > to)
      throw invalidConnection(span);
    let name;
    if (source[pos] === ":") {
      pos++;
      while (pos < source.length && WHITESPACE_RE2.test(source[pos]))
        pos++;
      if (source[pos] === '"') {
        const closeQuote = findClosingQuote(source, pos, source.length);
        const parsed = closeQuote < 0 ? null : parseString(source.slice(pos, closeQuote + 1));
        if (typeof parsed !== "string" || !parsed)
          throw invalidConnection(span);
        name = parsed;
        pos = closeQuote + 1;
        while (pos < source.length && WHITESPACE_RE2.test(source[pos]))
          pos++;
      } else {
        const closeAt = source.indexOf(close, pos);
        const raw = closeAt < 0 ? "" : source.slice(pos, closeAt);
        name = FORBIDDEN_RAW_NAME_RE.test(raw) ? "" : raw.trim();
        if (!name)
          throw invalidConnection(span);
        pos = closeAt;
      }
    }
    if (source[pos] !== close)
      throw invalidConnection(span);
    result.push({
      kind: match[1] === "[" ? "bracket" : "brace",
      from,
      to,
      ...name ? { name } : {}
    });
  }
  return result;
}
function resolveConnections(specs, count, span) {
  return specs.map(({ kind, from = 1, to = count, name }) => {
    if (from > to || to > count)
      throw invalidConnection(span);
    return { kind, from, to, ...name ? { name } : {} };
  });
}
function serializeConnections(specs) {
  return specs.map(({ kind, from, to, name }) => {
    const label = !name ? "" : `:${FORBIDDEN_RAW_NAME_RE.test(name) || name.trim() !== name ? quoteSourceString(name) : name}`;
    const range2 = `${from ?? ""}-${to ?? ""}${label}`;
    return kind === "brace" ? `{${range2}}` : `[${range2}]`;
  }).join("");
}

// node_modules/jpfun/dist/functions/voice/voices.js
var MIN_CONNECTOR_STEM = 2.5;
var CONNECTOR_LABEL_GAP_RATIO = 0.3;
var connectorStem = (em) => Math.max(MIN_CONNECTOR_STEM, em * 0.19);
var LINE_OFFSET = 1.33;
var LINE_WIDTH = 0.33;
function frameOf({ node, box }, em, context) {
  const stem = connectorStem(em);
  const staff = context.staffExtent(node.track);
  if (!staff) {
    const axis = box.y + box.visualAxis;
    return {
      top: axis - em * 0.5,
      bottom: axis + em * 0.5,
      line: Math.min(stem * 0.67, em * 0.25),
      brace: 0
    };
  }
  const over = stem * (LINE_OFFSET - LINE_WIDTH / 2 - 0.5 + BRACKET_HOOK_CORNER);
  return {
    top: staff.top - over,
    bottom: staff.bottom + over,
    line: over,
    brace: over
  };
}
var GROUP_NAME_GAP_RATIO = 0.5;
function makeVoicesMeasure({ size, gap, minGap }) {
  const measure = Object.assign((members, host, scale = 1) => {
    const half = measure.size * scale / 2;
    const gap2 = measure.gap * scale;
    const floor = Math.min(gap2, measure.minGap * scale);
    let previousBottom = host && Math.max(host.bottom, half);
    let y = 0;
    const placements = members.map((member) => {
      const extent = {
        top: Math.min(member?.top ?? 0, -half),
        bottom: Math.max(member?.bottom ?? 0, half)
      };
      if (previousBottom !== void 0)
        y += previousBottom + Math.max(gap2 + half, floor - extent.top);
      previousBottom = extent.bottom;
      return { offset: y, extent };
    });
    if (!host) {
      const center = y / 2;
      for (const placement of placements)
        placement.offset -= center;
    }
    return placements;
  }, { size, gap, minGap });
  return measure;
}
function findClosingGroupName(source, start, end, open, close) {
  let depth = 1;
  for (let i = start; i < end; i++) {
    const ch = source[i];
    if (ch === '"') {
      i = findClosingQuote(source, i, end);
      if (i < 0)
        return -1;
    } else if (ch === "\r" || ch === "\n")
      return -1;
    else if (ch === open)
      depth++;
    else if (ch === close && --depth === 0)
      return i;
  }
  return -1;
}
var VoicesNode = class _VoicesNode extends ASTFunctionNode {
  static def = {
    name: ["voices", "vs"],
    description: "\u591A\u4E2A\u58F0\u90E8",
    details: `~~~jpfun
@voices(
    @voice({1 2 3}, \u53F3\u624B, \u7537=ha ha ha),
    @voice({3 4 5}, \u5DE6\u624B, "la la la"),
    connect="{-:\u94A2\u7434}"
)
~~~

\u63A5\u6536\u591A\u4E2A \`@voice\`\uFF0C\u6309\u4E66\u5199\u987A\u5E8F\u81EA\u4E0A\u800C\u4E0B\u540C\u65F6\u6F14\u594F\uFF1B\u53EF\u7528 \`@set(voices.connect="...", voices.gap=1em)\` \u9884\u8BBE\u9ED8\u8BA4\u53C2\u6570\u3002

**\u7B80\u5199**\uFF1A\u8FDE\u7EED\u7684 \`N:\`\uFF08\u53CA \`L:\`\uFF09\u81EA\u52A8\u5408\u4E3A\u591A\u58F0\u90E8\uFF0C\u7A7A\u884C\u5206\u6BB5\u3002\u53EF\u7528 \`V{\u7EC4\u540D}:\`\uFF08\u82B1\u8FDE\u8C31\u53F7\uFF09\u3001\`V[\u7EC4\u540D]:\`\uFF08\u76F4\u8FDE\u8C31\u53F7\uFF09\u3001\`V|:\`\uFF08\u8FDE\u8C31\u7EBF\uFF09\u6307\u5B9A\u8FDE\u8C31\u53F7\uFF0C\u7EC4\u540D\u53EF\u7701\u4E14\u652F\u6301 \`*\u659C\u4F53*\`\u3001\`**\u7C97\u4F53**\` \u7B49\u6587\u5B57\u6837\u5F0F\uFF1A

~~~jpfun
V{\u94A2\u7434}:
N(\u53F3\u624B): 1 2 3
N(\u5DE6\u624B): 5 6 7
V[\u5408\u5531]:
N(\u5973\u9AD8): 6 6 5
L: \u554A \u554A \u554A
N(\u5973\u4F4E): 1 2 3
~~~`,
    extraArgs: "content",
    args: [
      {
        name: "connect",
        namedOnly: true,
        type: "string",
        default: "[-]",
        description: "\u8FDE\u8C31\u53F7\uFF1A`[\u8D77\u70B9-\u7EC8\u70B9]` \u4E3A\u62EC\u7EBF\uFF0C`{\u8D77\u70B9-\u7EC8\u70B9}` \u4E3A\u5927\u62EC\u53F7\uFF0C`[3]`/`{3}` \u8868\u793A\u5355\u58F0\u90E8\uFF1B\u7AEF\u70B9\u53EF\u7701\uFF0C\u540E\u53EF\u63A5 `:\u540D\u79F0` \u6307\u5B9A\u5206\u7EC4\u603B\u540D\u79F0\uFF0C\u7A7A\u4E32\u4EC5\u4FDD\u7559\u516C\u5171\u7EC6\u7EBF\u3002"
      },
      {
        name: "gap",
        namedOnly: true,
        type: "length",
        default: { px: 0, em: 0.75 },
        description: "\u76F8\u90BB\u58F0\u90E8\u4E3B\u65CB\u5F8B\u4E4B\u95F4\u7684\u6807\u51C6\u95F4\u8DDD"
      },
      {
        name: "minGap",
        namedOnly: true,
        type: "length",
        default: { px: 0, em: 0.2 },
        description: "\u4E0A\u65B9\u8BB0\u53F7\u501F\u7528\u95F4\u8DDD\u540E\u4FDD\u7559\u7684\u6700\u5C0F\u95F4\u8DDD"
      }
    ]
  };
  static deSugarAtom(source, start, end) {
    if (source[start] !== "V")
      return null;
    if (source.startsWith("V|:", start) && start + 3 <= end) {
      return {
        next: start + 3,
        node: {
          kind: "sugar",
          data: { kind: "line" },
          span: { start, end: start + 3 },
          relation: _VoicesNode.deSugarGroup
        }
      };
    }
    const open = source[start + 1];
    if (open !== "{" && open !== "[")
      return null;
    const at = findClosingGroupName(source, start + 2, end, open, open === "{" ? "}" : "]");
    if (at < 0 || at + 1 >= end || source[at + 1] !== ":")
      return null;
    return {
      next: at + 2,
      node: {
        kind: "sugar",
        data: {
          kind: open === "{" ? "brace" : "bracket",
          name: { start: start + 2, end: at }
        },
        span: { start, end: at + 2 },
        relation: _VoicesNode.deSugarGroup
      }
    };
  }
  /** `V|:`、`V{name}:`、`V[name]:` 的关系去糖；向后连续收集 V 声明及其 N/L 行 */
  static deSugarGroup(ctx, nodes, at) {
    const first = nodes[at];
    let previousIndex = ctx.nodes.length - 1;
    while (previousIndex >= 0 && ctx.nodes[previousIndex] instanceof ASTTextNode) {
      const { sourceSpan } = ctx.nodes[previousIndex];
      const text = ctx.source.slice(sourceSpan.start, sourceSpan.end);
      if (text.includes("\n") || text.trim())
        break;
      previousIndex--;
    }
    const previous = ctx.nodes[previousIndex];
    const members = previous instanceof VoiceNode ? [previous] : previous instanceof _VoicesNode && previous.createdBySugar ? [...previous.voices] : [];
    const mergePrevious = members.length > 0;
    const connections = [];
    let cursor = at;
    while (cursor < nodes.length) {
      const marker = nodes[cursor];
      if (typeof marker === "number" || marker.kind !== "sugar" || marker.relation !== _VoicesNode.deSugarGroup)
        break;
      cursor++;
      const carriageReturn = nodes[cursor];
      if (typeof carriageReturn === "number" && ctx.source[carriageReturn] === "\r")
        cursor++;
      const newline = nodes[cursor];
      if (typeof newline === "number" && ctx.source[newline] === "\n")
        cursor++;
      const section = new ParserContext(ctx);
      const from = members.length + 1;
      while (cursor < nodes.length) {
        const node = nodes[cursor];
        if (typeof node === "number" || node.kind !== "sugar" || node.relation !== VoiceNode.deSugarLine)
          break;
        cursor = VoiceNode.deSugarLine(section, nodes, cursor, members);
      }
      if (members.length < from) {
        throw new ErrorDiagnostic("E_VOICES_GROUP_EMPTY", "V \u58F0\u90E8\u5206\u7EC4\u5FC5\u987B\u81F3\u5C11\u5305\u542B\u4E00\u6761 N: \u58F0\u90E8\u58F0\u660E", marker.span);
      }
      if (marker.data.kind === "brace" || marker.data.kind === "bracket") {
        const name = marker.data.name ? ctx.parseText(marker.data.name) ?? "" : "";
        connections.push({
          kind: marker.data.kind,
          from,
          to: members.length,
          ...name ? { name } : {}
        });
      }
    }
    const args = /* @__PURE__ */ new Map();
    members.forEach((member, index) => args.set(index, member));
    args.set("connect", serializeConnections(connections));
    const voices = new _VoicesNode({
      start: mergePrevious ? previous.sourceSpan.start : first.span.start,
      end: members.at(-1).sourceSpan.end
    }, args, ctx);
    voices.createdBySugar = true;
    if (mergePrevious)
      ctx.nodes.length = previousIndex;
    ctx.pushNode(voices);
    return cursor;
  }
  voices;
  createdBySugar = false;
  // 不同创建方式的不能合并
  size;
  // parse 期冻结的字号，px
  font;
  // parse 期冻结的字体
  gap;
  // 相邻声部主旋律之间的标准间距，px
  minGap;
  // 顶部外扩借用间距后保留的最小间距，px
  connect;
  /** 声部名右侧为大括号预留的横向空间 */
  get braceSpace() {
    return this.braceSpaceAt(1);
  }
  braceSpaceAt(scale) {
    return Math.max(this.size * scale, (MIN_CONNECTOR_STEM * (BRACKET_HOOK_REACH + 0.5) + 0.5) / (1 - CONNECTOR_LABEL_GAP_RATIO));
  }
  // 收集阶段只冻结配置，避免提前校验随后会被 V 声明覆盖的默认值。
  get connectionSpecs() {
    return parseConnections(this.connect, this.sourceSpan);
  }
  get children() {
    return this.voices;
  }
  timeFlowModel() {
    return {
      children: this.children,
      mode: "parallel",
      tracks: {
        laneKey: `voices/${this.voices.length}`,
        hostIndex: null,
        // 宿主不是成员：第一个 voice 也必须拥有独立轨道
        measure: makeVoicesMeasure(this)
      }
    };
  }
  /** 退出时按本块各声部的名称事件注册左侧连谱号，并合并同一组音轨的间距配置 */
  loweringExit(ctx, track) {
    const connections = resolveConnections(this.connectionSpecs, this.voices.length, this.sourceSpan);
    if (this.voices.length >= 2) {
      const names = this.voices.map((voice) => ctx.getTemporalNodes(voice)[0]);
      ctx.addAttachment(new VoicesBraceAttachment(names, this, connections));
    }
    const laneKey = `voices/${this.voices.length}`;
    const measure = track.groups.find((group) => group.laneKey === laneKey)?.measure;
    if (measure) {
      if (this.voices.length >= 2 && (Math.abs(measure.gap - this.gap) > 1e-6 || Math.abs(measure.minGap - this.minGap) > 1e-6)) {
        ctx.diagnostics.push(new WarningDiagnostic("W_VOICES_GAP_CONFLICT", "\u76F8\u540C\u58F0\u90E8\u6570\u7684 @voices \u5171\u7528\u97F3\u8F68\u4F46\u8BBE\u7F6E\u4E86\u4E0D\u540C\u7684\u95F4\u8DDD\uFF0C\u5C06\u53D6\u8F83\u5927\u503C", this.sourceSpan));
      }
      measure.size = Math.max(measure.size, this.size);
      measure.gap = Math.max(measure.gap, this.gap);
      measure.minGap = Math.max(measure.minGap, this.minGap);
    }
    return [];
  }
  constructor(span, args, ctx, parent = null) {
    super(span, parent);
    this.voices = [];
    this.size = ctx.variables.fontsize;
    this.font = ctx.variables.font;
    const [connect, gap, minGap] = this.getArgValue(args, ctx);
    this.connect = connect;
    this.gap = ctx.length2px(gap);
    this.minGap = ctx.length2px(minGap);
    if (!Number.isFinite(this.gap) || this.gap < 0 || !Number.isFinite(this.minGap) || this.minGap < 0) {
      throw new ErrorDiagnostic("E_INVALID_VOICES_GAP", "@voices \u7684 gap \u548C minGap \u5FC5\u987B\u662F\u975E\u8D1F\u6709\u9650\u957F\u5EA6", span);
    }
    for (const [key, value] of args) {
      if (typeof key === "string")
        continue;
      if (!(value instanceof VoiceNode)) {
        throw new ErrorDiagnostic("E_VOICES_INVALID_CHILD", "@voices \u7684\u53C2\u6570\u5FC5\u987B\u662F @voice \u51FD\u6570\uFF0C\u4F46\u53D1\u73B0\u4E86\u5176\u4ED6\u7C7B\u578B {actual}", value.sourceSpan, { actual: String(value?.constructor.name) });
      }
      this.addVoice(value);
    }
    if (this.voices.length === 0) {
      throw new ErrorDiagnostic("E_VOICES_EMPTY", "@voices \u5FC5\u987B\u81F3\u5C11\u5305\u542B\u4E00\u4E2A @voice", span);
    }
  }
  addVoice(v) {
    this.voices.push(v);
    v.parent = this;
    this.sourceSpan.start = Math.min(v.sourceSpan.start, this.sourceSpan.start);
    this.sourceSpan.end = Math.max(v.sourceSpan.end, this.sourceSpan.end);
  }
  toString(source) {
    const parameters = this.voices.map((voice) => `	${voice.toString(source)}`);
    parameters.push(`	connect=${quoteSourceString(serializeConnections(this.connectionSpecs))}`, `	gap=${this.gap}px`, `	minGap=${this.minGap}px`);
    return `@voices(
${parameters.join(",\n")}
)`;
  }
};
var VoicesBraceAttachment = class {
  endPoints;
  ast;
  connections;
  kind = "voices";
  layer = "background";
  get sourceSpan() {
    return this.ast.sourceSpan;
  }
  constructor(endPoints, ast, connections) {
    this.endPoints = endPoints;
    this.ast = ast;
    this.connections = connections;
  }
  /**
   * 在首个声部名占列的行里为组名留出左侧空间：声部名都已定宽，测量组名，只扩大首列在求解器中的左占用，各声部名自身的 box 与 anchor 保持原位
   * 同时在首声部名上发布连谱号细竖线的位置：谱线、行首小节号以它为横向起点
   */
  prepareHorizontal(lines, context) {
    const [first] = this.endPoints;
    const line = lines[context.lineOf(first)];
    if (!line || line.columnOf(first) < 0)
      return;
    const { box, ports } = context.hostOf(first);
    const em = this.ast.size * first.track.scale;
    const x = box.anchor + (box.w - box.anchor) * CONNECTOR_LABEL_GAP_RATIO + connectorStem(em) * (0.5 + LINE_OFFSET);
    ports["system.left"] = { x, y: box.visualAxis };
    const style = voiceNameStyle(em, this.ast.font);
    const gap = em * GROUP_NAME_GAP_RATIO;
    let maxLeftWidth = 0;
    const labels = this.connections.map((connection) => {
      if (!connection.name)
        return void 0;
      const richLine = prepareRichLine(connection.name, style, context.textMeasurer);
      let innerWidth = 0;
      for (let i = connection.from - 1; i < connection.to; i++) {
        innerWidth = Math.max(innerWidth, context.hostOf(this.endPoints[i]).box.anchor);
      }
      const leftWidth = (innerWidth > 0 ? innerWidth + gap : 0) + richLine.w;
      maxLeftWidth = Math.max(maxLeftWidth, leftWidth);
      return { richLine, leftWidth };
    });
    context.scratch(this, () => labels);
    if (maxLeftWidth <= 0)
      return;
    line.registerHorizontalLayoutHook([first, first], (context2) => {
      const { start } = context2;
      reserveTree(context2, line, start, first.track.parent ?? first.track, "L", maxLeftWidth);
      padSide(context2, start, first, "L", maxLeftWidth);
      context2.ink(start, first, "L", maxLeftWidth);
    });
  }
  createGeometry(context) {
    const names = this.endPoints.map(context.hostOf);
    const labelsOf = context.scratch(this, () => []);
    const first = names[0].box;
    const em = this.ast.size * this.endPoints[0].track.scale;
    const frames = [];
    for (const host of names)
      frames.push(frameOf(host, em, context));
    const { top, line: insetTop } = frames[0];
    const { bottom, line: insetBottom } = frames[frames.length - 1];
    if (bottom - top < 1e-6)
      return { regions: [], paint() {
      } };
    const stem = connectorStem(em);
    const reach = stem * BRACKET_HOOK_REACH;
    const drop = stem * BRACKET_HOOK_DROP;
    const anchorX = first.x + first.anchor;
    const x = anchorX + (first.w - first.anchor) * CONNECTOR_LABEL_GAP_RATIO + stem / 2;
    const line = {
      x: x + stem * LINE_OFFSET - stem * LINE_WIDTH / 2,
      y: top + insetTop,
      w: stem * LINE_WIDTH,
      h: bottom - top - (insetTop + insetBottom)
    };
    const bars = [];
    const paths = [];
    const labels = [];
    const regions = [line];
    for (let i = 0; i < this.connections.length; i++) {
      const connection = this.connections[i];
      const from = frames[connection.from - 1];
      const to = frames[connection.to - 1];
      const brace = connection.kind === "brace";
      const groupTop = brace ? from.top + from.brace : from.top;
      const groupBottom = brace ? to.bottom - to.brace : to.bottom;
      if (connection.kind === "bracket") {
        bars.push({ x: x - stem / 2, y: groupTop, w: stem, h: groupBottom - groupTop });
        paths.push({ commands: BRACKET_HOOK_COMMANDS, transform: { x, y: groupTop, scaleX: stem, scaleY: -stem } }, { commands: BRACKET_HOOK_COMMANDS, transform: { x, y: groupBottom, scaleX: stem, scaleY: stem } });
        regions.push({
          x: x - stem / 2,
          y: groupTop - drop,
          w: reach + stem / 2,
          h: groupBottom - groupTop + drop * 2
        });
      } else {
        const width = em * 0.35;
        const left = line.x - em * 0.12 - width;
        const scaleX = width / CURVED_BRACE_BOUNDS.w;
        const scaleY = (groupBottom - groupTop) / CURVED_BRACE_BOUNDS.h;
        paths.push({
          commands: CURVED_BRACE_COMMANDS,
          transform: {
            x: left - CURVED_BRACE_BOUNDS.x * scaleX,
            y: groupTop - CURVED_BRACE_BOUNDS.y * scaleY,
            scaleX,
            scaleY
          }
        });
        regions.push({ x: left, y: groupTop, w: width, h: groupBottom - groupTop });
      }
      const label = labelsOf[i];
      if (label) {
        labels.push({
          ...label.richLine,
          x: anchorX - label.leftWidth,
          y: (groupTop + groupBottom - label.richLine.h) / 2
        });
      }
    }
    bars.push(line);
    regions.push(...labels);
    return {
      regions,
      paint(painter) {
        for (const bar of bars) {
          painter.drawRect(bar.x, bar.y, bar.w, bar.h, { fill: "#000" });
        }
        for (const path of paths) {
          painter.drawPath(path.commands, { fill: "#000" }, path.transform);
        }
        for (const label of labels) {
          paintRichLine(painter, label, label.x + label.w, label.y + label.baseline);
        }
      }
    };
  }
};

// node_modules/jpfun/dist/functions/voice/voice.js
var NAME_GAP_RATIO = 0.6;
function voiceNameStyle(size, fontFamily) {
  return {
    fontFamily,
    fontSize: size * 0.85,
    fill: "#000",
    textAlign: "right"
  };
}
function lyricSourceMap(source, lyric, span) {
  const { start, end } = trimRange(source, span.start, span.end);
  const quoted = isQuotedString(source, start, end);
  const base = start + (quoted ? 1 : 0), raw = source.slice(base, end - (quoted ? 1 : 0));
  const literal = parseString(source.slice(start, end));
  if (lyric !== (typeof literal === "string" ? literal : raw))
    return { start, end };
  const offsets = [];
  let c = 0;
  if (lyric !== raw || !raw.includes("\\u")) {
    raw.replace(/\\(u[0-9a-fA-F]{4}|["\\])/g, (m, _, i) => {
      while (c <= i)
        offsets.push(base + c++);
      c = i + m.length;
      return "";
    });
  }
  while (c <= raw.length)
    offsets.push(base + c++);
  return offsets;
}
var VoiceNode = class _VoiceNode extends ASTFunctionNode {
  static def = {
    name: ["voice", "v"],
    description: "\u58F0\u90E8",
    details: `~~~jpfun
@voice({1 2 3}, \u94A2\u7434, \u7537=ha ha ha, \u5973=la la la)
~~~
- **\u989D\u5916\u53C2\u6570**\uFF1A\u6BCF\u9879\u4E3A\u4E00\u884C\u6B4C\u8BCD\uFF1B\u547D\u540D\u53C2\u6570\u540C\u65F6\u7ED9\u51FA\u6B4C\u8BCD\u884C\u540D\uFF0C\u4F4D\u7F6E\u53C2\u6570\u8868\u793A\u65E0\u884C\u540D\u3002\u7701\u7565\u58F0\u90E8\u540D\u4F46\u4ECD\u9700\u6B4C\u8BCD\u65F6\uFF0C\u4FDD\u7559\u7A7A\u4F4D\uFF0C\u5982 \`@voice({1 2 3}, , ha ha ha)\`\u3002

\u6B4C\u8BCD\u53EF\u7528\u5F15\u53F7\u5305\u88F9\uFF1B\u8C03\u7528 \`@voice\` \u65F6\u6B4C\u8BCD\u662F\u666E\u901A\u6587\u5B57\u53C2\u6570\uFF0C\u53EF\u4EE5\u5199\u8868\u8FBE\u5F0F\uFF0C\u82E5\u542B\u9017\u53F7\u6216\u4EE5 \`@\u82F1\u6587\u8BCD\` \u5F00\u5934\uFF08\u4F1A\u88AB\u5F53\u4F5C\u53D8\u91CF\uFF09\u987B\u52A0\u5F15\u53F7\uFF0C\u5982 \`"@Hold me"\`\u3002\u82F1\u6587\u7528\u7A7A\u683C\u6216\u8FDE\u5B57\u7B26 \`-\` \u5206\u8BCD\uFF0C\u7528 \`@\` \u7559\u7A7A\uFF1B\`{\u4F60\u597D}\` \u5408\u4E3A\u4E00\u4E2A\u97F3\u7B26\u69FD\uFF0C\u672B\u5C3E\u52A0 \`@\`\uFF08\u5982 \`{a@@}\`\uFF09\u53EF\u5DE6\u5BF9\u9F50\u5E76\u8986\u76D6\u591A\u4E2A\u97F3\u7B26\u69FD\u3002\u540D\u79F0\u4E0E\u6B4C\u8BCD\u5747\u652F\u6301 \`*\u659C\u4F53*\`\u3001\`**\u7C97\u4F53**\`\u3001\`_\u4E0B\u5212\u7EBF_\`\u3001\`^\u4E0A\u6807^\`\uFF08\u53EF\u8DE8\u591A\u4E2A\u97F3\u7B26\uFF0C\u5982 \`*\u6625\u7720\u4E0D\u89C9\u6653*\`\uFF09\u3002

**\u7B80\u5199**\uFF1A\`N\` \u58F0\u660E\u97F3\u7B26\u884C\uFF0C\`L\` \u58F0\u660E\u6B4C\u8BCD\u884C\uFF0C\u62EC\u53F7\u5185\u7684\u540D\u79F0\u53EF\u7701\u7565\uFF1A
~~~jpfun
N(\u94A2\u7434): 1 2 3
L(\u7537): ha ha ha
L: la la la
~~~
\u6362\u884C\u7ED3\u675F\u5F53\u524D\u884C\uFF0C\u884C\u672B\u52A0 \`\\\` \u53EF\u7EED\u884C\uFF1B\`L:\` \u4E2D\u53EF\u76F4\u63A5\u4F7F\u7528\u9017\u53F7\u3002`,
    extraArgs: "string",
    args: [
      {
        type: "content",
        description: "\u58F0\u90E8\u7684\u97F3\u7B26\u5185\u5BB9",
        default: null
      },
      {
        name: "name",
        description: "\u663E\u793A\u5728\u5DE6\u4FA7\u7684\u58F0\u90E8\u540D\u79F0\uFF0C\u7A7A\u503C\u9690\u85CF\u540D\u79F0",
        type: "string",
        default: ""
      },
      {
        name: "lyricGap",
        namedOnly: true,
        type: "length",
        default: { px: 0, em: 0.4 },
        description: "\u65CB\u5F8B\u4E0B\u6CBF\u5230\u9996\u884C\u6B4C\u8BCD\u7684\u989D\u5916\u95F4\u8DDD\uFF0C\u9996\u884C\u57FA\u7EBF\u53E6\u52A0\u6B4C\u8BCD\u5B57\u4F53\u7684\u57FA\u7EBF\u9AD8\u5EA6\uFF1B\u53EF\u4E3A\u8D1F\u503C"
      },
      {
        name: "lyricRowGap",
        namedOnly: true,
        type: "length",
        default: { px: 0, em: 0.25 },
        description: "\u76F8\u90BB\u6B4C\u8BCD\u884C\u7684\u989D\u5916\u95F4\u8DDD\uFF0C\u884C\u63A8\u8FDB\u91CF\u4E3A\u6B4C\u8BCD\u5B57\u53F7\u52A0\u8BE5\u503C\uFF1B\u53EF\u4E3A\u8D1F\u503C"
      }
      // 之后的位置参数和未声明的命名参数都当作歌词参数
    ]
  };
  // 去糖第一阶段识别两个标签 这里先不消费换行符，因为 br 可能需要
  static deSugarAtom(source, start, end) {
    if (source[start] !== "N" && source[start] !== "L")
      return null;
    let pos = start + 1;
    let name = { start: pos, end: pos };
    if (source[pos] === "(") {
      const at = findRightParen(source, pos + 1, end);
      if (at < 0)
        return null;
      name = { start: pos + 1, end: at };
      pos = at + 1;
    }
    if (source[pos++] !== ":")
      return null;
    if (source[start] === "N") {
      const node2 = {
        kind: "sugar",
        data: { name },
        span: { start, end: pos },
        relation: _VoiceNode.deSugarLine
      };
      return { next: pos, node: node2 };
    }
    const from = skipSpaces(source, pos, end);
    if (from >= end)
      return null;
    const close = source[from] === '"' ? findClosingQuote(source, from, end) : -1;
    const after = close >= 0 ? skipSpaces(source, close + 1, end) : -1;
    let lyricEnd = close >= 0 && (after >= end || source[after] === "\n") ? close + 1 : from;
    if (lyricEnd === from)
      while (lyricEnd < end && source[lyricEnd] !== "\n")
        lyricEnd++;
    const lyric = { start: from, end: lyricEnd };
    const node = {
      kind: "sugar",
      data: { lyric, name },
      span: { start, end: lyric.end },
      syntaxKind: [
        { kind: "operator", span: { start, end: pos } },
        { kind: "string", span: lyric }
      ],
      relation: _VoiceNode.deSugarLine
    };
    return { next: lyric.end, node };
  }
  /** `N:` / `L:` 的关系去糖；V 声明分组时直接调用并传入 members 收集成员 */
  static deSugarLine(ctx, nodes, at, members) {
    const n = nodes[at++];
    const parseStr = (span2) => ctx.parseText(span2) ?? "";
    if (n.data?.lyric !== void 0) {
      let voiceNode = null;
      let voiceNodeAt = ctx.nodes.length - 1;
      for (; voiceNodeAt >= 0; voiceNodeAt--) {
        const n2 = ctx.nodes[voiceNodeAt];
        if (n2 instanceof ASTTextNode) {
          if (!ctx.variables.strict)
            continue;
          throw new ErrorDiagnostic("E_LYRICS_WITHOUT_VOICE_NOTES", `strict \u6A21\u5F0F\u4E0B\uFF0C\u8BED\u6CD5\u7CD6 'L:' \u6216 'L(name)' \u5FC5\u987B\u8DDF\u5728 @voice \u7684\u97F3\u7B26\u4E4B\u540E\uFF0C\u4F46\u5728\u5176\u524D\u9762\u53D1\u73B0\u4E86\u672A\u77E5\u6587\u672C`, n2.sourceSpan);
        }
        if (n2 instanceof _VoiceNode)
          voiceNode = n2;
        else if (n2 instanceof VoicesNode)
          voiceNode = n2.voices.at(-1) ?? null;
        break;
      }
      if (voiceNode === null) {
        throw new ErrorDiagnostic("E_LYRICS_WITHOUT_VOICE_NOTES", `\u8BED\u6CD5\u7CD6 'L:' \u6216 'L(name):' \u5FC5\u987B\u8DDF\u5728 @voice\uFF08\u6216 N:\uFF09\u4E4B\u540E\uFF0C\u4F46\u6CA1\u6709\u627E\u5230\u7B26\u5408\u8981\u6C42\u7684 voice\uFF1B\u8BF7\u68C0\u67E5\u8BED\u6CD5\u6216\u76F4\u63A5\u4F7F\u7528 @voice \u51FD\u6570`, n.span);
      }
      voiceNode.addLyric(parseStr(n.data.name), parseStr(n.data.lyric), n.data.lyric, ctx);
      ctx.nodes.length = voiceNodeAt + 1;
      if (at < nodes.length && typeof nodes[at] === "number" && ctx.source[nodes[at]] === "\n")
        at++;
      return at;
    }
    const name = parseStr(n.data.name);
    let breakAt = at;
    let endWithBr = 0;
    for (; breakAt < nodes.length; breakAt++) {
      const n2 = nodes[breakAt];
      if (typeof n2 === "number") {
        if (ctx.source[n2] === "\n") {
          endWithBr = 1;
          break;
        }
      } else if (n2.kind === "sugar" && (n2.relation === _VoiceNode.deSugarLine || n2.relation === VoicesNode.deSugarGroup))
        break;
    }
    const newCtx = new ParserContext(ctx);
    const slicedNodes = nodes.slice(at, breakAt);
    breakAt += endWithBr;
    newCtx.makeNodes(slicedNodes);
    if (newCtx.nodes.length === 0) {
      throw Diagnostic.error.EmptyContent("voice", 0, n.span);
    }
    const span = { start: n.span.start, end: newCtx.nodes.at(-1).sourceSpan.end };
    const argMap = /* @__PURE__ */ new Map();
    if (newCtx.nodes.length === 1 && newCtx.nodes[0] instanceof ASTBraceNode)
      argMap.set(0, newCtx.nodes[0]);
    else
      argMap.set(0, new ASTBraceNode({ ...span }, newCtx.nodes));
    argMap.set("name", name);
    const newVoice = new _VoiceNode(span, argMap, ctx, null);
    if (members) {
      ctx.pushNode(newVoice);
      members.push(newVoice);
      return breakAt;
    }
    let voicesNode = null;
    let voicesNodeAt = ctx.nodes.length - 1;
    let textBetween = null;
    ifCombine: for (; voicesNodeAt >= 0; voicesNodeAt--) {
      const n2 = ctx.nodes[voicesNodeAt];
      if (n2 instanceof ASTTextNode) {
        if (ctx.variables.strict)
          break;
        for (let i = n2.sourceSpan.start; i < n2.sourceSpan.end; i++) {
          if (ctx.source[i] === "\n")
            break ifCombine;
        }
        textBetween = n2;
        continue;
      }
      if (n2 instanceof VoicesNode) {
        if (!n2.createdBySugar)
          break;
        voicesNode = n2;
      } else if (n2 instanceof _VoiceNode) {
        const args = /* @__PURE__ */ new Map();
        args.set(0, n2);
        voicesNode = new VoicesNode({
          start: n2.sourceSpan.start,
          end: n2.sourceSpan.end
        }, args, ctx, null);
        voicesNode.createdBySugar = true;
      }
      break;
    }
    if (voicesNode) {
      ctx.nodes[voicesNodeAt] = voicesNode;
      voicesNode.addVoice(newVoice);
      if (textBetween) {
        ctx.nodes.length = voicesNodeAt + 1;
        ctx.diagnostics.push(new WarningDiagnostic("W_VOICES_TEXT_BETWEEN", `\u4E24\u4E2A @voice \u4E4B\u95F4\u6709\u672A\u77E5\u6587\u672C\u3002\u5F53\u524D\u5904\u4E8E\u975E strict \u6A21\u5F0F\uFF0C\u4F1A\u5FFD\u7565\u8BE5\u5185\u5BB9\u3001\u5408\u5E76\u4E3A\u4E00\u4E2A @voices`, textBetween.sourceSpan));
      }
    } else
      ctx.pushNode(newVoice);
    return breakAt;
  }
  content;
  // 声部内容
  name;
  // 声部名称
  size;
  // 声部的字体大小
  font;
  lyricGap;
  // 旋律下沿到首行歌词的额外间距
  lyricRowGap;
  // 相邻歌词行的额外间距
  lyrics;
  /** 与 lyrics 逐行对应的词元源码区间，随歌词一并解析得出；没有源码的行为 undefined */
  lyricSpans = [];
  get children() {
    return [this.content];
  }
  lyricTokenSpan(row, index) {
    return this.lyricSpans[row]?.[index];
  }
  /**
   * voice 的音符内容仍按普通 sequence 进入全局时间列
   * 此处按需建立歌词作用域，并在内容前创建声部名对象
   */
  loweringEnter(ctx) {
    const parent = this.parent;
    const nameHost = new VoiceNameTemporal(this, parent instanceof VoicesNode && parent.voices.length > 1 ? parent : 0);
    if (this.lyrics.length > 0) {
      const group = {
        nameHost,
        nodes: [],
        frames: [],
        // 歌词只配给本声部所在轨：@stack 分支与嵌套 @voices 不抢占歌词槽
        onTemporal(node) {
          if (node !== nameHost && node.visual && node.track === nameHost.track)
            group.nodes.push(node);
        },
        onAttachment(attachment) {
          if (isLayoutAttachment(attachment) && attachment.layer === "background")
            group.frames.push(attachment);
        }
      };
      ctx.beginLoweringGroup(this, group);
    }
    return [nameHost];
  }
  loweringExit(ctx) {
    if (this.lyrics.length > 0) {
      const { nameHost, nodes, frames } = ctx.endLoweringGroup(this);
      if (nodes.length) {
        const own = frames.filter((frame) => frame.endPoints?.some((node) => node.track === nameHost.track));
        ctx.addAttachment(new VoiceLyricsAttachment(nameHost, nodes, own));
      }
    }
    return [];
  }
  constructor(span, args, ctx, parent = null, call) {
    super(span, parent);
    this.size = ctx.variables.fontsize;
    let lyricGap, lyricRowGap;
    [this.content, this.name, lyricGap, lyricRowGap] = this.getArgValue(args, ctx);
    this.content.parent = this;
    this.font = ctx.variables.font;
    this.lyricGap = ctx.length2px(lyricGap);
    this.lyricRowGap = ctx.length2px(lyricRowGap);
    args.delete(0);
    args.delete("name");
    args.delete(1);
    args.delete("lyricgap");
    args.delete("lyricrowgap");
    this.lyrics = [];
    for (const [key, value] of args) {
      if (typeof value === "string") {
        this.addLyric(key, value, call?.args[key]?.valueSpan ?? null, ctx);
        continue;
      }
      const arg = value;
      const name = arg.nameSpan ? ctx.source.slice(arg.nameSpan.start, arg.nameSpan.end) : key;
      const before = ctx.diagnostics.length;
      const lyric = ctx.parseArgWithType(arg.valueSpan, "string");
      if (lyric === null) {
        if (ctx.diagnostics.length === before)
          ctx.diagnostics.push(new WarningDiagnostic("W_VOICE_INVALID_LYRIC", typeof name === "string" ? '@voice \u7684\u6B4C\u8BCD "{name}" \u89E3\u6790\u5931\u8D25\uFF0C\u5C06\u88AB\u5FFD\u7565' : "@voice \u7684\u6B4C\u8BCD\u89E3\u6790\u5931\u8D25\uFF0C\u5C06\u88AB\u5FFD\u7565", arg.valueSpan, { name }));
      } else
        this.addLyric(name, lyric, arg.valueSpan, ctx);
    }
  }
  addLyric(name, lyric, span = null, ctx = null) {
    if (typeof name === "number")
      name = "";
    const sourceMap = ctx && span ? lyricSourceMap(ctx.source, lyric, span) : void 0;
    const spans = [];
    const tokens = parseLyric(lyric, Array.isArray(sourceMap) ? sourceMap : void 0, spans);
    if (tokens.length === 0 && ctx && span) {
      ctx.diagnostics.push(new WarningDiagnostic("W_EMPTY_LYRIC", name ? '@voice \u7684\u6B4C\u8BCD "{name}" \u662F\u7A7A\u7684' : "@voice \u7684\u6B4C\u8BCD\u662F\u7A7A\u7684", span, { name }));
    }
    this.lyricSpans[this.lyrics.length] = sourceMap && (Array.isArray(sourceMap) ? spans : tokens.map(() => ({ ...sourceMap })));
    this.lyrics.push({ name, tokens });
    if (span) {
      for (let node = this; node; node = node.parent) {
        node.sourceSpan.start = Math.min(span.start, node.sourceSpan.start);
        node.sourceSpan.end = Math.max(span.end, node.sourceSpan.end);
      }
    }
  }
  toString(source) {
    const parameters = [`${this.content.toString(source)},${quoteSourceString(this.name)}`];
    for (const lyric of this.lyrics) {
      const text = serializeLyric(lyric.tokens);
      parameters.push(lyric.name ? `${lyric.name}=${text}` : text);
    }
    if (this.lyrics.length > 0)
      parameters.push(`lyricGap=${this.lyricGap}px`, `lyricRowGap=${this.lyricRowGap}px`);
    return `@voice(
	${parameters.join(",\n	")}
)`;
  }
};
var VoiceNameTemporal = class extends TemporalNodeBase {
  ast;
  brace;
  mergeKey = MERGE_KEY_VOICE;
  /** 名称右侧为大括号预留的空间，由声部组随字号计算或直接指定宽度，0 表示不需要 */
  constructor(ast, brace) {
    super();
    this.ast = ast;
    this.brace = brace;
    if (!ast.name && typeof brace === "number" && brace <= 0 && !ast.lyrics.some((lyric) => lyric.name)) {
      this.prepareLayout = void 0;
    }
  }
  prepareLayout(host, context) {
    const { box } = host;
    const size = sizeOf(this);
    const name = host.data = this.ast.name ? prepareRichLine(this.ast.name, voiceNameStyle(size, this.ast.font), context.textMeasurer) : null;
    let labelWidth = name?.w ?? 0;
    if (this.ast.lyrics.length) {
      for (const label of lyricLabels(this, context).names) {
        if (label)
          labelWidth = Math.max(labelWidth, label.w);
      }
    }
    const braceSpace = typeof this.brace === "number" ? this.brace : this.brace.braceSpaceAt(this.track.scale);
    const rightSpace = braceSpace > 0 ? braceSpace : labelWidth > 0 ? size * NAME_GAP_RATIO : 0;
    box.w = labelWidth + rightSpace;
    box.h = name?.h ?? 0;
    box.anchor = labelWidth;
    box.visualAxis = box.h / 2;
    host.springConfig.alpha_R = 0.45;
  }
  paint({ box, data: name }, painter) {
    if (name)
      paintRichLine(painter, name, box.x + box.anchor, box.y + name.baseline);
  }
};

// node_modules/jpfun/dist/functions/default.js
var defaultFunctions = Object.freeze([
  NoteNode,
  DashNode,
  RestNode,
  BarNode,
  DivNode,
  DotNode,
  TupletNode,
  TremoloNode,
  // 装饰性
  VoiceNode,
  VoicesNode,
  // 歌词和声部
  BrNode,
  PageNode,
  HeadNode,
  // 换行、页面与谱头
  StackNode,
  // 时间同步
  UpNode,
  DownNode,
  ArpeggioNode,
  GraceNode,
  SlideNode,
  // 倚音与滑入滑出
  TieNode,
  BeamNode,
  GlissNode,
  DynNode,
  TempoCurveNode,
  BoxNode,
  VoltaNode,
  OttavaNode,
  AdjustNode,
  // 手工微调
  SetNode,
  KeyNode,
  MeterNode,
  TempoNode,
  ProgramNode,
  // 设置
  FunFunction,
  IfFunction,
  // 函数与条件
  TextNode,
  SymbolNode
]);
for (const fn of defaultFunctions) {
  deepFreeze(fn.def);
  Object.freeze(fn);
}

// node_modules/jpfun/dist/layout/default.js
function createLayoutResources(functionClasses, options = {}) {
  const handlers = /* @__PURE__ */ new Map();
  const uniqueClasses = new Set(functionClasses);
  for (const functionClass of uniqueClasses) {
    const handler = functionClass.layoutDecorationHandler;
    const def = functionClass.def;
    if (handler && def)
      handlers.set(functionAddonKey(primaryName(def)), handler);
  }
  return {
    textMeasurer: options.textMeasurer ?? defaultTextMeasurer,
    decorationHandlers: handlers
  };
}

// node_modules/jpfun/dist/render/translate.js
var TranslatingPainter = class {
  target;
  dx;
  dy;
  constructor(target, dx, dy) {
    this.target = target;
    this.dx = dx;
    this.dy = dy;
  }
  beginGroup(group) {
    this.target.beginGroup?.(group);
  }
  endGroup() {
    this.target.endGroup?.();
  }
  drawText(text, x, y, style) {
    this.target.drawText(text, x + this.dx, y + this.dy, style);
  }
  drawLine(x1, y1, x2, y2, style) {
    this.target.drawLine(x1 + this.dx, y1 + this.dy, x2 + this.dx, y2 + this.dy, style);
  }
  drawRect(x, y, w, h, style) {
    this.target.drawRect(x + this.dx, y + this.dy, w, h, style);
  }
  drawCircle(cx, cy, r, style) {
    this.target.drawCircle(cx + this.dx, cy + this.dy, r, style);
  }
  drawPath(commands, style, transform) {
    this.target.drawPath(commands, style, {
      x: (transform?.x ?? 0) + this.dx,
      y: (transform?.y ?? 0) + this.dy,
      scaleX: transform?.scaleX ?? 1,
      scaleY: transform?.scaleY ?? 1
    });
  }
};

// node_modules/jpfun/dist/layout/motion.js
var motionOf = (fragment) => fragment.motion ??= { x: void 0, y: void 0, bent: false };
function accept(fragment, x, y) {
  const motion = motionOf(fragment);
  if (x !== void 0 && motion.x !== void 0 && x !== motion.x || y !== void 0 && motion.y !== void 0 && y !== motion.y)
    motion.bent = true;
  if (x !== void 0)
    motion.x = nearest(motion.x, x);
  if (y !== void 0)
    motion.y = nearest(motion.y, y);
}
function bend(fragment) {
  motionOf(fragment).bent = true;
}
function draw(fragment) {
  const { binding, line, track, motion } = fragment;
  const { domain } = binding.plan;
  const x = motion?.x ?? 0, y = motion?.y ?? 0;
  fragment.geometry = motion?.bent ? translateGeometry(domain.measure(fragment, { x, y }), 0, 0, line) : translateGeometry(fragment.geometry, domain.left() + x, domain.axisOf(line, track) + y, line);
}
function delivered({ binding, line, geometry }) {
  const { x, y } = offsetOf(binding.attachment);
  return x || y ? translateGeometry(geometry, x, y, line) : geometry;
}
function displace(hosts) {
  const depth = ({ node }) => {
    let depth2 = 0;
    for (let at = node.foldedInto; at; at = at.foldedInto)
      depth2++;
    return depth2;
  };
  for (const host of hosts.length > 1 ? [...hosts].sort((a, b) => depth(a) - depth(b)) : hosts) {
    const { x, y } = offsetOf(host.node);
    host.box.x += x;
    host.box.y += y;
    placeMembers(host);
  }
}
function shiftRegions(regions, dx, dy) {
  return dx || dy ? regions.map((region) => shifted(region, dx, dy, region.line)) : regions;
}
function displacementOf(node, until) {
  let x = 0, y = 0;
  for (let at = node; at && at !== until; at = at.foldedInto) {
    if (!at.visual)
      continue;
    const offset = offsetOf(at);
    x += offset.x;
    y += offset.y;
  }
  return { x, y };
}
var nearest = (a, b) => a === void 0 ? b : a > 0 && b > 0 ? Math.min(a, b) : a < 0 && b < 0 ? Math.max(a, b) : 0;
function shifted({ x, y, w, h, sourceSpan }, dx, dy, line) {
  const region = { x: x + dx, y: y + dy, w, h };
  if (line !== void 0)
    region.line = line;
  if (sourceSpan)
    region.sourceSpan = sourceSpan;
  return region;
}
function translateGeometry(geometry, dx, dy, line) {
  return {
    regions: geometry.regions.map((region) => shifted(region, dx, dy, line)),
    // attachment 的绘制大多用闭包保存几何，只能代理 painter
    paint: dx || dy ? (painter) => geometry.paint(new TranslatingPainter(painter, dx, dy)) : geometry.paint.bind(geometry)
  };
}

// node_modules/jpfun/dist/layout/vertical.js
function includeExtent(extent, top, bottom) {
  if (!extent)
    return { top, bottom };
  extent.top = Math.min(extent.top, top);
  extent.bottom = Math.max(extent.bottom, bottom);
  return extent;
}
var Row = class {
  hosts = [];
  cols = [];
  lefts = [];
  spans = false;
  start;
  end = -Infinity;
  top = Infinity;
  bottom = -Infinity;
  local = [];
  group = [];
  occupied = [];
  /** 展开显式依赖后，最后一份贯穿本行的谱表所在的位置 */
  through;
  /** 同一横区间复用相对行轴的上下沿，cut 之前的占用已计入 */
  cached;
  reach;
  /** 横排定稿后记下各主体的原位，后置平移只影响绘制 */
  index() {
    for (const host of this.hosts) {
      const { box, node } = host;
      const { x, y, h } = localBounds(host);
      const top = y - box.visualAxis;
      includeExtent(this, top, top + h);
      if (!node.T.isZero())
        this.start = Math.min(this.start ?? Infinity, box.x);
      this.end = Math.max(this.end, box.x + box.w);
      this.lefts.push(box.x + x);
    }
  }
  /** 按右沿前缀最大、左沿后缀最小二分出可能相交的主体，只在横向查询时建立 */
  reachOf() {
    if (this.reach)
      return this.reach;
    const { hosts, lefts } = this;
    const rightmost = new Float64Array(hosts.length), leftmost = new Float64Array(hosts.length);
    for (let at = 0, max = -Infinity; at < hosts.length; at++)
      rightmost[at] = max = Math.max(max, lefts[at] + localBounds(hosts[at]).w);
    for (let at = hosts.length - 1, min = Infinity; at >= 0; at--)
      leftmost[at] = min = Math.min(min, lefts[at]);
    return this.reach = { rightmost, leftmost };
  }
};
function solveVerticalAxes(rows, rootTrack, rowOf, axes, measure) {
  const offsets = /* @__PURE__ */ new Map();
  const sides = [];
  const solveTrack = (track) => {
    const solved = track.groups.map((group) => {
      const first = sides.length;
      const members = group.members.map(solveTrack);
      return { group, members, first, end: sides.length };
    });
    const row = rows.get(track);
    let extent2 = row?.hosts.length ? { top: row.top, bottom: row.bottom } : null;
    if (row?.local.length)
      extent2 = measure(row.local, row, extent2);
    if (row?.through !== void 0)
      extent2 = includeExtent(extent2, 0, 0);
    if (solved.length)
      extent2 = arrange(solved, row, extent2, track.scale);
    if (row?.group.length) {
      project2(track, 0, true);
      extent2 = measure(row.group, row, extent2);
    }
    if (row && (row.hosts.length || row.occupied.length))
      sides.push(row);
    return extent2;
  };
  const arrange = (solved, own, extent2, scale) => {
    const centered = own ? [own] : [];
    const spanned = own?.spans || own?.through !== void 0;
    const yields = (first, end) => {
      if (spanned)
        return true;
      for (let at = first; at < end; at++)
        if (centered.some((side) => clash(side, sides[at])))
          return true;
      for (let at = first; at < end; at++)
        centered.push(sides[at]);
      return false;
    };
    const apply = ({ group, members }, host) => {
      group.measure(members, host, scale).forEach((placement, i) => {
        if (!placement)
          return;
        const { offset, extent: { top, bottom } } = placement;
        offsets.set(group.members[i], offset);
        extent2 = includeExtent(extent2 ?? { top: 0, bottom: 0 }, offset + top, offset + bottom);
      });
    };
    const outside = [];
    for (const item of solved) {
      if (item.members.every((member) => member === null))
        continue;
      if (item.group.outside || yields(item.first, item.end))
        outside.push(item);
      else
        apply(item);
    }
    for (const item of outside)
      apply(item, extent2 ?? { top: 0, bottom: 0 });
    return extent2;
  };
  const project2 = (track, base, sync) => {
    const row = rowOf(track);
    const axis = row === track ? base : axes.get(row) ?? base;
    if (sync && axis !== (axes.get(track) ?? 0))
      rows.get(track)?.hosts.forEach((host) => placeHost(host, axis));
    axes.set(track, axis);
    for (const group of track.groups) {
      for (const member of group.members)
        project2(member, base + (offsets.get(member) ?? 0), sync);
    }
  };
  const extent = solveTrack(rootTrack);
  if (extent)
    project2(rootTrack, -extent.top, false);
  return { axes, height: extent ? extent.bottom - extent.top : 0 };
}
var clash = (a, b) => a.occupied.some((region) => hits(b, region.x, region.x + region.w) || b.occupied.some((other) => crosses(region.x, region.x + region.w, other.x, other.x + other.w))) || b.occupied.some((region) => hits(a, region.x, region.x + region.w));
var crosses = (left, right, from, to) => Math.min(right, to) - Math.max(left, from) > TOUCH;
var TOUCH = 1e-6;
function hits(row, left, right) {
  const { hosts, lefts } = row;
  if (!hosts.length)
    return false;
  const { rightmost, leftmost } = row.reachOf();
  const end = bound(leftmost, right, false);
  for (let at = bound(rightmost, left, true); at < end; at++) {
    if (crosses(lefts[at], lefts[at] + localBounds(hosts[at]).w, left, right))
      return true;
  }
  return false;
}
function bound(values, value, above) {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = low + high >> 1;
    if (above ? values[middle] > value : values[middle] >= value)
      high = middle;
    else
      low = middle + 1;
  }
  return low;
}

// node_modules/jpfun/dist/layout/measure.js
var ROW = 0;
var TREE = 1;
var LINE = 2;
var NONE = Object.freeze([]);
function createMeasurement(query, notation, displaced, horizontalOnly) {
  const { lineOf } = query;
  const rowOf = notation.rowOf ?? ((track) => track);
  const bindings = /* @__PURE__ */ new Map();
  const reserves = /* @__PURE__ */ new Map();
  const folded = /* @__PURE__ */ new Map();
  const add2 = (index, node, binding) => {
    const list = index.get(node);
    if (!list)
      index.set(node, [binding]);
    else if (list[list.length - 1] !== binding)
      list.push(binding);
  };
  notation.eachAttachment((attachment, painter) => {
    if (bindings.has(attachment))
      throw new Error("Layout attachment is registered twice");
    const binding = { attachment, index: bindings.size, painter, constrained: false };
    bindings.set(attachment, binding);
    const ends = attachment.endPoints ?? NONE;
    if (painter.reserve)
      for (const node of ends)
        add2(reserves, node, binding);
    for (let owner = ends[0]?.foldedInto; owner; owner = owner.foldedInto)
      add2(folded, owner, binding);
  });
  const sequence = [];
  const painterOn = (attachment, line) => {
    const binding = bindings.get(attachment);
    if (!binding?.painter.createGeometry || binding.plan && !binding.plan.fragments.has(line))
      return;
    return binding.painter;
  };
  function prepareDomain(spec, declared = NONE) {
    const { lines, block } = spec;
    const root = rowOf(spec.root);
    const owner = block?.node;
    const views = [];
    for (const view of lines) {
      views[view.index] = view;
      for (const column of view.columns)
        for (const host of column)
          completeSpringConfig(host.springConfig);
    }
    const laneOf = liftInto(root);
    const moving = displaced.length > 0;
    let current;
    let lift;
    const contains = (node) => {
      if (!laneOf(node.track))
        return false;
      for (let child = node; child.foldedInto; child = child.foldedInto) {
        if (child.foldedInto === owner)
          return !child.visual || lines[0].columnOf(child) >= 0;
      }
      return false;
    };
    const viewOf = (line) => {
      const view = views[line];
      if (!view)
        throw new RangeError("Layout attachment reads a line outside its domain");
      return view;
    };
    const rows = [];
    const mark = (map, raw) => {
      for (let lane = laneOf(raw); lane && !map.has(lane); lane = lane.parent) {
        const group = lane.part === lane && lane.parent.groups.find((group2) => group2.members.includes(lane));
        for (const member of group ? group.members : [lane]) {
          if (!map.has(member) && rowOf(member) === member)
            map.set(member, new Row());
        }
      }
    };
    const rowsOf = (line) => {
      if (rows[line])
        return rows[line];
      const view = viewOf(line);
      const map = rows[line] = /* @__PURE__ */ new Map([[root, new Row()]]);
      for (const track of view.trackRuns.keys())
        mark(map, track);
      for (let c = 0; c < view.columns.length; c++)
        for (const host of view.columns[c]) {
          const track = host.node.track, key = rowOf(track);
          const row = map.get(key);
          row.spans ||= key !== track;
          row.hosts.push(host);
          row.cols.push(c);
        }
      return map;
    };
    const rowOn = (line, track) => {
      const map = rowsOf(line);
      if (map.has(track))
        return track;
      let lane = laneOf(track);
      if (!lane)
        throw new Error("Layout attachment reads a track outside its domain");
      while (!map.has(lane))
        lane = lane.parent;
      return lane;
    };
    const container = (line, track) => {
      if (!track.groups.length)
        return false;
      const row = rows[line].get(track);
      if (row.through !== void 0 || row.hosts.some((host) => localBounds(host, true).h > 0))
        return false;
      for (const child of rows[line].keys())
        if (child !== track && child.within(track))
          return true;
      return false;
    };
    const axes = [];
    let tops = [];
    const axisOf = (line, track) => (block ? block.box.y : tops[line] ?? 0) + (axes[line]?.get(track) ?? 0);
    const left = () => block?.box.x ?? 0;
    const visible = (row) => {
      const { track, tier } = current;
      return tier === ROW ? row === track : row.within(track);
    };
    const check = (track) => {
      const row = rowOn(current.line, track);
      if (!visible(row))
        throw new Error("Layout attachment reads a track outside its declared reads");
      return row;
    };
    const outside = () => new Error("Layout attachment depends on an attachment outside its frame");
    function rangeExtents(line, range2, track) {
      const reader = current;
      const view = views[line];
      const scope = track ? check(track) : reader?.track ?? root;
      const exact = (track ? !reader?.containers?.includes(scope) : reader?.tier === ROW) ? scope : void 0;
      const shift = (lift?.x ?? 0) + left();
      const horizontal2 = range2 && "left" in range2 ? range2 : void 0;
      if (horizontal2 && horizontal2.left >= horizontal2.right)
        return void 0;
      const shown = (row) => exact ? row === exact : row.within(scope);
      const limitOf = (row, track2) => track2 === reader?.track ? reader.cut : row.occupied.length;
      const columns = range2 && !horizontal2 ? resolveRange(view, lineOf, range2) : void 0;
      let first = horizontal2 ? horizontal2.left - shift : Infinity;
      let last = horizontal2 ? horizontal2.right - shift : -Infinity;
      let extent;
      const scan = (indexed, row) => {
        const { hosts, cols, lefts } = indexed;
        const show = shown(row);
        if (!show && !columns)
          return;
        const cached = !columns && indexed.cached;
        if (cached && cached.left === first && cached.right === last && cached.cut <= limitOf(indexed, row))
          return;
        let top = Infinity, bottom = -Infinity;
        const reach = horizontal2 && hosts.length && indexed.reachOf();
        const start = columns ? bound(cols, columns.start, false) : reach ? bound(reach.rightmost, first, true) : 0;
        const end = columns ? bound(cols, columns.end, true) : reach ? bound(reach.leftmost, last, false) : hosts.length;
        for (let at = start; at < end; at++) {
          const host = hosts[at], x = lefts[at], { w } = localBounds(host);
          if (horizontal2 && !crosses(x, x + w, first, last))
            continue;
          if (columns) {
            if (x < first)
              first = x;
            if (x + w > last)
              last = x + w;
          }
          if (!show)
            continue;
          const { y, h } = localBounds(host, true);
          const offset = y - host.box.visualAxis;
          top = Math.min(top, offset);
          bottom = Math.max(bottom, offset + h);
        }
        if (!columns)
          indexed.cached = { left: first, right: last, top, bottom, cut: 0 };
        else if (top < Infinity) {
          const axis = axisOf(line, row);
          extent = includeExtent(extent, axis + top, axis + bottom);
        }
      };
      const occupy = (row, track2) => {
        if (!shown(track2))
          return;
        const limit = limitOf(row, track2);
        const cached = columns ? void 0 : row.cached;
        let local = cached;
        for (let at = cached?.cut ?? 0; at < limit; at++) {
          const region = row.occupied[at];
          if (range2 && !crosses(region.x, region.x + region.w, first, last))
            continue;
          local = includeExtent(local, region.y, region.y + region.h);
        }
        if (cached)
          cached.cut = limit;
        if (local && local.top < Infinity) {
          const axis = axisOf(line, track2);
          extent = includeExtent(extent, axis + local.top, axis + local.bottom);
        }
      };
      const map = rows[line];
      if (exact && !columns)
        scan(map.get(exact), exact);
      else
        map.forEach(scan);
      if (exact)
        occupy(map.get(exact), exact);
      else
        map.forEach(occupy);
      return extent && lift?.y ? { top: extent.top + lift.y, bottom: extent.bottom + lift.y } : extent;
    }
    const context = {
      ...query,
      pageOfLine(line) {
        viewOf(line);
        return spec.pageOfLine(line);
      },
      lines: views,
      rowOf: (track, line = current.line) => rowOn(line, track),
      line: -1,
      getVisualAxis: (track) => axisOf(current.line, check(track)) + (lift?.y ?? 0),
      staffExtent(track) {
        check(track);
        const extent = notation.staffExtent(track, context);
        if (extent && moving && !lift)
          accept(current, void 0, 0);
        return extent;
      },
      getRangeExtents: (range2, track) => rangeExtents(current.line, range2, track),
      lineSpan(line, track) {
        const page = context.pageOfLine(line);
        const row = rowOn(line, track);
        if (!views[line].columns.length)
          return { left: page.marginLeft, right: page.width - page.marginRight };
        const own = rows[line].get(row);
        const group = !own.hosts.length && row.parent?.groups.find((group2) => group2.members.includes(row));
        let first = Infinity, right = -Infinity, slot = Infinity, prefix = -Infinity;
        for (const [lane, hosts] of rows[line]) {
          first = Math.min(first, hosts.start ?? Infinity);
          right = Math.max(right, hosts.end);
          if (group && group.members.some((member) => lane.within(member))) {
            slot = Math.min(slot, hosts.start ?? Infinity);
            prefix = Math.max(prefix, hosts.end);
          }
        }
        const x = own.hosts.length ? own.start ?? own.end : slot < Infinity ? slot : prefix > -Infinity ? prefix : first < Infinity ? first : right;
        const origin = left();
        return { left: origin + x, right: Math.max(page.marginLeft, origin + right) };
      },
      regionsOf(dependency) {
        const reader = current;
        const binding = bindings.get(dependency);
        if (!binding)
          throw outside();
        const { plan } = binding;
        if (!plan) {
          if (owner && binding.painter.createGeometry)
            throw outside();
          return void 0;
        }
        const at = plan.domain;
        if (at !== domain && owner && !(at.owner && contains(at.owner)))
          throw outside();
        const fragment = plan.fragments.get(reader.line);
        if (!fragment)
          return void 0;
        if (!(at === domain ? inside(fragment, reader) : visible(rowOn(reader.line, at.owner.track))))
          throw outside();
        if (fragment.order >= reader.order) {
          throw new Error("Layout attachment reads an attachment measured after it; declare it in reads");
        }
        const { regions } = fragment.geometry;
        const theirs = offsetOf(dependency), mine = offsetOf(reader.binding.attachment);
        const dx = theirs.x - mine.x, dy = theirs.y - mine.y;
        if (lift)
          return shiftRegions(regions, dx, dy);
        if (moving || dx || dy || fragment.motion?.bent)
          bend(reader);
        return shiftRegions(regions, at.left(), at.axisOf(fragment.line, fragment.track));
      }
    };
    const domain = {
      owner,
      left,
      axisOf,
      measure(fragment, shift) {
        current = fragment;
        lift = shift;
        context.line = fragment.line;
        try {
          return fragment.binding.painter.createGeometry(context);
        } finally {
          current = lift = void 0;
        }
      }
    };
    const horizontal = [];
    let fresh = bindings.values();
    if (owner) {
      const picked = /* @__PURE__ */ new Set();
      const pick = (binding) => {
        if (binding && (binding.attachment.endPoints ?? NONE).every(contains))
          picked.add(binding);
      };
      for (const attachment of declared)
        pick(bindings.get(attachment));
      for (const binding of folded.get(owner) ?? NONE)
        pick(binding);
      fresh = [...picked].sort((a, b) => a.index - b.index);
    }
    const pending = /* @__PURE__ */ new Map();
    for (const binding of fresh) {
      const { attachment, painter } = binding;
      if (painter.prepareHorizontal && !binding.constrained) {
        horizontal.push(binding);
        binding.constrained = true;
      }
      if (!binding.plan && painter.createGeometry && (owner || !horizontalOnly)) {
        pending.set(binding, painter.reads?.(views, query) ?? attachment.endPoints ?? NONE);
      }
    }
    const order = [];
    const isView = (item) => views[item.index] === item;
    const claim = (binding) => {
      const claimed = binding.plan?.domain;
      if (claimed)
        return claimed === domain || !owner || !!claimed.owner && contains(claimed.owner);
      const items = pending.get(binding);
      if (items === null)
        throw new Error("Layout attachments read each other");
      if (!items)
        return false;
      if (binding.painter.reads) {
        let local = true;
        let spans;
        pending.set(binding, null);
        for (const item of items) {
          if (!item || isView(item))
            continue;
          if (item instanceof TemporalNodeBase) {
            if (owner && !contains(item))
              local = false;
          } else if (isLayoutAttachment(item)) {
            const dep = bindings.get(item);
            if (!dep || dep.painter.createGeometry && !claim(dep))
              local = false;
          } else if (!Number.isInteger(item.line) || !(item.track instanceof Track) || !laneOf(item.track))
            local = false;
          else if (!views[item.line])
            local &&= !owner && item.line === views.length;
          else if (item.through)
            (spans ??= []).push(item);
        }
        pending.set(binding, local && items);
        if (!local && !owner)
          throw new Error("Layout attachment reads an object outside the layout");
        if (!local)
          return false;
        for (const { line, track } of spans ?? NONE) {
          mark(rowsOf(line), track);
          rows[line].get(rowOn(line, track)).through = order.length;
        }
      }
      binding.plan = { domain, fragments: /* @__PURE__ */ new Map() };
      order.push(binding);
      return true;
    };
    for (const binding of pending.keys())
      claim(binding);
    const whole = [];
    for (let i = 0; i < order.length; i++) {
      const binding = order[i];
      project2(binding, i);
      for (const part of binding.plan.fragments.values()) {
        if (part.tier === LINE)
          whole.push(part);
        else {
          const row = rows[part.line].get(part.track);
          (part.tier === ROW ? row.local : row.group).push(part);
        }
      }
    }
    for (const part of whole)
      rows[part.line].get(root).group.push(part);
    prepareHorizontal(spec.window, lines, views, query, horizontal, painterOn);
    function project2(binding, position) {
      const items = pending.get(binding);
      const { fragments } = binding.plan;
      const at = (line, row, tier = ROW) => {
        let part = fragments.get(line);
        if (!part) {
          part = { binding, line, track: row, tier, order: Infinity, cut: 0 };
          fragments.set(line, part);
        } else {
          if (row !== part.track) {
            part.track = rowOf(common(part.track, row));
            tier = Math.max(tier, TREE);
          }
          part.tier = Math.max(part.tier, tier);
        }
        return part;
      };
      let previous, last = -1;
      for (const item of items) {
        if (!item)
          continue;
        if (item instanceof TemporalNodeBase) {
          const line = lineOf(item);
          if (views[line]) {
            const part = at(line, rowOn(line, item.track));
            if (moving && item.visual) {
              const { x, y } = displacementOf(item, owner);
              accept(part, x, y);
            }
          }
          if (binding.painter.reads)
            continue;
          if (previous && line !== last) {
            const start = Math.min(line, last), end = Math.max(line, last);
            const track = (line < last ? item : previous).track;
            if (moving) {
              if (views[start])
                accept(fragments.get(start), 0, void 0);
              if (views[end])
                accept(fragments.get(end), 0, void 0);
            }
            for (let i = start + 1; i < end; i++) {
              const row = rowOn(i, track), group = container(i, row);
              const part = at(i, row, group ? TREE : ROW);
              if (group)
                (part.containers ??= []).push(row);
              if (moving)
                accept(part, 0, void 0);
            }
          }
          previous = item;
          last = line;
        } else if (isLayoutAttachment(item)) {
          const dep = bindings.get(item).plan;
          if (!dep)
            continue;
          for (const part of dep.fragments.values()) {
            if (dep.domain === domain)
              at(part.line, part.track, part.tier);
            else
              at(part.line, rowOn(part.line, dep.domain.owner.track));
          }
        } else if (isView(item)) {
          const line = item.index;
          const map = rowsOf(line);
          const wait = (map.get(root).through ?? -1) > position;
          at(line, root, wait ? LINE : map.size > 1 ? TREE : ROW);
        } else if (views[item.line]) {
          const part = at(item.line, rowOn(item.line, item.track));
          if (moving)
            accept(part, 0, item.through ? 0 : void 0);
        }
      }
    }
    function sizeAll(queue, frame, extent) {
      for (const fragment of queue) {
        fragment.cut = frame.occupied.length;
        fragment.order = sequence.length;
        const { occupancy, regions } = fragment.geometry = domain.measure(fragment);
        sequence.push(fragment);
        for (const region of occupancy ?? regions) {
          frame.occupied.push(region);
          extent = includeExtent(extent, region.y, region.y + region.h);
        }
      }
      return extent;
    }
    function size() {
      const solutions = [];
      for (const { index } of lines)
        for (const row of rowsOf(index).values())
          row.index();
      for (const { index } of lines) {
        axes[index] = /* @__PURE__ */ new Map();
        solutions[index] = solveVerticalAxes(rows[index], root, rowOf, axes[index], sizeAll);
      }
      return {
        solutions,
        blockContent: block && rangeExtents(lines[0].index),
        /** 按各行行顶放置主体，复合体带动成员与子域块 */
        place(lineTops) {
          tops = lineTops;
          for (const { index, trackRuns } of lines)
            for (const [track, run] of trackRuns) {
              const axis = axisOf(index, track);
              for (const host of run)
                placeHost(host, axis);
            }
        }
      };
    }
    return size;
  }
  return {
    /** 准备主体（见 LayoutPrepareContext.prepareHost）：以它为端点的附件按登记顺序为它预留 */
    prepareHost: (host, context, inColumn) => prepareLayoutHost(host, context, query, reserves.get(host.node), inColumn),
    prepareDomain,
    /** 放置之后：施加后置平移，按完成顺序得出每段的最终几何，按登记顺序交付成品；之后不得再放置，否则复合体会把成员同步回布局位置 */
    finish() {
      displace(displaced);
      for (const fragment of sequence)
        draw(fragment);
      return Array.from(bindings.values(), deliver);
    }
  };
}
function deliver({ attachment, plan }) {
  const { kind, layer, sourceSpan } = attachment;
  if (plan?.fragments.size === 1) {
    const { regions, paint } = delivered(plan.fragments.values().next().value);
    return { kind, layer, sourceSpan, regions, paint };
  }
  const drawn = plan ? [...plan.fragments.values()].sort((a, b) => a.line - b.line).map(delivered) : [];
  return {
    kind,
    layer,
    sourceSpan,
    regions: drawn.flatMap((geometry) => geometry.regions),
    paint(painter) {
      for (const geometry of drawn)
        geometry.paint(painter);
    }
  };
}
function common(left, right) {
  let lane = left;
  while (!right.within(lane))
    lane = lane.parent;
  return lane;
}
var inside = (inner, outer) => outer.tier === ROW ? inner.tier === ROW && inner.track === outer.track : inner.track.within(outer.track);

// node_modules/jpfun/dist/layout/notation.js
function bindNotation(lowering, context, factory) {
  const notation = factory?.(lowering, context) ?? {};
  const { sameRow } = notation;
  const rows = sameRow ? /* @__PURE__ */ new Map() : void 0;
  const rowOf = (track) => {
    let row = rows.get(track);
    if (!row) {
      const { parent } = track;
      const merged = parent?.groups.some((group) => group.members.includes(track)) && sameRow(track);
      rows.set(track, row = merged ? rowOf(parent) : track);
    }
    return row;
  };
  return {
    staffExtent: (track, context2) => notation.staffExtent?.(track, context2),
    /** 横纵排共用的同行归并。缺省各轨各成一行，横排可跳过包络轨 */
    rowOf: sameRow ? rowOf : void 0,
    /** 依登记顺序给出本轮要测量的附件与画法：记谱法自有的、文档的、叠在上方的 */
    eachAttachment(visit) {
      for (const attachment of notation.attachments ?? [])
        visit(attachment, attachment);
      for (const attachment of lowering.attachments) {
        if (isLayoutAttachment(attachment))
          visit(attachment, notation.relation?.(attachment) ?? attachment);
      }
      for (const attachment of notation.overlays ?? [])
        visit(attachment, attachment);
    },
    /** 只为可见节点建主体，它们都实现了 prepareLayout；null 见 Notation.host */
    hostPainter: (node) => {
      const painter = notation.host?.(node);
      return painter === void 0 ? node : painter;
    }
  };
}

// node_modules/jpfun/dist/layout/subdomain.js
var BLOCK = Object.freeze({ prepareLayout() {
} });
function createSubdomains(notation, measurement, prepare, solver) {
  return function layout(context, owner, columns, root, declared) {
    const members = columns.flat();
    const window = {};
    const line = prepareHorizontalLine(columns, context.lineOf(members[0].node), notation.rowOf, window, true);
    const { view } = line;
    for (const member of members)
      prepare(member, true);
    const block = createHost(owner, BLOCK);
    const pageOfLine = () => ({ ...DEFAULT_PAGE_CONFIG, width: block.box.x + block.box.w, marginLeft: block.box.x, marginRight: 0 });
    const size = measurement.prepareDomain({ lines: [view], window, root, block, pageOfLine }, declared);
    const solved = line.layout(Infinity, solver);
    let left = Infinity;
    let right = -Infinity;
    for (const column of solved) {
      for (const { box, WL, WR } of column) {
        left = Math.min(left, box.x + box.anchor - WL);
        right = Math.max(right, box.x + box.anchor + WR);
      }
    }
    left -= solved.walls.left;
    right += solved.walls.right;
    for (const member of members)
      member.box.x -= left;
    for (const then of solved.finish)
      then();
    for (const member of members)
      placeHost(member, 0);
    block.box.w = right - left;
    const { solutions, blockContent } = size();
    const { axes, height } = solutions[view.index];
    block.box.h = height;
    block.box.visualAxis = axes.get(root);
    block.members = members.map((host) => ({ host, x: host.box.x, y: axes.get(host.node.track) - host.box.visualAxis }));
    settleBox(block, blockContent);
    return block;
  };
}

// node_modules/jpfun/dist/layout/engine.js
function settleAt({ box }, to) {
  box.x = to.box.x + to.box.anchor;
  box.y = to.box.y + to.box.visualAxis;
}
function layoutDocument(result, resources, options = {}) {
  const { lines, lineOf } = splitLayoutLines(result);
  const hosts = /* @__PURE__ */ new Map();
  const diagnostics = [...result.diagnostics];
  const query = {
    textMeasurer: resources.textMeasurer,
    decorationHandlers: resources.decorationHandlers,
    lineOf,
    hostOf(node) {
      const host = hosts.get(node);
      if (!host || !isSettled(host))
        throw new Error(`Layout host requested for unprepared node "${node.kind}"`);
      return host;
    },
    scratch: createScratch()
  };
  const notation = bindNotation(result, query, options.notation);
  const { hostPainter, rowOf } = notation;
  const displaced = [];
  const absent = [];
  const create = (node) => {
    const host = createHost(node, hostPainter(node) ?? ABSENT);
    hosts.set(node, host);
    if (host.painter === ABSENT)
      absent.push(host);
    else {
      const { x, y } = offsetOf(node);
      if (x || y)
        displaced.push(host);
    }
    return host;
  };
  const placed = (host) => host.painter !== ABSENT;
  const adopted = [];
  const adopt = (node) => {
    if (!node.visual)
      throw new Error(`Layout host requested for invisible node "${node.kind}"`);
    lineOf(node);
    const host = create(node);
    adopted.push(host);
    return host;
  };
  const prepare = (host, inColumn) => {
    if (hosts.get(host.node) !== host)
      throw new Error("Layout host is not created by this layout");
    return measurement.prepareHost(host, context, inColumn);
  };
  const context = {
    ...query,
    hostOf: (node) => hosts.get(node) ?? adopt(node),
    prepareHost: (host) => prepare(host),
    layoutSubdomain: (owner, columns, root, attachments2) => subdomain(context, owner, columns, root, attachments2)
  };
  const measurement = createMeasurement(query, notation, displaced, !!options.horizontalOnly);
  const subdomain = createSubdomains(notation, measurement, prepare, options.solver);
  const lineColumns = lines.map((line) => line.columns.map((column) => column.map(create)));
  if (absent.length)
    for (const [i, columns] of lineColumns.entries())
      lineColumns[i] = columns.map((column) => column.filter(placed)).filter((column) => column.length);
  for (const host of absent)
    measurement.prepareHost(host, context);
  const window = {};
  const horizontal = lineColumns.map((columns, index) => prepareHorizontalLine(columns, index, rowOf, window));
  const views = horizontal.map((line) => line.view);
  const lineHosts = [];
  const visible = [];
  for (const view of views) {
    const hosts2 = [];
    for (const column of view.columns) {
      for (const host of column) {
        measurement.prepareHost(host, context, true);
        hosts2.push(host);
        visible.push(host);
      }
    }
    lineHosts.push(hosts2);
  }
  for (const host of adopted)
    if (!isSettled(host))
      hosts.delete(host.node);
  const size = measurement.prepareDomain({ lines: views, window, root: result.rootTrack, pageOfLine: (i) => lines[i].config });
  const finish = [];
  if (options.horizontalOnly === "natural") {
    for (const line of horizontal)
      finish.push(...line.layout(Infinity, options.solver).finish);
  } else {
    for (let start = 0, end; start < lines.length; start = end) {
      for (end = start + 1; end < lines.length && !lines[end].pageStart; end++)
        ;
      const page = lines[start].config;
      const width = page.width - page.marginLeft - page.marginRight;
      const regions = horizontal.slice(start, end).map((line) => line.layout(width, options.solver, page.fillRatio));
      alignHorizontalBars(views.slice(start, end), regions, width);
      for (let i = start; i < end; i++) {
        for (const host of lineHosts[i])
          host.box.x += page.marginLeft;
      }
      for (const region of regions)
        finish.push(...region.finish);
    }
  }
  for (const then of finish)
    then();
  for (const host of visible)
    placeHost(host, 0);
  const follow = () => absent.length && lines.forEach((line) => {
    let pending = [], last;
    for (const host of line.columns.flat().map((node) => hosts.get(node))) {
      if (!placed(host))
        pending.push(host);
      else {
        for (const absent2 of pending)
          settleAt(absent2, host);
        pending = [];
        last = host;
      }
    }
    if (last)
      for (const absent2 of pending)
        settleAt(absent2, last);
  });
  follow();
  if (options.horizontalOnly) {
    return {
      diagnostics,
      hostOf: hosts.get.bind(hosts),
      hosts: visible,
      attachments: [],
      bounds: { x: 0, y: 0, w: 0, h: 0 },
      lineCount: lines.length,
      lineOf,
      pages: []
    };
  }
  const gapOf = (i, { axes }) => {
    let top2 = Infinity;
    for (const [track, run] of views[i].trackRuns) {
      const axis = axes.get(track) ?? 0;
      for (const { node } of run)
        top2 = Math.min(top2, axis - sizeOf(node) / 2);
    }
    const { gap = 0, minGap = 0 } = lines[i].breakBefore ?? {};
    return Math.max(gap - (top2 < Infinity ? Math.max(0, top2) : 0), Math.min(gap, minGap));
  };
  const { solutions, place } = size();
  let paginated;
  try {
    paginated = paginateLayoutLines(lines, (i) => ({ height: solutions[i].height, gap: gapOf(i, solutions[i]) }));
  } catch (error) {
    if (!(error instanceof PageLayoutError))
      throw error;
    let start = Infinity;
    let end = -Infinity;
    for (const { node } of lineHosts[error.line] ?? []) {
      start = Math.min(start, node.ast.sourceSpan.start);
      end = Math.max(end, node.ast.sourceSpan.end);
    }
    const span = Number.isFinite(start) ? { start, end } : lines[error.line].pageStart?.sourceSpan ?? result.columns.find((column) => lineOf(column[0]) === error.line)[0].ast.sourceSpan;
    throw Diagnostic.error.PageOverflow(error.requiredHeight, error.availableHeight, span);
  }
  const { pages, lineTops } = paginated;
  place(lineTops);
  const attachments = measurement.finish();
  follow();
  const pageNumbers = placePageNumbers(lines, pages, resources.textMeasurer);
  if (pageNumbers)
    attachments.push(pageNumbers);
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const include = (x, y, w, h) => {
    if (x < left)
      left = x;
    if (y < top)
      top = y;
    if (x + w > right)
      right = x + w;
    if (y + h > bottom)
      bottom = y + h;
  };
  for (const { bounds: { x, y, w, h } } of pages)
    include(x, y, w, h);
  for (const host of visible) {
    const { x, y, w, h } = localBounds(host);
    include(host.box.x + x, host.box.y + y, w, h);
  }
  for (const attachment of attachments)
    for (const { x, y, w, h } of attachment.regions)
      include(x, y, w, h);
  const bounds = left < Infinity ? { x: left, y: top, w: right - left, h: bottom - top } : { x: 0, y: 0, w: 0, h: 0 };
  return {
    diagnostics,
    hostOf: hosts.get.bind(hosts),
    hosts: visible,
    attachments,
    bounds,
    lineCount: lines.length,
    lineOf,
    pages
  };
}

// node_modules/jpfun/dist/pipeline.js
function lowerScore(source, { functions = defaultFunctions, variables } = {}) {
  const { maskedSource, lineStarts } = preprocessSource(source);
  const parser = new ParserContext({ source: maskedSource, variables });
  parser.registerFunctions(functions);
  const span = { start: 0, end: source.length };
  return Diagnostic.capture(parser.diagnostics, () => {
    const ast = new ASTBraceNode(span, parser.parse());
    return {
      lineStarts,
      maskedSource,
      diagnostics: parser.diagnostics,
      ast,
      lowering: new LoweringContext().lowerDocument(ast, parser.diagnostics)
    };
  }, span);
}
function compileScore(source, { functions = defaultFunctions, variables, textMeasurer, ...layoutOptions } = {}) {
  const result = lowerScore(source, { functions, variables });
  const context = createLayoutResources(functions, { textMeasurer });
  return {
    ...result,
    layout: Diagnostic.capture(result.diagnostics, () => layoutDocument(result.lowering, context, layoutOptions), result.ast.sourceSpan)
  };
}

// node_modules/jpfun/dist/playback/types.js
function isPlaybackRelation(attachment) {
  return typeof attachment.applyPlayback === "function";
}

// node_modules/jpfun/dist/playback/time.js
function tempoPoint(at, value, sourceSpan) {
  const point2 = { at, value, sourceSpan };
  sampleTempo(point2, 0);
  return point2;
}
function sampleTempo({ value, sourceSpan }, qn) {
  const sample = typeof value === "number" ? { bpm: value, seconds: qn * 60 / value } : value(qn);
  if (!Number.isFinite(sample.bpm) || sample.bpm <= 0 || !Number.isFinite(sample.seconds) || (qn === 0 ? sample.seconds !== 0 : sample.seconds <= 0)) {
    throw new ErrorDiagnostic("E_PLAYBACK_BPM", "\u65F6\u949F\u987B\u8FD4\u56DE\u6709\u9650\u6B63\u901F\u5EA6\u548C\u4ECE\u96F6\u9012\u589E\u7684\u7D2F\u8BA1\u79D2\u6570", sourceSpan);
  }
  return sample;
}
var initial = { at: new Fraction(), value: DEFAULT_BPM, sourceSpan: { start: 0, end: 0 } };
function project(points, route, end, visit) {
  for (const [index, { performance, score }] of route.entries()) {
    const stop = route[index + 1]?.performance ?? end;
    const shift = performance.clone().sub(score);
    let next = nextIndex(points, score);
    visit(points[next - 1], performance, shift);
    for (; next < points.length; next++) {
      const point2 = points[next];
      const at = point2.at.clone().add(shift);
      if (stop && at.compare(stop) >= 0)
        break;
      visit(point2, at);
    }
  }
}
function emitChanges(score, route, end, trackIds, events) {
  let signature2;
  project(score.signatures.points, route, end, (point2, at) => {
    const value = point2?.value;
    if (!value || signature2?.numerator === value.numerator && signature2.denominator === value.denominator)
      return;
    signature2 = value;
    events.push({ kind: "time-signature", at: at.clone(), ...value });
  });
  for (const [track, id] of trackIds) {
    let program;
    project(score.lane(track).programs.points, route, end, (point2, at) => {
      if (!point2 || point2.value === program)
        return;
      program = point2.value;
      events.push({ kind: "program-change", at: at.clone(), track: id, program });
    });
  }
}
function projectTempo(points, route, end, edits) {
  const line = new Timeline();
  const groups = [];
  project(points, route, end, (point2 = initial, at, shift) => {
    const segment = { at, value: point2.value, sourceSpan: point2.sourceSpan, origin: shift && point2.at.clone().add(shift) };
    if (!edits.length)
      return line.set(segment);
    if (shift || !point2.continuation)
      groups.push([]);
    groups.at(-1).push(segment);
  });
  for (const group of [...groups, ...edits].sort((a, b) => a[0].at.compare(b[0].at))) {
    for (const point2 of group) {
      if (end && !point2.at.isZero() && point2.at.compare(end) >= 0)
        break;
      line.set(point2);
    }
  }
  const last = line.points.at(-1);
  if (end && typeof last.value === "function")
    line.set({ at: end, value: tempoAt(last, end).bpm, sourceSpan: last.sourceSpan });
  return line.points;
}
function tempoAt(segment = initial, at, scale) {
  if (typeof segment.value === "number")
    return { bpm: segment.value * (scale ?? 1) };
  const offset = at.clone().sub(segment.origin ?? segment.at).toNumber();
  const start = sampleTempo(segment, offset);
  if (scale === void 0)
    return start;
  return {
    bpm: start.bpm * scale,
    clock(qn) {
      const point2 = sampleTempo(segment, offset + qn);
      return { bpm: point2.bpm * scale, seconds: (point2.seconds - start.seconds) / scale };
    }
  };
}
function compileTempo(scoreTempo, route, flowEnd, edits = [], scales = []) {
  const bases = projectTempo(scoreTempo, route, flowEnd, edits);
  const boundaries = scales.length ? [...bases, ...scales].sort((a, b) => a.at.compare(b.at)) : bases;
  const tempoMap = [];
  const states = [];
  const active = /* @__PURE__ */ new Map();
  const scale = new Fraction(1);
  let base = initial;
  let lastAt = new Fraction();
  for (const [i, change] of boundaries.entries()) {
    const { at } = change;
    if ("value" in change)
      base = change;
    else {
      const before = active.get(change.factor) ?? 0;
      const after = before + change.delta;
      active.set(change.factor, after);
      if (before === 0 && after > 0)
        scale.mul(change.factor);
      else if (before > 0 && after === 0)
        scale.div(change.factor);
    }
    if (boundaries[i + 1]?.at.equals(at))
      continue;
    const previous = states.at(-1);
    if (previous?.base === base && scale.equals(previous.factor))
      continue;
    states.push({ at, base, factor: scale.equals(1) ? Fraction.ONE : scale.clone() });
    const last = tempoMap.at(-1);
    const segment = tempoAt(base, at, scale.toNumber());
    if (!Number.isFinite(segment.bpm) || segment.bpm <= 0) {
      throw new ErrorDiagnostic("E_PLAYBACK_BPM", "\u6709\u6548\u901F\u5EA6\u5FC5\u987B\u4E3A\u6709\u9650\u6B63\u6570", base.sourceSpan);
    }
    if (last && !last.clock && !segment.clock && last.bpm === segment.bpm)
      continue;
    const seconds = last ? read(last, at.clone().sub(lastAt).toNumber()).seconds : 0;
    if (last && (!Number.isFinite(seconds) || seconds <= last.seconds)) {
      throw new ErrorDiagnostic("E_PLAYBACK_BPM", "\u65F6\u949F\u7684\u7D2F\u8BA1\u79D2\u6570\u5FC5\u987B\u4E25\u683C\u9012\u589E", previous.base.sourceSpan);
    }
    tempoMap.push({ performance: at.toNumber(), seconds, ...segment });
    lastAt = at;
  }
  function stateAt(time) {
    const at = time.compare(0) < 0 ? new Fraction() : time;
    const { base: base2, factor } = states[nextIndex(states, at) - 1];
    const { bpm } = tempoAt(base2, at);
    return {
      bpm,
      get bpmScale() {
        return factor.clone();
      },
      effectiveBpm: bpm * factor.toNumber()
    };
  }
  return { tempoMap, stateAt };
}
var DEFAULT_TEMPO = Object.freeze({ performance: 0, seconds: 0, bpm: DEFAULT_BPM });
function clockFrom(points, at) {
  const { tempoMap } = compileTempo(points, [{ performance: new Fraction(), score: at }]);
  return (qn) => readAt2(tempoMap, qn);
}
function read(point2, qn) {
  const sample = point2.clock?.(qn);
  return {
    bpm: sample?.bpm ?? point2.bpm,
    seconds: point2.seconds + (sample?.seconds ?? qn * 60 / point2.bpm)
  };
}
function readAt2(tempoMap, performanceTime) {
  const target = Math.max(0, performanceTime);
  const point2 = stepAt(tempoMap, (item) => item.performance <= target) ?? DEFAULT_TEMPO;
  return read(point2, target - point2.performance);
}
function performanceTimeToSeconds(tempoMap, performanceTime) {
  return readAt2(tempoMap, performanceTime).seconds;
}

// node_modules/jpfun/dist/playback/state.js
var TrackState = class {
  parent;
  velocities = new Timeline();
  programs = new Timeline();
  shifts = new Timeline();
  constructor(parent) {
    this.parent = parent;
  }
  velocity(at) {
    const value = this.velocities.at(at)?.value ?? this.parent?.velocity(at) ?? DEFAULT_VELOCITY;
    return typeof value === "number" ? value : value(at.clone());
  }
  program(at) {
    return this.programs.at(at)?.value ?? this.parent?.program(at) ?? DEFAULT_PROGRAM;
  }
};
var ScoreTimelines = class {
  root;
  tempo = new Timeline();
  signatures = new Timeline();
  tracks = /* @__PURE__ */ new Map();
  edit;
  #elapsed;
  constructor(root) {
    this.root = root;
    this.fork(root, new Fraction());
  }
  lane(track) {
    let lane = this.tracks.get(track);
    if (!lane) {
      lane = new TrackState(track.parent ? this.lane(track.parent) : void 0);
      this.tracks.set(track, lane);
    }
    return lane;
  }
  /** 只继承分叉处的实际值，保留已为子轨预写的点 */
  fork(track, at) {
    const lane = this.lane(track);
    lane.velocities.start({ at, value: lane.velocity(at) });
    lane.programs.start({ at, value: lane.program(at) });
  }
  /** 先按谱面建立状态，再由各次演奏访问读取 */
  resolve(lowering, diagnostics, visit) {
    const after = /* @__PURE__ */ new Map();
    const absolute = [];
    function edit(anchor, apply, span) {
      if (anchor instanceof Fraction) {
        span ??= { start: 0, end: 0 };
        absolute.push({ t: checkWriteTime(anchor, span).clone(), apply, span });
        return;
      }
      const edits = after.get(anchor) ?? [];
      edits.push({ apply, span: span ?? anchor.ast.sourceSpan });
      after.set(anchor, edits);
    }
    const { timeOrder, forks, attachments } = lowering;
    const time = { edit, diagnostics };
    const setups = new Set(attachments.map((item) => item.playbackSetup));
    for (const setup of setups)
      setup?.(lowering, time);
    const velocities = [];
    const resolveNode = (node) => {
      const children = forks.get(node);
      if (children)
        for (const child of children)
          this.fork(child, node.t);
      const { track } = node.rootHost;
      node.onPlaybackState?.(this.bind(node.t, track, node.ast.sourceSpan));
      velocities[node.order] = this.lane(track).velocity(node.t);
      const edits = after.get(node);
      if (edits)
        for (const { apply, span } of edits)
          apply(this.bind(node.t, track, span));
      visit(node);
    };
    let index = 0;
    for (const { t, apply, span } of absolute.sort((a, b) => a.t.compare(b.t))) {
      while (index < timeOrder.length && timeOrder[index].t.compare(t) <= 0)
        resolveNode(timeOrder[index++]);
      apply(this.bind(t, this.root, span));
    }
    for (; index < timeOrder.length; index++)
      resolveNode(timeOrder[index]);
    const hasClock = this.tempo.points.some((point2) => typeof point2.value === "function");
    return (node) => {
      const velocity = velocities[node.order];
      const state = new PlaybackState(this, node.t, node.rootHost.track);
      if (hasClock || velocity === void 0)
        return this.read(state, velocity);
      const { bpm, seconds } = this.sampleClock(node.t);
      const { timeSignature, program, pitchShift } = state;
      return Object.freeze({ bpm, seconds, timeSignature, velocity, program, pitchShift });
    };
  }
  bind(at, track, span) {
    this.edit = { at, span };
    return new PlaybackState(this, at, track);
  }
  writeTime(at) {
    return checkWriteTime(at, this.edit.span, this.edit.at);
  }
  setBpm(at, value) {
    const { span, firstBpm } = this.edit;
    const point2 = tempoPoint(this.writeTime(at), value, span);
    const continuation = !!firstBpm && at.compare(firstBpm) > 0;
    this.tempo.set({ ...point2, continuation });
    this.#elapsed = void 0;
    if (!continuation)
      this.edit.firstBpm = at;
  }
  /** 读取累计秒数时构建谱面时钟，连续查询共用同一份积分 */
  sampleClock(at) {
    this.#elapsed ??= clockFrom(this.tempo.points, new Fraction());
    return this.#elapsed(at.toNumber());
  }
  /** 同一轨道的原始折点，供区间叠加和播放路线投影使用 */
  timeline(track = this.root) {
    const lane = this.lane(track);
    return {
      bpm: this.tempo.points,
      timeSignature: this.signatures.points,
      velocity: lane.velocities.points,
      program: lane.programs.points,
      pitchShift: lane.shifts.points
    };
  }
  stateAt(time, track = this.root) {
    return this.read(new PlaybackState(this, time.clone(), track));
  }
  /** 只读查询按需取值，读移调时无需执行力度函数或时钟 */
  read(state, onsetVelocity) {
    return {
      get bpm() {
        return state.bpm;
      },
      get seconds() {
        return state.seconds;
      },
      get timeSignature() {
        return state.timeSignature;
      },
      get velocity() {
        return onsetVelocity ?? state.velocity;
      },
      get program() {
        return state.program;
      },
      get pitchShift() {
        return state.pitchShift;
      }
    };
  }
};
var PlaybackState = class _PlaybackState {
  score;
  at;
  track;
  lane;
  constructor(score, at, track) {
    this.score = score;
    this.at = at;
    this.track = track;
    this.lane = score.lane(track);
  }
  get time() {
    return this.at.clone();
  }
  get timeline() {
    return this.score.timeline(this.track);
  }
  stateAt(time, track = this.track) {
    return new _PlaybackState(this.score, time.clone(), track);
  }
  get seconds() {
    return this.score.sampleClock(this.at).seconds;
  }
  get clock() {
    return clockFrom(this.score.tempo.points, this.at);
  }
  get bpm() {
    return tempoAt(this.score.tempo.at(this.at), this.at).bpm;
  }
  set bpm(value) {
    this.score.setBpm(this.at, value);
  }
  /** 当前可输出的拍号；尚无显式拍号或散板时为 undefined */
  get timeSignature() {
    return this.score.signatures.at(this.at)?.value;
  }
  set timeSignature(value) {
    const signature2 = value && Object.freeze({ numerator: value.numerator, denominator: value.denominator });
    this.score.signatures.set({ at: this.score.writeTime(this.at), value: signature2 });
  }
  get velocity() {
    return this.lane.velocity(this.at);
  }
  set velocity(value) {
    this.lane.velocities.set({ at: this.score.writeTime(this.at), value });
  }
  get program() {
    return this.lane.program(this.at);
  }
  set program(value) {
    this.lane.programs.set({ at: this.score.writeTime(this.at), value });
  }
  get pitchShift() {
    return this.lane.shifts.at(this.at)?.value ?? 0;
  }
  set pitchShift(value) {
    this.lane.shifts.set({ at: this.score.writeTime(this.at), value });
  }
};

// node_modules/jpfun/dist/playback/compile.js
function preparePlayback(lowering, diagnostics, maxFlowSteps) {
  const { columns, attachments, rootTrack } = lowering;
  if (!Number.isSafeInteger(maxFlowSteps) || maxFlowSteps <= 0) {
    throw new ErrorDiagnostic("E_PLAYBACK_FLOW_LIMIT", "maxFlowSteps \u5FC5\u987B\u662F\u6B63\u6574\u6570", columns[0]?.[0]?.ast.sourceSpan ?? { start: 0, end: 0 });
  }
  const runs = [];
  const resolveColumn = (node, edge) => {
    const host = node.rootHost;
    const index2 = hostColumnIndex(columns, host);
    if (index2 === void 0 || edge !== "end" || host.T.isZero())
      return index2;
    const finish = host.t.clone().add(host.T);
    return boundaryIndex(columns, (column) => column.t.compare(finish) < 0) - 1;
  };
  const marked = /* @__PURE__ */ new Map();
  const hooksByColumn = [];
  const validColumn = (index2) => Number.isSafeInteger(index2) && index2 >= 0 && index2 < columns.length;
  const addHook = (owner, sourceSpan) => {
    const hook = owner.playbackFlow?.(resolveColumn);
    if (!hook)
      return;
    const [from, to] = hook.range ?? [0, columns.length - 1];
    if (hook.range && (!validColumn(from) || !validColumn(to) || from > to)) {
      throw new ErrorDiagnostic("E_PLAYBACK_FLOW_RANGE", "\u64AD\u653E\u63A7\u5236\u6D41\u8303\u56F4 [{from}, {to}] \u8D85\u51FA\u65F6\u95F4\u5217\u8FB9\u754C", sourceSpan, { from, to });
    }
    const registered = { hook, sourceSpan };
    for (let at = from; at <= to; at++) {
      (hooksByColumn[at] ??= []).push(registered);
    }
  };
  const score = new ScoreTimelines(rootTrack);
  const stateOf = score.resolve(lowering, diagnostics, (node) => {
    addHook(node, node.ast.sourceSpan);
    const marks = node.playbackMarks?.();
    if (!marks?.length)
      return;
    const at = resolveColumn(node);
    if (at === void 0)
      return;
    for (const mark of marks) {
      const list = marked.get(mark);
      if (list)
        list.push(at);
      else
        marked.set(mark, [at]);
    }
  });
  for (const attach of attachments) {
    addHook(attach, attach.sourceSpan ?? { start: 0, end: 0 });
  }
  const result = { score, stateOf, runs };
  if (!hooksByColumn.length) {
    if (columns.length)
      runs.push([0, columns.length]);
    return result;
  }
  for (const list of marked.values())
    list.sort((a, b) => a - b);
  const visits = new Array(columns.length).fill(0);
  let index = 0;
  const cursor = {
    get column() {
      return index;
    },
    visits: (column) => visits[column] ?? 0,
    /** 查找严格位于 from 之前或之后的标记，排除起始列自身 */
    seek(mark, from, direction) {
      const list = marked.get(mark);
      if (!list)
        return void 0;
      if (direction > 0)
        return list[boundaryIndex(list, (column) => column <= from)];
      return list[boundaryIndex(list, (column) => column < from) - 1];
    }
  };
  const played = new Uint8Array(columns.length);
  let steps = 0;
  while (index < columns.length) {
    if (++steps > maxFlowSteps) {
      throw new ErrorDiagnostic("E_PLAYBACK_FLOW_LIMIT", "\u64AD\u653E\u63A7\u5236\u6D41\u8BBF\u95EE\u8D85\u8FC7 {maxFlowSteps} \u6B65\uFF1B\u53EF\u901A\u8FC7 maxFlowSteps \u63D0\u9AD8\u5C55\u5F00\u9884\u7B97", columns[index][0].ast.sourceSpan, { maxFlowSteps });
    }
    visits[index]++;
    let jumpTo;
    for (const { hook, sourceSpan } of hooksByColumn[index] ?? []) {
      const action = hook.run(cursor);
      if (!action)
        continue;
      if (action.kind === "stop")
        return result;
      if (action.column !== columns.length && !validColumn(action.column)) {
        throw new ErrorDiagnostic("E_PLAYBACK_FLOW_JUMP", "\u64AD\u653E\u63A7\u5236\u6D41\u8DF3\u8F6C\u76EE\u6807 {column} \u8D85\u51FA\u65F6\u95F4\u5217\u8FB9\u754C", sourceSpan, { column: action.column });
      }
      jumpTo = Math.min(jumpTo ?? Infinity, action.column);
    }
    if (jumpTo !== void 0) {
      index = jumpTo;
      continue;
    }
    played[index] = 1;
    const last = runs.at(-1);
    if (last?.[1] === index)
      last[1]++;
    else
      runs.push([index, index + 1]);
    index++;
  }
  let previousMissing = false;
  for (let index2 = 0; index2 < columns.length; index2++) {
    const missing = !played[index2] && columns[index2].some((node) => !node.T.isZero());
    if (missing && !previousMissing) {
      diagnostics.push(new WarningDiagnostic("W_PLAYBACK_COLUMN_NEVER_PLAYED", "\u8FD9\u91CC\u5728\u4EFB\u4F55\u4E00\u904D\u91CC\u90FD\u4E0D\u4F1A\u6F14\u594F", columns[index2][0].ast.sourceSpan));
    }
    previousMissing = missing;
  }
  return result;
}
function playRoute(lowering, diagnostics, maxFlowSteps) {
  const { score, stateOf, runs } = preparePlayback(lowering, diagnostics, maxFlowSteps);
  const spans = [];
  const notes = [];
  const tempoEdits = [];
  const factors = /* @__PURE__ */ new Map();
  const effects = /* @__PURE__ */ new Map();
  const noTransforms = [];
  function transform(note, apply) {
    const entry = effects.get(note);
    if (!entry?.transforms) {
      throw new ErrorDiagnostic("E_PLAYBACK_TRANSFORM_TARGET", "\u58F0\u97F3\u53D8\u6362\u76EE\u6807\u5FC5\u987B\u5C5E\u4E8E\u5F53\u524D\u8BA1\u5212\u7684\u5DF2\u53D1\u5E03\u97F3\u6BB5", note.sourceSpans?.[0] ?? { start: 0, end: 0 });
    }
    entry.transforms = [...entry.transforms, apply];
  }
  function play(node, following = {}, ancestors = []) {
    if (!node.emitPlayback)
      return;
    const host = node.rootHost;
    const track = host.track;
    const { sourceSpan } = node.ast;
    const start = node.t.clone().add(shift);
    const duration = node.playDuration ?? host.T;
    const lineage = Object.freeze([...ancestors, Object.freeze({ node })]);
    const { transforms: inheritedTransforms = noTransforms, scales: scales2 } = following;
    let children;
    let tempo;
    function publishSpan(input, transforms) {
      const span = {
        ...input,
        start: input.start.clone(),
        end: input.end.clone(),
        track,
        origins: lineage,
        sourceSpans: Object.freeze([Object.freeze({ ...sourceSpan })])
      };
      spans.push(span);
      effects.set(span, { transforms, scales: scales2 });
      return span;
    }
    node.emitPlayback({
      spans,
      notes,
      diagnostics,
      transform,
      start,
      end: start.clone().add(duration),
      track,
      stateAt: (target = node, lane) => target instanceof Fraction ? score.stateAt(target, lane ?? track) : stateOf(target),
      span(input) {
        publishSpan(input);
      },
      /** 有声目标沿用已发布的区间对象，只额外登记声音变换 */
      note(input) {
        notes.push(publishSpan(input, inheritedTransforms));
      },
      /** 延长原区间，并把当前访问携带的效果定位到新增部分 */
      extend(span) {
        const entry = effects.get(span);
        if (!entry || !span.end.equals(start) || duration.compare(0) <= 0) {
          throw new ErrorDiagnostic("E_PLAYBACK_EXTEND_RANGE", "\u6269\u5C55\u5FC5\u987B\u63A5\u7EED\u5F53\u524D\u8BA1\u5212\u5185\u7684\u533A\u95F4\u4E14\u65F6\u503C\u4E3A\u6B63", sourceSpan);
        }
        span.end.add(duration);
        if (!entry.scales && !scales2)
          return;
        const ratio = start.clone().sub(span.start).div(span.end.clone().sub(span.start));
        const extended = (entry.scales ?? []).map((scale) => scale.startRatio ? { ...scale, startRatio: scale.startRatio.clone().mul(ratio) } : scale);
        for (const scale of scales2 ?? [])
          extended.push({ ...scale, startRatio: ratio });
        entry.scales = extended;
      },
      setTempo(at, value) {
        const point2 = tempoPoint(checkWriteTime(at, sourceSpan, start), value, sourceSpan);
        if (!tempo) {
          tempo = new Timeline();
          tempoEdits.push(tempo.points);
        }
        tempo.set(point2);
      },
      /** 只登记效果身份和比例，范围等结构与连接确定后再计算 */
      scaleFollowingBpm(key, numerator, denominator = 1, options) {
        if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || numerator <= 0 || denominator <= 0) {
          throw new ErrorDiagnostic("E_PLAYBACK_BPM_SCALE", "\u901F\u5EA6\u6BD4\u4F8B\u5FC5\u987B\u662F\u6B63\u6709\u7406\u6570", sourceSpan);
        }
        let factor = factors.get(key);
        if (!factor) {
          factor = new Fraction(numerator, denominator);
          factors.set(key, factor);
        } else if (!factor.equals(numerator, denominator)) {
          throw new ErrorDiagnostic("E_PLAYBACK_BPM_SCALE", "\u540C\u4E00\u901F\u5EA6\u6548\u679C key \u5FC5\u987B\u4F7F\u7528\u56FA\u5B9A\u6BD4\u4F8B", sourceSpan);
        }
        const scale = { factor, followConnections: options?.followConnections ?? false };
        following.scales = [...following.scales ?? [], scale];
      },
      affectFollowing(transform2) {
        following.transforms = [...following.transforms ?? [], transform2];
      },
      play: (child) => play(child, children ??= { ...following }, lineage)
    });
  }
  const scoreMap = [];
  const flowEnd = new Fraction();
  const shift = new Fraction();
  for (const [first, stop] of runs) {
    const start = lowering.columns[first].t;
    const boundary = lowering.columns[stop]?.t ?? lowering.duration;
    shift.copyFrom(flowEnd).sub(start);
    if (!boundary.equals(start))
      scoreMap.push({ performance: flowEnd.clone(), score: start.clone() });
    for (let i = first; i < stop; i++) {
      for (const node of lowering.columns[i])
        play(node);
    }
    flowEnd.copyFrom(boundary).add(shift);
  }
  if (!scoreMap.length)
    scoreMap.push({ performance: new Fraction(), score: new Fraction().sub(shift) });
  const performanceEnd = flowEnd.clone();
  for (const span of spans) {
    if (!Number.isFinite(span.start.toNumber()) || !Number.isFinite(span.end.toNumber()) || span.start.compare(0) < 0 || span.end.compare(span.start) <= 0) {
      throw new ErrorDiagnostic("E_PLAYBACK_NOTE_RANGE", "\u97F3\u6BB5\u5FC5\u987B\u5177\u6709\u975E\u8D1F\u8D77\u70B9\u548C\u6B63\u65F6\u503C", span.sourceSpans[0]);
    }
    if (span.end.compare(performanceEnd) > 0)
      performanceEnd.copyFrom(span.end);
    Object.freeze(span.start);
    Object.freeze(span.end);
    Object.freeze(span);
  }
  function connect(from, to) {
    const left = effects.get(from);
    const right = effects.get(to);
    if (!left?.transforms || !right?.transforms || !from.end.equals(to.start)) {
      throw new ErrorDiagnostic("E_PLAYBACK_CONNECTION", "\u97F3\u6BB5\u8FDE\u63A5\u5FC5\u987B\u5C5E\u4E8E\u5F53\u524D\u8BA1\u5212\u4E14\u65F6\u95F4\u76F8\u63A5", from.sourceSpans[0]);
    }
    if (left.next)
      return left.next === to;
    if (right.previous)
      return false;
    left.next = to;
    right.previous = from;
    return true;
  }
  const relationContext = { notes, diagnostics, connect };
  for (const attachment of lowering.attachments) {
    if (isPlaybackRelation(attachment))
      attachment.applyPlayback(relationContext);
  }
  const scales = factors.size ? collectScales(effects) : [];
  return { score, scoreMap, flowEnd, performanceEnd, notes, effects, tempoEdits, scales };
}
function collectScales(effects) {
  const scaleChanges = [];
  for (const [tail, entry] of effects) {
    if (entry.next || !entry.scales && !entry.previous)
      continue;
    let span = tail;
    while (span) {
      const effect = effects.get(span);
      for (const { startRatio, factor, followConnections } of effect.scales ?? []) {
        const start = startRatio ? span.start.clone().add(span.end.clone().sub(span.start).mul(startRatio)) : span.start;
        const end = followConnections ? tail.end : span.end;
        scaleChanges.push({ at: start, factor, delta: 1 }, { at: end, factor, delta: -1 });
      }
      span = effect.previous;
    }
  }
  return scaleChanges;
}
function compilePlayback(lowering, options) {
  const diagnostics = [];
  return Diagnostic.capture(diagnostics, () => {
    const route = playRoute(lowering, diagnostics, options?.maxFlowSteps ?? 1 << 16);
    const { score, scoreMap, flowEnd, performanceEnd } = route;
    const { tempoMap, stateAt } = compileTempo(score.tempo.points, scoreMap, flowEnd, route.tempoEdits, route.scales);
    const { events, tracks, trackIds } = emitNotes(lowering.tracks, route.notes, route.effects, { diagnostics, stateAt });
    emitChanges(score, scoreMap, flowEnd, trackIds, events);
    return {
      score,
      events: events.sort(comparePlaybackEvents),
      scoreMap,
      tempoMap,
      tracks,
      performanceDuration: performanceEnd,
      flowEnd,
      durationSeconds: performanceTimeToSeconds(tempoMap, performanceEnd.toNumber()),
      diagnostics
    };
  });
}

// node_modules/jpfun/dist/render/svg.js
function number(value) {
  if (!Number.isFinite(value))
    return "0";
  return String(Math.round(value * 1e3) / 1e3);
}
var XML_SPECIAL_CHARS = /[&<>"]/;
function escapeXml(value) {
  if (!XML_SPECIAL_CHARS.test(value))
    return value;
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
var DEFAULT_SVG_FONT_ATTR = escapeXml(JIANPU_NUMBER_FONT);
function point(x, y, transform) {
  if (transform) {
    x = transform.x + x * transform.scaleX;
    y = transform.y + y * transform.scaleY;
  }
  return `${number(x)} ${number(y)}`;
}
function pathCommandsToSvg(commands, transform) {
  const parts = new Array(commands.length);
  for (let i = 0; i < commands.length; i++) {
    const command = commands[i];
    let segment = command.op;
    if (command.op === "Q") {
      segment += point(command.cx, command.cy, transform) + " ";
    } else if (command.op === "C") {
      segment += point(command.cx1, command.cy1, transform) + " ";
      segment += point(command.cx2, command.cy2, transform) + " ";
    }
    if (command.op !== "Z")
      segment += point(command.x, command.y, transform);
    parts[i] = segment;
  }
  return parts.join(" ");
}
var SvgPainter = class {
  body = [];
  /** 未结束分组的开标签在 body 中的下标 */
  groupStarts = [];
  beginGroup(group) {
    this.groupStarts.push(this.body.length);
    this.body.push(`<g data-kind="${escapeXml(group.kind)}">`);
  }
  endGroup() {
    const start = this.groupStarts.pop();
    if (start === void 0)
      return;
    if (this.body.length === start + 1)
      this.body.pop();
    else
      this.body.push("</g>");
  }
  drawText(text, x, y, style) {
    const family = style.fontFamily ?? DEFAULT_TEXT_FONT;
    const weight = style.fontWeight ?? "normal";
    const fill = style.fill ?? "#000";
    const textAnchor = style.textAlign === "center" ? "middle" : style.textAlign === "right" ? "end" : "start";
    this.body.push(`<text x="${number(x)}" y="${number(y)}"` + (family !== JIANPU_NUMBER_FONT ? ` font-family="${escapeXml(family)}"` : "") + ` font-size="${number(style.fontSize)}"` + (weight !== "normal" ? ` font-weight="${escapeXml(String(weight))}"` : "") + (textAnchor !== "start" ? ` text-anchor="${textAnchor}"` : "") + (style.fontStyle && style.fontStyle !== "normal" ? ` font-style="${escapeXml(style.fontStyle)}"` : "") + (fill !== "#000" ? ` fill="${escapeXml(fill)}"` : "") + (/\s/.test(text) ? ` xml:space="preserve"` : "") + `>${escapeXml(text)}</text>`);
  }
  drawLine(x1, y1, x2, y2, style) {
    const stroke = style?.stroke ?? style?.fill ?? "#000";
    const strokeWidth = style?.strokeWidth ?? 1;
    this.body.push(`<line x1="${number(x1)}" y1="${number(y1)}" x2="${number(x2)}" y2="${number(y2)}" stroke="${escapeXml(stroke)}" stroke-width="${number(strokeWidth)}" stroke-linecap="round" />`);
  }
  drawRect(x, y, w, h, style) {
    const fill = style?.fill ?? "none";
    const stroke = style?.stroke ?? "none";
    const strokeWidth = style?.strokeWidth ?? 1;
    this.body.push(`<rect x="${number(x)}" y="${number(y)}" width="${number(Math.max(0, w))}" height="${number(Math.max(0, h))}"` + (fill !== "#000" ? ` fill="${escapeXml(fill)}"` : "") + (stroke !== "none" ? ` stroke="${escapeXml(stroke)}" stroke-width="${number(strokeWidth)}"` : "") + ` />`);
  }
  drawCircle(cx, cy, r, style) {
    const fill = style?.fill ?? "#000";
    const stroke = style?.stroke ?? "none";
    const strokeWidth = style?.strokeWidth ?? 1;
    this.body.push(`<circle cx="${number(cx)}" cy="${number(cy)}" r="${number(Math.max(0, r))}"` + (fill !== "#000" ? ` fill="${escapeXml(fill)}"` : "") + (stroke !== "none" ? ` stroke="${escapeXml(stroke)}" stroke-width="${number(strokeWidth)}"` : "") + ` />`);
  }
  drawPath(commands, style, transform) {
    if (commands.length === 0)
      return;
    const d = pathCommandsToSvg(commands, transform);
    const fill = style?.fill ?? "none";
    const stroke = style?.stroke ?? "none";
    const strokeWidth = style?.strokeWidth ?? 1;
    this.body.push(`<path d="${d}"` + (fill !== "#000" ? ` fill="${escapeXml(fill)}"` : "") + (stroke !== "none" ? ` stroke="${escapeXml(stroke)}" stroke-width="${number(strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"` : "") + ` />`);
  }
  toSvg(bounds, options = {}) {
    const left = bounds.x;
    const top = bounds.y;
    const width = Math.max(1, bounds.w);
    const height = Math.max(1, bounds.h);
    const background = options.background ? `<rect x="${number(left)}" y="${number(top)}" width="${number(width)}" height="${number(height)}" fill="${escapeXml(options.background)}" />` : "";
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${number(width)}" height="${number(height)}" viewBox="${number(left)} ${number(top)} ${number(width)} ${number(height)}" font-family="${DEFAULT_SVG_FONT_ATTR}" font-weight="normal" fill="#000">${background}${this.body.join("")}</svg>`;
  }
};
function renderLayoutPagesToSvg(result, options = {}) {
  const bounds = layoutPageBounds(result);
  const painters = bounds.map(() => new SvgPainter());
  paintLayoutPages(result, painters);
  return painters.map((painter, index) => painter.toSvg(bounds[index], options));
}

// src/jpfun-sugar.ts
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
var CHORD_SIZE = SUGARS.find((s) => s.kind === "chord")?.size ?? "0.62em";
var RUBY_SIZE = SUGARS.find((s) => s.kind === "ruby")?.size ?? "0.55em";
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

// src/plugin.ts
function findBuiltin(name) {
  const found = defaultFunctions.find(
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
var KeyNode2 = class extends KeyFunction {
  positiveLength(ctx, value, name = "size") {
    if (name === "size" && ctx.length2px(value) === 0) return 0;
    return super.positiveLength(ctx, value, name);
  }
};
var pluginFunctions = [
  ...defaultFunctions.map(
    (fn) => fn === KeyFunction ? KeyNode2 : fn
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
var toNumber2 = (a) => a.num / a.den;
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
    if (typeName(node) === "NoteNode") return node;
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
  for (const o of layoutNodes(compiled)) {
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
function labKeyTimeline(source, compiled, input, warnings2) {
  const segs = input?.keySegs;
  if (!segs || segs.length === 0) return null;
  const target = findVoiceBlocks(source)[0] ?? null;
  const inBlock = (offset) => !target || offset > target.start && offset < target.end;
  const slotBeats = layoutNodes(compiled).filter((o) => o.ports && "lyric" in o.ports && o.ast?.sourceSpan && inBlock(o.ast.sourceSpan.start)).map((o) => beatOf(o.t)).filter((v) => Number.isFinite(v));
  const noteBeats = layoutNodes(compiled).filter((o) => o.ast?.constructor?.name !== "BarNode" && o.ast?.sourceSpan && inBlock(o.ast.sourceSpan.start)).map((o) => beatOf(o.t)).filter((v) => Number.isFinite(v));
  const lastSlotBeat = slotBeats.length > 0 ? Math.max(...slotBeats) : noteBeats.length > 0 ? Math.max(...noteBeats) : 0;
  const grid = buildBarGrid({
    compiled,
    source,
    target,
    downbeat: input?.downbeat ?? null,
    lastSlotBeat
  });
  if (!grid?.lab) {
    if (segs.length > 1) {
      warnings2.push(`key.lab \u6709 ${segs.length} \u6BB5\u8C03\u6027\uFF0C\u4F46\u5C0F\u8282\u7F51\u683C\u5BF9\u4E0D\u4E0A downbeat.lab\uFF0C\u4E94\u7EBF\u8C31\u53EA\u6309\u539F\u8C03\u51FA\u8C03\u53F7`);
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
function realKeyTimeline(source, compiled, existing, input, warnings2) {
  if (existing.length > 1) return [];
  const left = /^H\.left:.*?(?:原调|调性)\s*([A-G][#b]?m?)/m.exec(source)?.[1];
  if (!left) return [];
  const declared = parseKey(changeAt(existing, ZERO2)?.raw ?? "C", []);
  const timeline2 = labKeyTimeline(source, compiled, input, warnings2) ?? [{ t: ZERO2, raw: left }];
  if (!sameSignature(parseKey(timeline2[0].raw, []), parseKey(left, []))) return [];
  return timeline2.every((k) => sameSignature(parseKey(k.raw, []), declared)) ? [] : timeline2;
}
function fromJp(source, warnings2 = [], keyInput) {
  let compiled;
  try {
    compiled = compileScore(source, { functions: pluginFunctions });
  } catch (error) {
    warnings2.push(`jpFun \u7F16\u8BD1\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
  const errors2 = compiled.diagnostics.filter((d) => String(d.severity ?? "").includes("error"));
  for (const d of compiled.diagnostics) {
    const message = d.message ?? String(d);
    if (errors2.includes(d)) warnings2.push(`jpFun\uFF1A${message}`);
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
        } else warnings2.push("\u589E\u65F6\u7EBF\u524D\u9762\u6CA1\u6709\u53EF\u5EF6\u7EED\u7684\u97F3\uFF0C\u5DF2\u5FFD\u7565");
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
      if (toNumber2(event.dur) <= 0) continue;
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
      if (parent.constructor?.name === "TupletNode") {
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
      const [fromHost, toHost] = attachment.endPoints ?? [];
      const from = eventOf(fromHost);
      const to = eventOf(toHost);
      if (!from || !to || from === to) continue;
      const strong = Number(attachment.dv ?? attachment.ast?.dv) >= 0;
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
  for (const text of approximated) warnings2.push(text);
  if (arpDownCount > 0) warnings2.push(`\u6709 ${arpDownCount} \u5904\u5411\u4E0B\u7436\u97F3\uFF0CABC \u53EA\u6709\u5411\u4E0A\u7436\u97F3\u8BB0\u53F7\uFF0C\u5DF2\u6309\u5411\u4E0A\u8BB0\u8C31`);
  if (invertedTurns > 0) warnings2.push(`\u6709 ${invertedTurns} \u5904\u56DE\u97F3\uFF0Cabcjs \u753B\u4E0D\u51FA\u53CD\u5411\u56DE\u97F3\uFF0C\u5DF2\u6309\u666E\u901A\u56DE\u97F3\u8BB0\u8C31`);
  if (postGraces > 0) warnings2.push(`\u6709 ${postGraces} \u5904\u540E\u501A\u97F3\uFF0CABC \u6CA1\u6709\u540E\u501A\u97F3\u5199\u6CD5\uFF0C\u5DF2\u6309\u524D\u501A\u97F3\u8BB0\u8C31`);
  if (trilledTails > 0) warnings2.push(`\u6709 ${trilledTails} \u5904\u5E26\u6CE2\u6D6A\u5C3E\u7684\u98A4\u97F3\uFF0C\u4E94\u7EBF\u8C31\u53EA\u753B\u666E\u901A\u98A4\u97F3\u8BB0\u53F7`);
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
  const realKeys = realKeyTimeline(source, compiled, sortedKeys, keyInput, warnings2);
  const keyTimeline = realKeys.length > 0 ? realKeys : sortedKeys;
  const keyCache = /* @__PURE__ */ new Map();
  const keyAt = (at) => {
    const raw = changeAt(keyTimeline, at)?.raw ?? "C";
    let key = keyCache.get(raw);
    if (!key) {
      key = parseKey(raw, warnings2);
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
  for (const range2 of voltaRanges) {
    const fromBar = barIndexOf(range2.from.t);
    for (const voice of voices) {
      const bar = voice.bars[fromBar];
      if (bar) bar.volta = [...range2.passes];
    }
  }
  if (voices.length === 0 || voices.every((v) => v.noteCount === 0)) {
    warnings2.push("\u7B80\u8C31\u91CC\u6CA1\u6709\u53EF\u6392\u6210\u4E94\u7EBF\u8C31\u7684\u97F3\u7B26");
    return null;
  }
  if (voices.length > 1) {
    const names = voices.map((v) => v.display || v.name);
    warnings2.push(`\u7B80\u8C31\u6709 ${voices.length} \u4E2A\u58F0\u90E8\uFF0C\u4E94\u7EBF\u8C31\u5206\u8C31\u8868\u8F93\u51FA\uFF1A${names.join(" / ")}`);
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
    warnings: warnings2
  };
}

// src/cli.ts
import { execFileSync as execFileSync2 } from "node:child_process";

// src/render.ts
import { existsSync as existsSync3, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join as join3 } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
var AI_TOOLS_DIR = join3(dirname(fileURLToPath(import.meta.url)), "..", "..");
var DEFAULT_PYTHON = join3(
  AI_TOOLS_DIR,
  "..",
  "models",
  "audio",
  "sheetsage2-refined",
  "venv",
  process.platform === "win32" ? "Scripts" : "bin",
  process.platform === "win32" ? "python.exe" : "python"
);
var AUTO_PAGE_HEIGHT = 1123;
var PAGINATE_THRESHOLD = 1500;
function compileJpFun(source, pageWidth, pageHeight) {
  const width = pageWidth ?? 794;
  const withPage = /^\s*@page\(/m.test(source) ? source : `@page(${width}, ${pageHeight ?? 0}, left=32px, right=32px, barNumbering="1"${multiVoicePageArgs(source)})
${source}`;
  return compileScore(withPage, { functions: pluginFunctions });
}
function multiVoicePageArgs(source) {
  return /^\s*V\{\}:|^\s*@vs(?:oices)?\(/m.test(source) ? ", gap=2.4em, minGap=1.2em" : "";
}
function svgHeight(svg) {
  const m = /<svg[^>]*\bheight="([\d.]+)"/.exec(svg);
  return m ? Number(m[1]) : 0;
}
function renderToFiles(source, options) {
  const name = options.name ?? "score";
  mkdirSync(options.outDir, { recursive: true });
  let compiled;
  let pages;
  try {
    compiled = compileJpFun(source, options.pageWidth, options.pageHeight);
    pages = renderLayoutPagesToSvg(compiled.layout);
  } catch (error) {
    const err = error;
    const where = err.code ? `[${err.code}] ` : "";
    return {
      files: [],
      diagnostics: [],
      pages: 0,
      compileError: `${where}${err.message ?? String(error)}`.slice(0, 300)
    };
  }
  if (!options.pageHeight && pages.length === 1 && svgHeight(pages[0]) > PAGINATE_THRESHOLD) {
    compiled = compileJpFun(source, options.pageWidth, AUTO_PAGE_HEIGHT);
    pages = renderLayoutPagesToSvg(compiled.layout);
  }
  const diagnostics = compiled.diagnostics.map((d) => {
    const range2 = d.toLineCol(compiled.lineStarts);
    return {
      severity: d instanceof ErrorDiagnostic ? "error" : "warning",
      code: d.code ?? "",
      message: d.message ?? "",
      line: range2.startLine,
      column: range2.startColumn
    };
  });
  const files = [];
  for (let i = 0; i < pages.length; i += 1) {
    const suffix = pages.length > 1 ? `-${i + 1}` : "";
    const file = join3(options.outDir, `${name}${suffix}.svg`);
    writeFileSync(file, pages[i], "utf8");
    files.push(file);
  }
  const wantPng = options.formats.includes("png");
  const wantPdf = options.formats.includes("pdf");
  let rasterError;
  if (wantPng || wantPdf) {
    try {
      const raster = rasterize(pages, options, name);
      files.push(...raster);
    } catch (error) {
      rasterError = error instanceof Error ? error.message : String(error);
    }
  }
  return { files, diagnostics, pages: pages.length, rasterError };
}
function pickReason(stderr, fallback) {
  const clean = stderr.split("\n").map((line) => line.replace(/^[\s║╔╗╚╝═─┌┐└┘│]+/, "").replace(/[\s║╔╗╚╝═─┌┐└┘│]+$/, "").trim()).filter((line) => line && !/^(raise |File \"|Traceback|During handling|The above exception)/.test(line));
  const browsers = clean.find((line) => /Executable doesn't exist|playwright install|browser.*not found/i.test(line));
  if (browsers) return browsers.slice(0, 240);
  const explicit = clean.find((line) => /^[\w.]*(Error|Exception)\b.*:/.test(line));
  if (explicit) return explicit.slice(0, 240);
  return (clean[0] ?? fallback).split("\n")[0].slice(0, 240);
}
function resolvePython(explicit) {
  const candidates = [
    explicit,
    process.env.SHEET2JP_PYTHON,
    DEFAULT_PYTHON,
    // 旧机器：转写与 playwright 在 conda 环境 sheetsage2 里
    join3(homedir(), "miniconda3", "envs", "sheetsage2", "bin", "python"),
    join3(homedir(), "anaconda3", "envs", "sheetsage2", "bin", "python"),
    "python3",
    "python",
    "py"
  ].filter((c) => Boolean(c));
  let firstExisting;
  for (const candidate of candidates) {
    const isPath = candidate.includes("/") || candidate.includes("\\");
    if (isPath && !existsSync3(candidate)) continue;
    firstExisting ??= candidate;
    try {
      execFileSync(candidate, ["-c", "import playwright"], { stdio: "ignore", timeout: 2e4 });
      return candidate;
    } catch {
    }
  }
  return firstExisting ?? "python";
}
function rasterize(pages, options, name) {
  const python = resolvePython(options.python);
  const script = join3(import.meta.dirname, "..", "render", "rasterize.py");
  const args = [script, "--outdir", options.outDir, "--name", name, "--scale", String(options.scale ?? 2)];
  if (options.formats.includes("png")) args.push("--png");
  if (options.formats.includes("pdf")) args.push("--pdf");
  try {
    const out = execFileSync(python, args, {
      input: JSON.stringify({ pages }),
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 32 * 1024 * 1024
    });
    return out.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
  } catch (error) {
    const err = error;
    const stderr = err.stderr ? err.stderr.toString() : "";
    throw new Error(pickReason(stderr, err.message ?? String(error)));
  }
}

// src/jpfun-source.ts
var LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
var PITCH_OF = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
var SEMITONE2 = PITCH_OF;
var SEC_ZH = {
  intro: "\u524D\u594F",
  verse: "\u4E3B\u6B4C",
  "pre-chorus": "\u9884\u526F\u6B4C",
  chorus: "\u526F\u6B4C",
  bridge: "\u6865\u6BB5",
  interlude: "\u95F4\u594F",
  outro: "\u5C3E\u594F",
  silence: "\u9759\u97F3"
};
function numberingTonic(key, notation = "movable") {
  if (notation === "fixed") return { letter: "C", acc: 0 };
  if (!key.minor) return { letter: key.tonic, acc: key.tonicAcc };
  const pc = (PITCH_OF[key.tonic] + key.tonicAcc + 3) % 12;
  const preferFlat = key.tonicAcc < 0 || key.signature && Object.values(key.signature).some((v) => v < 0);
  const sharp = {
    0: ["C", 0],
    1: ["C", 1],
    2: ["D", 0],
    3: ["D", 1],
    4: ["E", 0],
    5: ["F", 0],
    6: ["F", 1],
    7: ["G", 0],
    8: ["G", 1],
    9: ["A", 0],
    10: ["A", 1],
    11: ["B", 0]
  };
  const flat = {
    0: ["C", 0],
    1: ["D", -1],
    2: ["D", 0],
    3: ["E", -1],
    4: ["E", 0],
    5: ["F", 0],
    6: ["G", -1],
    7: ["G", 0],
    8: ["A", -1],
    9: ["A", 0],
    10: ["B", -1],
    11: ["B", 0]
  };
  const [letter, acc] = (preferFlat ? flat : sharp)[pc] ?? ["C", 0];
  return { letter, acc };
}
function degreeOf(key, letter, accidentalRaw, explicitAcc, octave, notation = "movable", octaveShift = 0) {
  const numbering = numberingTonic(key, notation);
  const accidental = explicitAcc ? accidentalRaw : key.signature[letter] ?? 0;
  const dia = LETTERS.indexOf(letter) + 7 * octave;
  const tonicDia = LETTERS.indexOf(numbering.letter) + 7 * 4;
  const steps = dia - tonicDia;
  const degree = (steps % 7 + 7) % 7 + 1;
  const shift = Math.floor(steps / 7) + octaveShift;
  const reference = notation === "fixed" ? {} : key.signature;
  const alt = accidental - (reference[letter] ?? 0);
  return { degree, shift, alt };
}
function accPrefix(alt) {
  if (alt === 0) return "";
  return alt > 0 ? "#".repeat(alt) : "b".repeat(-alt);
}
function octaveMarks(shift) {
  return shift > 0 ? "'".repeat(shift) : ",".repeat(-shift);
}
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
var leq = (a, b) => sub(b, a).num >= 0;
function largestAtom(x) {
  return ATOMS.find((a) => leq(a.value, x)) ?? null;
}
function durationToToken(dur) {
  if (dur.num <= 0) return null;
  const exact = ATOMS.find((a) => eq(a.value, dur));
  if (exact) return { suffix: exact.suffix, dashes: 0, extra: "" };
  const whole = Math.floor(toNumber(dur));
  const rest = sub(dur, frac(whole));
  if (rest.num === 0) {
    return whole > 0 ? { suffix: "", dashes: whole - 1, extra: "" } : null;
  }
  const first = largestAtom(rest);
  if (!first) return null;
  let left = sub(rest, first.value);
  const extra = [];
  while (left.num > 0) {
    const atom = largestAtom(left);
    if (!atom || extra.length >= 3) return null;
    extra.push(`-${atom.suffix}`);
    left = sub(left, atom.value);
  }
  return { suffix: first.suffix, dashes: whole, extra: extra.join(" ") };
}
function dashRun(token) {
  const parts = Array.from({ length: token.dashes }, () => "-");
  if (token.extra) parts.push(token.extra);
  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}
function prettyVoiceName(name) {
  if (/vocal/i.test(name)) return "\u4EBA\u58F0\u65CB\u5F8B";
  if (/ins|inst/i.test(name)) return "\u5668\u4E50\u65CB\u5F8B";
  return name;
}
function chooseVoice(score, wanted) {
  const name = (wanted ?? "auto").trim();
  if (name && name.toLowerCase() !== "auto") {
    const hit = score.voices.find((v) => v.name.toLowerCase() === name.toLowerCase());
    if (hit) return { voice: hit, label: hit.name };
  }
  const vocal = score.voices.find((v) => /vocal/i.test(v.name) && v.noteCount > 0);
  if (vocal) return { voice: vocal, label: `${vocal.name}\uFF08\u81EA\u52A8\uFF09` };
  const best = [...score.voices].sort((a, b) => b.noteCount - a.noteCount)[0];
  return { voice: best, label: `${best.name}\uFF08\u81EA\u52A8\uFF09` };
}
var MERGED_VOICE_SHARE_LIMIT = 0.05;
function sharedBarShare(voices) {
  const total = Math.max(...voices.map((v) => v.bars.length), 0);
  if (total === 0) return 0;
  let both = 0;
  for (let i = 0; i < total; i += 1) {
    let hit = 0;
    for (const v of voices) {
      if ((v.bars[i]?.events ?? []).some((e) => e.kind === "note")) hit += 1;
    }
    if (hit >= 2) both += 1;
  }
  return both / total;
}
function barLength(meter) {
  return frac(meter[0] * 4, meter[1]);
}
function splitBarPadding(missing) {
  const parts = [];
  let left = missing;
  const steps = [frac(4, 1), frac(3, 1), frac(2, 1), frac(3, 2), frac(1, 1), frac(3, 4), frac(1, 2), frac(1, 4)];
  for (const step of steps) {
    while (toNumber(left) >= toNumber(step) - 1e-9) {
      const token = durationToToken(step);
      if (!token) break;
      parts.push(restToken(token));
      left = sub(left, step);
    }
  }
  return toNumber(left) <= 1e-9 ? parts : [];
}
function isRestOnly(noteText) {
  const tokens = noteText.split(" ").filter(Boolean);
  return tokens.length > 0 && tokens.every((token) => /^(0|-)[./]*$/.test(token));
}
var VOCAL_VOICE_RE = /vocal|人声|主唱/i;
function medianPitchOf(voices) {
  const pitches = [];
  for (const voice of voices) {
    for (const bar of voice.bars) {
      for (const ev of bar.events) {
        if (ev.kind === "note" && ev.midi !== null) pitches.push(ev.midi);
      }
    }
  }
  if (pitches.length === 0) return null;
  pitches.sort((a, b) => a - b);
  return pitches[Math.floor(pitches.length / 2)];
}
function resolveOctaveShift(voices, spec) {
  if (typeof spec === "number") {
    return { shift: Math.round(spec), reason: `\u624B\u5DE5\u6307\u5B9A ${spec > 0 ? "+" : ""}${spec} \u4E2A\u516B\u5EA6` };
  }
  const vocal = voices.find((v) => VOCAL_VOICE_RE.test(v.name));
  const median2 = medianPitchOf(vocal ? [vocal] : voices);
  if (median2 === null) return { shift: 0, reason: "\u6CA1\u6709\u97F3\u7B26\uFF0C\u4E0D\u504F\u79FB" };
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const label = `${names[median2 % 12]}${Math.floor(median2 / 12) - 1}`;
  const who = vocal ? "\u4EBA\u58F0\u90E8\u4E2D\u4F4D\u97F3\u9AD8" : "\u65CB\u5F8B\u4E2D\u4F4D\u97F3\u9AD8";
  if (median2 >= 72) {
    return { shift: -1, reason: `${who} ${label} \u9AD8\u4E8E C5\uFF0C\u6309\u6A21\u578B\u9AD8\u516B\u5EA6\u5904\u7406\uFF0C\u6574\u4F53\u4E0B\u79FB\u4E00\u4E2A\u516B\u5EA6` };
  }
  return { shift: 0, reason: `${who} ${label}\uFF0C\u516B\u5EA6\u6B63\u5E38\uFF0C\u4E0D\u504F\u79FB` };
}
function restToken(token) {
  return "0" + token.suffix + dashRun(token);
}
function renderEvent(ev, key, notation, octaveShift) {
  const token = durationToToken(ev.dur);
  if (!token) return null;
  if (ev.kind === "rest") {
    return { core: `0${token.suffix}`, cont: dashRun(token).trim() };
  }
  const { degree, shift, alt } = degreeOf(
    ev.key ?? key,
    ev.letter,
    ev.accidental,
    ev.explicitAcc,
    ev.octave,
    notation,
    octaveShift
  );
  return {
    core: `${accPrefix(alt)}${degree}${octaveMarks(shift)}${token.suffix}`,
    cont: dashRun(token).trim()
  };
}
function sameKey(a, b) {
  return a.tonic === b.tonic && a.tonicAcc === b.tonicAcc && a.minor === b.minor;
}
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
function chordMark(symbol, sugar, key) {
  const label = key ? respellChordSymbol(symbol, key) : symbol;
  return annotation("chord", label, sugar);
}
function renderVoiceBars(voice, ctx, warnings2, skippedChords, counters) {
  const chunks = [];
  const chunkBars = [];
  const chunkSlots = [];
  let barSlots = [];
  const slotOf = (barIndex, evIndex) => ctx.lyrics?.get(lyricKey(voice.name, barIndex, evIndex)) ?? "";
  let pendingTie = null;
  let shownMeter = ctx.headerMeter;
  let shownKey = ctx.headerKey ?? null;
  const sectionMap = /* @__PURE__ */ new Map();
  for (const s of ctx.sectionsByBar ?? []) {
    if (!sectionMap.has(s.bar)) sectionMap.set(s.bar, { label: s.label, t: s.t });
  }
  const advanceToLineStart = (bar, from) => {
    const starts = ctx.lineStartKeys;
    if (!starts || starts.size === 0) return from;
    for (let i = from; i < bar.events.length; i += 1) {
      if (bar.events[i].kind === "note" && starts.has(lyricKey(voice.name, bar.index, i))) return i;
    }
    return from;
  };
  const sectionMarkIndexOf = (bar, t) => {
    const [n, d] = bar.meter ?? ctx.headerMeter;
    if (typeof bar.startSec !== "number" || typeof bar.endSec !== "number" || n <= 0 || d <= 0) return -1;
    const secPerQN = (bar.endSec - bar.startSec) / (n * 4 / d);
    if (!(secPerQN > 0)) return -1;
    const tol = Math.min(0.05, secPerQN * 0.3);
    let qn = 0;
    for (let i = 0; i < bar.events.length; i += 1) {
      const ev = bar.events[i];
      if (ev.kind === "note" && bar.startSec + qn * secPerQN >= t - tol) return advanceToLineStart(bar, i);
      qn += toNumber(ev.dur);
    }
    return -1;
  };
  const anchorWithinNote = (bar, index, t) => {
    const [n, d] = bar.meter ?? ctx.headerMeter;
    if (typeof bar.startSec !== "number" || typeof bar.endSec !== "number" || n <= 0 || d <= 0) return false;
    const secPerQN = (bar.endSec - bar.startSec) / (n * 4 / d);
    if (!(secPerQN > 0)) return false;
    const tol = Math.min(0.05, secPerQN * 0.3);
    let qn = 0;
    for (let i = 0; i <= index && i < bar.events.length; i += 1) {
      const ev = bar.events[i];
      if (i === index) return t <= bar.startSec + (qn + toNumber(ev.dur)) * secPerQN + tol;
      qn += toNumber(ev.dur);
    }
    return false;
  };
  const keyChangeAt = (barKey, barIndex) => {
    if (shownKey !== null && !sameKey(barKey, shownKey)) {
      const nt = numberingTonic(barKey, "movable");
      const one = `${nt.letter}${nt.acc === 1 ? "#" : nt.acc === -1 ? "b" : ""}`;
      const prevNt = numberingTonic(shownKey, "movable");
      const prev = `${prevNt.letter}${prevNt.acc === 1 ? "#" : prevNt.acc === -1 ? "b" : ""}`;
      const pcOf = (t) => ((PITCH_OF[t.letter] + t.acc) % 12 + 12) % 12;
      if (pcOf(nt) === pcOf(prevNt)) return null;
      shownKey = barKey;
      if (ctx.notation === "movable") {
        warnings2.push(
          `${voice.name}\uFF1A\u7B2C ${barIndex + 1} \u5C0F\u8282\u8F6C\u8C03\uFF081=${prev} \u2192 1=${one}\uFF09\uFF0C\u5DF2\u5206\u6BB5\u6807\u6CE8`
        );
        return { directive: `@key(${one}4, size=0px)`, mark: `1=${one}` };
      }
      warnings2.push(
        `${voice.name}\uFF1A\u7B2C ${barIndex + 1} \u5C0F\u8282\u8F6C\u8C03\uFF08${prev} \u2192 ${one}\uFF09\uFF0C\u56FA\u5B9A\u8C03\u5DF2\u6302\u300C\u8F6C${one}\u8C03\u300D\u63D0\u793A`
      );
      return { directive: null, mark: `\u8F6C${one}\u8C03` };
    }
    return null;
  };
  let skipBars = 0;
  for (const bar of voice.bars) {
    if (skipBars > 0) {
      skipBars -= 1;
      continue;
    }
    const restRun = ctx.restGroups.get(bar.index);
    if (restRun !== void 0) {
      if (pendingTie !== null) {
        warnings2.push(`\u8FDE\u97F3\u5F27\u672A\u63A5\u4E0A\uFF08\u7B2C ${pendingTie.bar + 1} \u5C0F\u8282\u4E4B\u540E\u662F\u6574\u6BB5\u4F11\u6B62\uFF09\uFF0C\u5DF2\u4E22\u5F03`);
        pendingTie = null;
      }
      const chord = ctx.useChords && !ctx.claimedBars.has(bar.index) ? ctx.chordsByBar.get(bar.index) ?? null : null;
      const kc2 = keyChangeAt(bar.key ?? ctx.key, bar.index);
      const marks = [
        chord ? chordMark(chord, ctx.sugar, bar.key ?? ctx.key) : null,
        kc2 ? annotation("mod", kc2.mark, ctx.sugar) : null
      ].filter((x) => x !== null);
      const foldMeter = bar.meter ?? null;
      let meterPrefix = "";
      if (foldMeter && shownMeter !== null && (foldMeter[0] !== shownMeter[0] || foldMeter[1] !== shownMeter[1])) {
        meterPrefix = `@meter(${foldMeter[0]}, ${foldMeter[1]}) `;
        shownMeter = foldMeter;
        counters.meterChanges += 1;
      }
      chunks.push((kc2?.directive ? kc2.directive + "\n" : "") + meterPrefix + (marks.length ? `@up({@rest(${restRun})}, ${marks.join(", ")}) |` : `@rest(${restRun}) |`));
      chunkBars.push(bar.index);
      chunkSlots.push([]);
      if (chord) {
        ctx.claimedBars.add(bar.index);
        counters.chords += 1;
      }
      counters.restGroups += 1;
      skipBars = restRun - 1;
      continue;
    }
    const tokens = [];
    const barMeter = bar.meter ?? null;
    const barKey = bar.key ?? ctx.key;
    if (barMeter && shownMeter !== null && (barMeter[0] !== shownMeter[0] || barMeter[1] !== shownMeter[1])) {
      tokens.push(`@meter(${barMeter[0]}, ${barMeter[1]})`);
      shownMeter = barMeter;
      counters.meterChanges += 1;
    }
    const firstNoteIndex = bar.events.findIndex((e) => e.kind === "note");
    const firstNote = firstNoteIndex >= 0 ? bar.events[firstNoteIndex] : null;
    const uniform = firstNote?.key !== void 0 && bar.events.every((e) => e.kind !== "note" || e.key !== void 0 && sameKey(e.key, firstNote.key));
    const keyEvIndex = uniform && shownKey !== null && !sameKey(firstNote.key, shownKey) ? firstNoteIndex : -1;
    const kc = keyEvIndex >= 0 ? keyChangeAt(firstNote.key, bar.index) : keyChangeAt(barKey, bar.index);
    const keyMarkAt = keyEvIndex;
    let keyMarkText = kc ? kc.mark : null;
    let sectionMarkText = (
      // 中文短段名：比 "♪ pre-chorus" 这种长英文串清爽，和和弦/转调标记同位堆叠不打架
      ctx.sectionsLabel && bar.index > 0 && sectionMap.has(bar.index) ? SEC_ZH[sectionMap.get(bar.index).label] ?? sectionMap.get(bar.index).label : null
    );
    const secAnchor = sectionMap.get(bar.index)?.t;
    const inlineChords = bar.events.flatMap((e) => e.chords);
    let chordPending = inlineChords[0] ?? null;
    let timelineChord = ctx.useChords && inlineChords.length === 0 && !ctx.claimedBars.has(bar.index) ? ctx.chordsByBar.get(bar.index) ?? null : null;
    const attachIndex = firstNoteIndex >= 0 ? firstNoteIndex : 0;
    let secAt = secAnchor === void 0 ? -1 : sectionMarkIndexOf(bar, secAnchor);
    const hostHasMod = keyMarkText !== null && (keyMarkAt < 0 || attachIndex >= keyMarkAt);
    if (secAt === attachIndex + 1 && ctx.useChords && (chordPending ?? timelineChord) && secAnchor !== void 0 && !hostHasMod && anchorWithinNote(bar, attachIndex, secAnchor)) {
      secAt = attachIndex;
    }
    const sectionMarkAt = secAt >= 0 ? secAt : firstNoteIndex >= 0 ? firstNoteIndex : 0;
    if (pendingTie !== null && pendingTie.bar !== bar.index - 1) {
      warnings2.push(`\u8FDE\u97F3\u5F27\u672A\u63A5\u4E0A\uFF08\u7B2C ${pendingTie.bar + 1} \u5C0F\u8282\u4E4B\u540E\u9694\u4E86\u7A7A\u5C0F\u8282\uFF09\uFF0C\u5DF2\u4E22\u5F03`);
      pendingTie = null;
    }
    let used = ZERO;
    {
      barSlots = [];
      for (const [evIndex, ev] of bar.events.entries()) {
        const rendered = renderEvent(ev, ctx.key, ctx.notation, ctx.octaveShift);
        if (!rendered) {
          warnings2.push(`\u65E0\u6CD5\u8868\u793A\u7684\u65F6\u503C ${ev.dur.num}/${ev.dur.den} \u62CD\uFF08${ev.kind}\uFF09\uFF0C\u5DF2\u8DF3\u8FC7\uFF1A\u5206\u6BCD\u4E0D\u662F 2 \u7684\u5E42\uFF08\u4E09\u8FDE\u97F3\u4E00\u7C7B\uFF09\u8981 jpFun \u7684 @tuplet\uFF0C\u800C\u8F6C\u5199\u7684\u5B50\u62CD\u7F51\u683C\u662F\u4E8C\u8FDB\u5236\u7684\uFF0C\u5F97\u5148\u5728 fromlab \u91CC\u6309 3 \u5B50\u62CD\u5438\u9644`);
          continue;
        }
        const cont = rendered.cont ? " " + rendered.cont : "";
        let thisLabel = ev.tieToNext ? `t${ctx.tieSeq.value += 1}` : null;
        let tieCall = null;
        if (pendingTie !== null) {
          if (ev.kind === "note" && ev.midi === pendingTie.midi) {
            if (thisLabel === null) thisLabel = `t${ctx.tieSeq.value += 1}`;
            tieCall = `@tie(${pendingTie.label}, ${thisLabel})`;
          } else {
            warnings2.push(
              `\u8FDE\u97F3\u5F27\u672A\u63A5\u4E0A\uFF08\u7B2C ${pendingTie.bar + 1} \u5C0F\u8282\u4E4B\u540E\u662F${ev.kind === "rest" ? "\u4F11\u6B62\u7B26" : "\u4E0D\u540C\u97F3\u9AD8\u7684\u97F3"}\uFF09\uFF0C\u5DF2\u4E22\u5F03`
            );
          }
          pendingTie = null;
        }
        let core = rendered.core;
        if (thisLabel !== null) core += `@${thisLabel}`;
        if (ev.tieToNext && thisLabel !== null) {
          pendingTie = { label: thisLabel, midi: ev.midi, bar: bar.index };
          counters.ties += 1;
        }
        const chord = (chordPending ?? timelineChord) && evIndex === attachIndex ? chordPending ?? timelineChord : null;
        const keyText = keyMarkText && (keyMarkAt < 0 || evIndex >= keyMarkAt) ? annotation("mod", keyMarkText, ctx.sugar) : null;
        const secText = sectionMarkText && evIndex === sectionMarkAt ? annotation("sec", sectionMarkText, ctx.sugar) : null;
        const markTexts = [keyText, secText].filter((x) => x !== null);
        const rubyMark = ev.kind === "note" ? ctx.ruby?.get(lyricKey(voice.name, bar.index, evIndex)) : void 0;
        const withRuby = (token) => rubyMark ? `@down({${token}}, ${annotation("ruby", rubyMark, ctx.sugar)})` : token;
        if (ctx.useChords && chord) {
          const allMarks = [chordMark(chord, ctx.sugar, barKey), ...markTexts];
          tokens.push(withRuby(`@up({${core}}, ${allMarks.join(", ")})`) + cont);
          if (chordPending) chordPending = null;
          else timelineChord = null;
          ctx.claimedBars.add(bar.index);
          counters.chords++;
        } else if (markTexts.length) {
          tokens.push(withRuby(`@up({${core}}, ${markTexts.join(", ")})`) + cont);
        } else {
          tokens.push(withRuby(core) + cont);
        }
        if (keyText) keyMarkText = null;
        if (secText) sectionMarkText = null;
        if (tieCall !== null) tokens.push(tieCall);
        barSlots.push(slotOf(bar.index, evIndex));
        used = add(used, ev.dur);
        if (ev.kind === "note") counters.notes++;
      }
      if (bar.events.length > 0) sectionMarkText = null;
      if (chordPending && ctx.useChords) skippedChords.push(`\u7B2C ${bar.index + 1} \u5C0F\u8282 ${chordPending}\uFF08\u65E0\u97F3\u7B26\u53EF\u6302\uFF09`);
    }
    const barQN = bar.meter ? barLength(bar.meter) : ctx.barQN;
    if (!eq(used, barQN)) {
      const missing = sub(barQN, used);
      if (missing.num > 0 && (bar.index > 0 || tokens.length === 0) && !(bar.noPad && tokens.length > 0)) {
        const pad = splitBarPadding(missing);
        if (pad.length > 0) {
          const carry = tokens.length === 0 ? chordPending ?? timelineChord : null;
          if (ctx.useChords && carry && !ctx.claimedBars.has(bar.index)) {
            const [head, ...tail] = pad[0].trim().split(/\s+/);
            const marks = [
              chordMark(carry, ctx.sugar, barKey),
              keyMarkText ? annotation("mod", keyMarkText, ctx.sugar) : null,
              sectionMarkText ? annotation("sec", sectionMarkText, ctx.sugar) : null
            ].filter((x) => x !== null);
            tokens.push(`@up({${head}}, ${marks.join(", ")})` + (tail.length > 0 ? " " + tail.join(" ") : ""), ...pad.slice(1));
            ctx.claimedBars.add(bar.index);
            counters.chords += 1;
            if (chordPending) chordPending = null;
            else timelineChord = null;
            keyMarkText = null;
            sectionMarkText = null;
          } else {
            tokens.push(...pad);
          }
          for (let k = 0; k < pad.length; k += 1) barSlots.push("");
          counters.padded++;
        } else {
          warnings2.push(`\u7B2C ${bar.index} \u5C0F\u8282\u5C11 ${toNumber(missing)} \u62CD\uFF0C\u65E0\u6CD5\u7528\u4F11\u6B62\u8865\u9F50`);
        }
      } else if (missing.num < 0) {
        warnings2.push(`\u7B2C ${bar.index} \u5C0F\u8282\u591A ${-toNumber(missing)} \u62CD\uFF08\u4FDD\u7559\u539F\u6837\uFF09`);
      }
    }
    if (ctx.useChords && (chordPending ?? timelineChord) && !ctx.claimedBars.has(bar.index)) {
      counters.chordsDropped += 1;
      if (counters.chordsDropped <= 5) {
        warnings2.push(`\u7B2C ${bar.index + 1} \u5C0F\u8282\u7684\u548C\u5F26 ${chordPending ?? timelineChord} \u6302\u4E0D\u4E0A\uFF08\u8BE5\u5C0F\u8282\u6CA1\u6709\u53EF\u7528\u4E8B\u4EF6\uFF09`);
      }
    }
    chunks.push((kc?.directive ? kc.directive + "\n" : "") + (tokens.length ? tokens.join(" ") : "") + " |");
    chunkBars.push(bar.index);
    chunkSlots.push(barSlots);
  }
  return { chunks, chunkBars, chunkSlots };
}
function generateSource(score, options = {}) {
  const warnings2 = [...score.warnings];
  const barsPerLine = Math.max(1, options.barsPerLine ?? 4);
  const useChords = options.chords !== false;
  const notation = options.notation === "movable" ? "movable" : "fixed";
  const { voice, label: pickedLabel } = chooseVoice(score, options.voice);
  let label = pickedLabel;
  const key = options.keyOverride ? (
    // 走 parseKey：顺带做等音归一化，并让调号 signature 跟随新主音
    parseKey(options.keyOverride.trim(), warnings2)
  ) : score.key;
  const bpm = options.bpmOverride ?? score.bpm ?? null;
  const barQN = barLength(score.meter);
  const skippedChords = [];
  const nt = numberingTonic(key, notation);
  const oneLabel = `${nt.letter}${nt.acc === 1 ? "#" : nt.acc === -1 ? "b" : ""}`;
  const keyAccidental = key.tonicAcc === 1 ? "#" : key.tonicAcc === -1 ? "b" : "";
  const originalKey = `${key.tonic}${keyAccidental}${key.minor ? "m" : ""}`;
  const keyLabel = notation === "fixed" ? `\u56FA\u5B9A\u8C03 1=C\uFF08\u8C03\u6027 ${originalKey}\uFF09` : key.minor ? `${originalKey}\uFF08\u9996\u8C03 1=${oneLabel}\uFF09` : `${originalKey}\uFF081=${oneLabel}\uFF09`;
  const header = [];
  const metaTitle2 = typeof options.meta?.title === "string" ? options.meta.title.trim() : "";
  let metaArtist = typeof options.meta?.artist === "string" ? options.meta.artist.trim() : "";
  let title = options.title?.trim() || score.title || metaTitle2 || "\u672A\u547D\u540D";
  if (!metaArtist && title.includes(" - ")) {
    const cut = title.indexOf(" - ");
    metaArtist = title.slice(0, cut).trim();
    title = title.slice(cut + 3).trim();
  } else if (metaArtist && title.startsWith(`${metaArtist} - `)) {
    title = title.slice(metaArtist.length + 3).trim();
  }
  const clip = (s, n) => s.length > n ? `${s.slice(0, n - 1)}\u2026` : s;
  header.push(`H.title: ${clip(title, 32)}`);
  if (metaArtist) header.push(`H.author: ${clip(metaArtist, 32)}`);
  const subtitleParts = [];
  if (options.subtitle) subtitleParts.push(options.subtitle);
  const metaAlbum = typeof options.meta?.album === "string" ? options.meta.album.trim() : "";
  if (metaAlbum) subtitleParts.push(`\u4E13\u8F91\uFF1A${metaAlbum}`);
  const breakAt = (text, limit) => {
    if (text.length <= limit) return text.length;
    const slice = text.slice(0, limit);
    const candidates = [" ", "\u3000", "\u3001", "\uFF0C", "\u30FB", "/", "\uFF08", "\u201C", "\u300C", "\u300E", "("];
    const idx = Math.max(...candidates.map((c) => slice.lastIndexOf(c)));
    if (idx <= limit * 0.5) return limit;
    const at = slice[idx];
    return idx + (at === " " || at === "\u3000" ? 1 : 0);
  };
  const subLines = [];
  for (const part of subtitleParts) {
    let rest = part;
    while (rest.length > 38 && subLines.length < 3) {
      const cut = breakAt(rest, 38);
      subLines.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (subLines.length < 3) subLines.push(rest);
  }
  while (subLines.length > 3) subLines.pop();
  if (subLines.length === 3) subLines[2] = clip(subLines[2], 38);
  for (const line of subLines) header.push(`H.subtitle: ${line}`);
  const sigTonic = numberingTonic(key, notation);
  const sigKey = `1=${sigTonic.letter}${sigTonic.acc === 1 ? "#" : sigTonic.acc === -1 ? "b" : ""}`;
  const sigMeter = `${score.meter[0]}/${score.meter[1]}`;
  if (notation === "fixed" || key.minor) {
    header.push(`H.left: {@key(${sigTonic.letter}${sigTonic.acc === 1 ? "#" : sigTonic.acc === -1 ? "b" : ""}) @meter(${score.meter[0]},${score.meter[1]}) @text("\uFF08\u8C03\u6027 ${originalKey}\uFF09")}`);
  } else {
    header.push(`H.signature: ${sigKey} ${sigMeter}`);
  }
  if (bpm) header.push(`H.tempo: ${Math.round(bpm)}`);
  const barSec = bpm ? toNumber(barQN) * 60 / bpm : null;
  const chordTimeline = options.chordTimeline ?? [];
  const totalBars = Math.max(1, ...score.voices.map((v) => v.bars.length));
  const chordsByBar = /* @__PURE__ */ new Map();
  const downbeats = options.downbeats ?? [];
  const barStart = (bar) => {
    if (downbeats.length > 1) {
      if (bar < downbeats.length) return downbeats[bar];
      const lastSpan = downbeats[downbeats.length - 1] - downbeats[downbeats.length - 2];
      return downbeats[downbeats.length - 1] + (bar - downbeats.length + 1) * lastSpan;
    }
    return barSec === null ? null : bar * barSec;
  };
  if ((downbeats.length > 1 || barSec !== null) && chordTimeline.length > 0) {
    for (let bar = 0; bar < totalBars; bar += 1) {
      const t = barStart(bar);
      if (t === null) break;
      const nextT = barStart(bar + 1);
      const tolerance = nextT !== null && nextT > t ? (nextT - t) / 2 : (barSec ?? 0) / 2;
      let hit = null;
      for (const c of chordTimeline) {
        if (c.start <= t + tolerance) hit = c.symbol;
        else break;
      }
      if (hit) chordsByBar.set(bar, hit);
    }
  }
  if (chordTimeline.length > 0 && barSec === null) {
    warnings2.push("ABC \u91CC\u6CA1\u6709\u901F\u5EA6\u4FE1\u606F\uFF0C\u65E0\u6CD5\u628A chord.lab \u5BF9\u9F50\u5230\u5C0F\u8282\uFF0C\u548C\u5F26\u6807\u8BB0\u5DF2\u8DF3\u8FC7");
  }
  const claimedBars = /* @__PURE__ */ new Set();
  const tieSeq = { value: 0 };
  const counters = { notes: 0, chords: 0, chordsDropped: 0, padded: 0, ties: 0, meterChanges: 0, restGroups: 0 };
  let lyricByEvent = null;
  let lyricRubyByEvent = null;
  let lyricLineStartKeys = null;
  let lyricVoiceName = null;
  let lyricStats = void 0;
  const renderVoice = (v) => renderVoiceBars(
    v,
    {
      key,
      notation,
      octaveShift,
      barQN,
      useChords,
      chordsByBar,
      claimedBars,
      headerMeter: score.meter,
      headerKey: key,
      sectionsByBar: score.sectionsByBar,
      sectionsLabel: options.sectionsLabel !== false,
      sectionsBlank: options.sectionsBlank !== false,
      restGroups,
      sugar: options.sugar !== false,
      tieSeq,
      lyrics: v.name === lyricVoiceName ? lyricByEvent ?? void 0 : void 0,
      ruby: v.name === lyricVoiceName ? lyricRubyByEvent ?? void 0 : void 0,
      lineStartKeys: v.name === lyricVoiceName ? lyricLineStartKeys ?? void 0 : void 0
    },
    warnings2,
    skippedChords,
    counters
  );
  const wantedAll = options.allVoices === true || (options.voice ?? "").toLowerCase() === "all";
  let targets = [];
  let mergeToFull = false;
  if (wantedAll) {
    const singable = score.voices.filter((v) => v.noteCount > 0);
    if (singable.length >= 2) {
      const share = score.voiceOverlapShare ?? sharedBarShare(singable);
      if (score.mergedVoice && share < MERGED_VOICE_SHARE_LIMIT) {
        mergeToFull = true;
        targets = [{ voice: score.mergedVoice, name: "\u5B8C\u6574\u5355\u65CB\u5F8B" }];
        label = "\u5B8C\u6574\u5355\u65CB\u5F8B\uFF08\u4EBA\u58F0 + \u5668\u4E50\uFF09";
        warnings2.push(
          `\u4E24\u6761\u58F0\u90E8\u53EA\u6709 ${(share * 100).toFixed(1)}% \u7684\u65F6\u95F4\u540C\u65F6\u6709\u97F3\uFF1A\u8FD9\u662F\u6A21\u578B\u7684\u4E00\u6761\u5355\u65CB\u5F8B\u7EBF\u6309 Vocal/Ins \u6807\u7B7E\u5207\u6BB5\uFF0C\u5DF2\u5408\u5E76\u6210\u4E00\u6761\u5B8C\u6574\u5355\u65CB\u5F8B\uFF08\u524D\u594F/\u95F4\u594F/\u5C3E\u594F\u4E0D\u518D\u5199\u4F11\u6B62\uFF09\u3002\u771F\u53CC\u58F0\u90E8\u8BF7\u7528 --stems \u5206\u79BB\u540E\u518D\u5404\u8F6C\u4E00\u904D\u3002`
        );
      } else {
        targets = singable.map((v) => ({ voice: v, name: prettyVoiceName(v.name) }));
      }
    } else {
      warnings2.push("\u53EA\u627E\u5230 1 \u4E2A\u542B\u97F3\u7B26\u7684\u58F0\u90E8\uFF0C\u6309\u5355\u58F0\u90E8\u8F93\u51FA");
      targets = [{ voice, name: prettyVoiceName(voice.name) }];
    }
  } else {
    targets = [{ voice, name: prettyVoiceName(voice.name) }];
  }
  {
    const lines = options.lyrics ?? [];
    const solfa = options.solfa === true;
    if (lines.length > 0 || solfa) {
      const wanted = options.lyricVoice?.trim();
      const isVocal = (v) => VOCAL_VOICE_RE.test(v.name);
      const target = wanted ? targets.find((t) => t.voice.name === wanted || t.name === wanted) : targets.find((t) => isVocal(t.voice)) ?? (targets.length === 1 ? targets[0] : void 0);
      if (!target) {
        if (!options.lyricAnchorOnly) {
          warnings2.push(`\u6B4C\u8BCD\u901A\u9053\u8DF3\u8FC7\uFF1A${lines.length > 0 ? `${lines.length} \u884C\u6B4C\u8BCD` : "\u8865\u5531\u540D"}\u6CA1\u6709\u53EF\u914D\u7684\u4EBA\u58F0\u58F0\u90E8\uFF08\u7528 --lyric-voice \u6307\u5B9A\uFF09`);
        }
      } else {
        const barsByIndex = new Map(target.voice.bars.map((b) => [b.index, b]));
        const sectionStarts = (score.sectionsByBar ?? []).map((s) => s.t ?? barsByIndex.get(s.bar)?.startSec).filter((t) => typeof t === "number");
        const plan = planLyrics(target.voice, lines, { sectionStarts, solfa });
        const anchorOnly = options.lyricAnchorOnly === true;
        const subject = lines.length > 0 ? `${lines.length} \u884C\u6B4C\u8BCD` : "\u5531\u540D";
        if (!plan) {
          if (!anchorOnly) warnings2.push(`\u6B4C\u8BCD\u901A\u9053\u8DF3\u8FC7\uFF1A${subject}\u914D\u4E0D\u4E0A\uFF08\u5C0F\u8282\u6CA1\u6709\u771F\u5B9E\u79D2\u6570\u951A\u70B9\uFF0C\u6216\u8BE5\u58F0\u90E8\u6CA1\u6709\u97F3\uFF09`);
        } else {
          if (!anchorOnly) warnings2.push(...plan.warnings);
          if (plan.byEvent.size === 0) {
            if (!anchorOnly) {
              warnings2.push(`\u6B4C\u8BCD\u901A\u9053\uFF1A${subject}\u4E00\u4E2A\u90FD\u6CA1\u914D\u4E0A\uFF08${lines.length > 0 ? "\u6B4C\u8BCD\u65F6\u95F4\u4E0E\u97F3\u7B26\u5BF9\u4E0D\u4E0A" : "\u8BE5\u58F0\u90E8\u6CA1\u6709\u8BA4\u5F97\u51FA\u97F3\u9AD8\u7684\u97F3"}\uFF09`);
            }
          } else {
            lyricVoiceName = target.voice.name;
            lyricLineStartKeys = plan.lineStartKeys;
            if (!anchorOnly) {
              lyricByEvent = plan.byEvent;
              lyricRubyByEvent = plan.rubyByEvent;
              lyricStats = {
                voice: target.name,
                lines: plan.stats.lines,
                exact: plan.stats.exact,
                melisma: plan.stats.melisma,
                overflow: plan.stats.overflow,
                packed: plan.stats.packed,
                borrowed: plan.stats.borrowed,
                unmatched: plan.stats.unmatched,
                missing: plan.stats.missing,
                slots: 0,
                ...plan.solfaFilled > 0 ? { solfa: plan.solfaFilled } : {}
              };
            }
          }
        }
      }
    }
  }
  const restGroups = /* @__PURE__ */ new Map();
  {
    const mode = options.collapseRests === true ? "force" : options.collapseRests === false ? "off" : "auto";
    if (mode !== "off" && targets.length > 0) {
      const isEmptyBar = (v, i2) => {
        const b = v.bars[i2];
        if (!b) return false;
        return b.events.length === 0 || b.events.every((e) => e.kind === "rest");
      };
      const total = targets[0].voice.bars.length;
      const droppedChords = [];
      let i = 0;
      while (i < total) {
        if (!targets.every((t) => isEmptyBar(t.voice, i))) {
          i += 1;
          continue;
        }
        let j = i;
        while (j < total && targets.every((t) => isEmptyBar(t.voice, j))) j += 1;
        const n = j - i;
        if (n >= 2) {
          const symbols2 = /* @__PURE__ */ new Set();
          for (let k = i; k < j; k += 1) {
            const sym = chordsByBar.get(k);
            if (sym) symbols2.add(sym);
          }
          const safe = !useChords || symbols2.size <= 1;
          if (safe || mode === "force") {
            restGroups.set(i, n);
            if (symbols2.size > 1) {
              droppedChords.push(`\u7B2C ${i + 1} \u5C0F\u8282\u8D77 ${n} \u5C0F\u8282\uFF08${[...symbols2].join("/")}\uFF09`);
            }
          }
        }
        i = j;
      }
      if (restGroups.size > 0) {
        let folded = 0;
        for (const v of restGroups.values()) folded += v - 1;
        warnings2.push(`\u8FDE\u7EED\u6574\u5C0F\u8282\u4F11\u6B62\uFF1A${restGroups.size} \u6BB5\u5171 ${folded} \u5C0F\u8282\u6298\u6210 @rest(n)`);
      }
      if (droppedChords.length > 0) {
        warnings2.push(
          `\u6298\u53E0\u65F6\u4E22\u6389\u7684\u548C\u5F26\u6807\u6CE8\uFF08${droppedChords.length} \u6BB5\uFF0C\u53EA\u4FDD\u7559\u6BCF\u6BB5\u7B2C\u4E00\u4E2A\uFF09\uFF1A` + droppedChords.join("\uFF1B")
        );
      }
    }
  }
  const shiftInfo = resolveOctaveShift(
    mergeToFull ? [voice] : targets.map((t) => t.voice),
    options.octaveShift
  );
  const octaveShift = shiftInfo.shift;
  const blockChunkBars = [];
  const blocks = targets.map((t) => {
    const rv = renderVoice(t.voice);
    return {
      name: t.name,
      bars: rv.chunks,
      chunkBars: rv.chunkBars,
      chunkSlots: rv.chunkSlots,
      lyric: t.voice.name === lyricVoiceName
    };
  });
  blockChunkBars.push(...blocks.map((b) => b.chunkBars));
  const noteOnly = noteOnlyText;
  const isWholeBarRestLine = (line) => {
    const s = noteOnly(line);
    return isRestOnly(s) && /^0[./]*(?: -[./]*)*$/.test(s);
  };
  const repeatedBars = [];
  const dropIndices = /* @__PURE__ */ new Set();
  if (blocks.length > 0) {
    const main2 = blocks[0].bars;
    for (let index = 1; index < main2.length; index += 1) {
      const prev = noteOnly(main2[index - 1]);
      const cur = noteOnly(main2[index]);
      if (cur === "" || prev === "" || cur !== prev) continue;
      if (isRestOnly(prev)) continue;
      repeatedBars.push(index + 1);
      dropIndices.add(index);
    }
  }
  const droppedBars = [];
  const explicitDrops = Array.isArray(options.dropBars) ? options.dropBars : null;
  const shouldDrop = explicitDrops !== null ? explicitDrops.length > 0 : options.dedupeAdjacentBars === true;
  if (shouldDrop) {
    const toDrop = new Set(
      (explicitDrops ?? repeatedBars).map((barNo) => barNo - 1).filter((index) => index >= 0)
    );
    if (explicitDrops === null) for (const index of dropIndices) toDrop.add(index);
    for (const block of blocks) {
      block.bars = block.bars.filter((_, index) => !toDrop.has(index));
      block.chunkBars = block.chunkBars.filter((_, index) => !toDrop.has(index));
      block.chunkSlots = block.chunkSlots.filter((_, index) => !toDrop.has(index));
    }
    droppedBars.push(...[...toDrop].map((index) => index + 1).sort((a, b) => a - b));
  }
  const multiVoice = blocks.length > 1;
  const labelFinal = multiVoice ? blocks.map((b) => b.name).join(" + ") : label;
  if (multiVoice) {
    const maxBars0 = Math.max(...blocks.map((b) => b.bars.length));
    const fullBarRest = restToken(durationToToken(barQN) ?? { suffix: "", dashes: 0, extra: "" }) + " |";
    for (const block of blocks) {
      while (block.bars.length < maxBars0) {
        block.bars.push(fullBarRest);
        block.chunkSlots.push([""]);
        counters.padded += 1;
      }
    }
  }
  const planBreaks = (perLine) => {
    const breakAfter2 = /* @__PURE__ */ new Set();
    const total = Math.max(...blocks.map((b) => b.bars.length));
    if (perLine !== null) {
      for (let i = perLine; i < total; i += perLine) breakAfter2.add(i - 1);
      return breakAfter2;
    }
    {
      const weights = [];
      const wholeRest = [];
      const sung = blocks.find((b) => b.lyric) ?? null;
      for (let i = 0; i < total; i += 1) {
        weights.push(Math.max(...blocks.map((b) => noteOnly(b.bars[i] ?? "").length)));
        wholeRest.push(blocks.every((b) => isWholeBarRestLine(b.bars[i] ?? "")));
      }
      const restQn = toNumber(barQN);
      const restPitch = Math.max(30, 66.5 * Math.sqrt(restQn) - 19.7);
      const CONTENT_W = 730;
      const restMax = Math.max(barsPerLine, Math.floor(CONTENT_W / restPitch));
      const restMinFit = Math.max(2, Math.ceil(CONTENT_W * 0.5 / restPitch));
      const runAt = new Array(total).fill(0);
      for (let i = 0; i < total; ) {
        if (!wholeRest[i]) {
          i += 1;
          continue;
        }
        let end = i;
        while (end < total && wholeRest[end]) end += 1;
        runAt[i] = end - i;
        i = end;
      }
      let w = 0, count = 0;
      const rowSlots = [];
      for (let i = 0; i < total; ) {
        const n = runAt[i];
        if (n >= restMinFit && n > barsPerLine) {
          let joined = count;
          if (joined >= barsPerLine) {
            breakAfter2.add(i - 1);
            joined = 0;
          }
          const slots = n + joined;
          const kMin = Math.ceil(slots / restMax);
          const kMax = Math.max(1, Math.floor(slots / restMinFit));
          const k = Math.min(kMin, kMax);
          const base = Math.floor(slots / k);
          const extra = slots % k;
          let pos = i - joined;
          for (let r = 0; r < k; r += 1) {
            const size = base + (r < extra ? 1 : 0);
            pos += size;
            if (pos < i + n) breakAfter2.add(pos - 1);
          }
          i += n;
          if (i < total) breakAfter2.add(i - 1);
          w = 0;
          count = 0;
          rowSlots.length = 0;
          continue;
        }
        const bw = weights[i];
        const barSlots = sung ? sung.chunkSlots[i] ?? [] : [];
        const lyricOver = rowSlots.length > 0 && !lyricRowFits(rowSlots.concat(barSlots));
        if (lyricOver || count >= 2 && (w + bw > LINE_BUDGET || count >= barsPerLine)) {
          breakAfter2.add(i - 1);
          w = 0;
          count = 0;
          rowSlots.length = 0;
        }
        w += bw;
        count += 1;
        for (const s of barSlots) rowSlots.push(s);
        i += 1;
      }
    }
    return breakAfter2;
  };
  let breakAfter = planBreaks(options.barsPerLine ?? null);
  const computeSectionStarts = (plan) => {
    const starts = /* @__PURE__ */ new Set();
    const secMap = new Map((score.sectionsByBar ?? []).map((s) => [s.bar, s.label]));
    const bars0 = blocks[0]?.chunkBars ?? [];
    for (let i = 1; i < bars0.length; i += 1) {
      if (secMap.has(bars0[i]) && plan.has(i - 1)) starts.add(i);
    }
    return starts;
  };
  const sectionLineStarts = computeSectionStarts(breakAfter);
  const lyricBlock = blocks.find((b) => b.lyric) ?? null;
  const lyricSlots = lyricBlock ? lyricBlock.chunkSlots.flat() : [];
  const lyricText = lyricSlots.some((s) => s !== "") ? renderLyricLine(lyricSlots) : "";
  if (lyricStats) lyricStats.slots = lyricSlots.length;
  const chunks0 = blocks[0]?.bars ?? [];
  const buildSingleBody = (plan = breakAfter) => {
    const starts = computeSectionStarts(plan);
    const body = [];
    if (lyricText) {
      body.push("N: {");
      chunks0.forEach((chunk, index) => {
        const isBreak = plan.has(index) && index + 1 < chunks0.length;
        const secBr = isBreak && starts.has(index + 1) ? " @br(2)" : " @br()";
        body.push(chunk + (isBreak ? secBr : ""));
      });
      body[body.length - 1] += "}";
      body.push(`L: ${lyricText}`);
    } else {
      for (let i = 0; i < chunks0.length; i += 1) {
        if (starts.has(i)) body.push("");
        body.push(chunks0[i]);
        if (plan.has(i) && i + 1 < chunks0.length) body.push("");
      }
    }
    return body;
  };
  let bodyLines;
  if (!multiVoice) {
    bodyLines = buildSingleBody();
  } else {
    const maxBars = Math.max(...blocks.map((b) => b.bars.length));
    const lines = ["V{}:"];
    for (const block of blocks) {
      lines.push(`N(${block.name}): {`);
      block.bars.forEach((bar, index) => {
        const isBreak = breakAfter.has(index) && index + 1 < maxBars;
        const secBr = isBreak && sectionLineStarts.has(index + 1) ? " @br(2)" : " @br()";
        lines.push(bar + (isBreak ? secBr : ""));
      });
      lines[lines.length - 1] += "}";
      if (lyricText && block.lyric) lines.push(`L: ${lyricText}`);
    }
    bodyLines = lines;
  }
  const notesLines = ["% SheetSage2 \u2192 jpFun \u7B80\u8C31 \xB7 \u7531\u63D2\u4EF6 sheet2jp \u751F\u6210"];
  if (keyLabel) notesLines.push(`% \u8C03\u6027\uFF1A${keyLabel}`);
  if (bpm) notesLines.push(`% \u901F\u5EA6\uFF1A${Math.round(bpm)} BPM`);
  if (droppedBars.length > 0) {
    const shown = droppedBars.slice(0, 8).join("\u3001");
    notesLines.push(`% \u5DF2\u5220\u9664\u4E0E\u524D\u4E00\u8282\u97F3\u7B26\u5B8C\u5168\u76F8\u540C\u7684 ${droppedBars.length} \u4E2A\u5C0F\u8282\uFF1A\u7B2C ${shown}${droppedBars.length > 8 ? " \u2026" : ""} \u5C0F\u8282`);
  } else if (repeatedBars.length > 0) {
    const shown = repeatedBars.slice(0, 8).join("\u3001");
    notesLines.push(`% \u6709 ${repeatedBars.length} \u5904\u76F8\u90BB\u5C0F\u8282\u97F3\u7B26\u5B8C\u5168\u76F8\u540C\uFF08\u6765\u81EA\u8F6C\u5199\uFF0C\u53EF\u80FD\u662F\u788E\u97F3\u91CD\u590D\uFF09\uFF1A\u7B2C ${shown}${repeatedBars.length > 8 ? " \u2026" : ""} \u5C0F\u8282`);
  }
  if (skippedChords.length > 0) {
    const head = skippedChords.slice(0, 3).join("\u3001");
    const more = skippedChords.length > 3 ? ` \u2026\u5171 ${skippedChords.length} \u5904` : "";
    notesLines.push(`% \u672A\u6302\u4E0A\u7684\u548C\u5F26\uFF1A${head}${more}`);
  }
  const headerText = header.join("\n").replace("@@VOICE_LABEL@@", labelFinal);
  const compose = (body) => [headerText, notesLines.join("\n"), body.join("\n"), ""].filter((part) => part.trim()).join("\n\n");
  const MIN_LINE_PX = 730 / 2;
  const measureLayout = (src) => {
    const compiled = compileJpFun(src);
    const boxes = /* @__PURE__ */ new Map();
    const objects = layoutNodes(compiled);
    for (const obj of objects) {
      if (obj.layoutLine === void 0 || !obj.box) continue;
      const cur = boxes.get(obj.layoutLine) ?? { x0: Infinity, x1: -Infinity, bars: 0, cols: [] };
      cur.x0 = Math.min(cur.x0, obj.box.x);
      cur.x1 = Math.max(cur.x1, obj.box.x + obj.box.w);
      const name = obj.ast?.constructor?.name ?? "";
      if (name === "BarNode") cur.bars += 1;
      else if (/^(Note|Dash|Rest)Node$/.test(name) && obj.box.w > 0) cur.cols.push({ x: obj.box.x, w: obj.box.w });
      boxes.set(obj.layoutLine, cur);
    }
    const lines = [...boxes.keys()].sort((a, b) => a - b).map((k) => boxes.get(k)).filter((b) => b.bars > 0);
    let minGap = Infinity;
    for (const line of lines) {
      const cols = line.cols.sort((a, b) => a.x - b.x);
      for (let i = 1; i < cols.length; i += 1) {
        minGap = Math.min(minGap, cols[i].x - (cols[i - 1].x + cols[i - 1].w));
      }
    }
    return { widths: lines.map((b) => b.x1 - b.x0), minGap: Number.isFinite(minGap) ? minGap : 999 };
  };
  const shortStats = (body) => {
    try {
      const { widths, minGap } = measureLayout(compose(body));
      return { shorts: widths.slice(0, -1).filter((w) => w < MIN_LINE_PX).length, minGap, widths };
    } catch {
      return { shorts: 0, minGap: 999, widths: [] };
    }
  };
  if (!multiVoice && !lyricText && options.barsPerLine == null) {
    const base = shortStats(bodyLines);
    if (base.shorts > 0) {
      let best = { shorts: base.shorts, plan: breakAfter, body: bodyLines };
      for (const grid of [5, 6, 7]) {
        const plan = planBreaks(grid);
        const body = buildSingleBody(plan);
        const { shorts, minGap } = shortStats(body);
        if (minGap < 4) continue;
        if (shorts < best.shorts) best = { shorts, plan, body };
        if (best.shorts === 0) break;
      }
      if (best.plan !== breakAfter) {
        breakAfter = best.plan;
        bodyLines = best.body;
      }
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const measured = shortStats(bodyLines);
        if (measured.shorts === 0) break;
        const ends = [];
        let idx = -1;
        let pending = false;
        for (const line of bodyLines) {
          if (line.includes("|")) {
            idx += 1;
            pending = true;
          } else if (!line.trim() && pending) {
            ends.push(idx);
            pending = false;
          }
        }
        if (pending) ends.push(idx);
        let improved = false;
        for (let k = 0; k + 1 < ends.length; k += 1) {
          const end = ends[k];
          if (!(measured.widths[k] < MIN_LINE_PX)) continue;
          if (end + 1 >= chunks0.length) break;
          if (ends[k + 1] <= end + 1) continue;
          if (isWholeBarRestLine(chunks0[end + 1] ?? "")) continue;
          breakAfter.delete(end);
          breakAfter.add(end + 1);
          const candidate = buildSingleBody(breakAfter);
          const after = shortStats(candidate);
          const donorOk = after.widths[k + 1] === void 0 || after.widths[k + 1] >= MIN_LINE_PX;
          if (after.widths[k] !== void 0 && after.widths[k] >= MIN_LINE_PX && donorOk) {
            bodyLines = candidate;
            improved = true;
            break;
          }
          breakAfter.add(end);
          breakAfter.delete(end + 1);
        }
        if (!improved) break;
      }
    }
  }
  const source = compose(bodyLines);
  return {
    source,
    warnings: warnings2,
    stats: {
      voice: labelFinal,
      multiVoice,
      bars: Math.max(...blocks.map((b) => b.bars.length)),
      notes: counters.notes,
      chords: counters.chords,
      key: keyLabel,
      notation,
      octaveShift,
      octaveShiftReason: shiftInfo.reason,
      repeatedBars,
      droppedBars,
      meter: `${score.meter[0]}/${score.meter[1]}`,
      bpm,
      paddedBars: counters.padded,
      chordsDropped: counters.chordsDropped,
      skippedChords,
      lyrics: lyricStats
    },
    lyricPlan: lyricByEvent && lyricVoiceName ? { voice: lyricVoiceName, byEvent: lyricByEvent } : void 0,
    lyricLineStarts: lyricLineStartKeys ?? void 0
  };
}

// src/gridcheck.ts
import { existsSync as existsSync4, readFileSync as readFileSync3 } from "node:fs";
import { join as join4 } from "node:path";
function firstColumn(path) {
  if (!existsSync4(path)) return { values: [], lines: [] };
  const values = [];
  const lines = [];
  let n = 0;
  for (const line of readFileSync3(path, "utf8").split(/\r?\n/)) {
    n += 1;
    const p = line.trim().split(/\s+/);
    if (p.length === 0 || p[0] === "") continue;
    const v = Number(p[0]);
    if (Number.isFinite(v)) {
      values.push(v);
      lines.push(n);
    }
  }
  return { values, lines };
}
function monotonic(values, strict) {
  let violations = 0;
  let firstAt = null;
  for (let i = 1; i < values.length; i += 1) {
    const bad = strict ? values[i] <= values[i - 1] : values[i] < values[i - 1];
    if (bad) {
      violations += 1;
      if (firstAt === null) firstAt = i;
    }
  }
  return { ok: violations === 0, violations, firstAt };
}
function readEvents(path) {
  if (!existsSync4(path)) return null;
  const times = [];
  const subbeats = [];
  const lines = [];
  let n = 0;
  for (const line of readFileSync3(path, "utf8").split(/\r?\n/)) {
    n += 1;
    const p = line.split("	");
    if (p.length < 2) continue;
    const t = Number(p[0]);
    const s = Number(p[1]);
    if (!Number.isFinite(t) || !Number.isFinite(s)) continue;
    times.push(t);
    subbeats.push(s);
    lines.push(n);
  }
  return { times, subbeats, lines };
}
function readBeatRows(path) {
  if (!existsSync4(path)) return null;
  const times = [];
  const beatsInBar = [];
  const perBar = [];
  const lines = [];
  let n = 0;
  for (const line of readFileSync3(path, "utf8").split(/\r?\n/)) {
    n += 1;
    const p = line.trim().split(/\s+/);
    if (p.length < 4) continue;
    const t = Number(p[0]);
    const b = Number(p[1]);
    const nbeats = Number(p[2]);
    if (![t, b, nbeats].every(Number.isFinite)) continue;
    times.push(t);
    beatsInBar.push(b);
    perBar.push(nbeats);
    lines.push(n);
  }
  return { times, beatsInBar, perBar, lines };
}
function lineAt(lines, index) {
  return lines[index ?? 0] ?? (index ?? 0) + 1;
}
function median(values) {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
function checkGridConsistency(score, dir, beatsPerBarHint) {
  const issues = [];
  const scoreBars = Math.max(...score.voices.map((v) => v.bars.length), 0);
  const emptyBars = score.voices.length === 0 ? 0 : score.voices[0].bars.filter((b) => !b.events.some((e) => e.kind === "note")).length;
  const downbeatRows = firstColumn(join4(dir, "downbeat.lab"));
  const downbeats = downbeatRows.values;
  const beatRows = readBeatRows(join4(dir, "beat.lab"));
  const ev = readEvents(join4(dir, "events.tsv"));
  if (downbeats.length > 0) {
    const delta = scoreBars - downbeats.length;
    const tol = Math.max(2, Math.ceil(downbeats.length * 0.02));
    if (delta > tol) {
      issues.push({
        code: "bars-exceed-downbeats",
        severity: "warning",
        message: `\u8C31\u9762 ${scoreBars} \u5C0F\u8282\uFF0C\u6BD4 downbeat.lab \u7684 ${downbeats.length} \u4E2A\u4E0B\u62CD\u591A\u51FA ${delta} \u5C0F\u8282\uFF08\u8D85\u51FA\u5BB9\u5DEE ${tol}\uFF09\u2014\u2014\u7591\u4F3C\u51ED\u7A7A\u591A\u51FA\u5C0F\u8282\uFF0C\u91CD\u70B9\u67E5\u5206\u6BB5\u5408\u5E76\u4E0E\u5F31\u8D77`
      });
    } else if (-delta > tol) {
      issues.push({
        code: "bars-below-downbeats",
        severity: "warning",
        message: `\u8C31\u9762 ${scoreBars} \u5C0F\u8282\uFF0C\u6BD4 downbeat.lab \u7684 ${downbeats.length} \u4E2A\u4E0B\u62CD\u5C11 ${-delta} \u5C0F\u8282\uFF08\u8D85\u51FA\u5BB9\u5DEE ${tol}\uFF09\u2014\u2014\u7591\u4F3C\u4E22\u4E86\u5C0F\u8282\uFF0C\u91CD\u70B9\u67E5 downbeat \u4E0E\u5C0F\u8282\u5207\u5272`
      });
    } else if (delta !== 0) {
      issues.push({
        code: "bars-vs-downbeats",
        severity: "info",
        message: `\u8C31\u9762 ${scoreBars} \u5C0F\u8282 / ${downbeats.length} \u4E2A\u4E0B\u62CD\uFF0C\u5DEE ${delta} \u5C0F\u8282\uFF08\u5728\u5BB9\u5DEE ${tol} \u5185\uFF0C\u591A\u4E3A\u5F31\u8D77\u6216\u672B\u5C0F\u8282\uFF09`
      });
    }
  } else {
    issues.push({
      code: "no-downbeat",
      severity: "info",
      message: "\u6CA1\u6709 downbeat.lab\uFF0C\u5C0F\u8282\u6570\u4E0E\u4E0B\u62CD\u65E0\u6CD5\u5BF9\u8D26\uFF08\u548C\u5F26\u5BF9\u9F50\u4F1A\u9000\u56DE bpm \u6362\u7B97\uFF09"
    });
  }
  if (beatRows !== null && beatRows.times.length > 1) {
    const m = monotonic(beatRows.times, true);
    if (!m.ok) {
      issues.push({
        code: "beat-time-not-increasing",
        severity: "error",
        message: `beat.lab \u65F6\u95F4\u5217\u6709 ${m.violations} \u5904\u4E0D\u9012\u589E\uFF08\u9996\u4E2A\u5728\u7B2C ${lineAt(beatRows.lines, m.firstAt)} \u884C\uFF09\u2014\u2014\u62CD\u7F51\u683C\u672C\u8EAB\u574F\u4E86\uFF0C\u91CF\u5316\u7ED3\u679C\u4E0D\u53EF\u4FE1`,
        file: "beat.lab",
        line: lineAt(beatRows.lines, m.firstAt)
      });
    }
  }
  if (downbeats.length > 1) {
    const m = monotonic(downbeats, true);
    if (!m.ok) {
      issues.push({
        code: "downbeat-time-not-increasing",
        severity: "error",
        message: `downbeat.lab \u65F6\u95F4\u5217\u6709 ${m.violations} \u5904\u4E0D\u9012\u589E\uFF08\u9996\u4E2A\u5728\u7B2C ${lineAt(downbeatRows.lines, m.firstAt)} \u884C\uFF09`,
        file: "downbeat.lab",
        line: lineAt(downbeatRows.lines, m.firstAt)
      });
    }
  }
  if (ev !== null) {
    const mt = monotonic(ev.times, false);
    if (!mt.ok) {
      issues.push({
        code: "events-time-not-monotonic",
        severity: "warning",
        message: `events.tsv \u7684 time \u5217\u6709 ${mt.violations} \u5904\u56DE\u9000\uFF08\u9996\u4E2A\u5728\u7B2C ${lineAt(ev.lines, mt.firstAt)} \u884C\uFF09\u2014\u2014\u5206\u6BB5\u62FC\u63A5\u5904\u4FDD\u7559\u7684\u300C\u5C0F\u8282\u8D77\u70B9\u300D\u884C\u5E26\u7684\u662F\u672C\u6BB5\u5C40\u90E8\u65F6\u95F4\uFF0C\u4F1A\u6392\u5230\u91CD\u53E0\u533A\u4E4B\u540E\u3002\u4E0B\u6E38\u7684\u5C0F\u8282\u8D77\u70B9\u53D6\u81EA downbeat.lab\u3001\u91CF\u5316\u53D6\u81EA global_subbeat\uFF0C\u6240\u4EE5\u4E0D\u5F71\u54CD\u8C31\u9762\uFF0C\u4F46 time \u5217\u4E0D\u53EF\u5F53\u771F`,
        file: "events.tsv",
        line: lineAt(ev.lines, mt.firstAt)
      });
    }
    const ms = monotonic(ev.subbeats, false);
    if (!ms.ok) {
      issues.push({
        code: "events-subbeat-not-monotonic",
        severity: "error",
        message: `events.tsv \u7684 global_subbeat \u6709 ${ms.violations} \u5904\u56DE\u9000\uFF08\u9996\u4E2A\u5728\u7B2C ${lineAt(ev.lines, ms.firstAt)} \u884C\uFF09\u2014\u2014\u91CF\u5316\u7684\u552F\u4E00\u4F9D\u636E\u574F\u4E86\uFF0C\u5206\u6BB5\u5408\u5E76\u7684\u504F\u79FB\u7D2F\u52A0\u51FA\u9519\uFF0C\u8C31\u9762\u65F6\u503C\u4E0D\u53EF\u4FE1`,
        file: "events.tsv",
        line: lineAt(ev.lines, ms.firstAt)
      });
    }
  }
  if (beatRows !== null && beatRows.times.length > 0) {
    const bi = beatRows.beatsInBar;
    const pb = beatRows.perBar;
    let bars = 0;
    let badStart = 0;
    let overflows = 0;
    let firstBad = -1;
    for (let i = 0; i < bi.length; i += 1) {
      if (bi[i] === 1) bars += 1;
      if (pb[i] > 0 && bi[i] > pb[i]) {
        overflows += 1;
        if (firstBad < 0) firstBad = i;
      } else if (pb[i] > 0 && i > 0 && bi[i] !== bi[i - 1] + 1 && bi[i] !== 1) {
        badStart += 1;
        if (firstBad < 0) firstBad = i;
      }
    }
    if (bi[0] !== 1) {
      issues.push({
        code: "beat-first-not-downbeat",
        severity: "warning",
        message: `beat.lab \u7B2C\u4E00\u884C\u662F\u7B2C ${bi[0]} \u62CD\u800C\u4E0D\u662F\u7B2C 1 \u62CD\u2014\u2014\u9996\u5C0F\u8282\u662F\u5F31\u8D77\uFF0C\u6216\u591A\u51FA\u4E86\u62CD\u70B9`,
        file: "beat.lab",
        line: beatRows.lines[0]
      });
    }
    if (overflows > 0 || badStart > 0) {
      issues.push({
        code: "beat-grid-irregular",
        severity: "warning",
        message: `beat.lab \u62CD\u70B9\u4E0D\u89C4\u5219\uFF1A${overflows} \u5904\u300C\u62CD\u6570\u8D85\u51FA\u5C0F\u8282\u62CD\u6570\u300D\u3001${badStart} \u5904\u62CD\u53F7\u5185\u8DF3\u53F7\uFF08\u9996\u4E2A\u5728\u7B2C ${lineAt(beatRows.lines, firstBad)} \u884C\uFF09\u2014\u2014\u5C0F\u8282\u5207\u5272\u53EF\u80FD\u9519\u4F4D`,
        file: "beat.lab",
        line: lineAt(beatRows.lines, firstBad)
      });
    }
    if (downbeats.length > 0) {
      const tol = Math.max(2, Math.ceil(downbeats.length * 0.02));
      if (Math.abs(bars - downbeats.length) > tol) {
        issues.push({
          code: "beat-bars-vs-downbeats",
          severity: "warning",
          message: `\u7531 beat.lab \u6570\u51FA ${bars} \u4E2A\u300C\u7B2C 1 \u62CD\u300D\uFF0C\u800C downbeat.lab \u6709 ${downbeats.length} \u4E2A\u4E0B\u62CD\uFF08\u5DEE ${bars - downbeats.length}\uFF0C\u8D85\u51FA\u5BB9\u5DEE ${tol}\uFF09\u2014\u2014\u62CD\u7F51\u683C\u4E0E\u4E0B\u62CD\u7F51\u683C\u4E0D\u4E00\u81F4`
        });
      }
    }
  }
  if (downbeats.length > 8) {
    const d = [];
    for (let i = 1; i < downbeats.length; i += 1) d.push(downbeats[i] - downbeats[i - 1]);
    const med = median(d);
    if (med !== null && med > 0) {
      const globalReg = d.filter((v) => Math.abs(v - med) / med <= 0.03).length / d.length;
      const localReg = d.filter((v, i) => {
        const lm = median(d.slice(Math.max(0, i - 2), Math.min(d.length, i + 3)));
        return lm !== null && lm > 0 && Math.abs(v - lm) / lm <= 0.03;
      }).length / d.length;
      const tempoWandering = globalReg < 0.6 && localReg >= 0.5;
      const wanderNote = tempoWandering ? `\uFF1B\u8BE5\u66F2\u5C40\u90E8\u89C4\u5F8B ${Math.round(localReg * 100)}% \u9AD8\u2014\u2014\u79BB\u7FA4\u66F4\u53EF\u80FD\u662F\u771F\u5B9E\u53D8\u901F\u70B9\uFF0C\u672A\u5FC5\u662F\u7F51\u683C\u9519\u8BEF` : "";
      let short = 0;
      let long = 0;
      for (const v of d) {
        if (v < med * 0.5) short += 1;
        else if (v > med * 1.75) long += 1;
      }
      const ratio = (short + long) / d.length;
      if (ratio > 0.03) {
        issues.push({
          code: "downbeat-interval-outlier",
          severity: "warning",
          message: `downbeat \u95F4\u9694\u4E2D\u4F4D ${med.toFixed(3)}s\uFF1A${short} \u5904\u8FC7\u77ED\uFF08<50%\uFF0C\u7591\u4F3C\u591A\u4E0B\u62CD/\u62CD\u70B9\u6296\u52A8\uFF09\u3001${long} \u5904\u8FC7\u957F\uFF08>175%\uFF0C\u7591\u4F3C\u6F0F\u4E0B\u62CD\uFF09\uFF0C\u5360 ${Math.round(ratio * 100)}%\u2014\u2014\u5DF2\u8FBE\u5230\u6210\u89C4\u6A21\uFF0C\u5EFA\u8BAE\u6838\u5BF9` + wanderNote
        });
      } else if (short + long > 0) {
        issues.push({
          code: "downbeat-interval-outlier",
          severity: "info",
          message: `downbeat \u95F4\u9694\u4E2D\u4F4D ${med.toFixed(3)}s\uFF1A${short} \u5904\u8FC7\u77ED / ${long} \u5904\u8FC7\u957F\uFF08\u5360 ${Math.round(ratio * 100)}%\uFF0C\u96F6\u661F\uFF0C\u591A\u4E3A\u5F31\u8D77\u6216 rit.\uFF09` + wanderNote
        });
      }
      if (localReg < 0.5) {
        issues.push({
          code: "downbeat-grid-jitter",
          severity: "warning",
          message: `downbeat \u95F4\u9694\u5C40\u90E8\u89C4\u5F8B\u4EC5 ${Math.round(localReg * 100)}%\uFF08\u5168\u5C40 ${Math.round(globalReg * 100)}%\uFF09\u2014\u2014\u5C0F\u8282\u957F\u5EA6\u5728\u5C40\u90E8\u5C3A\u5EA6\u4E0A\u6296\uFF1A\u7F51\u683C\u4E0D\u7A33\u6216\u5C0F\u8282\u5207\u9519\uFF08\u4E0E\u771F\u53D8\u901F\u65E0\u5173\uFF09\uFF0C\u5EFA\u8BAE\u6838\u5BF9`
        });
      } else if (tempoWandering) {
        issues.push({
          code: "downbeat-tempo-wandering",
          severity: "info",
          message: `\u5168\u5C40\u89C4\u5F8B\u4EC5 ${Math.round(globalReg * 100)}%\uFF0C\u4F46\u5C40\u90E8\u89C4\u5F8B ${Math.round(localReg * 100)}%\u2014\u2014\u771F\u53D8\u901F\u66F2\u5B50\uFF08rubato/\u6BB5\u843D\u53D8\u901F\uFF09\uFF1A\u95F4\u9694\u8FDC\u79BB\u5168\u5C40\u4E2D\u4F4D\u662F\u97F3\u4E50\u672C\u8EAB\u9020\u6210\u7684\uFF0C\u5168\u5C40\u89C4\u5F8B\u4E0E\u300C\u95F4\u9694\u79BB\u7FA4\u300D\u7C7B\u544A\u8B66\u4E0D\u9002\u7528\uFF1B\u5C40\u90E8\u89C4\u5F8B\u8BF4\u660E\u6BCF\u6BB5\u5185\u90E8\u7F51\u683C\u662F\u7A33\u7684`
        });
      }
    }
  }
  if (scoreBars > 0 && emptyBars * 10 > scoreBars * 3) {
    issues.push({
      code: "many-empty-bars",
      severity: "info",
      message: `${emptyBars}/${scoreBars} \u5C0F\u8282\u5B8C\u5168\u6CA1\u6709\u97F3\uFF08${Math.round(emptyBars / scoreBars * 100)}%\uFF09\u2014\u2014\u4EBA\u58F0\u5927\u6BB5\u7F3A\u5E2D\u6216\u8F6C\u5199\u6F0F\u97F3\uFF0C\u5EFA\u8BAE\u5BF9\u7167\u7247\u6BB5\u786E\u8BA4`
    });
  }
  return {
    ok: !issues.some((i) => i.severity === "error"),
    scoreBars,
    downbeats: downbeats.length > 0 ? downbeats.length : null,
    beats: beatRows !== null ? beatRows.times.length : null,
    events: ev !== null ? ev.times.length : null,
    emptyBars,
    issues
  };
}

// src/je.ts
function renderChunks(tokens, groupPerSpace, brackets = "ascii") {
  const chunks = [];
  let current = [];
  let count = 0;
  const flushChunk = () => {
    if (current.length > 0) {
      chunks.push(renderGrouped(current, brackets));
      current = [];
      count = 0;
    }
  };
  for (const token of tokens) {
    current.push(token);
    count += 1;
    if (groupPerSpace > 0 && count >= groupPerSpace) flushChunk();
  }
  flushChunk();
  return chunks;
}
var BASE_SEMITONE = [0, 0, 2, 4, 5, 7, 9, 11];
function simplifyAccidental(degree, alt, shift) {
  if (Math.abs(alt) <= 1) return { degree, alt, shift };
  const absolute = BASE_SEMITONE[degree] + alt + 12 * shift;
  let best = { degree, alt, shift };
  let bestCost = Math.abs(alt) * 10 + Math.abs(shift);
  for (let deg = 1; deg <= 7; deg += 1) {
    for (let acc = -2; acc <= 2; acc += 1) {
      const rest = absolute - BASE_SEMITONE[deg] - acc;
      if (rest % 12 !== 0) continue;
      const oct = rest / 12;
      const cost = Math.abs(acc) * 10 + Math.abs(oct);
      if (cost < bestCost) {
        best = { degree: deg, alt: acc, shift: oct };
        bestCost = cost;
      }
    }
  }
  return best;
}
function jeToken(ev, key, octaveShift, simplify = true) {
  if (ev.kind !== "note") return null;
  const w = ev.written;
  if (w) {
    const acc2 = w.accidental > 0 ? "#".repeat(w.accidental) : w.accidental < 0 ? "b".repeat(-w.accidental) : "";
    return { text: `${acc2}${w.degree}`, shift: w.octave + octaveShift };
  }
  const raw = degreeOf(ev.key ?? key, ev.letter, ev.accidental, ev.explicitAcc, ev.octave, "fixed", octaveShift);
  const { degree, alt, shift } = simplify ? simplifyAccidental(raw.degree, raw.alt, raw.shift) : raw;
  const acc = alt > 0 ? "#".repeat(alt) : alt < 0 ? "b".repeat(-alt) : "";
  return { text: `${acc}${degree}`, shift };
}
function renderGrouped(tokens, brackets = "ascii") {
  const OPEN = brackets === "full" ? { low: "\uFF08", up: "\u3010" } : { low: "(", up: "[" };
  const CLOSE = brackets === "full" ? { low: "\uFF09", up: "\u3011" } : { low: ")", up: "]" };
  const parts = [];
  let index = 0;
  while (index < tokens.length) {
    const shift = tokens[index].shift;
    if (shift === 0) {
      parts.push(tokens[index].text);
      index += 1;
      continue;
    }
    let end = index;
    while (end < tokens.length && tokens[end].shift === shift) end += 1;
    const inner = tokens.slice(index, end).map((t) => t.text).join("");
    const depth = Math.min(3, Math.abs(shift));
    const open = shift > 0 ? OPEN.up : OPEN.low;
    const close = shift > 0 ? CLOSE.up : CLOSE.low;
    parts.push(open.repeat(depth) + inner + close.repeat(depth));
    index = end;
  }
  return parts.join("");
}
function pickVoice(score, voice, allVoices) {
  if (allVoices) {
    const singable = score.voices.filter((v) => v.noteCount > 0);
    if (singable.length > 0) return singable[0];
  }
  const named = (voice ?? "auto").trim();
  if (named && named.toLowerCase() !== "auto") {
    const hit = score.voices.find((v) => v.name.toLowerCase() === named.toLowerCase());
    if (hit) return hit;
  }
  const vocal = score.voices.find((v) => /vocal/i.test(v.name) && v.noteCount > 0);
  return vocal ?? [...score.voices].sort((a, b) => b.noteCount - a.noteCount)[0];
}
function generateJe(score, structure, options = {}) {
  const key = score.key;
  const octaveShift = Math.round(options.octaveShift ?? 0);
  const phraseRestBeats = options.phraseRestBeats ?? 2;
  const maxNotesPerLine = Math.max(4, options.maxNotesPerLine ?? 12);
  const interludeSilence = options.interludeSilence ?? 2.5;
  const groupPerSpace = Math.max(0, options.groupPerSpace ?? 4);
  const brackets = options.brackets ?? "ascii";
  const secondsPerBeat = score.bpm && score.bpm > 0 ? 60 / score.bpm : null;
  const voice = pickVoice(score, options.voice, options.allVoices === true);
  const dropSet = new Set((options.dropBars ?? []).map((n) => n - 1));
  const downbeats = options.downbeats ?? [];
  const sectionOf = [];
  for (let bar = 0; bar < voice.bars.length; bar += 1) {
    const t = downbeats.length > bar ? downbeats[bar] : null;
    const hit = t === null ? null : structure.find((s) => t >= s.start - 0.05 && t < s.end + 0.05);
    sectionOf.push(hit?.value ?? "");
  }
  const ENTER_SECTIONS = /* @__PURE__ */ new Set(["chorus", "interlude"]);
  const lines = [];
  let lineChunks = [];
  let lineNotes = 0;
  let lineBars = 0;
  let pendingRest = { num: 0, den: 1 };
  let lastSection = sectionOf[0] ?? "";
  let notes = 0;
  let wraps = 0;
  let sectionBreaks = 0;
  let tieCarry = null;
  let tiedNotes = 0;
  let phraseEnded = false;
  let phraseBefore = false;
  const maxBarsPerLine = Math.max(1, options.maxBarsPerLine ?? 4);
  const phraseAt = new Set(options.phraseBars ?? []);
  for (const breath of options.breathPoints ?? []) {
    if (!Number.isFinite(breath)) continue;
    let target = voice.bars.findIndex((b) => b.startSec !== void 0 && b.startSec > breath + 0.05);
    if (target < 0) target = voice.bars.length - 1;
    if (target > 0) phraseAt.add(voice.bars[target].index);
  }
  const flushLine = (withSectionBreak = false) => {
    if (lineChunks.length > 0) {
      lines.push(lineChunks.filter((c) => c.length > 0).join(" "));
      lineChunks = [];
      lineNotes = 0;
      lineBars = 0;
    }
    if (withSectionBreak) {
      lines.push("---");
      sectionBreaks += 1;
    }
  };
  for (let barIndex = 0; barIndex < voice.bars.length; barIndex += 1) {
    if (dropSet.has(barIndex)) {
      tieCarry = null;
      continue;
    }
    const bar = voice.bars[barIndex];
    const section = sectionOf[barIndex] ?? "";
    const silenceSeconds = secondsPerBeat === null ? 0 : toNumber(pendingRest) * secondsPerBeat;
    const lastEmitted = lines[lines.length - 1];
    if (silenceSeconds >= interludeSilence && lines.length > 0 && lastEmitted !== "---") {
      flushLine(false);
      lines.push("---", "---");
      sectionBreaks += 2;
      pendingRest = { num: 0, den: 1 };
      phraseEnded = false;
    } else if (lines.length > 0 && section !== "" && section !== lastSection && ENTER_SECTIONS.has(section) && toNumber(pendingRest) >= phraseRestBeats) {
      flushLine(true);
      sectionBreaks += 1;
      phraseEnded = false;
    }
    if (section !== "") lastSection = section;
    if (phraseEnded && lineChunks.length > 0) {
      flushLine();
      phraseEnded = false;
    }
    if (phraseBefore && lineChunks.length > 0) {
      flushLine();
      phraseBefore = false;
    }
    if (phraseAt.has(bar.index) && lineChunks.length > 0 && lineNotes >= 3) {
      flushLine();
      wraps += 1;
    }
    const barTokens = [];
    for (const ev of bar.events) {
      if (ev.kind === "rest") {
        pendingRest = add(pendingRest, ev.dur);
        if (toNumber(pendingRest) >= phraseRestBeats) {
          if (barTokens.length === 0) phraseBefore = true;
          else phraseEnded = true;
        }
        continue;
      }
      const token = jeToken(ev, key, octaveShift);
      if (!token) continue;
      if (tieCarry && tieCarry.text === token.text && tieCarry.shift === token.shift) {
        tieCarry = ev.tieToNext ? token : null;
        pendingRest = { num: 0, den: 1 };
        tiedNotes += 1;
        continue;
      }
      tieCarry = ev.tieToNext ? token : null;
      pendingRest = { num: 0, den: 1 };
      barTokens.push(token);
      notes += 1;
    }
    if (barTokens.length === 0) {
      const m = bar.meter ?? [4, 4];
      const barQuarter = frac(m[0] * 4, m[1]);
      if (toNumber(pendingRest) < toNumber(barQuarter)) pendingRest = barQuarter;
      if (toNumber(pendingRest) >= phraseRestBeats) phraseBefore = true;
      continue;
    }
    if (phraseBefore) {
      flushLine();
      phraseBefore = false;
    }
    lineChunks.push(...renderChunks(barTokens, groupPerSpace, brackets));
    lineNotes += barTokens.length;
    lineBars += 1;
    if (phraseEnded) {
      flushLine();
      phraseEnded = false;
      continue;
    }
    if (lineNotes >= maxNotesPerLine || lineBars >= maxBarsPerLine) {
      flushLine();
      wraps += 1;
    }
  }
  flushLine();
  {
    const countNotes = (line) => (line.match(/[0-9]/g) ?? []).length;
    for (let k = lines.length - 1; k > 0; k -= 1) {
      const cur = lines[k];
      const prev = lines[k - 1];
      if (cur === "---" || prev === "---") continue;
      const n = countNotes(cur);
      if (n > 0 && n <= 2 && countNotes(prev) > 0) {
        lines.splice(k - 1, 2, `${prev} ${cur}`);
        wraps = Math.max(0, wraps - 1);
      }
    }
  }
  const text = lines.join("\n").replace(/\n+/g, "\n").trimEnd() + "\n";
  return {
    text,
    stats: {
      voice: voice.name,
      notes,
      lines: lines.filter((l) => l !== "---").length,
      sections: sectionBreaks + 1,
      wraps,
      tied: tiedNotes
    }
  };
}
function midiToToken(midi, octaveShift) {
  const pc = (midi % 12 + 12) % 12;
  const table = [
    [0, 1, 0],
    [1, 1, 1],
    [2, 2, 0],
    [3, 2, 1],
    [4, 3, 0],
    [5, 4, 0],
    [6, 4, 1],
    [7, 5, 0],
    [8, 5, 1],
    [9, 6, 0],
    [10, 6, 1],
    [11, 7, 0]
  ];
  const [deg, alt] = (() => {
    const [d, a] = table.find(([p]) => p === pc).slice(1);
    return [d, a];
  })();
  const steps = Math.floor((midi - 60) / 12) + octaveShift;
  const acc = alt > 0 ? "#".repeat(alt) : "";
  return { text: `${acc}${deg}`, shift: steps, pc };
}
function generateJeFromLab(notes, options = {}) {
  const octaveShift = Math.round(options.octaveShift ?? 0);
  const groupPerSpace = Math.max(0, options.groupPerSpace ?? 4);
  const brackets = options.brackets ?? "ascii";
  const maxNotesPerLine = Math.max(4, options.maxNotesPerLine ?? 12);
  const secondsPerBeat = options.bpm && options.bpm > 0 ? 60 / options.bpm : 0.44;
  const phraseRestBeats = options.phraseRestBeats ?? 2;
  const interludeSilence = options.interludeSilence ?? 2.5;
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const lines = [];
  let chunks = [];
  let lineNotes = 0;
  let tokenBuf = [];
  let prevEnd = null;
  let count = 0;
  const flushBuf = () => {
    if (tokenBuf.length === 0) return;
    chunks.push(...renderChunks(tokenBuf, groupPerSpace, brackets));
    lineNotes += tokenBuf.length;
    tokenBuf = [];
  };
  const flushLine = () => {
    flushBuf();
    if (chunks.length > 0) {
      lines.push(chunks.filter((c) => c.length > 0).join(" "));
      chunks = [];
      lineNotes = 0;
    }
  };
  for (const note of sorted) {
    if (prevEnd !== null) {
      const gap = note.start - prevEnd;
      const silence = gap * (secondsPerBeat > 0 ? 1 / secondsPerBeat : 0);
      if (gap >= interludeSilence) {
        flushLine();
        if (lines.length > 0 && lines[lines.length - 1] !== "---") lines.push("---", "---");
      } else if (silence >= phraseRestBeats) {
        flushLine();
      }
    }
    tokenBuf.push(midiToToken(note.pitch, octaveShift));
    count += 1;
    prevEnd = Math.max(prevEnd ?? 0, note.end);
    if (lineNotes + tokenBuf.length >= maxNotesPerLine) flushLine();
  }
  flushLine();
  let merges = 0;
  {
    const countNotes = (line) => (line.match(/[0-9]/g) ?? []).length;
    for (let k = lines.length - 1; k > 0; k -= 1) {
      const cur = lines[k];
      const prev = lines[k - 1];
      if (cur === "---" || prev === "---") continue;
      const n = countNotes(cur);
      if (n > 0 && n <= 2 && countNotes(prev) > 0) {
        lines.splice(k - 1, 2, `${prev} ${cur}`);
        merges += 1;
      }
    }
  }
  return {
    text: lines.join("\n").trimEnd() + "\n",
    stats: {
      voice: "lab",
      notes: count,
      lines: lines.filter((l) => l !== "---").length,
      sections: lines.filter((l) => l === "---").length + 1,
      wraps: merges
    }
  };
}

// src/repeats.ts
function signature(bar, strict) {
  const parts = [];
  for (const ev of bar.events) {
    const head = ev.kind === "rest" ? "r" : String(ev.midi);
    if (!strict) parts.push(head);
    else parts.push(`${head}:${ev.dur.num}/${ev.dur.den}${ev.tieToNext ? "~" : ""}`);
  }
  return parts.join(",");
}
function notesOf(bars, from, to) {
  let n = 0;
  for (let i = from; i < to; i += 1) for (const ev of bars[i].events) if (ev.kind === "note") n += 1;
  return n;
}
function sectionAt(voice, structure, downbeats, bar) {
  if (structure.length === 0) return "";
  const t = downbeats.length > bar ? downbeats[bar] : voice.bars[bar]?.startSec ?? null;
  if (t === null) return "";
  const hit = structure.find((s) => t >= s.start - 0.05 && t < s.end + 0.05);
  return hit?.value ?? "";
}
function buildRepeatReport(voice, options = {}) {
  const bars = voice.bars;
  const n = bars.length;
  const minBars = Math.max(2, options.minBars ?? 4);
  const minNotes = Math.max(1, options.minNotes ?? 8);
  const barsPerLine = Math.max(1, Math.round(options.barsPerLine ?? 4));
  const structure = options.structure ?? [];
  const downbeats = options.downbeats ?? [];
  const sectionOfBar = Array.from({ length: n }, (_, b) => sectionAt(voice, structure, downbeats, b));
  const rank = (k) => k === "exact" ? 0 : k === "volta" ? 1 : 2;
  const collect = (strict2) => {
    const sigs = bars.map((b) => signature(b, strict2));
    const lcp = Array.from({ length: n + 1 }, () => new Array(n + 1).fill(0));
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= i; j -= 1) {
        lcp[i][j] = sigs[i] === sigs[j] ? lcp[i + 1][j + 1] + 1 : 0;
      }
    }
    const out = [];
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const len = lcp[i][j];
        if (len < minBars) continue;
        if (j < i + len) continue;
        const gap = j - (i + len);
        let kind;
        if (gap === 0) kind = "exact";
        else if (gap >= 1 && gap <= 2) kind = "volta";
        else {
          if (len < minBars * 2) continue;
          kind = "return";
        }
        const notes = notesOf(bars, i, i + len);
        if (notes < minNotes) continue;
        const endingBars = kind === "volta" ? gap : 0;
        const end = j + len + endingBars;
        const seenSections = /* @__PURE__ */ new Set();
        const scanTo = Math.min(n, kind === "volta" ? j + len + 2 : end);
        for (let b = i; b < scanTo; b += 1) {
          const s = sectionOfBar[b];
          if (s !== "") seenSections.add(s);
        }
        out.push({
          kind,
          tier: strict2 ? "strict" : "near",
          first: i,
          second: j,
          length: len,
          endingBars,
          notes,
          section: sectionOfBar[i] ?? "",
          crossesSection: seenSections.size > 1,
          savedLines: Math.max(1, Math.round(len / barsPerLine)),
          start: i,
          end
        });
      }
    }
    return out;
  };
  const sortCandidates = (list) => list.sort((a, b) => b.length - a.length || rank(a.kind) - rank(b.kind) || a.first - b.first || a.second - b.second);
  const occupied = new Array(n).fill(false);
  const take = (list, into, countLines) => {
    for (const cand of list) {
      let clash2 = false;
      for (let b = cand.start; b < Math.min(n, cand.end); b += 1) {
        if (occupied[b]) {
          clash2 = true;
          break;
        }
      }
      if (clash2) continue;
      const { start, end, ...pub } = cand;
      into.push(pub);
      if (countLines) savedLines += cand.savedLines;
      for (let b = start; b < Math.min(n, end); b += 1) occupied[b] = true;
    }
  };
  const strict = sortCandidates(collect(true));
  const near = sortCandidates(collect(false));
  const suggested = [];
  const risky = [];
  const returns = [];
  const nearOut = [];
  let savedLines = 0;
  take(strict.filter((c) => c.kind !== "return" && !c.crossesSection), suggested, true);
  take(strict.filter((c) => c.kind !== "return" && c.crossesSection), risky, false);
  take(strict.filter((c) => c.kind === "return"), returns, false);
  take(near.filter((c) => c.tier === "near" && c.kind !== "return"), nearOut, false);
  return {
    bars: n,
    notes: voice.noteCount,
    barsPerLine,
    estimatedLines: Math.ceil(n / barsPerLine),
    suggested,
    risky,
    near: nearOut,
    returns,
    savedLines
  };
}
var KIND_LABEL = {
  exact: "\u5B8C\u5168\u91CD\u590D",
  volta: "\u8DF3\u623F\u5B50",
  return: "\u8FDC\u8DDD\u79BB\u56DE\u8DF3"
};
function range(start, length) {
  return length <= 1 ? `\u7B2C ${start + 1} \u5C0F\u8282` : `\u7B2C ${start + 1}\u2013${start + length} \u5C0F\u8282`;
}
function describe(c) {
  const head = `\u3010${KIND_LABEL[c.kind]}\u3011`;
  if (c.kind === "exact") {
    return `${head}${range(c.first, c.length)} \u2261 ${range(c.second, c.length)}\uFF08${c.length} \u5C0F\u8282 / ${c.notes} \u97F3${c.section ? ` / ${c.section}` : ""}\uFF09`;
  }
  if (c.kind === "volta") {
    return `${head}${range(c.first, c.length)} \u53CD\u590D\u4E24\u904D\uFF0C\u5C3E\u53E5 ${c.endingBars} \u5C0F\u8282\u4E0D\u540C\uFF08${range(c.second, c.length)} \u8D77\u518D\u594F\uFF1B${c.notes} \u97F3${c.section ? ` / ${c.section}` : ""}\uFF09`;
  }
  return `${head}${range(c.first, c.length)} \u2261 ${range(c.second, c.length)}\uFF08\u4E2D\u95F4\u9694 ${c.second - (c.first + c.length)} \u5C0F\u8282\uFF1B${c.length} \u5C0F\u8282 / ${c.notes} \u97F3\uFF09`;
}
function formatRepeatReport(report2, title, structure) {
  const lines = [];
  lines.push(`\u{1F501} \u53CD\u590D\u5019\u9009\u62A5\u544A\uFF08\u53EA\u8BFB\uFF0C\u4E0D\u6539\u4EFB\u4F55\u8C31\u9762\uFF09`);
  lines.push(`   \u300A${title || "\u672A\u547D\u540D"}\u300B ${report2.bars} \u5C0F\u8282 \xB7 ${report2.notes} \u97F3 \xB7 \u6BCF\u884C\u6309 ${report2.barsPerLine} \u5C0F\u8282\u4F30\u7B97\uFF08\u73B0\u7EA6 ${report2.estimatedLines} \u884C\uFF09`);
  if (structure.length > 0) {
    const names = [...new Set(structure.map((s) => s.value).filter(Boolean))];
    if (names.length > 0) lines.push(`   \u6BB5\u843D\uFF1A${names.join(" / ")}`);
  }
  lines.push("");
  if (report2.suggested.length === 0 && report2.risky.length === 0 && report2.near.length === 0 && report2.returns.length === 0) {
    lines.push("   \u6CA1\u6709\u627E\u5230 \u2265 4 \u5C0F\u8282\u7684\u91CD\u590D\u5757\uFF1A\u8FD9\u9996\u6B4C\u6309\u7EBF\u6027\u8C31\u6392\u5C31\u662F\u6700\u5408\u9002\u7684\u3002");
    return lines.join("\n");
  }
  lines.push("   \u5EFA\u8BAE\u538B\u7F29\uFF08\u9010\u97F3\u9010\u62CD\u76F8\u540C\uFF0C\u540C\u6BB5\u843D\u5185\uFF09\uFF1A");
  if (report2.suggested.length === 0) lines.push("   \uFF08\u65E0\uFF09");
  report2.suggested.forEach((c, i) => {
    lines.push(`   ${i + 1}. ${describe(c)}  \u2192 \u7701\u7EA6 ${c.savedLines} \u884C`);
  });
  lines.push("");
  if (report2.risky.length > 0) {
    lines.push("   \u7ED3\u6784\u6210\u7ACB\u4F46\u8DE8\u6BB5\u843D\u8FB9\u754C\uFF08\u53CD\u590D\u4E0D\u80FD\u8DE8\u6BB5\uFF0C\u9700\u4EBA\u5DE5\u5224\u65AD\uFF09\uFF1A");
    report2.risky.forEach((c, i) => {
      lines.push(`   ${i + 1}. ${describe(c)}  \u2192 \u82E5\u80FD\u7528\u53EF\u7701\u7EA6 ${c.savedLines} \u884C  \u26A0\uFE0F \u8DE8\u6BB5\u843D`);
    });
    lines.push("");
  }
  if (report2.near.length > 0) {
    lines.push("   \u8FD1\u4F3C\u91CD\u590D\uFF08\u97F3\u9AD8\u76F8\u540C\u3001\u8282\u594F\u4E0D\u540C\uFF0C\u672A\u8BA1\u5165\u7701\u884C\uFF09\uFF1A");
    report2.near.forEach((c, i) => {
      lines.push(`   ${i + 1}. ${describe(c)}`);
    });
    lines.push("");
  }
  if (report2.returns.length > 0) {
    lines.push("   \u8FDC\u8DDD\u79BB\u56DE\u8DF3\uFF08\u4E0D\u5EFA\u8BAE\u505A\u6210\u8BB0\u53F7\uFF09\uFF1A");
    report2.returns.forEach((c) => {
      lines.push(`   - ${describe(c)}  \u2192 \u8868\u9762\u7701 ${c.savedLines} \u884C\uFF0C\u4F46\u56DE\u8DF3\u4F1A\u6253\u65AD\u8BFB\u8C31`);
    });
    lines.push("");
  }
  lines.push(`   \u5408\u8BA1\uFF1A\u5EFA\u8BAE ${report2.suggested.length} \u5904\uFF0C\u7EA6\u7701 ${report2.savedLines} \u884C\uFF08\u73B0\u7EA6 ${report2.estimatedLines} \u884C\uFF0C\u7EA6 ${Math.round(report2.savedLines / Math.max(1, report2.estimatedLines) * 100)}%\uFF09`);
  lines.push("   \u6807\u51C6\uFF1A\u53EA\u628A \u22654 \u5C0F\u8282\u3001\u9010\u5C0F\u8282\u97F3\u7B26\u65F6\u503C\u5B8C\u5168\u76F8\u540C\u7684\u5757\u505A\u6210\u53CD\u590D\uFF1B\u5B8C\u5168\u91CD\u590D\u4F18\u5148\uFF0C\u8DF3\u623F\u5B50\u6B21\u4E4B\uFF1B");
  lines.push("         \u8DE8\u6BB5\u843D\u548C\u8FDC\u8DDD\u79BB\u56DE\u8DF3\u4E0D\u505A\u3002\u538B\u7F29\u540E\u6B4C\u8BCD\u69FD\u8981\u6309\u65B0\u5C0F\u8282\u91CD\u6392\uFF0C\u97F3\u7EA7\u672C\u8EAB\u4E0D\u53D8\u3002");
  return lines.join("\n");
}

// src/lyric-audit.ts
var ELONG = /[—―～~…]/;
var DECOR = /[　、。！？・｜;；:：]/;
var KANA2 = /[ぁ-んァ-ヶ]/;
var CREDIT = /^(作词|作歌|作曲|编曲|制作人|监制|出品|发行|原曲|翻唱|调教|混音|录音|母带|曲绘|绘图|后期|配唱)/;
function parseMarkedLrc(source) {
  const out = [];
  for (const raw of source.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (stamps.length === 0) continue;
    let text = raw.replace(/\[(\d+):(\d+(?:\.\d+)?)\]/g, "").replace(/\[[^\]]*\]/g, "").replace(/[（(][^）)]*[）)]/g, "");
    if (KANA2.test(text) && /[,，]/.test(text)) text = text.split(/[,，]/)[0];
    if (CREDIT.test(text.trim())) continue;
    if (!/[\u3040-\u30ff\u3400-\u9fffA-Za-z0-9]/.test(text)) continue;
    const slots = [];
    const marked = [];
    let run = "";
    const flush = () => {
      for (const word of run.split(/\s+/)) {
        if (word) for (const part of word.split(/(?<=-)/)) {
          slots.push(part);
          marked.push(false);
        }
      }
      run = "";
    };
    const markLast = () => {
      flush();
      if (slots.length > 0) marked[slots.length - 1] = true;
    };
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (ELONG.test(ch)) {
        if (!/^[?？！!]/.test(text.slice(i + 1).replace(/\s+/g, ""))) markLast();
        continue;
      }
      if (DECOR.test(ch)) continue;
      if (ch.charCodeAt(0) < 128) {
        run += ch;
      } else {
        flush();
        slots.push(ch);
        marked.push(false);
      }
    }
    flush();
    if (slots.length === 0) continue;
    const clean = slots.join(" ");
    for (const m of stamps) {
      const start = Number(m[1]) * 60 + Number(m[2]);
      if (Number.isFinite(start)) out.push({ start, text: clean, slots, marked });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}
function timeline(voice) {
  const notes = [];
  const targets = [];
  let tiedInto = false;
  for (const bar of voice.bars) {
    const sec = barSeconds2(bar);
    if (!sec) return null;
    let qn = 0;
    for (const [index, ev] of bar.events.entries()) {
      const durQN = ev.dur.num / ev.dur.den;
      const t = sec.start + qn * sec.secPerQN;
      const targetIndex = targets.length;
      targets.push({
        t,
        dur: durQN,
        durSec: durQN * sec.secPerQN,
        isRest: ev.kind !== "note",
        pitch: ev.midi === null ? void 0 : String(ev.midi),
        isAttack: ev.kind !== "note" || !tiedInto
      });
      if (ev.kind === "note" && ev.midi !== null) {
        notes.push({
          bar: bar.index,
          index,
          targetIndex,
          t,
          end: t + durQN * sec.secPerQN,
          durQN,
          midi: ev.midi,
          written: ev.written
        });
      }
      tiedInto = ev.kind === "note" && ev.tieToNext === true;
      qn += durQN;
    }
  }
  return { targets, notes };
}
function barSeconds2(bar) {
  if (typeof bar.startSec !== "number" || typeof bar.endSec !== "number" || !bar.meter) return null;
  const barQN = bar.meter[0] * 4 / bar.meter[1];
  const span = bar.endSec - bar.startSec;
  return span > 0 && barQN > 0 ? { start: bar.startSec, secPerQN: span / barQN } : null;
}
function spell(note) {
  if (!note.written) return String(note.midi);
  const { degree, accidental, octave } = note.written;
  const acc = accidental > 0 ? "#".repeat(accidental) : "b".repeat(-accidental);
  const oct = octave > 0 ? "'".repeat(octave) : ",".repeat(-octave);
  return `${acc}${degree}${oct}`;
}
function sectionAtTime(structure, t) {
  return structure.find((s) => t >= s.start - 0.05 && t < s.end + 0.05)?.value ?? "";
}
function planIssues(lines, detail, targets) {
  const perLine = lines.map(() => []);
  const packed = [];
  const crossRest = [];
  detail.forEach((d, i) => {
    if (!d || !d.word || d.word === "-") return;
    perLine[d.line]?.push(i);
    if ([...d.word].length > 1 && !packed.includes(d.line)) packed.push(d.line);
    const prevRest = i === 0 || targets[i - 1].isRest;
    const nextRest = i + 1 >= targets.length || targets[i + 1].isRest;
    if (d.borrowed && prevRest && !nextRest && !crossRest.includes(d.line)) crossRest.push(d.line);
  });
  const spills = [];
  const loneHeads = [];
  perLine.forEach((idx, li) => {
    if (idx.length === 0) return;
    const next = perLine[li + 1];
    if (next?.length && idx.some((i) => targets[i].t >= targets[next[0]].t - 1e-6)) spills.push(li);
    if (idx.length < 2) return;
    const secondT = targets[idx[1]].t;
    for (let i = idx[0] + 1; i < targets.length && targets[i].t < secondT - 1e-6; i += 1) {
      if (targets[i].isRest) {
        loneHeads.push(li);
        break;
      }
    }
  });
  return { spills, loneHeads, packed, crossRest };
}
function mergedTargets(targets, removed) {
  const out = [];
  const index = [];
  targets.forEach((t, i) => {
    if (removed.has(i) && out.length > 0) {
      const last = out[out.length - 1];
      out[out.length - 1] = { ...last, dur: last.dur + t.dur, durSec: last.durSec + t.durSec };
      index.push(-1);
      return;
    }
    index.push(out.length);
    out.push({ ...t });
  });
  return { targets: out, index };
}
function planFragMerges(targets, lines, notes, base, structure) {
  const pairs = [];
  for (let i = 0; i + 1 < notes.length; i += 1) {
    const a = notes[i];
    const b = notes[i + 1];
    if (a.midi !== b.midi) continue;
    if (b.t - a.end > 0.015) continue;
    if (!targets[a.targetIndex].isAttack || !targets[b.targetIndex].isAttack) continue;
    pairs.push({ a: a.targetIndex, b: b.targetIndex, t: a.t, end: b.end, mergedSec: b.end - a.t });
  }
  const stat = (plan, issues) => ({
    exact: plan.stats.exact,
    melisma: plan.stats.melisma,
    packed: plan.stats.packed,
    borrowed: plan.stats.borrowed,
    unmatched: plan.stats.unmatched,
    missing: plan.stats.missing,
    spills: issues.spills.length,
    loneHeads: issues.loneHeads.length,
    crossRest: issues.crossRest.length
  });
  const baseIssues = planIssues(lines, base.detail, targets);
  const lineAt2 = (t) => {
    let k = -1;
    lines.forEach((l, i) => {
      if (l.start <= t + 1e-6) k = i;
    });
    return k;
  };
  const removed = /* @__PURE__ */ new Set();
  const simulate = () => {
    const { targets: t2, index } = mergedTargets(targets, removed);
    const plan = planSlots(t2, lines);
    const issues = planIssues(lines, plan.detail, t2);
    const lineOf = (orig) => {
      const k = index[orig];
      const d = k >= 0 ? plan.detail[k] : void 0;
      return d ? d.line : -1;
    };
    return { plan, issues, lineOf };
  };
  let sim = simulate();
  const baseStat = stat(base, baseIssues);
  const badCount = (s) => s.packed + s.spills + s.loneHeads + s.crossRest;
  const baseBad = badCount(baseStat);
  const noWorse = (s) => badCount(s) <= baseBad && s.borrowed <= baseStat.borrowed && s.unmatched <= baseStat.unmatched && s.missing <= baseStat.missing;
  const order = [...pairs].sort((x, y) => y.mergedSec - x.mergedSec || x.t - y.t);
  for (const p of order) {
    removed.add(p.b);
    const next = simulate();
    if (noWorse(stat(next.plan, next.issues))) sim = next;
    else removed.delete(p.b);
  }
  const pairLine = (p) => {
    const li = sim.lineOf(p.a);
    return li >= 0 ? li : lineAt2(p.t);
  };
  const noteAt = new Map(notes.map((n) => [n.targetIndex, n]));
  const decide = (p) => {
    const a = noteAt.get(p.a);
    const b = noteAt.get(p.b);
    return {
      time: p.t,
      endTime: p.end,
      mergedSec: p.mergedSec,
      line: pairLine(p) + 1,
      notes: [a ? spell(a) : "?", b ? spell(b) : "?"],
      section: sectionAtTime(structure, p.t)
    };
  };
  const keep = pairs.filter((p) => removed.has(p.b)).map(decide).sort((a, b) => a.time - b.time);
  const revert = pairs.filter((p) => !removed.has(p.b)).map(decide).sort((a, b) => a.time - b.time);
  return {
    candidates: pairs.length,
    keep,
    revert,
    before: stat(base, baseIssues),
    after: stat(sim.plan, sim.issues)
  };
}
function auditLyrics(voice, lines, structure, options = {}) {
  const tl = timeline(voice);
  if (!tl) return null;
  const { notes, targets } = tl;
  const plan = planSlots(targets, lines);
  const minSec = options.minSec ?? 0.5;
  const top = options.top ?? 15;
  const detailOf = (note) => plan.detail[note.targetIndex];
  const markKeys = lines.map((l) => l.slots.map((s, k) => l.marked[k] && s ? s : null));
  const matchedMarks = /* @__PURE__ */ new Set();
  const markedLines = lines.filter((l) => l.marked.some(Boolean)).length;
  const runs = [];
  for (let i = 0; i < notes.length; i += 1) {
    const first = notes[i];
    const d = detailOf(first);
    if (!d || d.word === "" || d.word === "-") continue;
    const line = lines[d.line];
    if (!line) continue;
    const hitMarks = [];
    markKeys[d.line].forEach((word, k) => {
      if (word && (d.word.includes(word) || word.includes(d.word))) hitMarks.push(k);
    });
    const strong = hitMarks.length > 0;
    for (const k of hitMarks) matchedMarks.add(`${d.line}:${k}`);
    const cluster = [first];
    let last = first;
    for (let j = i + 1; j < notes.length; j += 1) {
      const next = notes[j];
      const nd = detailOf(next);
      if (!nd || nd.word !== "-" || nd.line !== d.line) break;
      if (next.t - last.end > 0.015) break;
      if (next.midi !== first.midi) break;
      cluster.push(next);
      last = next;
    }
    if (cluster.length < 2) continue;
    const mergedSec = last.end - first.t;
    if (mergedSec < minSec) continue;
    const section = sectionAtTime(structure, first.t);
    const sectionEnd = sectionAtTime(structure, last.end - 1e-3);
    const barStart = voice.bars[first.bar]?.startSec;
    runs.push({
      mark: strong,
      line: d.line + 1,
      time: first.t,
      syllable: d.word,
      section,
      bar: first.bar,
      endBar: last.bar,
      notes: cluster,
      mergedSec,
      mergedBeats: cluster.reduce((n, x) => n + x.durQN, 0),
      startsOnDownbeat: typeof barStart === "number" && Math.abs(first.t - barStart) < 0.06,
      crossesSection: section !== "" && sectionEnd !== "" && section !== sectionEnd
    });
  }
  let marksTotal = 0;
  for (const l of lines) marksTotal += l.marked.filter(Boolean).length;
  const attacksByLine = /* @__PURE__ */ new Map();
  for (const note of notes) {
    if (!targets[note.targetIndex].isAttack) continue;
    const d = detailOf(note);
    if (!d) continue;
    attacksByLine.set(d.line, (attacksByLine.get(d.line) ?? 0) + 1);
  }
  const mergeableByLine = /* @__PURE__ */ new Map();
  let mergeableRuns = 0;
  for (let i = 0; i + 1 < notes.length; i += 1) {
    const a = notes[i];
    const b = notes[i + 1];
    if (b.midi !== a.midi) continue;
    if (b.t - a.end > 0.015) continue;
    if (!targets[a.targetIndex].isAttack || !targets[b.targetIndex].isAttack) continue;
    const d = detailOf(a);
    if (!d) continue;
    mergeableRuns += 1;
    mergeableByLine.set(d.line, (mergeableByLine.get(d.line) ?? 0) + 1);
  }
  const lineRows = [];
  lines.forEach((l, i) => {
    const attacks = attacksByLine.get(i) ?? 0;
    if (attacks === 0) return;
    const mergeable = mergeableByLine.get(i) ?? 0;
    const syllables2 = l.slots.length;
    lineRows.push({
      line: i + 1,
      time: l.start,
      text: l.slots.join(""),
      syllables: syllables2,
      attacks,
      mergeable,
      after: attacks - mergeable,
      balanced: attacks - mergeable === syllables2
    });
  });
  const bySize = (a, b) => b.mergedSec - a.mergedSec;
  const sorted = runs.sort(bySize);
  return {
    title: "",
    voice: voice.name,
    bars: voice.bars.length,
    lines: lines.length,
    markedLines,
    marksMatched: matchedMarks.size,
    marksUnmatched: Math.max(0, marksTotal - matchedMarks.size),
    candidates: sorted.slice(0, top),
    markedCandidates: sorted.filter((r) => r.mark).length,
    top,
    mergeableRuns,
    lineRows,
    mergePlan: planFragMerges(targets, lines, notes, plan, structure)
  };
}
function formatLyricAudit(report2) {
  const out = [];
  out.push("\u{1F3A4} \u6B4C\u8BCD\u53CD\u67E5\u788E\u97F3\u5019\u9009\uFF08\u53EA\u8BFB\uFF0C\u4E0D\u6539\u8C31\u9762\uFF09");
  out.push(`   \u300A${report2.title || "\u672A\u547D\u540D"}\u300B \u58F0\u90E8 ${report2.voice} \xB7 ${report2.bars} \u5C0F\u8282 \xB7 \u6B4C\u8BCD ${report2.lines} \u884C\uFF08\u5E26\u5EF6\u97F3\u8BB0\u53F7 ${report2.markedLines} \u884C\uFF09`);
  out.push("");
  const describe2 = (r, i) => {
    const bars = r.bar === r.endBar ? `\u7B2C ${r.bar + 1} \u5C0F\u8282` : `\u7B2C ${r.bar + 1}\u2013${r.endBar + 1} \u5C0F\u8282`;
    const notes = r.notes.map(spell).join(" ");
    const flags = [
      r.startsOnDownbeat ? "\u4ECE\u5C0F\u8282\u7EBF\u8D77\uFF08\u53EF\u80FD\u662F\u91CD\u97F3\uFF0C\u5148\u522B\u5408\uFF09" : "",
      r.crossesSection ? "\u8DE8\u6BB5\u843D" : ""
    ].filter(Boolean).join("\uFF1B");
    return `   ${i + 1}. ${bars} \`${notes}\` \u2192 \u5408 ${r.mergedBeats.toFixed(2)} \u62CD / ${r.mergedSec.toFixed(2)}s\uFF5C\u6B4C\u8BCD\u300C${r.syllable}\u300D${r.mark ? "\uFF08\u6807\u4E86\u5EF6\u957F\uFF09" : ""}${r.section ? `\uFF5C${r.section}` : ""}` + (flags ? `
      \u26A0 ${flags}` : "");
  };
  const bucket = (title, runs) => {
    out.push(`   ${title}\uFF1A`);
    if (runs.length === 0) out.push("   \uFF08\u65E0\uFF09");
    runs.forEach((r, i) => out.push(describe2(r, i)));
    out.push("");
  };
  bucket("\u788E\u97F3\u5019\u9009\uFF08\u4E00\u4E2A\u5B57\u538B\u5728 \u22652 \u4E2A\u540C\u97F3\u9AD8\u3001\u96F6\u95F4\u9694\u7684\u97F3\u4E0A\uFF09", report2.candidates);
  const truncated = report2.candidates.length >= report2.top ? `\uFF1B\u53EA\u5217\u524D ${report2.top} \u6761\uFF08\u6309\u65F6\u957F\u6392\u5E8F\uFF09` : "";
  out.push(`   \u5408\u8BA1\uFF1A${report2.candidates.length} \u5904\uFF08\u5176\u4E2D ${report2.markedCandidates} \u5904\u6B4C\u8BCD\u6807\u4E86\u5EF6\u957F\uFF09${truncated}` + (report2.marksUnmatched > 0 ? `\uFF1B\u53E6\u6709 ${report2.marksUnmatched} \u4E2A\u5EF6\u97F3\u8BB0\u53F7\u6CA1\u5BF9\u4E0A\u97F3\u7B26` : ""));
  out.push("   \u5224\u5B9A\uFF1A\u540C\u97F3\u9AD8\u3001\u96F6\u95F4\u9694\u624D\u8FDB\u5019\u9009\uFF1B\u6362\u97F3\u9AD8\uFF1D\u5B57\u5185\u8D70\u97F3\uFF0C\u6709\u7F1D\uFF1D\u91CD\u65B0\u8D77\u97F3\u3002");
  out.push("         \u6CA1\u6709\u6B4C\u8BCD\u7EA6\u675F\u65F6\uFF0C\u8FD9\u79CD\u63A5\u5408\u591A\u6570\u662F\u771F\u7684\u4E00\u5B57\u5531\u4E24\u4E0B\uFF08\u4EBA\u5DE5\u8C31 69%\uFF09\uFF1B\u8FD9\u91CC\u591A\u4E86\u300C\u4E00\u884C\u5B57\u6BD4\u97F3\u5C11\u300D");
  out.push("         \u7684\u7EA6\u675F\uFF0C\u4ECD\u8981\u4EBA\u8033\u786E\u8BA4\uFF0C\u4ECE\u5C0F\u8282\u7EBF\u8D77/\u8DE8\u6BB5\u843D\u7684\u5148\u7559\u7740\u3002");
  out.push("         \u5408\u5E76\u53EA\u6539\u97F3\u7B26\u65F6\u957F\uFF08\u8DE8\u5C0F\u8282\u7528\u8FDE\u97F3\u5F27\uFF09\uFF0C\u6B4C\u8BCD\u69FD\u8981\u6309\u65B0\u65F6\u503C\u91CD\u6392\u3002");
  const rows = report2.lineRows;
  const nowBalanced = rows.filter((r) => r.attacks === r.syllables).length;
  const afterBalanced = rows.filter((r) => r.balanced).length;
  const fixed = rows.filter((r) => r.attacks !== r.syllables && r.balanced).length;
  const broken = rows.filter((r) => r.attacks === r.syllables && !r.balanced).length;
  const fixable = rows.filter((r) => r.mergeable > 0).sort((a2, b2) => Number(b2.balanced) - Number(a2.balanced) || Math.abs(a2.after - a2.syllables) - Math.abs(b2.after - b2.syllables) || a2.line - b2.line);
  out.push("");
  out.push(`   \u6309\u6B4C\u8BCD\u884C\u770B\uFF1A${rows.length} \u884C\u6709\u97F3\uFF0C\u73B0\u5728 ${nowBalanced} \u884C\u914D\u5E73\uFF1B\u5168\u90E8 ${report2.mergeableRuns} \u5904\u540C\u97F3\u9AD8\u63A5\u5408\u90FD\u5408\u6389\u540E ${afterBalanced} \u884C\u914D\u5E73\uFF08\u4F1A\u4FEE\u597D ${fixed} \u884C\uFF0C\u4F46\u4E5F\u4F1A\u5F04\u574F ${broken} \u884C\uFF09`);
  if (broken > fixed) {
    out.push(`   \u26A0 \u51C0\u4E8F\uFF08\u4FEE\u597D ${fixed} \u884C / \u5F04\u574F ${broken} \u884C\uFF09\uFF1A\u672C\u884C\u5DF2\u7ECF\u914D\u5E73\u7684\u540C\u97F3\u76F8\u63A5\u591A\u534A\u662F\u771F\u7684\u300C\u4E00\u4E2A\u5B57\u4E00\u4E2A\u97F3\u3001\u97F3\u9AD8\u6B63\u597D\u76F8\u540C\u300D\uFF0C\u522B\u5408\uFF1B\u5B57\u591A\u97F3\u5C11\u7684\u884C\u624D\u662F\u4E3B\u8981\u95EE\u9898\uFF0C\u5408\u5E76\u5E2E\u4E0D\u4E0A`);
  }
  if (fixable.length === 0) {
    out.push("   \uFF08\u6CA1\u6709\u4E00\u884C\u80FD\u9760\u5408\u788E\u97F3\u6539\u5584\uFF1A\u7F3A\u97F3\u7684\u884C\u8981\u62C6/\u8865\u97F3\u5934\uFF0C\u4E0D\u5728\u8FD9\u4E00\u6B65\u7684\u8303\u56F4\u5185\uFF09");
  } else {
    out.push(`   \u6709\u540C\u97F3\u76F8\u63A5\u7684\u884C\uFF08\u5408\u5E76\u540E\u6B63\u597D\u914D\u5E73\u7684\u662F\u300C\u8FD9\u4E00\u884C\u5DEE\u7684\u5C31\u662F\u788E\u97F3\u300D\uFF09\uFF1A`);
    const list = fixable.slice(0, 20);
    for (const r of list) {
      const gapNow = r.attacks - r.syllables;
      const gapAfter = r.after - r.syllables;
      const verdict = r.balanced ? "\u2705 \u5408\u5E76\u540E\u914D\u5E73" : gapAfter < 0 ? `\u4ECD\u5C11 ${-gapAfter} \u4E2A\u97F3\u5934` : gapAfter === gapNow ? "\u6CA1\u53D8\u5316" : `\u4ECD\u591A ${gapAfter} \u4E2A\u97F3\u5934`;
      out.push(`    \u7B2C ${String(r.line).padStart(2)} \u884C [${r.time.toFixed(1)}s] \u300C${r.text}\u300D ${r.syllables} \u5B57 / ${r.attacks} \u97F3\uFF5C\u53EF\u5408 ${r.mergeable} \u5904 \u2192 ${r.after} \u97F3\uFF5C${verdict}`);
    }
    if (fixable.length > list.length) out.push(`     \uFF08\u53E6 ${fixable.length - list.length} \u884C\u540C\u6837\u53EF\u5408\uFF0C\u672A\u5217\u51FA\uFF09`);
    out.push("   \u6CE8\uFF1A\u5408\u5E76\u4E0D\u6539\u5B57\u6570\uFF0C\u53EA\u6539\u300C\u6709\u51E0\u4E2A\u97F3\u80FD\u9886\u5B57\u300D\uFF0C\u6240\u4EE5\u53EA\u80FD\u5F80\u300C\u97F3\u53D8\u5C11\u300D\u7684\u65B9\u5411\u4FEE\uFF1B");
    out.push("       \u672C\u6765\u5C31\u7F3A\u97F3\u7684\u884C\uFF08\u5B57\u591A\u97F3\u5C11\uFF09\u5408\u5E76\u5E2E\u4E0D\u4E0A\uFF0C\u8981\u62C6/\u8865\u97F3\u5934\u3002");
  }
  const mp = report2.mergePlan;
  out.push("");
  out.push(`   \u{1F9E9} \u5408\u5E76\u65B9\u6848\uFF08\u53EA\u8BFB\uFF0C\u4E0D\u6539\u8C31\u9762\uFF09\uFF1A\u540C\u97F3\u9AD8\u96F6\u7F1D\u63A5\u5408 ${mp.candidates} \u5904 \u2192 \u5EFA\u8BAE\u5408 ${mp.keep.length}\u3001\u4FDD\u7559 ${mp.revert.length}`);
  if (mp.keep.length === 0) {
    out.push("   \uFF08\u6CA1\u6709\u4E00\u5904\u503C\u5F97\u5408\uFF1A\u5408\u4E0A\u8981\u4E48\u8BA9\u5B57\u843D\u5230\u4F11\u6B62\u524D/\u4E0B\u4E00\u884C\uFF0C\u8981\u4E48\u8BA9\u8FD9\u884C\u591A\u501F\u4E00\u4E2A\u97F3\uFF09");
  } else {
    for (const m of mp.keep.slice(0, 20)) {
      const where = m.line > 0 ? `\u7B2C ${m.line} \u884C` : "\u884C\u5916";
      out.push(`     \u5408 ${where} [${m.time.toFixed(2)}s] \`${m.notes.join(" ")}\` \u2192 ${m.mergedSec.toFixed(2)}s` + (m.section ? `\uFF5C${m.section}` : ""));
    }
    if (mp.keep.length > 20) out.push(`     \uFF08\u53E6 ${mp.keep.length - 20} \u5904\u672A\u5217\u51FA\uFF09`);
  }
  const b = mp.before;
  const a = mp.after;
  out.push(`   \u914D\u8BCD\u5BF9\u6BD4\uFF1A\u6324\u69FD ${b.packed}\u2192${a.packed}\u3001\u8D8A\u4E0B\u4E00\u884C ${b.spills}\u2192${a.spills}\u3001\u6BB5\u9996\u5B64\u5B57 ${b.loneHeads}\u2192${a.loneHeads}\u3001\u8DE8\u4F11\u6B62 ${b.crossRest}\u2192${a.crossRest}\u3001\u501F\u97F3 ${b.borrowed}\u2192${a.borrowed}\u3001\u7F3A\u5B57 ${b.missing}\u2192${a.missing}\u3001\u4E00\u5BF9\u4E00 ${b.exact}\u2192${a.exact}`);
  out.push("   \u6CE8\uFF1A\u5408\u5E76\u8981\u6539\u97F3\u7B26\uFF08\u628A\u540E\u4E00\u4E2A\u97F3\u53D8\u6210\u589E\u65F6\u7EBF\u5E76\u8865\u65F6\u503C\uFF09\uFF0C\u8FD9\u4E00\u6B65\u53EA\u51FA\u65B9\u6848\uFF0C\u4E0D\u5199\u4EFB\u4F55\u6587\u4EF6\u3002");
  return out.join("\n");
}

// src/weblyric.ts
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
    compiled = compileScore(source, { functions: pluginFunctions });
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

// src/transpose.ts
var SEMITONE3 = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function accText(acc) {
  return acc > 0 ? "#".repeat(acc) : acc < 0 ? "b".repeat(-acc) : "";
}
function keyPitchClass(key) {
  return ((SEMITONE3[key.tonic] + key.tonicAcc) % 12 + 12) % 12;
}
function keyDelta(from, to) {
  const d = (keyPitchClass(to) - keyPitchClass(from) + 12) % 12;
  return d > 6 ? d - 12 : d;
}
function sameKey2(a, b) {
  return a.tonic === b.tonic && a.tonicAcc === b.tonicAcc && a.minor === b.minor;
}
function transposeKey(key, semitones) {
  return keyForPitchClass(keyPitchClass(key) + semitones, key.minor);
}
function keyName(key) {
  return `${key.tonic}${accText(key.tonicAcc)}${key.minor ? "m" : ""}`;
}
function keyLabelCn(key) {
  return `${key.tonic}${accText(key.tonicAcc)}${key.minor ? "\u5C0F\u8C03" : "\u5927\u8C03"}`;
}
function transposeChordSymbol(symbol, semitones, key) {
  return symbol.replace(/([A-G])([#b]{1,2})?/g, (_raw, letter, accs) => {
    let acc = 0;
    if (accs) for (const c of accs) acc += c === "#" ? 1 : -1;
    const pc = (SEMITONE3[letter] + acc + semitones + 120) % 12;
    const spelled = spellPitch(60 + pc, key, letter);
    return spelled.letter + accText(spelled.accidental);
  });
}
function transposeScore(score, delta, headerKey) {
  const from = score.key;
  const to = headerKey ?? transposeKey(from, delta);
  const mapKey = (k) => {
    const old = k ?? from;
    return sameKey2(old, from) ? to : transposeKey(old, delta);
  };
  const voices = score.voices.map((voice) => ({
    ...voice,
    bars: voice.bars.map((bar) => ({
      ...bar,
      key: bar.key ? mapKey(bar.key) : void 0,
      events: bar.events.map((ev) => {
        const key = mapKey(ev.key);
        const chords = ev.chords.map((c) => transposeChordSymbol(c, delta, key));
        if (ev.midi === null) return { ...ev, key, chords };
        const midi = ev.midi + delta;
        const spelled = spellPitch(midi, key, ev.letter ?? void 0);
        return {
          ...ev,
          midi,
          letter: spelled.letter,
          accidental: spelled.accidental,
          explicitAcc: true,
          octave: spelled.octave,
          key,
          chords
        };
      })
    }))
  }));
  return { score: { ...score, key: to, voices }, delta, from, to };
}

// src/octave.ts
var TRAILING_MARKS = /^([^,']*)([,']*)$/;
function marksFor(octave) {
  return octave > 0 ? "'".repeat(octave) : ",".repeat(-octave);
}
function isNoteNode(node) {
  const degree = Number(node?.name);
  return node?.constructor?.name === "NoteTemporalNode" && Number.isInteger(degree) && degree >= 1 && degree <= 7;
}
function shiftOctaveInSource(source, octaves) {
  if (!Number.isInteger(octaves) || octaves === 0) {
    return { source, count: 0, error: "\u516B\u5EA6\u504F\u79FB\u5FC5\u987B\u662F\u975E\u96F6\u6574\u6570" };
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
        const token = source.slice(start, end);
        const m = TRAILING_MARKS.exec(token);
        if (m) {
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
  const list = [...uniq.values()].sort((a, b) => b.start - a.start);
  let out = source;
  for (const e of list) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return { source: out, count: list.length };
}

// src/cli.ts
var AI_TOOLS_DIR2 = resolve(dirname2(fileURLToPath2(import.meta.url)), "..", "..");
var LYRIC_MODES_FILE = ".lyric-lines.json";
var USAGE = `sheet2jp \u2014\u2014 \u628A SheetSage2 \u7684\u8F6C\u5199\u7ED3\u679C\u6392\u6210 jpFun \u7B80\u8C31

\u7528\u6CD5: node src/cli.ts <SheetSage2\u8F93\u51FA\u76EE\u5F55 | .jp \u811A\u672C> [\u9009\u9879]

  \u4F20 .jp \u811A\u672C\u65F6\u6309\u811A\u672C\u73B0\u6392\uFF1A\u9ED8\u8BA4\u53EA\u51FA\u4E94\u7EBF\u8C31\uFF0C-f svg,png,pdf \u91CD\u6392\u7B80\u8C31\u4F4D\u56FE\uFF0C
  -f je \u91CD\u5EFA\u6570\u5B57\u8C31\uFF0C\u4E09\u8005\u53EF\u4EFB\u610F\u7EC4\u5408\uFF0C\u4EA7\u7269\u90FD\u843D\u5728 .jp \u540C\u76EE\u5F55

\u9009\u9879:
  -o, --output DIR        \u8F93\u51FA\u6839\u76EE\u5F55\uFF08\u9ED8\u8BA4\uFF1ASheetSage2 \u7684\u8F93\u51FA\u76EE\u5F55\u672C\u8EAB\uFF09
                          \u4EA7\u7269\u5199\u5230 <\u6839>/\u56FA\u5B9A\u8C03\u7B80\u8C31/ \u4E0E <\u6839>/\u9996\u8C03\u7B80\u8C31/
  -f, --formats LIST      \u5BFC\u51FA\u683C\u5F0F\uFF0C\u9017\u53F7\u5206\u9694\uFF1Ajp,svg,png,pdf,je,staff\uFF08\u9ED8\u8BA4 jp,svg,png,pdf,je\uFF09
                          staff = \u4E94\u7EBF\u8C31\uFF08\u7528\u6211\u4EEC\u81EA\u5DF1\u751F\u6210\u7684 ABC + abcjs \u6E32\u67D3\uFF0C\u5199\u5230 <\u6839>/\u4E94\u7EBF\u8C31/\uFF09
                          je = \u6570\u5B57\u8C31\uFF08\u56FA\u5B9A\u8C03\u3001\u65E0\u65F6\u503C\u3001() \u4F4E\u516B\u5EA6 / [] \u9AD8\u516B\u5EA6\uFF09
                          .jp \u8F93\u5165\u65F6 svg/png/pdf = \u7B80\u8C31\u4F4D\u56FE\u91CD\u6392\uFF0Cstaff \u624D\u6392\u4E94\u7EBF\u8C31
      --staff-formats LIST \u53EA\u7ED9\u4E94\u7EBF\u8C31\u6311\u683C\u5F0F\uFF08png,pdf,svg\uFF09\uFF1A\u548C -f staff \u4E00\u8D77\u7528\u5C31\u53EA\u6392\u4E94\u7EBF\u8C31\u3001
                          \u4E0D\u8FDE\u5E26\u91CD\u6392\u7B80\u8C31\u4F4D\u56FE\uFF08\u9ED8\u8BA4\u8DDF\u7740 -f \u91CC\u7684 png/pdf/svg \u8D70\uFF09
  -v, --voice NAME        \u53D6\u54EA\u4E2A\u58F0\u90E8\uFF1Aauto\uFF08\u9ED8\u8BA4\uFF09/ \u58F0\u90E8\u540D\uFF0C\u5982 Vocal\u3001Ins / all\uFF1D\u5168\u90E8\u6709\u58F0\u90E8
      --all-voices        \u4E24\u4E2A\u58F0\u90E8\u90FD\u51FA\uFF08\u4EBA\u58F0 + \u5668\u4E50\uFF0C\u591A\u58F0\u90E8\u7B80\u8C31\uFF09
  -t, --title TEXT        \u66F2\u540D\uFF08\u9ED8\u8BA4\u53D6 ABC \u7684 T: \u5B57\u6BB5\uFF0C\u5176\u6B21\u7528\u8F93\u5165\u76EE\u5F55\u540D\uFF09
      --subtitle TEXT     \u526F\u6807\u9898
  -k, --key KEY           \u8986\u76D6\u8C03\u6027\uFF0C\u5982 C\u3001G\u3001Am
      --transpose KEY     \u6574\u9996\u8F6C\u8C03\u5230\u8BE5\u8C03\uFF08C / Bb / F# / Am\uFF09\uFF0C\u4E2D\u9014\u8F6C\u8C03\u6309\u540C\u4E00\u97F3\u7A0B\u642C\u79FB\uFF1B
                          \u4EA7\u7269\u5199\u5230\u5E26\u8C03\u540D\u7684\u5B50\u76EE\u5F55\uFF08\u56FA\u5B9A\u8C03\u7B80\u8C31\xB7Bb\u5927\u8C03 \u7B49\uFF09\uFF0C\u539F\u8C03\u4EA7\u7269\u4E0D\u52A8
      --bpm N             \u8986\u76D6\u901F\u5EA6
      --chords            \u8F93\u51FA\u548C\u5F26\u6807\u8BB0\uFF08\u9ED8\u8BA4\u4E0D\u8F93\u51FA\uFF1B--no-chords \u4ECD\u53EF\u663E\u5F0F\u5173\u95ED\uFF09
      --sugar MODE        \u8C31\u9762\u5C0F\u5B57\u6807\u6CE8\uFF08\u548C\u5F26/\u6BB5\u843D/\u8F6C\u8C03/\u6CE8\u97F3\uFF09\u5199\u6CD5\uFF1A
                          on\uFF08\u9ED8\u8BA4\uFF0C\u63D2\u4EF6\u77ED\u540D @chord("Am") \u7B49\uFF0C\u811A\u672C\u77ED\u4E24\u6210\u3001\u597D\u8BFB\uFF09
                          / off\uFF08\u53EA\u7528\u5185\u7F6E @text("Am", size=0.62em)\uFF0C\u4EA7\u7269\u53EF\u76F4\u63A5\u7C98\u8FDB jpFun \u5728\u7EBF\u7F16\u8F91\u5668\uFF09
      --portable          \u53E6\u5B58\u4E00\u4EFD\u53EA\u7528\u5185\u7F6E\u51FD\u6570\u7684\u811A\u672C score-\u7C98\u8D34.jp\uFF1A\u77ED\u540D\u9010\u5B57\u7FFB\u8BD1\u56DE @text\uFF0C
                          \u4E24\u79CD\u5199\u6CD5\u6E32\u67D3\u9010\u5B57\u8282\u76F8\u540C\u3002\u8F93\u5165\u662F .jp \u65F6\u53EA\u505A\u8FD9\u6B65\u7FFB\u8BD1\uFF0C\u4E0D\u91CD\u6392\u4F4D\u56FE
      --convert-sugar MODE  \u4EC5 .jp \u8F93\u5165\uFF1A\u628A\u76D8\u4E0A\u8FD9\u4EFD\u5C31\u5730\u6539\u6210\u77ED\u540D\u5199\u6CD5 on / \u53EA\u7528\u5185\u7F6E\u51FD\u6570 off
                          \uFF08\u539F\u6587\u5148\u5907\u4EFD score.jp.bak-\u65F6\u95F4\u6233\uFF1B\u4E24\u79CD\u5199\u6CD5\u6E32\u67D3\u9010\u5B57\u8282\u76F8\u540C\uFF0C\u4F4D\u56FE\u4E0D\u5FC5\u91CD\u6392\uFF09
      --notation MODE     \u8BB0\u8C31\u65B9\u5F0F\uFF1Aboth \u4E24\u79CD\u90FD\u51FA\uFF08\u9ED8\u8BA4\uFF09/ fixed \u53EA\u51FA\u56FA\u5B9A\u8C03 / movable \u53EA\u51FA\u9996\u8C03
      --audio PATH        \u7528\u97F3\u9891\u6838\u5BF9\u91CD\u590D\u5C0F\u8282\uFF08\u81EA\u52A8\u7531\u542F\u52A8\u5668\u4F20\u5165\uFF09
      --lyrics SRC        \u7ED9\u65CB\u5F8B\u58F0\u90E8\u914D\u6B4C\u8BCD\uFF08jpFun \u7684 L: \u69FD\uFF09\uFF1A
                          none\uFF08\u9ED8\u8BA4\uFF0C\u4EA7\u7269\u4E0E\u4ECE\u524D\u4E00\u81F4\uFF09/ auto\uFF08\u81EA\u52A8\u627E .lrc\uFF1A\u6B4C\u66F2\u76EE\u5F55
                          \u2192 --audio \u6E90\u97F3\u9891\u540C\u540D \u2192 audio_sources.json \u8BB0\u7684\u6E90\u97F3\u9891\u540C\u540D\uFF09
                          / \u5177\u4F53 .lrc \u8DEF\u5F84
      --lyric-voice NAME  \u6B4C\u8BCD\u914D\u7ED9\u54EA\u4E2A\u58F0\u90E8\uFF08\u9ED8\u8BA4\u81EA\u52A8\u8BA4\u4EBA\u58F0\uFF0C\u8BA4\u4E0D\u51FA\u7528\u4E3B\u65CB\u5F8B\u58F0\u90E8\uFF09
      --solfa on|off      \u8865\u5531\u540D\uFF08\u5341\u4E8C\u97F3\uFF0C\u9ED8\u8BA4 off\uFF09\uFF1A\u914D\u5B8C\u8BCD\u8FD8\u7A7A\u7740\u7684\u8D77\u97F3\u5199\u5531\u540D\uFF0C
                          \u540C\u53E3\u6C14\u7684\u5EF6\u97F3\u69FD\u5199 -\uFF0C\u4F11\u6B62\u7559\u7A7A\uFF1B\u771F\u5531\u8BCD\u4E00\u5F8B\u4F18\u5148\u3002
                          \u534A\u97F3\u6309\u5347\u964D\u5206\u5411\u62FC\uFF08\u4E0A\u884C do di re ri mi fa fi sol si la li ti\uFF0C
                          \u4E0B\u884C do ti te la le sol se fa mi me re ra do\uFF09\u3002
                          \u6CA1\u6709\u5531\u8BCD\u65F6\uFF08--lyrics none\uFF09\u6574\u6761 L: \u5C31\u5168\u662F\u5531\u540D\u3002
                          \u53EA\u5199\u56FA\u5B9A\u8C03\u7EC4\uFF1A\u9996\u8C03\u7684\u6570\u5B57\u672C\u8EAB\u662F\u7EA7\u8FDB\u5531\u540D\uFF0C\u7EDD\u5BF9\u97F3\u540D\u4F1A\u9519\u4F4D\u3002
      --lyric-lines PATH  \u8BCD\u884C\u72B6\u6001\u8868\uFF08\u7F51\u9875\u300C\u{1F4DD} \u8BCD\u884C\u300D\u5199\u7684 .lyric-lines.json\uFF09\uFF1A
                          \u6807\u4E86\u300C\u8DF3\u8FC7\u300D\u7684\u884C\u4E0D\u6CE8\u5165\u3001\u6807\u4E86\u300C\u56FA\u5B9A\u300D\u7684\u884C\u6309\u4EBA\u5DE5\u644A\u597D\u7684\u69FD\u5199\u3002
                          \u7F3A\u7701\u81EA\u52A8\u5728\u4EA7\u7269\u76EE\u5F55 \u2192 \u6B4C\u66F2\u76EE\u5F55\u627E\u8FD9\u4EFD\u6587\u4EF6\uFF0C\u627E\u5230\u5C31\u6309\u5B83\u91CD\u653E
                          --lyrics none \u4E5F\u4E00\u6837\u6309\u5B83\u91CD\u653E\uFF0C\u514D\u5F97\u91CD\u6392\u628A\u4EBA\u5DE5\u5B9A\u8FC7\u7684\u5531\u8BCD\u62B9\u6389
      --audio-check       \u7528\u97F3\u9891\u5224\u65AD"\u76F8\u90BB\u91CD\u590D"\u5230\u5E95\u662F\u771F\u53CD\u590D\u8FD8\u662F\u8F6C\u5199\u591A\u5199\u7684
      --bpm-audio         \u8C31\u5934\u901F\u5EA6\u7528\u97F3\u9891\u5B9E\u6D4B\u503C\uFF08\u9ED8\u8BA4\u7528\u6A21\u578B\u503C\uFF0C\u4E0E\u5176\u62CD\u7F51\u683C\u81EA\u6D3D\uFF09
      --je-space N        \u6570\u5B57\u8C31\u91CC\u6BCF N \u4E2A\u97F3\u63D2\u4E00\u4E2A\u7A7A\u683C\uFF08\u7EAF\u8BFB\u8C31\u7528\uFF0C\u4E0D\u8868\u793A\u8282\u594F\uFF1B0=\u4E0D\u7559\u7A7A\u683C\uFF0C\u9ED8\u8BA4 4\uFF09
      --je-brackets STYLE \u6570\u5B57\u8C31\u62EC\u53F7\uFF1Aascii=()/[]\uFF08\u9ED8\u8BA4\uFF0CjpFun \u53EF\u89E3\u6790\uFF09/ full=\uFF08\uFF09/\u3010\u3011
      --je-from-lab       \u6570\u5B57\u8C31\u76F4\u63A5\u4ECE melody lab \u751F\u6210\uFF08\u4E0D\u8FC7\u62CD\u683C\u91CF\u5316\uFF0C\u5206\u6BB5\u8F6C\u5199\u65F6\u66F4\u51C6\uFF09
      --no-dedupe         \u4E0D\u53BB\u91CD\uFF08\u8FD9\u5C31\u662F\u5F53\u524D\u9ED8\u8BA4\uFF1B\u4FDD\u7559\u6B64\u5F00\u5173\u53EA\u4E3A\u517C\u5BB9\u65E7\u547D\u4EE4\uFF09
      --dedupe-adjacent-bars
                          \u5220\u6389\u4E0E\u524D\u4E00\u8282\u97F3\u7B26\u5B8C\u5168\u76F8\u540C\u7684\u76F8\u90BB\u5C0F\u8282\uFF08\u9ED8\u8BA4\u4E0D\u5220\u2014\u2014\u97F3\u9891\u5B9E\u6D4B 23 \u4E2A\u91CC
                          22 \u4E2A\u662F\u771F\u53CD\u590D\uFF1BrepeatedBars \u4ECD\u5199\u8FDB\u6CE8\u91CA\u4E0E report.json \u4F9B\u4EBA\u5DE5\u770B\uFF09
      --octave-shift N    \u8C31\u9762\u6574\u4F53\u516B\u5EA6\u504F\u79FB\uFF1Aauto\uFF08\u9ED8\u8BA4\uFF09/ -1 / 0 / 1
                          auto = \u4EBA\u58F0\u90E8\u4E2D\u4F4D\u97F3\u9AD8 \u2265 C5 \u65F6\u6309\u6A21\u578B\u9AD8\u516B\u5EA6\u5904\u7406\uFF0C\u6574\u4F53\u4E0B\u79FB\u4E00\u4E2A\u516B\u5EA6
                          \uFF08\u591A\u58F0\u90E8\u53EA\u770B\u4EBA\u58F0\uFF1B\u6CA1\u6709\u53EF\u8BA4\u7684\u4EBA\u58F0\u90E8\u65F6\u9000\u56DE\u770B\u5168\u90E8\u58F0\u90E8\uFF09
  --shift-octave N    \u4EC5 .jp \u8F93\u5165\uFF1A\u628A\u811A\u672C\u771F\u7684\u79FB N \u4E2A\u516B\u5EA6\uFF08\u53EA\u6539\u97F3\u7B26\u5C3E\u90E8\u7684 ,/' \u8BB0\u53F7\uFF0C
                          \u539F\u6587\u5907\u4EFD\u6210 score.jp.bak-\u65F6\u95F4\u6233\uFF09\uFF0C\u968F\u540E\u6309 -f \u91CD\u6392 je/svg/png/pdf\u3002
                          \u4E0E --octave-shift \u4E0D\u540C\uFF1A\u90A3\u4E2A\u53EA\u5F71\u54CD\u672C\u6B21\u6E32\u67D3\uFF0C\u8FD9\u4E2A\u6539\u76D8\u4E0A\u7684\u8C31
      --no-sections       \u4E0D\u5728\u6CE8\u91CA\u91CC\u5199\u66F2\u5F0F\u6BB5\u843D
      --bars-per-line N   \u6BCF\u884C\u5C0F\u8282\u6570\uFF08\u7F3A\u7701=\u5BC6\u5EA6\u81EA\u9002\u5E94\uFF09
      --no-sections-label \u6BB5\u843D\u9996\u5C0F\u8282\u4E0D\u6302\u300C\u266A \u6BB5\u540D\u300D\u4E0A\u6807\uFF08\u9ED8\u8BA4\u6302\uFF09
      --no-sections-blank \u6BB5\u843D\u5206\u754C\u4E0D\u7A7A\u884C\uFF08\u9ED8\u8BA4\uFF1A\u5206\u754C\u6070\u5728\u8C31\u9762\u884C\u9996\u65F6\u7A7A\uFF09
      --scale N           PNG \u7F29\u653E\u500D\u6570\uFF08\u9ED8\u8BA4 2\uFF09
      --page-width N      \u9875\u9762\u5BBD\u5EA6 px\uFF08\u9ED8\u8BA4 jpFun \u7684 794\uFF09
      --page-height N     \u9875\u9762\u9AD8\u5EA6 px\uFF08\u9ED8\u8BA4\u81EA\u52A8\uFF1A\u77ED\u8C31\u4E0D\u9650\u9AD8\uFF0C\u957F\u8C31\u6309 A4 \u5206\u9875\uFF09
      --python PATH       \u5E26 playwright \u7684 Python\uFF08\u9ED8\u8BA4 sheetsage2 \u73AF\u5883\u7684 python\uFF09
      --repeat-report     \u53EA\u8BFB\uFF1A\u5217\u51FA\u53EF\u538B\u7F29\u7684\u53CD\u590D/\u8DF3\u623F\u5B50\u6BB5\u843D\u3001\u9884\u4F30\u7701\u51E0\u884C\uFF0C\u4E0D\u5199\u4EFB\u4F55\u4EA7\u7269
      --lyric-audit       \u53EA\u8BFB\uFF1A\u7528 .lrc \u91CC\u6807\u4E86\u5EF6\u957F\u7684\u5B57\u53CD\u67E5\u300C\u540C\u97F3\u9AD8\u3001\u96F6\u95F4\u9694\u300D\u7684\u788E\u97F3\u5019\u9009
                          \uFF08\u7F3A\u7701\u81EA\u52A8\u627E .lrc\uFF0C--lyrics \u53EF\u6307\u5B9A\uFF1B\u4E0D\u5199\u4EFB\u4F55\u4EA7\u7269\uFF09
  -q, --quiet             \u53EA\u8F93\u51FA\u9519\u8BEF
  -h, --help              \u663E\u793A\u672C\u5E2E\u52A9

\u4EA7\u7269\uFF08\u56FA\u5B9A\u8C03\u7B80\u8C31/ \u4E0E \u9996\u8C03\u7B80\u8C31/ \u4E24\u4E2A\u5B50\u76EE\u5F55\uFF0C\u5404\u4E00\u5957\uFF09:
  <\u540D>.jp       jpFun \u7B80\u8C31\u811A\u672C\uFF08\u53EF\u76F4\u63A5\u8D34\u8FDB\u5728\u7EBF\u7F16\u8F91\u5668\uFF09
  <\u540D>.svg      \u77E2\u91CF\u8C31\u9762\uFF08\u9010\u9875\uFF09
  <\u540D>.png      \u4F4D\u56FE\u8C31\u9762\uFF08\u9010\u9875\uFF09
  <\u540D>.pdf      \u6253\u5370\u7528 PDF\uFF08\u9010\u9875\uFF09
  report.json   \u8F6C\u6362\u7EDF\u8BA1\u4E0E\u8B66\u544A
`;
function parseArgs(argv) {
  const opts = {
    input: "",
    outDir: null,
    formats: ["jp", "svg", "png", "pdf", "je"],
    formatsGiven: false,
    staffFormats: null,
    voice: "auto",
    allVoices: false,
    title: null,
    subtitle: null,
    key: null,
    bpm: null,
    chords: false,
    sugar: true,
    portable: false,
    convertSugar: null,
    notation: "both",
    octaveShift: "auto",
    shiftOctave: null,
    // 默认**不删**相邻重复小节：2026-10-23 用音频核对过 23 个「相邻完全相同」的小节，
    // 22 个在音频里真的重复（音级相似 ≥0.85，波形不同＝重新演奏），删掉等于丢音乐。
    // 只有 --dedupe-adjacent-bars 显式打开才删（仍会在注释里列出 repeatedBars 供人工看）。
    dedupeBars: false,
    audioPath: null,
    audioCheck: false,
    bpmFromAudio: false,
    jeSpace: 4,
    jeBrackets: "ascii",
    jeFromLab: false,
    sections: true,
    barsPerLine: null,
    sectionsLabel: true,
    sectionsBlank: true,
    scale: 2,
    pageWidth: null,
    pageHeight: null,
    python: null,
    quiet: false,
    transpose: null,
    lyrics: "none",
    solfa: false,
    lyricVoice: null,
    lyricModes: null,
    repeatReport: false,
    lyricAudit: false
  };
  const args = [...argv];
  while (args.length > 0) {
    const arg = args.shift();
    const take = (name) => {
      const v = args.shift();
      if (v === void 0) fail(`\u9009\u9879 ${name} \u7F3A\u5C11\u503C`);
      return v;
    };
    switch (arg) {
      case "-h":
      case "--help":
        process.stdout.write(USAGE);
        process.exit(0);
        break;
      case "-o":
      case "--output":
        opts.outDir = take(arg);
        break;
      case "-f":
      case "--formats":
        opts.formats = take(arg).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
        opts.formatsGiven = true;
        break;
      case "--staff-formats":
        opts.staffFormats = take(arg).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
        break;
      case "-v":
      case "--voice":
        opts.voice = take(arg);
        break;
      case "--all-voices":
        opts.allVoices = true;
        break;
      case "-t":
      case "--title":
        opts.title = take(arg);
        break;
      case "--subtitle":
        opts.subtitle = take(arg);
        break;
      case "-k":
      case "--key":
        opts.key = take(arg);
        break;
      case "--transpose": {
        const v = take(arg).trim();
        if (!/^[A-Ga-g][#b]?m?$/.test(v)) fail("--transpose \u53EA\u63A5\u53D7\u8C03\u540D\uFF1AC / Bb / F# / Am");
        opts.transpose = v;
        break;
      }
      case "--bpm":
        opts.bpm = Number(take(arg));
        break;
      case "--chords":
        opts.chords = true;
        break;
      case "--no-chords":
        opts.chords = false;
        break;
      case "--dedupe-adjacent-bars":
        opts.dedupeBars = true;
        break;
      case "--no-dedupe":
        opts.dedupeBars = false;
        break;
      case "--collapse-rests":
        opts.collapseRests = true;
        break;
      case "--no-collapse-rests":
        opts.collapseRests = false;
        break;
      case "--audio":
        opts.audioPath = take(arg);
        break;
      case "--lyrics": {
        const v = take(arg).trim();
        if (!v) fail("--lyrics \u9700\u8981 PATH / auto / none");
        opts.lyrics = v;
        break;
      }
      case "--no-lyrics":
        opts.lyrics = "none";
        break;
      case "--lyric-voice":
        opts.lyricVoice = take(arg).trim();
        break;
      case "--lyric-lines":
        opts.lyricModes = take(arg).trim() || null;
        break;
      case "--solfa": {
        const v = take(arg).toLowerCase();
        if (v !== "on" && v !== "off") fail("--solfa \u53EA\u63A5\u53D7 on \u6216 off");
        opts.solfa = v === "on";
        break;
      }
      case "--audio-check":
        opts.audioCheck = true;
        break;
      case "--bpm-audio":
        opts.bpmFromAudio = true;
        break;
      case "--je-space":
        opts.jeSpace = Number(take(arg)) || 0;
        break;
      case "--je-from-lab":
        opts.jeFromLab = true;
        break;
      case "--je-brackets": {
        const v = take(arg).toLowerCase();
        if (v !== "ascii" && v !== "full") fail("--je-brackets \u53EA\u80FD\u662F ascii \u6216 full");
        opts.jeBrackets = v;
        break;
      }
      case "--octave-shift": {
        const v = take(arg).toLowerCase();
        if (v === "auto") opts.octaveShift = "auto";
        else {
          const n = Number(v);
          if (!Number.isFinite(n) || !Number.isInteger(n)) fail("--octave-shift \u53EA\u80FD\u662F auto \u6216\u6574\u6570");
          opts.octaveShift = n;
        }
        break;
      }
      case "--shift-octave": {
        const n = Number(take(arg));
        if (!Number.isInteger(n) || n === 0) fail("--shift-octave \u53EA\u80FD\u662F\u975E\u96F6\u6574\u6570\uFF08\u5982 -1 / 1\uFF09");
        opts.shiftOctave = n;
        break;
      }
      case "--notation": {
        const v = take(arg).toLowerCase();
        if (v !== "fixed" && v !== "movable" && v !== "both") {
          fail("--notation \u53EA\u80FD\u662F both\uFF08\u9ED8\u8BA4\uFF09/ fixed\uFF08\u56FA\u5B9A\u8C03\uFF09/ movable\uFF08\u9996\u8C03\uFF09");
        }
        opts.notation = v;
        break;
      }
      case "--sugar": {
        const v = take(arg).toLowerCase();
        if (v !== "on" && v !== "off") fail("--sugar \u53EA\u80FD\u662F on \u6216 off");
        opts.sugar = v === "on";
        break;
      }
      case "--portable":
        opts.portable = true;
        break;
      case "--convert-sugar": {
        const v = take(arg).toLowerCase();
        if (v !== "on" && v !== "off") fail("--convert-sugar \u53EA\u80FD\u662F on \u6216 off");
        opts.convertSugar = v === "on";
        break;
      }
      case "--no-sections":
        opts.sections = false;
        break;
      case "--bars-per-line":
        opts.barsPerLine = Number(take(arg)) || 4;
        break;
      case "--no-sections-label":
        opts.sectionsLabel = false;
        break;
      case "--no-sections-blank":
        opts.sectionsBlank = false;
        break;
      case "--scale":
        opts.scale = Number(take(arg)) || 2;
        break;
      case "--page-width":
        opts.pageWidth = Number(take(arg)) || null;
        break;
      case "--page-height":
        opts.pageHeight = Number(take(arg)) || null;
        break;
      case "--python":
        opts.python = take(arg);
        break;
      case "--repeat-report":
        opts.repeatReport = true;
        break;
      case "--lyric-audit":
        opts.lyricAudit = true;
        break;
      case "-q":
      case "--quiet":
        opts.quiet = true;
        break;
      default:
        if (arg.startsWith("-")) fail(`\u672A\u77E5\u9009\u9879\uFF1A${arg}`);
        if (opts.input) fail(`\u591A\u4F59\u7684\u53C2\u6570\uFF1A${arg}`);
        opts.input = arg;
    }
  }
  if (!opts.input) fail("\u7F3A\u5C11\u8F93\u5165\u76EE\u5F55");
  const valid = /* @__PURE__ */ new Set(["jp", "svg", "png", "pdf", "je", "staff"]);
  for (const f of opts.formats) if (!valid.has(f)) fail(`\u4E0D\u652F\u6301\u7684\u683C\u5F0F\uFF1A${f}\uFF08\u53EF\u9009 jp,svg,png,pdf,je,staff\uFF09`);
  const validStaff = /* @__PURE__ */ new Set(["png", "pdf", "svg"]);
  for (const f of opts.staffFormats ?? [])
    if (!validStaff.has(f)) fail(`\u4E0D\u652F\u6301\u7684\u4E94\u7EBF\u8C31\u683C\u5F0F\uFF1A${f}\uFF08--staff-formats \u53EF\u9009 png,pdf,svg\uFF09`);
  return opts;
}
function defaultOutBase(sourceDir, stem) {
  try {
    accessSync(sourceDir, constants.W_OK);
    return sourceDir;
  } catch {
    const fallback = join5(homedir2(), "SheetSage2-\u8F93\u51FA", stem);
    mkdirSync2(fallback, { recursive: true });
    return fallback;
  }
}
function fail(message) {
  process.stderr.write(`\u274C ${message}

${USAGE}`);
  process.exit(2);
}
var NOTATION_DIR = {
  fixed: "\u56FA\u5B9A\u8C03\u7B80\u8C31",
  movable: "\u9996\u8C03\u7B80\u8C31"
};
var NOTATION_LABEL = {
  fixed: "\u56FA\u5B9A\u8C03 1=C",
  movable: "\u9996\u8C03 1=\u4E3B\u97F3"
};
var clipTitle = (s) => s.length > 32 ? `${s.slice(0, 31)}\u2026` : s;
var metaTitle = (meta) => typeof meta.title === "string" && meta.title.trim() ? meta.title.trim() : "";
function findLyricsPath(opts, sourceDir) {
  if (opts.lyrics === "none") return null;
  if (opts.lyrics !== "auto") {
    const path = resolve(opts.lyrics);
    if (!existsSync5(path)) fail(`--lyrics \u6307\u5B9A\u7684\u6587\u4EF6\u4E0D\u5B58\u5728\uFF1A${path}`);
    return path;
  }
  const inSongDir = readdirSync(sourceDir).filter((f) => f.toLowerCase().endsWith(".lrc")).sort();
  if (inSongDir.length > 0) return join5(sourceDir, inSongDir[0]);
  const withExt = (p) => {
    if (!p) return null;
    const lrc = p.replace(/\.[^./\\]+$/, ".lrc");
    return existsSync5(lrc) ? lrc : null;
  };
  const fromAudio = withExt(opts.audioPath);
  if (fromAudio) return fromAudio;
  const sourcesPath = join5(dirname2(sourceDir), "audio_sources.json");
  if (existsSync5(sourcesPath)) {
    try {
      const table = JSON.parse(readFileSync4(sourcesPath, "utf8"));
      const key = basename(sourceDir).split("\xB7")[0];
      const candidates = (v) => typeof v === "string" ? [v] : v && typeof v === "object" ? [
        process.platform === "win32" ? v.win : v.posix,
        process.platform === "win32" ? v.posix : v.win
      ] : [];
      const hits2 = [...candidates(table[key]), ...candidates(table[basename(sourceDir)])];
      for (const c of hits2) {
        const fromTable = withExt(typeof c === "string" ? c : null);
        if (fromTable) return fromTable;
      }
    } catch {
    }
  }
  return null;
}
function readAudioTags(opts, sourceDir) {
  const candidates = [];
  if (opts.audioPath) candidates.push(resolve(opts.audioPath));
  const sourcesPath = join5(dirname2(sourceDir), "audio_sources.json");
  if (existsSync5(sourcesPath)) {
    try {
      const table = JSON.parse(readFileSync4(sourcesPath, "utf8"));
      const key = basename(sourceDir).split("\xB7")[0];
      const value = table[key] ?? table[basename(sourceDir)];
      const expand = (v) => typeof v === "string" ? [v] : v && typeof v === "object" ? [v.posix, v.win].filter((x) => typeof x === "string") : [];
      candidates.push(...expand(value));
    } catch {
    }
  }
  for (const file of candidates) {
    if (!existsSync5(file)) continue;
    try {
      const out = execFileSync2("ffprobe", [
        "-v",
        "error",
        "-show_entries",
        "format_tags=title,artist,album",
        "-of",
        "json",
        file
      ], { encoding: "utf8" });
      const tags = JSON.parse(out)?.format?.tags ?? {};
      const clean = {};
      for (const key of ["title", "artist", "album"]) {
        const v = tags[key];
        if (typeof v === "string" && v.trim()) clean[key] = v.trim();
      }
      if (Object.keys(clean).length > 0) return clean;
    } catch {
    }
  }
  return {};
}
function shiftScoreOctaves(score, octaves) {
  if (octaves === 0) return score;
  const voices = score.voices.map((voice) => ({
    ...voice,
    bars: voice.bars.map((bar) => ({
      ...bar,
      events: bar.events.map((ev) => ev.kind === "note" ? { ...ev, octave: ev.octave + octaves, midi: ev.midi === null ? null : ev.midi + 12 * octaves } : ev)
    }))
  }));
  return { ...score, voices };
}
function attachLyricWords(score, plan) {
  if (!plan) return score;
  const voices = score.voices.map((voice) => voice.name !== plan.voice ? voice : {
    ...voice,
    bars: voice.bars.map((bar) => ({
      ...bar,
      events: bar.events.map((ev, index) => {
        if (ev.kind !== "note") return ev;
        const word = plan.byEvent.get(lyricKey(voice.name, bar.index, index));
        return word === void 0 ? ev : { ...ev, lyric: word };
      })
    }))
  });
  return { ...score, voices };
}
function lyricPhraseBars(starts) {
  if (!starts || starts.size === 0) return [];
  const bars = /* @__PURE__ */ new Set();
  for (const key of starts) {
    const n = Number(key.split("|")[1]);
    if (Number.isFinite(n)) bars.add(n);
  }
  return [...bars];
}
function breathPointsFromLab(dir, bpm, minBeats = 2) {
  const rows = readLab(dir, "melody_vocal.lab");
  if (rows.length < 2 || !bpm || bpm <= 0) return [];
  const secondsPerBeat = 60 / bpm;
  const notes = rows.map((e) => ({
    start: e.start,
    end: e.end,
    pitch: Number(e.value.split(/\s+/)[0])
  })).filter((n) => Number.isFinite(n.pitch)).sort((a, b) => a.start - b.start);
  const out = [];
  let prevEnd = null;
  for (const n of notes) {
    if (prevEnd !== null) {
      const gap = n.start - prevEnd;
      if (gap / secondsPerBeat >= minBeats) out.push(prevEnd);
    }
    prevEnd = Math.max(prevEnd ?? 0, n.end);
  }
  return out;
}
function renderStaff(ctx, baseDir, log) {
  const { opts } = ctx;
  const shift = ctx.octaveApplied ?? 0;
  const score = attachLyricWords(shiftScoreOctaves(ctx.score, shift), ctx.lyricPlan);
  const outDir = join5(baseDir, "\u4E94\u7EBF\u8C31" + (ctx.keySuffix ?? ""));
  mkdirSync2(outDir, { recursive: true });
  const voices = opts.allVoices || (opts.voice ?? "").toLowerCase() === "all" ? score.voices.filter((v) => v.noteCount > 0).map((v) => v.name) : [chooseVoice(score, opts.voice).voice.name];
  const { abc, voices: used } = scoreToAbc(score, {
    // lab 路径的 score.title 是空串：页眉优先用 result.json 里的标签曲名，再退回目录名
    title: opts.title ?? (score.title || metaTitle(ctx.meta) || basename(baseDir)),
    voices,
    chords: opts.chords
  });
  const abcPath = join5(outDir, "staff.abc");
  writeFileSync2(abcPath, abc, "utf8");
  if (shift !== 0) log(`   \u516B\u5EA6\uFF1A\u4E0E\u7B80\u8C31\u4E00\u81F4\uFF0C\u6574\u4F53${shift > 0 ? "+" : ""}${shift}\uFF08${shift}\xD712 \u534A\u97F3\uFF09`);
  const lyricNotes = score.voices.reduce(
    (n, v) => n + v.bars.reduce((k, b) => k + b.events.filter((e) => e.lyric !== void 0).length, 0),
    0
  );
  if (lyricNotes > 0) log(`   \u{1F3A4} \u5531\u8BCD\uFF1A${lyricNotes} \u4E2A\u97F3\u5E26\u5B57\uFF08\u4E0E\u7B80\u8C31\u540C\u4E00\u5957\u914D\u8BCD\uFF0C\u5199\u6210 ABC \u7684 w: \u884C\uFF09`);
  const from = opts.staffFormats ?? opts.formats;
  const fmt = ["png", "pdf", "svg"].filter((f) => from.includes(f));
  const formats = fmt.length > 0 ? fmt : ["png", "pdf"];
  const script = join5(AI_TOOLS_DIR2, "audio", "render_staff.py");
  const files = [abcPath];
  if (!existsSync5(script)) {
    log(`   \u26A0\uFE0F  \u8DF3\u8FC7\u4E94\u7EBF\u8C31\u6E32\u67D3\uFF1A\u627E\u4E0D\u5230 ${script}`);
    return files;
  }
  const python = resolvePython(opts.python);
  const midiCandidates = [
    join5(ctx.sourceDir, "notation", "song_melody.mid"),
    join5(ctx.sourceDir, "transcription.mid")
  ];
  const midi = midiCandidates.find((p) => existsSync5(p));
  try {
    const out = execFileSync2(python, [
      script,
      "--abc",
      abcPath,
      "--out",
      outDir,
      "--format",
      formats.join(","),
      ...midi ? ["--midi", midi] : []
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    for (const line of out.split("\n")) {
      const m = /^\s+(score\/\w+): (.+)$/.exec(line);
      if (m) {
        files.push(m[2].trim());
        log(`   \u4E94\u7EBF\u8C31 ${m[1]}: ${m[2].trim()}`);
      }
    }
  } catch (error) {
    const msg = error instanceof Error ? error.stderr || error.message : String(error);
    log(`   \u26A0\uFE0F  \u4E94\u7EBF\u8C31\u6E32\u67D3\u5931\u8D25\uFF1A${String(msg).split("\n")[0]}`);
    log("       ABC \u5DF2\u4FDD\u5B58\uFF08" + abcPath + "\uFF09\uFF0C\u53EF\u7528 abcjs / abc2svg \u7B49\u5DE5\u5177\u81EA\u884C\u6E32\u67D3");
  }
  writeFileSync2(join5(outDir, "report.json"), JSON.stringify({
    abc: abcPath,
    voices: used,
    formats,
    files,
    octaveShift: shift
  }, null, 2), "utf8");
  return files;
}
function convertOne(ctx, notation, outDir, multiple) {
  const { opts, score, annotations, meta, fallbackTitle, log, grid } = ctx;
  mkdirSync2(outDir, { recursive: true });
  const name = "score";
  const probe = generateSource(score, {
    voice: opts.voice,
    allVoices: opts.allVoices,
    title: opts.title ?? (score.title || metaTitle(meta) || fallbackTitle),
    subtitle: opts.subtitle ?? void 0,
    barsPerLine: opts.barsPerLine,
    sectionsLabel: opts.sectionsLabel,
    sectionsBlank: opts.sectionsBlank,
    chords: opts.chords,
    collapseRests: opts.collapseRests,
    sugar: opts.sugar,
    notation,
    octaveShift: opts.octaveShift,
    sections: opts.sections,
    keyOverride: opts.key,
    bpmOverride: opts.bpm ?? (opts.bpmFromAudio ? audioTempo : null),
    meta: { ...meta, audio: typeof meta.audio === "string" ? meta.audio : void 0 },
    chordTimeline: annotations.chords,
    downbeats: readTimes(ctx.sourceDir, "downbeat.lab")
  });
  const verdicts = opts.audioCheck ? checkRepeatsWithAudio(opts, ctx.sourceDir, probe.stats.repeatedBars, probe.stats) : [];
  const beatLabs = readLab(ctx.sourceDir, "beat.lab").map((e) => e.start);
  const tempoInfo = (() => {
    if (!audioTempo || beatLabs.length < 8) return null;
    const modelBpm = probe.stats.bpm;
    const ratio = audioTempo / modelBpm;
    const near = (r, tol) => Math.abs(r - 1) <= tol;
    const ok = near(ratio, 0.04) || near(ratio / 2, 0.04) || near(ratio * 2, 0.08);
    const span = beatLabs[beatLabs.length - 1] - beatLabs[0];
    const expectedBeats = span / (60 / audioTempo);
    const extraBeats = beatLabs.length - expectedBeats;
    return {
      audioBpm: audioTempo,
      modelBpm,
      ratio: Number(ratio.toFixed(3)),
      ok,
      extraBeats: Number(extraBeats.toFixed(1)),
      extraBars: Number((extraBeats / Number(probe.stats.meter.split("/")[0])).toFixed(1))
    };
  })();
  const audioVerdicts = verdicts;
  const suspicious = verdicts.filter((v) => v.verdict === "suspicious").map((v) => v.bar);
  const dropBars = !opts.dedupeBars ? void 0 : verdicts.length > 0 ? suspicious : void 0;
  const modesPath = opts.lyricModes ? resolve(opts.lyricModes) : [join5(outDir, LYRIC_MODES_FILE), join5(ctx.sourceDir, LYRIC_MODES_FILE)].find((p) => existsSync5(p)) ?? null;
  if (opts.lyricModes && !existsSync5(modesPath)) fail(`--lyric-lines \u6307\u5B9A\u7684\u6587\u4EF6\u4E0D\u5B58\u5728\uFF1A${modesPath}`);
  const lyricModes = modesPath ? parseLyricModes(readFileSync4(modesPath, "utf8")) : null;
  const lyricOpts = lyricModes && opts.lyrics === "none" ? { ...opts, lyrics: "auto" } : opts;
  const lyricsPath = findLyricsPath(lyricOpts, ctx.sourceDir);
  const evidencePath = lyricsPath ?? findLyricsPath({ ...lyricOpts, lyrics: "auto" }, ctx.sourceDir);
  const kanaPath = lyricsPath ? [dirname2(lyricsPath), ctx.sourceDir].map((d) => join5(d, "kana.lab")).find((p) => existsSync5(p)) ?? null : null;
  const kanaReadings = kanaPath ? parseKanaLab(decodeLrc(readFileSync4(kanaPath))) : void 0;
  const rawLyricLines = evidencePath ? parseLrc(decodeLrc(readFileSync4(evidencePath)), kanaReadings) : [];
  const lyricLines = lyricsPath ? applyLineModes(rawLyricLines, lyricModes) : rawLyricLines;
  if (lyricsPath && modesPath && Object.keys(lyricModes ?? {}).length > 0) {
    const skip = rawLyricLines.length - lyricLines.length;
    const fixed = Object.values(lyricModes ?? {}).filter((m) => m.mode === "fixed").length;
    log(`\u{1F3A4} \u8BCD\u884C\u72B6\u6001\uFF1A${modesPath}\uFF08\u8DF3\u8FC7 ${skip} \u884C\uFF0F\u56FA\u5B9A ${fixed} \u884C\uFF09`);
  }
  if (lyricsPath && lyricLines.length === 0) log(`\u26A0\uFE0F  \u6B4C\u8BCD\u6587\u4EF6\u91CC\u6CA1\u6709\u5E26\u65F6\u95F4\u7684\u884C\uFF1A${lyricsPath}`);
  const solfaOn = opts.solfa && notation === "fixed";
  const generated = generateSource(score, {
    voice: opts.voice,
    allVoices: opts.allVoices,
    title: opts.title ?? (score.title || metaTitle(meta) || fallbackTitle),
    subtitle: opts.subtitle ?? void 0,
    barsPerLine: opts.barsPerLine,
    sectionsLabel: opts.sectionsLabel,
    sectionsBlank: opts.sectionsBlank,
    chords: opts.chords,
    collapseRests: opts.collapseRests,
    sugar: opts.sugar,
    notation,
    octaveShift: opts.octaveShift,
    dedupeAdjacentBars: dropBars === void 0 ? opts.dedupeBars : false,
    ...dropBars ? { dropBars } : {},
    // 补唱名要往谱上写字，`--lyrics none` 时也不能只当证据；
    // 但那条路没走配词（人工词行状态表不在），不能把整份 .lrc 的唱词顺带写上——只喂唱名。
    lyrics: lyricsPath === null && solfaOn ? [] : lyricLines,
    lyricAnchorOnly: lyricsPath !== null ? false : !solfaOn,
    solfa: solfaOn,
    lyricVoice: opts.lyricVoice ?? void 0,
    sections: opts.sections,
    keyOverride: opts.key,
    bpmOverride: opts.bpm ?? (opts.bpmFromAudio ? audioTempo : null),
    // 只有 result.json 里真有音频名时才写「音频：」，否则别把目录名当音频
    meta: { ...meta, audio: typeof meta.audio === "string" ? meta.audio : void 0 },
    chordTimeline: annotations.chords,
    downbeats: readTimes(ctx.sourceDir, "downbeat.lab")
  });
  ctx.octaveApplied = generated.stats.octaveShift;
  if (notation === "fixed" || !(ctx.lyricPlan?.byEvent.size ?? 0)) ctx.lyricPlan = generated.lyricPlan;
  if (!opts.title && !score.title) {
    generated.source = generated.source.replace(/H\.title: 未命名/, `H.title: ${clipTitle(fallbackTitle)}`);
  }
  if (multiple) log("");
  if (multiple) log(`======== ${NOTATION_LABEL[notation]} \u2192 ${outDir} ========`);
  log(`\u{1F3BC} \u58F0\u90E8\uFF1A${generated.stats.voice}${generated.stats.multiVoice ? "\uFF08\u591A\u58F0\u90E8\uFF09" : ""} \xB7 \u8BB0\u8C31\uFF1A${NOTATION_LABEL[notation]}`);
  if (opts.solfa && notation !== "fixed") log("   \u2139\uFE0F  \u8865\u5531\u540D\u53EA\u5199\u56FA\u5B9A\u8C03\u7EC4\uFF1A\u9996\u8C03\u7684\u6570\u5B57\u672C\u8EAB\u5DF2\u662F\u7EA7\u8FDB\u5531\u540D\uFF0C\u653E\u4E0A\u7EDD\u5BF9\u97F3\u540D\u4F1A\u548C\u6570\u5B57\u9519\u4F4D");
  if (!generated.stats.multiVoice && !opts.allVoices) {
    const singable = score.voices.filter((v) => v.noteCount > 0);
    if (singable.length >= 2) {
      const names = singable.map((v) => `${v.name}(${v.noteCount}\u97F3)`).join(" / ");
      log(`   \u2139\uFE0F  \u6E90\u91CC\u6709 ${singable.length} \u4E2A\u542B\u97F3\u7B26\u7684\u58F0\u90E8\uFF08${names}\uFF09\uFF0C\u5F53\u524D\u53EA\u6392\u4E86 1 \u4E2A\uFF1B\u52A0 --all-voices \u53EF\u51FA\u591A\u58F0\u90E8`);
    }
  }
  log(`   \u516B\u5EA6\uFF1A${generated.stats.octaveShift === 0 ? "\u4E0D\u504F\u79FB" : `${generated.stats.octaveShift > 0 ? "+" : ""}${generated.stats.octaveShift}`} \u2014 ${generated.stats.octaveShiftReason}`);
  const drift = beatDrift(readLab(ctx.sourceDir, "beat.lab"));
  if (!tempoInfo && drift && (drift.ratio > 1.05 || drift.ratio < 0.95)) {
    log(`   \u26A0\uFE0F  \u62CD\u7F51\u683C\u5206\u6BB5\u4E0D\u4E00\u81F4\uFF1A\u5F00\u5934 ${Math.round(drift.early)} BPM \u2192 \u7ED3\u5C3E ${Math.round(drift.late)} BPM\uFF08\u5DEE ${Math.round((1 - drift.ratio) * 100)}%\uFF09`);
    log("      \u8BF4\u660E\u8FD9\u6B21\u8F6C\u5199\u7684\u62CD\u901F\u5728\u6F02\uFF0C\u8C31\u9762\u5C0F\u8282\u6570\u4F1A\u504F\u591A\u3001\u540E\u534A\u6BB5\u4F1A\u9519\u4F4D\uFF1B\u5EFA\u8BAE\u52A0 --chunk-seconds 90 \u91CD\u65B0\u8F6C\u5199");
  }
  if (tempoInfo) {
    const { audioBpm, modelBpm, extraBars, ok } = tempoInfo;
    if (!ok) {
      log(`   \u26A0\uFE0F  \u8282\u594F\u81EA\u68C0\uFF1A\u97F3\u9891\u5B9E\u6D4B ${audioBpm} BPM\uFF0C\u6A21\u578B\u7ED9\u7684\u662F ${modelBpm} BPM\uFF08\u5DEE ${Math.round((audioBpm / modelBpm - 1) * 100)}%\uFF09`);
      log(`      \u2192 \u8C31\u9762\u6BD4\u97F3\u4E50\u591A\u51FA\u7EA6 ${extraBars} \u4E2A\u5C0F\u8282\uFF08\u6A21\u578B\u62CD\u901F\u504F\u79FB\u5BFC\u81F4\uFF09\uFF0C\u91CD\u590D/\u788E\u97F3\u591A\u534A\u4E0E\u6B64\u6709\u5173`);
    } else {
      log(`   \u8282\u594F\u81EA\u68C0\uFF1A\u97F3\u9891\u5B9E\u6D4B ${audioBpm} BPM\uFF0C\u4E0E\u6A21\u578B ${modelBpm} BPM \u4E00\u81F4`);
    }
  }
  if (audioVerdicts.length > 0) {
    const repeat = audioVerdicts.filter((v) => v.verdict === "repeat").length;
    const susp = audioVerdicts.filter((v) => v.verdict === "suspicious").length;
    const unknown = audioVerdicts.length - repeat - susp;
    log(`   \u97F3\u9891\u6838\u5BF9\uFF1A${audioVerdicts.length} \u5904\u76F8\u90BB\u91CD\u590D \u2192 \u771F\u53CD\u590D ${repeat}\u3001\u7591\u4F3C\u591A\u5199 ${susp}\u3001\u5224\u4E0D\u51C6 ${unknown}`);
    const firstSusp = audioVerdicts.filter((v) => v.verdict === "suspicious").slice(0, 6);
    if (firstSusp.length > 0) {
      log(`      \u7591\u4F3C\u591A\u5199\uFF1A${firstSusp.map((v) => `\u7B2C${v.bar}\u8282(\u5DEE${v.pitchDiff ?? "?"}\u534A\u97F3)`).join("\u3001")}`);
    }
  }
  if (generated.stats.droppedBars.length > 0) {
    log(`   \u5DF2\u5220\u9664\u76F8\u90BB\u91CD\u590D\u5C0F\u8282 ${generated.stats.droppedBars.length} \u4E2A\uFF1A\u7B2C ${generated.stats.droppedBars.slice(0, 10).join("\u3001")} \u5C0F\u8282`);
  } else if (generated.stats.repeatedBars.length > 0) {
    log(`   \u26A0\uFE0F  \u76F8\u90BB\u5C0F\u8282\u97F3\u7B26\u5B8C\u5168\u76F8\u540C ${generated.stats.repeatedBars.length} \u5904\uFF08\u7B2C ${generated.stats.repeatedBars.slice(0, 10).join("\u3001")} \u5C0F\u8282\uFF09`);
    log("      \u591A\u4E3A\u8F6C\u5199\u628A\u6301\u7EED\u97F3\u5207\u6210\u788E\u97F3\u6240\u81F4\uFF1B\u786E\u8BA4\u8981\u5220\u53EF\u52A0 --dedupe-adjacent-bars");
  }
  log(`   \u8C03\u6027 ${generated.stats.key} \xB7 \u62CD\u53F7 ${generated.stats.meter} \xB7 ${generated.stats.bpm ?? "?"} BPM \xB7 ${generated.stats.bars} \u5C0F\u8282 \xB7 ${generated.stats.notes} \u97F3\u7B26 \xB7 ${generated.stats.chords} \u4E2A\u548C\u5F26`);
  const ly = generated.stats.lyrics;
  if (ly && lyricsPath) {
    log(`\u{1F3A4} \u6B4C\u8BCD\uFF1A${basename(lyricsPath)}\uFF08${ly.lines} \u884C\uFF09\u2192 ${ly.voice} \xB7 \u4E00\u5BF9\u4E00 ${ly.exact} \u884C \xB7 \u5EF6\u97F3 ${ly.melisma} \u69FD \xB7 \u6324\u69FD ${ly.packed} \u5904 \xB7 \u501F\u97F3 ${ly.borrowed} \u884C\uFF08${ly.overflow} \u884C\u5B57\u6BD4\u97F3\u591A\uFF09${ly.unmatched > 0 ? ` \xB7 ${ly.unmatched} \u884C\u6CA1\u97F3\u53EF\u914D` : ""} \xB7 \u8C31\u9762\u5171 ${ly.slots} \u69FD${ly.solfa ? ` \xB7 \u8865\u5531\u540D ${ly.solfa} \u4E2A` : ""}`);
  } else if (ly?.solfa) {
    log(`\u{1F3A4} \u5531\u540D\uFF1A${ly.solfa} \u4E2A\u8D77\u97F3\u8865\u4E86\u5341\u4E8C\u97F3\u5531\u540D \u2192 ${ly.voice}\uFF08\u6CA1\u6709\u5531\u8BCD\uFF0C\u6574\u6761 L: \u6309\u8D77\u97F3\u586B\uFF09`);
  }
  const files = [];
  if (opts.formats.includes("je") && notation === "fixed") {
    const labRows = opts.jeFromLab ? readLab(ctx.sourceDir, "melody_vocal.lab") : [];
    const labNotes = labRows.map((e) => ({ start: e.start, end: e.end, pitch: Number(e.value.split(/\s+/)[0]) })).filter((n) => Number.isFinite(n.pitch));
    if (opts.jeFromLab && labNotes.length > 0) {
      log("\u26A0\uFE0F  --je-from-lab \u662F\u9000\u5316\u515C\u5E95\uFF1A\u53EA\u5199\u5347\u53F7\u3001\u4E0D\u5408\u5E76 tie\u3001\u4E22\u7B49\u97F3\u5199\u6CD5\uFF0C\u4EA7\u7269\u4E0D\u53EF\u5199\u56DE\uFF1B\u6B63\u5F0F\u6570\u5B57\u8C31\u8BF7\u7528\u9ED8\u8BA4 generateJe");
    }
    const je = opts.jeFromLab && labNotes.length > 0 ? generateJeFromLab(labNotes, {
      octaveShift: generated.stats.octaveShift,
      groupPerSpace: opts.jeSpace,
      brackets: opts.jeBrackets,
      bpm: generated.stats.bpm
    }) : generateJe(score, annotations.structure, {
      voice: opts.voice,
      allVoices: opts.allVoices,
      octaveShift: generated.stats.octaveShift,
      downbeats: readTimes(ctx.sourceDir, "downbeat.lab"),
      dropBars: dropBars ?? [],
      groupPerSpace: opts.jeSpace,
      brackets: opts.jeBrackets,
      // 有 .lrc 就按歌词行断（`--lyrics none` 也算：那一路只在谱上不写字，落点照样算出来了）
      phraseBars: lyricPhraseBars(generated.lyricLineStarts),
      // lab 原始间隙的真实换气点：量化后的碎休止凑不满阈值，靠它补断句（写法仍走本路径）
      breathPoints: breathPointsFromLab(ctx.sourceDir, generated.stats.bpm)
    });
    const jePath = join5(outDir, `${name}.je.txt`);
    writeFileSync2(jePath, je.text, "utf8");
    files.push(jePath);
    log(`\u{1F3B5} \u6570\u5B57\u8C31\uFF1A${je.stats.notes} \u4E2A\u97F3${je.stats.tied ? `\uFF08\u53E6\u5408\u5E76 ${je.stats.tied} \u5904\u5EF6\u97F3\uFF09` : ""} / ${je.stats.lines} \u884C / ${je.stats.sections} \u6BB5 \u2192 ${basename(jePath)}`);
  }
  const jpPath = join5(outDir, `${name}.jp`);
  generated.source = applyDashCoverage(generated.source).source;
  writeFileSync2(jpPath, generated.source, "utf8");
  files.push(jpPath);
  if (opts.portable) emitPortable(generated.source, jpPath, log);
  let diagnostics = [];
  let pages = 0;
  let rasterError;
  let compileError;
  const jpFormats = opts.formats.filter((f) => f !== "staff");
  if (jpFormats.some((f) => f !== "jp")) {
    const result = renderToFiles(generated.source, {
      outDir,
      name,
      formats: jpFormats,
      scale: opts.scale,
      pageWidth: opts.pageWidth ?? void 0,
      pageHeight: opts.pageHeight ?? void 0,
      python: opts.python ?? void 0
    });
    diagnostics = result.diagnostics;
    pages = result.pages;
    rasterError = result.rasterError;
    compileError = result.compileError;
    files.push(...result.files);
  }
  if (compileError) {
    log(`\u274C jpFun \u7F16\u8BD1\u5931\u8D25\uFF1A${compileError}`);
    log("   .jp \u811A\u672C\u5DF2\u4FDD\u5B58\uFF0C\u53EF\u7167\u63D0\u793A\u624B\u5DE5\u4FEE\u6539\u540E\u518D\u7528 jpFun \u7F16\u8F91\u5668\u6253\u5F00");
  }
  if (rasterError) {
    log(`\u26A0\uFE0F  PNG/PDF \u6E32\u67D3\u5931\u8D25\uFF1A${rasterError}`);
    log("   .jp \u4E0E .svg \u5DF2\u6B63\u5E38\u8F93\u51FA\uFF1B\u9700\u8981\u4F4D\u56FE\u65F6\u53EF\u91CD\u8DD1\uFF1A-f jp,svg,png,pdf --python <\u5E26 playwright \u7684 python>");
  }
  for (const w of generated.warnings) log(`\u26A0\uFE0F  ${w}`);
  for (const d of diagnostics) log(`\u26A0\uFE0F  ${d.severity === "error" ? "\u9519\u8BEF" : "\u8B66\u544A"} [${d.code}] ${d.line}:${d.column} ${d.message}`);
  const report2 = {
    input: ctx.sourceDir,
    output: outDir,
    audio: meta.audio ?? null,
    voice: generated.stats.voice,
    multiVoice: generated.stats.multiVoice,
    notation: generated.stats.notation,
    octaveShift: generated.stats.octaveShift,
    repeatedBars: generated.stats.repeatedBars,
    audioVerdicts,
    tempoCheck: tempoInfo,
    beatDrift: drift,
    droppedBars: generated.stats.droppedBars,
    key: generated.stats.key,
    transpose: ctx.transposed ? { from: keyName(ctx.transposed.from), to: keyName(ctx.transposed.to), semitones: ctx.transposed.semitones } : null,
    meter: generated.stats.meter,
    bpm: generated.stats.bpm,
    bars: generated.stats.bars,
    notes: generated.stats.notes,
    chords: generated.stats.chords,
    paddedBars: generated.stats.paddedBars,
    chordsDropped: generated.stats.chordsDropped,
    lyrics: generated.stats.lyrics ?? null,
    gridCheck: grid ?? null,
    pages,
    warnings: [
      ...generated.warnings,
      ...diagnostics.map((d) => `[${d.code}] ${d.message}`),
      ...compileError ? [`\u7F16\u8BD1\u5931\u8D25\uFF1A${compileError}`] : [],
      ...rasterError ? [`PNG/PDF \u6E32\u67D3\u5931\u8D25\uFF1A${rasterError}`] : []
    ],
    files
  };
  const reportPath = join5(outDir, "report.json");
  writeFileSync2(reportPath, JSON.stringify(report2, null, 2), "utf8");
  files.push(reportPath);
  log("");
  log(`\u2705 \u5B8C\u6210\uFF1A${outDir}`);
  for (const f of files) log(`   ${f}`);
  if (compileError) return 1;
  if (diagnostics.some((d) => d.severity === "error")) {
    log("");
    log("\u26A0\uFE0F  \u8C31\u9762\u7F16\u8BD1\u6709\u9519\u8BEF\uFF0C\u8BF7\u68C0\u67E5\u4E0A\u9762\u7684\u8BCA\u65AD\u4FE1\u606F\uFF08.jp \u811A\u672C\u4ECD\u7136\u4FDD\u7559\uFF0C\u53EF\u624B\u5DE5\u4FEE\u6B63\uFF09");
    return 1;
  }
  return 0;
}
var audioTempo = null;
function barWindows(inputDir, count, bpm, meter) {
  const downbeats = readTimes(inputDir, "downbeat.lab");
  if (downbeats.length >= 2) {
    const end = downbeats.length > count ? downbeats[count] : downbeats[downbeats.length - 1];
    const windows = [];
    for (let i = 0; i < count; i += 1) {
      const start = downbeats[i] ?? downbeats[downbeats.length - 1];
      const next = downbeats[i + 1] ?? end;
      windows.push([start, next]);
    }
    return windows;
  }
  if (!bpm) return [];
  const barSec = meter[0] * 4 / meter[1] * 60 / bpm;
  return Array.from({ length: count }, (_, i) => [i * barSec, (i + 1) * barSec]);
}
function resolveAudioPython() {
  const exe = process.platform === "win32" ? "python.exe" : "python";
  const aiRoot = (process.env.SHEET2JP_AI_ROOT ?? "").trim();
  const candidates = [
    process.env.SHEET2JP_PYTHON,
    DEFAULT_PYTHON,
    aiRoot ? join5(
      aiRoot,
      "models",
      "audio",
      "sheetsage2-refined",
      "venv",
      process.platform === "win32" ? "Scripts" : "bin",
      exe
    ) : void 0,
    join5(homedir2(), "miniconda3", "envs", "sheetsage2", "bin", "python"),
    join5(homedir2(), "anaconda3", "envs", "sheetsage2", "bin", "python"),
    "python",
    "py",
    "python3"
  ].filter((c) => Boolean(c));
  for (const candidate of candidates) {
    const isPath = candidate.includes("/") || candidate.includes("\\");
    if (isPath && !existsSync5(candidate)) continue;
    try {
      execFileSync2(candidate, ["-c", "import numpy"], { stdio: "ignore", timeout: 15e3 });
      return candidate;
    } catch {
    }
  }
  return "python3";
}
function checkRepeatsWithAudio(opts, inputDir, repeatedBars, stats) {
  if (!opts.audioPath || repeatedBars.length === 0) return [];
  const [num, den] = stats.meter.split("/").map(Number);
  const maxBar = Math.max(...repeatedBars);
  const windows = barWindows(inputDir, maxBar, stats.bpm, [num, den]);
  if (windows.length < maxBar) {
    process.stderr.write("\u26A0\uFE0F  \u5C0F\u8282\u65F6\u95F4\u7A97\u4E0D\u8DB3\uFF0C\u8DF3\u8FC7\u97F3\u9891\u6838\u5BF9\n");
    return [];
  }
  const pairs = repeatedBars.filter((n) => n >= 2).map((n) => [n - 2, n - 1]);
  const python = resolveAudioPython();
  const helper = join5(import.meta.dirname, "..", "tools", "audio_check.py");
  try {
    const out = execFileSync2(python, [helper], {
      input: JSON.stringify({ audio: opts.audioPath, windows, pairs, tempo: true }),
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 8 * 1024 * 1024
    });
    const data = JSON.parse(out);
    if (typeof data.tempo === "number") audioTempo = data.tempo;
    if (data.error) {
      process.stderr.write(`\u26A0\uFE0F  \u97F3\u9891\u6838\u5BF9\u5931\u8D25\uFF1A${data.error}
`);
      return [];
    }
    return (data.pairs ?? []).map((p) => ({
      bar: p.j + 1,
      prevBar: p.i + 1,
      verdict: p.verdict,
      pitchDiff: p.pitchDiff,
      closeRatio: p.closeRatio,
      chroma: p.chroma
    }));
  } catch (error) {
    const msg = error instanceof Error ? error.message.split("\n")[0] : String(error);
    process.stderr.write(`\u26A0\uFE0F  \u97F3\u9891\u6838\u5BF9\u5931\u8D25\uFF1A${msg.slice(0, 160)}
`);
    return [];
  }
}
function runFromLab(opts, sourceDir, labPath) {
  const log = (msg) => {
    if (!opts.quiet) process.stdout.write(msg + "\n");
  };
  const rows = labPath.endsWith(".lab") ? readLab(sourceDir, basename(labPath)) : [];
  const notes = rows.map((e) => ({ start: e.start, end: e.end, pitch: Number(e.value.split(/\s+/)[0]) })).filter((n) => Number.isFinite(n.pitch));
  if (notes.length === 0) fail(`lab \u91CC\u6CA1\u6709\u97F3\u7B26\uFF1A${labPath}`);
  const keyEntry = readLab(sourceDir, "key.lab")[0];
  const bpmMatch = bpmFromBeatLab(sourceDir);
  log(`\u{1F4D6} \u65E0 ABC\uFF0C\u6539\u7528 ${basename(labPath)}\uFF1A${notes.length} \u4E2A\u97F3`);
  if (keyEntry) log(`   \u8C03\u6027 ${keyEntry.value}${bpmMatch ? ` \xB7 ${bpmMatch} BPM\uFF08\u7531\u62CD\u7F51\u683C\u5B9E\u6D4B\uFF09` : ""}`);
  const pitches = notes.map((n) => n.pitch).sort((a, b) => a - b);
  const median2 = pitches[Math.floor(pitches.length / 2)];
  const octaveShift = opts.octaveShift === "auto" ? median2 >= 72 ? -1 : 0 : opts.octaveShift;
  const je = generateJeFromLab(notes, {
    octaveShift,
    groupPerSpace: opts.jeSpace,
    brackets: opts.jeBrackets,
    bpm: bpmMatch
  });
  const baseOut = opts.outDir ? resolve(opts.outDir) : sourceDir;
  const outDir = join5(baseOut, "\u56FA\u5B9A\u8C03\u7B80\u8C31");
  mkdirSync2(outDir, { recursive: true });
  const target = join5(outDir, "score.je.txt");
  writeFileSync2(target, je.text, "utf8");
  log(`\u{1F3B5} \u6570\u5B57\u8C31\uFF1A${je.stats.notes} \u4E2A\u97F3 / ${je.stats.lines} \u884C \u2192 ${target}`);
  return 0;
}
function beatDrift(rows) {
  if (rows.length < 40) return null;
  const span = rows[rows.length - 1].start - rows[0].start;
  if (span <= 0) return null;
  const quarters = [[], [], [], []];
  for (let i = 1; i < rows.length; i += 1) {
    const d = rows[i].start - rows[i - 1].start;
    if (d <= 0.05 || d > 2) continue;
    const frac2 = (rows[i].start - rows[0].start) / span;
    quarters[Math.min(3, Math.floor(frac2 * 4))].push(d);
  }
  const median2 = (list) => {
    if (list.length === 0) return null;
    const sorted = [...list].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const early = median2(quarters[0]);
  const late = median2(quarters[3]);
  if (early === null || late === null || early <= 0) return null;
  return { early: 60 / early, late: 60 / late, ratio: early / late };
}
function bpmFromBeatLab(dir) {
  const rows = readLab(dir, "beat.lab");
  if (rows.length < 8) return null;
  const times = rows.map((r) => r.start).sort((a, b) => a - b);
  const deltas = [];
  for (let i = 1; i < times.length; i += 1) {
    const d = times[i] - times[i - 1];
    if (d > 0.05 && d < 2) deltas.push(d);
  }
  if (deltas.length < 4) return null;
  const bucket = /* @__PURE__ */ new Map();
  for (const d of deltas) {
    const key = Math.round(d * 1e3);
    bucket.set(key, (bucket.get(key) ?? 0) + 1);
  }
  let seedMs = 0;
  let best = 0;
  for (const [key, count] of bucket) {
    if (count > best) {
      best = count;
      seedMs = key;
    }
  }
  const seed = seedMs / 1e3;
  if (seed <= 0) return null;
  const tolerance = Math.max(0.01, seed * 0.06);
  let runStart = 0;
  let runEnd = 0;
  let bestStart = 0;
  let bestLen = 0;
  for (let i = 1; i < times.length; i += 1) {
    const d = times[i] - times[i - 1];
    if (Math.abs(d - seed) <= tolerance) {
      if (runEnd === 0 || i - 1 !== runEnd) runStart = i - 1;
      runEnd = i;
      const len = runEnd - runStart;
      if (len > bestLen) {
        bestLen = len;
        bestStart = runStart;
      }
    }
  }
  if (bestLen < 4) return null;
  const n = bestLen + 1;
  let sumI = 0;
  let sumT = 0;
  let sumIT = 0;
  let sumII = 0;
  for (let k = 0; k < n; k += 1) {
    const t = times[bestStart + k];
    sumI += k;
    sumT += t;
    sumIT += k * t;
    sumII += k * k;
  }
  const denom = n * sumII - sumI * sumI;
  if (denom === 0) return null;
  const slope = (n * sumIT - sumI * sumT) / denom;
  if (!(slope > 0)) return null;
  return Math.round(60 / slope * 10) / 10;
}
function staffBaseFromJp(jpPath) {
  const dir = dirname2(jpPath);
  const leaf = basename(dir);
  const isNotationDir = (base) => leaf === base || leaf.startsWith(base + "\xB7");
  return isNotationDir(NOTATION_DIR.fixed) || isNotationDir(NOTATION_DIR.movable) ? dirname2(dir) : dir;
}
function timeStamp() {
  const d = /* @__PURE__ */ new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
function emitPortable(source, jpPath, log) {
  const out = expandSugar(source);
  const portPath = join5(dirname2(jpPath), `${basename(jpPath, ".jp")}-\u7C98\u8D34.jp`);
  writeFileSync2(portPath, out.source, "utf8");
  log(`\u{1F4CB} \u53EF\u7C98\u8D34\u811A\u672C\uFF1A${out.expanded} \u5904\u77ED\u540D\u7FFB\u56DE\u5185\u7F6E\u51FD\u6570 \u2192 ${portPath}`);
  for (const w of out.nonPortable) log(`   \u26A0\uFE0F  \u5728\u7EBF\u7F16\u8F91\u5668\u4E0D\u8BA4 ${w}`);
}
function restyleMarks(source, toSugar) {
  if (toSugar) {
    const c = contractSugar(source);
    return { source: c.source, count: c.contracted, leftovers: [] };
  }
  const e = expandSugar(source);
  return { source: e.source, count: e.expanded, leftovers: e.nonPortable };
}
function runFromJp(opts, jpPath) {
  const log = (msg) => {
    if (!opts.quiet) process.stdout.write(msg + "\n");
  };
  let source = readFileSync4(jpPath, "utf8");
  const warnings2 = [];
  if (opts.shiftOctave !== null) {
    const shifted2 = shiftOctaveInSource(source, opts.shiftOctave);
    if (shifted2.error) {
      process.stderr.write(`\u274C \u516B\u5EA6\u6539\u5199\u5931\u8D25\uFF1A${shifted2.error}
`);
      return 2;
    }
    const bak = `${jpPath}.bak-${timeStamp()}`;
    writeFileSync2(bak, source, "utf8");
    writeFileSync2(jpPath, shifted2.source, "utf8");
    const sign = opts.shiftOctave > 0 ? "+" : "";
    log(`\u2195 \u516B\u5EA6 ${sign}${opts.shiftOctave}\uFF1A${shifted2.count} \u4E2A\u97F3\u5DF2\u6539\u5199 \u2192 ${jpPath}\uFF08\u539F\u6587\u5907\u4EFD ${basename(bak)}\uFF09`);
    source = shifted2.source;
  }
  if (opts.convertSugar !== null) {
    const toSugar = opts.convertSugar;
    const restyled = restyleMarks(source, toSugar);
    if (restyled.source !== source) {
      const bak = `${jpPath}.bak-${timeStamp()}`;
      writeFileSync2(bak, source, "utf8");
      writeFileSync2(jpPath, restyled.source, "utf8");
      log(`\u270D \u6807\u6CE8\u5199\u6CD5\u6539\u6210${toSugar ? "\u77ED\u540D\uFF08@chord \u7B49\uFF09" : "\u53EA\u7528\u5185\u7F6E\u51FD\u6570"}\uFF1A${restyled.count} \u5904 \u2192 ${jpPath}\uFF08\u539F\u6587\u5907\u4EFD ${basename(bak)}\uFF09`);
    } else {
      log(`\u270D \u6807\u6CE8\u5199\u6CD5\u5DF2\u662F${toSugar ? "\u77ED\u540D" : "\u5185\u7F6E\u51FD\u6570"}\u5F62\u6001\uFF08${restyled.count} \u5904\uFF09\uFF0C\u6587\u4EF6\u6CA1\u52A8`);
    }
    for (const w of restyled.leftovers) log(`   \u26A0\uFE0F  \u5728\u7EBF\u7F16\u8F91\u5668\u4E0D\u8BA4 ${w}`);
    source = restyled.source;
  }
  if (opts.portable) emitPortable(source, jpPath, log);
  const score = fromJp(source, warnings2);
  if (score === null) {
    process.stderr.write(`\u274C \u7B80\u8C31\u811A\u672C\u6392\u4E0D\u51FA\u4E94\u7EBF\u8C31\uFF1A${jpPath}
`);
    for (const w of warnings2) process.stderr.write(`   ${w}
`);
    return 2;
  }
  const songDir = staffBaseFromJp(jpPath);
  const base = opts.outDir ? resolve(opts.outDir) : songDir;
  const bars = score.voices.reduce((n, v) => n + v.bars.length, 0);
  const notes = score.voices.reduce((n, v) => n + v.noteCount, 0);
  log(`\u{1F4C4} \u8BFB\u7B80\u8C31\u811A\u672C\uFF1A${jpPath}`);
  log(`   ${score.meter[0]}/${score.meter[1]}${score.bpm ? ` \xB7 ${Math.round(score.bpm)} BPM` : ""} \xB7 ${bars} \u5C0F\u8282 \xB7 ${notes} \u97F3`);
  for (const w of warnings2) log(`   \u26A0\uFE0F  ${w}`);
  if (opts.formatsGiven && opts.formats.includes("je")) {
    const here = dirname2(jpPath);
    const labDir = existsSync5(join5(here, "structure.lab")) ? here : existsSync5(join5(dirname2(here), "structure.lab")) ? dirname2(here) : here;
    const annotations = readAnnotations(labDir);
    const je = generateJe(score, annotations.structure, {
      downbeats: readTimes(labDir, "downbeat.lab"),
      groupPerSpace: opts.jeSpace,
      brackets: opts.jeBrackets
    });
    const jePath = join5(dirname2(jpPath), "score.je.txt");
    writeFileSync2(jePath, je.text, "utf8");
    log(`\u{1F3B5} \u6570\u5B57\u8C31\uFF1A${je.stats.notes} \u4E2A\u97F3${je.stats.tied ? `\uFF08\u53E6\u5408\u5E76 ${je.stats.tied} \u5904\u5EF6\u97F3\uFF09` : ""} / ${je.stats.lines} \u884C / ${je.stats.sections} \u6BB5 \u2192 ${jePath}`);
  }
  if (opts.formatsGiven) {
    const jpFormats = opts.formats.filter((f) => f === "svg" || f === "png" || f === "pdf");
    if (jpFormats.length > 0) {
      const outDir = dirname2(jpPath);
      const result = renderToFiles(source, {
        outDir,
        name: "score",
        formats: jpFormats,
        scale: opts.scale,
        pageWidth: opts.pageWidth ?? void 0,
        pageHeight: opts.pageHeight ?? void 0,
        python: opts.python ?? void 0
      });
      if (result.compileError) {
        process.stderr.write(`\u274C jpFun \u7F16\u8BD1\u5931\u8D25\uFF1A${result.compileError}
`);
        return 2;
      }
      for (const d of result.diagnostics) {
        log(`   \u26A0\uFE0F  ${d.severity === "error" ? "\u9519\u8BEF" : "\u8B66\u544A"} [${d.code}] ${d.line}:${d.column} ${d.message}`);
      }
      log(`\u{1F5BC}  \u7B80\u8C31\u4F4D\u56FE\uFF08${jpFormats.join("/")}\uFF09\uFF1A${result.pages} \u9875 \u2192 ${outDir}`);
      if (result.rasterError) log(`   \u26A0\uFE0F  PNG/PDF \u6E32\u67D3\u5931\u8D25\uFF1A${result.rasterError}`);
    }
  }
  const wantStaff = opts.formatsGiven ? opts.formats.includes("staff") : true;
  if (!wantStaff) return 0;
  log(`\u{1F590}  \u4E94\u7EBF\u8C31 \u2192 ${join5(base, "\u4E94\u7EBF\u8C31")}`);
  renderStaff({
    opts: { ...opts, formats: opts.formatsGiven ? opts.formats : ["staff", "svg"] },
    score,
    annotations: readAnnotations(songDir),
    meta: {},
    sourceDir: songDir,
    fallbackTitle: basename(songDir),
    log,
    grid: null
  }, base, log);
  return 0;
}
function runRepeatReport(opts, input) {
  const warnings2 = [];
  let score;
  let labDir;
  let fallbackTitle;
  if (input.endsWith(".jp") || input.endsWith(".jpfu")) {
    score = fromJp(readFileSync4(input, "utf8"), warnings2);
    const here = dirname2(input);
    labDir = existsSync5(join5(here, "structure.lab")) ? here : existsSync5(join5(dirname2(here), "structure.lab")) ? dirname2(here) : here;
    fallbackTitle = basename(staffBaseFromJp(input));
  } else {
    if (!existsSync5(join5(input, "beat.lab"))) {
      fail(`\u53CD\u590D\u62A5\u544A\u8981 .jp \u811A\u672C\uFF0C\u6216\u5E26 beat.lab \u7684\u8F6C\u5199\u76EE\u5F55\uFF1A${input}`);
    }
    score = parseFromLab(input, warnings2, "");
    if (score) fixMeterGlitches(score, input, score.warnings);
    labDir = input;
    fallbackTitle = basename(input);
  }
  if (score === null) {
    process.stderr.write(`\u274C \u8BFB\u4E0D\u51FA\u8C31\u9762\uFF1A${input}
`);
    for (const w of warnings2) process.stderr.write(`   ${w}
`);
    return 2;
  }
  for (const w of warnings2) process.stderr.write(`   \u26A0\uFE0F  ${w}
`);
  const picked = chooseVoice(score, opts.voice);
  const annotations = readAnnotations(labDir);
  const report2 = buildRepeatReport(picked.voice, {
    structure: annotations.structure,
    downbeats: readTimes(labDir, "downbeat.lab"),
    barsPerLine: opts.barsPerLine ?? 4
  });
  const title = opts.title ?? (score.title || metaTitle(readMeta(labDir)) || fallbackTitle);
  process.stdout.write(formatRepeatReport(report2, title, annotations.structure) + "\n");
  return 0;
}
function runLyricAudit(opts, input) {
  const warnings2 = [];
  let score;
  let labDir;
  let fallbackTitle;
  if (input.endsWith(".jp") || input.endsWith(".jpfu")) {
    score = fromJp(readFileSync4(input, "utf8"), warnings2);
    const here = dirname2(input);
    labDir = existsSync5(join5(here, "structure.lab")) ? here : existsSync5(join5(dirname2(here), "structure.lab")) ? dirname2(here) : here;
    fallbackTitle = basename(staffBaseFromJp(input));
  } else {
    if (!existsSync5(join5(input, "beat.lab"))) {
      fail(`\u6B4C\u8BCD\u5BA1\u8BA1\u8981 .jp \u811A\u672C\uFF0C\u6216\u5E26 beat.lab \u7684\u8F6C\u5199\u76EE\u5F55\uFF1A${input}`);
    }
    score = parseFromLab(input, warnings2, "");
    if (score) fixMeterGlitches(score, input, score.warnings);
    labDir = input;
    fallbackTitle = basename(input);
  }
  if (score === null) {
    process.stderr.write(`\u274C \u8BFB\u4E0D\u51FA\u8C31\u9762\uFF1A${input}
`);
    for (const w of warnings2) process.stderr.write(`   ${w}
`);
    return 2;
  }
  for (const w of warnings2) process.stderr.write(`   \u26A0\uFE0F  ${w}
`);
  const picked = chooseVoice(score, opts.voice);
  const voice = picked.voice;
  const downbeats = readTimes(labDir, "downbeat.lab");
  if (voice.bars.some((b) => typeof b.startSec !== "number")) {
    const err = attachDownbeats(voice, downbeats);
    if (err) {
      process.stderr.write(`\u274C ${err}
`);
      return 2;
    }
    if (downbeats.length > voice.bars.length + 1) {
      process.stderr.write(`   \u26A0\uFE0F  \u8C31\u9762 ${voice.bars.length} \u5C0F\u8282\u3001downbeat ${downbeats.length} \u4E2A\uFF0C\u65F6\u95F4\u6309\u987A\u5E8F\u5BF9\u9F50\u53EF\u80FD\u9519\u4F4D
`);
    }
  }
  const lyricsOpts = opts.lyrics === "none" ? { ...opts, lyrics: "auto" } : opts;
  const lyricsPath = findLyricsPath(lyricsOpts, labDir);
  if (!lyricsPath) {
    process.stderr.write(`\u274C \u6CA1\u627E\u5230 .lrc\uFF08\u7528 --lyrics PATH \u6307\u5B9A\uFF09\uFF1A${labDir}
`);
    return 2;
  }
  const lines = parseMarkedLrc(decodeLrc(readFileSync4(lyricsPath)));
  if (lines.length === 0) {
    process.stderr.write(`\u274C \u6B4C\u8BCD\u6587\u4EF6\u91CC\u6CA1\u6709\u5E26\u65F6\u95F4\u7684\u884C\uFF1A${lyricsPath}
`);
    return 2;
  }
  const annotations = readAnnotations(labDir);
  const report2 = auditLyrics(voice, lines, annotations.structure);
  if (report2 === null) {
    process.stderr.write(`\u274C \u8FD9\u4E2A\u58F0\u90E8\u7684\u5C0F\u8282\u6CA1\u6709\u79D2\u6570\u951A\u70B9\uFF0C\u914D\u4E0D\u4E86\u6B4C\u8BCD\uFF1A${picked.label}
`);
    return 2;
  }
  report2.title = opts.title ?? (score.title || metaTitle(readMeta(labDir)) || fallbackTitle);
  process.stdout.write(formatLyricAudit(report2) + "\n");
  return 0;
}
function attachDownbeats(voice, downbeats) {
  if (downbeats.length < 2) return "downbeat.lab \u91CC\u6CA1\u6709\u4E24\u4E2A\u4EE5\u4E0A\u4E0B\u62CD\uFF0C\u7ED9\u4E0D\u4E86\u5C0F\u8282\u79D2\u6570";
  const bars = voice.bars.length;
  if (bars === 0) return "\u8C31\u9762\u6CA1\u6709\u5C0F\u8282";
  if (bars > downbeats.length) {
    return `\u8C31\u9762 ${bars} \u5C0F\u8282\u591A\u4E8E downbeat \u7684 ${downbeats.length} \u4E2A\u4E0B\u62CD\uFF0C\u65F6\u95F4\u5BF9\u4E0D\u4E0A`;
  }
  const span = downbeats[1] - downbeats[0];
  for (let i = 0; i < bars; i += 1) {
    voice.bars[i].startSec = downbeats[i];
    voice.bars[i].endSec = downbeats[i + 1] ?? downbeats[i] + span;
  }
  return null;
}
function readMeta(dir) {
  try {
    return JSON.parse(readFileSync4(join5(dir, "result.json"), "utf8"));
  } catch {
    return {};
  }
}
function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.transpose && opts.key) {
    fail("--transpose \u4E0E --key \u4E0D\u80FD\u540C\u65F6\u7528\uFF1A--key \u53EA\u6539\u8C31\u5934\u8C03\u540D\uFF0C\u8F6C\u8C03\u8981\u6309\u771F\u5B9E\u8C03\u6027\u7B97");
  }
  const input = resolve(opts.input);
  if (!existsSync5(input)) fail(`\u8F93\u5165\u4E0D\u5B58\u5728\uFF1A${input}`);
  if (opts.repeatReport) return runRepeatReport(opts, input);
  if (opts.lyricAudit) return runLyricAudit(opts, input);
  if (input.endsWith(".jp") || input.endsWith(".jpfu")) {
    if (opts.transpose) fail("--transpose \u53EA\u652F\u6301\u8F6C\u5199\u4EA7\u7269\u76EE\u5F55\uFF1B.jp \u8F93\u5165\u8BF7\u5148\u5728\u811A\u672C\u91CC\u6539\u8C03");
    return runFromJp(opts, input);
  }
  if (opts.shiftOctave !== null) {
    fail("--shift-octave \u53EA\u7528\u4E8E .jp \u8F93\u5165\uFF08\u6539\u76D8\u4E0A\u7684\u8C31\uFF09\uFF1B\u8F6C\u5199\u76EE\u5F55\u8BF7\u7528 --octave-shift");
  }
  if (input.endsWith(".abc")) {
    fail("\u4E0D\u518D\u63A5\u53D7 score.abc \u8F93\u5165\uFF1Abase \u5F15\u64CE\u5DF2\u9000\u5F79\uFF0C\u8BF7\u4F20\u8F6C\u5199\u4EA7\u7269\u76EE\u5F55");
  }
  const sourceDir = input;
  if (!existsSync5(join5(sourceDir, "beat.lab"))) {
    const vocalLab = join5(sourceDir, "melody_vocal.lab");
    const fullLab = join5(sourceDir, "melody_full.lab");
    const labPath = existsSync5(vocalLab) && readTimes(sourceDir, "melody_vocal.lab").length > 0 ? vocalLab : existsSync5(fullLab) ? fullLab : null;
    if (labPath === null) {
      fail(`\u6CA1\u6709 beat.lab\uFF0C\u4E5F\u6CA1\u6709\u53EF\u7528\u7684 melody lab\uFF1A${sourceDir}`);
    }
    return runFromLab(opts, sourceDir, labPath);
  }
  const log = (msg) => {
    if (!opts.quiet) process.stdout.write(msg + "\n");
  };
  log(`\u{1F4D6} \u76F4\u63A5\u8BFB\u6807\u6CE8\u751F\u6210\uFF08beat.lab + melody lab\uFF09`);
  const stampPath = findLyricsPath(opts.lyrics === "none" ? { ...opts, lyrics: "auto" } : opts, sourceDir);
  let lyricStamps;
  if (stampPath) {
    try {
      lyricStamps = parseLrc(decodeLrc(readFileSync4(stampPath, "utf8"))).map((l) => l.start);
    } catch {
    }
  }
  const built = parseFromLab(sourceDir, [], "", lyricStamps);
  if (built === null) {
    fail(`beat.lab \u5B58\u5728\u4F46\u89E3\u4E0D\u51FA\u5C0F\u8282\uFF1A${sourceDir}`);
  }
  const score = built;
  fixMeterGlitches(score, sourceDir, score.warnings);
  markShortBars(score, sourceDir, score.warnings);
  const grid = checkGridConsistency(score, sourceDir);
  if (!opts.quiet) {
    const bad = grid.issues.filter((i) => i.severity !== "info");
    if (bad.length === 0) {
      log(`\u{1F50D} \u7F51\u683C\u81EA\u68C0\uFF1A${grid.scoreBars} \u5C0F\u8282 / ${grid.downbeats ?? "?"} \u4E0B\u62CD\uFF0C\u65F6\u95F4\u5217\u5355\u8C03\uFF0C\u672A\u89C1\u5F02\u5E38`);
    }
  }
  for (const issue of grid.issues) {
    const tag = issue.severity === "error" ? "\u274C" : issue.severity === "warning" ? "\u26A0\uFE0F " : "\u2139\uFE0F ";
    log(`${tag} \u7F51\u683C\u81EA\u68C0 [${issue.code}] ${issue.message}`);
  }
  const annotations = readAnnotations(sourceDir);
  let meta = {};
  const resultJson = join5(sourceDir, "result.json");
  if (existsSync5(resultJson)) {
    try {
      meta = JSON.parse(readFileSync4(resultJson, "utf8"));
    } catch {
      meta = {};
    }
  }
  const audioTags = readAudioTags(opts, sourceDir);
  if (Object.keys(audioTags).length > 0) meta = { ...audioTags, ...meta };
  const fallbackTitle = typeof meta.audio === "string" ? basename(meta.audio).replace(/\.[^.]+$/, "") : basename(sourceDir);
  if (annotations.chords.length > 0) {
    log(`   \u6807\u6CE8\uFF1Achord.lab ${annotations.chords.length} \u6BB5${annotations.key ? ` \xB7 key.lab ${annotations.key.value}` : ""}`);
  }
  const ctx = { opts, score, annotations, meta, sourceDir, fallbackTitle, log, grid };
  if (opts.transpose) {
    const target = parseKey(opts.transpose.trim(), score.warnings);
    const delta = keyDelta(score.key, target);
    if (delta === 0) {
      process.stderr.write(`\u274C \u539F\u8C03\u5DF2\u662F ${keyLabelCn(score.key)}\uFF08${keyName(score.key)}\uFF09\uFF0C\u65E0\u9700\u8F6C\u8C03
`);
      return 2;
    }
    const acc = target.tonicAcc === 1 ? "#" : target.tonicAcc === -1 ? "b" : "";
    const headerKey = parseKey(`${target.tonic}${acc}${score.key.minor ? "m" : ""}`, score.warnings);
    const result = transposeScore(score, delta, headerKey);
    ctx.score = result.score;
    ctx.annotations = {
      ...annotations,
      chords: annotations.chords.map((c) => ({
        ...c,
        symbol: transposeChordSymbol(c.symbol, delta, result.to)
      }))
    };
    ctx.keySuffix = `\xB7${keyLabelCn(result.to)}`;
    ctx.transposed = { from: result.from, to: result.to, semitones: result.delta };
    log(`\u{1F3B9} \u8F6C\u8C03\uFF1A${keyLabelCn(result.from)}\uFF08${keyName(result.from)}\uFF09\u2192 ${keyLabelCn(result.to)}\uFF08${keyName(result.to)}\uFF09\uFF0C${delta > 0 ? "+" : ""}${delta} \u534A\u97F3`);
  }
  const keySuffix = ctx.keySuffix ?? "";
  const modes = opts.notation === "both" ? ["fixed", "movable"] : [opts.notation];
  const baseOut = opts.outDir ? resolve(opts.outDir) : null;
  const multiple = modes.length > 1;
  const base = baseOut ?? defaultOutBase(sourceDir, fallbackTitle);
  let worst = 0;
  for (const mode of modes) {
    const outDir = join5(base, NOTATION_DIR[mode] + keySuffix);
    worst = Math.max(worst, convertOne(ctx, mode, outDir, multiple));
  }
  if (multiple) {
    log("");
    log(`\u{1F4C1} \u4E24\u79CD\u8BB0\u8C31\u90FD\u653E\u5728\uFF1A${base}`);
    for (const mode of modes) log(`   ${NOTATION_DIR[mode]}${keySuffix}/`);
  }
  if (opts.formats.includes("staff")) {
    log("");
    log(`\u{1F590}  \u4E94\u7EBF\u8C31 \u2192 ${join5(base, "\u4E94\u7EBF\u8C31" + keySuffix)}`);
    renderStaff({
      opts,
      score,
      annotations,
      meta,
      sourceDir,
      fallbackTitle,
      log,
      grid,
      octaveApplied: ctx.octaveApplied,
      lyricPlan: ctx.lyricPlan
    }, base, log);
  }
  return worst;
}
process.exit(main());
/*! Bundled license information:

jpfun/dist/functions/symbol/symbols/coda.js:
  (*!
   * Bravura coda (U+E048), Y axis flipped; https://github.com/steinbergmedia/bravura
   * Copyright (c) 2026, Steinberg Media Technologies GmbH. Reserved Font Name "Bravura".
   * SPDX-License-Identifier: OFL-1.1
   * Full license: Bravura-LICENSE.txt in the package root and dist.
   *)

jpfun/dist/functions/symbol/symbols/turn.js:
  (*!
   * Bravura 1.482 ornamentTurn (U+E567), Y axis flipped; https://github.com/steinbergmedia/bravura
   * Copyright (c) 2026, Steinberg Media Technologies GmbH. Reserved Font Name "Bravura".
   * SPDX-License-Identifier: OFL-1.1
   * Full license: Bravura-LICENSE.txt in the package root and dist.
   *)
*/

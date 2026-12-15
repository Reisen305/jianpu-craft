"use strict";

// These display adaptations leave the saved ABC unchanged.
function expandRests(abc) {
  let header = true, voice = null, meter = [4, 4], unit = [1, 8];
  const meters = new Map();
  return abc.split(/\r?\n/).map(line => {
    const field = line.match(/^([A-Za-z]):\s*(.*)$/);
    if (field) {
      const [, key, value] = field;
      if (key === "V") {
        voice = value.split(/\s/)[0];
        if (!meters.has(voice)) meters.set(voice, meter);
      }
      if (key === "M") {
        const match = value.match(/^(\d+)\/(\d+)$/);
        if (match) {
          const next = match.slice(1).map(Number);
          if (header || !voice) meter = next;
          else meters.set(voice, next);
        }
      }
      if (key === "L") unit = value.split("/").map(Number);
      if (key === "K") header = false;
      return line;
    }
    if (header || line.startsWith("%")) return line;
    return line.replace(/"[^"\n]*"|\[[^\]\n]*\]|Z(\d*)\|/g, (token, count) => {
      if (count === undefined) return token;
      const [n, d] = meters.get(voice) || meter;
      return (`z${n * unit[1] / (d * unit[0])}|`).repeat(Number(count || 1));
    });
  }).join("\n");
}

function fixSystemKeys(tune) {
  for (const line of tune.lines) for (const staff of line.staff || []) {
    for (const voice of staff.voices) {
      for (let i = 0; i < voice.length && voice[i].el_type !== "note";) {
        const event = voice[i];
        if (event.el_type === "key" || event.el_type === "keySignature") {
          staff.key = {...event, accidentals: event.accidentals.map(a => ({...a}))};
          delete staff.key.impliedNaturals;
          voice.splice(i, 1);
        } else i++;
      }
    }
  }
}

/** 谱表顶线（abcjs 自带 class=abcjs-top-line 的那根线）的 y（用户坐标）。
 *  段落标注/和弦/高音加线都画在谱表上方，按墨迹顶对齐会让这些行整体下移，
 *  与上一行谱表的间距忽大忽小（实测 50~102px）；按顶线对齐后同页谱表间距完全一致。 */
function staffTopLine(svg) {
  const el = svg.querySelector(".abcjs-top-line");
  if (!el) return null;
  try {
    const box = el.getBBox();
    return box.height > 0 ? box.y : box.y;
  } catch { return null; }
}

/** 两行五线谱之间固定留这么多（px）：按墨迹装箱后行距只由它决定，密度才可预期 */
const SYSTEM_GAP = 4;

/** 一行五线谱在用户坐标里的框（viewBox 优先；没有 viewBox 时退回 CSS 盒子） */
function userBox(svg) {
  const vb = svg.viewBox && svg.viewBox.baseVal;
  if (vb && vb.width > 0 && vb.height > 0) return {x: vb.x, y: vb.y, width: vb.width, height: vb.height};
  const r = svg.getBoundingClientRect();
  return {x: 0, y: 0, width: r.width, height: r.height};
}

/** 一行里真正画了东西的范围。getBBox 抛错（元素不可见等）时退回整行框，宁可多留白也不能压行 */
function inkBox(svg) {
  // 段落标注（"主歌/副歌"，class=abcjs-annotation）画在谱表上方；算进墨迹高度的话，
  // 有标注的行会被整体推下，与上一行谱表的间距忽大忽小（实测第 4/5 行差近一倍）。
  // 量墨迹时临时隐藏，排版完再恢复显示（标注允许向上伸进行距）。
  const annotations = svg.querySelectorAll(".abcjs-annotation");
  annotations.forEach((el) => { el.style.display = "none"; });
  try {
    const b = svg.getBBox();
    if (b && b.height > 0) return {x: b.x, y: b.y, width: b.width, height: b.height};
  } catch {}
  finally { annotations.forEach((el) => { el.style.display = ""; }); }
  return null;
}

/** 顶声部五线谱（.abcjs-staff，画 5 条线的那个组）的位置。
 *  返回 getBBox 的原始坐标：往 clone 里加 <text> 时用的是同一套 viewBox 坐标，直接可用，
 *  不要减 viewBox.y（减了会跑到行外——实测数字全叠到页面左上角）。 */
function staffTopBox(svg) {
  const el = svg.querySelector(".abcjs-staff");
  if (!el) return null;
  try {
    const b = el.getBBox();
    return {x: b.x, y: b.y};
  } catch {}
  return null;
}

window.renderScore = async abc => {
  document.body.innerHTML = '<div id="source"></div><main id="pages"></main>';
  const fontStyle = document.createElement("style");
  fontStyle.textContent = '#source text, #source span, #pages text {font-family:SheetSageSans !important}';
  document.head.append(fontStyle);
  const source = document.getElementById("source");
  source.style.cssText = "position:absolute;left:-2000px;width:714px";
  // 版面档位：网页预览（index.html 的 renderAbcTo）、大图装箱（packStaffPages）与这里的位图导出
  // 必须同数，否则同一个 score.jp 在三处会排成不同的行。改这里就要一起改那两处。
  //   无词：每行小节数按音符密度自动分档（measuresPerLine：密集 3 / 中等 4 / 稀疏 5），
  //   minSpacing 1.0 / maxSpacing 1.4 再让密集行自动提前换行；
  //   有词：abcjs 要给每个音节留字宽，挤到 1.0 会让「miremire」糊成一片，退回每行 4 小节 +
  //   maxSpacing 2.6。两档都用 scale 0.9。
  const hasLyric = /^\s*w: \S/m.test(abc);
  // 多声部总谱（%%score [V1 V2 …]）每行 4 条谱表，minSpacing 太大会一页只排 2 小节；
  // 单声部用 1.2 才能把密集曲压回 5 小节/行（Brand New Voice 原谱就是 5 小节一行）。
  const multiStaff = /^%%score\s*[\[(]/m.test(abc);
  const expanded = expandRests(abc);
  const tunes = ABCJS.renderAbc(source, expanded, {
    staffwidth: 714, paddingtop: 2, paddingbottom: 2, paddingleft: 20, paddingright: 20,
    // scale (not abcjs's compact default) is the only knob that thickens ties: they are filled
    // tapered paths with stroke="none", so lineThickness has no effect on them.
    scale: 0.9, oneSvgPerLine: true, print: true, add_classes: true,
    // 配词态 abcjs 会给每个音节预留字宽，同样的 minSpacing 会把每行小节数摊薄，所以再降一档
    wrap: hasLyric ? {minSpacing: 1.6, maxSpacing: 2.6, preferredMeasuresPerLine: 4} : {minSpacing: multiStaff ? 1.0 : 1.3, maxSpacing: 1.4, preferredMeasuresPerLine: 5},
    afterParsing: fixSystemKeys,
  });
  if (!tunes.length || !tunes.some(t => t.lines.some(l => l.staff?.length)))
    throw new Error("ABC contains no music to render.");
  const warnings = tunes.flatMap(t => t.warnings || []);
  if (warnings.length) throw new Error("Invalid ABC: " + warnings.join("; "));
  // 行首小节号（第二行起，与简谱 @page(barNumbering="1") 同一惯例）：按行序数 bar 元素
  // 算出每行第一个小节号。一行 k 个 bar 元素 = k 个小节（每个 bar 元素收束一个小节）。
  // abcjs 自带的 %%measurenb 只有「全不标 / 每小节都标（行尾除外）」两档，没有行首档，
  // 所以在装箱时自己往每行的 svg 里画一个斜体数字。
  const lineStarts = [];
  for (const t of tunes) {
    let bar = 1;
    for (const line of t.lines) {
      if (!line.staff) continue;
      lineStarts.push(bar);
      for (const el of (line.staff[0]?.voices?.[0] ?? [])) if (el.el_type === "bar") bar += 1;
    }
  }
  await document.fonts.ready;
  const ns = "http://www.w3.org/2000/svg";
  const pages = [];
  // 页脚信息：曲名（页眉已按反馈撤回，只留页脚「曲名 · 页码」）
  const title = (/^T:\s*(.+)$/m.exec(abc) || [])[1]?.trim() || "";
  let page, content, used = 0, systems = 0, staffSeen = 0;
  function addPage() {
    page = document.createElementNS(ns, "svg");
    for (const [k, v] of Object.entries({xmlns:ns, width:794, height:1123, viewBox:"0 0 794 1123"}))
      page.setAttribute(k,v);
    page.setAttribute("class", "score-page");
    const fontStyle = document.createElementNS(ns, "style");
    fontStyle.textContent = '@font-face{font-family:SheetSageSans;src:url(data:font/ttf;base64,' + window.renderFontData + ')}text{font-family:SheetSageSans !important}';
    page.append(fontStyle);
    const license = document.createElementNS(ns, "metadata");
    license.textContent = window.renderFontLicense;
    page.append(license);
    const background = document.createElementNS(ns, "rect");
    for (const [k,v] of Object.entries({width:794,height:1123,fill:"white"})) background.setAttribute(k,v);
    page.append(background);
    content = document.createElementNS(ns, "g");
    content.setAttribute("transform", "translate(40 40)");
    page.append(content);
    document.getElementById("pages").append(page);
    pages.push(page);
    used = 0;
  }
  const rows = [];
  for (const svg of source.querySelectorAll("svg")) {
    // 用 viewBox 的用户坐标量行，不用 getBoundingClientRect：Chromium 会把盒子吸附到亚像素，
    // 一攒十几行就累积出半行高，换页位置和网页大图（score-browser 的 packStaffPages）差开一行。
    // 注意 SVGAnimatedRect 的数值在 `baseVal` 上，直接读 `svg.viewBox.width` 永远是 undefined。
    const box = userBox(svg);
    if (!(box.width > 0 && box.height > 0)) continue;
    // abcjs 给每行 svg 的 viewBox 里预留了和弦/标注/词行的空档，按 viewBox 高装箱会白吃一截
    // （实测一行 92 单位里只有 65 是墨迹）。改成按实际墨迹包围盒装箱，行距由 SYSTEM_GAP 统一给。
    const ink = inkBox(svg) ?? {x: box.x, y: box.y, width: box.width, height: box.height};
    // 缩放按「墨迹右边界」修正，但最多允许伸出 6%：高音加线/连音线常超出 viewBox
    // （Brand 816 vs 714、Air 1025 vs 854），完全不缩会压出纸边，按全宽缩又会让 4 声部
    // 音符小一圈（Air 掉到 0.61）；6% 以内只轻微收一点。
    const inkRight = (ink.x || 0) + (ink.width || 0);
    const allowed = Math.min(Math.max(inkRight, box.width), box.width * 1.06);
    const scale = Math.min(1, 714 / allowed);
    const inkTop = ink.y - box.y;
    const height = ink.height * scale + SYSTEM_GAP;
    if (height > 1043) throw new Error("A staff system is taller than one page.");
    // 对齐基准用「谱表顶线」而不是墨迹顶部：墨迹顶部会被和弦/声部名抬高，
    // 按它排出来的谱表线间距仍然不匀；谱表顶线对齐后同页 5 条线间距完全一致。
    const staffBox = staffTopBox(svg);
    const topLine = staffTopLine(svg);
    rows.push({svg, box, scale, inkTop, height, staffTop: topLine === null ? inkTop : topLine - box.y});
  }
  // 分页：先按实际高度顺序装箱（每页尽量排满），末页只剩一行时从前页借一行避免孤行；
  // 再把每页剩下的空白均摊进行距——旧版按「最高行高校准容量后均分」，一行特别高就会把所有
  // 页的行数压低，每页下半截空一大块（Brand New Voice 42 行、9 行/页只用了 700/1043）。
  const maxH = 1043;
  const groups = [];
  let current = [], usedH = 0;
  for (const row of rows) {
    if (current.length > 0 && usedH + row.height > maxH) { groups.push(current); current = []; usedH = 0; }
    current.push(row); usedH += row.height;
  }
  if (current.length) groups.push(current);
  if (groups.length > 1) {
    const last = groups[groups.length - 1], prev = groups[groups.length - 2];
    if (last.length === 1 && prev.length >= 3) last.unshift(prev.pop());
  }
  for (let gi = 0; gi < groups.length; gi += 1) {
    const group = groups[gi];
    addPage();
    // 完整页 justify：余量均分进行距；末页保留自然行距（跟 jpFun 的 paginateLayoutLines 一致：
    // 末页不硬撑，否则只有两三行的末页会被拉成一行一截、反而更散）。
    const natural = group.reduce((sum, r) => sum + r.height, 0) / group.length;
    // 行距 = 版心高/行数，但限制在 [自然行距, 自然行距×1.3]：
    // 完整页能铺满；末页只剩两三行时不会被拉到 300+ 一行（jpFun 的末页不 justify 是同一目的，
    // 但简谱行高小、末页行少不明显，五线谱一行 250+ 会被拉得很散）。
    const step = group.length > 1
      ? Math.min(Math.max(maxH / group.length, natural), natural * 1.3)
      : maxH;
    let y = 0;
    for (const row of group) {
      const {svg, box, scale, staffTop} = row;
      const groupEl = document.createElementNS(ns, "g");
      groupEl.setAttribute("transform", `translate(0 ${y - staffTop * scale}) scale(${scale})`);
      const clone = svg.cloneNode(true);
      clone.setAttribute("width",box.width);
      clone.setAttribute("height",box.height);
      clone.style.overflow = "visible";
      // 行首小节号：画在这行 svg 自己的坐标系里（与五线谱线同一套坐标，装箱平移跟着走）。
      // 位置＝顶声部五线谱顶线的左上方；第一行与单行谱不标（jpFun barNumbering 的同一惯例：
      // 模板里第一个 1 替换为小节号，这里等价于模板 "1"）。
      const staffBox = staffTopBox(svg);
      const staffIdx = staffBox ? staffSeen : -1;
      if (staffBox) staffSeen += 1;
      if (staffBox && lineStarts[staffIdx] > 1) {
        const num = document.createElementNS(ns, "text");
        num.textContent = String(lineStarts[staffIdx]);
        num.setAttribute("x", Math.max(2, staffBox.x - 18));
        num.setAttribute("y", staffBox.y - 4);
        num.setAttribute("font-size", "13");
        num.setAttribute("font-style", "italic");
        num.setAttribute("class", "abcjs-measure-num");
        clone.append(num);
      }
      groupEl.append(clone);
      content.append(groupEl);
      y += step;
      systems += 1;
    }
  }
  // 页码默认不画（曲名/页码这类版式信息由调用方决定；需要时把 window.STAFF_PAGE_NUMBERS 设 true，
  // 只在页脚标 `n / 总页数`，与简谱 @page(numbering="1/1") 是同一个开关性质）
  if (window.STAFF_PAGE_NUMBERS === true) {
    pages.forEach((pageSvg, index) => {
      const foot = document.createElementNS(ns, "text");
      foot.textContent = `${index + 1} / ${pages.length}`;
      foot.setAttribute("x", 397);
      foot.setAttribute("y", 1100);
      foot.setAttribute("text-anchor", "middle");
      foot.setAttribute("font-size", "12");
      foot.setAttribute("fill", "#555");
      foot.setAttribute("class", "staff-page-number");
      pageSvg.append(foot);
    });
  }
  source.remove();
  if (!pages.length) throw new Error("No score pages were produced.");
  return {pages:pages.map(p => new XMLSerializer().serializeToString(p)), systems, warnings};
};

window.renderAudio = async ({tracks, duration}) => {
  const context = new AudioContext({sampleRate:44100});
  await context.resume();
  const sequence = new ABCJS.synth.SynthSequence();
  for (const track of tracks) {
    const id = sequence.addTrack();
    sequence.setInstrument(id, 0);
    for (const note of track.notes) sequence.tracks[id].push({
      cmd:"note", instrument:0, pitch:note.pitch, volume:note.velocity,
      start:note.start, duration:note.end-note.start, gap:0,
    });
  }
  sequence.totalDuration = duration;
  const synth = new ABCJS.synth.CreateSynth();
  const loaded = await synth.init({audioContext:context, sequence, millisecondsPerMeasure:1000,
    options:{soundFontUrl:"https://render.invalid/soundfonts/", fadeLength:35,
      programOffsets:{acoustic_grand_piano:0}, soundFontVolumeMultiplier:1}});
  if (loaded.error?.length) throw new Error("Could not load piano samples: " + loaded.error.join(", "));
  await synth.prime();
  const buffer = synth.getAudioBuffer();
  if (!buffer) throw new Error("The renderer returned no audio.");
  // Simultaneous voices retain their balance; a peak guard avoids PCM clipping.
  let peak = 0;
  for (let c=0; c<buffer.numberOfChannels; c++) {
    const channel = buffer.getChannelData(c);
    for (let i=0; i<channel.length; i++) peak = Math.max(peak, Math.abs(channel[i]));
  }
  const gain = Math.min(0.7, peak > 0 ? 0.98 / peak : 0.7);
  window.renderedAudio = {buffer, gain};
  await context.close();
  return {frames:buffer.length, sample_rate:buffer.sampleRate, channels:buffer.numberOfChannels, gain};
};

window.audioBlock = ({start, count}) => {
  const {buffer, gain} = window.renderedAudio;
  const frames = Math.min(count, buffer.length-start);
  const bytes = new Uint8Array(frames*buffer.numberOfChannels*2);
  const view = new DataView(bytes.buffer);
  for (let c=0; c<buffer.numberOfChannels; c++) {
    const channel = buffer.getChannelData(c);
    for (let i=0; i<frames; i++) {
      const sample = Math.max(-1,Math.min(1,channel[start+i]*gain));
      view.setInt16((i*buffer.numberOfChannels+c)*2, Math.round(sample*32767), true);
    }
  }
  let binary="";
  for (let offset=0; offset<bytes.length; offset+=8192)
    binary += String.fromCharCode(...bytes.subarray(offset,offset+8192));
  return btoa(binary);
};

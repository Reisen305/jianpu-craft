<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { fly } from 'svelte/transition';
  import {
    applyScoreOctave,
    fetchCompile,
    fetchStaff,
    fetchText,
    freezeLyrics,
    generateChords,
    generateKana,
    mediaUrl,
    portableScript,
    removeKana,
    renderScoreGroup,
    saveScoreScript,
    shiftScoreOctaveRange,
    type CompileChordsReport,
    type CompileDiagnostic,
    type CompileLyricsReport,
    type CompileMap,
    type CompileMapItem,
    type CompileMapLyric,
    type CompileNote,
    type LyricModeEntry,
    type LyricRow,
    type SongDetail,
    type StaffPayload,
  } from './api';
  import { invalidateCompileBundle } from './compileStore';
  import { loadScriptDraft, rememberScriptDraft } from './scriptDrafts';
  import {
    activeFollowIndex,
    buildJianpuFollowColumns,
    parseViewBox,
    type FollowBox,
  } from './follow';
  import { errorMessage } from './format';
import { highlightScript } from './scriptHighlight';
  import { playback, pickSeekTime, requestPlaybackSeek } from './playback.svelte';
  import LyricLinesPanel from './LyricLinesPanel.svelte';
  import StaffPreview from './StaffPreview.svelte';
  import StaffSvgPreview from './StaffSvgPreview.svelte';
  import BigViewer, { type BigViewItem } from './BigViewer.svelte';

  type LayoutValues = {
    gap: number;
    minGap: number;
    margin: number;
    top: number;
    bottom: number;
    fontsize: number;
    numbering: '' | '1' | '1/1';
    bar: '' | '1';
    fill: number;
  };

  const LAYOUT_DEFAULTS: LayoutValues = {
    gap: 1,
    minGap: 0.4,
    margin: 32,
    top: 45,
    bottom: 48,
    fontsize: 1,
    numbering: '',
    bar: '1',
    fill: 0.5,
  };

  const PAGE_LINE_RE = /^[ \t]*@page\([^\n)]*\)[ \t]*(?:\r?\n)?/m;
  const SET_LINE_RE = /^[ \t]*@set\([^\n)]*\)[ \t]*(?:\r?\n)?/m;
  const normalizeLineEndings = (text: string) => text.replace(/\r\n?/g, '\n');

  let {
    song,
    group,
    withLyrics,
    octave = 0,
    initialSheet = 'jianpu',
    onSaved,
    onDirtyChange,
    onRequestLyrics,
    onOctaveChange,
    openBigSignal = 0,
  }: {
    song: SongDetail;
    group: string;
    withLyrics: boolean;
    octave?: number;
    initialSheet?: 'jianpu' | 'staff';
    onSaved?: () => void | Promise<void>;
    onDirtyChange?: (dirty: boolean) => void;
    onRequestLyrics?: (on: boolean) => void;
    onOctaveChange?: (octave: number) => void;
    openBigSignal?: number;
  } = $props();

  let loading = $state(true);
  let loadError = $state('');
  let fileSource = $state('');
  let draft = $state('');
  let compileLoading = $state(false);
  let compileError = $state('');
  let pageSvgs = $state<string[]>([]);
  let previewMap = $state<CompileMap | null>(null);
  let previewNotes = $state<CompileNote[]>([]);
  let compiledSource = $state('');
  let locatedSp = $state<[number, number] | null>(null);
  let locatedLyricBox = $state<{
    pg: number;
    x: number;
    y: number;
    w: number;
    h: number;
    rowKey: string;
    slotIndex: number;
    nonce: number;
  } | null>(null);
  let panelRows = $state<LyricRow[]>([]);
  let panelModes = $state<Record<string, LyricModeEntry>>({});
  let panelLocateTarget = $state<{ rowKey: string; slotIndex: number; nonce: number } | null>(null);
  let locatedLyricNonce = 0;
  let panelLocateNonce = 0;
  let previewScrollEl = $state<HTMLDivElement | null>(null);
  let previewPageEls = $state<HTMLDivElement[]>([]);
  let previewSheet = $state<'jianpu' | 'staff'>(untrack(() => initialSheet));
  let previewPaginate = $state(false);
  let previewBigOpen = $state(false);
  let previewBigKind = $state<'jianpu' | 'staff'>('jianpu');
  let lastBigSignal = untrack(() => openBigSignal);
  let staffAbc = $state('');
  let staffMeta = $state<StaffPayload | null>(null);
  const hasStaffContent = $derived(Boolean(staffAbc || (staffMeta?.svgPages?.length ?? 0) > 0));
  let staffWarnings = $state<string[]>([]);
  let staffError = $state('');
  let staffLoading = $state(false);
  let diagnostics = $state<CompileDiagnostic[]>([]);
  let lyricsReport = $state<CompileLyricsReport | null>(null);
  let chordsReport = $state<CompileChordsReport | null>(null);
  let meta = $state<{ pages: number; notes?: number; duration?: number } | null>(null);
  let busy = $state<'' | 'save' | 'render' | 'freeze' | 'unfreeze' | 'octave' | 'kana' | 'kanaOff' | 'chords'>('');
  let actionMessage = $state('');
  let actionError = $state('');
  let lyricOpen = $state(false);
  let layoutOpen = $state(false);
  let layoutVals = $state<LayoutValues>({ ...LAYOUT_DEFAULTS });
  let layoutTouched = $state(false);
  let layoutOrigPage: string | null = null;
  let layoutOrigSet: string | null = null;
  let toolsOpen = $state(false);
  let splitRatio = $state(0.46);
  let splitDrag = $state(false);
  let diagOpen = $state(false);
  let gridEl = $state<HTMLDivElement | null>(null);
  let solfa = $state(false);
  let chord = $state<'off' | 'disk' | 'lab'>('off');
  let chordPrompt = $state<'' | 'switchLab' | 'generate'>('');
  let pendingAction = $state<'' | 'freeze' | 'unfreeze' | 'octave' | 'kana' | 'kanaOff'>('');
  let portableBusy = $state(false);
  let selectionOctaveBusy = $state(false);
  let contextMenu = $state<{ x: number; y: number; inTextarea: boolean } | null>(null);
  let contextSel = $state({ start: 0, end: 0 });
  let menuEl: HTMLDivElement | undefined = $state();
  let textareaEl: HTMLTextAreaElement | undefined = $state();
  let highlightEl: HTMLPreElement | undefined = $state();

  let loadSeq = 0;
  let compileSeq = 0;
  let compileTimer: ReturnType<typeof setTimeout> | null = null;
  let staffSeq = 0;
  let staffTimer: ReturnType<typeof setTimeout> | null = null;
  let staffKey = '';
  let locateTimer: ReturnType<typeof setTimeout> | null = null;
  let firstCompile = true;
  let checkChordNext = false;
  let destroyed = false;

  const SHORTCUT_HINT = 'Ctrl+S 保存并重排 · Ctrl+Enter 立即重编译预览 · 右键复制为可粘贴脚本';
  const dirty = $derived(draft !== fileSource);
  const highlightedDraft = $derived(highlightScript(draft));
  const shortcutText = $derived(actionMessage || SHORTCUT_HINT);

  const previewPageViews = $derived(pageSvgs.map((svg) => parseViewBox(svg)));
  const previewFollowCols = $derived(buildJianpuFollowColumns(previewMap, previewNotes));
  const canOpenPreviewBig = $derived(
    previewSheet === 'staff' ? hasStaffContent : pageSvgs.length > 0,
  );
  const previewBigItems = $derived.by((): BigViewItem[] => {
    if (!previewBigOpen) return [];
    if (previewBigKind === 'staff') {
      if (!hasStaffContent) return [];
      return [
        {
          kind: 'staff' as const,
          abc: staffAbc || undefined,
          svgPages: staffMeta?.svgPages,
          pageSizes: staffMeta?.pageSizes,
          boxes: staffMeta?.boxes,
          song: song.name,
          group,
          staffMap: staffMeta?.map,
          notes: previewNotes,
        },
      ];
    }
    if (pageSvgs.length === 0) return [];
    return [
      {
        kind: 'jianpu' as const,
        pages: pageSvgs,
        followCols: previewFollowCols,
        song: song.name,
        group,
      },
    ];
  });

  function openPreviewBigView(): void {
    if (previewSheet === 'staff') {
      if (!hasStaffContent) return;
      previewBigKind = 'staff';
    } else {
      if (pageSvgs.length === 0) return;
      previewBigKind = 'jianpu';
    }
    previewBigOpen = true;
  }

  $effect(() => {
    const signal = openBigSignal;
    if (signal === lastBigSignal) return;
    lastBigSignal = signal;
    untrack(() => openPreviewBigView());
  });
  const previewFollowIdx = $derived.by(() => {
    if (compileLoading || compileError || !playback.playing) return -1;
    if (playback.song !== song.name || playback.group !== group) return -1;
    if (previewFollowCols.length === 0) return -1;
    return activeFollowIndex(previewFollowCols, playback.current);
  });
  const previewActiveBoxes = $derived.by(() => {
    const out = new Map<number, FollowBox[]>();
    if (previewFollowIdx < 0) return out;
    const col = previewFollowCols[previewFollowIdx];
    if (!col) return out;
    for (const box of col.boxes) {
      const list = out.get(box.pg);
      if (list) list.push(box);
      else out.set(box.pg, [box]);
    }
    return out;
  });
  const previewLocateBox = $derived.by(() => {
    const sp = locatedSp;
    const items = previewMap?.items;
    if (!sp || !items || !items.length) return null;
    let best: CompileMapItem | null = null;
    let bestLen = Infinity;
    for (const item of items) {
      if (!item || !Number.isFinite(item.s) || !Number.isFinite(item.e)) continue;
      if (item.s === sp[0] && item.e === sp[1]) return item;
      if (item.s <= sp[0] && sp[1] <= item.e) {
        const len = item.e - item.s;
        if (len < bestLen) {
          bestLen = len;
          best = item;
        }
      }
    }
    return best;
  });

  type LyricSlotLink = { box: CompileMapLyric; rowKey: string; slotIndex: number };

  // 谱面唱词小字 → 词行面板槽位。两边都按阅读顺序排列，面板槽可能少掉
  // 自动补的延音 `-`/空槽、也可能多出补唱名格；按文本顺序对齐，允许跳格找回。
  const lyricSlotLinks = $derived.by<LyricSlotLink[]>(() => {
    const boxes = previewMap?.lyrics;
    if (!boxes?.length || panelRows.length === 0) return [];
    const expected: { text: string; rowKey: string; slotIndex: number }[] = [];
    for (const row of panelRows) {
      const entry = panelModes[row.key];
      const mode = entry?.mode ?? 'auto';
      if (mode === 'skip') continue;
      const slots =
        mode === 'fixed' && Array.isArray(entry?.slots) ? entry.slots : (row.slots ?? []);
      slots.forEach((slot, idx) => {
        if (slot !== '') expected.push({ text: slot, rowKey: row.key, slotIndex: idx });
      });
    }
    const links: LyricSlotLink[] = [];
    let cursor = 0;
    let lastLink: LyricSlotLink | null = null;
    for (const box of boxes) {
      const text = box?.t ?? '';
      if (!text) continue;
      if (text === '-') {
        if (lastLink) links.push({ ...lastLink, box });
        continue;
      }
      let found = -1;
      const lookEnd = Math.min(expected.length, cursor + 12);
      for (let k = cursor; k < lookEnd; k += 1) {
        if (expected[k].text === text) {
          found = k;
          break;
        }
      }
      if (found < 0) continue;
      const ex = expected[found];
      const link: LyricSlotLink = { box, rowKey: ex.rowKey, slotIndex: ex.slotIndex };
      links.push(link);
      lastLink = link;
      cursor = found + 1;
    }
    return links;
  });

  function syncEditorScroll(): void {
    if (!textareaEl || !highlightEl) return;
    highlightEl.scrollTop = textareaEl.scrollTop;
    highlightEl.scrollLeft = textareaEl.scrollLeft;
  }

  $effect(() => {
    draft;
    void tick().then(syncEditorScroll);
  });

  // 结果 / 复制成功等消息在底部提示栏显示几秒，再滑回常驻快捷键提示；
  // “正在…”类进行中消息保持可见，直到被结果替换或操作结束。
  $effect(() => {
    const message = actionMessage.trim();
    if (!message || /^正在/.test(message) || message.endsWith('…') || message.includes('请稍候') || message.includes('别关页面')) {
      return;
    }
    const timer = setTimeout(() => {
      if (actionMessage.trim() === message) actionMessage = '';
    }, 5000);
    return () => clearTimeout(timer);
  });
  const lineCount = $derived(draft ? draft.split(/\r?\n/).length : 0);
  const charCount = $derived(draft.length);
  const hasFrozenLyrics = $derived(/^\s*L[(\s:]/m.test(draft));
  const hasLrc = $derived(Boolean(song.lyrics?.lrc));
  const canSolfa = $derived(group.startsWith('固定调简谱'));
  const isJapanese = $derived(Boolean(song.lyrics?.japanese));
  const hasKana = $derived(Boolean(song.lyrics?.kana));
  const menuHasSelection = $derived(contextMenu?.inTextarea === true && contextSel.end > contextSel.start);
  const portableDisabled = $derived(portableBusy || loading || Boolean(loadError));

  const hasBakedChords = $derived.by(() => {
    const re = /@chord\(\s*["']?\s*([^"'),}]*)/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(draft)) !== null) {
      const token = (match[1] || '').trim();
      if (token && token.toUpperCase() !== 'N') return true;
    }
    return false;
  });

  const chordGenerateReason = $derived(
    song.chords?.lab
      ? 'chord.lab 在，但一个和弦都挂不上（文件可能为空或损坏）。'
      : hasBakedChords
        ? '这首歌没有 chord.lab（和弦只写在盘上的谱面里）。'
        : '这首歌还没有和弦（脚本里没有 @chord，盘上也没有 chord.lab）。',
  );

  const chordSummary = $derived.by(() => {
    // 预览区标题已经显示当前和弦模式，这里只给额外读数，避免重复「和弦：不显示 / 盘上原样」
    if (chord === 'off') return '';
    if (chord === 'disk') {
      return hasBakedChords ? '只显示脚本里已有的 @chord' : '';
    }
    const report = chordsReport;
    if (!report) return '';
    if (report.ok === false) return `和弦未生效：${report.reason || '服务端没有返回和弦结果'}`;
    const bars = report.bars ?? 0;
    const attached = report.attached ?? 0;
    const missing = Math.max(0, bars - (report.planned ?? 0));
    const parts = [`${bars} 小节挂上 ${attached} 个`];
    if (missing > 0) parts.push(`${missing} 节没有和弦`);
    if ((report.existing ?? 0) > 0) parts.push(`剥掉旧的 ${report.existing} 个`);
    if ((report.dropped ?? 0) > 0) parts.push(`${report.dropped} 个找不到落点`);
    return parts.join(' · ');
  });

  type PreviewWarningItem = { text: string; sp: [number, number] | null };

  const previewWarningItems = $derived.by(() => {
    const out: PreviewWarningItem[] = [];
    for (const item of diagnostics) {
      const message = typeof item?.message === 'string' ? item.message.trim() : '';
      if (!message) continue;
      const rawSp = item.sp;
      const sp: [number, number] | null =
        Array.isArray(rawSp) && rawSp.length === 2
        && Number.isFinite(rawSp[0]) && Number.isFinite(rawSp[1])
          ? [Number(rawSp[0]), Number(rawSp[1])]
          : null;
      out.push({
        text: item.severity === 'error' ? `错误：${message}` : message,
        sp,
      });
    }
    if ((withLyrics || solfa) && lyricsReport) {
      if (lyricsReport.ok === false) {
        const reason = lyricsReport.reason || '';
        if (!(reason.includes('已经有') && reason.includes('L:'))) {
          out.push({
            text: `配词未生效：${reason || '服务端没有返回配词结果'}`,
            sp: null,
          });
        }
      } else if (Array.isArray(lyricsReport.warnings)) {
        for (const warning of lyricsReport.warnings) {
          if (warning) {
            out.push({
              text: `${solfa && !withLyrics ? '补唱名' : '配词'}提示：${warning}`,
              sp: null,
            });
          }
        }
      }
    }
    if (chord !== 'off' && chordsReport) {
      if (chordsReport.ok === false) {
        out.push({
          text: `和弦未生效：${chordsReport.reason || '服务端没有返回和弦结果'}`,
          sp: null,
        });
      } else if (Array.isArray(chordsReport.warnings)) {
        for (const warning of chordsReport.warnings) {
          if (warning) out.push({ text: `和弦提示：${warning}`, sp: null });
        }
      }
    } else if (chord === 'lab' && !chordsReport) {
      out.push({ text: '服务器没执行和弦预览：请确认后端已更新并重启', sp: null });
    }
    return out;
  });

  const diagItemCount = $derived(
    (chordSummary && !compileLoading && !compileError ? 1 : 0)
    + (previewWarningItems.length > 0 && !compileLoading && !compileError
      ? previewWarningItems.length
      : 0),
  );
  const diagTitle = $derived(
    chordSummary && !compileLoading && !compileError ? '和弦与提示' : '提示',
  );

  function jumpToDiagnostic(sp: [number, number]): void {
    if (!textareaEl) return;
    locatedLyricBox = null;
    const max = draft.length;
    const start = Math.max(0, Math.min(Math.trunc(sp[0]), max));
    let end = Math.max(start, Math.min(Math.trunc(sp[1]), max));
    if (end === start && start < max) end = start + 1;
    textareaEl.focus();
    textareaEl.setSelectionRange(start, end);
    // focus/setSelectionRange 后按行高把目标行滚到编辑区中上部，避免只选中却看不到
    const lineIndex = draft.slice(0, start).split('\n').length - 1;
    const style = getComputedStyle(textareaEl);
    const lineHeight = Number.parseFloat(style.lineHeight) || 20;
    const padTop = Number.parseFloat(style.paddingTop) || 0;
    const targetTop = padTop + lineIndex * lineHeight - textareaEl.clientHeight * 0.35;
    textareaEl.scrollTop = Math.max(0, targetTop);
    const lineStart = draft.lastIndexOf('\n', start - 1) + 1;
    const col = start - lineStart;
    if (col > 0) {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      let charWidth = 0;
      if (ctx) {
        ctx.font = `${style.fontSize} ${style.fontFamily}`;
        charWidth = ctx.measureText('0').width;
      }
      if (charWidth > 0) {
        textareaEl.scrollLeft = Math.max(0, col * charWidth - textareaEl.clientWidth * 0.2);
      }
    } else {
      textareaEl.scrollLeft = 0;
    }
    syncEditorScroll();
    actionMessage = '';
  }

  function overlayStyle(box: { x: number; y: number; w: number; h: number }, pageIndex: number): string {
    const vb = previewPageViews[pageIndex];
    if (!vb) return '';
    const left = ((box.x - vb.x) / vb.w) * 100;
    const top = ((box.y - vb.y) / vb.h) * 100;
    const width = (box.w / vb.w) * 100;
    const height = (box.h / vb.h) * 100;
    return `left:${left.toFixed(3)}%;top:${top.toFixed(3)}%;width:${width.toFixed(3)}%;height:${height.toFixed(3)}%;`;
  }

  /** 脚本光标 / 选区 → 预览定位：找最小包含光标位置的映射项 */
  function locateFromSelectionNow(): void {
    if (!textareaEl) return;
    if (compileLoading || compileError || draft !== compiledSource) {
      locatedSp = null;
      locatedLyricBox = null;
      return;
    }
    const pos = textareaEl.selectionStart ?? 0;
    let best: [number, number] | null = null;
    let bestLen = Infinity;
    if (previewSheet === 'staff') {
      for (const startsHere of [true, false]) {
        for (const item of staffMeta?.map ?? []) {
          if (!item || !Array.isArray(item.sp) || item.sp.length < 2) continue;
          const [start, end] = item.sp;
          if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
          if (pos < start || pos > end) continue;
          if (startsHere && start !== pos) continue;
          const len = end - start;
          if (len < bestLen) {
            bestLen = len;
            best = [start, end];
          }
        }
        if (best) break;
      }
    } else {
      const items = previewMap?.items ?? [];
      for (const startsHere of [true, false]) {
        for (const item of items) {
          if (!item || !Number.isFinite(item.s) || !Number.isFinite(item.e)) continue;
          if (pos < item.s || pos > item.e) continue;
          if (startsHere && item.s !== pos) continue;
          const len = item.e - item.s;
          if (len < bestLen) {
            bestLen = len;
            best = [item.s, item.e];
          }
        }
        if (best) break;
      }
    }
    locatedLyricBox = null;
    if (best && locatedSp && best[0] === locatedSp[0] && best[1] === locatedSp[1]) return;
    locatedSp = best;
  }

  function scheduleLocateFromSelection(): void {
    if (locateTimer) clearTimeout(locateTimer);
    locateTimer = setTimeout(() => {
      locateTimer = null;
      locateFromSelectionNow();
    }, 120);
  }

  function onLyricPanelRowsState(rows: LyricRow[], modes: Record<string, LyricModeEntry>): void {
    panelRows = rows;
    panelModes = modes;
  }

  function linkForPanelSlot(rowKey: string, slotIndex: number): LyricSlotLink | null {
    let exact: LyricSlotLink | null = null;
    let nearest: LyricSlotLink | null = null;
    let nearestDist = Infinity;
    for (const link of lyricSlotLinks) {
      if (link.rowKey !== rowKey) continue;
      if (link.slotIndex === slotIndex) {
        exact = link;
        break;
      }
      const dist = Math.abs(link.slotIndex - slotIndex);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearest = link;
      }
    }
    return exact ?? nearest;
  }

  function showLocatedLyric(link: LyricSlotLink): void {
    locatedSp = null;
    locatedLyricBox = {
      pg: link.box.pg,
      x: link.box.x,
      y: link.box.y,
      w: link.box.w,
      h: link.box.h,
      rowKey: link.rowKey,
      slotIndex: link.slotIndex,
      nonce: ++locatedLyricNonce,
    };
    actionMessage = '';
  }

  /** 词行面板里光标落在某个槽上 → 高亮并滚动到谱面对应的唱词 */
  function onPanelSlotLocate(target: { rowKey: string; slotIndex: number }): void {
    if (!lyricOpen || previewSheet !== 'jianpu' || compileLoading || compileError) return;
    const link = linkForPanelSlot(target.rowKey, target.slotIndex);
    if (!link) {
      locatedLyricBox = null;
      return;
    }
    showLocatedLyric(link);
  }

  function lyricBoxAt(x: number, y: number, pageIndex: number): CompileMapLyric | null {
    const boxes = previewMap?.lyrics;
    if (!boxes?.length) return null;
    let best: CompileMapLyric | null = null;
    let bestArea = Infinity;
    for (const b of boxes) {
      if (!b || b.pg !== pageIndex) continue;
      if (x < b.x - 2 || x > b.x + b.w + 2 || y < b.y - 2 || y > b.y + b.h + 2) continue;
      const area = Math.max(1, b.w * b.h);
      if (area < bestArea) {
        bestArea = area;
        best = b;
      }
    }
    return best;
  }

  function lyricBoxNearNote(note: CompileMapItem, pageIndex: number): CompileMapLyric | null {
    const all = (previewMap?.lyrics ?? []).filter((b) => b && b.pg === pageIndex);
    if (all.length === 0) return null;
    const sameLine = all.filter((b) => note.line == null || b.line === note.line);
    const pool =
      sameLine.length > 0
        ? sameLine
        : all.filter(
            (b) =>
              Math.abs(b.y + b.h / 2 - (note.y + note.h / 2)) < 160,
          );
    if (pool.length === 0) return null;
    const cx = note.x + note.w / 2;
    const cy = note.y + note.h / 2;
    let best: CompileMapLyric | null = null;
    let bestScore = Infinity;
    for (const b of pool) {
      const bcx = b.x + b.w / 2;
      const overlap = Math.min(note.x + note.w, b.x + b.w) - Math.max(note.x, b.x);
      const dx = Math.abs(bcx - cx);
      const dy = Math.abs(b.y + b.h / 2 - cy);
      const score = (overlap > 0 ? 0 : dx) + dx * 0.08 + dy * 0.08;
      if (score < bestScore) {
        bestScore = score;
        best = b;
      }
    }
    return best;
  }

  /** 简谱预览点击：命中映射项 → 选中脚本对应区间 + 跳播；面板开着时同时定位槽 */
  function onPreviewPageClick(event: MouseEvent, pageIndex: number): void {
    if (previewSheet !== 'jianpu' || compileLoading || compileError) return;
    if (!previewMap || draft !== compiledSource) return;
    const pageEl = previewPageEls[pageIndex];
    const vb = previewPageViews[pageIndex];
    if (!pageEl || !vb) return;
    const rect = pageEl.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return;
    const x = vb.x + ((event.clientX - rect.left) / rect.width) * vb.w;
    const y = vb.y + ((event.clientY - rect.top) / rect.height) * vb.h;
    let best: CompileMapItem | null = null;
    let bestArea = Infinity;
    for (const item of previewMap.items ?? []) {
      if (!item || !Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
      if (item.pg !== pageIndex) continue;
      if (x < item.x || x > item.x + item.w || y < item.y || y > item.y + item.h) continue;
      const area = item.w * item.h;
      if (area < bestArea) {
        bestArea = area;
        best = item;
      }
    }
    const lyricHit = lyricOpen ? lyricBoxAt(x, y, pageIndex) : null;
    if (!best && !lyricHit) return;
    if (best) {
      if (best.ly != null && typeof best.t === 'string' && draft.slice(best.s, best.e) !== best.t) {
        best = null;
      }
    }
    if (best) {
      const sp: [number, number] = [best.s, best.e];
      jumpToDiagnostic(sp);
      locatedSp = sp;
      if (best.ta != null && Number.isFinite(best.ta)) {
        const t = pickSeekTime([best.ta], song.name, group);
        if (Number.isFinite(t)) requestPlaybackSeek(song.name, group, t);
      }
    }
    if (lyricOpen && previewMap.lyrics?.length) {
      const box = lyricHit ?? (best ? lyricBoxNearNote(best, pageIndex) : null);
      if (box) {
        const link = lyricSlotLinks.find((l) => l.box === box);
        if (link) {
          locatedSp = null;
          locatedLyricBox = {
            pg: box.pg,
            x: box.x,
            y: box.y,
            w: box.w,
            h: box.h,
            rowKey: link.rowKey,
            slotIndex: link.slotIndex,
            nonce: ++locatedLyricNonce,
          };
          panelLocateTarget = {
            rowKey: link.rowKey,
            slotIndex: link.slotIndex,
            nonce: ++panelLocateNonce,
          };
        }
      }
    }
  }

  // 简谱页是 SVG 画布，点击定位由页面容器统一监听（含重新编译后新渲染的页）
  $effect(() => {
    const els = previewPageEls;
    const listeners: Array<{ el: HTMLDivElement; handler: (event: MouseEvent) => void }> = [];
    els.forEach((el, index) => {
      if (!el) return;
      const handler = (event: MouseEvent) => onPreviewPageClick(event, index);
      el.addEventListener('click', handler);
      listeners.push({ el, handler });
    });
    return () => {
      for (const item of listeners) item.el.removeEventListener('click', item.handler);
    };
  });

  /** 五线谱点击音符：选中脚本对应区间（跳播由 StaffPreview 自己处理） */
  function onStaffNoteClick(sp: [number, number]): void {
    jumpToDiagnostic(sp);
    locatedSp = sp;
  }

  // 词行面板槽定位到谱面唱词时，把该唱词框滚进预览可视区
  let lastLocatedLyricKey = '';
  $effect(() => {
    const box = locatedLyricBox;
    const sheet = previewSheet;
    const scroll = previewScrollEl;
    if (!box || sheet !== 'jianpu' || !scroll) return;
    const key = `${box.nonce}:${box.pg}:${box.x}:${box.y}`;
    if (key === lastLocatedLyricKey) return;
    lastLocatedLyricKey = key;
    requestAnimationFrame(() => {
      if (destroyed || !previewScrollEl) return;
      const hl = previewScrollEl.querySelector<HTMLElement>('.live-hl.locate.lyric-locate');
      if (!hl) return;
      const b = hl.getBoundingClientRect();
      const view = previewScrollEl.getBoundingClientRect();
      const margin = 32;
      if (b.top < view.top + margin || b.bottom > view.bottom - margin) {
        previewScrollEl.scrollTop += b.top + b.height / 2 - (view.top + previewScrollEl.clientHeight / 2);
      }
      if (b.left < view.left + margin || b.right > view.right - margin) {
        previewScrollEl.scrollLeft += b.left + b.width / 2 - (view.left + previewScrollEl.clientWidth / 2);
      }
    });
  });

  // 播放跟随高亮变化时，把当前高亮框留在预览可视区内
  let lastPreviewFollowIdx = -1;
  $effect(() => {
    const idx = previewFollowIdx;
    const scroll = previewScrollEl;
    const sheet = previewSheet;
    if (sheet !== 'jianpu' || !scroll) return;
    if (idx === lastPreviewFollowIdx) return;
    lastPreviewFollowIdx = idx;
    if (idx < 0) return;
    requestAnimationFrame(() => {
      if (destroyed || !previewScrollEl) return;
      const hl = previewScrollEl.querySelector<HTMLElement>('.live-hl.play');
      if (!hl) return;
      const box = hl.getBoundingClientRect();
      const view = previewScrollEl.getBoundingClientRect();
      const margin = 24;
      if (box.top < view.top + margin || box.bottom > view.bottom - margin) {
        previewScrollEl.scrollTop += box.top + box.height / 2 - (view.top + previewScrollEl.clientHeight / 2);
      }
      if (box.left < view.left + 12 || box.right > view.right - 12) {
        previewScrollEl.scrollLeft += box.left + box.width / 2 - (view.left + previewScrollEl.clientWidth / 2);
      }
    });
  });

  // 脚本光标 / 点谱定位的橙框出现时，把预览滚动到对应位置
  let lastLocatedKey = '';
  $effect(() => {
    const sp = locatedSp;
    const sheet = previewSheet;
    const scroll = previewScrollEl;
    if (!sp) return;
    const key = `${sheet}:${sp[0]}:${sp[1]}`;
    if (key === lastLocatedKey) return;
    lastLocatedKey = key;
    if (!scroll) return;
    requestAnimationFrame(() => {
      if (destroyed || !previewScrollEl) return;
      const hl = previewScrollEl.querySelector<HTMLElement>('.live-hl.locate');
      if (!hl) return;
      const box = hl.getBoundingClientRect();
      const view = previewScrollEl.getBoundingClientRect();
      const margin = 28;
      if (box.top < view.top + margin || box.bottom > view.bottom - margin) {
        previewScrollEl.scrollTop += box.top + box.height / 2 - (view.top + previewScrollEl.clientHeight / 2);
      }
      if (box.left < view.left + margin || box.right > view.right - margin) {
        previewScrollEl.scrollLeft += box.left + box.width / 2 - (view.left + previewScrollEl.clientWidth / 2);
      }
    });
  });

  async function loadSource(): Promise<void> {
    const mySeq = ++loadSeq;
    loading = true;
    loadError = '';
    compileError = '';
    chordPrompt = '';
    try {
      const source = normalizeLineEndings(await fetchText(mediaUrl(song.name, group, 'score.jp')));
      if (mySeq !== loadSeq || destroyed) return;
      fileSource = source;
      const cached = loadScriptDraft(song.name, group);
      draft = cached != null && cached !== source ? cached : source;
      loading = false;
      firstCompile = true;
    } catch (e) {
      if (mySeq !== loadSeq || destroyed) return;
      loading = false;
      loadError = errorMessage(e);
    }
  }

  function recompileNow(): void {
    if (compileTimer) {
      clearTimeout(compileTimer);
      compileTimer = null;
    }
    void runCompile(song.name, group, withLyrics, draft, octave, solfa, chord, false, previewPaginate);
  }

  function onChordChange(event: Event): void {
    const next = event.currentTarget instanceof HTMLSelectElement ? event.currentTarget.value : 'off';
    if (next !== 'off' && next !== 'disk' && next !== 'lab') return;
    if (busy || loading || loadError || chord === next) return;
    pendingAction = '';
    chordPrompt = '';
    chordsReport = null;
    actionError = '';
    actionMessage = '';
    checkChordNext = true;
    chord = next;
  }

  function fallbackChordMode(message = ''): void {
    const next = hasBakedChords ? 'disk' : 'off';
    checkChordNext = false;
    chordPrompt = '';
    if (message) {
      actionMessage = '';
      actionError = message;
    }
    if (chord !== next) chord = next;
    else recompileNow();
  }

  function ensureChordsAfterCompile(mode: 'off' | 'disk' | 'lab', report: CompileChordsReport | null): void {
    if (mode === 'off') return;
    const hasLab = Boolean(song.chords?.lab);
    const model = Boolean(song.chords?.model);
    if (mode === 'disk') {
      if (hasBakedChords) return;
      if (hasLab) {
        actionError = '';
        actionMessage = '这份谱面里没有和弦，但这首歌有 chord.lab';
        chordPrompt = 'switchLab';
        return;
      }
      if (model) {
        actionError = '';
        actionMessage = '';
        chordPrompt = 'generate';
        return;
      }
      fallbackChordMode(
        '没有和弦可显示：这首歌还没有和弦，且这台机器没找到 Tsumugi-Chords 的解释器。装好后（Linux 跑 install.sh 建 tsumugi-venv，Windows 跑 install.cmd）再开这个开关',
      );
      return;
    }
    const attached = report?.attached ?? 0;
    if (attached > 0) return;
    const labBroken = Boolean(hasLab && report && (report.ok ? attached === 0 : /chord\.lab/.test(report.reason || '')));
    // 编译本身失败（与和弦无关）时不动开关，让排版错误照常显示
    if (hasLab && !labBroken) return;
    if (model) {
      actionError = '';
      actionMessage = '';
      chordPrompt = 'generate';
      return;
    }
    fallbackChordMode(
      '没有和弦可显示：这台机器没找到 Tsumugi-Chords 的解释器。装好后（Linux 跑 install.sh 建 tsumugi-venv，Windows 跑 install.cmd）再开这个开关',
    );
  }

  function confirmChordSwitch(): void {
    if (busy || loading || loadError) return;
    chordPrompt = '';
    actionError = '';
    actionMessage = '';
    if (chord === 'lab') {
      recompileNow();
      return;
    }
    checkChordNext = true;
    chord = 'lab';
  }

  function cancelChordPrompt(): void {
    chordPrompt = '';
    fallbackChordMode();
  }

  async function runChordGenerate(): Promise<void> {
    if (chordPrompt !== 'generate' || busy || loading || loadError) return;
    chordPrompt = '';
    busy = 'chords';
    actionError = '';
    actionMessage = '正在现场补跑和弦模型（Tsumugi-Chords）：GPU 十几秒，纯 CPU 要按曲长等；别关页面…';
    try {
      const res = await generateChords({ song: song.name });
      if (res.ok !== true) throw new Error(res.error || '后端没有返回原因');
      const parts = [`已补跑和弦：${res.rows ?? 0} 段 → ${res.song || song.name}/chord.lab（${res.device || 'auto'}）`];
      if (res.backup) parts.push(`旧件备份 ${res.backup}`);
      await notifySaved();
      invalidateCompileBundle(song.name, group);
      const wasLab = chord === 'lab';
      checkChordNext = false;
      chord = 'lab';
      if (wasLab) recompileNow();
      actionMessage = parts.join(' · ');
    } catch (e) {
      const fallback = hasBakedChords ? 'disk' : 'off';
      const msg = errorMessage(e);
      actionMessage = '';
      actionError = /^和弦模型没跑成/.test(msg) ? msg : `和弦模型没跑成：${msg}`;
      checkChordNext = false;
      if (chord !== fallback) chord = fallback;
      else recompileNow();
    } finally {
      busy = '';
    }
  }

  function toggleSolfa(): void {
    if (busy || loading || loadError) return;
    solfa = !solfa;
    pendingAction = '';
    chordPrompt = '';
    actionError = '';
    actionMessage = '';
  }

  function toggleLyricPanel(): void {
    if (loading || loadError) return;
    lyricOpen = !lyricOpen;
    if (lyricOpen) layoutOpen = false;
    else {
      panelLocateTarget = null;
      locatedLyricBox = null;
      panelRows = [];
      panelModes = {};
    }
    pendingAction = '';
    chordPrompt = '';
    if (lyricOpen) onRequestLyrics?.(true);
  }

  async function reloadSourceFromDisk(): Promise<void> {
    const source = normalizeLineEndings(await fetchText(mediaUrl(song.name, group, 'score.jp')));
    fileSource = source;
    draft = source;
    loadError = '';
    compileError = '';
    firstCompile = true;
  }

  function requestFreeze(op: 'freeze' | 'unfreeze'): void {
    if (busy || loading || loadError) return;
    pendingAction = op;
    chordPrompt = '';
    actionError = '';
    actionMessage = '';
  }

  function requestOctaveApply(): void {
    if (!octave || busy || loading || loadError) return;
    pendingAction = 'octave';
    chordPrompt = '';
    actionError = '';
    actionMessage = '';
  }

  function requestKanaGenerate(): void {
    if (busy || loading || loadError) return;
    chordPrompt = '';
    actionError = '';
    actionMessage = '';
    if (hasKana) {
      pendingAction = 'kana';
    } else {
      pendingAction = '';
      void runKanaGenerate(false);
    }
  }

  function requestKanaOff(): void {
    if (!hasKana || busy || loading || loadError) return;
    pendingAction = 'kanaOff';
    chordPrompt = '';
    actionError = '';
    actionMessage = '';
  }

  async function runKanaGenerate(force: boolean): Promise<void> {
    if ((force && pendingAction !== 'kana') || busy || loading || loadError) return;
    pendingAction = '';
    busy = 'kana';
    actionError = '';
    actionMessage = force
      ? '正在重写 kana.lab（UniDic 分词 + 假名化）…'
      : '正在生成 kana.lab（UniDic 分词 + 假名化，歌词长的要等一会儿）…';
    try {
      const res = await generateKana({ song: song.name, force });
      if (res.ok === false) throw new Error(res.error || '生成失败');
      const parts: string[] = [];
      if (res.written) {
        parts.push(`已写 ${res.rows ?? 0} 行读音 → ${song.name}/kana.lab`);
      } else if (res.existed) {
        parts.push('没覆盖：这首歌已经有 kana.lab（人工改过的读音不会被按钮抹掉）；要重写请点「重写字→かな」确认覆盖');
      } else {
        parts.push(`${res.rows ?? 0} 行读音${res.path ? ` → ${song.name}/kana.lab` : ''}`);
      }
      const skipped = Array.isArray(res.skipped) ? res.skipped : [];
      if (skipped.length > 0) {
        const sample = skipped
          .slice(0, 3)
          .map((item) =>
            [item?.reason ?? '', String(item?.line ?? '').slice(0, 24)].filter(Boolean).join('｜'),
          )
          .filter(Boolean)
          .join('；');
        parts.push(`跳过 ${skipped.length} 行${sample ? `（${sample}${skipped.length > 3 ? ' …' : ''}）` : ''}`);
      }
      parts.push('读音来自 UniDic，是可直接编辑的底稿；改 kana.lab 后刷新预览即生效');
      actionMessage = parts.join(' · ');

      if (!res.written && !res.path) return;
      if (!withLyrics) {
        onRequestLyrics?.(true);
      } else {
        recompileNow();
      }
      await notifySaved();
    } catch (e) {
      actionMessage = '';
      actionError = `生成假名读音失败：${errorMessage(e)}`;
    } finally {
      busy = '';
    }
  }

  async function runKanaOff(): Promise<void> {
    if (pendingAction !== 'kanaOff' || busy || loading || loadError) return;
    pendingAction = '';
    busy = 'kanaOff';
    actionError = '';
    actionMessage = '正在关掉注音…';
    try {
      const res = await removeKana({ song: song.name });
      if (res.ok === false) throw new Error(res.error || '关掉注音失败');
      if (!res.changed) {
        actionMessage = res.note || '这首歌本来就没有 kana.lab';
        await notifySaved();
        return;
      }
      const parts = [`已关掉注音：删掉 ${res.song || song.name}/kana.lab`];
      if (res.backup) parts.push(`备份 ${res.backup}`);
      parts.push('配词回到汉字成槽、不再挂读音小字');
      parts.push('谱面上已固化的假名与小字仍在，需要时用「解除」撤掉');
      actionMessage = parts.join(' · ');
      recompileNow();
      await notifySaved();
    } catch (e) {
      actionMessage = '';
      actionError = `关掉注音失败：${errorMessage(e)}`;
    } finally {
      busy = '';
    }
  }

  async function runOctaveApply(): Promise<void> {
    const shift = octave;
    if (pendingAction !== 'octave' || !shift || busy || loading || loadError) return;
    pendingAction = '';
    const needSave = dirty;
    let savedNow = false;
    busy = 'octave';
    actionError = '';
    actionMessage = needSave ? '正在先保存 score.jp…' : '正在整体移八度并重排谱面…';
    try {
      if (needSave) {
        const saved = await saveScoreScript(`${song.name}/${group}/score.jp`, draft);
        if (!saved || saved.ok !== true) throw new Error(saved?.error || '保存失败');
        fileSource = draft;
        savedNow = true;
        invalidateCompileBundle(song.name, group);
        actionMessage = '已保存 score.jp，正在整体移八度并重排谱面…';
      }
      const res = await applyScoreOctave({ path: `${song.name}/${group}`, shift });
      const parts: string[] = [`已整体移 ${shift > 0 ? `+${shift}` : shift} 个八度`];
      const count = Array.isArray(res.files) ? res.files.length : 0;
      parts.push(count > 0 ? `已重建数字谱并重排 ${count} 个文件` : '已重建数字谱');
      if (res.rasterError) parts.push(`位图提示：${res.rasterError}`);
      let notice = parts.join(' · ');
      invalidateCompileBundle(song.name, group);
      try {
        await reloadSourceFromDisk();
      } catch (e) {
        notice += `（重新读取 score.jp 失败，请手动刷新页面：${errorMessage(e)}）`;
      }
      onOctaveChange?.(0);
      await notifySaved();
      actionMessage = notice;
    } catch (e) {
      const msg = errorMessage(e);
      actionMessage = '';
      actionError = savedNow ? `score.jp 已先保存，但应用八度失败：${msg}` : msg;
      if (savedNow) await notifySaved();
    } finally {
      busy = '';
    }
  }

  async function runFreeze(): Promise<void> {
    const op = pendingAction;
    if ((op !== 'freeze' && op !== 'unfreeze') || busy || loading || loadError) return;
    pendingAction = '';
    const wasSolfa = op === 'freeze' && solfa;
    const wasLyrics = op === 'freeze' && withLyrics && hasLrc;
    const needSave = dirty;
    let savedNow = false;
    busy = op;
    actionError = '';
    actionMessage = needSave
      ? '正在先保存 score.jp…'
      : op === 'freeze'
        ? wasSolfa && !wasLyrics
          ? '正在固化补唱名并重排…'
          : '正在固化歌词并重排…'
        : '正在解除歌词并重排…';
    try {
      if (needSave) {
        const saved = await saveScoreScript(`${song.name}/${group}/score.jp`, draft);
        if (!saved || saved.ok !== true) throw new Error(saved?.error || '保存失败');
        fileSource = draft;
        savedNow = true;
        invalidateCompileBundle(song.name, group);
        actionMessage =
          op === 'freeze' ? '已保存 score.jp，正在固化歌词并重排…' : '已保存 score.jp，正在解除歌词并重排…';
      }
      const res = await freezeLyrics({
        path: `${song.name}/${group}`,
        op,
        lyricVoice: '',
        solfa: wasSolfa,
      });
      if (!res.changed) {
        actionMessage = res.note || '谱面没有变化，这次没写文件';
        if (savedNow) await notifySaved();
        return;
      }
      const parts: string[] = [];
      parts.push(
        op === 'freeze'
          ? wasSolfa
            ? wasLyrics
              ? '已固化歌词与补唱名到 score.jp'
              : '已固化补唱名到 score.jp'
            : '已固化歌词到 score.jp'
          : '已解除 score.jp 里的 L: 歌词行与注音小字',
      );
      if (res.backup) parts.push(`原文件备份：${res.backup}`);
      if (op === 'unfreeze') {
        parts.push(`删了 ${res.lyricLines ?? 0} 行 L:、剥了 ${res.rubyRemoved ?? 0} 处注音`);
      }
      const je = res.je;
      parts.push(`数字谱${je?.ok ? '已重建' : `重建失败：${je?.reason ?? '未知原因'}`}`);
      const rd = res.render;
      if (rd?.error) {
        parts.push(`位图重排失败：${rd.error}`);
      } else {
        const count = Array.isArray(rd?.files) ? rd.files.length : 0;
        parts.push(`位图重排 ${count} 个文件`);
        if (rd?.rasterError) parts.push(`位图提示：${rd.rasterError}`);
      }
      let notice = parts.join(' · ');
      invalidateCompileBundle(song.name, group);
      try {
        await reloadSourceFromDisk();
      } catch (e) {
        notice += `（重新读取 score.jp 失败，请手动刷新页面：${errorMessage(e)}）`;
      }
      if (op === 'freeze') solfa = false;
      onRequestLyrics?.(op === 'unfreeze');
      await notifySaved();
      actionMessage = notice;
    } catch (e) {
      const msg = errorMessage(e);
      actionMessage = '';
      actionError = savedNow
        ? `score.jp 已先保存，但${op === 'freeze' ? '固化' : '解除'}失败：${msg}`
        : msg;
      if (savedNow) await notifySaved();
    } finally {
      busy = '';
    }
  }

  async function runCompile(
    songName: string,
    groupName: string,
    lyricsOn: boolean,
    sourceText: string,
    octaveValue: number,
    solfaOn: boolean,
    chordMode: 'off' | 'disk' | 'lab',
    checkChord: boolean,
    paginateOn: boolean,
  ): Promise<void> {
    const mySeq = ++compileSeq;
    compileLoading = true;
    compileError = '';
    try {
      const data = await fetchCompile({
        source: sourceText,
        song: songName,
        path: `${songName}/${groupName}`,
        lyrics: lyricsOn ? 'auto' : 'none',
        chords: chordMode,
        solfa: solfaOn,
        octave: String(octaveValue),
        paginate: paginateOn,
      });
      if (mySeq !== compileSeq || destroyed) return;
      if (data.error) throw new Error(data.error);
      const pages = (data.pages ?? []).filter(
        (page): page is string => typeof page === 'string' && page.trim().length > 0,
      );
      if (pages.length === 0) throw new Error('没有生成可显示的简谱页面');
      pageSvgs = pages;
      previewMap = data.map ?? null;
      previewNotes = Array.isArray(data.notes) ? data.notes : [];
      compiledSource = sourceText;
      diagnostics = data.diagnostics ?? [];
      lyricsReport = data.lyrics ?? null;
      chordsReport = data.chords ?? null;
      meta = {
        pages: pages.length,
        notes:
          typeof data.noteCount === 'number'
            ? data.noteCount
            : Array.isArray(data.notes)
              ? data.notes.length
              : undefined,
        duration: typeof data.duration === 'number' ? data.duration : undefined,
      };
      compileError = '';
      if (checkChord) {
        checkChordNext = false;
        ensureChordsAfterCompile(chordMode, data.chords ?? null);
      }
    } catch (e) {
      if (mySeq !== compileSeq || destroyed) return;
      compileError = errorMessage(e);
      previewMap = null;
      compiledSource = '';
      locatedSp = null;
      locatedLyricBox = null;
      previewNotes = [];
      diagnostics = [];
      lyricsReport = null;
      chordsReport = null;
      checkChordNext = false;
    } finally {
      if (mySeq === compileSeq) {
        compileLoading = false;
        if (!compileError) scheduleLocateFromSelection();
      }
    }
  }

  function previewStaffRequestKey(
    songName: string,
    groupName: string,
    lyricsOn: boolean,
    sourceText: string,
    octaveValue: number,
    solfaOn: boolean,
    chordMode: 'off' | 'disk' | 'lab',
  ): string {
    return [songName, groupName, lyricsOn ? '1' : '0', octaveValue, solfaOn ? '1' : '0', chordMode, sourceText].join('\u0000');
  }

  function setPreviewSheet(next: 'jianpu' | 'staff'): void {
    if (previewSheet === next) return;
    previewSheet = next;
    scheduleLocateFromSelection();
  }

  async function runStaffPreview(
    songName: string,
    groupName: string,
    lyricsOn: boolean,
    sourceText: string,
    octaveValue: number,
    solfaOn: boolean,
    chordMode: 'off' | 'disk' | 'lab',
  ): Promise<void> {
    const mySeq = ++staffSeq;
    staffLoading = true;
    staffError = '';
    try {
      const res = await fetchStaff({
        source: sourceText,
        song: songName,
        path: `${songName}/${groupName}`,
        chords: chordMode === 'lab' ? 'lab' : 'off',
        octave: String(octaveValue),
        ...(lyricsOn ? { lyrics: 'auto' as const } : {}),
        ...(solfaOn ? { solfa: true } : {}),
      });
      if (mySeq !== staffSeq || destroyed) return;
      if (res.error) throw new Error(res.error);
      const payload = res.staff;
      if (!payload) throw new Error('五线谱接口没有返回 staff 数据');
      staffWarnings = payload.warnings ?? [];
      if (payload.error) throw new Error(payload.error);
      if (!payload.abc && !payload.svgPages?.length) throw new Error('五线谱没有生成 SVG 或 ABC 文本');
      staffMeta = payload;
      staffAbc = payload.abc ?? '';
      scheduleLocateFromSelection();
    } catch (e) {
      if (mySeq !== staffSeq || destroyed) return;
      staffError = errorMessage(e);
      staffAbc = '';
      staffMeta = null;
      staffWarnings = [];
    } finally {
      if (mySeq === staffSeq) staffLoading = false;
    }
  }

  function retryStaffPreview(): void {
    if (loading || loadError || staffLoading) return;
    const key = previewStaffRequestKey(song.name, group, withLyrics, draft, octave, solfa, chord);
    staffKey = key;
    void runStaffPreview(song.name, group, withLyrics, draft, octave, solfa, chord);
  }

  function parsePageTokens(arg: string): { pos: string[]; named: Record<string, string> } {
    const pos: string[] = [];
    const named: Record<string, string> = {};
    for (const token of arg.split(',').map((part) => part.trim()).filter(Boolean)) {
      const match = token.match(/^([A-Za-z]\w*)\s*=\s*(.*)$/);
      if (match) named[(match[1] ?? '').toLowerCase()] = (match[2] ?? '').trim();
      else pos.push(token);
    }
    return { pos, named };
  }

  function unquoteLayoutValue(raw: string): string {
    const value = raw.trim();
    if (value.length >= 2) {
      const first = value[0];
      const last = value[value.length - 1];
      if ((first === '"' && last === '"') || (first === "'" && last === "'")) return value.slice(1, -1);
    }
    return value;
  }

  function readLayoutFromScript(script: string): LayoutValues {
    const pageM = script.match(/^[ \t]*@page\(([^\n)]*)\)[ \t]*$/m);
    // 没有 @page 时 compile.mjs 会注入 left/right=32px、barNumbering="1"；已有 @page 缺省沿用 jpFun 默认值
    const vals: LayoutValues = pageM ? { ...LAYOUT_DEFAULTS, margin: 40, bar: '' } : { ...LAYOUT_DEFAULTS };
    if (pageM) {
      const { pos, named } = parsePageTokens(pageM[1] ?? '');
      const positionalNames = ['width', 'height', 'top', 'bottom', 'left', 'right', 'gap', 'mingap', 'numbering', 'barnumbering', 'font', 'fillratio'];
      pos.forEach((raw, index) => {
        const key = positionalNames[index];
        if (key && named[key] === undefined) named[key] = raw;
      });
      const numOf = (raw: string | undefined): number | null => {
        if (raw == null) return null;
        const n = parseFloat(raw);
        return Number.isFinite(n) ? n : null;
      };
      const top = numOf(named.top);
      if (top !== null) vals.top = top;
      const bottom = numOf(named.bottom);
      if (bottom !== null) vals.bottom = bottom;
      const left = numOf(named.left);
      const right = numOf(named.right);
      if (left !== null) vals.margin = left;
      else if (right !== null) vals.margin = right;
      const gap = numOf(named.gap);
      if (gap !== null) vals.gap = gap;
      const minGap = numOf(named.mingap);
      if (minGap !== null) vals.minGap = minGap;
      const fill = numOf(named.fillratio);
      if (fill !== null) vals.fill = fill;
      if (named.numbering !== undefined) {
        const raw = unquoteLayoutValue(named.numbering);
        vals.numbering = raw === '1/n' ? '1/1' : raw === '1' || raw === '1/1' ? raw : '';
      }
      if (named.barnumbering !== undefined) {
        vals.bar = unquoteLayoutValue(named.barnumbering) === '1' ? '1' : '';
      }
    }
    const setM = script.match(/^[ \t]*@set\(([^\n)]*)\)[ \t]*$/m);
    if (setM) {
      for (const token of (setM[1] ?? '').split(',')) {
        const fm = token.match(/^\s*fontsize\s*=\s*([\d.]+)em\s*$/);
        if (fm) {
          const n = parseFloat(fm[1] ?? '');
          if (Number.isFinite(n)) vals.fontsize = n;
        }
      }
    }
    return vals;
  }

  function layoutNumber(value: number): string {
    return Number(value.toFixed(2)).toString();
  }

  function replaceTopLine(script: string, re: RegExp, nextLine: string | null): string {
    const match = re.exec(script);
    if (!match) return nextLine ? `${nextLine}\n${script}` : script;
    const index = match.index ?? 0;
    const prefix = script.slice(0, index);
    const suffix = script.slice(index + match[0].length);
    if (nextLine === null) return prefix + suffix;
    const hadNewline = /\r?\n$/.test(match[0]);
    return prefix + nextLine + (hadNewline || suffix.length > 0 ? '\n' : '') + suffix;
  }

  function buildPageLine(script: string, vals: LayoutValues): string {
    const existing = script.match(/^[ \t]*@page\(([^\n)]*)\)[ \t]*$/m);
    const tokens = existing ? parsePageTokens(existing[1] ?? '') : null;
    const widthRaw = tokens?.named.width ?? tokens?.pos[0] ?? '794';
    const heightRaw = tokens?.named.height ?? tokens?.pos[1] ?? '1123';
    const parts = [
      widthRaw,
      heightRaw,
      `top=${layoutNumber(vals.top)}px`,
      `bottom=${layoutNumber(vals.bottom)}px`,
      `left=${layoutNumber(vals.margin)}px`,
      `right=${layoutNumber(vals.margin)}px`,
      `gap=${layoutNumber(vals.gap)}em`,
      `minGap=${layoutNumber(vals.minGap)}em`,
      `numbering="${vals.numbering}"`,
      `barNumbering="${vals.bar}"`,
      `fillRatio=${layoutNumber(vals.fill)}`,
    ];
    const fontRaw = tokens?.named.font;
    if (fontRaw) parts.push(`font=${fontRaw}`);
    return `@page(${parts.join(', ')})`;
  }

  function applyLayoutToScript(script: string, vals: LayoutValues): string {
    let next = replaceTopLine(script, PAGE_LINE_RE, buildPageLine(script, vals));
    const setMatch = next.match(SET_LINE_RE);
    if (setMatch) {
      const parts = (setMatch[1] ?? '')
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
        .filter((part) => !/^fontsize\s*=/i.test(part));
      if (vals.fontsize !== 1) parts.push(`fontsize=${layoutNumber(vals.fontsize)}em`);
      const line = parts.length > 0 ? `@set(${parts.join(', ')})` : null;
      next = replaceTopLine(next, SET_LINE_RE, line);
    } else if (vals.fontsize !== 1) {
      const pageMatch = next.match(PAGE_LINE_RE);
      const setLine = `@set(fontsize=${layoutNumber(vals.fontsize)}em)\n`;
      if (pageMatch) {
        const end = (pageMatch.index ?? 0) + pageMatch[0].length;
        const prefix = next.slice(0, end);
        const separator = /\r?\n$/.test(pageMatch[0]) ? '' : '\n';
        next = `${prefix}${separator}${setLine}${next.slice(end)}`;
      } else {
        next = `${setLine}${next}`;
      }
    }
    return next;
  }

  function openLayoutPanel(): void {
    if (loading || loadError) return;
    toolsOpen = false;
    lyricOpen = false;
    layoutVals = readLayoutFromScript(draft);
    const pageM = draft.match(/^[ \t]*@page\([^\n)]*\)[ \t]*$/m);
    const setM = draft.match(/^[ \t]*@set\([^\n)]*\)[ \t]*$/m);
    layoutOrigPage = pageM ? pageM[0] : null;
    layoutOrigSet = setM ? setM[0] : null;
    layoutTouched = false;
    layoutOpen = true;
  }

  function setLayoutValue<K extends keyof LayoutValues>(key: K, value: LayoutValues[K]): void {
    if (layoutVals[key] === value) return;
    layoutVals = { ...layoutVals, [key]: value };
    layoutTouched = true;
    draft = applyLayoutToScript(draft, layoutVals);
    onDraftInput();
  }

  function resetLayout(): void {
    let next = draft;
    next = replaceTopLine(next, PAGE_LINE_RE, layoutOrigPage);
    next = replaceTopLine(next, SET_LINE_RE, layoutOrigSet);
    draft = next;
    layoutVals = readLayoutFromScript(next);
    layoutTouched = false;
    onDraftInput();
    actionMessage = '已还原排版参数';
  }

  function onDraftInput(): void {
    if (busy) return;
    chordPrompt = '';
    actionMessage = '';
    actionError = '';
  }

  function resetDraft(): void {
    if (busy || !dirty) return;
    draft = fileSource;
    chordPrompt = '';
    actionError = '';
    actionMessage = '已恢复为盘上 score.jp 的内容';
  }

  async function writeClipboardText(text: string): Promise<boolean> {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // 权限或非安全上下文时走下方 textarea 兜底
    }
    const box = document.createElement('textarea');
    box.value = text;
    box.style.position = 'fixed';
    box.style.opacity = '0';
    document.body.appendChild(box);
    box.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    box.remove();
    return copied;
  }

  function closeContextMenu(): void {
    contextMenu = null;
  }

  async function openContextMenu(event: MouseEvent): Promise<void> {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    // 工具栏按钮、下拉框等交互控件保留原生右键菜单
    if (target.closest('button, a, select, input, label')) return;
    const inTextarea = Boolean(textareaEl && target.closest('textarea') === textareaEl);
    // 只有脚本编辑区内的右键才接管菜单；预览区、空白处等保留浏览器原生菜单
    if (!inTextarea) return;
    event.preventDefault();
    if (textareaEl) {
      contextSel = { start: textareaEl.selectionStart, end: textareaEl.selectionEnd };
    }
    let x = event.clientX;
    let y = event.clientY;
    if (x === 0 && y === 0) {
      const box = target.getBoundingClientRect();
      x = box.left + 18;
      y = box.top + 18;
    }
    contextMenu = { x, y, inTextarea };
    await tick();
    if (!contextMenu || !menuEl) return;
    const rect = menuEl.getBoundingClientRect();
    contextMenu = {
      ...contextMenu,
      x: Math.max(8, Math.min(x, window.innerWidth - rect.width - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - rect.height - 8)),
    };
  }

  function onWindowPointerDown(event: PointerEvent): void {
    if (!contextMenu) return;
    if (menuEl && event.target instanceof Node && menuEl.contains(event.target)) return;
    contextMenu = null;
  }

  function onWindowKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && contextMenu) {
      event.preventDefault();
      contextMenu = null;
    }
  }

  function selectionBounds(): { start: number; end: number } {
    const max = draft.length;
    const start = Math.max(0, Math.min(contextSel.start, max));
    const end = Math.max(start, Math.min(contextSel.end, max));
    return { start, end };
  }

  function focusTextareaAt(start: number, end: number): void {
    if (!textareaEl) return;
    textareaEl.focus();
    textareaEl.setSelectionRange(start, end);
    syncEditorScroll();
    requestAnimationFrame(syncEditorScroll);
  }

  function replaceDraftRange(
    start: number,
    end: number,
    text: string,
    nextSelection?: { start: number; end: number },
  ): void {
    draft = draft.slice(0, start) + text + draft.slice(end);
    onDraftInput();
    const caret = start + text.length;
    const next = nextSelection ?? { start: caret, end: caret };
    void tick().then(() => focusTextareaAt(next.start, next.end));
  }

  async function shiftSelectionOctave(shift: 1 | -1): Promise<void> {
    if (selectionOctaveBusy) return;
    const { start, end } = selectionBounds();
    contextMenu = null;
    if (start === end) return;
    const source = draft;
    selectionOctaveBusy = true;
    actionError = '';
    try {
      const res = await shiftScoreOctaveRange({ source, start, end, shift });
      if (draft !== source) throw new Error('脚本在移八度期间发生了变化，请重新选择');
      if (!res.source) throw new Error(res.error || '没有返回改写后的脚本');
      if (!res.count) {
        actionMessage = '选区内没有可移八度的音符';
        focusTextareaAt(start, end);
        return;
      }
      draft = res.source;
      onDraftInput();
      const next = res.range ?? { start, end };
      actionMessage = `已将选区 ${res.count} 个音符${shift > 0 ? '升' : '降'} ${Math.abs(shift)} 个八度（保存后生效）`;
      await tick();
      focusTextareaAt(next.start, next.end);
    } catch (e) {
      actionMessage = '';
      actionError = `选区移八度失败：${errorMessage(e)}`;
      focusTextareaAt(start, end);
    } finally {
      selectionOctaveBusy = false;
    }
  }

  async function copyMenuSelection(): Promise<void> {
    const { start, end } = selectionBounds();
    contextMenu = null;
    if (start === end) return;
    const copied = await writeClipboardText(draft.slice(start, end));
    if (!copied) {
      actionMessage = '';
      actionError = '剪贴板不可用，复制失败';
      return;
    }
    actionError = '';
    actionMessage = `已复制选中脚本 ${end - start} 字`;
    focusTextareaAt(start, end);
  }

  async function cutMenuSelection(): Promise<void> {
    const { start, end } = selectionBounds();
    contextMenu = null;
    if (start === end) return;
    const copied = await writeClipboardText(draft.slice(start, end));
    if (!copied) {
      actionMessage = '';
      actionError = '剪贴板不可用，剪切失败';
      return;
    }
    replaceDraftRange(start, end, '');
  }

  async function pasteIntoEditor(): Promise<void> {
    const { start, end } = selectionBounds();
    contextMenu = null;
    let text = '';
    try {
      if (!navigator.clipboard?.readText) throw new Error('剪贴板读取不可用');
      text = await navigator.clipboard.readText();
    } catch {
      actionMessage = '';
      actionError = '浏览器不允许读取剪贴板，请用 Ctrl+V 粘贴';
      focusTextareaAt(start, end);
      return;
    }
    replaceDraftRange(start, end, text);
  }

  function selectAllScript(): void {
    contextMenu = null;
    const max = draft.length;
    void tick().then(() => focusTextareaAt(0, max));
  }

  function copyPortableFromMenu(): void {
    contextMenu = null;
    void copyPortableScript();
  }

  async function copyPortableScript(): Promise<void> {
    if (portableBusy || loading || loadError) return;
    portableBusy = true;
    actionError = '';
    actionMessage = '正在把标注短名翻成内置 @text 写法…';
    try {
      const res = await portableScript({ source: draft });
      const script = res.source ?? '';
      const copied = await writeClipboardText(script);
      if (!copied) {
        actionMessage = '';
        actionError = '剪贴板不可用，复制失败：请在左侧脚本里全选复制（写法仍是短名，在线编辑器不认）';
        return;
      }
      const expanded = res.expanded ?? 0;
      const nonPortable = res.nonPortable ?? [];
      const left = nonPortable.length
        ? `；⚠ 在线编辑器还不认：${nonPortable.slice(0, 3).join('、')}${
            nonPortable.length > 3 ? ` 等 ${nonPortable.length} 处` : ''
          }`
        : '';
      actionMessage = `已复制 ${script.length} 字：${expanded} 处短名翻回 @text("…", size=…)，直接粘进 jpFun 在线编辑器即可${left}`;
    } catch (e) {
      const msg = errorMessage(e);
      actionMessage = '';
      actionError = msg.startsWith('翻译') ? msg : `翻译失败：${msg}`;
    } finally {
      portableBusy = false;
    }
  }

  async function notifySaved(): Promise<void> {
    try {
      await onSaved?.();
    } catch {
      // 重载详情失败不影响已经完成的保存结果
    }
  }

  async function saveOnly(): Promise<void> {
    if (busy || loading || loadError || !dirty) return;
    busy = 'save';
    actionError = '';
    actionMessage = '正在写入 score.jp…';
    try {
      const saved = await saveScoreScript(`${song.name}/${group}/score.jp`, draft);
      if (!saved || saved.ok !== true) throw new Error(saved?.error || '保存失败');
      fileSource = draft;
      invalidateCompileBundle(song.name, group);
      const je = saved.je;
      if (je && je.ok === false && je.reason) {
        actionMessage = `已保存 score.jp（原文件已备份）；数字谱未重建：${je.reason}`;
      } else {
        actionMessage = '已保存 score.jp（原文件已备份），score.je.txt 已重建';
      }
      await notifySaved();
    } catch (e) {
      actionMessage = '';
      actionError = errorMessage(e);
    } finally {
      busy = '';
    }
  }

  async function saveAndRender(): Promise<void> {
    if (busy || loading || loadError) return;
    const needSave = draft !== fileSource;
    let savedNow = false;
    busy = 'render';
    actionError = '';
    actionMessage = needSave ? '正在保存 score.jp…' : '正在重排位图…';
    try {
      if (needSave) {
        const saved = await saveScoreScript(`${song.name}/${group}/score.jp`, draft);
        if (!saved || saved.ok !== true) throw new Error(saved?.error || '保存失败');
        fileSource = draft;
        savedNow = true;
        invalidateCompileBundle(song.name, group);
        const je = saved.je;
        if (je && je.ok === false && je.reason) {
          actionMessage = `已保存 score.jp；数字谱未重建：${je.reason}；正在重排位图…`;
        } else {
          actionMessage = '已保存 score.jp，正在重排位图（PNG/PDF 较慢，请稍候）…';
        }
      } else {
        actionMessage = '正在重排位图（PNG/PDF 较慢，请稍候）…';
      }

      const renderLyrics = withLyrics && hasLrc;
      const rendered = await renderScoreGroup({
        path: `${song.name}/${group}`,
        formats: ['svg', 'png', 'pdf'],
        lyrics: renderLyrics,
      });
      if (rendered.error) throw new Error(rendered.error);
      const files = Array.isArray(rendered.files)
        ? rendered.files.filter((file): file is string => typeof file === 'string')
        : [];
      const raster = typeof rendered.rasterError === 'string' ? rendered.rasterError : '';
      const parts = [
        `${savedNow ? '已保存 score.jp 并' : '已'}重排位图${
          renderLyrics
            ? '（带词版另存 score-词-N.*，无词分页图不变）'
            : withLyrics && !hasLrc
              ? '（未找到 .lrc，按无词版重排）'
              : ''
        }`,
      ];
      if (files.length > 0) parts.push(`简谱文件 ${files.join(' / ')}`);
      if (raster) parts.push(`位图提示：${raster}`);
      actionMessage = parts.join(' · ');
      await notifySaved();
    } catch (e) {
      const message = errorMessage(e);
      actionMessage = '';
      actionError = savedNow ? `score.jp 已保存，但重排失败：${message}` : message;
      if (savedNow) await notifySaved();
    } finally {
      busy = '';
    }
  }

  function onEditorKeyDown(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      void saveAndRender();
    } else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      if (compileTimer) {
        clearTimeout(compileTimer);
        compileTimer = null;
      }
      checkChordNext = false;
      void runCompile(song.name, group, withLyrics, draft, octave, solfa, chord, false, previewPaginate);
    }
  }

  function persistSplit(value: number): void {
    try {
      localStorage.setItem('jianpu-editor-split', String(value));
    } catch {
      /* 忽略存储失败 */
    }
  }

  function startSplitDrag(event: PointerEvent): void {
    if (window.matchMedia('(max-width: 760px)').matches) return;
    event.preventDefault();
    splitDrag = true;
    const startX = event.clientX;
    const startRatio = splitRatio;
    const gridWidth = gridEl?.getBoundingClientRect().width || 1;
    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.min(0.72, Math.max(0.28, startRatio + (moveEvent.clientX - startX) / gridWidth));
      splitRatio = Math.round(next * 1000) / 1000;
    };
    const onUp = () => {
      splitDrag = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      persistSplit(splitRatio);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  function resetSplit(): void {
    splitRatio = 0.46;
    persistSplit(splitRatio);
  }

  onMount(() => {
    try {
      const saved = Number(localStorage.getItem('jianpu-editor-split'));
      if (Number.isFinite(saved) && saved >= 0.28 && saved <= 0.72) splitRatio = saved;
    } catch {
      /* localStorage 不可用时使用默认比例 */
    }
    void loadSource();
    window.addEventListener('pointerdown', onWindowPointerDown, true);
    window.addEventListener('keydown', onWindowKeyDown, true);
    window.addEventListener('scroll', closeContextMenu);
    window.addEventListener('resize', closeContextMenu);
    window.addEventListener('blur', closeContextMenu);
  });

  $effect(() => {
    const songName = song.name;
    const groupName = group;
    const lyricsOn = withLyrics;
    const sourceText = draft;
    const octaveValue = octave;
    const solfaOn = solfa;
    const chordMode = chord;
    const checkChord = chordMode !== 'off' && checkChordNext;
    const paginateOn = previewPaginate;
    if (loading || loadError) return;
    if (compileTimer) clearTimeout(compileTimer);
    const delay = firstCompile ? 0 : 420;
    firstCompile = false;
    compileTimer = setTimeout(() => {
      compileTimer = null;
      void runCompile(songName, groupName, lyricsOn, sourceText, octaveValue, solfaOn, chordMode, checkChord, paginateOn);
    }, delay);
    return () => {
      if (compileTimer) {
        clearTimeout(compileTimer);
        compileTimer = null;
      }
    };
  });

  $effect(() => {
    const songName = song.name;
    const groupName = group;
    const sheet = previewSheet;
    const lyricsOn = withLyrics;
    const sourceText = draft;
    const octaveValue = octave;
    const solfaOn = solfa;
    const chordMode = chord;
    if (loading || loadError || sheet !== 'staff') return;
    const key = previewStaffRequestKey(songName, groupName, lyricsOn, sourceText, octaveValue, solfaOn, chordMode);
    if (key === staffKey) return;
    if (staffTimer) clearTimeout(staffTimer);
    const delay = staffKey === '' ? 0 : 420;
    staffTimer = setTimeout(() => {
      staffTimer = null;
      staffKey = key;
      void runStaffPreview(songName, groupName, lyricsOn, sourceText, octaveValue, solfaOn, chordMode);
    }, delay);
    return () => {
      if (staffTimer) {
        clearTimeout(staffTimer);
        staffTimer = null;
      }
    };
  });

  $effect(() => {
    const isDirty = dirty;
    if (!loading && !loadError) {
      rememberScriptDraft(song.name, group, draft, fileSource);
    }
    untrack(() => onDirtyChange?.(isDirty));
  });

  $effect(() => {
    const isDirty = dirty;
    if (!isDirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  });

  onDestroy(() => {
    destroyed = true;
    loadSeq += 1;
    compileSeq += 1;
    staffSeq += 1;
    if (compileTimer) {
      clearTimeout(compileTimer);
      compileTimer = null;
    }
    if (staffTimer) {
      clearTimeout(staffTimer);
      staffTimer = null;
    }
    if (locateTimer) {
      clearTimeout(locateTimer);
      locateTimer = null;
    }
    window.removeEventListener('pointerdown', onWindowPointerDown, true);
    window.removeEventListener('keydown', onWindowKeyDown, true);
    window.removeEventListener('scroll', closeContextMenu);
    window.removeEventListener('resize', closeContextMenu);
    window.removeEventListener('blur', closeContextMenu);
    untrack(() => onDirtyChange?.(false));
  });
</script>

<section
  class="panel paper-panel script-editor-panel"
  aria-label="脚本编辑"
  aria-busy={loading}
  oncontextmenu={(event) => void openContextMenu(event)}
>
  <div class="staff-head script-head">
    <div class="staff-head-title">
      <span>脚本编辑</span>
      {#if !loading && !loadError}
        <span class="mode-pill" class:live={dirty}>{dirty ? '未保存' : '已同步'}</span>
      {/if}
      {#if compileLoading}
        <span class="mode-pill live">编译中…</span>
      {/if}
      {#if meta && !loading && !loadError}
        <span class="script-meta">
          {meta.pages} 页{#if meta.notes != null} · {meta.notes} 音符{/if}{#if hasFrozenLyrics}
            · 已含固化歌词
          {/if}
        </span>
      {/if}
    </div>
    <div class="script-actions script-actions-main">
      <button
        class="btn btn-secondary"
        class:is-active={lyricOpen}
        type="button"
        disabled={loading || Boolean(loadError)}
        aria-pressed={lyricOpen}
        title="展开 / 收起词行状态：逐句决定跳过、固定槽位；状态写入当前谱组的 .lyric-lines.json"
        onclick={toggleLyricPanel}
      >
        {lyricOpen ? '收起词行' : '词行'}
      </button>
      <button
        class="btn btn-secondary"
        type="button"
        disabled={!dirty || Boolean(busy) || loading || Boolean(loadError)}
        title="只写入 score.jp（服务端先备份原文件并重建 score.je.txt），不重排分页位图"
        onclick={() => void saveOnly()}
      >
        {busy === 'save' ? '保存中…' : '仅保存'}
      </button>
      <button
        class="btn btn-primary"
        type="button"
        disabled={Boolean(busy) || loading || Boolean(loadError)}
        title="保存改动并重排这一组的 SVG / PNG / PDF；也可按 Ctrl+S。当前配词开关为开时导出带词版，不覆盖无词分页图"
        onclick={() => void saveAndRender()}
      >
        {busy === 'render' ? '重排中…' : '保存并重排'}
      </button>
      <button
        class="btn btn-secondary"
        class:is-active={toolsOpen}
        type="button"
        aria-expanded={toolsOpen}
        aria-haspopup="menu"
        title="和弦 / 八度 / 补唱名 / 假名 / 固化与解除等工具"
        onclick={() => (toolsOpen = !toolsOpen)}
      >
        ⚙ 工具 ▾
      </button>
    </div>
  </div>

  {#if toolsOpen}
    <button class="popover-backdrop" type="button" aria-label="关闭工具菜单" onclick={() => (toolsOpen = false)}></button>
    <div class="script-tools-menu" role="menu" aria-label="脚本工具">
      <div class="script-tools-group">
        <div class="script-tools-label">预览</div>
        <div class="script-tools-row">
          <label
            class="script-oct"
            title="预览时和弦从哪儿来，只改这次渲染、不写 score.jp：盘上原样按脚本里已有的 @chord 显示；按 chord.lab 现挂用本曲 chord.lab 重新挂上；不显示会摘掉脚本里的和弦"
          >
            <span>和弦</span>
            <select
              value={chord}
              disabled={Boolean(busy) || loading || Boolean(loadError)}
              onchange={onChordChange}
            >
              <option value="off">不显示</option>
              <option value="disk">盘上原样</option>
              <option value="lab">按 chord.lab 现挂</option>
            </select>
          </label>
          <label
            class="script-oct"
            title="只改预览与试听的八度偏移（不写盘）；要写进谱面用「应用八度」"
          >
            <span>八度</span>
            <select
              value={String(octave)}
              disabled={Boolean(busy) || loading || Boolean(loadError)}
              onchange={(event) => {
                const next = Number(event.currentTarget.value);
                pendingAction = '';
                onOctaveChange?.(next);
              }}
            >
              <option value="-2">−2</option>
              <option value="-1">−1</option>
              <option value="0">0</option>
              <option value="1">+1</option>
              <option value="2">+2</option>
            </select>
          </label>
          <button
            class="btn btn-secondary"
            type="button"
            disabled={octave === 0 || Boolean(busy) || loading || Boolean(loadError)}
            title="把选中的八度偏移写进 score.jp（先备份原文件），随后重建数字谱并重排谱面；未保存的脚本改动会先保存"
            onclick={() => {
              toolsOpen = false;
              requestOctaveApply();
            }}
          >
            {busy === 'octave' ? '移八度中…' : octave === 0 ? '应用八度' : `应用 ${octave > 0 ? `+${octave}` : octave}`}
          </button>
        </div>
      </div>
      <div class="script-tools-group">
        <div class="script-tools-label">版式</div>
        <div class="script-tools-row">
          <button
            class="btn btn-secondary"
            type="button"
            disabled={Boolean(busy) || loading || Boolean(loadError)}
            title="可视化调整行距、边距、基准字号、页码、小节号与行末撑满；改动写入草稿顶部的 @page / @set，保存后保留"
            onclick={openLayoutPanel}
          >
            排版…
          </button>
        </div>
      </div>
      {#if canSolfa || isJapanese || hasKana}
        <div class="script-tools-group">
          <div class="script-tools-label">配词</div>
          <div class="script-tools-row">
            {#if canSolfa}
              <button
                class="btn btn-secondary"
                class:is-active={solfa}
                type="button"
                disabled={Boolean(busy) || loading || Boolean(loadError)}
                aria-pressed={solfa}
                title="按起音给空槽补十二音唱名（do re mi…），只改预览不写盘；要写进谱面点「固化」。已有唱词不动"
                onclick={() => {
                  toolsOpen = false;
                  toggleSolfa();
                }}
              >
                {solfa ? '补唱名：开' : '补唱名'}
              </button>
            {/if}
            {#if isJapanese}
              <button
                class="btn btn-secondary"
                type="button"
                disabled={Boolean(busy) || loading || Boolean(loadError)}
                title={hasKana
                  ? '已存在 kana.lab：点击后用 UniDic 重写并覆盖现有读音（会先确认，人工改过的读音会丢失）'
                  : '用 UniDic 给这首歌生成 kana.lab（汉字→假名读音底稿），并打开注音预览'}
                onclick={() => {
                  toolsOpen = false;
                  requestKanaGenerate();
                }}
              >
                {busy === 'kana' ? '转假名中…' : hasKana ? '重写字→かな' : '字→かな'}
              </button>
            {/if}
            {#if hasKana}
              <button
                class="btn btn-secondary"
                type="button"
                disabled={Boolean(busy) || loading || Boolean(loadError)}
                title="备份后删掉 kana.lab，让现场配词回到汉字成槽、不挂读音小字（不改 .lrc 与 score.jp）"
                onclick={() => {
                  toolsOpen = false;
                  requestKanaOff();
                }}
              >
                {busy === 'kanaOff' ? '关掉注音中…' : '关掉注音'}
              </button>
            {/if}
          </div>
        </div>
      {/if}
      <div class="script-tools-group">
        <div class="script-tools-label">写入谱面</div>
        <div class="script-tools-row">
          <button
            class="btn btn-secondary"
            type="button"
            disabled={Boolean(busy) || loading || Boolean(loadError)}
            title={solfa
              ? (withLyrics && hasLrc
                  ? '把补唱名与配好的唱词（按当前词行状态）写进 score.jp 的 L: 行（先备份原文件），并重建数字谱、重排谱面；未保存的脚本改动会先保存'
                  : '把补唱名写进 score.jp 的 L: 行（先备份原文件），并重建数字谱、重排谱面；未保存的脚本改动会先保存')
              : '把按当前词行状态配好的唱词写进 score.jp 的 L: 行（先备份原文件），并重建数字谱、重排谱面；未保存的脚本改动会先保存'}
            onclick={() => {
              toolsOpen = false;
              requestFreeze('freeze');
            }}
          >
            {busy === 'freeze' ? '固化中…' : '固化'}
          </button>
          <button
            class="btn btn-secondary"
            type="button"
            disabled={Boolean(busy) || loading || Boolean(loadError)}
            title="删掉 score.jp 里的 L: 歌词行与注音小字（先备份原文件），回到现场配词，并重建数字谱、重排谱面"
            onclick={() => {
              toolsOpen = false;
              requestFreeze('unfreeze');
            }}
          >
            {busy === 'unfreeze' ? '解除中…' : '解除'}
          </button>
        </div>
      </div>
      <div class="script-tools-footer">
        <button
          class="btn btn-secondary"
          type="button"
          disabled={!dirty || Boolean(busy) || loading || Boolean(loadError)}
          title="把编辑框恢复为盘上 score.jp 的内容，丢弃未保存的改动"
          onclick={() => {
            toolsOpen = false;
            resetDraft();
          }}
        >
          恢复文件内容
        </button>
      </div>
    </div>
  {/if}

  {#if loading}
    <div class="state-box loading">
      <div class="spinner" aria-hidden="true"></div>
      <p>正在读取 score.jp…</p>
    </div>
  {:else if loadError}
    <div class="state-box error">
      <p>读取脚本失败</p>
      <span class="state-detail">{loadError}</span>
      <div class="button-row">
        <button class="btn btn-secondary" type="button" onclick={() => void loadSource()}>重试</button>
      </div>
    </div>
  {:else}
    {#if pendingAction}
      <div class="freeze-confirm" role="alertdialog" aria-label="确认谱面编辑操作">
        <div class="freeze-confirm-text">
          {#if pendingAction === 'freeze'}
            {#if solfa}
              把「{group}」的补唱名{withLyrics && hasLrc ? '与唱词' : ''}写进 score.jp？
              <span class="freeze-confirm-note">
                会先备份原文件；按当前草稿的空槽补十二音唱名（已有唱词不动），已有 L: 行会先剥掉再重写，随后重建数字谱并重排谱面。
              </span>
            {:else}
              把「{group}」这次配好的唱词写进 score.jp？
              <span class="freeze-confirm-note">
                会先备份原文件；已有 L: 行会先剥掉再按当前词行状态和配词开关重写，随后重建数字谱并重排谱面。
              </span>
            {/if}
          {:else if pendingAction === 'unfreeze'}
            删掉「{group}」score.jp 里的 L: 歌词行与注音小字？
            <span class="freeze-confirm-note">
              会先备份原文件；词行状态表保留，之后预览恢复现场配词，并重建数字谱、重排谱面。
            </span>
          {:else if pendingAction === 'kana'}
            用 UniDic 重写「{song.name}」的 kana.lab？
            <span class="freeze-confirm-note">
              会覆盖现有 kana.lab，人工改过的读音会丢失（想保留先自己备份）；只写 kana.lab，score.jp 与 .lrc 不动。
            </span>
          {:else if pendingAction === 'kanaOff'}
            删掉「{song.name}」的 kana.lab（汉字读音底稿）？
            <span class="freeze-confirm-note">
              会先备份成 kana.lab.bak-时间戳；删完现场配词回到汉字成槽、不挂读音小字。.lrc 行内自带括号注音的歌不受影响；谱面上已固化的假名与小字要用「解除」撤掉，score.jp 一个字不动。
            </span>
          {:else}
            把「{group}」整首谱移 {octave > 0 ? `+${octave}` : octave} 个八度？
            <span class="freeze-confirm-note">
              只改音符的八度点（, / '），节奏、歌词与标题不变；会先备份 score.jp，再重建数字谱并重排谱面。
            </span>
          {/if}
          {#if dirty}
            <span class="freeze-confirm-warn">左侧有未保存的脚本改动，会先保存 score.jp 再执行。</span>
          {/if}
        </div>
        <div class="freeze-confirm-actions">
          <button
            class="btn btn-primary"
            type="button"
            disabled={Boolean(busy)}
            onclick={() =>
              void (pendingAction === 'octave'
                ? runOctaveApply()
                : pendingAction === 'kana'
                  ? runKanaGenerate(true)
                  : pendingAction === 'kanaOff'
                    ? runKanaOff()
                    : runFreeze())}
          >
            {pendingAction === 'freeze'
              ? '确认固化'
              : pendingAction === 'unfreeze'
                ? '确认解除'
                : pendingAction === 'kana'
                  ? '确认重写'
                  : pendingAction === 'kanaOff'
                    ? '确认关掉注音'
                    : `确认移八度`}
          </button>
          <button class="btn btn-secondary" type="button" onclick={() => (pendingAction = '')}>取消</button>
        </div>
      </div>
    {/if}

    {#if chordPrompt}
      <div class="freeze-confirm chord-confirm" role="alertdialog" aria-label="确认和弦操作">
        <div class="freeze-confirm-text">
          {#if chordPrompt === 'switchLab'}
            这份谱面里没有和弦，但这首歌有 chord.lab。现在按 chord.lab 挂上？
            <span class="freeze-confirm-note">
              只改这次预览，score.jp 一个字不动；按本曲 chord.lab 重新挂上和弦，不会写回脚本。
            </span>
          {:else}
            {chordGenerateReason}现在现场跑一遍和弦模型（Tsumugi-Chords）？
            <span class="freeze-confirm-note">
              只写这首歌的 chord.lab（旧件会先备份），score.jp 一个字不动；GPU 十几秒，纯 CPU 约曲长的 26%。
            </span>
          {/if}
          {#if dirty}
            <span class="freeze-confirm-warn">左侧有未保存的脚本改动；和弦预览和补跑都不会改动它们。</span>
          {/if}
        </div>
        <div class="freeze-confirm-actions">
          <button
            class="btn btn-primary"
            type="button"
            disabled={Boolean(busy)}
            onclick={() => (chordPrompt === 'switchLab' ? confirmChordSwitch() : void runChordGenerate())}
          >
            {chordPrompt === 'switchLab' ? '按 chord.lab 挂上' : '跑和弦模型'}
          </button>
          <button class="btn btn-secondary" type="button" disabled={Boolean(busy)} onclick={cancelChordPrompt}>
            取消
          </button>
        </div>
      </div>
    {/if}

    {#if lyricOpen}
      <LyricLinesPanel
        {song}
        {group}
        hasFrozen={hasFrozenLyrics}
        locateTarget={panelLocateTarget}
        onChanged={recompileNow}
        onSaved={notifySaved}
        onSlotLocate={onPanelSlotLocate}
        onRowsState={onLyricPanelRowsState}
      />
    {/if}

    {#if layoutOpen}
      <section class="layout-panel" aria-label="排版调整">
        <div class="layout-head">
          <div class="layout-head-main">
            <span class="layout-title">排版调整</span>
            <span class="layout-sub">改动写入草稿顶部的 @page / @set，保存后保留</span>
          </div>
          <button class="btn btn-secondary btn-small" type="button" onclick={() => (layoutOpen = false)}>关闭</button>
        </div>
        <div class="layout-grid">
          <label class="layout-ctl">
            <span class="layout-label">行距 <span class="layout-key">gap</span></span>
            <input
              type="range"
              min="0.8"
              max="2.2"
              step="0.05"
              value={layoutVals.gap}
              oninput={(event) => setLayoutValue('gap', Number(event.currentTarget.value))}
            />
            <span class="layout-val">{layoutVals.gap.toFixed(2)}em</span>
          </label>
          <label class="layout-ctl">
            <span class="layout-label">最小行距 <span class="layout-key">minGap</span></span>
            <input
              type="range"
              min="0.2"
              max="1.6"
              step="0.05"
              value={layoutVals.minGap}
              oninput={(event) => setLayoutValue('minGap', Number(event.currentTarget.value))}
            />
            <span class="layout-val">{layoutVals.minGap.toFixed(2)}em</span>
          </label>
          <label class="layout-ctl">
            <span class="layout-label">基准字号 <span class="layout-key">fontsize</span></span>
            <input
              type="range"
              min="0.8"
              max="1.5"
              step="0.05"
              value={layoutVals.fontsize}
              oninput={(event) => setLayoutValue('fontsize', Number(event.currentTarget.value))}
            />
            <span class="layout-val">{layoutVals.fontsize.toFixed(2)}em</span>
          </label>
          <label class="layout-ctl">
            <span class="layout-label">左右边距</span>
            <input
              type="range"
              min="16"
              max="80"
              step="2"
              value={layoutVals.margin}
              oninput={(event) => setLayoutValue('margin', Number(event.currentTarget.value))}
            />
            <span class="layout-val">{layoutVals.margin}px</span>
          </label>
          <label class="layout-ctl">
            <span class="layout-label">上边距 <span class="layout-key">top</span></span>
            <input
              type="range"
              min="16"
              max="96"
              step="1"
              value={layoutVals.top}
              oninput={(event) => setLayoutValue('top', Number(event.currentTarget.value))}
            />
            <span class="layout-val">{layoutVals.top}px</span>
          </label>
          <label class="layout-ctl">
            <span class="layout-label">下边距 <span class="layout-key">bottom</span></span>
            <input
              type="range"
              min="16"
              max="96"
              step="1"
              value={layoutVals.bottom}
              oninput={(event) => setLayoutValue('bottom', Number(event.currentTarget.value))}
            />
            <span class="layout-val">{layoutVals.bottom}px</span>
          </label>
        </div>
        <div class="layout-selects">
          <label class="layout-select">
            <span class="layout-label">页码 <span class="layout-key">numbering</span></span>
            <select
              value={layoutVals.numbering}
              onchange={(event) =>
                setLayoutValue('numbering', event.currentTarget.value as LayoutValues['numbering'])}
            >
              <option value="">不显示</option>
              <option value="1">1</option>
              <option value="1/1">1/n</option>
            </select>
          </label>
          <label class="layout-select">
            <span class="layout-label">行首小节号 <span class="layout-key">barNumbering</span></span>
            <select
              value={layoutVals.bar}
              onchange={(event) => setLayoutValue('bar', event.currentTarget.value as LayoutValues['bar'])}
            >
              <option value="">不显示</option>
              <option value="1">1</option>
            </select>
          </label>
          <label class="layout-select">
            <span class="layout-label">行末撑满 <span class="layout-key">fillRatio</span></span>
            <select
              value={String(layoutVals.fill)}
              onchange={(event) => setLayoutValue('fill', Number(event.currentTarget.value))}
            >
              <option value="0.5">默认（0.5）</option>
              <option value="1">从不撑满（1）</option>
              <option value="-1">总是撑满（-1）</option>
            </select>
          </label>
        </div>
        <div class="layout-foot">
          <span class="layout-note">预览分页仍由预览头「分页」开关控制</span>
          <button
            class="btn btn-secondary btn-small"
            type="button"
            disabled={!layoutTouched || Boolean(busy)}
            title="把版面参数还原成打开面板时的内容"
            onclick={resetLayout}
          >
            还原排版
          </button>
        </div>
      </section>
    {/if}

    <div
      class="script-editor-grid"
      bind:this={gridEl}
      style={`--editor-split-a: ${splitRatio}fr; --editor-split-b: ${1 - splitRatio}fr`}
    >
      <div class="script-pane">
        <div class="script-pane-head">
          <span class="script-file-name">score.jp</span>
          <span class="script-count">{lineCount} 行 · {charCount} 字</span>
        </div>
        <div class="script-edit-surface">
          <pre class="script-highlight" aria-hidden="true" bind:this={highlightEl}>{@html highlightedDraft}</pre>
          <textarea
            class="script-textarea"
            spellcheck="false"
            autocomplete="off"
            autocapitalize="off"
            wrap="off"
            aria-label="score.jp 脚本内容"
            bind:this={textareaEl}
            value={draft}
            oninput={(event) => {
              draft = event.currentTarget.value;
              if (draft !== compiledSource) {
                previewMap = null;
                previewNotes = [];
                locatedSp = null;
                locatedLyricBox = null;
              }
              onDraftInput();
            }}
            onclick={scheduleLocateFromSelection}
            onkeyup={scheduleLocateFromSelection}
            onselect={scheduleLocateFromSelection}
            onscroll={syncEditorScroll}
            onkeydown={onEditorKeyDown}
          ></textarea>
        </div>
        {#if compileError}
          <div class="script-diagnostics is-error-only" aria-label="编译错误">
            <div class="script-diag script-diag-error" role="alert">
              <span class="script-diag-title">编译失败</span>
              <span class="script-diag-text">{compileError}</span>
            </div>
          </div>
        {:else if diagItemCount > 0}
          <div class="script-diagnostics" aria-label="和弦与排版提示">
            <button
              class="script-diag-toggle"
              type="button"
              aria-expanded={diagOpen}
              aria-controls="script-diag-body"
              title={diagOpen ? '收起和弦摘要与排版 / 配词提示' : '展开查看和弦摘要与排版 / 配词提示'}
              onclick={() => (diagOpen = !diagOpen)}
            >
              <span class="script-diag-caret" aria-hidden="true">{diagOpen ? '▾' : '▸'}</span>
              <span class="script-diag-toggle-title">{diagTitle}</span>
              <span class="script-diag-count">{diagItemCount} 项</span>
            </button>
            {#if diagOpen}
              <div class="script-diag-body" id="script-diag-body">
                {#if chordSummary && !compileLoading}
                  <div
                    class="script-diag script-chord-note"
                    class:is-warn={Boolean(chordsReport && chordsReport.ok === false)}
                    role="status"
                  >
                    {chordSummary}
                  </div>
                {/if}
                {#if previewWarningItems.length > 0 && !compileLoading}
                  <div class="script-diag warn-box" role="status">
                    <span class="warn-title">排版与配词提示</span>
                    <span class="warn-list">
                      {#each previewWarningItems as warning, index (index)}
                        {#if warning.sp}
                          <button
                            type="button"
                            class="script-diag-jump"
                            title="点击定位到脚本对应位置"
                            onclick={() => jumpToDiagnostic(warning.sp!)}
                          >{warning.text}</button>
                        {:else}
                          <span class="script-diag-plain">{warning.text}</span>
                        {/if}
                      {/each}
                    </span>
                  </div>
                {/if}
              </div>
            {/if}
          </div>
        {/if}
        <div class="script-shortcuts">
          <div class="script-shortcut-slot" role="status" aria-live="polite" title={shortcutText}>
            {#key shortcutText}
              <span
                class="script-shortcut-line"
                class:is-message={Boolean(actionMessage)}
                in:fly={{ y: 10, duration: 220 }}
                out:fly={{ y: -10, duration: 160 }}
              >{shortcutText}</span>
            {/key}
          </div>
        </div>
      </div>

      <div
        class="script-splitter"
        class:dragging={splitDrag}
        role="separator"
        aria-orientation="vertical"
        aria-label="调整编辑区与预览区宽度"
        title="左右拖动调整编辑 / 预览宽度，双击恢复默认"
        onpointerdown={startSplitDrag}
        ondblclick={resetSplit}
      ></div>

      <div class="script-preview">
        <div class="script-preview-head">
          <div class="script-preview-tabs" role="tablist" aria-label="预览谱面切换">
            <button
              class="script-preview-tab"
              class:active={previewSheet === 'jianpu'}
              type="button"
              role="tab"
              aria-selected={previewSheet === 'jianpu'}
              title="实时预览草稿的简谱排版"
              onclick={() => setPreviewSheet('jianpu')}
            >
              简谱
            </button>
            <button
              class="script-preview-tab"
              class:active={previewSheet === 'staff'}
              type="button"
              role="tab"
              aria-selected={previewSheet === 'staff'}
              title="把同一份草稿实时排成五线谱"
              onclick={() => setPreviewSheet('staff')}
            >
              五线谱
            </button>
          </div>
          {#if previewSheet === 'jianpu'}
            <button
              class="script-preview-option"
              class:active={previewPaginate}
              type="button"
              aria-pressed={previewPaginate}
              title={previewPaginate ? '按 A4 分页预览（点击改为连续长页）' : '连续长页预览（点击改为按 A4 分页）'}
              onclick={() => (previewPaginate = !previewPaginate)}
            >
              <span class="script-preview-option-box" aria-hidden="true">{previewPaginate ? '✓' : ''}</span>
              分页
            </button>
          {/if}
          <span class="script-preview-note">
            {withLyrics ? '配词：开' : '配词：关'}{#if canSolfa} · 补唱名：{solfa ? '开' : '关'}{/if} · 和弦：{chord === 'off' ? '不显示' : chord === 'disk' ? '盘上原样' : '按 chord.lab 现挂'} · 八度 {octave > 0 ? `+${octave}` : octave} · 草稿编译，保存前不写盘；底部试听在保存后使用新脚本
          </span>
          <button
            class="script-preview-big"
            type="button"
            disabled={!canOpenPreviewBig}
            title={previewSheet === 'staff'
              ? '全屏查看当前五线谱预览（缩放、拖动平移与播放控制，Esc 关闭）'
              : '全屏查看当前简谱预览（← / → 翻页、缩放与拖动平移，Esc 关闭）'}
            onclick={openPreviewBigView}
          >
            <span aria-hidden="true">⛶</span>
            大图
          </button>
        </div>
        {#if previewSheet === 'staff'}
          {#if staffLoading && !hasStaffContent}
            <div class="state-box loading">
              <div class="spinner" aria-hidden="true"></div>
              <p>正在生成五线谱…</p>
            </div>
          {:else if staffError}
            <div class="state-box error">
              <p>五线谱生成失败</p>
              <span class="state-detail">{staffError}</span>
              <div class="button-row">
                <button class="btn btn-secondary" type="button" onclick={retryStaffPreview}>重试</button>
              </div>
            </div>
          {:else if hasStaffContent}
            {#if staffLoading}
              <div class="staff-loading">正在重新生成五线谱…</div>
            {/if}
            {#if staffWarnings.length > 0 && !staffLoading}
              <div class="warn-box" role="status">
                <span class="warn-title">排版提示</span>
                <span>{staffWarnings.join('；')}</span>
              </div>
            {/if}
            <div class="sheet-scroll script-preview-scroll" bind:this={previewScrollEl}>
              <div class="staff-paper script-preview-staff" class:staff-dim={staffLoading}>
                {#if staffMeta?.svgPages?.length}
                  <StaffSvgPreview
                    svgPages={staffMeta.svgPages}
                    pageSizes={staffMeta.pageSizes ?? []}
                    boxes={staffMeta.boxes ?? []}
                    song={song.name}
                    group={group}
                    notes={previewNotes}
                    locateSp={locatedSp}
                    onNoteClick={onStaffNoteClick}
                  />
                {:else}
                  <StaffPreview
                    abc={staffAbc}
                    song={song.name}
                    group={group}
                    staffMap={staffMeta?.map}
                    notes={previewNotes}
                    locateSp={locatedSp}
                    onNoteClick={onStaffNoteClick}
                  />
                {/if}
              </div>
            </div>
          {:else}
            <div class="state-box">没有可显示的五线谱。</div>
          {/if}
        {:else if pageSvgs.length > 0}
          <div class="sheet-scroll script-preview-scroll" bind:this={previewScrollEl}>
            <div class="jianpu-pages" class:live-dim={compileLoading || Boolean(compileError)}>
              {#each pageSvgs as svg, index (index)}
                <div
                  class="live-sheet-page script-preview-page"
                  class:clickable={Boolean(previewMap?.items?.length) && !compileLoading && !compileError}
                  bind:this={previewPageEls[index]}
                  title={previewMap?.items?.length ? '点击谱面定位脚本与播放位置（播放中会跳播，暂停时不自动播放）' : `预览第 ${index + 1} 页`}
                >
                  {@html svg}
                  {#each previewActiveBoxes.get(index) ?? [] as box}
                    <div class="live-hl play" style={overlayStyle(box, index)} aria-hidden="true"></div>
                  {/each}
                  {#if previewLocateBox && previewLocateBox.pg === index}
                    <div
                      class="live-hl locate"
                      style={overlayStyle(
                        {
                          x: previewLocateBox.x - 2.5,
                          y: previewLocateBox.y - 2,
                          w: previewLocateBox.w + 5,
                          h: previewLocateBox.h + 4,
                        },
                        index,
                      )}
                      aria-hidden="true"
                    ></div>
                  {/if}
                  {#if locatedLyricBox && locatedLyricBox.pg === index}
                    <div
                      class="live-hl locate lyric-locate"
                      style={overlayStyle(
                        {
                          x: locatedLyricBox.x - 4,
                          y: locatedLyricBox.y - 3,
                          w: locatedLyricBox.w + 8,
                          h: locatedLyricBox.h + 6,
                        },
                        index,
                      )}
                      aria-hidden="true"
                    ></div>
                  {/if}
                </div>
              {/each}
            </div>
          </div>
        {:else if compileLoading}
          <div class="state-box loading">
            <div class="spinner" aria-hidden="true"></div>
            <p>正在编译草稿预览…</p>
          </div>
        {:else if compileError}
          <div class="state-box error">
            <p>编译失败</p>
            <span class="state-detail">错误详情见左侧编辑区下方</span>
          </div>
        {:else}
          <div class="state-box">还没有可显示的预览。</div>
        {/if}
      </div>
    </div>

    {#if actionError}
      <div class="editor-status is-error" role="alert" aria-live="polite">
        {actionError}
      </div>
    {/if}

    {/if}

  {#if contextMenu}
    <div
      class="script-context-menu"
      role="menu"
      aria-label="脚本编辑右键菜单"
      style={`left:${contextMenu.x}px;top:${contextMenu.y}px`}
      bind:this={menuEl}
    >
      {#if contextMenu.inTextarea}
        <button
          class="script-context-item"
          type="button"
          role="menuitem"
          disabled={!menuHasSelection}
          onclick={() => void cutMenuSelection()}
        >
          <span>剪切</span><span class="script-context-shortcut">Ctrl+X</span>
        </button>
        <button
          class="script-context-item"
          type="button"
          role="menuitem"
          disabled={!menuHasSelection}
          onclick={() => void copyMenuSelection()}
        >
          <span>复制</span><span class="script-context-shortcut">Ctrl+C</span>
        </button>
        <button
          class="script-context-item"
          type="button"
          role="menuitem"
          onclick={() => void pasteIntoEditor()}
        >
          <span>粘贴</span><span class="script-context-shortcut">Ctrl+V</span>
        </button>
        <button
          class="script-context-item"
          type="button"
          role="menuitem"
          onclick={selectAllScript}
        >
          <span>全选</span><span class="script-context-shortcut">Ctrl+A</span>
        </button>
        {#if menuHasSelection}
          <div class="script-context-divider" role="separator"></div>
          <button
            class="script-context-item"
            type="button"
            role="menuitem"
            disabled={selectionOctaveBusy}
            title="只改选中文本覆盖到的音符，不写盘；保存后生效"
            onclick={() => void shiftSelectionOctave(-1)}
          >
            <span>{selectionOctaveBusy ? '处理中…' : '选区降低八度'}</span>
          </button>
          <button
            class="script-context-item"
            type="button"
            role="menuitem"
            disabled={selectionOctaveBusy}
            title="只改选中文本覆盖到的音符，不写盘；保存后生效"
            onclick={() => void shiftSelectionOctave(1)}
          >
            <span>{selectionOctaveBusy ? '处理中…' : '选区升高八度'}</span>
          </button>
          <div class="script-context-divider" role="separator"></div>
          <button
            class="script-context-item is-primary"
            type="button"
            role="menuitem"
            disabled={portableDisabled}
            title="把当前草稿里的标注短名（@chord / @sec / @mod / @ruby）逐字翻回内置 @text 写法并复制，直接粘进 jpFun 在线编辑器；不配词、不编译、不写盘，草稿本身不改"
            onclick={copyPortableFromMenu}
          >
            <span>{portableBusy ? '翻译中…' : '复制为可粘贴脚本'}</span>
          </button>
        {/if}
      {/if}
    </div>
  {/if}
</section>

{#if previewBigOpen && previewBigItems.length > 0}
  <BigViewer
    items={previewBigItems}
    initialIndex={0}
    title={song.title}
    subtitle={`${group} · ${previewBigKind === 'staff' ? '五线谱预览' : '简谱预览'}${dirty ? ' · 草稿' : ''}`}
    songName={song.name}
    onClose={() => (previewBigOpen = false)}
  />
{/if}
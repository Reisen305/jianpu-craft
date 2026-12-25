<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import {
    fixLyricAudio,
    getAudioScanStatus,
    importLyricLinesFromL,
    loadLyricLines,
    startAudioScan,
    updateLyricLines,
    type LyricAudioRow,
    type LyricAudioSummary,
    type LyricLineMode,
    type LyricLinesRequest,
    type LyricModeEntry,
    type LyricRow,
    type SongDetail,
  } from './api';
  import { errorMessage, formatDuration } from './format';

  let {
    song,
    group,
    hasFrozen,
    locateTarget = null,
    onChanged,
    onSaved,
    onSlotLocate,
    onRowsState,
  }: {
    song: SongDetail;
    group: string;
    hasFrozen: boolean;
    /** 谱面点击后从父组件传来的「定位到某句某槽」请求 */
    locateTarget?: { rowKey: string; slotIndex: number; nonce: number } | null;
    onChanged?: () => void | Promise<void>;
    onSaved?: () => void | Promise<void>;
    /** 光标落在词行面板某个槽上 / 点击槽时，让谱面定位到对应唱词 */
    onSlotLocate?: (target: { rowKey: string; slotIndex: number }) => void;
    /** 把当前词行与状态表同步给父组件，用来把谱面唱词框对到面板槽上 */
    onRowsState?: (rows: LyricRow[], modes: Record<string, LyricModeEntry>) => void;
  } = $props();

  let loading = $state(true);
  let error = $state('');
  let rows = $state<LyricRow[]>([]);
  let modes = $state<Record<string, LyricModeEntry>>({});
  let lrcName = $state('');
  let audio = $state<LyricAudioSummary | null>(null);
  let audioLines = $state(false);
  let audioStale = $state(false);
  let audioScanning = $state(false);
  let audioProgress = $state('');
  let busyKey = $state('');
  let busyAction = $state<'' | 'import' | 'clear' | 'fix' | 'scan'>('');
  let message = $state('');
  let messageError = $state(false);
  let pendingConfirm = $state<'' | 'import' | 'clear' | 'fixUniform' | 'fixLines'>('');
  let scanTimer: ReturnType<typeof setTimeout> | null = null;
  let destroyed = false;
  let tableWrapEl = $state<HTMLDivElement | null>(null);
  let rowEls: Record<string, HTMLDivElement | undefined> = {};
  let slotInputs: Record<string, HTMLInputElement | undefined> = {};
  let activeRowKey = $state('');
  let activeSlotIndex = $state(-1);
  let lastLocateNonce = 0;
  let suppressSlotEmit = false;

  const SLOT_TOKEN_RE = /\{(?:[^}\\]|\\.)*\}/g;

  function slotTokenSpan(text: string, index: number): { start: number; end: number } | null {
    let n = 0;
    for (const m of text.matchAll(SLOT_TOKEN_RE)) {
      if (n === index) {
        const start = m.index ?? 0;
        return { start, end: start + m[0].length };
      }
      n += 1;
    }
    return null;
  }

  function slotIndexAtCaret(text: string, caret: number): number {
    let best = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    let n = 0;
    for (const m of text.matchAll(SLOT_TOKEN_RE)) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      const dist = caret < start ? start - caret : caret > end ? caret - end : 0;
      if (dist < bestDist) {
        bestDist = dist;
        best = n;
      }
      n += 1;
    }
    return best;
  }

  function emitSlotFromInput(row: LyricRow, event: Event): void {
    if (suppressSlotEmit) return;
    const input = event.currentTarget as HTMLInputElement;
    const idx = slotIndexAtCaret(input.value, input.selectionStart ?? 0);
    if (idx === activeSlotIndex && activeRowKey === row.key && event.type === 'keyup') return;
    activeRowKey = row.key;
    activeSlotIndex = idx;
    onSlotLocate?.({ rowKey: row.key, slotIndex: idx });
  }

  function focusRowSlot(rowKey: string, slotIndex: number): void {
    const rowEl = rowEls[rowKey];
    const wrap = tableWrapEl;
    if (rowEl && wrap) {
      const rr = rowEl.getBoundingClientRect();
      const wr = wrap.getBoundingClientRect();
      if (rr.top < wr.top + 4 || rr.bottom > wr.bottom - 4) {
        wrap.scrollTop += rr.top + rr.height / 2 - (wr.top + wrap.clientHeight / 2);
      }
    }
    const input = slotInputs[rowKey];
    if (!input) return;
    const span = slotTokenSpan(input.value, slotIndex);
    if (!span) return;
    suppressSlotEmit = true;
    try {
      input.focus({ preventScroll: true });
      input.setSelectionRange(span.start, span.end);
      const ratio = span.start / Math.max(1, input.value.length);
      input.scrollLeft = Math.max(0, ratio * input.scrollWidth - input.clientWidth * 0.35);
    } finally {
      suppressSlotEmit = false;
    }
  }

  const effectiveNos = $derived.by(() => {
    let n = 0;
    return rows.map((row) => (modes[row.key]?.mode === 'skip' ? null : (n += 1)));
  });

  const customStats = $derived.by(() => {
    const list = Object.values(modes);
    const skip = list.filter((entry) => entry?.mode === 'skip').length;
    const fixed = list.filter((entry) => entry?.mode === 'fixed').length;
    return { skip, fixed, total: skip + fixed };
  });

  const audioSummary = $derived.by(() => {
    const A = audio;
    if (!A) return '⏱ 未跑音频裁判，差值列为空';
    if (!A.ok) return `⏱ 裁判没出数${A.reason ? `：${A.reason}` : ''}`;
    if (audioStale) return '⏱ 差值已旧（之后改过 .lrc、谱面或跳过状态）';
    return `⏱ ${A.verdict ?? '已有音频裁判'}`;
  });

  const usableCount = $derived(rows.filter((row) => row.audio?.usable).length);
  const hasShift = $derived(typeof audio?.shift === 'number' && Number.isFinite(audio.shift));
  const fixBlocked = $derived(
    !audio?.ok
      ? '先跑「音频裁判」才有数可修'
      : audioStale
        ? '差值是旧的（.lrc、谱面或跳过状态又改过）：先重跑「音频裁判」再修'
        : '',
  );
  const uniformReady = $derived(Boolean(audio?.ok && !audioStale && hasShift));
  const linesReady = $derived(Boolean(audio?.ok && !audioStale && audioLines && usableCount > 0));
  const uniformWhy = $derived(
    fixBlocked ||
      (hasShift
        ? ''
        : `这份裁判没给整体偏移（${audio?.verdict ?? audio?.reason ?? '未知'}）：用「局部分句」逐行修`),
  );
  const linesWhy = $derived(
    fixBlocked ||
      (!audioLines
        ? '逐行明细不在了：重跑「音频裁判」'
        : usableCount > 0
          ? ''
          : '没有过门且认上的行，无从逐行修'),
  );
  const judgeMissing = $derived.by(() => {
    const miss: string[] = [];
    if (!song.lyrics?.lrc) miss.push('.lrc 歌词');
    if (!song.groups?.['固定调简谱']) miss.push('「固定调简谱」谱组');
    if (!song.audioSource?.exists) miss.push('可用的源音频');
    return miss;
  });
  const judgeTitle = $derived.by(() => {
    if (judgeMissing.length > 0) return `音频裁判跑不了，还缺：${judgeMissing.join('、')}`;
    const last = !audio
      ? '这一首还没跑过音频裁判'
      : !audio.ok
        ? `上次没出数：${audio.reason ?? '未知原因'}`
        : `上次：${audioSummary.replace(/^⏱\s*/, '')}`;
    const stale = audio?.ok && audioStale ? '；跑完之后 .lrc、谱面或跳过状态又改过，现在这份数字是旧的' : '';
    return `${last}${stale}。只重算这一首（TIFA 强制对齐，约几十秒），不改产物、谱面与歌词；每句差值在下方 ⏱ 列显示`;
  });

  function slotsToText(slots: string[] | undefined): string {
    return (slots ?? [])
      .map((slot) => `{${String(slot).replace(/[\\}]/g, (c) => `\\${c}`)}}`)
      .join(' ');
  }

  function slotsFromText(text: string): string[] {
    const s = String(text ?? '');
    if (s.includes('{')) {
      return [...s.matchAll(/\{((?:[^}\\]|\\.)*)\}/g)].map((m) =>
        (m[1] ?? '').replace(/\\([\\}])/g, '$1'),
      );
    }
    const t = s.trim();
    if (!t) return [];
    const parts = t.split(/\s+/);
    return parts.length > 1 ? parts : [...t];
  }

  function computeSkipStale(): boolean {
    const A = audio;
    if (!A?.ok || group !== '固定调简谱') return false;
    const cur = new Set(
      Object.entries(modes)
        .filter(([, entry]) => entry?.mode === 'skip')
        .map(([key]) => key),
    );
    const rec = A.skipped;
    if (!Array.isArray(rec)) return cur.size > 0;
    return rec.length !== cur.size || rec.some((key) => typeof key === 'string' && !cur.has(key));
  }

  function deltaInfo(a: LyricAudioRow | null | undefined, mode: LyricLineMode) {
    if (mode === 'skip') {
      return { text: '—', cls: 'raw', title: '这句选了「跳过」：不唱，裁判不量它' };
    }
    if (!a || typeof a.delta !== 'number') {
      return {
        text: '—',
        cls: 'raw',
        title: '这一行没有音频实测：没跑过裁判，或对齐器没在这句里认到字',
      };
    }
    const d = a.delta;
    const cls = !a.usable ? 'raw' : Math.abs(d) > 1 ? 'bad' : Math.abs(d) > 0.35 ? 'warn' : 'good';
    const num = `${d >= 0 ? '+' : ''}${d.toFixed(2)}`;
    let tip = `差 ${num} s`;
    if (a.usable) tip += '，计入整首判定';
    else if (a.why) tip += `，不计入：${a.why}`;
    if (typeof a.audio === 'number') tip += ` · 录音开口 ${a.audio.toFixed(2)} s`;
    if (typeof a.stamp === 'number') tip += ` · .lrc 戳 ${a.stamp.toFixed(2)} s`;
    return { text: num, cls, title: tip };
  }

  async function load(): Promise<void> {
    loading = true;
    error = '';
    try {
      const data = await loadLyricLines(song.name, group);
      if (data.error) throw new Error(data.error);
      rows = data.rows ?? [];
      modes = data.modes ?? {};
      lrcName = data.lrc ?? '';
      audio = data.audio ?? null;
      audioLines = Boolean(data.audioLines);
      audioStale = Boolean(data.audioStale);
    } catch (e) {
      rows = [];
      modes = {};
      audio = null;
      audioLines = false;
      audioStale = false;
      error = errorMessage(e);
    } finally {
      loading = false;
    }
  }

  async function applyMode(
    row: LyricRow,
    nextMode: LyricLineMode,
    slots?: string[],
    select?: HTMLSelectElement,
    prevMode?: LyricLineMode,
  ): Promise<boolean> {
    busyKey = row.key;
    message = '';
    messageError = false;
    const body: LyricLinesRequest = {
      path: `${song.name}/${group}`,
      op: nextMode === 'auto' ? 'unset' : 'set',
      key: row.key,
    };
    if (nextMode !== 'auto') body.mode = nextMode;
    if (nextMode === 'fixed') {
      const list = slots ?? row.slots ?? [];
      body.slots = list;
      if (Array.isArray(row.weights) && row.weights.length === list.length) body.weights = row.weights;
      if (Array.isArray(row.stretch) && row.stretch.length === list.length) body.stretch = row.stretch;
      if (Array.isArray(row.ruby) && row.ruby.length === list.length) body.ruby = row.ruby;
    }
    try {
      const res = await updateLyricLines(body);
      modes = res.modes ?? {};
      if (computeSkipStale()) audioStale = true;
      await onChanged?.();
      return true;
    } catch (e) {
      if (select && prevMode) select.value = prevMode;
      messageError = true;
      message = `词行状态没写上：${errorMessage(e)}`;
      return false;
    } finally {
      busyKey = '';
    }
  }

  async function onModeChange(row: LyricRow, event: Event): Promise<void> {
    const select = event.currentTarget as HTMLSelectElement;
    const nextMode = select.value as LyricLineMode;
    const prevMode = modes[row.key]?.mode ?? 'auto';
    if (nextMode === prevMode) return;
    if (nextMode === 'fixed') {
      const wrap = select.closest('.ly-row');
      const input = wrap?.querySelector<HTMLInputElement>('.ly-slots');
      const slots = slotsFromText(input?.value ?? slotsToText(row.slots ?? []));
      if (slots.length === 0) {
        select.value = prevMode;
        message = '这句没有可固定的槽（清洗后是空行），先用「跳过」。';
        messageError = false;
        return;
      }
      await applyMode(row, 'fixed', slots, select, prevMode);
    } else {
      await applyMode(row, nextMode, undefined, select, prevMode);
    }
  }

  async function onSlotsChange(row: LyricRow, event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const prevEntry = modes[row.key];
    const prevSlots =
      prevEntry?.mode === 'fixed' && Array.isArray(prevEntry.slots)
        ? prevEntry.slots
        : (row.slots ?? []);
    const prevText = slotsToText(prevSlots);
    const slots = slotsFromText(input.value);
    if (slots.length === 0) {
      const ok = await applyMode(row, 'auto');
      if (ok) {
        message = '槽全空了，这句已退回「自动」。';
        messageError = false;
      } else {
        input.value = prevText;
      }
      return;
    }
    const ok = await applyMode(row, 'fixed', slots);
    if (!ok) input.value = prevText;
  }

  async function confirmImport(): Promise<void> {
    if (busyAction) return;
    busyAction = 'import';
    pendingConfirm = '';
    message = '正在从 L: 反解…';
    messageError = false;
    try {
      const res = await importLyricLinesFromL(song.name, group);
      if (res.modes) modes = res.modes;
      if (computeSkipStale()) audioStale = true;
      message =
        `已反解 ${res.lines ?? 0} 句（一槽多字 ${res.mergedSlots ?? 0} 处，` +
        `对不上的槽 ${res.unaligned ?? 0} 个，不唱 ${res.skipped ?? 0} 句）写进 .lyric-lines.json。` +
        '改完点「固化」写进谱面。';
      await onChanged?.();
    } catch (e) {
      messageError = true;
      message = `反解失败：${errorMessage(e)}`;
    } finally {
      busyAction = '';
    }
  }

  async function confirmClear(): Promise<void> {
    if (busyAction) return;
    busyAction = 'clear';
    pendingConfirm = '';
    message = '正在清空人工词行状态…';
    messageError = false;
    try {
      const res = await updateLyricLines({ path: `${song.name}/${group}`, op: 'clear' });
      modes = res.modes ?? {};
      if (computeSkipStale()) audioStale = true;
      message = '已清掉这一组人工定过的词行状态，全部回到自动配词。';
      await onChanged?.();
    } catch (e) {
      messageError = true;
      message = `清空失败：${errorMessage(e)}`;
    } finally {
      busyAction = '';
    }
  }

  function askConfirm(kind: 'import' | 'clear' | 'fixUniform' | 'fixLines'): void {
    pendingConfirm = kind;
    message = '';
    messageError = false;
  }

  async function confirmAudioFix(mode: 'uniform' | 'lines'): Promise<void> {
    if (busyAction) return;
    busyAction = 'fix';
    pendingConfirm = '';
    message = '正在写回 .lrc 时间戳…';
    messageError = false;
    try {
      const res = await fixLyricAudio({ path: `${song.name}/${group}`, mode });
      if (res.ok === false) throw new Error(res.error || '修复失败');
      if (res.changed) {
        const parts = [`已把 ${res.changed} 处时间戳写回「${res.lrc || lrcName || '.lrc'}」`];
        if (res.clamped) parts.push(`${res.clamped} 处钳到 0`);
        if (res.conflicts) parts.push(`${res.conflicts} 处同戳冲突没动`);
        if (res.backup) parts.push(`留档 ${res.backup}`);
        parts.push(`状态表迁移 ${res.migrated ?? 0} 条`);
        parts.push('差值已标旧——请重跑「音频裁判」核对');
        message = parts.join('；');
      } else {
        message = '没有要改的戳（差值舍入后都是 0 或没认上行），.lrc 没动';
      }
      await load();
      if (res.changed) {
        await onChanged?.();
        await onSaved?.();
      }
    } catch (e) {
      messageError = true;
      message = `偏移修复没写成：${errorMessage(e)}`;
    } finally {
      busyAction = '';
    }
  }

  async function pollAudioScan(): Promise<void> {
    scanTimer = null;
    if (destroyed) return;
    try {
      const s = await getAudioScanStatus();
      if (destroyed) return;
      if (!s.running) {
        audioScanning = false;
        audioProgress = '';
        if (s.error) {
          messageError = true;
          message = `音频裁判失败：${s.error}`;
        } else if (s.empty) {
          messageError = true;
          message = `音频裁判没有可算的内容${s.song ? `（${s.song}）` : ''}`;
        }
        await load();
        await onSaved?.();
        if (audio && audio.ok === false) {
          messageError = true;
          message = `音频裁判已完成，但没出数：${audio.reason ?? '未知原因'}`;
        } else if (!s.error && !s.empty) {
          messageError = false;
          message = '音频裁判已完成，差值已刷新';
        }
        return;
      }
      if (s.song && s.song !== song.name) {
        audioScanning = false;
        audioProgress = '';
        messageError = true;
        message = `音频裁判已转到别的歌：${s.song}（本首状态请稍后重开面板查看）`;
        return;
      }
      audioProgress = s.total ? `${s.done ?? 0}/${s.total}` : '准备中';
      messageError = false;
      message = `音频裁判进行中 ${audioProgress}：${s.current || '准备中'}…`;
      scanTimer = setTimeout(() => void pollAudioScan(), 2000);
    } catch (e) {
      audioScanning = false;
      audioProgress = '';
      messageError = true;
      message = `读取音频裁判进度失败：${errorMessage(e)}`;
    }
  }

  async function resumeAudioScan(): Promise<void> {
    try {
      const s = await getAudioScanStatus();
      if (destroyed || !s.running) return;
      if (s.song && s.song !== song.name) return;
      audioScanning = true;
      audioProgress = s.total ? `${s.done ?? 0}/${s.total}` : '准备中';
      messageError = false;
      message = `音频裁判进行中 ${audioProgress}：${s.current || '准备中'}…`;
      scanTimer = setTimeout(() => void pollAudioScan(), 2000);
    } catch {
      // 恢复轮询失败不影响面板本身；用户仍可手动点「音频裁判」
    }
  }

  async function startAudioJudge(): Promise<void> {
    if (judgeMissing.length > 0 || audioScanning || busyAction || loading || error) return;
    pendingConfirm = '';
    message = '正在启动音频裁判…';
    messageError = false;
    busyAction = 'scan';
    try {
      const res = await startAudioScan({ song: song.name });
      if (res.ok === false) throw new Error(res.error || '没能开始');
      if (res.running === false) {
        if (res.error) throw new Error(res.error);
        message = '音频裁判没有启动';
        messageError = true;
        return;
      }
      if (res.song && res.song !== song.name) {
        message = `已有音频裁判在跑：${res.song}（等它结束再试）`;
        messageError = true;
        return;
      }
      audioScanning = true;
      audioProgress = res.total ? `${res.done ?? 0}/${res.total}` : '准备中';
      message = `音频裁判进行中 ${audioProgress}：${res.current || '准备中'}…`;
      scanTimer = setTimeout(() => void pollAudioScan(), 1500);
    } catch (e) {
      audioScanning = false;
      audioProgress = '';
      messageError = true;
      message = `音频裁判没能开始：${errorMessage(e)}`;
    } finally {
      busyAction = '';
    }
  }

  $effect(() => {
    const t = locateTarget;
    if (!t || t.nonce === lastLocateNonce || rows.length === 0) return;
    lastLocateNonce = t.nonce;
    activeRowKey = t.rowKey;
    activeSlotIndex = t.slotIndex;
    void tick().then(() => {
      if (!destroyed) focusRowSlot(t.rowKey, t.slotIndex);
    });
  });

  $effect(() => {
    onRowsState?.(rows, modes);
  });

  onMount(async () => {
    await load();
    if (!error) void resumeAudioScan();
  });

  onDestroy(() => {
    destroyed = true;
    if (scanTimer) {
      clearTimeout(scanTimer);
      scanTimer = null;
    }
  });
</script>

<section class="ly-panel" aria-label="词行状态">
  <div class="ly-head">
    <div class="ly-head-main">
      <span class="ly-title">词行状态</span>
      {#if !loading && !error}
        <span class="ly-summary">
          {lrcName || '歌词'}：{rows.length} 行 · 人工定过 {customStats.total} 行（跳过 {customStats.skip}／固定 {customStats.fixed}）
          {#if hasFrozen} · 这份谱已固化：改状态后需再点「重新固化」才上谱{/if}
          · {audioSummary}
        </span>
      {/if}
    </div>
    <div class="ly-actions">
      <button
        class="btn btn-secondary btn-small"
        type="button"
        disabled={!hasFrozen || Boolean(busyAction) || loading || Boolean(error)}
        title={hasFrozen
          ? '把谱面上已经固化的 L: 行按句拆开，每句存成一份固定槽（写进 .lyric-lines.json）；score.jp 不动，已有人工条目会被反解结果覆盖（skip 保留）'
          : '谱面里还没有 L: 歌词行：先点「固化」再反解'}
        onclick={() => askConfirm('import')}
      >
        ⟲ 从 L: 反解
      </button>
      <button
        class="btn btn-secondary btn-small"
        type="button"
        disabled={customStats.total === 0 || Boolean(busyAction) || loading || Boolean(error)}
        title="把这一组人工定过的行全部清掉，回到全按 .lrc 自动配词（只删 .lyric-lines.json，score.jp 和 .lrc 不动）"
        onclick={() => askConfirm('clear')}
      >
        ↺ 全部恢复自动
      </button>
    </div>
  </div>

  <div class="ly-audio-bar" role="group" aria-label="音频裁判与偏移修复">
    <button
      class="btn btn-secondary btn-small"
      type="button"
      disabled={judgeMissing.length > 0 || audioScanning || Boolean(busyAction) || loading || Boolean(error) || Boolean(pendingConfirm)}
      title={judgeTitle}
      onclick={() => void startAudioJudge()}
    >
      {audioScanning ? `⏱ 裁判中${audioProgress ? ` ${audioProgress}` : ''}…` : '⏱ 音频裁判'}
    </button>
    <button
      class="btn btn-secondary btn-small"
      type="button"
      disabled={!uniformReady || Boolean(busyAction) || loading || Boolean(error) || audioScanning || Boolean(pendingConfirm)}
      title={uniformReady
        ? `把 .lrc 里所有时间戳整体 ${hasShift ? `${audio!.shift! >= 0 ? '+' : ''}${audio!.shift} s` : ''}（裁判判定：${audio?.verdict ?? ''}）。改前自动留档，状态表的键跟着迁移`
        : uniformWhy}
      onclick={() => askConfirm('fixUniform')}
    >
      🔧 整体偏移{hasShift ? ` ${audio!.shift! >= 0 ? '+' : ''}${audio!.shift} s` : ''}
    </button>
    <button
      class="btn btn-secondary btn-small"
      type="button"
      disabled={!linesReady || Boolean(busyAction) || loading || Boolean(error) || audioScanning || Boolean(pendingConfirm)}
      title={linesReady
        ? `只挪过门且认上的 ${usableCount} 行：每行戳 += 它自己的差值；没量到、没过门、选「跳过」的行不动。改前自动留档，状态表的键跟着迁移`
        : linesWhy}
      onclick={() => askConfirm('fixLines')}
    >
      🔧 局部分句{usableCount ? ` · ${usableCount} 行` : ''}
    </button>
  </div>

  {#if pendingConfirm}
    <div class="ly-confirm" role="alertdialog" aria-label="确认词行操作">
      <span>
        {#if pendingConfirm === 'import'}
          把这一组谱面里固化的 L: 按句拆成「每句一份固定槽」？只写 .lyric-lines.json，score.jp 不动；已有人工条目会被覆盖（skip 保留）。
        {:else if pendingConfirm === 'clear'}
          清掉这一组人工定过的 {customStats.total} 行状态？只删 .lyric-lines.json，score.jp 和 .lrc 不动；已固化的 L: 行不会消失。
        {:else if pendingConfirm === 'fixUniform'}
          把「{lrcName || '.lrc'}」里所有时间戳整体 {hasShift ? `${audio!.shift! >= 0 ? '+' : ''}${audio!.shift} s` : ''}（名单/占位行一起挪；挪成负数的钳到 0）？裁判判定：{audio?.verdict ?? '—'}。改前自动留档（.lrc.bak-时间戳），这首歌各组状态表的键跟着迁移；写回后差值标旧，需要重跑「音频裁判」核对。
        {:else}
          只挪「过门且认得上」的 {usableCount} 行：每行的戳 += 它自己的差值；没量到、没过门、选「跳过」的行不动。改前自动留档，状态表键跟着迁移；写回后差值标旧，需要重跑「音频裁判」核对。
        {/if}
      </span>
      <div class="ly-confirm-actions">
        <button
          class="btn btn-primary btn-small"
          type="button"
          onclick={() => {
            if (pendingConfirm === 'import') void confirmImport();
            else if (pendingConfirm === 'clear') void confirmClear();
            else if (pendingConfirm === 'fixUniform') void confirmAudioFix('uniform');
            else if (pendingConfirm === 'fixLines') void confirmAudioFix('lines');
          }}
        >
          {pendingConfirm === 'import'
            ? '确认反解'
            : pendingConfirm === 'clear'
              ? '确认清空'
              : pendingConfirm === 'fixUniform'
                ? '确认整体修复'
                : '确认局部修复'}
        </button>
        <button class="btn btn-secondary btn-small" type="button" onclick={() => (pendingConfirm = '')}>
          取消
        </button>
      </div>
    </div>
  {/if}

  {#if message}
    <div class="ly-message" class:is-error={messageError} role="status" aria-live="polite">{message}</div>
  {/if}

  {#if loading}
    <div class="state-box loading ly-state">
      <div class="spinner" aria-hidden="true"></div>
      <p>正在读取词行清单…</p>
    </div>
  {:else if error}
    <div class="state-box error ly-state">
      <p>读取词行清单失败</p>
      <span class="state-detail">{error}</span>
      <div class="button-row">
        <button class="btn btn-secondary btn-small" type="button" onclick={() => void load()}>重试</button>
      </div>
    </div>
  {:else if rows.length === 0}
    <div class="state-box ly-state">这首歌的歌词文件里没有可用的词行。</div>
  {:else}
    <div class="ly-table-wrap" bind:this={tableWrapEl}>
      <div class="ly-row ly-hd">
        <span class="ly-no">№</span>
        <span class="ly-time">起唱</span>
        <span class="ly-delta">⏱ 差值</span>
        <span class="ly-text">这句词</span>
        <span class="ly-mode-col">状态</span>
        <span class="ly-slots-col">字槽（选「固定」才能改）</span>
      </div>
      {#each rows as row, i (row.key + '::' + i)}
        {@const entry = modes[row.key]}
        {@const mode = entry?.mode ?? 'auto'}
        {@const slots = mode === 'fixed' && Array.isArray(entry?.slots) ? entry.slots : (row.slots ?? [])}
        {@const dup = rows.some((x, k) => k !== i && x.key === row.key)}
        {@const delta = deltaInfo(row.audio, mode)}
        <div
          class="ly-row"
          class:skip={mode === 'skip'}
          class:fixed={mode === 'fixed'}
          class:is-located={activeRowKey === row.key}
          bind:this={rowEls[row.key]}
        >
          <span class="ly-no" title={`谱面 № 角标上的行号${mode === 'skip' ? '（跳过：不占号）' : ''}`}>
            №{effectiveNos[i] ?? '—'}
          </span>
          <span class="ly-time">{formatDuration(row.t)}</span>
          <span class={`ly-delta ly-delta-${delta.cls}`} title={delta.title}>{delta.text}</span>
          <span class="ly-text" title={`${row.text}${dup ? '（这句在词里出现多次，状态一起改）' : ''}`}>
            {row.text}
          </span>
          <select
            class="ly-mode"
            value={mode}
            disabled={busyKey === row.key || Boolean(busyAction)}
            title="自动＝每次按 .lrc 重新分词并摊到音上；跳过＝这句不唱；固定＝用右边这排字槽，不再重新分词（落音仍自动）"
            onchange={(event) => void onModeChange(row, event)}
          >
            <option value="auto">自动</option>
            <option value="skip">跳过</option>
            <option value="fixed">固定</option>
          </select>
          <input
            class="ly-slots"
            class:is-active={activeRowKey === row.key}
            spellcheck="false"
            autocomplete="off"
            value={slotsToText(slots)}
            readOnly={mode !== 'fixed' || busyKey === row.key || Boolean(busyAction)}
            bind:this={slotInputs[row.key]}
            title={mode === 'fixed'
              ? '改这里就能挪字：{-} 拖音、{} 空槽、{字} 一个音；改完按回车或移开焦点生效；点击某个槽可在右侧谱面对位'
              : '这排是按 .lrc 分出来的字槽，不是谱上的最终落槽（延音 -／空槽由配词算法补）；点击某个槽可在右侧谱面对位'}
            onchange={(event) => void onSlotsChange(row, event)}
            onclick={(event) => emitSlotFromInput(row, event)}
            onkeyup={(event) => emitSlotFromInput(row, event)}
            onselect={(event) => emitSlotFromInput(row, event)}
            onkeydown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
          />
        </div>
      {/each}
    </div>
    <div class="ly-foot">
      跳过＝不唱；固定＝按右侧槽位排（写法同谱面 L: 行）。状态存当前谱组的 .lyric-lines.json，改完预览会自动按新状态重编译；要写进谱面点「固化」。⏱ 差值＝录音真正开口 − .lrc 戳（秒）；「整体偏移 / 局部分句」才会改 .lrc 并自动留档。
    </div>
  {/if}
</section>
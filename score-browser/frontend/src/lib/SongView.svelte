<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import {
    applyBoard,
    copyScoreGroup,
    deleteScoreGroup,
    downloadUrl,
    fetchDownloadList,
    fetchSongFile,
    fetchStaff,
    fetchText,
    generateGenres,
    generateProducts,
    mediaUrl,
    openLocation,
    recutMeter,
    renameScoreGroup,
    type BoardState,
    type CompileNote,
    type DownloadListResponse,
    type GridCheck,
    type GridCheckIssue,
    type PlayerContext,
    type SongDetail,
    type StaffPayload,
  } from './api';
  import { loadCompileBundle } from './compileStore';
  import type { FollowColumn } from './follow';
  import { errorMessage, formatBytes, formatDate, formatDuration } from './format';
  import { readUrlState, writeUrlState } from './urlState';
  import AudioSourceDialog from './AudioSourceDialog.svelte';
  import BigViewer, { type BigViewItem } from './BigViewer.svelte';
  import JianpuPreview from './JianpuPreview.svelte';
  import ScriptEditor from './ScriptEditor.svelte';
  import StaffPreview from './StaffPreview.svelte';
  import StaffSvgPreview from './StaffSvgPreview.svelte';

  let {
    song,
    features = [],
    board,
    onBoardChange,
    onPlayerContext,
    onSaved,
  }: {
    song: SongDetail;
    features?: string[];
    board?: BoardState;
    onBoardChange?: (board: BoardState | undefined) => void;
    onPlayerContext?: (context: PlayerContext | null) => void;
    onSaved?: () => void | Promise<void>;
  } = $props();

  type ViewMode = 'jianpu' | 'pages' | 'staff' | 'edit' | 'none';

  let activeGroup = $state('');
  let view = $state<ViewMode>('none');
  let pageIndex = $state(0);
  let imageError = $state(false);
  let imageRetry = $state(0);
  let withLyrics = $state(true);
  let octave = $state(0);
  let editorDirty = $state(false);
  let initialEditorSheet = $state<'jianpu' | 'staff'>('jianpu');
  let recutConfirm = $state(false);
  let recutBusy = $state(false);
  let recutMessage = $state('');
  let recutError = $state('');
  let pendingRecutGroup = $state<string | null>(null);
  let manageOpen = $state(false);
  let groupOpMode = $state<'' | 'copy' | 'rename' | 'delete'>('');
  let groupOpName = $state('');
  let groupOpBusy = $state(false);
  let groupOpMessage = $state('');
  let groupOpError = $state('');
  let pendingGroupOpTarget = $state<string | null>(null);
  let downloadOpen = $state(false);
  let downloadLoading = $state(false);
  let downloadError = $state('');
  let downloadData = $state<DownloadListResponse | null>(null);
  let downloadSeq = 0;
  let deriveOpen = $state(false);
  let deriveBusy = $state<'' | 'voices' | 'transpose'>('');
  let deriveMessage = $state('');
  let deriveError = $state('');
  let transposeKey = $state('');
  let genreBusy = $state(false);
  let genreMessage = $state('');
  let genreError = $state('');
  let openBusy = $state<'' | 'dir' | 'lrc'>('');
  let openError = $state('');
  let gridOpen = $state(false);
  let openIssueKey = $state('');
  let gridFiles = $state<Record<string, string>>({});
  let gridFileErrors = $state<Record<string, string>>({});
  let gridFileLoading = $state<Record<string, boolean>>({});
  let gridFileSeq = 0;
  let noteEditing = $state(false);
  let noteDraft = $state('');
  let infoOpen = $state(false);
  let infoEditing = $state(false);
  let infoTitleDraft = $state('');
  let infoArtistDraft = $state('');
  let infoBusy = $state(false);
  let infoError = $state('');
  let infoSaved = $state('');
  let audioSourceOpen = $state(false);
  let noteBusy = $state(false);
  let noteError = $state('');
  const songNote = $derived.by(() => {
    const value = board?.notes?.[song.name];
    return typeof value === 'string' ? value : '';
  });

  let liveJianpuPages = $state<string[]>([]);
  let liveJianpuFollowCols = $state<FollowColumn[]>([]);
  let bigOpen = $state(false);
  let bigKind = $state<'pages' | 'jianpu' | 'staff'>('pages');
  let bigInitial = $state(0);
  let editorBigSignal = $state(0);

  let staffLoading = $state(false);
  let staffError = $state('');
  let staffAbc = $state('');
  let staffWarnings = $state<string[]>([]);
  let staffMeta = $state<StaffPayload | null>(null);
  const hasStaffContent = $derived(Boolean(staffAbc || (staffMeta?.svgPages?.length ?? 0) > 0));
  let staffNotes = $state<CompileNote[]>([]);
  let staffMode = $state<'abc' | 'live' | ''>('');
  let staffLoadedKey = '';
  let staffSeq = 0;

  const groupNames = $derived.by(() => sortGroups(Object.keys(song.groups ?? {})));
  const group = $derived(activeGroup ? song.groups[activeGroup] : undefined);
  const pages = $derived.by(() => {
    const raw = group?.pages ?? [];
    const svgs = raw.filter((p) => p.toLowerCase().endsWith('.svg'));
    if (svgs.length > 0) return svgs;
    const pngs = raw.filter((p) => p.toLowerCase().endsWith('.png'));
    return pngs.length > 0 ? pngs : raw;
  });
  const hasJp = $derived(Boolean(group?.hasJp));
  const isStaffGroup = $derived(activeGroup === '五线谱');
  const jpGroups = $derived(groupNames.filter((name) => song.groups[name]?.hasJp));
  // 旧版本留下的独立「五线谱」谱组：没有自己的 score.jp，用已有简谱组实时生成五线谱
  const liveStaffSource = $derived.by(() => {
    if (!isStaffGroup || hasJp) return '';
    return (
      jpGroups.find((name) => name === '固定调简谱') ??
      jpGroups.find((name) => name === '首调简谱') ??
      jpGroups[0] ??
      ''
    );
  });
  const scoreGroup = $derived(hasJp ? activeGroup : isStaffGroup ? liveStaffSource : '');
  const canLiveStaff = $derived(Boolean(scoreGroup));
  const canJianpu = $derived(hasJp);
  const canPages = $derived(pages.length > 0);
  const canStaff = $derived(hasJp || isStaffGroup);
  const canEdit = $derived(hasJp);
  const hasAnyPlayer = $derived(Boolean(song.hasAudio || song.audioSource?.exists));
  const canRecut = $derived(
    features.includes('recut') &&
      Boolean(song.audioSource?.exists) &&
      Boolean(song.groups?.['固定调简谱']),
  );
  const hasFixedGroup = $derived(Boolean(song.groups?.['固定调简谱']));
  const canGenVoices = $derived(
    hasFixedGroup && !groupNames.some((name) => name.endsWith('·完整单旋律') || name.endsWith('·双声部')),
  );
  const canGenTranspose = $derived(hasFixedGroup);
  const canDerive = $derived(canGenVoices || canGenTranspose);
  const canGenres = $derived(features.includes('genres'));
  const hasGenres = $derived((song.genres ?? []).length > 0);
  const canOpenLrc = $derived(features.includes('open-lrc') && Boolean(song.lyrics?.lrc));
  const gridReport = $derived.by((): { gridCheck?: GridCheck; warnings?: unknown } | null => {
    const raw = song.reports?.[activeGroup];
    if (!raw || typeof raw !== 'object') return null;
    return raw as { gridCheck?: GridCheck; warnings?: unknown };
  });
  const gridCheck = $derived.by((): GridCheck | null => {
    const gc = gridReport?.gridCheck;
    return gc && typeof gc === 'object' ? gc : null;
  });
  const gridWarnings = $derived.by((): string[] => {
    const raw = gridReport?.warnings;
    return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : [];
  });
  const gridIssues = $derived.by((): GridCheckIssue[] => {
    const raw = gridCheck?.issues;
    return Array.isArray(raw)
      ? raw.filter(
          (item): item is GridCheckIssue =>
            Boolean(item) && typeof item === 'object' && typeof (item as GridCheckIssue).message === 'string',
        )
      : [];
  });
  const hasGridInfo = $derived(Boolean(gridCheck) || gridWarnings.length > 0);
  const SONGFILE_ALLOW = ['beat.lab', 'downbeat.lab', 'events.tsv'];

  const KEY_SPELL = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const KEY_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

  function pitchClassOf(name: string): number | null {
    const key = name.replace(/m$/, '');
    const base = KEY_PC[key[0] ?? ''];
    if (base === undefined) return null;
    let pc = base;
    for (let i = 1; i < key.length; i++) {
      if (key[i] === '#') pc += 1;
      else if (key[i] === 'b') pc -= 1;
    }
    return ((pc % 12) + 12) % 12;
  }

  function sourceKeyOf(info: SongDetail): string | null {
    const reps = info.reports || {};
    const fixed =
      reps['固定调简谱'] ??
      Object.entries(reps).find(([name]) => name.startsWith('固定调简谱'))?.[1];
    let raw = '';
    if (fixed && typeof fixed === 'object' && 'key' in fixed) {
      const key = (fixed as { key?: unknown }).key;
      if (typeof key === 'string') raw = key;
    }
    if (!raw) return null;
    const match = /(?:原调|调性)\s*([A-G][#b]?m?)/.exec(raw) || /^([A-G][#b]?m?)/.exec(raw);
    return match ? match[1] : null;
  }

  const sourceKey = $derived(sourceKeyOf(song));
  const transposeKeys = $derived.by(() => {
    const src = sourceKey;
    const minor = Boolean(src && src.endsWith('m'));
    const cur = src ? pitchClassOf(src) : null;
    return KEY_SPELL.filter((key) => cur === null || pitchClassOf(key) !== cur).map((key) => ({
      key,
      label: src ? `${key}${minor ? '小调' : '大调'}` : key,
    }));
  });
  const downloadSections = $derived.by(() => {
    const files = downloadData?.files ?? [];
    const order = ['PDF', 'PNG', 'SVG', '简谱脚本', '数字谱', '五线谱'];
    const sections: [string, typeof files][] = [];
    for (const section of order) {
      const items = files.filter((item) => item.section === section);
      if (items.length > 0) sections.push([section, items]);
    }
    const rest = files.filter((item) => !order.includes(item.section));
    if (rest.length > 0) sections.push(['其他', rest]);
    return sections;
  });
  const groupOpNameError = $derived.by(() => {
    if (groupOpMode !== 'copy' && groupOpMode !== 'rename') return '';
    const name = groupOpName.trim();
    if (!name) return '新组名不能为空';
    if (name === activeGroup) return groupOpMode === 'rename' ? '新名字和原来一样' : '新组名不能和当前组同名';
    if (name === '.' || name === '..' || name.startsWith('.')) return '组名不能以 . 开头';
    if (name.includes('/') || name.includes('\\')) return '组名不能带路径分隔符';
    if (name.startsWith('base-') || name.startsWith('notation')) return '组名不能以 base- 或 notation 开头';
    if (name.length > 80) return '组名最多 80 个字';
    if (song.groups && Object.prototype.hasOwnProperty.call(song.groups, name)) return `「${name}」已存在，换个名字或先删掉那一组`;
    return '';
  });
  const groupOpBlocked = $derived(view === 'edit' && editorDirty);
  const canOpenBigView = $derived(
    (view === 'pages' && pages.length > 0) ||
      (view === 'jianpu' && hasJp && liveJianpuPages.length > 0) ||
      (view === 'staff' && hasStaffContent) ||
      (view === 'edit' && hasJp),
  );
  const bigItems = $derived.by((): BigViewItem[] => {
    if (!bigOpen) return [];
    if (bigKind === 'jianpu') {
      return [
        {
          kind: 'jianpu' as const,
          pages: liveJianpuPages,
          followCols: liveJianpuFollowCols,
          song: song.name,
          group: activeGroup,
        },
      ];
    }
    if (bigKind === 'staff') {
      if (!hasStaffContent) return [];
      return [
        {
          kind: 'staff' as const,
          abc: staffAbc || undefined,
          svgPages: staffMeta?.svgPages,
          pageSizes: staffMeta?.pageSizes,
          boxes: staffMeta?.boxes,
          song: song.name,
          group: activeGroup,
          staffMap: staffMeta?.map,
          notes: staffNotes,
        },
      ];
    }
    return pages.map((page, i) => ({
      kind: 'image' as const,
      src: mediaUrl(song.name, activeGroup, page),
      alt: `${song.title} · ${activeGroup} 第 ${i + 1} 页`,
    }));
  });

  function sortGroups(names: string[]): string[] {
    const order = ['固定调简谱', '首调简谱', '五线谱'];
    const pianoPlain = '固定调简谱·钢琴双手';
    const pianoCurve = '固定调简谱·钢琴双手·速度曲线';
    const rank = (name: string) => {
      const hit = order.findIndex((prefix) => name === prefix || name.startsWith(`${prefix}·`));
      return hit >= 0 ? hit : order.length;
    };
    return [...names].sort((a, b) => {
      const diff = rank(a) - rank(b);
      if (diff !== 0) return diff;
      if (a === pianoPlain && b === pianoCurve) return -1;
      if (a === pianoCurve && b === pianoPlain) return 1;
      return a.localeCompare(b, 'zh-CN');
    });
  }

  function currentStaffKey(): string {
    return `${song.name}::${activeGroup}::${scoreGroup || ''}::${withLyrics ? 'auto' : 'none'}::o${octave}`;
  }

  function syncUrl(): void {
    writeUrlState({
      song: song.name,
      group: activeGroup || null,
      view: view === 'jianpu' || view === 'pages' || view === 'staff' || view === 'edit' ? view : null,
    });
  }

  function pickInitialGroup(): void {
    const initial = readUrlState();
    const names = sortGroups(Object.keys(song.groups ?? {}));
    const preferred =
      (initial.group && names.includes(initial.group) ? initial.group : null) ??
      names.find((n) => n === '固定调简谱') ??
      names.find((n) => n === '首调简谱') ??
      names.find((n) => n === '五线谱') ??
      names[0] ??
      '';
    setGroup(preferred, initial.view);
  }

  function setGroup(name: string, desiredView: string | null = null): void {
    if (name === activeGroup && !desiredView) return;
    staffSeq += 1;
    if (name !== activeGroup) {
      octave = 0;
      groupOpMode = '';
      groupOpError = '';
      downloadSeq += 1;
      downloadOpen = false;
      downloadLoading = false;
      downloadError = '';
      downloadData = null;
      gridOpen = false;
      openIssueKey = '';
      gridFiles = {};
      gridFileErrors = {};
      gridFileLoading = {};
      gridFileSeq += 1;
    }
    activeGroup = name;
    editorDirty = false;
    pageIndex = 0;
    imageError = false;
    imageRetry = 0;
    staffAbc = '';
    staffError = '';
    staffWarnings = [];
    staffMeta = null;
    staffNotes = [];
    staffMode = '';
    staffLoadedKey = '';
    staffLoading = false;
    liveJianpuPages = [];
    liveJianpuFollowCols = [];
    bigOpen = false;

    const detail = song.groups[name];
    const hasJpGroup = Boolean(detail?.hasJp);
    const hasPages = (detail?.pages?.length ?? 0) > 0;
    let nextView: ViewMode;
    initialEditorSheet = 'jianpu';
    if (hasJpGroup) {
      // 有 score.jp 的谱组统一进双栏工作台：预览里的简谱 / 五线谱切换已覆盖看谱需求；
      // 旧的 view=jianpu / pages / staff 地址都回落到这里
      nextView = 'edit';
      if (desiredView === 'staff') initialEditorSheet = 'staff';
    } else if (name === '五线谱') {
      // 旧版本留下的独立五线谱谱组：保留入口，用已有简谱组实时排五线谱
      nextView = 'staff';
    } else if (hasPages) {
      nextView = 'pages';
    } else {
      nextView = 'none';
    }
    view = nextView;
    syncUrl();
    if (view === 'staff') void loadStaff();
  }

  function selectView(next: ViewMode): void {
    if (next === view) return;
    if (next === 'jianpu' && !canJianpu) return;
    if (next === 'pages' && !canPages) return;
    if (next === 'staff' && !canStaff) return;
    if (next === 'edit' && !canEdit) return;
    if (view === 'staff' && next !== 'staff' && staffLoading) {
      staffSeq += 1;
      staffLoading = false;
    }
    view = next;
    syncUrl();
    if (next === 'staff') {
      const stale = hasJp ? staffLoadedKey !== currentStaffKey() : !staffAbc;
      if (stale && !staffLoading) void loadStaff();
    }
  }

  function onEditorDirtyChange(next: boolean): void {
    editorDirty = next;
  }

  function setLyrics(next: boolean): void {
    if (withLyrics !== next) withLyrics = next;
  }

  function setOctave(next: number): void {
    if (!Number.isInteger(next) || next < -2 || next > 2) return;
    if (octave === next) return;
    octave = next;
    if (view === 'staff' && canLiveStaff) void loadStaff();
  }

  function toggleLyrics(): void {
    withLyrics = !withLyrics;
    if (view === 'staff' && canLiveStaff) void loadStaff();
  }

  function retryStaff(): void {
    void loadStaff();
  }

  function requestRecut(): void {
    if (recutBusy || !canRecut) return;
    recutConfirm = true;
    recutError = '';
    recutMessage = '';
  }

  function cancelRecut(): void {
    if (recutBusy) return;
    recutConfirm = false;
  }

  async function runRecut(): Promise<void> {
    if (!recutConfirm || recutBusy || !canRecut) return;
    recutConfirm = false;
    recutBusy = true;
    recutError = '';
    recutMessage = '正在重切节奏（beat-v7u 重切拍网格 + 逐小节拍号，再重排简谱）：有 GPU 较快，纯 CPU 较慢，别关页面…';
    try {
      const res = await recutMeter({ song: song.name });
      if (res.ok !== true) throw new Error(res.error || '后端没有返回原因');
      const groups = Array.isArray(res.groups) ? res.groups : [];
      const parts = [
        `已重切节奏：${res.versionDir || (res.version != null ? `重切 ${res.version}` : '新版本')}`,
        `${res.bars ?? 0} 小节`,
      ];
      if (res.device === 'reuse') parts.push(`复用已有网格${res.reused ? `（${res.reused}）` : ''}`);
      else if (res.device) parts.push(`设备 ${res.device}`);
      if (Array.isArray(groups) && groups.length > 0) parts.push(`新谱组 ${groups.join(' / ')}`);
      if (typeof res.elapsed === 'number') parts.push(`耗时 ${res.elapsed}s`);
      pendingRecutGroup = groups[0] ?? null;
      try {
        await onSaved?.();
      } catch {
        // 刷新详情失败时保留下方提示，用户可手动刷新
      }
      if (!pendingRecutGroup) recutMessage = parts.join(' · ');
      else recutMessage = `${parts.join(' · ')} · 正在切到新谱组…`;
    } catch (e) {
      const msg = errorMessage(e);
      recutMessage = '';
      recutError = /^重切节奏没跑成/.test(msg) ? msg : `重切节奏没跑成：${msg}`;
    } finally {
      recutBusy = false;
    }
  }

  $effect(() => {
    const target = pendingRecutGroup;
    if (!target) return;
    if (!song.groups || !song.groups[target]) return;
    pendingRecutGroup = null;
    setGroup(target, 'jianpu');
    recutMessage = recutMessage.replace(/ · 正在切到新谱组…$/, '');
  });

  function toggleDerive(): void {
    if (deriveBusy) return;
    deriveOpen = !deriveOpen;
    deriveError = '';
    deriveMessage = '';
    if (deriveOpen) {
      if (!transposeKey || !transposeKeys.some((item) => item.key === transposeKey)) {
        const c = transposeKeys.find((item) => item.key === 'C');
        transposeKey =
          c && (!sourceKey || !sourceKey.endsWith('m')) ? 'C' : (transposeKeys[0]?.key ?? 'C');
      }
    }
  }

  function closeDerive(): void {
    if (deriveBusy) return;
    deriveOpen = false;
    deriveError = '';
    deriveMessage = '';
  }

  function toggleGridCheck(): void {
    gridOpen = !gridOpen;
    if (!gridOpen) openIssueKey = '';
  }

  function issueLoc(issue: GridCheckIssue): { file: string; line: number } | null {
    let file = typeof issue.file === 'string' && SONGFILE_ALLOW.includes(issue.file) ? issue.file : '';
    if (!file) {
      const msg = issue.message || '';
      if (/^beat\.lab/.test(msg)) file = 'beat.lab';
      else if (/^downbeat\.lab/.test(msg)) file = 'downbeat.lab';
      else if (/^events\.tsv/.test(msg)) file = 'events.tsv';
    }
    if (!file || !SONGFILE_ALLOW.includes(file)) return null;
    let line = typeof issue.line === 'number' && issue.line > 0 ? issue.line : 0;
    if (!line) {
      const match = /第 (\d+) 行/.exec(issue.message || '');
      line = match ? Number(match[1]) : issue.code === 'beat-first-not-downbeat' ? 1 : 0;
    }
    return line > 0 ? { file, line } : null;
  }

  async function toggleGridIssue(issue: GridCheckIssue): Promise<void> {
    const loc = issueLoc(issue);
    if (!loc) return;
    const key = `${loc.file}:${loc.line}`;
    if (openIssueKey === key) {
      openIssueKey = '';
      return;
    }
    openIssueKey = key;
    if (gridFiles[loc.file] !== undefined) return;
    if (gridFileErrors[loc.file]) {
      const nextErrors = { ...gridFileErrors };
      delete nextErrors[loc.file];
      gridFileErrors = nextErrors;
    }
    const seq = gridFileSeq;
    gridFileLoading = { ...gridFileLoading, [loc.file]: true };
    try {
      const res = await fetchSongFile(song.name, loc.file);
      if (seq !== gridFileSeq) return;
      if (res.error || typeof res.text !== 'string') {
        gridFileErrors = { ...gridFileErrors, [loc.file]: res.error || '读取失败' };
        return;
      }
      gridFiles = { ...gridFiles, [loc.file]: res.text };
    } catch (e) {
      if (seq !== gridFileSeq) return;
      gridFileErrors = { ...gridFileErrors, [loc.file]: errorMessage(e) };
    } finally {
      if (seq === gridFileSeq) {
        const nextLoading = { ...gridFileLoading };
        delete nextLoading[loc.file];
        gridFileLoading = nextLoading;
      }
    }
  }

  function gridContextLines(file: string, focusLine: number): { text: string; hit: boolean }[] {
    const raw = gridFiles[file];
    if (raw === undefined) return [];
    const lines = raw.split(/\r?\n/);
    const from = Math.max(1, focusLine - 4);
    const to = Math.min(lines.length, focusLine + 4);
    const rows: { text: string; hit: boolean }[] = [];
    for (let n = from; n <= to; n += 1) {
      rows.push({ text: `${String(n).padStart(5, ' ')}  ${lines[n - 1] ?? ''}`, hit: n === focusLine });
    }
    return rows;
  }

  async function openSongLocation(kind: 'dir' | 'lrc'): Promise<void> {
    if (openBusy) return;
    openBusy = kind;
    openError = '';
    try {
      const res =
        kind === 'lrc'
          ? await openLocation({ lrcSong: song.name })
          : await openLocation({ path: song.name });
      if (res.ok !== true) throw new Error(res.error || '后端没有返回原因');
    } catch (e) {
      openError = `打开失败：${errorMessage(e)}`;
    } finally {
      openBusy = '';
    }
  }

  async function runGenres(): Promise<void> {
    if (genreBusy || !canGenres) return;
    genreBusy = true;
    genreError = '';
    genreMessage = '正在识别题材（读取源音频，有 GPU 约十几秒，纯 CPU 约 0.1× 实时）…';
    try {
      const res = await generateGenres({ song: song.name });
      if (res.ok !== true) throw new Error(res.error || '后端没有返回原因');
      const top = Array.isArray(res.top) ? res.top : [];
      const parts = [`已识别题材：${res.rows ?? top.length} 个`];
      if (top.length > 0) parts.push(top.slice(0, 3).join(' / '));
      if (res.device) parts.push(`设备 ${res.device}`);
      genreMessage = parts.join(' · ');
      try {
        await onSaved?.();
      } catch {
        // 刷新详情失败时保留结果提示，用户可手动刷新
      }
    } catch (e) {
      genreMessage = '';
      genreError = `题材模型没跑成：${errorMessage(e)}`;
    } finally {
      genreBusy = false;
    }
  }

  async function runDerive(what: 'voices' | 'transpose'): Promise<void> {
    if (deriveBusy) return;
    deriveBusy = what;
    deriveError = '';
    deriveMessage = '';
    const label = what === 'voices' ? '完整单旋律' : '转调谱';
    deriveMessage = `正在从已有转写标注重排：${label}…（不重跑模型）`;
    try {
      const res =
        what === 'transpose'
          ? await generateProducts(song.name, 'transpose', transposeKey)
          : await generateProducts(song.name, what);
      if (res.ok !== true) throw new Error(res.error || '后端没有返回原因');
      const moved = Array.isArray(res.moved) ? res.moved : [];
      deriveMessage = moved.length ? `已生成：${moved.join('、')}（正在刷新曲库…）` : '已生成';
      try {
        await onSaved?.();
        if (moved.length) deriveMessage = `已生成：${moved.join('、')}`;
      } catch {
        // 刷新详情失败时仍保留成功提示，用户可手动刷新
      }
    } catch (e) {
      deriveMessage = '';
      deriveError = `生成失败：${errorMessage(e)}`;
    } finally {
      deriveBusy = '';
    }
  }

  function toggleInfoPanel(): void {
    if (infoOpen) closeInfoPanel();
    else {
      infoOpen = true;
      infoSaved = '';
    }
  }

  function closeInfoPanel(): void {
    if (infoBusy) return;
    infoOpen = false;
    infoEditing = false;
    infoError = '';
  }

  function startInfoEdit(): void {
    infoOpen = true;
    infoTitleDraft = song.title;
    infoArtistDraft = song.artist || '';
    infoError = '';
    infoSaved = '';
    infoEditing = true;
  }

  function cancelInfoEdit(): void {
    if (infoBusy) return;
    infoEditing = false;
    infoError = '';
  }

  async function saveSongInfo(): Promise<void> {
    if (infoBusy) return;
    const title = infoTitleDraft.trim();
    const artist = infoArtistDraft.trim();
    if (!title) {
      infoError = '曲名不能为空';
      return;
    }
    infoBusy = true;
    infoError = '';
    infoSaved = '';
    try {
      const res = await applyBoard({ op: 'song-info', song: song.name, title, artist });
      if (res.ok === false) throw new Error(res.error || '歌曲信息没写进去');
      onBoardChange?.(res.board);
      infoEditing = false;
      infoSaved = '歌曲信息已保存';
      try {
        await onSaved?.();
      } catch {
        // 刷新详情失败时保留保存结果提示
      }
    } catch (e) {
      infoError = errorMessage(e);
    } finally {
      infoBusy = false;
    }
  }

  function startNoteEdit(): void {
    infoOpen = true;
    noteDraft = songNote;
    noteError = '';
    noteEditing = true;
  }

  function cancelNoteEdit(): void {
    if (noteBusy) return;
    noteEditing = false;
    noteError = '';
  }

  async function saveNote(): Promise<void> {
    if (noteBusy) return;
    noteBusy = true;
    noteError = '';
    try {
      const res = await applyBoard({ op: 'note', song: song.name, text: noteDraft });
      if (res.ok === false) throw new Error(res.error || '看板没写进去');
      onBoardChange?.(res.board);
      noteEditing = false;
    } catch (e) {
      noteError = errorMessage(e);
    } finally {
      noteBusy = false;
    }
  }

  async function toggleDownload(force = false): Promise<void> {
    if (downloadOpen && !force) {
      closeDownload();
      return;
    }
    if (!activeGroup) return;
    const groupName = activeGroup;
    const mySeq = ++downloadSeq;
    downloadOpen = true;
    downloadLoading = true;
    downloadError = '';
    downloadData = null;
    try {
      const data = await fetchDownloadList(song.name, groupName);
      if (mySeq !== downloadSeq || activeGroup !== groupName) return;
      downloadData = data;
    } catch (e) {
      if (mySeq !== downloadSeq) return;
      downloadError = errorMessage(e);
    } finally {
      if (mySeq === downloadSeq) downloadLoading = false;
    }
  }

  function closeDownload(): void {
    downloadSeq += 1;
    downloadOpen = false;
    downloadLoading = false;
    downloadError = '';
    downloadData = null;
  }

  function toggleManage(): void {
    if (recutBusy) return;
    manageOpen = !manageOpen;
    groupOpMode = '';
    groupOpError = '';
  }

  function openGroupOp(mode: 'copy' | 'rename' | 'delete'): void {
    if (groupOpBlocked || groupOpBusy || !activeGroup) return;
    groupOpMode = mode;
    groupOpError = '';
    groupOpMessage = '';
    groupOpName =
      mode === 'copy' ? `${activeGroup}·副本` : mode === 'rename' ? activeGroup : '';
  }

  function cancelGroupOp(): void {
    if (groupOpBusy) return;
    groupOpMode = '';
    groupOpError = '';
  }

  async function submitGroupOp(): Promise<void> {
    if (!groupOpMode || groupOpBusy || groupOpBlocked || !activeGroup) return;
    const mode = groupOpMode;
    const oldName = activeGroup;
    const to = groupOpName.trim();
    if (mode !== 'delete' && groupOpNameError) return;
    groupOpBusy = true;
    groupOpError = '';
    groupOpMessage =
      mode === 'copy'
        ? '正在复制整组目录（脚本、数字谱、已排的图与备份）…'
        : mode === 'rename'
          ? '正在重命名整组目录…'
          : '正在把整组目录移到 .trash…';
    try {
      const res =
        mode === 'copy'
          ? await copyScoreGroup({ song: song.name, group: oldName, to })
          : mode === 'rename'
            ? await renameScoreGroup({ song: song.name, group: oldName, to })
            : await deleteScoreGroup({ song: song.name, group: oldName });
      if (res.ok !== true) throw new Error(res.error || '后端没有返回原因');
      const finalName = mode === 'delete' ? oldName : res.group || to;
      if (mode === 'copy') {
        groupOpMessage = `已复制「${oldName}」→「${finalName}」：脚本、数字谱、已排的图与 .bak 备份都已带过去，原件不动`;
        pendingGroupOpTarget = finalName;
      } else if (mode === 'rename') {
        groupOpMessage = `已重命名「${oldName}」→「${finalName}」：只改目录名，谱内标题不变`;
        pendingGroupOpTarget = finalName;
      } else {
        const nextGroup = groupNames.find((name) => name !== oldName) ?? '';
        groupOpMessage = `已删除「${oldName}」：整组目录已移到 .trash（不真删，要找回可挪回去）${
          nextGroup ? ` · 已切到「${nextGroup}」` : ''
        }`;
        pendingGroupOpTarget = nextGroup;
      }
      groupOpMode = '';
      groupOpName = '';
      try {
        await onSaved?.();
      } catch {
        // 刷新详情失败时保留提示，用户仍可手动刷新页面
      }
    } catch (e) {
      const msg = errorMessage(e);
      const prefix =
        mode === 'copy' ? '复制谱组失败' : mode === 'rename' ? '重命名谱组失败' : '删除谱组失败';
      groupOpMessage = '';
      groupOpError = msg.startsWith(prefix) ? msg : `${prefix}：${msg}`;
    } finally {
      groupOpBusy = false;
    }
  }

  $effect(() => {
    const target = pendingGroupOpTarget;
    if (target === null) return;
    if (target === '') {
      if (groupNames.length > 0) return;
      pendingGroupOpTarget = null;
      staffSeq += 1;
      activeGroup = '';
      view = 'none';
      editorDirty = false;
      pageIndex = 0;
      bigOpen = false;
      staffAbc = '';
      staffError = '';
      staffWarnings = [];
      staffMeta = null;
      staffNotes = [];
      staffMode = '';
      staffLoadedKey = '';
      staffLoading = false;
      liveJianpuPages = [];
      liveJianpuFollowCols = [];
      syncUrl();
      return;
    }
    if (!song.groups || !song.groups[target]) return;
    pendingGroupOpTarget = null;
    setGroup(target, 'jianpu');
  });

  async function loadStaff(): Promise<void> {
    const songName = song.name;
    const groupName = activeGroup;
    if (!groupName) return;
    const mySeq = ++staffSeq;
    const detail = song.groups[groupName];
    const loadKey = currentStaffKey();
    staffLoading = true;
    staffError = '';
    staffAbc = '';
    staffWarnings = [];
    staffMeta = null;
    staffNotes = [];
    staffMode = '';

    try {
      if (groupName === '五线谱' && !detail?.hasJp && !scoreGroup) {
        const abc = await fetchText(mediaUrl(songName, groupName, 'staff.abc'));
        if (mySeq !== staffSeq) return;
        staffAbc = abc;
        staffMode = 'abc';
      } else {
        const sourceGroup = scoreGroup || groupName;
        const source = await fetchText(mediaUrl(songName, sourceGroup, 'score.jp'));
        if (mySeq !== staffSeq) return;
        const res = await fetchStaff({
          source,
          song: songName,
          path: `${songName}/${sourceGroup}`,
          chords: 'off',
          octave: String(octave),
          ...(withLyrics ? { lyrics: 'auto' } : {}),
        });
        if (mySeq !== staffSeq) return;
        if (res.error) throw new Error(res.error);
        const payload = res.staff;
        if (!payload) throw new Error('五线谱接口没有返回 staff 数据');
        staffWarnings = payload.warnings ?? [];
        if (payload.error) throw new Error(payload.error);
        if (!payload.abc && !payload.svgPages?.length) throw new Error('五线谱没有生成 SVG 或 ABC 文本');
        staffMeta = payload;
        staffAbc = payload.abc ?? '';
        staffMode = 'live';
        const notesSeq = mySeq;
        void loadCompileBundle(songName, sourceGroup, withLyrics, { octave })
          .then(({ data }) => {
            if (notesSeq !== staffSeq) return;
            staffNotes = Array.isArray(data.notes) ? data.notes : [];
          })
          .catch(() => {
            if (notesSeq !== staffSeq) return;
            staffNotes = [];
          });
      }
      if (mySeq === staffSeq) staffLoadedKey = loadKey;
    } catch (e) {
      if (mySeq === staffSeq) {
        staffError = errorMessage(e);
        staffAbc = '';
        staffLoadedKey = '';
      }
    } finally {
      if (mySeq === staffSeq) staffLoading = false;
    }
  }

  function movePage(delta: number): void {
    if (pages.length < 2) return;
    pageIndex = (pageIndex + delta + pages.length) % pages.length;
    imageError = false;
  }

  function onJianpuPages(next: string[]): void {
    liveJianpuPages = next;
  }

  function onJianpuFollow(next: FollowColumn[]): void {
    liveJianpuFollowCols = next;
  }

  function openBigView(): void {
    if (view === 'edit') {
      editorBigSignal += 1;
      return;
    }
    if (view === 'jianpu') {
      if (!hasJp || liveJianpuPages.length === 0) return;
      bigKind = 'jianpu';
      bigInitial = 0;
    } else if (view === 'staff') {
      if (!hasStaffContent) return;
      bigKind = 'staff';
      bigInitial = 0;
    } else if (view === 'pages') {
      if (pages.length === 0) return;
      bigKind = 'pages';
      bigInitial = Math.min(pageIndex, pages.length - 1);
    } else {
      return;
    }
    bigOpen = true;
  }

  onMount(() => {
    pickInitialGroup();
  });

  $effect(() => {
    if (!onPlayerContext) return;
    if (!activeGroup) {
      untrack(() => onPlayerContext?.(null));
      return;
    }
    const ctx = {
      song,
      group: activeGroup,
      scoreGroup: scoreGroup || activeGroup,
      hasScore: canLiveStaff,
      withLyrics,
      octave,
    };
    // 通知父组件时不要追踪父组件里的 playerCtx / playback 状态，避免写入后又反向触发本 effect。
    untrack(() => onPlayerContext?.(ctx));
  });

  onDestroy(() => {
    staffSeq += 1;
    untrack(() => onPlayerContext?.(null));
  });
</script>

{#snippet songInfoMeta()}
    <span class="eyebrow">歌曲</span>
    <span class="song-meta-title">{song.title}</span>
    <span class="hero-sep">·</span>
    {#if song.artist}
      <span class="hero-artist">{song.artist}</span>
    {:else}
      <span class="muted">未知作者</span>
    {/if}
    {#if song.engine}
      <span class="hero-sep">·</span>
      <span class="muted">{song.engine}</span>
    {/if}
    <span class="hero-sep">·</span>
    <span class="muted">更新于 {formatDate(song.updated)}</span>
  {/snippet}

  {#snippet songInfoChips()}
    {#if song.key}
      <span class="chip"><span class="chip-label">调</span>{song.key}</span>
    {/if}
    {#if song.bars != null}
      <span class="chip"><span class="chip-label">小节</span>{song.bars}</span>
    {/if}
    {#if song.notes != null}
      <span class="chip"><span class="chip-label">音符</span>{song.notes}</span>
    {/if}
    {#if song.duration != null}
      <span class="chip"><span class="chip-label">时长</span>{formatDuration(song.duration)}</span>
    {/if}
    <span class="chip"><span class="chip-label">谱组</span>{groupNames.length}</span>
    <button
      class="chip chip-btn"
      class:chip-warn={song.audioSource && !song.audioSource.exists}
      class:chip-muted={!song.audioSource}
      type="button"
      title={song.audioSource?.exists
        ? `${song.audioSource.path}（点击查看 / 重新定位）`
        : song.audioSource
          ? `记录的路径已失联：${song.audioSource.path}（点击重新定位）`
          : '记录这首歌的源音频位置（重转 / 音频核对要用）'}
      onclick={() => (audioSourceOpen = true)}
    >
      {#if song.audioSource?.exists}
        🎵 原曲
      {:else if song.audioSource}
        ⚠ 原曲失联
      {:else}
        🎵 原曲未记录
      {/if}
    </button>
  {/snippet}

  {#snippet songInfoDetails()}
    <div class="song-info-edit" aria-label="修改歌曲信息">
      {#if infoEditing}
        <form
          class="song-info-form"
          onsubmit={(event) => {
            event.preventDefault();
            void saveSongInfo();
          }}
        >
          <label class="song-info-field">
            <span>曲名</span>
            <input
              type="text"
              maxlength="200"
              aria-label="曲名"
              placeholder="展示用曲名；留空不可保存"
              bind:value={infoTitleDraft}
              disabled={infoBusy}
              onkeydown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  cancelInfoEdit();
                }
              }}
            />
          </label>
          <label class="song-info-field">
            <span>歌手</span>
            <input
              type="text"
              maxlength="200"
              aria-label="歌手"
              placeholder="歌手 / 作者；可留空"
              bind:value={infoArtistDraft}
              disabled={infoBusy}
              onkeydown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  cancelInfoEdit();
                }
              }}
            />
          </label>
          <div class="song-info-form-actions">
            <button class="btn btn-primary btn-small" type="submit" disabled={infoBusy}>
              {infoBusy ? '保存中…' : '保存信息'}
            </button>
            <button class="btn btn-secondary btn-small" type="button" disabled={infoBusy} onclick={cancelInfoEdit}>
              取消
            </button>
            {#if infoError}
              <span class="song-info-error" role="alert">{infoError}</span>
            {/if}
          </div>
          <div class="song-info-dir" title={song.name}>曲库目录：{song.name}（只改展示信息，不改目录名）</div>
        </form>
      {:else}
        <div class="song-info-actions">
          <button
            class="btn btn-quiet btn-small"
            type="button"
            title="修改歌曲展示用的曲名与歌手（不改目录名和音频标签）"
            onclick={startInfoEdit}
          >
            ✎ 修改歌曲信息
          </button>
          {#if infoSaved}
            <span class="song-info-saved" role="status">{infoSaved}</span>
          {/if}
        </div>
      {/if}
    </div>
    {#if hasGenres || canGenres}
      <div class="genre-row" aria-label="题材">
        {#each (song.genres ?? []).slice(0, 5) as genre}
          <span class="genre-pill" title={`Tsumugi-Genres 分数 ${genre.score.toFixed(3)}`}>{genre.name}</span>
        {/each}
        {#if canGenres}
          <button
            class="genre-action"
            type="button"
            disabled={genreBusy}
            title="跑 Tsumugi-Genres：读取这首歌的源音频，给 137 个流派各出一个 0–1 分数（可多标签）。只写 genres.json，不碰谱面；有 GPU 约十几秒，纯 CPU 约 0.1× 实时"
            onclick={() => void runGenres()}
          >
            {genreBusy ? '识别中…' : hasGenres ? '🎼 重识题材' : '🎼 识别题材'}
          </button>
        {/if}
      </div>
    {/if}
    {#if genreMessage || genreError}
      <div class="genre-status" class:is-error={Boolean(genreError)} role="status" aria-live="polite">
        {genreError || genreMessage}
      </div>
    {/if}
    <div class="song-note-row" aria-label="歌曲备注">
      {#if noteEditing}
        <textarea
          class="song-note-input"
          rows="2"
          maxlength="4000"
          placeholder="转调、配器、练习要点…（Ctrl+Enter 保存，Esc 取消）"
          aria-label="歌曲备注"
          bind:value={noteDraft}
          disabled={noteBusy}
          onkeydown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              cancelNoteEdit();
            } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              void saveNote();
            }
          }}
        ></textarea>
        <div class="song-note-actions">
          <button class="btn btn-primary btn-small" type="button" disabled={noteBusy} onclick={() => void saveNote()}>
            {noteBusy ? '保存中…' : '保存备注'}
          </button>
          <button class="btn btn-secondary btn-small" type="button" disabled={noteBusy} onclick={cancelNoteEdit}>
            取消
          </button>
          {#if noteError}
            <span class="song-note-error" role="alert">{noteError}</span>
          {/if}
        </div>
      {:else if songNote}
        <span class="song-note-text">📝 {songNote}</span>
        <button class="btn btn-quiet btn-small" type="button" title="修改备注（Ctrl+Enter 保存，Esc 取消）" onclick={startNoteEdit}>
          ✎ 改备注
        </button>
      {:else}
        <button class="btn btn-quiet btn-small" type="button" title="给这首歌加一条备注（跟着看板保存）" onclick={startNoteEdit}>
          ＋ 备注
        </button>
      {/if}
    </div>
  {/snippet}

<div class="song-view" class:is-editing={view === 'edit'}>
  <section class="song-hero song-hero-compact" aria-label={`${song.title} 歌曲信息`}>
    <div class="hero-compact-row">
      {@render songInfoMeta()}
      <button
        class="btn btn-quiet btn-small hero-details-toggle"
        type="button"
        aria-expanded={infoOpen}
        title="展开 / 收起歌曲信息（曲名、歌手、题材与备注）"
        onclick={toggleInfoPanel}
      >
        {#if infoOpen}
          收起信息 ▴
        {:else}
          歌曲信息{songNote ? ' · 有备注' : ''} ▾
        {/if}
      </button>
    </div>
    <div class="hero-chips hero-chips-compact">
      {@render songInfoChips()}
    </div>
    {#if infoOpen}
      <div class="hero-details">
        {@render songInfoDetails()}
      </div>
    {/if}
  </section>

  <section class="workspace">
    <div class="workspace-top">
    {#if groupNames.length > 0}
      <div class="group-tabs" role="tablist" aria-label="谱组">
        {#each groupNames as name}
          <button
            class="group-tab"
            class:active={name === activeGroup}
            type="button"
            role="tab"
            aria-selected={name === activeGroup}
            onclick={() => setGroup(name)}
          >
            {name}
          </button>
        {/each}
      </div>
    {/if}

    {#if view === 'edit'}
      <div class="song-info-menu">
        <button
          class="btn btn-quiet btn-small song-info-trigger"
          class:is-active={infoOpen}
          type="button"
          aria-expanded={infoOpen}
          aria-haspopup="dialog"
          title="展开 / 收起歌曲信息（曲名、歌手、题材与备注）"
          onclick={toggleInfoPanel}
        >
          歌曲信息{songNote ? ' · 有备注' : ''} {infoOpen ? '▴' : '▾'}
        </button>
        {#if infoOpen}
          <button
            class="popover-backdrop"
            type="button"
            aria-label="关闭歌曲信息"
            onclick={closeInfoPanel}
          ></button>
          <div class="song-info-dropdown" role="dialog" aria-label="歌曲信息">
            <div class="hero-compact-row">
              {@render songInfoMeta()}
            </div>
            <div class="hero-chips hero-chips-compact">
              {@render songInfoChips()}
            </div>
            <div class="hero-details">
              {@render songInfoDetails()}
            </div>
          </div>
        {/if}
      </div>
    {/if}

    {#if groupNames.length > 0}
      <div class="panel-toolbar">
        <div class="view-switch" class:has-main={canEdit} aria-label="工作区视图">
          {#if canEdit}
            <button
              class="seg-btn seg-main active"
              type="button"
              aria-pressed="true"
              title="主布局：左侧编辑当前谱组的 score.jp，右侧实时预览草稿，保存后可重排分页位图"
            >
              ◧ 双栏工作台
            </button>
          {/if}
          {#if canStaff && !canEdit}
            <button
              class="seg-btn seg-derived"
              class:active={view === 'staff'}
              type="button"
              aria-pressed={view === 'staff'}
              title="五线谱预览"
              onclick={() => selectView('staff')}
            >
              五线谱预览
            </button>
          {/if}
          {#if canPages && !canEdit}
            <button
              class="seg-btn seg-derived"
              class:active={view === 'pages'}
              type="button"
              aria-pressed={view === 'pages'}
              title="谱面图"
              onclick={() => selectView('pages')}
            >
              谱面图
            </button>
          {/if}
        </div>

        <div class="toolbar-right">
          {#if view === 'pages' && pages.length > 1}
            <div class="pager" aria-label="谱面翻页">
              <button class="icon-btn" type="button" aria-label="上一页" onclick={() => movePage(-1)}>‹</button>
              <span>{pageIndex + 1} / {pages.length}</span>
              <button class="icon-btn" type="button" aria-label="下一页" onclick={() => movePage(1)}>›</button>
            </div>
          {/if}
          {#if view === 'pages' && group?.recut?.version}
            <span class="version-pill">重切 {group.recut.version}</span>
          {/if}
          {#if canOpenBigView}
            <button
              class="check-btn bigview-btn"
              type="button"
              title={view === 'jianpu'
                ? '全屏查看当前简谱预览（← / → 翻页、缩放与拖动平移，Esc 关闭）'
                : view === 'staff'
                  ? '全屏查看当前五线谱预览（缩放、拖动平移与播放控制，Esc 关闭）'
                  : view === 'edit'
                    ? '全屏查看当前工作台预览（← / → 翻页、缩放与拖动平移，Esc 关闭）'
                    : '全屏查看当前谱面图（← / → 翻页、缩放与拖动平移，Esc 关闭）'}
              onclick={openBigView}
            >
              <span aria-hidden="true">⛶</span>
              大图
            </button>
          {/if}
          {#if canLiveStaff}
            <button
              class="check-btn"
              class:active={withLyrics}
              type="button"
              aria-pressed={withLyrics}
              title="实时简谱与五线谱预览是否配词；静态谱面图保持盘上原样"
              onclick={toggleLyrics}
            >
              <span class="check-mark">{withLyrics ? '✓' : ''}</span>
              配词
            </button>
          {/if}
          {#if octave !== 0}
            <button
              class="check-btn active"
              type="button"
              title="当前预览与试听按八度偏移显示，脚本本身尚未改动；点击恢复 0"
              onclick={() => setOctave(0)}
            >
              八度 {octave > 0 ? `+${octave}` : octave} · 恢复 0
            </button>
          {/if}
          {#if activeGroup}
            <button
              class="check-btn"
              class:active={manageOpen}
              type="button"
              aria-pressed={manageOpen}
              disabled={recutBusy}
              title="复制 / 重命名 / 删除当前谱组：复制与重命名整目录带走脚本、数字谱、图与备份；删除是整目录移到 .trash（不真删）"
              onclick={toggleManage}
            >
              本组管理
            </button>
            <button
              class="check-btn"
              class:active={downloadOpen}
              type="button"
              aria-pressed={downloadOpen}
              title="下载当前谱组：按盘上已生成的 PDF / PNG / SVG / 简谱脚本 / 数字谱 / 五线谱逐项下载，也可整组打包 zip；不会触发重新渲染"
              onclick={() => void toggleDownload()}
            >
              ⬇ 下载
            </button>
          {/if}
          <button
            class="check-btn"
            type="button"
            disabled={Boolean(openBusy)}
            title="在系统文件管理器中打开这首歌的曲谱文件夹（包含全部谱组、脚本与已排图）"
            onclick={() => void openSongLocation('dir')}
          >
            {openBusy === 'dir' ? '打开中…' : '📁 曲谱文件夹'}
          </button>
          {#if canOpenLrc}
            <button
              class="check-btn"
              type="button"
              disabled={Boolean(openBusy)}
              title="用系统默认程序打开这首歌生效的 .lrc（歌曲目录里没有时，开的是原曲旁边那份；配词、音频裁判、偏移修复都用它）"
              onclick={() => void openSongLocation('lrc')}
            >
              {openBusy === 'lrc' ? '打开中…' : '📄 打开 .lrc'}
            </button>
          {/if}
          {#if canDerive || deriveOpen}
            <button
              class="check-btn"
              class:active={deriveOpen}
              type="button"
              aria-pressed={deriveOpen}
              disabled={recutBusy || Boolean(deriveBusy)}
              title="从已有转写标注重排派生谱：补完整单旋律 / 生成转调谱（不重跑模型）；原谱组不动"
              onclick={toggleDerive}
            >
              🧩 派生谱
            </button>
          {/if}
          {#if hasGridInfo && activeGroup}
            <button
              class="check-btn"
              class:active={gridOpen}
              type="button"
              aria-pressed={gridOpen}
              title={`网格自检与转换警告：${gridCheck ? `网格自检 ${gridCheck.ok ? 'OK' : '✗'}` : '无网格自检结果'}${gridIssues.length ? ` · 提示 ${gridIssues.length} 条` : ''}${gridWarnings.length ? ` · 转换警告 ${gridWarnings.length} 条` : ''}`}
              onclick={toggleGridCheck}
            >
              {#if gridCheck?.ok === true}
                🩺 自检 OK
              {:else if gridCheck?.ok === false}
                🩺 自检 ✗
              {:else}
                🩺 自检
              {/if}
            </button>
          {/if}
          {#if canRecut}
            <button
              class="check-btn"
              type="button"
              disabled={recutBusy}
              title="用 SheetSage2-Refined 的 beat-v7u 重切这一首的拍网格 + 逐小节拍号（保留真实变拍），生成新的独立谱组「固定调简谱·重切N」「首调简谱·重切N」；原始谱组、歌曲根 beat/downbeat/meter.lab、*.orig 都不动，派生谱组不重排。需源音频 + Refined + beat-v7u；GPU 快、CPU 慢。极多变拍歌可能变差"
              onclick={requestRecut}
            >
              {recutBusy ? '重切中…' : '🎼 重切节奏'}
            </button>
          {/if}
        </div>
      </div>
    {/if}
    </div>

    {#if groupNames.length === 0}
      <div class="state-box">这首歌目前没有可用谱组。</div>
    {/if}

    <div class="workspace-popovers">
      {#if downloadOpen}
        <div class="group-manage-panel download-panel" aria-label="下载本组产物">
          <div class="gm-head">
            <span class="gm-title">下载 · {activeGroup}</span>
            <button class="btn btn-quiet btn-small" type="button" onclick={closeDownload}>收起</button>
          </div>
          {#if downloadLoading}
            <div class="download-state">
              <div class="spinner" aria-hidden="true"></div>
              <span>正在读取盘上可下载文件…</span>
            </div>
          {:else if downloadError}
            <div class="download-error" role="alert">
              <span>{downloadError}</span>
              <button class="btn btn-secondary" type="button" onclick={() => void toggleDownload(true)}>重试</button>
            </div>
          {:else if downloadData}
            {#if (downloadData.files?.length ?? 0) === 0}
              <div class="gm-note">这一组还没有可下载的文件。保存并重排后才会生成 PDF / PNG / SVG 等产物。</div>
            {:else}
              <div class="download-list">
                {#each downloadSections as [section, items]}
                  <div class="download-section-title">{section}</div>
                  {#each items as item}
                    <a
                      class="download-row"
                      href={downloadUrl(song.name, activeGroup, { file: item.file })}
                      download={item.label}
                      title={`下载 ${item.label}`}
                    >
                      <span class="download-name">{item.label}</span>
                      <span class="download-size">{formatBytes(item.size)}</span>
                    </a>
                  {/each}
                {/each}
                {#if (downloadData.files?.length ?? 0) > 1}
                  {#if downloadData.packable}
                    <a
                      class="download-row download-pack"
                      href={downloadUrl(song.name, activeGroup, { pack: true })}
                      download={`${downloadData.base || activeGroup}.zip`}
                      title="把这一组所有可下载文件打成一个 zip"
                    >
                      <span class="download-name">⬇ 打包下载全部（{downloadData.files?.length} 个文件）</span>
                      <span class="download-size">{formatBytes(downloadData.total)}</span>
                    </a>
                  {:else}
                    <div class="download-row is-disabled" title={downloadData.packNote || '这一组不能打包'}>
                      <span class="download-name">打包下载不可用</span>
                      <span class="download-size">{downloadData.packNote || '文件太多或太大，请逐个下载'}</span>
                    </div>
                  {/if}
                {/if}
              </div>
            {/if}
          {/if}
        </div>
      {/if}

      {#if deriveOpen}
        <div class="group-manage-panel derive-panel" aria-label="生成派生谱">
          <div class="gm-head">
            <span class="gm-title">派生谱 · 从已有转写标注重排（不重跑模型）</span>
            <button class="btn btn-quiet btn-small" type="button" disabled={Boolean(deriveBusy)} onclick={closeDerive}>
              收起
            </button>
          </div>
          <div class="gm-actions derive-actions">
            {#if canGenVoices}
              <button
                class="btn btn-secondary"
                type="button"
                disabled={Boolean(deriveBusy)}
                title="把 Vocal / Ins 两段补成一条完整单旋律（无人声段不再写休止）；不重跑模型；真双声部另走分 stem。产物进「·完整单旋律」新目录，原谱组不动"
                onclick={() => void runDerive('voices')}
              >
                {deriveBusy === 'voices' ? '⏳ 正在补完整单旋律…' : '➕ 补完整单旋律'}
              </button>
            {/if}
            {#if canGenTranspose}
              <span class="derive-transpose">
                <label class="derive-label" for="derive-transpose-key">转调目标</label>
                <select
                  id="derive-transpose-key"
                  class="gm-input derive-select"
                  bind:value={transposeKey}
                  disabled={Boolean(deriveBusy)}
                >
                  {#each transposeKeys as item}
                    <option value={item.key}>{item.label}</option>
                  {/each}
                </select>
                <button
                  class="btn btn-secondary"
                  type="button"
                  disabled={Boolean(deriveBusy)}
                  title="整首谱按音程移到新调，只出固定调简谱（原调产物保留，约几十秒）；不重跑模型"
                  onclick={() => void runDerive('transpose')}
                >
                  {deriveBusy === 'transpose' ? '⏳ 正在生成转调谱…' : '🎹 生成转调谱'}
                </button>
              </span>
            {/if}
          </div>
          {#if deriveMessage}
            <div class="derive-message" role="status" aria-live="polite">{deriveMessage}</div>
          {/if}
          {#if deriveError}
            <div class="gm-error" role="alert">{deriveError}</div>
          {/if}
          <div class="gm-note">
            只在歌曲目录生成新的派生谱组；原谱组与已有编辑不动，同名派生谱组会被本次新结果替换。
          </div>
        </div>
      {/if}

      {#if gridOpen && activeGroup}
        <div class="group-manage-panel grid-check-panel" aria-label="网格自检">
          <div class="gm-head">
            <span class="gm-title">网格自检 · {activeGroup}</span>
            <button class="btn btn-quiet btn-small" type="button" onclick={toggleGridCheck}>收起</button>
          </div>
          {#if gridCheck}
            <div class="grid-summary">
              <span
                class="grid-pill"
                class:is-ok={gridCheck.ok === true}
                class:is-bad={gridCheck.ok === false}
              >
                {gridCheck.ok === true ? '✓ 网格自检 OK' : gridCheck.ok === false ? '✗ 网格自检未通过' : '网格自检'}
              </span>
              <span class="grid-stat">谱面 {gridCheck.scoreBars ?? '–'} 小节</span>
              <span class="grid-stat">强拍 {gridCheck.downbeats ?? '–'}</span>
              <span class="grid-stat">拍点 {gridCheck.beats ?? '–'}</span>
              {#if gridCheck.events != null}
                <span class="grid-stat">事件 {gridCheck.events}</span>
              {/if}
              <span class="grid-stat" class:is-warn={(gridCheck.emptyBars ?? 0) > 0}>
                空小节 {gridCheck.emptyBars ?? 0}
              </span>
            </div>
          {:else}
            <div class="gm-note">这一组没有网格自检结果。</div>
          {/if}
          {#if gridIssues.length > 0}
            <div class="grid-subtitle">自检提示（{gridIssues.length}）· 带位置的条目可点击展开文件上下文</div>
            <div class="grid-issues">
              {#each gridIssues as issue, idx (`${issue.code ?? 'issue'}-${idx}`)}
                {@const loc = issueLoc(issue)}
                {@const issueKey = loc ? `${loc.file}:${loc.line}` : ''}
                {@const opened = Boolean(issueKey && openIssueKey === issueKey)}
                <div class="grid-issue-row">
                  <button
                    class="grid-issue"
                    class:is-error={issue.severity === 'error'}
                    class:is-open={opened}
                    class:is-static={!loc}
                    type="button"
                    disabled={!loc}
                    title={loc ? `点击${opened ? '收起' : '展开'} ${loc.file} 第 ${loc.line} 行上下文` : ''}
                    onclick={() => void toggleGridIssue(issue)}
                  >
                    <span class="grid-issue-sev">[{issue.severity || 'info'}]</span>
                    <span class="grid-issue-msg">{issue.message}</span>
                    {#if loc}
                      <span class="grid-issue-pos">{loc.file}:{loc.line}</span>
                    {/if}
                  </button>
                  {#if opened && loc}
                    {#if gridFileLoading[loc.file] && gridFiles[loc.file] === undefined}
                      <pre class="grid-file">加载中…</pre>
                    {:else if gridFileErrors[loc.file] && gridFiles[loc.file] === undefined}
                      <pre class="grid-file is-error">读取失败：{gridFileErrors[loc.file]}</pre>
                    {:else if gridFiles[loc.file] !== undefined}
                      <pre class="grid-file">{#each gridContextLines(loc.file, loc.line) as row}<div class="grid-ln" class:hit={row.hit}>{row.text}</div>{/each}</pre>
                    {/if}
                  {/if}
                </div>
              {/each}
            </div>
          {/if}
          {#if gridWarnings.length > 0}
            <div class="grid-subtitle">转换警告（{gridWarnings.length}）</div>
            <div class="grid-warnings">
              {#each gridWarnings as warning, idx (idx)}
                <div class="grid-warning">· {warning}</div>
              {/each}
            </div>
          {/if}
          {#if gridCheck && gridIssues.length === 0 && gridWarnings.length === 0}
            <div class="gm-note">没有网格问题或转换警告。</div>
          {/if}
        </div>
      {/if}

      {#if manageOpen && activeGroup}
        <div class="group-manage-panel" aria-label="本组管理">
          <div class="gm-head">
            <span class="gm-title">本组管理 · {activeGroup}</span>
            <button class="btn btn-quiet btn-small" type="button" onclick={toggleManage}>收起</button>
          </div>
          {#if groupOpBlocked}
            <div class="gm-warn">编辑页有未保存的脚本改动：先「仅保存 / 保存并重排」或「恢复文件内容」，再复制 / 重命名 / 删除谱组。</div>
          {/if}
          <div class="gm-actions">
            <button
              class="btn btn-secondary"
              type="button"
              disabled={groupOpBusy || groupOpBlocked}
              title="把这一组整目录复制成新的一组（脚本、数字谱、已排的图、.bak 备份都带上），改坏了随时切回原件"
              onclick={() => openGroupOp('copy')}
            >
              ⧉ 复制本组
            </button>
            <button
              class="btn btn-secondary"
              type="button"
              disabled={groupOpBusy || groupOpBlocked}
              title="重命名这一组的目录（脚本、数字谱、已排的图、备份都跟着走）。只改文件夹名，不改谱内标题"
              onclick={() => openGroupOp('rename')}
            >
              🏷 重命名
            </button>
            <button
              class="btn btn-secondary"
              type="button"
              disabled={groupOpBusy || groupOpBlocked}
              title="删除这一组产物：不真删，整目录移到产物根 .trash/（带时间戳），可手动挪回"
              onclick={() => openGroupOp('delete')}
            >
              🗑 删除本组
            </button>
          </div>

          {#if groupOpMode === 'copy' || groupOpMode === 'rename'}
            <div class="gm-form">
              <label class="gm-field">
                <span>{groupOpMode === 'copy' ? '新组名' : '新的组名'}</span>
                <input
                  class="gm-input"
                  type="text"
                  aria-label="新组名"
                  spellcheck="false"
                  autocomplete="off"
                  bind:value={groupOpName}
                  disabled={groupOpBusy}
                  onkeydown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void submitGroupOp();
                    } else if (event.key === 'Escape') {
                      event.preventDefault();
                      cancelGroupOp();
                    }
                  }}
                />
              </label>
              {#if groupOpNameError}
                <div class="gm-error" role="alert">{groupOpNameError}</div>
              {:else}
                <div class="gm-note">
                  {groupOpMode === 'copy'
                    ? '脚本、数字谱、已排的图与 .bak 备份都会复制到新组，原组不动；改坏了可随时切回。'
                    : '只改文件夹名：脚本、数字谱、图与备份都跟着走，谱内标题不变。'}
                </div>
              {/if}
              <div class="gm-form-actions">
                <button
                  class="btn btn-primary"
                  type="button"
                  disabled={groupOpBusy || Boolean(groupOpNameError)}
                  onclick={() => void submitGroupOp()}
                >
                  {groupOpBusy
                    ? groupOpMode === 'copy'
                      ? '复制中…'
                      : '重命名中…'
                    : groupOpMode === 'copy'
                      ? '确认复制'
                      : '确认重命名'}
                </button>
                <button class="btn btn-secondary" type="button" disabled={groupOpBusy} onclick={cancelGroupOp}>
                  取消
                </button>
              </div>
            </div>
          {:else if groupOpMode === 'delete'}
            <div class="gm-form gm-delete">
              <div class="gm-delete-text">
                删掉「{activeGroup}」这组产物？谱面可能有手工改过的地方，所以不真删：整个目录移到产物根的
                <code>.trash/</code> 下（带时间戳），要找回把目录挪回去就行。只影响这一组，歌曲与其它谱组不动。
              </div>
              <div class="gm-form-actions">
                <button
                  class="btn btn-primary"
                  type="button"
                  disabled={groupOpBusy || groupOpBlocked}
                  onclick={() => void submitGroupOp()}
                >
                  {groupOpBusy ? '删除中…' : '确认删除（移到 .trash）'}
                </button>
                <button class="btn btn-secondary" type="button" disabled={groupOpBusy} onclick={cancelGroupOp}>
                  取消
                </button>
              </div>
            </div>
          {/if}

          {#if groupOpMessage || groupOpError}
            <div class="editor-status gm-status" class:is-error={Boolean(groupOpError)} role="status" aria-live="polite">
              {groupOpError || groupOpMessage}
            </div>
          {/if}
        </div>
      {/if}

      {#if recutConfirm}
        <div class="freeze-confirm recut-confirm" role="alertdialog" aria-label="确认重切节奏">
          <div class="freeze-confirm-text">
            对「{song.title}」重切节奏？
            <span class="freeze-confirm-note">
              会生成新的独立谱组「固定调简谱·重切N」「首调简谱·重切N」，每版在 重切N/ 下有自己的拍网格。原始谱组、根 beat/downbeat/meter.lab、*.orig 都不覆盖不清理；五线谱 / 转调 / 单旋律 / 双声部等派生谱组不重排。失败只清本次临时产物。极多变拍复杂歌可能变差。
            </span>
            {#if editorDirty}
              <span class="freeze-confirm-warn">当前编辑页有未保存草稿；重切本身不动原谱组，完成后切到新谱组前仍会再确认离开。</span>
            {/if}
          </div>
          <div class="freeze-confirm-actions">
            <button class="btn btn-primary" type="button" disabled={recutBusy} onclick={() => void runRecut()}>
              确认重切
            </button>
            <button class="btn btn-secondary" type="button" disabled={recutBusy} onclick={cancelRecut}>取消</button>
          </div>
        </div>
      {/if}
    </div>

      {#if recutMessage || recutError || openError}
        <div
          class="editor-status recut-status"
          class:is-error={Boolean(recutError || openError)}
          role="status"
          aria-live="polite"
        >
          {openError || recutError || recutMessage}
        </div>
      {/if}

      {#if groupNames.length > 0}
      {#if view === 'jianpu' && hasJp}
        {#key activeGroup}
          <JianpuPreview
            {song}
            group={activeGroup}
            {withLyrics}
            {octave}
            onPagesChange={onJianpuPages}
            onFollowChange={onJianpuFollow}
          />
        {/key}
      {:else if view === 'pages'}
        <section class="panel paper-panel" aria-label="简谱谱面">
          {#if pages[pageIndex]}
            {#if imageError}
              <div class="state-box error">
                <p>谱面图加载失败</p>
                <button
                  class="btn btn-secondary"
                  type="button"
                  onclick={() => {
                    imageError = false;
                    imageRetry += 1;
                  }}
                >
                  重试
                </button>
              </div>
            {:else}
              <div class="sheet-scroll">
                {#key `${activeGroup}-${pageIndex}-${imageRetry}`}
                  <img
                    class="sheet-img"
                    src={mediaUrl(song.name, activeGroup, pages[pageIndex])}
                    alt={`${song.title} · ${activeGroup} 第 ${pageIndex + 1} 页`}
                    onerror={() => (imageError = true)}
                  />
                {/key}
              </div>
            {/if}
          {:else}
            <div class="state-box">这一组没有已生成的谱面图。</div>
          {/if}
        </section>
      {:else if view === 'staff'}
        <section class="panel staff-panel" aria-label="五线谱预览">
          <div class="staff-head">
            <div class="staff-head-title">
              <span>五线谱</span>
              {#if staffMode === 'abc'}
                <span class="mode-pill">staff.abc</span>
              {:else if staffMode === 'live'}
                <span
                  class="mode-pill live"
                  title={liveStaffSource ? `由「${liveStaffSource}」实时生成` : undefined}
                >
                  实时生成
                </span>
                {#if liveStaffSource}
                  <span class="staff-source">来自 {liveStaffSource}</span>
                {/if}
              {/if}
            </div>
            {#if staffMeta && (staffMeta.bars != null || staffMeta.notes != null)}
              <div class="staff-meta">
                {#if staffMeta.bars != null}<span>{staffMeta.bars} 小节</span>{/if}
                {#if staffMeta.notes != null}<span>{staffMeta.notes} 音符</span>{/if}
              </div>
            {/if}
          </div>

          {#if staffLoading}
            <div class="state-box loading">
              <div class="spinner" aria-hidden="true"></div>
              <p>正在生成五线谱…</p>
            </div>
          {:else if staffError}
            <div class="state-box error">
              <p>五线谱生成失败</p>
              <span class="state-detail">{staffError}</span>
              <div class="button-row">
                <button class="btn btn-secondary" type="button" onclick={retryStaff}>重试</button>
                {#if isStaffGroup && canPages}
                  <button class="btn btn-quiet" type="button" onclick={() => selectView('pages')}>查看谱面图</button>
                {/if}
              </div>
            </div>
          {:else if hasStaffContent}
            {#if staffWarnings.length > 0}
              <div class="warn-box" role="status">
                <span class="warn-title">排版提示</span>
                <span>{staffWarnings.join('；')}</span>
              </div>
            {/if}
            <div class="staff-paper">
              {#if staffMeta?.svgPages?.length}
                <StaffSvgPreview
                  svgPages={staffMeta.svgPages}
                  pageSizes={staffMeta.pageSizes ?? []}
                  boxes={staffMeta.boxes ?? []}
                  song={song.name}
                  group={activeGroup}
                  notes={staffNotes}
                />
              {:else}
                <StaffPreview
                  abc={staffAbc}
                  song={song.name}
                  group={activeGroup}
                  staffMap={staffMeta?.map}
                  notes={staffNotes}
                />
              {/if}
            </div>
          {:else}
            <div class="state-box">没有可显示的五线谱。</div>
          {/if}
        </section>
      {:else if view === 'edit' && hasJp}
        {#key activeGroup}
          <ScriptEditor
            {song}
            group={activeGroup}
            {withLyrics}
            {octave}
            initialSheet={initialEditorSheet}
            {onSaved}
            onDirtyChange={onEditorDirtyChange}
            onRequestLyrics={setLyrics}
            onOctaveChange={setOctave}
            openBigSignal={editorBigSignal}
          />
        {/key}
      {:else}
        <div class="state-box">
          这一组既没有已生成的谱面图，也没有可实时生成的简谱脚本。
        </div>
      {/if}
    {/if}
  </section>
</div>

<AudioSourceDialog
  open={audioSourceOpen}
  songName={song.name}
  songTitle={song.title}
  audioSource={song.audioSource ?? null}
  onClose={() => (audioSourceOpen = false)}
  {onSaved}
/>

{#if bigOpen && bigItems.length > 0}
  <BigViewer
    items={bigItems}
    initialIndex={bigInitial}
    title={song.title}
    subtitle={`${activeGroup} · ${
      bigKind === 'jianpu' ? '简谱预览' : bigKind === 'staff' ? '五线谱预览' : '谱面图'
    }`}
    songName={song.name}
    onClose={() => (bigOpen = false)}
  />
{/if}
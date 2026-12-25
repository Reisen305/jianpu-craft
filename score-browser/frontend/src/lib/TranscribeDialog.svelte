<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import {
    browseFiles,
    cancelTranscribe,
    fetchSettings,
    getTranscribeStatus,
    pickNative,
    startTranscribe,
    uploadAudio,
    type BrowseResponse,
    type TranscribeJob,
    type TranscribeStatus,
  } from './api';
  import AudioPreviewBar from './AudioPreviewBar.svelte';
  import { errorMessage } from './format';

  let {
    open = false,
    onClose,
    onCreated,
    onOpenSong,
    onOpenSettings,
  }: {
    open?: boolean;
    onClose: () => void;
    onCreated?: () => void | Promise<void>;
    onOpenSong?: (name: string) => void;
    onOpenSettings?: () => void;
  } = $props();

  type View = 'form' | 'progress';

  let view = $state<View>('form');
  let audioInput = $state('');
  let octave = $state<'auto' | '0' | '-1' | '1'>('auto');
  let melodyOnly = $state(true);
  let allVoices = $state(false);
  let stems = $state(false);
  let stemsDevice = $state<'auto' | 'gpu' | 'cpu'>('auto');
  let piano2hands = $state(false);

  let busy = $state(false);
  let hint = $state('');
  let hintKind = $state<'' | 'ok' | 'err'>('');
  let nativeBusy = $state(false);
  let uploadBusy = $state(false);
  let dragging = $state(false);

  let browseOpen = $state(false);
  let browseBusy = $state(false);
  let browseData = $state<BrowseResponse | null>(null);
  let browsePath = $state('');
  let browseError = $state('');
  let previewPath = $state('');
  let previewTitle = $state('');
  let previewNonce = $state(0);

  let gpuKnown = $state(false);
  let gpuOn = $state(false);

  let status = $state<TranscribeStatus | null>(null);
  let statusError = $state('');
  let showHistory = $state(false);
  let cancelBusyId = $state<number | null>(null);
  let lastDoneId = $state<number | null>(null);

  let audioField: HTMLInputElement | undefined = $state();
  let fileField: HTMLInputElement | undefined = $state();
  let logField: HTMLPreElement | undefined = $state();
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let destroyed = false;
  let wasOpen = false;

  const jobs = $derived(status?.jobs ?? []);
  const activeJobs = $derived(
    jobs.filter((j) => j.status === 'running' || j.status === 'queued' || j.status === 'interrupted'),
  );
  const endedJobs = $derived.by(() => {
    const ended = jobs.filter(
      (j) => j.status !== 'running' && j.status !== 'queued' && j.status !== 'interrupted',
    );
    // 队列 id 递增，历史记录按最新完成的排在最上面
    return ended.sort((a, b) => b.id - a.id);
  });
  const latestDoneJob = $derived(jobs.length ? ([...jobs].reverse().find((j) => j.status === 'done') ?? null) : null);
  const canDismiss = $derived(!busy && !nativeBusy && !uploadBusy);

  function basename(path: string): string {
    const parts = String(path || '').split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] || String(path || '');
  }

  function joinPath(base: string, name: string): string {
    if (!base) return name;
    return `${base.replace(/[\\/]+$/, '')}/${name}`;
  }

  function setAudioPath(path: string): void {
    audioInput = path;
    try {
      localStorage.setItem('trLastAudio', path);
    } catch {
      // 本地存储不可用不影响选择文件
    }
  }

  function clearHint(): void {
    hint = '';
    hintKind = '';
  }

  function stopPolling(): void {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function hasQueueWork(st: TranscribeStatus): boolean {
    return Boolean(st.running) || (st.jobs ?? []).some((j) => j.status === 'queued' || j.status === 'running');
  }

  async function fetchStatus(): Promise<TranscribeStatus | null> {
    const st = await getTranscribeStatus();
    if (destroyed) return null;
    status = st;
    statusError = '';
    const done = (st.jobs ?? []).filter((j) => j.status === 'done');
    const latest = done.length > 0 ? done[done.length - 1] : null;
    if (lastDoneId === null) {
      lastDoneId = latest?.id ?? 0;
    } else if (latest && latest.id !== lastDoneId) {
      lastDoneId = latest.id;
      void onCreated?.();
    }
    return st;
  }

  async function pollOnce(): Promise<void> {
    try {
      const st = await fetchStatus();
      if (!st) return;
      if (!hasQueueWork(st) && !(st.jobs ?? []).some((j) => j.status === 'interrupted')) stopPolling();
    } catch (e) {
      statusError = errorMessage(e);
    }
  }

  function startPolling(): void {
    if (pollTimer) return;
    void pollOnce();
    pollTimer = setInterval(() => void pollOnce(), 2000);
  }

  async function bootstrap(): Promise<void> {
    try {
      const st = await fetchStatus();
      if (!st || destroyed) return;
      if (hasQueueWork(st) || (st.jobs ?? []).some((j) => j.status === 'interrupted')) {
        view = 'progress';
        startPolling();
      }
    } catch (e) {
      statusError = errorMessage(e);
    }
    try {
      const settings = await fetchSettings();
      if (destroyed) return;
      const effective = (settings.effective ?? {}) as Record<string, unknown>;
      gpuOn = Boolean(effective.transcribe_gpu);
      gpuKnown = true;
    } catch {
      gpuKnown = false;
    }
  }

  async function loadAudioBrowse(target: string, allowFallback = false): Promise<void> {
    browseOpen = true;
    browseBusy = true;
    browseError = '';
    if (target) browsePath = target;
    try {
      let data = await browseFiles(target, '');
      if (data.error && allowFallback && target) data = await browseFiles('', '');
      if (destroyed) return;
      if (data.error) {
        browseError = data.error;
        return;
      }
      browseData = data;
      browsePath = data.raw ? '' : data.path || '';
      if (data.file) setAudioPath(data.file);
    } finally {
      if (!destroyed) browseBusy = false;
    }
  }

  function toggleBrowse(): void {
    if (browseOpen) {
      browseOpen = false;
      browseError = '';
      return;
    }
    void loadAudioBrowse(audioInput.trim(), true);
  }

  function submitBrowsePath(): void {
    if (browseBusy) return;
    void loadAudioBrowse(browsePath.trim());
  }

  function goUp(): void {
    const parent = browseData?.parent;
    if (parent === null || parent === undefined || browseBusy) return;
    void loadAudioBrowse(parent === '@@drives' ? '' : parent);
  }

  function enterDir(name: string): void {
    if (!browseData || browseBusy) return;
    void loadAudioBrowse(browseData.raw ? name : joinPath(browseData.path || '', name));
  }

  function showPreview(path: string, title: string): void {
    previewPath = path;
    previewTitle = title;
    previewNonce += 1;
  }

  function closePreview(): void {
    previewPath = '';
    previewTitle = '';
  }

  function pickFile(name: string): void {
    if (!browseData) return;
    setAudioPath(joinPath(browseData.path || '', name));
    browseOpen = false;
    browseError = '';
  }

  async function nativePick(): Promise<void> {
    if (nativeBusy || busy || uploadBusy) return;
    nativeBusy = true;
    hint = '请在弹出的本机对话框里选音频文件…';
    hintKind = '';
    try {
      const res = await pickNative({ op: 'transcribe_audio' });
      if (destroyed) return;
      if (res.cancelled) {
        clearHint();
        return;
      }
      if (res.ok === false || res.error || !res.path) {
        hint = `⚠ ${res.error || '本机选择失败'}`;
        hintKind = 'err';
        return;
      }
      setAudioPath(res.path);
      browseOpen = false;
      hint = `✅ 已选择：${basename(res.path)}`;
      hintKind = 'ok';
    } catch (e) {
      if (destroyed) return;
      hint = `⚠ 本机选择失败：${errorMessage(e)}`;
      hintKind = 'err';
    } finally {
      if (!destroyed) nativeBusy = false;
    }
  }

  async function doUpload(file: File): Promise<void> {
    if (uploadBusy || busy) return;
    uploadBusy = true;
    hint = `⏳ 上传中：${file.name}（${(file.size / 1048576).toFixed(1)} MB）…`;
    hintKind = '';
    try {
      const res = await uploadAudio(file);
      if (destroyed) return;
      if (res.ok === false || res.error || !res.path) {
        hint = `⚠ ${res.error || '上传失败'}`;
        hintKind = 'err';
        return;
      }
      setAudioPath(res.path);
      hint = `✅ 已接收：${file.name}（已暂存到产物根 .uploads，原文件在哪都不影响）`;
      hintKind = 'ok';
    } catch (e) {
      if (destroyed) return;
      hint = `⚠ 上传失败：${errorMessage(e)}`;
      hintKind = 'err';
    } finally {
      if (!destroyed) uploadBusy = false;
    }
  }

  function triggerUpload(): void {
    if (uploadBusy || busy) return;
    fileField?.click();
  }

  async function handleFileInput(event: Event & { currentTarget: HTMLInputElement }): Promise<void> {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (file) await doUpload(file);
  }

  function onDragOver(event: DragEvent): void {
    event.preventDefault();
    if (!uploadBusy && !busy) dragging = true;
  }

  function onDragLeave(event: DragEvent): void {
    const target = event.currentTarget as HTMLElement | null;
    const related = event.relatedTarget as Node | null;
    if (!target || !related || !target.contains(related)) dragging = false;
  }

  function onDrop(event: DragEvent): void {
    event.preventDefault();
    dragging = false;
    const file = event.dataTransfer?.files?.[0];
    if (file) void doUpload(file);
  }

  async function submit(): Promise<void> {
    if (busy || uploadBusy || nativeBusy) return;
    const audio = audioInput.trim();
    if (!audio) {
      hint = '⚠ 先填音频路径，或点「本机选择 / 上传文件 / 浏览」';
      hintKind = 'err';
      audioField?.focus();
      return;
    }
    try {
      localStorage.setItem('trLastAudio', audio);
    } catch {
      // 本地存储不可用不影响入队
    }
    busy = true;
    clearHint();
    browseOpen = false;
    try {
      const res = await startTranscribe({
        audio,
        octave,
        melodyOnly,
        allVoices,
        stems,
        stemsDevice: stems ? stemsDevice : 'auto',
        piano2hands,
      });
      if (destroyed) return;
      if (res.ok === false || res.error || res.id == null) {
        hint = `⚠ ${res.error || '入队失败'}`;
        hintKind = 'err';
        return;
      }
      view = 'progress';
      statusError = '';
      showHistory = false;
      if (lastDoneId === null) lastDoneId = 0;
      startPolling();
    } catch (e) {
      if (destroyed) return;
      hint = `⚠ ${errorMessage(e)}`;
      hintKind = 'err';
    } finally {
      if (!destroyed) busy = false;
    }
  }

  async function cancelJob(id: number): Promise<void> {
    if (cancelBusyId != null) return;
    cancelBusyId = id;
    statusError = '';
    try {
      const res = await cancelTranscribe(id);
      if (destroyed) return;
      if (res.ok === false || res.error) {
        statusError = res.error || '取消任务失败';
        return;
      }
      await pollOnce();
    } catch (e) {
      if (!destroyed) statusError = errorMessage(e);
    } finally {
      if (!destroyed) cancelBusyId = null;
    }
  }

  function jobLabel(job: TranscribeJob): string {
    const name = basename(job.audio);
    const isStem = job.kind === 'stems';
    const isPiano = job.kind === 'piano2hands';
    switch (job.status) {
      case 'running':
        return `⏳ ${
          isPiano ? '纯钢琴双手谱生成中' : isStem ? '分stem双声部中' : '转写中'
        }：${name}${
          (job.attempts ?? 0) > 1 ? `（第 ${job.attempts} 次，中断后续跑）` : ''
        }`;
      case 'queued':
        return `⋯ 排队中：${name}${
          isPiano ? '（纯钢琴双手谱）' : isStem ? '（分stem）' : ''
        }`;
      case 'interrupted':
        return `↻ 已中断：${name}（下次启动自动重排）`;
      case 'done':
        return `✅ 完成${isPiano ? '（纯钢琴双手谱）' : ''}：${name}${job.out ? ` → ${basename(job.out)}` : ''}`;
      case 'cancelled':
        return `⊘ 已取消：${name}${isPiano ? '（纯钢琴双手谱）' : ''}`;
      case 'failed':
        return `✗ 失败${isPiano ? '（纯钢琴双手谱）' : ''}${job.rc != null ? `（退出码 ${job.rc}）` : ''}：${name}`;
      default:
        return `${name}（${job.status}）`;
    }
  }

  function jobElapsed(job: TranscribeJob): string {
    const { started, finished } = job;
    if (started == null || finished == null || !Number.isFinite(started) || !Number.isFinite(finished)) {
      return '';
    }
    const total = Math.max(0, Math.round(finished - started));
    if (total < 1) return '用时不到 1 秒';
    if (total < 60) return `用时 ${total} 秒`;
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    if (minutes < 60) {
      return seconds ? `用时 ${minutes} 分 ${seconds} 秒` : `用时 ${minutes} 分钟`;
    }
    const hours = Math.floor(minutes / 60);
    const restMinutes = minutes % 60;
    return restMinutes ? `用时 ${hours} 小时 ${restMinutes} 分` : `用时 ${hours} 小时`;
  }

  function doneOutDir(job: TranscribeJob): string {
    // 旧日志里块边界可能把 [HH:MM:SS] 行戳插到路径末尾，显示/打开前兜底清理。
    return (job.out || '').trim().replace(/(?:\s*\[\d{1,2}:\d{2}:\d{2}\])+\s*$/, '');
  }

  function openDone(job: TranscribeJob): void {
    const name = basename(doneOutDir(job));
    if (!name) return;
    close();
    onOpenSong?.(name);
  }

  function close(): void {
    if (!canDismiss) return;
    stopPolling();
    browseOpen = false;
    onClose();
  }

  function backToForm(): void {
    view = 'form';
    clearHint();
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (!open) return;
    if (event.key !== 'Escape') return;
    if (view === 'form' && browseOpen) {
      event.preventDefault();
      browseOpen = false;
      browseError = '';
      return;
    }
    if (!canDismiss) return;
    event.preventDefault();
    close();
  }

  onMount(() => {
    window.addEventListener('keydown', handleKeydown, true);
  });

  onDestroy(() => {
    destroyed = true;
    stopPolling();
    window.removeEventListener('keydown', handleKeydown, true);
  });

  $effect(() => {
    const logText = status?.log ?? '';
    if (!logText || !logField) return;
    untrack(() => {
      if (logField) logField.scrollTop = logField.scrollHeight;
    });
  });

  $effect(() => {
    const isOpen = open;
    if (isOpen && !wasOpen) {
      untrack(() => {
        view = 'form';
        busy = false;
        nativeBusy = false;
        uploadBusy = false;
        dragging = false;
        hint = '';
        hintKind = '';
        browseOpen = false;
        browseBusy = false;
        browseData = null;
        browsePath = '';
        browseError = '';
        previewPath = '';
        previewTitle = '';
        gpuKnown = false;
        gpuOn = false;
        status = null;
        statusError = '';
        showHistory = false;
        cancelBusyId = null;
        lastDoneId = null;
        octave = 'auto';
        melodyOnly = true;
        allVoices = false;
        stems = false;
        stemsDevice = 'auto';
        piano2hands = false;
        try {
          audioInput = localStorage.getItem('trLastAudio') || '';
        } catch {
          audioInput = '';
        }
      });
      void bootstrap();
      void tick().then(() => {
        if (view === 'form') audioField?.focus();
      });
    }
    if (!isOpen && wasOpen) stopPolling();
    wasOpen = isOpen;
  });
</script>

{#if open}
  <div
    class="import-backdrop"
    role="presentation"
    onclick={(event) => {
      if (event.target === event.currentTarget) close();
    }}
  >
    <div
      class="import-dialog transcribe-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="transcribe-title"
      tabindex="-1"
      ondragover={onDragOver}
      ondragleave={onDragLeave}
      ondrop={onDrop}
    >
      {#snippet historyBlock()}
        {#if endedJobs.length > 0}
          <div class="transcribe-history">
            <button class="link-btn" type="button" onclick={() => (showHistory = !showHistory)}>
              {showHistory ? '▾' : '▸'} 历史记录 {endedJobs.length} 条（完成 / 失败 / 取消）
            </button>
            {#if showHistory}
              <div class="transcribe-history-list">
                {#each endedJobs as job (job.id)}
                  <div class="transcribe-job">
                    <div class="transcribe-job-main">
                      <span
                        class="transcribe-job-text"
                        class:is-err={job.status === 'failed' || job.status === 'interrupted'}
                        class:is-ok={job.status === 'done'}
                      >{jobLabel(job)}</span>
                      {#if jobElapsed(job)}
                        <span class="transcribe-job-elapsed">{jobElapsed(job)}</span>
                      {/if}
                    </div>
                    {#if job.reason}
                      <div class="transcribe-job-why">{job.reason}</div>
                    {/if}
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        {/if}
      {/snippet}

      <div class="import-head">
        <div>
          <div class="import-title" id="transcribe-title">🎵 转写新歌</div>
          <div class="import-sub">加入 SheetSage2-Refined 转写队列，可同时排多首；关掉弹窗不影响</div>
        </div>
        <button
          class="btn btn-quiet btn-small"
          type="button"
          aria-label="关闭转写弹窗"
          disabled={!canDismiss}
          onclick={close}
        >✕</button>
      </div>

      {#if view === 'form'}
        <div class="transcribe-drop" class:is-drag={dragging}>
          <div class="transcribe-label">音频文件（flac / mp3 / wav…）</div>
          <div class="import-row transcribe-audio-row">
            <input
              class="import-input"
              type="text"
              spellcheck="false"
              placeholder="点「本机选择…」挑歌，或点「上传文件… / 浏览」"
              aria-label="音频文件路径"
              bind:this={audioField}
              bind:value={audioInput}
              disabled={busy || uploadBusy}
              oninput={clearHint}
              onkeydown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void submit();
                }
              }}
            />
            <button
              class="btn btn-secondary"
              type="button"
              disabled={nativeBusy || busy || uploadBusy}
              title="弹出系统的文件选择对话框：选中即授权，不用再配 JP_ALLOWED_ROOTS"
              onclick={() => void nativePick()}
            >{nativeBusy ? '选择中…' : '本机选择…'}</button>
            <button
              class="btn btn-secondary"
              type="button"
              disabled={uploadBusy || busy || nativeBusy}
              title="从浏览器上传音频，暂存到产物根 .uploads/ 后用于转写"
              onclick={triggerUpload}
            >{uploadBusy ? '上传中…' : '上传文件…'}</button>
            <button class="btn btn-secondary" type="button" disabled={browseBusy || busy || uploadBusy} onclick={toggleBrowse}>
              {browseBusy ? '读取中…' : browseOpen ? '收起' : '浏览'}
            </button>
          </div>
          <input
            class="transcribe-file-input"
            type="file"
            accept="audio/*,.flac,.mp3,.wav,.m4a,.ogg,.opus,.aac,.wma"
            aria-label="选择要上传的音频文件"
            bind:this={fileField}
            onchange={handleFileInput}
          />
          <div class="transcribe-drop-hint">也可以把音频文件拖到这个弹窗里；上传会暂存到产物根 <code>.uploads/</code>。</div>
          {#if previewPath}
            {#key previewNonce}
              <AudioPreviewBar path={previewPath} title={previewTitle} onClose={closePreview} />
            {/key}
          {/if}
        </div>

        {#if browseOpen}
          <div class="import-browser" aria-label="选择音频文件">
            <div class="import-browse-head">
              <button
                class="btn btn-quiet btn-small"
                type="button"
                disabled={browseBusy || browseData?.parent == null}
                onclick={goUp}
              >↑ 上一级</button>
              <input
                class="import-browse-input"
                type="text"
                spellcheck="false"
                placeholder="输入目录或音频路径后回车（如 J:\AI\outputs\audio\sheetsage2）"
                aria-label="浏览目录路径"
                bind:value={browsePath}
                disabled={browseBusy}
                onkeydown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    submitBrowsePath();
                  }
                }}
              />
              <button class="btn btn-quiet btn-small" type="button" disabled={browseBusy} onclick={submitBrowsePath}>
                前往
              </button>
              <button class="btn btn-quiet btn-small" type="button" disabled={browseBusy} onclick={() => (browseOpen = false)}>
                收起
              </button>
            </div>
            {#if browseError}
              <div class="import-browse-error">{browseError}</div>
            {:else if browseData}
              <div class="import-browse-list transcribe-browse-list">
                {#each browseData.dirs ?? [] as dir}
                  <button class="import-entry" type="button" disabled={browseBusy} onclick={() => enterDir(dir)}>📁 {dir}</button>
                {/each}
                {#each browseData.files ?? [] as file}
                  <div class="audio-browse-row">
                    <button
                      class="import-entry is-file audio-browse-pick"
                      type="button"
                      disabled={browseBusy}
                      onclick={() => pickFile(file)}
                    >🎵 {file}</button>
                    <button
                      class="audio-browse-play"
                      type="button"
                      disabled={browseBusy}
                      title={`试听 ${file}`}
                      aria-label={`试听 ${file}`}
                      onclick={() => showPreview(joinPath(browseData?.path || '', file), file)}
                    >▶</button>
                  </div>
                {/each}
                {#if (browseData.dirs ?? []).length === 0 && (browseData.files ?? []).length === 0}
                  <div class="import-browse-empty">这个目录里没有可用的音频文件</div>
                {/if}
              </div>
            {:else if browseBusy}
              <div class="import-browse-empty">正在读取目录…</div>
            {/if}
          </div>
        {/if}

        <div class="transcribe-options">
          <label
            class="transcribe-check"
            title="只跑纯钢琴双手谱：先取结构标签，再用 Transkun V2 + PM2S 同时生成两份「固定调简谱·钢琴双手」（无速度曲线，排前）和「固定调简谱·钢琴双手·速度曲线」（按实际演奏速度回放），不排默认单旋律谱。"
          >
            <input
              type="checkbox"
              bind:checked={piano2hands}
              disabled={busy || uploadBusy}
              onchange={(e) => {
                if ((e.currentTarget as HTMLInputElement).checked) {
                  stems = false;
                  allVoices = false;
                }
              }}
            />
            纯钢琴双手谱
          </label>
          {#if !piano2hands}
            <label class="transcribe-opt">
              <span>八度</span>
              <select bind:value={octave} disabled={busy || uploadBusy}>
                <option value="auto">自动</option>
                <option value="0">0</option>
                <option value="-1">-1</option>
                <option value="1">+1</option>
              </select>
            </label>
            <label class="transcribe-check">
              <input type="checkbox" bind:checked={melodyOnly} disabled={busy || uploadBusy} />
              只留主旋律（无和弦）
            </label>
            <label class="transcribe-check">
              <input type="checkbox" bind:checked={allVoices} disabled={busy || uploadBusy} />
              两个声部都出
            </label>
            <label
              class="transcribe-check"
              title="正常跑完单声部谱之后，再用 demucs 把人声 / 伴奏剥开、各转一遍，另出一份「歌名·stem双声部」。"
            >
              <input type="checkbox" bind:checked={stems} disabled={busy || uploadBusy} />
              追加分stem双声部
            </label>
            {#if stems}
              <label class="transcribe-opt">
                <span>分离设备</span>
                <select bind:value={stemsDevice} disabled={busy || uploadBusy}>
                  <option value="auto">自动</option>
                  <option value="gpu">GPU</option>
                  <option value="cpu">CPU</option>
                </select>
              </label>
            {/if}
          {/if}
        </div>

        <div class="transcribe-device">
          {#if piano2hands}
            纯钢琴双手谱：结构标签 → Transkun V2 → PM2S 双手谱两份（无速度曲线 / 速度曲线，不排默认单旋律谱）
          {:else if gpuKnown}
            {#if gpuOn}
              转写设备：<b>GPU（ROCm）</b> · 可在设置页关闭
            {:else}
              转写设备：CPU ·
              <button
                class="link-btn"
                type="button"
                onclick={() => {
                  close();
                  onOpenSettings?.();
                }}
              >去设置里开 GPU</button>
            {/if}
          {:else}
            转写设备：按设置页配置
          {/if}
        </div>

        <div class="import-actions">
          <button
            class="btn btn-primary"
            type="button"
            disabled={busy || uploadBusy || nativeBusy || !audioInput.trim()}
            onclick={() => void submit()}
          >{busy ? '入队中…' : '▶ 开始转写'}</button>
        </div>

        {#if hint}
          <div
            class="transcribe-hint"
            class:is-error={hintKind === 'err'}
            class:is-ok={hintKind === 'ok'}
            role="status"
            aria-live="polite"
          >{hint}</div>
        {/if}

        <div class="transcribe-form-history">
          {@render historyBlock()}
        </div>
      {:else}
        <div class="transcribe-progress">
          {#if statusError}
            <div class="import-status is-error" role="status" aria-live="polite">{statusError}</div>
          {/if}

          <div class="transcribe-state" aria-live="polite">
            {#if activeJobs.length > 0}
              {#each activeJobs as job (job.id)}
                <div class="transcribe-job">
                  <div class="transcribe-job-main">
                    <span
                      class="transcribe-job-text"
                      class:is-err={job.status === 'failed' || job.status === 'interrupted'}
                      class:is-ok={job.status === 'done'}
                    >{jobLabel(job)}</span>
                    {#if job.status === 'running' || job.status === 'queued'}
                      <button
                        class="transcribe-cancel"
                        type="button"
                        title="取消该任务"
                        disabled={cancelBusyId === job.id}
                        onclick={() => void cancelJob(job.id)}
                      >{cancelBusyId === job.id ? '…' : '✕'}</button>
                    {/if}
                  </div>
                  {#if job.reason}
                    <div class="transcribe-job-why">{job.reason}</div>
                  {/if}
                </div>
              {/each}
            {:else}
              <div class="transcribe-empty">现在没有跑着或排队中的任务</div>
            {/if}

            {@render historyBlock()}
          </div>

          {#if status?.awake?.on}
            <div class="transcribe-awake">
              ☕ 已阻止系统睡眠（{status.awake.how || '系统电源锁'}，服务器在跑期间一直有效，不只是转写那几分钟）
            </div>
          {/if}

          {#if status?.log}
            <pre class="transcribe-log" aria-label="当前转写任务日志" bind:this={logField}>{status.log}</pre>
          {/if}

          {#if latestDoneJob?.out}
            <div class="import-actions">
              <button class="btn btn-primary" type="button" onclick={() => openDone(latestDoneJob)}>
                打开 {basename(doneOutDir(latestDoneJob))} ▶
              </button>
            </div>
          {/if}

          <div class="transcribe-progress-actions">
            <button class="btn btn-secondary" type="button" onclick={backToForm}>＋ 加一首进队列</button>
            <span class="transcribe-note">队列存在服务端（重启 / 断电后接着跑）；关闭弹窗不取消任务。</span>
          </div>
        </div>
      {/if}
    </div>
  </div>
{/if}
<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import {
    browseFiles,
    findAudio,
    openLocation,
    pickNative,
    saveAudioSource,
    type AudioCandidate,
    type BrowseResponse,
    type FindAudioResponse,
  } from './api';
  import AudioPreviewBar from './AudioPreviewBar.svelte';
  import { errorMessage, formatBytes, formatDate } from './format';

  let {
    open = false,
    songName,
    songTitle = '',
    audioSource = null,
    onClose,
    onSaved,
  }: {
    open?: boolean;
    songName: string;
    songTitle?: string;
    audioSource?: { path: string; exists: boolean } | null;
    onClose: () => void;
    onSaved?: () => void | Promise<void>;
  } = $props();

  let pathInput = $state('');
  let query = $state('');
  let statusText = $state('');
  let message = $state('');
  let error = $state('');
  let searching = $state(false);
  let searchError = $state('');
  let candidates = $state<AudioCandidate[]>([]);
  let selectedIndex = $state(-1);
  let searchInfo = $state<FindAudioResponse | null>(null);
  let confirmClear = $state(false);
  let saveBusy = $state(false);
  let nativeBusy = $state(false);
  let openBusy = $state(false);

  let browseOpen = $state(false);
  let browseBusy = $state(false);
  let browseData = $state<BrowseResponse | null>(null);
  let browsePath = $state('');
  let browseError = $state('');
  let previewPath = $state('');
  let previewTitle = $state('');
  let previewNonce = $state(0);

  let pathField: HTMLInputElement | undefined = $state();
  let queryField: HTMLInputElement | undefined = $state();
  let pickNonce = '';
  let searchSeq = 0;
  let destroyed = false;
  let wasOpen = false;

  const canDismiss = $derived(!saveBusy && !nativeBusy);

  function basename(path: string): string {
    const parts = String(path || '').split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] || String(path || '');
  }

  function joinPath(base: string, name: string): string {
    if (!base) return name;
    return `${base.replace(/[\\/]+$/, '')}/${name}`;
  }

  function clearConfirm(): void {
    confirmClear = false;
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

  function selectCandidate(index: number, note = ''): void {
    const c = candidates[index];
    if (!c) return;
    pathInput = c.path;
    selectedIndex = index;
    pickNonce = '';
    error = '';
    message = '';
    clearConfirm();
    statusText = `${note ? `${note}；` : ''}已选中：${c.path}（点「保存」记录，不对就点别的候选）`;
  }

  function onPathInput(): void {
    pickNonce = '';
    selectedIndex = -1;
    error = '';
    message = '';
    clearConfirm();
  }

  async function loadBrowse(target: string): Promise<void> {
    browseOpen = true;
    browseBusy = true;
    browseError = '';
    if (target) browsePath = target;
    try {
      const data = await browseFiles(target, '');
      if (destroyed) return;
      if (data.error) {
        browseError = data.error;
        return;
      }
      browseData = data;
      browsePath = data.raw ? '' : data.path || '';
      if (data.file) {
        pathInput = data.file;
        selectedIndex = -1;
        pickNonce = '';
        error = '';
        message = '';
        clearConfirm();
        statusText = `已选中：${data.file}（点「保存」记录，不对就点别的候选）`;
      }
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
    const cur = pathInput.trim();
    const isFile = /\.[A-Za-z0-9]{1,5}$/.test(cur);
    const start = cur
      ? isFile
        ? cur.replace(/[\\/][^\\/]*$/, '')
        : cur
      : searchInfo?.roots?.[0] || '';
    void loadBrowse(start);
  }

  function submitBrowsePath(): void {
    if (browseBusy) return;
    void loadBrowse(browsePath.trim());
  }

  function goUp(): void {
    const parent = browseData?.parent;
    if (parent === null || parent === undefined || browseBusy) return;
    void loadBrowse(parent === '@@drives' ? '' : parent);
  }

  function enterDir(name: string): void {
    if (!browseData || browseBusy) return;
    void loadBrowse(browseData.raw ? name : joinPath(browseData.path || '', name));
  }

  function pickFile(name: string): void {
    if (!browseData) return;
    const p = joinPath(browseData.path || '', name);
    pathInput = p;
    selectedIndex = -1;
    pickNonce = '';
    error = '';
    message = '';
    clearConfirm();
    browseOpen = false;
    browseError = '';
    statusText = `已选中：${p}（点「保存」记录，不对就点别的候选）`;
  }

  async function runSearch(term: string): Promise<void> {
    const my = ++searchSeq;
    searching = true;
    searchError = '';
    error = '';
    message = '';
    candidates = [];
    selectedIndex = -1;
    searchInfo = null;
    clearConfirm();
    try {
      const r = await findAudio(songName, term);
      if (destroyed || my !== searchSeq) return;
      searchInfo = r;
      const list = r.candidates ?? [];
      candidates = list;
      if (list.length === 0) {
        statusText = r.autoTitle
          ? `没有同名文件，按歌名「${r.title || ''}」也没搜到。换个关键词，或用「浏览」手动定位。`
          : '没找到匹配的音频。换个关键词，或用「浏览」手动定位。';
        return;
      }
      const where = r.autoTitle ? `（没有同名文件，按歌名「${r.title || ''}」找的）` : '';
      const more = r.truncated ? '（只列前 30 个，缩小关键词能看全）' : '';
      const summary = `在 ${r.indexed ?? 0} 个音频里找到 ${list.length} 个候选${where}${more} · ${r.tookMs ?? 0} ms`;
      const recordedIndex = list.findIndex((c) => c.recorded);
      const best = recordedIndex >= 0 ? recordedIndex : list.findIndex((c) => c.exact);
      if (best >= 0 && !pathInput.trim()) {
        selectCandidate(best, summary);
      } else {
        statusText = summary;
      }
    } catch (e) {
      if (!destroyed && my === searchSeq) searchError = errorMessage(e);
    } finally {
      if (!destroyed && my === searchSeq) searching = false;
    }
  }

  function close(force = false): void {
    if (!force && !canDismiss) return;
    browseOpen = false;
    confirmClear = false;
    onClose();
  }

  async function persistSource(path: string, nonce: string): Promise<void> {
    saveBusy = true;
    error = '';
    message = '正在保存原曲位置…';
    confirmClear = false;
    try {
      await saveAudioSource(songName, path, nonce || undefined);
      await onSaved?.();
      close(true);
    } catch (e) {
      message = '';
      error = errorMessage(e);
    } finally {
      if (!destroyed) saveBusy = false;
    }
  }

  function requestSave(): void {
    if (saveBusy || nativeBusy) return;
    const p = pathInput.trim();
    const nonce = pickNonce;
    pickNonce = '';
    if (!p) {
      if (!confirmClear) {
        confirmClear = true;
        error = '';
        message = '';
        return;
      }
      void persistSource('', '');
      return;
    }
    void persistSource(p, nonce);
  }

  async function pickSource(): Promise<void> {
    if (nativeBusy || saveBusy) return;
    nativeBusy = true;
    error = '';
    confirmClear = false;
    message = '请在弹出的本机对话框里选择音频文件…';
    try {
      const res = await pickNative({ op: 'registry_write', song: songName });
      if (destroyed) return;
      if (res.cancelled) {
        message = '';
        return;
      }
      if (res.ok && res.nonce && res.path) {
        pathInput = res.path;
        selectedIndex = -1;
        await persistSource(res.path, res.nonce);
        return;
      }
      message = '';
      error = res.error || (res.timeout ? '本机选择超时' : '本机选择失败');
    } catch (e) {
      if (destroyed) return;
      message = '';
      error = `本机选择失败：${errorMessage(e)}`;
    } finally {
      if (!destroyed) nativeBusy = false;
    }
  }

  async function openSourceFolder(): Promise<void> {
    if (openBusy) return;
    openBusy = true;
    error = '';
    message = '';
    try {
      const res = await openLocation({ sourceSong: songName });
      if (res.ok !== true) throw new Error(res.error || '后端没有返回原因');
    } catch (e) {
      error = `打开失败：${errorMessage(e)}`;
    } finally {
      if (!destroyed) openBusy = false;
    }
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (!open || event.key !== 'Escape') return;
    if (browseOpen) {
      event.preventDefault();
      browseOpen = false;
      browseError = '';
      return;
    }
    if (confirmClear) {
      event.preventDefault();
      confirmClear = false;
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
    searchSeq += 1;
    window.removeEventListener('keydown', handleKeydown, true);
  });

  $effect(() => {
    const isOpen = open;
    if (isOpen && !wasOpen) {
      untrack(() => {
        const src = audioSource;
        searchSeq += 1;
        query = '';
        message = '';
        error = '';
        searching = false;
        searchError = '';
        candidates = [];
        selectedIndex = -1;
        searchInfo = null;
        confirmClear = false;
        saveBusy = false;
        nativeBusy = false;
        openBusy = false;
        browseOpen = false;
        browseBusy = false;
        browseData = null;
        browsePath = '';
        browseError = '';
        previewPath = '';
        previewTitle = '';
        pickNonce = '';
        if (src?.exists) {
          pathInput = src.path;
          statusText = `✅ 记录的原曲还在：${src.path}`;
        } else {
          pathInput = '';
          statusText = src
            ? `⚠ 上次记录的路径已失联：${src.path}（按文件名重新找…）`
            : '还没记录原曲——按转写时记下的文件名找…';
          void runSearch('');
        }
      });
      void tick().then(() => {
        if (pathInput.trim()) pathField?.focus();
        else queryField?.focus();
      });
    }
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
      class="import-dialog audio-source-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="audio-source-title"
      tabindex="-1"
    >
      <div class="import-head">
        <div>
          <div class="import-title" id="audio-source-title">🎵 原曲定位</div>
          <div class="import-sub">
            {songTitle || songName} · 记录这首歌的源音频位置（重转 / 音频核对要用）
          </div>
        </div>
        <button
          class="btn btn-quiet btn-small"
          type="button"
          aria-label="关闭原曲定位"
          disabled={!canDismiss}
          onclick={() => close()}
        >✕</button>
      </div>

      <div class="audio-source-status" role="status" aria-live="polite">{statusText || ' '}</div>

      {#if previewPath}
        {#key previewNonce}
          <AudioPreviewBar path={previewPath} title={previewTitle} onClose={closePreview} />
        {/key}
      {/if}

      <div class="transcribe-label">源音频路径（文件挪过位置可在此重指定）</div>
      <div class="import-row audio-source-path-row">
        <input
          class="import-input"
          type="text"
          spellcheck="false"
          placeholder="输入音频文件路径，或点「浏览 / 本机选择…」"
          aria-label="源音频路径"
          bind:this={pathField}
          bind:value={pathInput}
          disabled={saveBusy || nativeBusy}
          oninput={onPathInput}
          onkeydown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              requestSave();
            }
          }}
        />
        <button
          class="btn btn-secondary"
          type="button"
          disabled={browseBusy || saveBusy || nativeBusy}
          onclick={toggleBrowse}
        >{browseBusy ? '读取中…' : browseOpen ? '收起' : '浏览'}</button>
        <button
          class="btn btn-secondary"
          type="button"
          disabled={nativeBusy || saveBusy}
          title="弹出系统文件选择器：选中即授权并自动保存为原曲"
          onclick={() => void pickSource()}
        >{nativeBusy ? '选择中…' : '本机选择…'}</button>
        <button
          class="btn btn-primary"
          type="button"
          disabled={saveBusy || nativeBusy}
          onclick={requestSave}
        >{saveBusy ? '保存中…' : '保存'}</button>
      </div>

      {#if audioSource?.exists}
        <div class="audio-source-open-row">
          <button
            class="link-btn"
            type="button"
            disabled={openBusy}
            title="在系统文件管理器中打开当前已记录的原曲所在文件夹"
            onclick={() => void openSourceFolder()}
          >
            {openBusy ? '正在打开…' : '📂 在文件夹中显示原曲'}
          </button>
        </div>
      {/if}

      {#if confirmClear}
        <div class="audio-source-confirm" role="alert">
          <span>清空这首歌的原曲记录？（只清除登记，不会删除音频文件）</span>
          <div class="audio-source-confirm-actions">
            <button
              class="btn danger-primary btn-small"
              type="button"
              disabled={saveBusy}
              onclick={() => void persistSource('', '')}
            >确认清空</button>
            <button
              class="btn btn-secondary btn-small"
              type="button"
              disabled={saveBusy}
              onclick={() => (confirmClear = false)}
            >取消</button>
          </div>
        </div>
      {/if}

      {#if browseOpen}
        <div class="import-browser" aria-label="选择源音频文件">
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
              placeholder="输入目录或音频路径后回车"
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
            <button
              class="btn btn-quiet btn-small"
              type="button"
              disabled={browseBusy}
              onclick={() => (browseOpen = false)}
            >收起</button>
          </div>
          {#if browseError}
            <div class="import-browse-error">{browseError}</div>
          {:else if browseData}
            <div class="import-browse-list audio-source-browse-list">
              {#each browseData.dirs ?? [] as dir}
                <button class="import-entry" type="button" disabled={browseBusy} onclick={() => enterDir(dir)}>
                  📁 {dir}
                </button>
              {/each}
              {#each browseData.files ?? [] as file}
                <div class="audio-browse-row">
                  <button
                    class="import-entry is-file audio-browse-pick"
                    type="button"
                    disabled={browseBusy}
                    onclick={() => pickFile(file)}
                  >
                    🎵 {file}
                  </button>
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

      <div class="transcribe-label audio-source-search-label">搜索（留空按记录的文件名找）</div>
      <div class="import-row">
        <input
          class="import-input"
          type="text"
          spellcheck="false"
          placeholder="歌名或文件名关键词（如 ひかり）"
          aria-label="搜索原曲关键词"
          bind:this={queryField}
          bind:value={query}
          disabled={searching}
          onkeydown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void runSearch(query.trim());
            }
          }}
        />
        <button
          class="btn btn-secondary"
          type="button"
          disabled={searching}
          onclick={() => void runSearch(query.trim())}
        >{searching ? '搜索中…' : '🔎 搜索'}</button>
      </div>

      {#if searching}
        <div class="audio-source-searching" role="status">⏳ 正在搜索音频…</div>
      {/if}
      {#if searchError}
        <div class="import-status is-error" role="alert">{searchError}</div>
      {/if}

      {#if candidates.length > 0}
        <div class="audio-source-results" aria-label="原曲候选">
          {#each candidates as c, i (c.path)}
            <div class="audio-hit" class:sel={i === selectedIndex}>
              <button
                class="audio-hit-main"
                type="button"
                title={c.path}
                onclick={() => selectCandidate(i)}
              >
                <div class="audio-hit-top">
                  <span class="audio-hit-name">🎵 {c.name}</span>
                  <span class="audio-hit-tags">
                    {#if c.recorded}
                      <span class="audio-hit-tag">记录路径</span>
                    {:else if c.exact}
                      <span class="audio-hit-tag">同名</span>
                    {:else}
                      <span class="audio-hit-tag warn">按歌名</span>
                    {/if}
                    {#if c.copy}
                      <span class="audio-hit-tag">副本</span>
                    {/if}
                  </span>
                </div>
                <div class="audio-hit-meta">{formatBytes(c.size)} · {formatDate(c.mtime)} · {basename(c.dir)}</div>
                <div class="audio-hit-dir">{c.dir}</div>
              </button>
              <button
                class="audio-hit-play"
                type="button"
                title={`试听 ${c.name}`}
                aria-label={`试听 ${c.name}`}
                onclick={() => showPreview(c.path, c.name)}
              >▶</button>
            </div>
          {/each}
        </div>
      {/if}

      {#if message}
        <div class="transcribe-hint" role="status" aria-live="polite">{message}</div>
      {/if}
      {#if error}
        <div class="transcribe-hint is-error" role="alert">{error}</div>
      {/if}
    </div>
  </div>
{/if}
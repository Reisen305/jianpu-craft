<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import {
    browseFiles,
    importJpPath,
    importJpText,
    type BrowseResponse,
    type ImportBody,
    type ImportConflictMode,
    type ImportRow,
  } from './api';
  import { errorMessage } from './format';

  let {
    open = false,
    onClose,
    onImported,
  }: {
    open?: boolean;
    onClose: () => void;
    onImported?: () => void | Promise<void>;
  } = $props();

  type Mode = 'path' | 'text';
  type PendingRequest = { kind: Mode; body: ImportBody };

  let mode = $state<Mode>('path');
  let pathInput = $state('');
  let force = $state(false);
  let textInput = $state('');
  let textName = $state('');
  let busy = $state(false);
  let message = $state('');
  let error = $state('');
  let conflictNames = $state<string[]>([]);
  let pendingRequest = $state<PendingRequest | null>(null);
  let browseOpen = $state(false);
  let browseBusy = $state(false);
  let browseData = $state<BrowseResponse | null>(null);
  let browseError = $state('');
  let pathField: HTMLInputElement | undefined = $state();
  let textField: HTMLTextAreaElement | undefined = $state();
  let wasOpen = false;
  let destroyed = false;

  function close(): void {
    if (busy) return;
    conflictNames = [];
    pendingRequest = null;
    browseOpen = false;
    onClose();
  }

  function switchMode(next: Mode): void {
    if (busy || mode === next) return;
    mode = next;
    conflictNames = [];
    pendingRequest = null;
    message = '';
    error = '';
    browseOpen = false;
  }

  function clearResult(): void {
    message = '';
    error = '';
  }

  function joinPath(base: string, name: string): string {
    if (!base) return name;
    return `${base.replace(/[\\/]+$/, '')}/${name}`;
  }

  async function loadBrowse(target: string): Promise<void> {
    browseOpen = true;
    browseBusy = true;
    browseError = '';
    try {
      const data = await browseFiles(target, 'jp,jpfun');
      if (destroyed) return;
      if (data.error) {
        browseData = null;
        browseError = data.error;
        return;
      }
      browseData = data;
      if (data.file) pathInput = data.file;
      else if (data.path && !data.raw) pathInput = data.path;
    } finally {
      if (!destroyed) browseBusy = false;
    }
  }

  function openBrowse(): void {
    void loadBrowse(pathInput.trim());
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
    pathInput = joinPath(browseData.path || '', name);
    browseOpen = false;
    browseError = '';
  }

  function buildBody(kind: Mode, onConflict?: ImportConflictMode): ImportBody {
    if (kind === 'text') {
      return {
        text: textInput,
        name: textName.trim(),
        force,
        ...(onConflict ? { onConflict } : {}),
      };
    }
    return {
      path: pathInput.trim(),
      force,
      ...(onConflict ? { onConflict } : {}),
    };
  }

  function summarizeRows(rows: ImportRow[]): { text: string; hasError: boolean } {
    const done = rows.filter((row) => row && row.ok && !row.skipped && !row.dryRun);
    const skipped = rows.filter((row) => row && row.skipped);
    const bad = rows.filter((row) => row && row.ok === false);
    const bits: string[] = [];
    if (done.length) {
      bits.push(
        `导入 ${done.length} 首：` +
          done
            .map(
              (row) =>
                `${row.song || '未命名'}（${row.pages ?? 0} 页）` +
                (row.renamedFrom ? `〔原名「${row.renamedFrom}」已有，另存〕` : ''),
            )
            .join('、'),
      );
    }
    if (skipped.length) {
      bits.push(`跳过 ${skipped.length} 首：` + skipped.map((row) => row.song || '未命名').join('、'));
    }
    if (bad.length) {
      bits.push(
        `失败 ${bad.length} 首：` +
          bad.map((row) => `${row.song || ''} ${row.error || ''}`.trim()).join('；'),
      );
    }
    const hasError = bad.length > 0;
    const text = bits.join('；');
    return { text, hasError };
  }

  async function requestImport(request: PendingRequest): Promise<void> {
    if (busy) return;
    busy = true;
    conflictNames = [];
    pendingRequest = null;
    browseOpen = false;
    clearResult();
    message =
      request.kind === 'path'
        ? '导入中…（每首约 1～2 秒）'
        : '正在导入粘贴的脚本…';
    try {
      let rows: ImportRow[];
      let topError = '';
      if (request.kind === 'path') {
        const res = await importJpPath(request.body);
        topError = res.error || '';
        rows = Array.isArray(res.results) ? res.results : [];
      } else {
        const res = await importJpText(request.body);
        topError = res.error || '';
        rows = [res];
      }
      if (destroyed) return;
      if (rows.length === 0) {
        message = '';
        error = topError || '没有可导入的脚本';
        return;
      }
      const conflicts = rows.filter((row) => row && row.conflict);
      if (conflicts.length > 0) {
        message = '';
        conflictNames = conflicts.map((row) => row.song || '未命名');
        pendingRequest = {
          kind: request.kind,
          body: { ...request.body, force: Boolean(request.body.force) },
        };
        return;
      }
      const { text, hasError } = summarizeRows(rows);
      const imported = rows.filter((row) => row && row.ok && !row.skipped && !row.dryRun).length;
      if (topError && !text) {
        error = topError;
        return;
      }
      if (hasError) {
        message = '';
        error = `${text}${topError ? `；${topError}` : ''}`;
      } else {
        message = `${imported ? '✓ ' : ''}${text}${topError ? `；${topError}` : ''}`;
      }
      if (imported > 0) {
        if (request.kind === 'text') {
          textInput = '';
          textName = '';
        }
        await onImported?.();
      }
    } catch (e) {
      if (destroyed) return;
      message = '';
      error = errorMessage(e);
    } finally {
      if (!destroyed) busy = false;
    }
  }

  async function submitPath(): Promise<void> {
    const path = pathInput.trim();
    if (!path) {
      message = '';
      error = '先填脚本 / 目录路径，或点「浏览」';
      pathField?.focus();
      return;
    }
    try {
      localStorage.setItem('jpLastPath', path);
    } catch {
      // 本地存储不可用不影响导入
    }
    await requestImport({ kind: 'path', body: buildBody('path') });
  }

  async function submitText(): Promise<void> {
    if (!textInput.trim()) {
      message = '';
      error = '先把脚本粘进文本框';
      textField?.focus();
      return;
    }
    await requestImport({ kind: 'text', body: buildBody('text') });
  }

  async function resolveConflict(choice: ImportConflictMode): Promise<void> {
    if (busy) return;
    const request = pendingRequest;
    if (!request) return;
    if (choice === 'skip') {
      message = `已跳过 ${conflictNames.length} 首同名歌曲`;
      error = '';
      conflictNames = [];
      pendingRequest = null;
      return;
    }
    const body: ImportBody = {
      ...request.body,
      onConflict: choice,
      force: choice === 'overwrite' ? true : Boolean(request.body.force),
    };
    await requestImport({ kind: request.kind, body });
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (!open) return;
    if (event.key === 'Escape' && !busy) {
      event.preventDefault();
      close();
    }
  }

  onMount(() => {
    window.addEventListener('keydown', handleKeydown, true);
  });

  onDestroy(() => {
    destroyed = true;
    window.removeEventListener('keydown', handleKeydown, true);
  });

  $effect(() => {
    const isOpen = open;
    if (isOpen && !wasOpen) {
      untrack(() => {
        mode = 'path';
        message = '';
        error = '';
        conflictNames = [];
        pendingRequest = null;
        browseOpen = false;
        browseBusy = false;
        browseData = null;
        browseError = '';
        try {
          pathInput = localStorage.getItem('jpLastPath') || '';
        } catch {
          pathInput = '';
        }
      });
      void tick().then(() => pathField?.focus());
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
    <div class="import-dialog" role="dialog" aria-modal="true" aria-labelledby="import-jp-title">
      <div class="import-head">
        <div>
          <div class="import-title" id="import-jp-title">📄 导入简谱</div>
          <div class="import-sub">把 .jp / .jpfun 整理成曲库里的歌，并排好谱面</div>
        </div>
        <button
          class="btn btn-quiet btn-small"
          type="button"
          aria-label="关闭导入简谱"
          disabled={busy}
          onclick={close}
        >✕</button>
      </div>

      <div class="import-tabs" role="tablist" aria-label="导入方式">
        <button
          class="import-tab"
          class:active={mode === 'path'}
          type="button"
          role="tab"
          aria-selected={mode === 'path'}
          disabled={busy}
          onclick={() => switchMode('path')}
        >文件 / 目录路径</button>
        <button
          class="import-tab"
          class:active={mode === 'text'}
          type="button"
          role="tab"
          aria-selected={mode === 'text'}
          disabled={busy}
          onclick={() => switchMode('text')}
        >粘贴脚本文本</button>
      </div>

      {#if mode === 'path'}
        <p class="import-desc">
          选 .jp / .jpfun 文件或目录（可选产物根外路径），导入后整理进曲库并排好谱。
        </p>
        <div class="import-row">
          <input
            class="import-input"
            type="text"
            spellcheck="false"
            placeholder="例如 D:\music\song.jp 或目录路径"
            aria-label="脚本或目录路径"
            bind:this={pathField}
            bind:value={pathInput}
            disabled={busy}
            oninput={clearResult}
            onkeydown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void submitPath();
              }
            }}
          />
          <button class="btn btn-secondary" type="button" disabled={busy || browseBusy} onclick={openBrowse}>
            {browseBusy ? '读取中…' : '浏览'}
          </button>
        </div>

        {#if browseOpen}
          <div class="import-browser" aria-label="选择脚本或目录">
            <div class="import-browse-head">
              <button
                class="btn btn-quiet btn-small"
                type="button"
                disabled={browseBusy || browseData?.parent == null}
                onclick={goUp}
              >↑ 上一级</button>
              <span class="import-browse-path" title={browseData?.path || ''}>{browseData?.path || '选择目录'}</span>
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
              <div class="import-browse-list">
                {#each browseData.dirs ?? [] as dir}
                  <button
                    class="import-entry"
                    type="button"
                    disabled={browseBusy}
                    onclick={() => enterDir(dir)}
                  >📁 {dir}</button>
                {/each}
                {#each browseData.files ?? [] as file}
                  <button
                    class="import-entry is-file"
                    type="button"
                    disabled={browseBusy}
                    onclick={() => pickFile(file)}
                  >📄 {file}</button>
                {/each}
                {#if (browseData.dirs ?? []).length === 0 && (browseData.files ?? []).length === 0}
                  <div class="import-browse-empty">这个目录里没有 .jp / .jpfun 脚本</div>
                {/if}
              </div>
            {:else if browseBusy}
              <div class="import-browse-empty">正在读取目录…</div>
            {/if}
          </div>
        {/if}

        <label class="import-check">
          <input type="checkbox" bind:checked={force} disabled={busy} />
          覆盖已有「固定调简谱」（旧 score.jp 先备份）
        </label>
        <div class="import-actions">
          <button
            class="btn btn-primary"
            type="button"
            disabled={busy || !pathInput.trim()}
            onclick={() => void submitPath()}
          >
            {busy ? '导入中…' : '导入并排谱'}
          </button>
        </div>
        <p class="import-note">不改原文件；已有 result.json 的歌不覆盖。</p>
      {:else}
        <p class="import-desc">
          直接粘贴 .jp / .jpfun 全文，不用先存成文件；歌名留空时取脚本头 H.title，再没有就按时间命名。
        </p>
        <input
          class="import-input import-name"
          type="text"
          maxlength="80"
          placeholder="歌名（留空取脚本头 H.title）"
          aria-label="导入后的歌名"
          bind:value={textName}
          disabled={busy}
          oninput={clearResult}
        />
        <textarea
          class="import-text"
          spellcheck="false"
          wrap="off"
          placeholder={'H.title: 歌名\nH.author: 作者\nH.signature: 1=C5 4/4\n…（整份脚本粘进来，Ctrl+Enter 直接导入）'}
          aria-label="粘贴的简谱脚本全文"
          bind:this={textField}
          bind:value={textInput}
          disabled={busy}
          oninput={clearResult}
          onkeydown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              void submitText();
            }
          }}
        ></textarea>
        <label class="import-check">
          <input type="checkbox" bind:checked={force} disabled={busy} />
          覆盖已有「固定调简谱」（旧 score.jp 先备份）
        </label>
        <div class="import-actions">
          <button
            class="btn btn-primary"
            type="button"
            disabled={busy || !textInput.trim()}
            onclick={() => void submitText()}
          >
            {busy ? '导入中…' : '从文本导入'}
          </button>
        </div>
      {/if}

      {#if conflictNames.length > 0}
        <div class="import-conflict" role="alertdialog" aria-label="确认同名谱组如何处理">
          <div class="import-conflict-title">
            {conflictNames.length === 1
              ? `「${conflictNames[0]}」里已经有 固定调简谱/score.jp`
              : `这 ${conflictNames.length} 首已有同名谱组：${conflictNames.join('、')}`}
          </div>
          <div class="import-conflict-note">
            覆盖会把旧 score.jp 先备份成 score.jp.bak-时间戳；另存会使用「歌名 (2)」，不动原来那份。
          </div>
          <div class="import-conflict-actions">
            <button
              class="btn btn-primary"
              type="button"
              disabled={busy}
              onclick={() => void resolveConflict('overwrite')}
            >覆盖（留备份）</button>
            <button
              class="btn btn-secondary"
              type="button"
              disabled={busy}
              onclick={() => void resolveConflict('rename')}
            >另存一份</button>
            <button
              class="btn btn-quiet"
              type="button"
              disabled={busy}
              onclick={() => void resolveConflict('skip')}
            >跳过</button>
          </div>
        </div>
      {/if}

      {#if message || error}
        <div class="import-status" class:is-error={Boolean(error)} role="status" aria-live="polite">
          {error || message}
        </div>
      {/if}
    </div>
  </div>
{/if}
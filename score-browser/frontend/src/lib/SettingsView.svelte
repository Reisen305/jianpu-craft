<script lang="ts">
  import { onMount } from 'svelte';
  import {
    fetchPickedRoots,
    fetchSettings,
    pickNative,
    ping,
    requestSettings,
    restartServer,
    type PickedRootsResponse,
    type SettingsState,
  } from './api';
  import { errorMessage } from './format';

  let { features = [] }: { features?: string[] } = $props();

  let loading = $state(true);
  let loadError = $state('');
  let data = $state<SettingsState | null>(null);
  let tifaRocm = $state(false);
  let rocmSite = $state('');
  let transcribeGpu = $state(false);
  let pianoPy = $state('');
  let pianoPm2sRepo = $state('');
  let saving = $state(false);
  let probing = $state(false);
  let probingTr = $state(false);
  let probingPiano = $state(false);
  let message = $state('');
  let messageKind = $state<'' | 'ok' | 'err'>('');
  let resetConfirm = $state(false);
  let restartConfirm = $state(false);
  let restarting = $state(false);
  let probeRocm = $state<SettingsState | null>(null);
  let probeTr = $state<SettingsState | null>(null);
  let probePiano = $state<SettingsState | null>(null);
  let picked = $state<PickedRootsResponse | null>(null);
  let pickedLoading = $state(false);
  let pickedError = $state('');
  let grantBusy = $state(false);
  let grantMsg = $state('');
  let grantKind = $state<'' | 'ok' | 'err'>('');
  let rootBusy = $state('');

  const env = $derived((data?.env ?? {}) as Record<string, unknown>);
  const effective = $derived((data?.effective ?? {}) as Record<string, unknown>);
  const canRestart = $derived(features.includes('restart'));
  const grantedRows = $derived(picked?.granted ?? []);
  const fixedOnlyRows = $derived.by(() => {
    const grantedKeys = new Set(grantedRows.map((g) => normPath(g.path)));
    return (picked?.fixed ?? []).filter((f) => !grantedKeys.has(normPath(f.path)));
  });
  const fixedState = $derived(picked?.fixedState ?? {});

  function textOf(value: unknown): string {
    if (value == null || value === '') return '—';
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return JSON.stringify(value);
  }

  function sourceLabel(value: unknown): string {
    if (value === 'settings') return '设置文件';
    if (value === 'env') return '环境变量';
    if (value === 'auto') return '自动探测';
    if (value === 'unset') return '未配置';
    return textOf(value);
  }

  function normPath(value: unknown): string {
    return String(value ?? '')
      .replace(/\\/g, '/')
      .toLowerCase();
  }

  function formatLeft(seconds: number): string {
    const total = Math.max(0, Math.floor(seconds || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    return h > 0 ? `${h} 小时 ${m} 分` : `${m} 分`;
  }

  function applyView(view: SettingsState): void {
    data = view;
    const saved = (view.settings ?? {}) as Record<string, unknown>;
    const eff = (view.effective ?? {}) as Record<string, unknown>;
    tifaRocm = 'tifa_rocm' in saved ? Boolean(saved.tifa_rocm) : Boolean(eff.tifa_rocm);
    rocmSite =
      typeof saved.tifa_rocm_site === 'string'
        ? saved.tifa_rocm_site
        : typeof eff.tifa_rocm_site === 'string'
          ? eff.tifa_rocm_site
          : '';
    transcribeGpu =
      'transcribe_gpu' in saved ? Boolean(saved.transcribe_gpu) : Boolean(eff.transcribe_gpu);
    // 只回填设置文件里显式保存的值；环境变量 / 自动探测只作为「当前生效」提示，
    // 避免保存其它设置项时把临时探测到的路径误写进设置文件。
    pianoPy = typeof saved.piano2jp_py === 'string' ? saved.piano2jp_py : '';
    pianoPm2sRepo =
      typeof saved.piano2jp_pm2s_repo === 'string' ? saved.piano2jp_pm2s_repo : '';
  }

  function setMessage(text: string, kind: '' | 'ok' | 'err' = ''): void {
    message = text;
    messageKind = kind;
  }

  async function load(): Promise<void> {
    loading = true;
    loadError = '';
    try {
      const view = await fetchSettings();
      applyView(view);
    } catch (e) {
      loadError = errorMessage(e);
    } finally {
      loading = false;
    }
  }

  async function loadPicked(): Promise<void> {
    pickedLoading = true;
    pickedError = '';
    try {
      picked = await fetchPickedRoots();
    } catch (e) {
      pickedError = errorMessage(e);
    } finally {
      pickedLoading = false;
    }
  }

  async function grantRoot(): Promise<void> {
    if (grantBusy) return;
    grantBusy = true;
    grantMsg = '等系统对话框里选目录…';
    grantKind = '';
    try {
      const res = await pickNative({ op: 'grant_root' });
      if (res.cancelled) {
        grantMsg = '已取消';
        return;
      }
      if (res.ok === false || res.error) {
        grantMsg = `✕ ${res.error || '授权失败'}`;
        grantKind = 'err';
        return;
      }
      grantMsg = `✓ 已授权（4 小时）：${res.path || ''}`;
      grantKind = 'ok';
      await loadPicked();
    } catch (e) {
      grantMsg = `✕ ${errorMessage(e)}`;
      grantKind = 'err';
    } finally {
      grantBusy = false;
    }
  }

  async function rootAction(op: 'pin_root' | 'unpin_root' | 'revoke_root', path: string): Promise<void> {
    if (rootBusy) return;
    rootBusy = `${op}:${path}`;
    grantMsg = '';
    grantKind = '';
    try {
      const res = await pickNative({ op, path });
      if (res.ok === false || res.error) {
        grantMsg = `✕ ${res.error || '操作失败'}`;
        grantKind = 'err';
        return;
      }
      if (op === 'pin_root') {
        grantMsg = `✓ 已固定为长期授权：${res.path || path}`;
      } else if (op === 'unpin_root') {
        grantMsg = res.unpinned === false ? '这条目录本来就没有固定' : `已取消固定：${path}`;
      } else {
        grantMsg = res.revoked === false ? '这条授权已不存在或已失效' : `已撤销本机授权：${path}`;
      }
      grantKind = 'ok';
      await loadPicked();
    } catch (e) {
      grantMsg = `✕ ${errorMessage(e)}`;
      grantKind = 'err';
    } finally {
      rootBusy = '';
    }
  }

  async function saveSettings(okText: string): Promise<boolean> {
    if (saving) return false;
    saving = true;
    setMessage('');
    try {
      const view = await requestSettings({
        op: 'save',
        tifa_rocm: tifaRocm,
        tifa_rocm_site: rocmSite.trim(),
        transcribe_gpu: transcribeGpu,
        piano2jp_py: pianoPy.trim(),
        piano2jp_pm2s_repo: pianoPm2sRepo.trim(),
      });
      if (view.ok === false || view.error) {
        setMessage(view.error || '保存失败', 'err');
        return false;
      }
      applyView(view);
      if (okText) setMessage(okText, 'ok');
      return true;
    } catch (e) {
      setMessage(errorMessage(e), 'err');
      return false;
    } finally {
      saving = false;
    }
  }

  async function resetSettings(): Promise<void> {
    if (saving) return;
    saving = true;
    setMessage('');
    try {
      const view = await requestSettings({ op: 'reset' });
      if (view.ok === false || view.error) {
        setMessage(view.error || '恢复默认失败', 'err');
        return;
      }
      applyView(view);
      resetConfirm = false;
      probeRocm = null;
      probeTr = null;
      probePiano = null;
      setMessage('已清掉设置文件里的值，回到环境变量默认', 'ok');
    } catch (e) {
      setMessage(errorMessage(e), 'err');
    } finally {
      saving = false;
    }
  }

  async function probeTifa(): Promise<void> {
    if (probing || probingTr) return;
    probing = true;
    setMessage('');
    probeRocm = null;
    try {
      const saved = await saveSettings('');
      if (!saved) return;
      setMessage('检测中…（要导入一次 ROCm torch，首次约 2 分钟）');
      const res = await requestSettings({ op: 'probe' });
      probeRocm = res;
      if (res.ok === false || res.error) {
        setMessage(res.error || '检测失败', 'err');
      } else {
        const p = res.probe ?? {};
        setMessage(Boolean(p.cuda) ? '检测通过：音频裁判会走这张卡' : '检测完成，但 CUDA 不可用', Boolean(p.cuda) ? 'ok' : 'err');
      }
    } catch (e) {
      setMessage(errorMessage(e), 'err');
    } finally {
      probing = false;
    }
  }

  async function probeTranscribeGpu(): Promise<void> {
    if (probingTr || probing) return;
    probingTr = true;
    setMessage('');
    probeTr = null;
    try {
      setMessage('检测转写 GPU 中…（要导入一次 torch，约 10–60 秒）');
      const res = await requestSettings({ op: 'probe-refined' });
      probeTr = res;
      if (res.ok === false || res.error) {
        setMessage(res.error || '检测失败', 'err');
      } else {
        const p = res.probe ?? {};
        setMessage(Boolean(p.cuda) ? '可用：下一次转写会走这张卡' : '解释器在，但认不到卡', Boolean(p.cuda) ? 'ok' : 'err');
      }
    } catch (e) {
      setMessage(errorMessage(e), 'err');
    } finally {
      probingTr = false;
    }
  }

  async function probePiano2jp(): Promise<void> {
    if (probingPiano || probing || probingTr) return;
    probingPiano = true;
    setMessage('');
    probePiano = null;
    try {
      const saved = await saveSettings('');
      if (!saved) return;
      setMessage('检测纯钢琴环境中…（只检查解释器和模块，约几秒）');
      const res = await requestSettings({ op: 'probe-piano2jp' });
      probePiano = res;
      if (res.ok === false || res.error) {
        setMessage(res.error || '检测失败', 'err');
      } else {
        setMessage('检测通过：纯钢琴双手谱环境可用', 'ok');
      }
    } catch (e) {
      setMessage(errorMessage(e), 'err');
    } finally {
      probingPiano = false;
    }
  }

  async function confirmRestart(): Promise<void> {
    if (restarting || !canRestart) return;
    restarting = true;
    setMessage('正在重启后端，等待服务恢复…');
    try {
      await restartServer();
      restartConfirm = false;
      for (let i = 0; i < 30; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        try {
          const info = await ping();
          if (info.app === 'jianpu-craft') {
            setMessage('后端已重启，正在重新读取设置…', 'ok');
            await load();
            await loadPicked();
            return;
          }
        } catch {
          // 重启期间短暂断连，继续轮询
        }
      }
      setMessage('重启后 30 秒内没有等到服务恢复；请稍后手动刷新页面', 'err');
    } catch (e) {
      restartConfirm = false;
      setMessage(errorMessage(e), 'err');
    } finally {
      restarting = false;
    }
  }

  onMount(() => {
    void load();
    void loadPicked();
  });
</script>

<section class="settings-view" aria-label="设置">
  <header class="settings-head">
    <div>
      <h1>设置</h1>
      <p>只保存网页里改过的值；没写的项继续用环境变量默认。当前页包含后端设置、本机目录授权、运行环境与进程重启。</p>
    </div>
  </header>

  {#if message}
    <div class="settings-msg" class:is-error={messageKind === 'err'} class:is-ok={messageKind === 'ok'} role="status" aria-live="polite">
      {message}
    </div>
  {/if}

  {#if loading}
    <div class="panel-state">
      <div class="state-box">
        <div class="spinner" aria-hidden="true"></div>
        <p>正在读取设置…</p>
      </div>
    </div>
  {:else if loadError}
    <div class="panel-state">
      <div class="state-box error">
        <p>设置读取失败</p>
        <span class="state-detail">{loadError}</span>
        <button class="btn btn-secondary" type="button" onclick={() => void load()}>重试</button>
      </div>
    </div>
  {:else if data}
    <div class="settings-card">
      <h2>界面</h2>
      <p class="settings-desc">新版工作台现在是默认界面，根路径会自动进入新版；旧界面仍保留在独立入口，原有功能可以继续使用。</p>
      <div class="settings-actions">
        <a class="btn btn-primary" href="/next/">打开新版界面</a>
        <a class="btn btn-secondary" href="/legacy/">打开旧版界面</a>
      </div>
    </div>

    <div class="settings-card">
      <h2>音频裁判 GPU（TIFA ROCm）</h2>
      <p class="settings-desc">把 TIFA 的 CPU 轮子接到本机 ROCm torch 上，Linux + AMD 显卡用；Windows 或 NVIDIA 卡保持关闭。改完对下一次音频裁判生效。</p>
      <label class="settings-check">
        <input type="checkbox" bind:checked={tifaRocm} disabled={saving || probing} />
        <span>启用 ROCm 叠加层</span>
        <span class="settings-source">当前生效：{effective.tifa_rocm ? '开' : '关'} · 来源：{sourceLabel(effective.tifa_rocm_source)}</span>
      </label>
      <label class="settings-field">
        <span>ROCm site-packages 路径（留空自动探测）</span>
        <input
          type="text"
          spellcheck="false"
          placeholder="例如 ~/.cache/xq-audit/tifa-rocm-overlay"
          bind:value={rocmSite}
          disabled={saving || probing}
        />
        <span class="settings-source">当前生效：{textOf(effective.tifa_rocm_site)} · 来源：{sourceLabel(effective.tifa_rocm_site_source)}</span>
      </label>
      <div class="settings-actions">
        <button class="btn btn-primary" type="button" disabled={saving || probing} onclick={() => void saveSettings('改动已保存，对下一次「音频裁判」生效')}>
          {saving ? '保存中…' : '保存音频裁判设置'}
        </button>
        <button class="btn btn-secondary" type="button" disabled={saving || probing || probingTr} onclick={() => void probeTifa()}>
          {probing ? '检测中…' : '检测 GPU'}
        </button>
      </div>
      {#if probeRocm}
        {#if probeRocm.ok === false && probeRocm.error}
          <div class="settings-probe is-error">{probeRocm.error}</div>
        {:else if probeRocm.probe}
          <div class="settings-probe">
            <span>torch {textOf(probeRocm.probe.torch)}</span>
            <span class:probe-bad={!probeRocm.probe.cuda}>CUDA {probeRocm.probe.cuda ? '可用' : '不可用'}</span>
            {#if probeRocm.probe.device}<span>{textOf(probeRocm.probe.device)}</span>{/if}
            {#if probeRocm.probe.hip}<span>HIP {textOf(probeRocm.probe.hip)}</span>{/if}
          </div>
        {/if}
      {/if}
    </div>

    <div class="settings-card">
      <h2>转写用 GPU</h2>
      <p class="settings-desc">只影响之后入队的转写；已在跑的任务不变。GPU 那趟用不上或失败，会按启动器原逻辑退回 CPU。</p>
      <label class="settings-check">
        <input type="checkbox" bind:checked={transcribeGpu} disabled={saving || probingTr} />
        <span>转写使用 GPU</span>
        <span class="settings-source">当前生效：{effective.transcribe_gpu ? '开' : '关'} · 来源：{sourceLabel(effective.transcribe_gpu_source)}</span>
      </label>
      <div class="settings-kv">
        <span>GPU 解释器</span>
        <code>{textOf(env.transcribeGpuPy)}</code>
      </div>
      <div class="settings-actions">
        <button class="btn btn-primary" type="button" disabled={saving || probingTr} onclick={() => void saveSettings('转写 GPU 设置已保存，对下一次入队的任务生效')}>
          {saving ? '保存中…' : '保存转写设置'}
        </button>
        <button class="btn btn-secondary" type="button" disabled={saving || probing || probingTr} onclick={() => void probeTranscribeGpu()}>
          {probingTr ? '检测中…' : '检测转写 GPU'}
        </button>
      </div>
      {#if probeTr}
        {#if probeTr.ok === false && probeTr.error}
          <div class="settings-probe is-error">
            <span>{probeTr.error}</span>
            {#if probeTr.py}<code>{probeTr.py}</code>{/if}
          </div>
        {:else if probeTr.probe}
          <div class="settings-probe">
            <span>torch {textOf(probeTr.probe.torch)}</span>
            <span class:probe-bad={!probeTr.probe.cuda}>CUDA {probeTr.probe.cuda ? '可用' : '不可用'}</span>
            {#if probeTr.probe.device}<span>{textOf(probeTr.probe.device)}</span>{/if}
            {#if probeTr.probe.hip}<span>HIP {textOf(probeTr.probe.hip)}</span>{/if}
            {#if probeTr.probe.py}<code>{textOf(probeTr.probe.py)}</code>{/if}
          </div>
        {/if}
      {/if}
    </div>

    <div class="settings-card">
      <h2>纯钢琴双手谱环境（可选）</h2>
      <p class="settings-desc">用于网页转写弹窗里的「纯钢琴双手谱」。填写已安装 Transkun V2 的 Python 解释器和包含 <code>pm2s/</code> 的 PM2S 仓库；留空则按环境变量 <code>PIANO2JP_PY</code> / <code>PIANO2JP_PM2S_REPO</code> 或自动探测。改完对下一次转写生效。</p>
      <label class="settings-field">
        <span>Python 解释器（PIANO2JP_PY）</span>
        <input
          type="text"
          spellcheck="false"
          placeholder="例如 /path/to/piano-transkun-pm2s/.venv/bin/python；留空自动探测"
          bind:value={pianoPy}
          disabled={saving || probingPiano}
        />
        <span class="settings-source">当前生效：{textOf(effective.piano2jp_py)} · 来源：{sourceLabel(effective.piano2jp_py_source)}</span>
        {#if effective.piano2jp_py_error}<span class="settings-source probe-bad">{textOf(effective.piano2jp_py_error)}</span>{/if}
      </label>
      <label class="settings-field">
        <span>PM2S 仓库（PIANO2JP_PM2S_REPO）</span>
        <input
          type="text"
          spellcheck="false"
          placeholder="包含 pm2s/ 的目录；留空自动在解释器旁查找"
          bind:value={pianoPm2sRepo}
          disabled={saving || probingPiano}
        />
        <span class="settings-source">当前生效：{textOf(effective.piano2jp_pm2s_repo)} · 来源：{sourceLabel(effective.piano2jp_pm2s_repo_source)}</span>
        {#if effective.piano2jp_pm2s_repo_error}<span class="settings-source probe-bad">{textOf(effective.piano2jp_pm2s_repo_error)}</span>{/if}
      </label>
      <div class="settings-kv">
        <span>转写设备</span>
        <code>{textOf(env.envPiano2jpDevice)}</code>
      </div>
      <div class="settings-actions">
        <button class="btn btn-primary" type="button" disabled={saving || probingPiano} onclick={() => void saveSettings('纯钢琴双手谱环境已保存，对下一次转写生效')}>
          {saving ? '保存中…' : '保存纯钢琴环境'}
        </button>
        <button class="btn btn-secondary" type="button" disabled={saving || probing || probingTr || probingPiano} onclick={() => void probePiano2jp()}>
          {probingPiano ? '检测中…' : '检测纯钢琴环境'}
        </button>
      </div>
      {#if probePiano}
        {#if probePiano.ok === false && probePiano.error}
          <div class="settings-probe is-error">
            <span>{probePiano.error}</span>
            {#if probePiano.py}<code>{probePiano.py}</code>{/if}
          </div>
        {:else if probePiano.probe}
          <div class="settings-probe">
            <span>环境可用 · 设备 {textOf(probePiano.probe.device)}</span>
            {#if probePiano.probe.modules}
              <span>transkun {probePiano.probe.modules.transkun ? '可用' : '缺失'}</span>
            {/if}
            <code>{textOf(probePiano.probe.py)}</code>
            <code>{textOf(probePiano.probe.pm2sRepo)}</code>
          </div>
        {/if}
      {/if}
    </div>

    <div class="settings-card">
      <h2>恢复默认</h2>
      <p class="settings-desc">清掉设置页写进 <code>.settings.json</code> 的值，回到环境变量 / 自动探测的默认结果；不会改环境变量。</p>
      {#if resetConfirm}
        <div class="settings-confirm" role="alertdialog" aria-label="确认恢复默认设置">
          <span>确定清掉设置页里改过的值？</span>
          <div class="settings-actions">
            <button class="btn btn-primary danger-primary" type="button" disabled={saving} onclick={() => void resetSettings()}>
              确认恢复默认
            </button>
            <button class="btn btn-secondary" type="button" disabled={saving} onclick={() => (resetConfirm = false)}>取消</button>
          </div>
        </div>
      {:else}
        <button class="btn btn-secondary" type="button" disabled={saving} onclick={() => (resetConfirm = true)}>
          恢复环境变量默认…
        </button>
      {/if}
    </div>

    <div class="settings-card">
      <h2>文件访问范围</h2>
      <p class="settings-desc">
        音频和简谱脚本的浏览、试听、导入及在文件管理器中打开，仅限以下授权目录。<b>固定目录</b>来自服务端配置 / 环境变量，长期有效；<b>本机授权</b>通过系统目录选择器添加，默认有效 4 小时，可固定为长期授权，也可随时撤销。授权后在「导入简谱」里可以直接浏览和导入该目录。
      </p>
      <div class="settings-kv">
        <span>固定目录（配置）</span>
        <div class="settings-roots">
          {#if Array.isArray(env.allowedRoots) && env.allowedRoots.length > 0}
            {#each env.allowedRoots as root}
              <code>{textOf(root)}</code>
            {/each}
          {:else}
            <span class="settings-source">（无）</span>
          {/if}
        </div>
      </div>
      {#if env.allowedRootsEnv}
        <div class="settings-kv"><span>环境变量</span><code>{textOf(env.allowedRootsEnv)}</code></div>
      {/if}
      {#if env.allowedRootsFile}
        <div class="settings-kv"><span>固定授权文件</span><code>{textOf(env.allowedRootsFile)}</code></div>
      {/if}

      <div class="settings-subhead">本机授权</div>
      <div class="settings-actions">
        <button
          class="btn btn-secondary"
          type="button"
          disabled={grantBusy || picked?.available === false}
          title={picked?.available === false
            ? '当前没有交互桌面或缺少选择后端：只能先用环境变量 JP_ALLOWED_ROOTS'
            : '弹出系统目录选择器；选中的目录只读授权 4 小时'}
          onclick={() => void grantRoot()}
        >
          {grantBusy ? '等待系统选择…' : '📂 选择目录并授权…（4 小时）'}
        </button>
        <button class="btn btn-secondary" type="button" disabled={pickedLoading} onclick={() => void loadPicked()}>
          {pickedLoading ? '刷新中…' : '刷新授权列表'}
        </button>
      </div>
      {#if grantMsg}
        <div class="settings-probe" class:is-error={grantKind === 'err'} role="status">
          <span class:probe-bad={grantKind === 'err'}>{grantMsg}</span>
        </div>
      {/if}
      {#if picked?.available === false}
        <p class="settings-desc">当前没有可用的本机选择对话框（无交互桌面或缺选择后端），可改用环境变量 <code>JP_ALLOWED_ROOTS</code>。</p>
      {/if}

      {#if pickedError}
        <div class="settings-probe is-error">
          <span>{pickedError}</span>
          <button class="btn btn-secondary" type="button" onclick={() => void loadPicked()}>重试</button>
        </div>
      {:else if pickedLoading && !picked}
        <div class="settings-source">正在读取本机授权…</div>
      {:else if picked}
        {#if grantedRows.length === 0 && fixedOnlyRows.length === 0}
          <div class="settings-empty">还没有本机授权：点上面按钮选目录（4 小时），可再点「📌 固定」变长期。</div>
        {:else}
          <ul class="picked-list" aria-label="本机授权目录列表">
            {#each grantedRows as g (g.path)}
              <li class="picked-row">
                <span class="picked-icon" aria-hidden="true">{g.dir ? '📁' : '🎵'}</span>
                <code class="picked-path">{g.path}</code>
                {#if g.fixed}
                  <span class="picked-tag">📌 已固定</span>
                  <button
                    class="picked-action"
                    type="button"
                    disabled={Boolean(rootBusy)}
                    title="从 allowed_roots.txt 删掉这一行"
                    onclick={() => void rootAction('unpin_root', g.path)}
                  >
                    取消固定
                  </button>
                {:else}
                  <span class="picked-meta">剩 {formatLeft(g.expiresIn)}</span>
                  {#if g.dir}
                    <button
                      class="picked-action"
                      type="button"
                      disabled={Boolean(rootBusy)}
                      title="写进 allowed_roots.txt：重启后仍有效"
                      onclick={() => void rootAction('pin_root', g.path)}
                    >
                      📌 固定
                    </button>
                  {/if}
                  <button
                    class="picked-action"
                    type="button"
                    disabled={Boolean(rootBusy)}
                    title="立刻撤掉这条临时授权"
                    onclick={() => void rootAction('revoke_root', g.path)}
                  >
                    撤销
                  </button>
                {/if}
              </li>
            {/each}
            {#each fixedOnlyRows as f (f.path)}
              <li class="picked-row">
                <span class="picked-icon" aria-hidden="true">📁</span>
                <code class="picked-path">{f.path}</code>
                <span class="picked-tag">📌 已固定</span>
                {#if !f.exists}
                  <span class="picked-meta">（本机不存在，已跳过）</span>
                {/if}
                <button
                  class="picked-action"
                  type="button"
                  disabled={Boolean(rootBusy)}
                  title="从 allowed_roots.txt 删掉这一行"
                  onclick={() => void rootAction('unpin_root', f.path)}
                >
                  取消固定
                </button>
              </li>
            {/each}
          </ul>
        {/if}
        {#if fixedState.source === 'legacy'}
          <p class="settings-desc">
            固定授权目前仍读旧位置 <code>{textOf(fixedState.activeFile)}</code>；下次固定 / 取消固定会自动复制到 <code>{textOf(fixedState.file)}</code>，旧文件保留不删。
          </p>
        {/if}
      {/if}
      <p class="settings-desc">临时授权到期或服务重启后失效；固定授权保存在 <code>allowed_roots.txt</code>，跨重启有效。Windows 和 Linux 共用配置文件，不存在于当前系统的路径会自动跳过。</p>
    </div>

    <div class="settings-card">
      <h2>运行环境（只读）</h2>
      <div class="settings-kv"><span>平台</span><code>{textOf(env.platform)}</code></div>
      <div class="settings-kv"><span>产物根</span><code>{textOf(env.root)}</code></div>
      <div class="settings-kv"><span>设置文件</span><code>{textOf(env.settingsFile)}</code></div>
      <div class="settings-kv"><span>TIFA 解释器</span><code>{textOf(env.tifaPy)}</code></div>
      <div class="settings-kv"><span>ROCm 叠加层</span><code>{textOf(env.rocmOverlay)}</code></div>
      <div class="settings-kv"><span>转写 GPU 解释器</span><code>{textOf(env.transcribeGpuPy)}</code></div>
      <div class="settings-kv"><span>Refined 设备</span><code>{textOf(env.envRefinedDevice)}</code></div>
      <div class="settings-kv"><span>纯钢琴 Python</span><code>{textOf(env.piano2jpPy)}</code></div>
      <div class="settings-kv"><span>纯钢琴 PM2S 仓库</span><code>{textOf(env.piano2jpPm2sRepo)}</code></div>
      <div class="settings-kv"><span>状态目录</span><code>{textOf(env.stateHome)}</code></div>
      <div class="settings-kv"><span>运行时目录</span><code>{textOf(env.runtimeHome)}</code></div>
      <div class="settings-kv"><span>数据目录</span><code>{textOf(env.dataHome)}</code></div>
    </div>

    <div class="settings-card">
      <h2>进程</h2>
      <p class="settings-desc">重启 score-browser 后端进程以重新加载 <code>server.py</code>；有转写或音频裁判任务在跑时会被拒绝。重启时端口短暂断连，服务回来后本页自动重新读取设置。</p>
      {#if restartConfirm}
        <div class="settings-confirm" role="alertdialog" aria-label="确认重启进程">
          <span>确定重启后端进程？正在进行的页面操作可能短暂中断。</span>
          <div class="settings-actions">
            <button class="btn btn-primary danger-primary" type="button" disabled={restarting} onclick={() => void confirmRestart()}>
              {restarting ? '重启中…' : '确认重启'}
            </button>
            <button class="btn btn-secondary" type="button" disabled={restarting} onclick={() => (restartConfirm = false)}>取消</button>
          </div>
        </div>
      {:else}
        <button
          class="btn btn-secondary"
          type="button"
          disabled={!canRestart || restarting}
          title={canRestart ? '重启后端进程（改过 server.py 后生效；有转写任务在跑时拒绝）' : '后端不支持 /api/restart：需重启后端或升级后再用'}
          onclick={() => (restartConfirm = true)}
        >
          ♻ 重启进程…
        </button>
      {/if}
    </div>
  {/if}
</section>
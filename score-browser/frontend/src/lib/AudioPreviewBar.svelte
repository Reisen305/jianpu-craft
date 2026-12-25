<script lang="ts">
  import { onMount } from 'svelte';
  import { previewUrl } from './api';

  let {
    path,
    title = '',
    onClose,
  }: {
    path: string;
    title?: string;
    onClose?: () => void;
  } = $props();

  let audioEl: HTMLAudioElement | undefined = $state();
  let error = $state('');
  let playing = $state(false);
  let current = $state(0);
  let duration = $state(0);

  const progress = $derived(duration > 0 ? Math.min(100, Math.max(0, (current / duration) * 100)) : 0);

  function fmt(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const total = Math.floor(seconds);
    const minutes = Math.floor(total / 60);
    const rest = total % 60;
    return `${minutes}:${String(rest).padStart(2, '0')}`;
  }

  function handleError(): void {
    playing = false;
    error = '试听失败：无法读取该音频（可能格式不受支持或路径未授权）';
  }

  function toggle(): void {
    const el = audioEl;
    if (!el) return;
    if (el.paused || el.ended) {
      if (el.ended) el.currentTime = 0;
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  }

  function seek(event: Event): void {
    const el = audioEl;
    if (!el) return;
    const value = Number((event.currentTarget as HTMLInputElement).value);
    if (!Number.isFinite(value)) return;
    el.currentTime = Math.min(value, duration || value);
    current = el.currentTime;
  }

  function syncTime(): void {
    if (audioEl) current = audioEl.currentTime;
  }

  function syncDuration(): void {
    const value = audioEl?.duration;
    duration = Number.isFinite(value) ? (value as number) : 0;
  }

  function stop(): void {
    if (audioEl) {
      audioEl.pause();
      audioEl.currentTime = 0;
    }
    current = 0;
    onClose?.();
  }

  onMount(() => {
    // 点击列表里的试听按钮属于用户手势，尝试自动开始；被浏览器拦截时仍可点播放键。
    void audioEl?.play().catch(() => {});
  });
</script>

<div class="audio-preview-bar" role="region" aria-label="音频试听">
  <div class="audio-preview-meta">
    <span class="audio-preview-name" title={path}>🎧 试听：{title || path}</span>
    {#if error}
      <span class="audio-preview-error" role="alert">{error}</span>
    {/if}
  </div>
  <div class="audio-preview-controls">
    <button
      class="audio-preview-toggle"
      class:playing
      type="button"
      aria-label={playing ? '暂停试听' : '播放试听'}
      title={playing ? '暂停' : '播放'}
      disabled={Boolean(error)}
      onclick={toggle}
    >
      {#if playing}
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <rect x="2.4" y="2" width="2.5" height="8" rx="0.7" fill="currentColor" />
          <rect x="7.1" y="2" width="2.5" height="8" rx="0.7" fill="currentColor" />
        </svg>
      {:else}
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M3.2 1.9v8.2L10.2 6z" fill="currentColor" />
        </svg>
      {/if}
    </button>
    <input
      class="audio-preview-seek"
      type="range"
      min="0"
      max={duration || 0}
      step="0.01"
      value={current}
      disabled={!duration || Boolean(error)}
      style={`--played:${progress}%`}
      aria-label="试听进度"
      aria-valuetext={`${fmt(current)} / ${fmt(duration)}`}
      oninput={seek}
    />
    <span class="audio-preview-time">{fmt(current)} / {fmt(duration)}</span>
  </div>
  <button class="btn btn-quiet btn-small" type="button" onclick={stop}>停止</button>
  <audio
    class="audio-preview-audio"
    bind:this={audioEl}
    preload="metadata"
    src={previewUrl(path)}
    onloadedmetadata={syncDuration}
    ondurationchange={syncDuration}
    ontimeupdate={syncTime}
    onplay={() => (playing = true)}
    onpause={() => (playing = false)}
    onended={() => {
      playing = false;
      syncTime();
    }}
    onerror={handleError}
  ></audio>
</div>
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

  function handleError(): void {
    error = '试听失败：无法读取该音频（可能格式不受支持或路径未授权）';
  }

  function stop(): void {
    audioEl?.pause();
    onClose?.();
  }

  onMount(() => {
    // 点击列表里的试听按钮属于用户手势，尝试自动开始；被浏览器拦截时仍可用原生控件播放。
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
  <audio
    class="audio-preview-player"
    bind:this={audioEl}
    controls
    preload="metadata"
    src={previewUrl(path)}
    onerror={handleError}
  ></audio>
  <button class="btn btn-quiet btn-small" type="button" onclick={stop}>停止</button>
</div>
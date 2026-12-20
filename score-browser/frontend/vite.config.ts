import { defineConfig, type ProxyOptions } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// 开发时由 Vite 代理到本机 Python 服务；生产构建由 server.py 在 /next/ 同源托管。
const backend = (process.env.JIANPU_BACKEND || 'http://127.0.0.1:8317').replace(/\/+$/, '');

function backendProxy(): ProxyOptions {
  return {
    target: backend,
    changeOrigin: true,
    configure(proxy) {
      // server.py 对 POST 校验 Origin；代理转发的是浏览器发出的 5173 来源，这里改回后端源。
      proxy.on('proxyReq', (proxyReq) => {
        proxyReq.setHeader('Origin', backend);
        proxyReq.setHeader('Referer', backend + '/');
      });
    },
  };
}

export default defineConfig({
  base: '/next/',
  plugins: [svelte()],
  build: {
    outDir: '../static/next',
    emptyOutDir: true,
    sourcemap: false,
  },
  server: {
    host: '127.0.0.1',
    // 5173 等端口在部分 Windows 机器上落在系统保留端口段（EACCES），改用 5600。
    port: 5600,
    strictPort: true,
    proxy: {
      '/api': backendProxy(),
      '/media': backendProxy(),
      '/media-source': backendProxy(),
      '/sf': backendProxy(),
      '/abcjs-basic-min.js': backendProxy(),
    },
  },
});
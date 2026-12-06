import { defineConfig } from 'vite';

// 场景反复打磨时，浏览器仍可复用相同的 Three.js 渲染器和数学库。
// 关闭开发服务器自动热更新/自动刷新，避免画面在静置时被意外重置。
export default defineConfig({
  base: './',
  server: {
    hmr: false,
    watch: {
      ignored: ['**/*'],
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.endsWith('/three/build/three.core.js')) return 'three-core';
          if (id.endsWith('/three/build/three.module.js')) return 'three-renderer';
        },
      },
    },
  },
});

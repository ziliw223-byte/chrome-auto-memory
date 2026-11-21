import { defineConfig } from 'vite';

export default defineConfig({
  base: '/flow/',
  build: { outDir: '../../runner/panel/flow', emptyOutDir: true },
});

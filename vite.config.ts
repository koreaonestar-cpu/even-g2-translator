import { defineConfig } from 'vite'

export default defineConfig({
  // GitHub Pages project path: https://koreaonestar-cpu.github.io/even-g2-ko-zh-translator/
  // Override with PAGES_BASE when the repository has another name.
  base: process.env.PAGES_BASE || '/even-g2-ko-zh-translator/',
  server: { host: true, port: 5173 },
  build: { target: 'esnext' },
  test: { environment: 'node' },
} as never)

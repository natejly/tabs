import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

// The package is ESM, but sandboxed preloads must be CommonJS (and main uses __dirname), so emit .cjs.
const cjs = { format: 'cjs' as const, entryFileNames: '[name].cjs' }
const deps = () => externalizeDepsPlugin({ exclude: ['@grokbot/protocol'] })

export default defineConfig({
  main: { plugins: [deps()], build: { rollupOptions: { output: cjs } } },
  preload: { plugins: [deps()], build: { rollupOptions: { output: cjs } } },
  renderer: {
    plugins: [
      react(),
      {
        // dev only: the React refresh preamble is an inline script and HMR uses a websocket
        name: 'dev-csp',
        apply: 'serve',
        transformIndexHtml: (html) =>
          html
            .replace("default-src 'self';", "default-src 'self' 'unsafe-inline';")
            .replace("connect-src 'self'", "connect-src 'self' ws://localhost:5173"),
      },
    ],
    server: { port: 5173, strictPort: true },
  },
})

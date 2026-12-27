import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = (p: string) => resolve(fileURLToPath(new URL('.', import.meta.url)), p)

// The package is ESM, but sandboxed preloads must be CommonJS (and main uses __dirname), so emit .cjs.
const cjs = { format: 'cjs' as const, entryFileNames: '[name].cjs' }
const deps = () => externalizeDepsPlugin({ exclude: ['@boathouse/protocol', 'electron-updater'] })

export default defineConfig({
  main: { plugins: [deps()], build: { rollupOptions: { output: cjs } } },
  // The preloads must never share an imported module: code-splitting would emit a chunk that sandboxed preloads cannot require.
  preload: { plugins: [deps()], build: { rollupOptions: { input: { index: here('src/preload/index.ts'), googleSignin: here('src/preload/googleSignin.ts'), popupGesture: here('src/preload/popupGesture.ts'), passkeys: here('src/preload/passkeys.ts') }, output: cjs } } },
  renderer: {
    plugins: [
      react(),
      {
        // dev only: the React refresh preamble is an inline script; the meta's script-src would otherwise block it (the header CSP handles the rest)
        name: 'dev-meta-csp',
        apply: 'serve',
        transformIndexHtml: (html) =>
          html
            .replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"),
      },
      {
        // dev only: the dev server is for the app's own window, at this computer's usual names. Browsers say where a request comes from; tools that send no such header still work.
        name: 'dev-own-origin',
        apply: 'serve',
        configureServer: (server) => {
          server.middlewares.use((req, res, next) => {
            const ownName = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host ?? '')
            if (ownName && ['same-origin', 'none', undefined].includes(req.headers['sec-fetch-site'] as string | undefined)) return next()
            res.statusCode = 403
            res.end()
          })
        },
      },
    ],
    // font-src is 'self' (no data:), so fonts (KaTeX) are never inlined into the CSS
    build: { assetsInlineLimit: (file: string) => (/\.(woff2?|ttf)$/.test(file) ? false : undefined) },
    server: { port: 5173, strictPort: true },
  },
})

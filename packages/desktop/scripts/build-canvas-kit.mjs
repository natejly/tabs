// Bundles src/canvas-kit/runtime.tsx (React + ReactDOM + KaTeX + the kit) into out/canvas-kit/runtime.js, which the canvas:// handler serves to tsx canvases.
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const katexDist = dirname(createRequire(join(root, 'package.json')).resolve('katex/package.json')) + '/dist'
// KaTeX css with only the woff2 fonts, inlined as data: URIs (the canvas CSP allows font-src data:); woff/ttf fallbacks dropped.
const css = readFileSync(join(katexDist, 'katex.min.css'), 'utf8')
  .replace(/url\(fonts\/([\w-]+\.woff2)\) format\("woff2"\)/g, (_, f) => `url(data:font/woff2;base64,${readFileSync(join(katexDist, 'fonts', f)).toString('base64')}) format("woff2")`)
  .replace(/,url\(fonts\/[\w-]+\.(?:woff|ttf)\) format\("[a-z]+"\)/g, '')

await build({
  entryPoints: [join(root, 'src/canvas-kit/runtime.tsx')],
  outfile: join(root, 'out/canvas-kit/runtime.js'),
  bundle: true, minify: true, format: 'iife', platform: 'browser', target: 'es2022', jsx: 'automatic', logLevel: 'warning',
  define: { 'process.env.NODE_ENV': '"production"', __KATEX_CSS__: JSON.stringify(css) },
  absWorkingDir: root,
})

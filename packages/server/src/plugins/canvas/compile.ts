import { transform } from 'sucrase'

export const KIT_MODULES = ['react', 'boathouse/canvas']

/** TSX source -> CommonJS js for the canvas runtime. Throws a readable error (with line:col) on bad syntax or any import outside the kit. */
export function compileCanvas(src: string): { js: string } {
  let js: string
  try {
    js = transform(src, { transforms: ['typescript', 'jsx', 'imports'], filePath: 'canvas.tsx', production: true, keepUnusedImports: true }).code
  } catch (e) {
    throw new Error(`Compile error: ${e instanceof Error ? e.message : String(e)}`)
  }
  for (const m of js.matchAll(/\brequire\(\s*(['"`])(.*?)\1\s*\)/g)) if (!KIT_MODULES.includes(m[2]!)) throw new Error(`Compile error: cannot import "${m[2]}"; canvases may only import from ${KIT_MODULES.map((k) => `"${k}"`).join(' and ')}`)
  return { js }
}

const cache = new Map<string, string>()
/** Compile once per canvas version (versions are immutable). */
export function compiledFor(id: string, version: number, src: string): string {
  const k = `${id}:${version}`
  let js = cache.get(k)
  if (js === undefined) {
    if (cache.size > 200) cache.clear()
    cache.set(k, (js = compileCanvas(src).js))
  }
  return js
}

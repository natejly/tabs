import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'

const SRC = path.join(import.meta.dirname, '..')
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(tsx?|mts)$/.test(e.name) && !e.name.endsWith('.d.ts') ? [path.join(d, e.name)] : []))
const parse = (f: string) => ts.createSourceFile(f, fs.readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true)
const inPlugins = (f: string, spec: string) => path.relative(path.join(SRC, 'renderer/src/plugins'), path.resolve(path.dirname(f), spec)).split(path.sep)[0] !== '..'

test('no file is only re-exports into renderer/src/plugins (shims are deleted)', () => {
  const bad: string[] = []
  for (const f of walk(SRC)) {
    const st = parse(f).statements
    const re = st.filter((s): s is ts.ExportDeclaration => ts.isExportDeclaration(s) && !!s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier))
    if (re.length && st.every((s) => ts.isExportDeclaration(s) || ts.isImportDeclaration(s)) && re.some((s) => inPlugins(f, (s.moduleSpecifier as ts.StringLiteral).text))) bad.push(path.relative(SRC, f))
  }
  assert.deepEqual(bad, [])
})

test('no source re-exports plugin modules from outside plugins/ (partial shims)', () => {
  const bad: string[] = []
  for (const f of walk(SRC).filter((f) => !f.includes(`${path.sep}test${path.sep}`))) {
    if (inPlugins(f, '.')) continue
    for (const s of parse(f).statements) if (ts.isExportDeclaration(s) && s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier) && inPlugins(f, s.moduleSpecifier.text)) bad.push(`${path.relative(SRC, f)} -> ${s.moduleSpecifier.text}`)
  }
  assert.deepEqual(bad, [])
})

test('every relative import, export and dynamic import resolves to a file', () => {
  const missing: string[] = []
  const isFile = (p: string) => fs.existsSync(p) && fs.statSync(p).isFile()
  // The build spells two things the plain resolver did not know: a `.js` specifier that names a `.ts`/`.tsx` file, and a Vite `?raw` (or other) query. The target must still be a real file.
  const ok = (b: string) => {
    const base = b.split('?')[0]!
    return ['', '.ts', '.tsx', '.mts', '.js', '/index.ts', '/index.tsx'].some((e) => isFile(base + e)) || (/\.js$/.test(base) && ['.ts', '.tsx'].some((e) => isFile(base.replace(/\.js$/, e))))
  }
  for (const f of walk(SRC)) {
    const visit = (n: ts.Node): void => {
      let spec: string | undefined
      if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) spec = n.moduleSpecifier.text
      else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) spec = n.arguments[0].text
      if (spec?.startsWith('.') && !ok(path.resolve(path.dirname(f), spec))) missing.push(`${path.relative(SRC, f)} -> ${spec}`)
      ts.forEachChild(n, visit)
    }
    visit(parse(f))
  }
  assert.deepEqual(missing, [])
})

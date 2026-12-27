import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

/**
 * Finds the code that writes a setting, by reading the renderer's source. Used by settingsOneControl.test.ts.
 * A key is `density`, `loop.toolSearch` (app settings), `code:cleanup` (the coding config), `claude-code:diffWrap`
 * (a plugin's own settings), `service:sandbox` (which service does a job) or a setter's name (`api.setBind`).
 */
export type Write = { key: string; at: string }

/** Calls that send a patch of the app's settings, or of the coding config. */
const SAVE = new Set(['save', 'patchSettings', 'putConfig'])
/** Settings kept outside both: the call is the key. Only these; most `api.setX` calls are actions, not settings. */
const SETTERS = new Set(['desktop.setLocalToolPermission', 'api.setBind', 'api.setClaudePlan', 'api.setCodingEngine', 'api.setMeetingPrefs', 'api.saveQuietHours', 'api.saveNotify', 'api.setCaptureTarget', 'api.setBrowserDevice', 'api.setCatalogRepo', 'codeApi.setPermissionDefault', 'codeApi.putEnvDefaults', 'codeApi.putProjectDefaults'])
/** Helpers that build a patch, and the settings the owner changes through them. */
const PATCHES: Record<string, string[]> = {
  pickThemePatch: ['theme'], pickBothPatch: ['theme'], modePatch: ['theme'], zenPatch: ['toolCallFilter'], toolCallsPatch: ['showBotToolCalls', 'showCodeToolCalls'],
  toPatch: ['context', 'loop.toolSearch'],
  resetPatch: [], // puts a default back; the row it is on has the control
}
/** Local functions that save one of the Claude Code plugin's settings by name. */
const CODE_SAVERS = new Set(['put', 'set', 'setPref'])

const nameOf = (e: ts.Expression): string => (ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : '')
const str = (e?: ts.Expression): string | undefined => (e && ts.isStringLiteralLike(e) ? e.text : undefined)
const unwrap = (e: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) ? unwrap(e.expression) : e)

/** Keys an object literal sets itself, down to the member (`loop.toolSearch`). A spread only carries what is already stored; a computed name is `[*]`. */
const keysOf = (o: ts.ObjectLiteralExpression): string[] => o.properties.flatMap((p) => {
  if (!p.name) return []
  const k = ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name) ? p.name.text : '[*]'
  const v = ts.isPropertyAssignment(p) ? unwrap(p.initializer) : undefined
  const inner = v && ts.isObjectLiteralExpression(v) ? keysOf(v) : []
  return inner.length ? inner.map((x) => `${k}.${x}`) : [k]
})

/** The keys one save argument writes: an object, one of two objects, a patch helper, or a function of the stored config (`(c) => ({ ...c, key })`). */
function written(arg: ts.Expression): string[] {
  const e = unwrap(arg)
  if (ts.isObjectLiteralExpression(e)) return keysOf(e)
  if (ts.isConditionalExpression(e)) return [...written(e.whenTrue), ...written(e.whenFalse)]
  if (ts.isArrowFunction(e) && !ts.isBlock(e.body)) return written(e.body)
  if (!ts.isCallExpression(e)) return []
  const f = nameOf(e.expression)
  if (f === 'schemaPatch') { const k = str(e.arguments[1]); return k ? [`${str(e.arguments[0])}:${k}`] : [] } // a variable key: its callers are CODE_SAVERS
  if (f === 'withText') return [str(e.arguments[0]) ?? '[*]']
  return PATCHES[f] ?? []
}

export type Stores = { /** Every app setting. */ app: ReadonlySet<string>; /** Every key of the coding config. */ code: ReadonlySet<string> }

/** Every setting written in one source file, with the top-level function (one control or one small group) it is written in. */
export function writesIn(file: string, text: string, { app, code }: Stores): Write[] {
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const codeFile = file.startsWith('plugins/claude-code/') || /codeApi\.putConfig/.test(text), codeSaver = /schemaPatch\('claude-code'|useListPrefs/.test(text)
  const out: Write[] = []
  for (const top of src.statements) {
    const decl = ts.isFunctionDeclaration(top) ? top.name?.text : ts.isVariableStatement(top) ? top.declarationList.declarations[0]?.name.getText() : undefined
    const add = (key: string) => out.push({ key, at: `${file}#${decl ?? 'module'}` })
    // The coding config is saved with an edit of what is stored, `save((c) => ...)`; app settings with an object. A key of neither is another store's `save` (a dialog, a draft).
    const patch = (arg: ts.Expression) => {
      const edit = codeFile && (ts.isArrowFunction(unwrap(arg)) || /^(\w+\.putConfig\(|\w+\(withText\()/.test(arg.parent.getText()))
      for (const k of written(arg)) {
        const root = k.split('.')[0]!
        if (edit) { if (code.has(root)) add(`code:${k}`) } else if (root.includes(':') || app.has(root)) add(k)
      }
    }
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n)) {
        const f = nameOf(n.expression), arg = n.arguments[0], call = n.expression.getText().replace(/^window\.|[?!]/g, '')
        if (f === 'setCapability') add(`service:${str(arg) ?? '[*]'}`)
        else if (SETTERS.has(call)) add(call)
        else if (SAVE.has(f) && arg) patch(arg)
        else if (codeSaver && ts.isIdentifier(n.expression) && CODE_SAVERS.has(f) && n.arguments.length > 1 && str(arg)) add(`claude-code:${str(arg)}`)
      }
      if (ts.isJsxOpeningLikeElement(n) && n.tagName.getText() === 'ServiceRow') {
        const slot = n.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === 'slot')
        if (slot?.initializer && ts.isStringLiteral(slot.initializer)) add(`service:${slot.initializer.text}`)
      }
      // A table of rows, `{ setting: '<row id>', key: '<setting>' }`, drawn by one loop.
      if (codeSaver && ts.isObjectLiteralExpression(n)) {
        const prop = (k: string) => str(n.properties.filter(ts.isPropertyAssignment).find((p) => p.name.getText() === k)?.initializer)
        if (prop('setting') && prop('key')) add(`claude-code:${prop('key')}`)
      }
      ts.forEachChild(n, visit)
    }
    visit(top)
  }
  return out
}

/** The names an interface declares, read from its source. */
export function fieldsOf(file: string, name: string): Set<string> {
  const src = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const def = src.statements.find((s): s is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(s) && s.name.text === name)
  if (!def) throw new Error(`no interface ${name} in ${file}`)
  return new Set(def.members.flatMap((m) => (m.name ? [m.name.getText()] : [])))
}

/** Where each setting is written, over every .ts and .tsx file under `root`. */
export function settingWrites(root: string, stores: Stores): Map<string, string[]> {
  const files = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path.join(d, e.name)] : []))
  const by = new Map<string, Set<string>>()
  for (const f of files(root)) for (const w of writesIn(path.relative(root, f).split(path.sep).join('/'), fs.readFileSync(f, 'utf8'), stores)) by.set(w.key, (by.get(w.key) ?? new Set()).add(w.at))
  return new Map([...by].map(([k, v]) => [k, [...v].sort()]))
}

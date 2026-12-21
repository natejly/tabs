// Finds hard-coded interface text in TSX/TS source, and (codemod) wraps it in t(). Pure: no file access, so the test can feed it strings.
// What counts as text: JSX text, string values of text attributes (label, title, placeholder...), and string values of text properties (label, desc...) in render code.
// Sources: `// i18n-ignore` on the line (or the line before) skips it; text inside <code>/<kbd>/<pre>/<style>/<script> is data, not copy.
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const ts = createRequire(join(here, '../packages/desktop/package.json'))('typescript')

export const TEXT_ATTRS = new Set(['label', 'title', 'placeholder', 'aria-label', 'alt', 'desc', 'hint', 'tooltip', 'description', 'caption', 'heading', 'subtitle', 'emptyText', 'empty', 'aria-description', 'okLabel', 'confirmLabel', 'cancelLabel'])
export const TEXT_PROPS = new Set(['label', 'desc', 'title', 'placeholder', 'hint', 'description', 'tooltip', 'caption', 'emptyText', 'confirmLabel', 'cancelLabel', 'okLabel'])
export const TEXT_CALLS = new Set(['toast', 'toastOk', 'toastErr', 'toastError', 'toastInfo', 'alert', 'confirm', 'showToast'])
const DATA_TAGS = new Set(['code', 'kbd', 'pre', 'style', 'script', 'samp'])
const hasWords = (s) => /[A-Za-z]{2}/.test(s)

/** JSX's own whitespace rule: lines are trimmed, blank lines dropped, the rest joined by one space. */
export function jsxCollapse(raw) {
  const lines = raw.split(/\r\n|\n|\r/)
  const out = []
  lines.forEach((l, i) => {
    let s = l.replace(/\t/g, ' ')
    if (i > 0) s = s.replace(/^ +/, '')
    if (i < lines.length - 1) s = s.replace(/ +$/, '')
    if (s) out.push(s)
  })
  return out.join(' ')
}

const q = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`

/** A name for a `{expr}` placeholder: the last identifier of a property chain, else v0, v1... Returns null when the expression is not a plain value (JSX, conditionals, calls with side effects are left alone). */
function placeholderName(e, taken, n) {
  let base = null
  if (ts.isIdentifier(e)) base = e.text
  else if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.name)) base = e.name.text
  else if (ts.isCallExpression(e) || ts.isElementAccessExpression(e) || ts.isParenthesizedExpression(e) || ts.isBinaryExpression(e) || ts.isConditionalExpression(e) || ts.isTemplateExpression(e) || ts.isNonNullExpression(e)) base = `v${n}`
  else return null
  let name = base.replace(/[^A-Za-z0-9_]/g, '_'), i = 1
  while (taken.has(name)) name = `${base}${++i}`
  taken.add(name)
  return name
}

/** String literals a conditional can show: cond ? 'a' : 'b', nested, with && and ?? on the right. */
const condLits = (e) => {
  if (ts.isParenthesizedExpression(e)) return condLits(e.expression)
  if (ts.isConditionalExpression(e)) return [...condLits(e.whenTrue), ...condLits(e.whenFalse)]
  if (ts.isBinaryExpression(e) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(e.operatorToken.kind)) return condLits(e.right)
  return ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ? [e] : []
}

const containsJsx = (node) => { let hit = false; const walk = (n) => { if (hit) return; if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) { hit = true; return } ts.forEachChild(n, walk) }; walk(node); return hit }

/**
 * Walks one file. Returns findings `{ kind, text, start, end, replace? }`: `replace` is the edit the codemod would make (absent when the text cannot be moved safely: mixed content, module-level constants).
 * kinds: jsx-text, attr, prop, call, mixed, constant
 */
export function scan(fileName, text) {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const lines = text.split('\n')
  const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line
  const ignored = (pos) => /i18n-ignore/.test(lines[lineOf(pos)] ?? '') || /i18n-ignore/.test(lines[lineOf(pos) - 1] ?? '')
  const found = []
  const add = (f) => { if (!ignored(f.start)) found.push(f) }
  const isT = (call) => ts.isCallExpression(call) && ts.isIdentifier(call.expression) && ['t', 'tl', 'tn', 'msg'].includes(call.expression.text)
  const inFunction = (node) => { for (let p = node.parent; p; p = p.parent) if (ts.isFunctionLike(p)) return true; return false }
  const insideT = (node) => { for (let p = node.parent; p; p = p.parent) if (isT(p)) return true; return false }
  const inDataTag = (node) => { for (let p = node.parent; p; p = p.parent) { if (ts.isJsxElement(p) && DATA_TAGS.has(p.openingElement.tagName.getText(sf))) return true } return false }

  const strValue = (n) => (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) ? n.text : null)

  const visit = (node) => {
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) jsxChildren(node)
    else if (ts.isJsxAttribute(node) && TEXT_ATTRS.has(node.name.getText(sf)) && node.initializer) {
      const init = node.initializer
      const lit = ts.isStringLiteral(init) ? init : ts.isJsxExpression(init) && init.expression && (ts.isStringLiteral(init.expression) || ts.isNoSubstitutionTemplateLiteral(init.expression)) ? init.expression : null
      if (lit && hasWords(lit.text) && !insideT(node) && !lit.text.includes('&')) add({ kind: 'attr', text: lit.text, start: init.getStart(sf), end: init.end, replace: `{t(${q(lit.text)})}` })
    } else if (ts.isJsxExpression(node) && node.expression && !ts.isStringLiteral(node.expression) && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent) || (ts.isJsxAttribute(node.parent) && TEXT_ATTRS.has(node.parent.name.getText(sf))))) {
      const siblingsText = !ts.isJsxAttribute(node.parent) && node.parent.children.some((c) => ts.isJsxText(c) && hasWords(c.text))
      if (!siblingsText && !insideT(node) && !inDataTag(node)) for (const l of condLits(node.expression)) if (hasWords(l.text) && /[A-Z ]/.test(l.text)) add({ kind: 'cond', text: l.text, start: l.getStart(sf), end: l.end, replace: `t(${q(l.text)})` })
    } else if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) && TEXT_PROPS.has(node.name.text)) {
      const v = strValue(node.initializer)
      if (v !== null && hasWords(v) && !insideT(node)) {
        const render = inFunction(node)
        // a module-level constant would freeze the language at import: it becomes a getter, so every read translates
        add(render ? { kind: 'prop', text: v, start: node.initializer.getStart(sf), end: node.initializer.end, replace: `t(${q(v)})` } : { kind: 'constant', text: v, start: node.getStart(sf), end: node.end, replace: `get ${node.name.text}() { return t(${q(v)}) }` })
      }
    } else if (ts.isCallExpression(node) && !isT(node)) {
      const callee = ts.isIdentifier(node.expression) ? node.expression.text : ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) ? node.expression.expression.text : null
      if (callee && TEXT_CALLS.has(callee)) {
        const a = node.arguments[0], v = a && strValue(a)
        if (v !== null && v !== undefined && hasWords(v)) add({ kind: 'call', text: v, start: a.getStart(sf), end: a.end, replace: `t(${q(v)})` })
      }
    }
    ts.forEachChild(node, visit)
  }

  function jsxChildren(el) {
    if (ts.isJsxElement(el) && DATA_TAGS.has(el.openingElement.tagName.getText(sf))) return
    const kids = el.children
    const hasElement = kids.some((c) => ts.isJsxElement(c) || ts.isJsxSelfClosingElement(c) || ts.isJsxFragment(c))
    // runs of text and {expr}, split at element children
    let run = []
    const flush = () => { if (run.length) runOf(run, hasElement); run = [] }
    for (const c of kids) {
      if (ts.isJsxText(c) || ts.isJsxExpression(c)) run.push(c)
      else flush()
    }
    flush()
  }

  function runOf(run, mixed) {
    const texts = run.filter((c) => ts.isJsxText(c))
    if (!texts.some((c) => hasWords(jsxCollapse(c.text)))) return
    if (inDataTag(run[0]) || insideT(run[0])) return
    const first = run[0], last = run[run.length - 1]
    // leading/trailing whitespace-only JsxText stays outside the edit
    let a = 0, b = run.length - 1
    while (a <= b && ts.isJsxText(run[a]) && !run[a].text.trim()) a++
    while (b >= a && ts.isJsxText(run[b]) && !run[b].text.trim()) b--
    const core = run.slice(a, b + 1)
    const start = core[0].getStart(sf), end = core[core.length - 1].end
    const shown = jsxCollapse(core.map((c) => (ts.isJsxText(c) ? c.text : '\u0000')).join('')).replace(/\u0000/g, '{…}')
    if (core.some((c) => ts.isJsxText(c) && c.text.includes('&'))) return add({ kind: 'mixed', text: shown, start, end })
    if (mixed) return add({ kind: 'mixed', text: shown, start, end })
    // build the message
    const taken = new Set(), vars = []
    let msg = '', n = 0
    for (const c of core) {
      if (ts.isJsxText(c)) { msg += c.text; continue }
      const e = c.expression
      if (!e) continue // {/* comment */}
      const sv = strValue(e)
      if (sv !== null) { msg += sv; continue } // {' '} and friends
      if (containsJsx(e)) return add({ kind: 'mixed', text: shown, start, end })
      const name = placeholderName(e, taken, n++)
      if (!name) return add({ kind: 'mixed', text: shown, start, end })
      vars.push([name, e.getText(sf)])
      msg += `\u0001${name}\u0002`
    }
    const collapsed = jsxCollapse(msg.replace(/\u0001([^\u0002]+)\u0002/g, (_m, k) => `{${k}}`))
    const call = vars.length ? `t(${q(collapsed)}, { ${vars.map(([k, v]) => (k === v ? k : `${k}: ${v}`)).join(', ')} })` : `t(${q(collapsed)})`
    add({ kind: 'jsx-text', text: collapsed, start, end, replace: `{${call}}` })
  }

  visit(sf)
  return found
}

/** Codemod: applies every finding that has a `replace`, adds the import. Returns the new text and how many edits were made. */
export function transform(fileName, text, importFrom) {
  const edits = scan(fileName, text).filter((f) => f.replace).sort((x, y) => y.start - x.start)
  if (!edits.length) return { text, count: 0 }
  let out = text
  for (const e of edits) out = out.slice(0, e.start) + e.replace + out.slice(e.end)
  if (!/import\s*\{[^}]*\bt\b[^}]*\}\s*from\s*['"][^'"]*shared\/i18n['"]/.test(out)) {
    const lines = out.split('\n')
    let at = 0
    lines.forEach((l, i) => { if (/^import\s.*from\s/.test(l) || /^\} from /.test(l)) at = i + 1 })
    lines.splice(at, 0, `import { t } from '${importFrom}'`)
    out = lines.join('\n')
  }
  return { text: out, count: edits.length }
}

/** The English strings a file uses: t('..'), tn(n, '..', '..'), msg('..'). */
export function used(fileName, text) {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const out = []
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      const f = n.expression.text
      const lits = (args) => args.map((a) => (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a) ? a.text : null))
      if (f === 't' || f === 'tl' || f === 'msg') { const [s] = lits(n.arguments.slice(0, 1)); if (s) out.push({ msg: s }) }
      else if (f === 'tn') { const [, one, other] = lits(n.arguments.slice(0, 3)); if (other) out.push({ msg: other, one }) }
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}
